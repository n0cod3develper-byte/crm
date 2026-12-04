import { query, withTransaction } from '../../config/database.js';
import { env } from '../../config/env.js';
import { PMRepository } from './pm.repository.js';
import { registrarMovimiento } from '../../services/inventoryMovements.service.js';
import { quotesService } from '../quotes/quotes.service.js';

const pmRepo = new PMRepository();

export class MantenimientoRepository {

  async verificarBloqueoCorte(otId, fechaReferencia = null, registroTabla = null, registroId = null, client = null) {
    const runQuery = client ? client.query.bind(client) : query;
    
    const otRes = await runQuery(
      `SELECT fecha_ultimo_corte, periodo_cierre_id FROM ordenes_trabajo WHERE id = $1`,
      [otId]
    );
    if (otRes.rows.length === 0) return;
    const { fecha_ultimo_corte, periodo_cierre_id } = otRes.rows[0];
    if (!fecha_ultimo_corte) return;
    
    const corteRes = await runQuery(
      `SELECT estado FROM ot_cortes_contables WHERE id = $1`,
      [periodo_cierre_id]
    );
    if (corteRes.rows.length === 0) return;
    const { estado } = corteRes.rows[0];
    
    if (estado !== 'CERRADO' && estado !== 'EJECUTADO') return;
    
    const limiteCorte = new Date(fecha_ultimo_corte);
    limiteCorte.setHours(23, 59, 59, 999);
    
    if (fechaReferencia) {
      const refDate = new Date(fechaReferencia);
      if (refDate <= limiteCorte) {
        const formattedCorte = fecha_ultimo_corte instanceof Date 
          ? fecha_ultimo_corte.toISOString().split('T')[0]
          : String(fecha_ultimo_corte).split('T')[0];
        throw new Error(`Registro bloqueado: la fecha de imputación (${fechaReferencia}) pertenece al periodo cerrado [${formattedCorte}]. Contacte a Contabilidad para reabrir el periodo.`);
      }
    }
    
    if (registroTabla && registroId) {
      let fechaRegistro = null;
      if (registroTabla === 'ot_repuestos_insumos') {
        const regRes = await runQuery(`SELECT created_at FROM ot_repuestos_insumos WHERE id = $1`, [registroId]);
        if (regRes.rows[0]) fechaRegistro = regRes.rows[0].created_at;
      } else if (registroTabla === 'ot_mano_obra_adicional') {
        const regRes = await runQuery(`SELECT created_at FROM ot_mano_obra_adicional WHERE id = $1`, [registroId]);
        if (regRes.rows[0]) fechaRegistro = regRes.rows[0].created_at;
      } else if (registroTabla === 'ot_tecnicos') {
        const regRes = await runQuery(`SELECT fecha_salida, fecha_regreso FROM ot_tecnicos WHERE id = $1`, [registroId]);
        if (regRes.rows[0]) {
          fechaRegistro = regRes.rows[0].fecha_regreso || regRes.rows[0].fecha_salida;
        }
      }
      
      if (fechaRegistro) {
        const regDate = new Date(fechaRegistro);
        if (regDate <= limiteCorte) {
          const formattedCorte = fecha_ultimo_corte instanceof Date 
            ? fecha_ultimo_corte.toISOString().split('T')[0]
            : String(fecha_ultimo_corte).split('T')[0];
          throw new Error(`Registro bloqueado: pertenece al periodo cerrado [${formattedCorte}]. Contacte a Contabilidad para reabrir el periodo.`);
        }
      }
    }
  }
  
  // ==========================================
  // ORDENES DE TRABAJO (OT)
  // ==========================================

  async findAllOT({ empresa_id, equipo_id, estado, tipo_mantenimiento, search, limit = 50, cursor, page, sortBy, sortOrder }) {
    const conditions = ['ot.deleted_at IS NULL'];
    const params = [];
    let i = 1;

    if (empresa_id) { conditions.push(`ot.empresa_id = $${i++}`); params.push(empresa_id); }
    if (equipo_id) { conditions.push(`ot.equipo_id = $${i++}`); params.push(equipo_id); }
    if (estado && estado !== 'all') { conditions.push(`ot.estado = $${i++}`); params.push(estado); }
    if (tipo_mantenimiento && tipo_mantenimiento !== 'all') { conditions.push(`ot.tipo_mantenimiento = $${i++}`); params.push(tipo_mantenimiento); }
    if (search && search.trim() !== '') {
      conditions.push(`(ot.consecutivo ILIKE $${i} OR ot.detalle_servicio ILIKE $${i})`);
      params.push(`%${search.trim()}%`);
      i++;
    }
    if (cursor && !page) {
      conditions.push(`ot.created_at < (SELECT created_at FROM ordenes_trabajo WHERE id = $${i++})`);
      params.push(cursor);
    }

    const whereClause = conditions.join(' AND ');

    let total = 0;
    if (page) {
      const countSql = `
        SELECT COUNT(*)::INT as total
        FROM ordenes_trabajo ot
        WHERE ${whereClause}
      `;
      const countResult = await query(countSql, params);
      total = countResult.rows[0].total;
    }

    const validSortFields = {
      consecutivo: 'ot.consecutivo',
      empresa_nombre: 'c.name',
      tipo_mantenimiento: 'ot.tipo_mantenimiento',
      estado: 'ot.estado',
      fecha_programada: 'ot.fecha_programada',
      created_at: 'ot.created_at',
      equipo_marca: 'e.marca'
    };

    let sortColumn = 'ot.created_at';
    let dbSortOrder = 'DESC';

    if (sortBy && validSortFields[sortBy]) {
      sortColumn = validSortFields[sortBy];
      dbSortOrder = (sortOrder || 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    }

    let limitClause = '';
    if (page) {
      const offset = (page - 1) * limit;
      limitClause = `LIMIT $${i++} OFFSET $${i++}`;
      params.push(limit, offset);
    } else {
      limitClause = `LIMIT $${i++}`;
      params.push(limit + 1);
    }

    const sql = `
      SELECT ot.*, 
             c.name AS empresa_nombre,
             e.marca AS equipo_marca, e.modelo AS equipo_modelo, e.serial AS equipo_serial,
             f.nombre AS frecuencia_nombre, f.horas AS frecuencia_horas
      FROM ordenes_trabajo ot
      JOIN companies c ON c.id = ot.empresa_id
      JOIN equipos e ON e.id = ot.equipo_id
      LEFT JOIN pm_frecuencias f ON f.id = ot.pm_frecuencia_id
      WHERE ${whereClause}
      ORDER BY ${sortColumn} ${dbSortOrder} NULLS LAST
      ${limitClause}
    `;

    const result = await query(sql, params);
    const hasMore = result.rows.length > limit;
    const rows = hasMore ? result.rows.slice(0, limit) : result.rows;

    // Obtener los técnicos asignados de manera agregada
    if (result.rows.length > 0) {
      const rowsToMap = page ? result.rows : rows;
      const otIds = rowsToMap.map(r => r.id);
      const tecnicosStr = otIds.map((_, index) => `$${index + 1}`).join(', ');
      
      const tecnicosRes = await query(`
        SELECT t.orden_trabajo_id, em.full_name
        FROM ot_tecnicos t
        JOIN employees em ON em.id = t.empleado_id
        WHERE t.orden_trabajo_id IN (${tecnicosStr})
      `, otIds);

      rowsToMap.forEach(r => {
        r.tecnicos = tecnicosRes.rows
          .filter(t => t.orden_trabajo_id === r.id)
          .map(t => t.full_name);
      });
    }

    if (page) {
      return {
        data: result.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit)
        }
      };
    } else {
      return { data: rows, pagination: { hasMore, nextCursor: hasMore ? rows[rows.length - 1].id : null } };
    }
  }

  async findOTById(id) {
    const otRes = await query(`
      SELECT ot.*, 
             c.name AS empresa_nombre, c.nit AS empresa_nit, c.phone as empresa_telefono, c.address as empresa_direccion,
             e.marca AS equipo_marca, e.modelo AS equipo_modelo, e.serial AS equipo_serial,
             f.nombre AS frecuencia_nombre, f.horas AS frecuencia_horas, f.version AS frecuencia_version,
             fac.consecutivo_interno AS factura_consecutivo, fac.numero_factura AS factura_numero_externo,
             (SELECT email FROM contacts cnt WHERE cnt.company_id = ot.empresa_id AND (cnt.first_name || ' ' || COALESCE(cnt.last_name, '')) = ot.contacto_empresa LIMIT 1) as contacto_email
      FROM ordenes_trabajo ot
      JOIN companies c ON c.id = ot.empresa_id
      JOIN equipos e ON e.id = ot.equipo_id
      LEFT JOIN pm_frecuencias f ON f.id = ot.pm_frecuencia_id
      LEFT JOIN facturas fac ON fac.id = ot.factura_id
      WHERE ot.id = $1 AND ot.deleted_at IS NULL
    `, [id]);

    if (!otRes.rows[0]) return null;
    const ot = otRes.rows[0];

    const tecnicosRes = await query(`
      SELECT t.*, e.full_name, e.position
      FROM ot_tecnicos t
      JOIN employees e ON e.id = t.empleado_id
      WHERE t.orden_trabajo_id = $1
    `, [id]);
    ot.tecnicos_asignados = tecnicosRes.rows;

    const repuestosRes = await query(`
      SELECT * FROM ot_repuestos_insumos WHERE orden_trabajo_id = $1
    `, [id]);
    ot.repuestos_insumos = repuestosRes.rows;

    const liqRes = await query(`SELECT * FROM ot_liquidacion WHERE orden_trabajo_id = $1`, [id]);
    ot.liquidacion = liqRes.rows[0] || null;

    const moAdicionalRes = await query(
      `SELECT * FROM ot_mano_obra_adicional WHERE orden_trabajo_id = $1 ORDER BY created_at ASC`,
      [id]
    );
    ot.mano_obra_adicional = moAdicionalRes.rows;

    // Si es preventiva, cargar las actividades del snapshot
    if (ot.tipo_mantenimiento === 'PREVENTIVO') {
      ot.pm_actividades = await pmRepo.findActividadesOT(id);
    } else {
      // Si es correctiva, cargar las actividades libres ingresadas por el usuario
      const actRes = await query(
        `SELECT a.*, e.full_name AS tecnico_nombre
         FROM ot_actividades a
         LEFT JOIN employees e ON e.id = a.tecnico_id
         WHERE a.orden_trabajo_id = $1
         ORDER BY a.orden ASC`,
        [id]
      );
      ot.actividades_correctivas = actRes.rows;
    }

    return ot;
  }

  async getEmpresaByName(name) {
    const result = await query(`SELECT * FROM companies WHERE name = $1 LIMIT 1`, [name]);
    return result.rows[0];
  }

  async generarConsecutivo(empresaNombre, client) {
    // Definimos el prefijo según el nombre exacto de la empresa o uno por defecto
    const isCargar = empresaNombre === 'CARGAR S.A.S.';
    const codigo_serie = isCargar ? 'CAR' : 'OT';

    // Usar FOR UPDATE para bloquear el registro y asegurar concurrencia sin condiciones de carrera
    const sqlSelect = `SELECT ultimo_valor FROM consecutivos WHERE id = $1 FOR UPDATE`;
    const resConsecutivo = await client.query(sqlSelect, [codigo_serie]);
    
    // Si la serie no existe por alguna razón, usar 0 y se manejará con el insert
    let current_val = 0;
    if (resConsecutivo.rows.length > 0) {
        current_val = resConsecutivo.rows[0].ultimo_valor;
    }

    const next_val = current_val + 1;
    
    const sqlUpdate = `
      INSERT INTO consecutivos (id, ultimo_valor) 
      VALUES ($1, $2) 
      ON CONFLICT (id) 
      DO UPDATE SET ultimo_valor = EXCLUDED.ultimo_valor
    `;
    await client.query(sqlUpdate, [codigo_serie, next_val]);

    const formatted = `${codigo_serie}-${String(next_val).padStart(5, '0')}`;
    return formatted;
  }

  /**
   * Crea una OT. Si es PREVENTIVO y tiene pm_frecuencia_id,
   * copia atómicamente las actividades e insumos de la plantilla
   * dentro de la misma transacción.
   */
  async createOT(data, userId) {
    const { tipo_mantenimiento, empresa_id, equipo_id, componente_id, responsable, contacto_empresa, telefono_contacto, detalle_servicio, pm_frecuencia_id, municipio } = data;
    const horometro_inicial = data.horometro_inicial === '' ? null : data.horometro_inicial;

    
    return await withTransaction(async (client) => {
        // Encontrar info de empresa para determinar la serie
        const empRes = await client.query(`SELECT name FROM companies WHERE id = $1`, [empresa_id]);
        if (!empRes.rows[0]) throw new Error('Empresa no encontrada');
        
        const consecutivo = await this.generarConsecutivo(empRes.rows[0].name, client);

        // Calcular horómetro de frecuencia si es preventivo
        let horometro_frecuencia = null;
        if (tipo_mantenimiento === 'PREVENTIVO' && pm_frecuencia_id) {
          const freqRes = await client.query(`SELECT horas FROM pm_frecuencias WHERE id = $1`, [pm_frecuencia_id]);
          if (freqRes.rows[0] && horometro_inicial) {
            horometro_frecuencia = Math.round(parseFloat(horometro_inicial) + freqRes.rows[0].horas);
          }
        }

        const sqlInsert = `
            INSERT INTO ordenes_trabajo 
            (consecutivo, tipo_mantenimiento, empresa_id, equipo_id, componente_id, horometro_inicial, responsable, contacto_empresa, telefono_contacto, detalle_servicio, created_by, pm_frecuencia_id, horometro_frecuencia, es_servicio_continuo, municipio)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
            RETURNING *
        `;
        const res = await client.query(sqlInsert, [

          consecutivo ?? null,
          tipo_mantenimiento ?? null,
          empresa_id ?? null,
          equipo_id ?? null,
          (tipo_mantenimiento === 'CORRECTIVO' && componente_id) ? componente_id : null,
          horometro_inicial ?? null,
          responsable ?? null,
          contacto_empresa ?? null,
          telefono_contacto ?? null,
          detalle_servicio ?? null,
          userId ?? null,
          (tipo_mantenimiento === 'PREVENTIVO' && pm_frecuencia_id) ? pm_frecuencia_id : null,
          horometro_frecuencia ?? null,
          data.es_servicio_continuo === true,
          municipio || null
        ]);
        const ot = res.rows[0];

        // Si es preventivo con frecuencia, copiar plantilla (snapshot atómico)
        if (tipo_mantenimiento === 'PREVENTIVO' && pm_frecuencia_id) {
          await pmRepo.copiarPlantillaAOT(client, ot.id, pm_frecuencia_id);
        }

        // Si se envió un tecnico_id desde la creación, agregarlo como técnico asignado inicial
        if (data.tecnico_id) {
          const techRes = await client.query(`SELECT hourly_rate FROM employees WHERE id = $1`, [data.tecnico_id]);
          const tarifa = techRes.rows[0] ? (techRes.rows[0].hourly_rate || 0) : 0;
          await client.query(
            `INSERT INTO ot_tecnicos (orden_trabajo_id, empleado_id, tarifa_hora) VALUES ($1, $2, $3)`,
            [ot.id, data.tecnico_id, tarifa]
          );
        }

        // Lógica de transición de estado de equipo a EN_MANTENIMIENTO
        if (equipo_id) {
          const userStr = userId ? `Usuario ID ${userId}` : 'Sistema';
          const eqRes = await client.query(`
            SELECT e.estado, c.name AS empresa_nombre 
            FROM equipos e 
            LEFT JOIN companies c ON e.empresa_id = c.id 
            WHERE e.id = $1`, [equipo_id]);
          const estado_anterior = eqRes.rows[0]?.estado || 'OPERATIVO';
          const empresa_nombre = eqRes.rows[0]?.empresa_nombre || '';

          if (estado_anterior !== 'EN_MANTENIMIENTO' && empresa_nombre.toUpperCase().startsWith('CARGAR')) {
            await client.query(
              `UPDATE equipos SET 
                estado = 'EN_MANTENIMIENTO',
                motivo_estado = $1,
                fecha_cambio_estado = CURRENT_DATE,
                actualizado_por = $2,
                updated_at = NOW()
               WHERE id = $3`,
              [`En mantenimiento por OT ${consecutivo}`, userStr, equipo_id]
            );

            await client.query(
              `INSERT INTO equipos_historial_estado (
                equipo_id, estado_anterior, estado_nuevo, motivo, cambiado_por
              ) VALUES ($1, $2, $3, $4, $5)`,
              [equipo_id, estado_anterior, 'EN_MANTENIMIENTO', `Asignado a OT ${consecutivo}`, userStr]
            );
          }
        }

        return ot;
    });
  }

  async updateOT(id, data) {
    const fields = [];
    const values = [];
    let i = 1;
    const allowed = ['tipo_mantenimiento', 'componente_id', 'horometro_inicial', 'horometro_final', 'responsable', 'contacto_empresa', 'telefono_contacto', 'detalle_servicio', 'observaciones', 'estado', 'municipio'];
    
    for (const key of allowed) {
      if (key in data && data[key] !== undefined) {
        let val = data[key];
        if ((key === 'horometro_inicial' || key === 'horometro_final') && val === '') {
          val = null;
        }
        fields.push(`${key} = $${i++}`);
        values.push(val);
      }
    }
    
    if (fields.length === 0) return await this.findOTById(id);
    
    values.push(id);
    const result = await query(
      `UPDATE ordenes_trabajo SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i} AND deleted_at IS NULL RETURNING *`,
      values
    );
    return result.rows[0] || null;
  }

  async softDeleteOT(id) {
    const result = await query(
      `UPDATE ordenes_trabajo SET deleted_at = NOW(), estado = 'CERRADA' WHERE id = $1 RETURNING id`,
      [id]
    );
    return result.rows[0];
  }

  // ==========================================
  // TECNICOS
  // ==========================================

  async addTecnico(ot_id, data) {
    await this.verificarBloqueoCorte(ot_id);
    const { empleado_id, tarifa_hora } = data;
    const res = await query(
        `INSERT INTO ot_tecnicos (orden_trabajo_id, empleado_id, tarifa_hora) VALUES ($1, $2, $3) RETURNING *`,
        [ot_id, empleado_id, tarifa_hora || 0]
    );
    return res.rows[0];
  }

  async updateTecnico(ot_id, tid, data) {
      await this.verificarBloqueoCorte(ot_id, null, 'ot_tecnicos', tid);
      if (data.fecha_salida) await this.verificarBloqueoCorte(ot_id, data.fecha_salida);
      if (data.fecha_regreso) await this.verificarBloqueoCorte(ot_id, data.fecha_regreso);

      const { fecha_salida, hora_salida, hora_llegada_cliente, hora_salida_cliente, fecha_regreso, hora_regreso } = data;
      
      let tiempo_total_min = null;
      let total_mano_obra = 0;

      // Buscar info del tecnico para recalcular
      const techRes = await query(`SELECT tarifa_hora FROM ot_tecnicos WHERE id = $1 AND orden_trabajo_id = $2`, [tid, ot_id]);
      if(techRes.rows.length === 0) throw new Error("Tecnico no encontrado o no pertenece a la OT");
      const tarifa_hora = techRes.rows[0].tarifa_hora;

      if(fecha_salida && hora_salida && fecha_regreso && hora_regreso) {
          const start = new Date(`${fecha_salida}T${hora_salida}`);
          const end = new Date(`${fecha_regreso}T${hora_regreso}`);
          if (end > start) {
              tiempo_total_min = Math.floor((end - start) / 60000);
              total_mano_obra = (tiempo_total_min / 60.0) * tarifa_hora;
          }
      }

      const res = await query(`
          UPDATE ot_tecnicos 
          SET fecha_salida = $1, hora_salida = $2, fecha_regreso = $3, hora_regreso = $4, tiempo_total_min = $5, total_mano_obra = $6, hora_llegada_cliente = $9, hora_salida_cliente = $10
          WHERE id = $7 AND orden_trabajo_id = $8 RETURNING *
      `, [fecha_salida || null, hora_salida || null, fecha_regreso || null, hora_regreso || null, tiempo_total_min, total_mano_obra, tid, ot_id, hora_llegada_cliente || null, hora_salida_cliente || null]);

      return res.rows[0];
  }

  async removeTecnico(ot_id, tid) {
      await this.verificarBloqueoCorte(ot_id, null, 'ot_tecnicos', tid);
      await query(`DELETE FROM ot_tecnicos WHERE id = $1 AND orden_trabajo_id = $2`, [tid, ot_id]);
      return true;
  }

  // ==========================================
  // REPUESTOS E INSUMOS
  // ==========================================
  // ==========================================
  // KPIs (Dashboard)
  // ==========================================

  async getKpis(meses = 12, fecha_desde = null, fecha_hasta = null) {
    // Helper para construir filtro de fecha por created_at
    const dateFilter = (alias = 'ot') => {
      const clauses = [];
      const params = [];
      if (fecha_desde) { clauses.push(`${alias}.created_at >= $${params.length + 1}`); params.push(fecha_desde); }
      if (fecha_hasta) { clauses.push(`${alias}.created_at <= $${params.length + 1}::date + interval '1 day'`); params.push(fecha_hasta); }
      return { sql: clauses.length ? ' AND ' + clauses.join(' AND ') : '', params };
    };

    const dateFilterLiq = () => {
      const clauses = [];
      const params = [];
      if (fecha_desde) { clauses.push(`l.fecha_liquidacion >= $${params.length + 1}`); params.push(fecha_desde); }
      if (fecha_hasta) { clauses.push(`l.fecha_liquidacion <= $${params.length + 1}::date + interval '1 day'`); params.push(fecha_hasta); }
      return { sql: clauses.length ? ' AND ' + clauses.join(' AND ') : '', params };
    };

    const df = dateFilter();
    const dfLiq = dateFilterLiq();

    const totalOT = await query(`SELECT COUNT(*)::int AS total FROM ordenes_trabajo ot WHERE ot.deleted_at IS NULL${df.sql}`, df.params);

    const porEstado = await query(`
      SELECT ot.estado, COUNT(*)::int AS count
      FROM ordenes_trabajo ot
      WHERE ot.deleted_at IS NULL${df.sql}
      GROUP BY ot.estado
    `, df.params);

    const porTipo = await query(`
      SELECT ot.tipo_mantenimiento, COUNT(*)::int AS count
      FROM ordenes_trabajo ot
      WHERE ot.deleted_at IS NULL${df.sql}
      GROUP BY ot.tipo_mantenimiento
    `, df.params);

    const esteMes = await query(`
      SELECT COUNT(*)::int AS count
      FROM ordenes_trabajo
      WHERE deleted_at IS NULL
        AND created_at >= date_trunc('month', NOW())
    `);

    const liquidadoLiqTotal = await query(`
      SELECT COALESCE(SUM(l.total_final), 0)::numeric(12,2) AS total
      FROM ot_liquidacion l
      JOIN ordenes_trabajo ot ON ot.id = l.orden_trabajo_id
      WHERE ot.deleted_at IS NULL${dfLiq.sql}
    `, dfLiq.params);

    const equiposConOT = await query(`
      SELECT COUNT(DISTINCT ot.equipo_id)::int AS total
      FROM ordenes_trabajo ot
      WHERE ot.deleted_at IS NULL${df.sql}
    `, df.params);

    const tecnicosActivos = await query(`
      SELECT COUNT(DISTINCT t.empleado_id)::int AS total
      FROM ot_tecnicos t
      JOIN ordenes_trabajo ot ON ot.id = t.orden_trabajo_id
      WHERE ot.deleted_at IS NULL
        AND ot.estado IN ('ABIERTA', 'EN_PROCESO')
    `);

    const proxPreventivos = await query(`
      SELECT COUNT(*)::int AS total
      FROM ordenes_trabajo
      WHERE deleted_at IS NULL
        AND tipo_mantenimiento = 'PREVENTIVO'
        AND estado IN ('ABIERTA', 'EN_PROCESO')
    `);

    // ─── Tendencias mensuales ────────────────────────────────
    const intervalMonths = meses - 1;
    const tendenciasCreadas = await query(`
      SELECT
        to_char(date_trunc('month', created_at), 'YYYY-MM') AS mes,
        COUNT(*)::int AS creadas
      FROM ordenes_trabajo
      WHERE deleted_at IS NULL
        AND created_at >= date_trunc('month', NOW()) - $1::INTERVAL
      GROUP BY date_trunc('month', created_at)
      ORDER BY mes
    `, [`${intervalMonths} months`]);

    const tendenciasLiquidadas = await query(`
      SELECT
        to_char(date_trunc('month', l.fecha_liquidacion), 'YYYY-MM') AS mes,
        COUNT(*)::int AS liquidadas
      FROM ot_liquidacion l
      JOIN ordenes_trabajo ot ON ot.id = l.orden_trabajo_id
      WHERE ot.deleted_at IS NULL
        AND l.fecha_liquidacion >= date_trunc('month', NOW()) - $1::INTERVAL
      GROUP BY date_trunc('month', l.fecha_liquidacion)
      ORDER BY mes
    `, [`${intervalMonths} months`]);

    // Combinar en un array de `meses` meses (completando con 0 los que falten)
    const trendMap = new Map();
    const lastIndex = meses - 1;
    for (let i = lastIndex; i >= 0; i--) {
      const m = new Date();
      m.setMonth(m.getMonth() - i);
      const key = m.toISOString().slice(0, 7); // 'YYYY-MM'
      const label = m.toLocaleDateString('es-CO', { month: 'short', year: '2-digit' });
      trendMap.set(key, { mes: key, label, creadas: 0, liquidadas: 0 });
    }

    for (const row of tendenciasCreadas.rows) {
      if (trendMap.has(row.mes)) trendMap.get(row.mes).creadas = row.creadas;
    }
    for (const row of tendenciasLiquidadas.rows) {
      if (trendMap.has(row.mes)) trendMap.get(row.mes).liquidadas = row.liquidadas;
    }

    return {
      total: totalOT.rows[0].total,
      por_estado: porEstado.rows,
      por_tipo: porTipo.rows,
      este_mes: esteMes.rows[0].count,
      liquidado_total: liquidadoLiqTotal.rows[0].total,
      equipos_con_ot: equiposConOT.rows[0].total,
      tecnicos_activos: tecnicosActivos.rows[0].total,
      preventivos_pendientes: proxPreventivos.rows[0].total,
      tendencias: Array.from(trendMap.values()),
    };
  }

  async searchInventario(q) {
      const result = await query(
          `SELECT 
            id, 
            referencia_sistema as sku, 
            codigo_interno, 
            nombre_interno as name, 
            nombre_comercial, 
            unidad_medida as unit, 
            precio_venta as unit_price, 
            stock_actual 
           FROM catalogo_completo 
           WHERE (nombre_comercial ILIKE $1 OR nombre_interno ILIKE $1 OR referencia_sistema ILIKE $1 OR codigo_interno ILIKE $1)
             AND activo_catalogo = true
           LIMIT 25`,
          [`%${q}%`]
      );
      return result.rows;
  }

  async addRepuesto(ot_id, data) {
      await this.verificarBloqueoCorte(ot_id);
      const { item_inventario_id, descripcion, cantidad, unidad, precio_unitario, origen, pm_insumo_id } = data;
      const total = cantidad * precio_unitario;

      const res = await query(
          `INSERT INTO ot_repuestos_insumos (orden_trabajo_id, item_inventario_id, descripcion, cantidad, unidad, precio_unitario, total, origen, pm_insumo_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
          [ot_id, item_inventario_id, descripcion, cantidad, unidad, precio_unitario, total, origen || 'MANUAL', pm_insumo_id || null]
      );
      return res.rows[0];
  }

  async updateRepuesto(ot_id, rid, data) {
      await this.verificarBloqueoCorte(ot_id, null, 'ot_repuestos_insumos', rid);
      const { cantidad, precio_unitario } = data;
      
      // Get current values if not provided
      const repRes = await query(`SELECT cantidad, precio_unitario FROM ot_repuestos_insumos WHERE id = $1 AND orden_trabajo_id = $2`, [rid, ot_id]);
      if(repRes.rows.length === 0) throw new Error("Repuesto no encontrado en esta OT");
      
      const newCant = cantidad !== undefined ? cantidad : repRes.rows[0].cantidad;
      const newPrice = precio_unitario !== undefined ? precio_unitario : repRes.rows[0].precio_unitario;
      const total = newCant * newPrice;

      const res = await query(
          `UPDATE ot_repuestos_insumos 
           SET cantidad = $1, precio_unitario = $2, total = $3 
           WHERE id = $4 AND orden_trabajo_id = $5 RETURNING *`,
          [newCant, newPrice, total, rid, ot_id]
      );
      return res.rows[0];
  }

  async removeRepuesto(ot_id, rid) {
      await this.verificarBloqueoCorte(ot_id, null, 'ot_repuestos_insumos', rid);
      await query(`DELETE FROM ot_repuestos_insumos WHERE id = $1 AND orden_trabajo_id = $2`, [rid, ot_id]);
      return true;
  }


  // ==========================================
  // LIQUIDACION (ATÓMICA)
  // ==========================================
  async liquidarOT(ot_id, notas_liquidacion, impuesto_pct, user_id, quote_id = null, quote_snapshot = null) {
      return await withTransaction(async (client) => {
          // 1. Verificar estado actual
          const otRes = await client.query(`SELECT estado, consecutivo, tipo_mantenimiento, equipo_id, horometro_final FROM ordenes_trabajo WHERE id = $1 FOR UPDATE`, [ot_id]);
          if(otRes.rows.length === 0) throw new Error("OT no encontrada.");
          if(otRes.rows[0].estado === 'LIQUIDADA' || otRes.rows[0].estado === 'CERRADA') {
              throw new Error(`La OT ya está ${otRes.rows[0].estado}`);
          }
          const consecutivo = otRes.rows[0].consecutivo;

          // 1.5 Verificar completitud documental (OT Firmada)
          const docCheckRes = await client.query(`SELECT puede_liquidar FROM ot_puede_liquidar WHERE id = $1`, [ot_id]);
          if (docCheckRes.rows.length > 0 && !docCheckRes.rows[0].puede_liquidar) {
              const err = new Error("No se puede liquidar la OT");
              err.codigo = "OT_FIRMADA_REQUERIDA";
              err.mensaje = "Debes subir la orden de trabajo firmada por el cliente antes de liquidar. Usa el botón 'Subir OT firmada' en la sección de documentos.";
              err.ot_consecutivo = consecutivo;
              throw err;
          }

          // 2. Sumar Mano de Obra (costo por horas × tarifa — sin modificar)
          const moRes = await client.query(`SELECT SUM(total_mano_obra) as sum_mo FROM ot_tecnicos WHERE orden_trabajo_id = $1`, [ot_id]);
          const costo_mano_obra = parseFloat(moRes.rows[0].sum_mo) || 0;

          // 2b. Sumar ítems adicionales de mano de obra (valor de venta)
          const moAdicRes = await client.query(
            `SELECT COALESCE(SUM(precio), 0) AS suma FROM ot_mano_obra_adicional WHERE orden_trabajo_id = $1`,
            [ot_id]
          );
          const total_mano_obra = costo_mano_obra + parseFloat(moAdicRes.rows[0].suma);

          // 3. Revisar Repuestos Múltiples e Inventario (Stock Constraint)
          //    Incluye tanto los de la plantilla PM como los manuales
          const repsReq = await client.query(`SELECT * FROM ot_repuestos_insumos WHERE orden_trabajo_id = $1 FOR UPDATE`, [ot_id]);
          
          let total_repuestos = 0;
          let insuficientes = [];

          for(const rep of repsReq.rows) {
              total_repuestos += parseFloat(rep.total);

              // Consultar el stock actual
              const invRes = await client.query(`SELECT stock_actual FROM inventario WHERE id = $1 FOR UPDATE`, [rep.item_inventario_id]);
              if(invRes.rows.length === 0) throw new Error(`Item ${rep.descripcion} no existe en inventario.`);
              
              const currentStock = parseFloat(invRes.rows[0].stock_actual);
              const requested = parseFloat(rep.cantidad);

              if(currentStock < requested) {
                  insuficientes.push(`${rep.descripcion}: requiere ${requested}, disponible ${currentStock}`);
              }
          }

          if(insuficientes.length > 0) {
              throw new Error(`Stock insuficiente para liquidar: \n${insuficientes.join('\n')}`);
          }

          // 4. Descargar de Inventario
          for(const rep of repsReq.rows) {
              const requested = parseFloat(rep.cantidad);
              
              await registrarMovimiento({
                  inventario_id: rep.item_inventario_id,
                  tipo_movimiento: 'SALIDA_OT',
                  cantidad: requested,
                  numero_documento: consecutivo,
                  ot_id: ot_id,
                  notas: `Descargo automático por liquidación de OT ${consecutivo}`,
                  registrado_por: user_id
              }, client);

              await client.query(`UPDATE ot_repuestos_insumos SET descargado = TRUE, fecha_descargo = NOW() WHERE id = $1`, [rep.id]);
          }

          // Sumar repuestos de la cotización si existe
          if (quote_id && quote_snapshot && Array.isArray(quote_snapshot.items)) {
              const quoteSubtotal = quote_snapshot.items.reduce((acc, it) => {
                  const qty = parseFloat(it.quantity) || 0;
                  const price = parseFloat(it.unit_price) || 0;
                  const discount = parseFloat(it.discount) || 0;
                  return acc + (qty * price * (1 - discount / 100));
              }, 0);
              total_repuestos += quoteSubtotal;
          }

          // 5. Crear Registro Liquidación
          const subtotal = total_mano_obra + total_repuestos;
          const pct = impuesto_pct || 19.0;
          const impuesto_valor = subtotal * (pct / 100);
          const total_final = subtotal + impuesto_valor;

          await client.query(`
              INSERT INTO ot_liquidacion (orden_trabajo_id, total_mano_obra, total_repuestos, subtotal, impuesto_pct, impuesto_valor, total_final, liquidado_por, notas_liquidacion, quote_id, quote_snapshot)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          `, [ot_id, total_mano_obra, total_repuestos, subtotal, pct, impuesto_valor, total_final, user_id, notas_liquidacion, quote_id, quote_snapshot ? JSON.stringify(quote_snapshot) : null]);

          // 6. Cambiar estado
          await client.query(`UPDATE ordenes_trabajo SET estado = 'LIQUIDADA', updated_at = NOW() WHERE id = $1`, [ot_id]);

          // 6.5 Actualizar automáticamente el horómetro del equipo (si horometro_final es mayor)
          const { equipo_id, horometro_final } = otRes.rows[0];
          if (equipo_id && horometro_final !== null && horometro_final !== undefined) {
              const finalHoro = parseFloat(horometro_final);
              if (!isNaN(finalHoro) && finalHoro >= 0) {
                  await client.query(`
                      UPDATE equipos SET
                        horometro_actual = GREATEST(horometro_actual, $1),
                        fecha_horometro  = CURRENT_DATE,
                        updated_at       = NOW()
                      WHERE id = $2;
                  `, [finalHoro, equipo_id]);
              }
          }

          // 7. Si hay cotización, aceptar atómicamente la cotización (deduce su stock interno)
          if (quote_id) {
              await quotesService.changeStatus(quote_id, 'accepted', user_id, client);
          }

          // 8. Liberar el equipo a OPERATIVO si no hay otras OTs activas
          const userStr = user_id ? `Usuario ID ${user_id}` : 'Sistema';
          if (equipo_id) {
            const eqRes = await client.query(`
              SELECT e.estado, c.name AS empresa_nombre 
              FROM equipos e 
              LEFT JOIN companies c ON e.empresa_id = c.id 
              WHERE e.id = $1`, [equipo_id]);
            const current_eq_state = eqRes.rows[0]?.estado;
            const empresa_nombre = eqRes.rows[0]?.empresa_nombre || '';
            if (current_eq_state && current_eq_state !== 'OPERATIVO' && empresa_nombre.toUpperCase().startsWith('CARGAR')) {
              const otrasActivasRes = await client.query(
                `SELECT COUNT(*) AS total
                 FROM ordenes_trabajo
                 WHERE equipo_id = $1
                   AND id != $2
                   AND estado NOT IN ('LIQUIDADA', 'CERRADA', 'ANULADA')
                   AND deleted_at IS NULL`,
                [equipo_id, ot_id]
              );
              const otrasActivas = parseInt(otrasActivasRes.rows[0]?.total || 0);

              if (otrasActivas === 0) {
                const motivo = `Liberado por liquidación de OT ${consecutivo}`;
                await client.query(
                  `UPDATE equipos SET 
                    estado = 'OPERATIVO',
                    motivo_estado = $1,
                    fecha_cambio_estado = CURRENT_DATE,
                    actualizado_por = $2,
                    updated_at = NOW()
                   WHERE id = $3`,
                  [motivo, userStr, equipo_id]
                );

                await client.query(
                  `INSERT INTO equipos_historial_estado (
                    equipo_id, estado_anterior, estado_nuevo, motivo, cambiado_por
                  ) VALUES ($1, $2, $3, $4, $5)`,
                  [equipo_id, current_eq_state, 'OPERATIVO', motivo, userStr]
                );
              }
            }
          }

          return {
            success: true,
            message: 'La OT fue liquidada y el inventario descargado con éxito y el horómetro del equipo actualizado.',
            costo_mano_obra,
            total_mano_obra
          };
      });
  }

  // ==========================================
  // MANO DE OBRA — ÍTEMS ADICIONALES
  // ==========================================

  async addManoObraAdicional(ot_id, data, user_id) {
    await this.verificarBloqueoCorte(ot_id);
    const { descripcion, precio } = data;
    if (!descripcion || descripcion.trim() === '') throw new Error('La descripción es requerida');
    const res = await query(
      `INSERT INTO ot_mano_obra_adicional (orden_trabajo_id, descripcion, precio, created_by)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [ot_id, descripcion.trim(), parseFloat(precio) || 0, user_id || null]
    );
    return res.rows[0];
  }

  async removeManoObraAdicional(ot_id, item_id) {
    await this.verificarBloqueoCorte(ot_id, null, 'ot_mano_obra_adicional', item_id);
    await query(
      `DELETE FROM ot_mano_obra_adicional WHERE id = $1 AND orden_trabajo_id = $2`,
      [item_id, ot_id]
    );
    return true;
  }

}
