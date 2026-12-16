import { query } from '../../config/database.js';
import { ESTADO_CALCULADO_SQL } from './contratos.constants.js';

const CAMPOS_CONTRATO = `
  c.id,
  c.empresa_id,
  c.codigo,
  c.objeto,
  to_char(c.fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
  to_char(c.fecha_fin, 'YYYY-MM-DD') AS fecha_fin,
  c.periodicidad_ajuste_meses,
  to_char(c.fecha_proximo_ajuste, 'YYYY-MM-DD') AS fecha_proximo_ajuste,
  c.tarifa_vigente,
  c.moneda,
  c.unidad_tarifa,
  c.criterio_ajuste,
  c.valor_criterio,
  c.estado,
  c.documento_id,
  c.documento_url,
  c.observaciones,
  to_char(c.anulado_at, 'YYYY-MM-DD') AS anulado_at,
  c.motivo_anulacion,
  c.created_by,
  c.updated_by,
  c.created_at,
  c.updated_at,
  co.name AS empresa_nombre,
  co.nit AS empresa_nit,
  ${ESTADO_CALCULADO_SQL} AS estado_calculado,
  (c.fecha_proximo_ajuste - CURRENT_DATE) AS dias_para_ajuste,
  rp.usuario_id AS responsable_principal_id,
  rp.nombre AS responsable_principal_nombre,
  rp.email AS responsable_principal_email,
  d.nombre_original AS documento_nombre,
  d.mime_type AS documento_mime
`;

const FROM_CONTRATO = `
  FROM contratos c
  JOIN companies co ON co.id = c.empresa_id
  LEFT JOIN LATERAL (
    SELECT u.id AS usuario_id, u.full_name AS nombre, u.email
    FROM contrato_responsables cr
    JOIN users u ON u.id = cr.usuario_id
    WHERE cr.contrato_id = c.id AND cr.activo = TRUE AND cr.tipo = 'PRINCIPAL'
    ORDER BY cr.created_at ASC
    LIMIT 1
  ) rp ON TRUE
  LEFT JOIN documentos d ON d.id = c.documento_id
`;

const CAMPOS_AJUSTE = `
  a.id,
  a.contrato_id,
  to_char(a.fecha_efectiva, 'YYYY-MM-DD') AS fecha_efectiva,
  a.tarifa_anterior,
  a.tarifa_nueva,
  a.porcentaje,
  a.nota,
  a.aplicado_por,
  u.full_name AS aplicado_por_nombre,
  a.created_at
`;

function ejecutar(client, texto, params) {
  return client ? client.query(texto, params) : query(texto, params);
}

function construirFiltros({ search, estado, empresa_id, desde, hasta }) {
  const condiciones = [];
  const params = [];

  if (search) {
    params.push(`%${search}%`);
    const n = params.length;
    condiciones.push(
      `(c.codigo ILIKE $${n} OR co.name ILIKE $${n} OR co.nit ILIKE $${n} OR c.objeto ILIKE $${n})`
    );
  }
  if (estado) {
    params.push(estado);
    condiciones.push(`${ESTADO_CALCULADO_SQL} = $${params.length}`);
  }
  if (empresa_id) {
    params.push(empresa_id);
    condiciones.push(`c.empresa_id = $${params.length}`);
  }
  if (desde) {
    params.push(desde);
    condiciones.push(`c.fecha_proximo_ajuste >= $${params.length}`);
  }
  if (hasta) {
    params.push(hasta);
    condiciones.push(`c.fecha_proximo_ajuste <= $${params.length}`);
  }

  return {
    where: condiciones.length ? `WHERE ${condiciones.join(' AND ')}` : '',
    params,
  };
}

export class ContratosRepository {
  async listar(filtros) {
    const { page, limit } = filtros;
    const { where, params } = construirFiltros(filtros);

    const conteo = await query(
      `SELECT COUNT(*)::int AS total
       FROM contratos c
       JOIN companies co ON co.id = c.empresa_id
       ${where}`,
      params
    );

    const offset = (page - 1) * limit;
    const filas = await query(
      `SELECT ${CAMPOS_CONTRATO}
       ${FROM_CONTRATO}
       ${where}
       ORDER BY
         CASE WHEN c.estado = 'VIGENTE' THEN 0 ELSE 1 END,
         c.fecha_proximo_ajuste ASC,
         c.created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    return { filas: filas.rows, total: conteo.rows[0].total };
  }

  async obtenerPorId(id, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT ${CAMPOS_CONTRATO}
       ${FROM_CONTRATO}
       WHERE c.id = $1`,
      [id]
    );
    return resultado.rows[0] || null;
  }

  async obtenerBasicoParaActualizar(id, client) {
    const resultado = await ejecutar(
      client,
      `SELECT id, empresa_id, codigo, estado, tarifa_vigente, objeto, moneda,
              unidad_tarifa, criterio_ajuste, valor_criterio, documento_url, observaciones,
              to_char(fecha_inicio, 'YYYY-MM-DD') AS fecha_inicio,
              to_char(fecha_fin, 'YYYY-MM-DD') AS fecha_fin,
              to_char(fecha_proximo_ajuste, 'YYYY-MM-DD') AS fecha_proximo_ajuste,
              periodicidad_ajuste_meses
       FROM contratos WHERE id = $1 FOR UPDATE`,
      [id]
    );
    return resultado.rows[0] || null;
  }

  async existeCodigo(empresaId, codigo, excluirId = null, client = null) {
    const params = [empresaId, codigo];
    let filtro = '';
    if (excluirId) {
      params.push(excluirId);
      filtro = 'AND id <> $3';
    }
    const resultado = await ejecutar(
      client,
      `SELECT 1 FROM contratos WHERE empresa_id = $1 AND codigo = $2 ${filtro} LIMIT 1`,
      params
    );
    return resultado.rowCount > 0;
  }

  async crear(datos, client) {
    const resultado = await ejecutar(
      client,
      `INSERT INTO contratos (
         empresa_id, codigo, objeto, fecha_inicio, fecha_fin,
         periodicidad_ajuste_meses, fecha_proximo_ajuste,
         tarifa_vigente, moneda, unidad_tarifa,
         criterio_ajuste, valor_criterio,
         documento_url, observaciones, created_by
       ) VALUES (
         $1, $2, $3, $4, $5,
         $6::smallint,
         COALESCE($7::date, ($4::date + (($6::smallint)::text || ' months')::interval)::date),
         $8, $9, $10,
         $11, $12,
         $13, $14, $15
       )
       RETURNING id`,
      [
        datos.empresa_id,
        datos.codigo,
        datos.objeto,
        datos.fecha_inicio,
        datos.fecha_fin,
        datos.periodicidad_ajuste_meses,
        datos.fecha_proximo_ajuste,
        datos.tarifa_vigente,
        datos.moneda,
        datos.unidad_tarifa,
        datos.criterio_ajuste || null,
        datos.valor_criterio ?? null,
        datos.documento_url,
        datos.observaciones,
        datos.usuario_id,
      ]
    );
    return resultado.rows[0].id;
  }

  async actualizar(id, datos, client) {
    const resultado = await ejecutar(
      client,
      `UPDATE contratos SET
         empresa_id = $2,
         codigo = $3,
         objeto = $4,
         fecha_inicio = $5,
         fecha_fin = $6,
         periodicidad_ajuste_meses = $7,
         fecha_proximo_ajuste = $8,
         tarifa_vigente = $9,
         moneda = $10,
         unidad_tarifa = $11,
         criterio_ajuste = $12,
         valor_criterio = $13,
         documento_url = $14,
         observaciones = $15,
         updated_by = $16,
         updated_at = NOW()
       WHERE id = $1
       RETURNING id`,
      [
        id,
        datos.empresa_id,
        datos.codigo,
        datos.objeto,
        datos.fecha_inicio,
        datos.fecha_fin,
        datos.periodicidad_ajuste_meses,
        datos.fecha_proximo_ajuste,
        datos.tarifa_vigente,
        datos.moneda,
        datos.unidad_tarifa,
        datos.criterio_ajuste || null,
        datos.valor_criterio ?? null,
        datos.documento_url,
        datos.observaciones,
        datos.usuario_id,
      ]
    );
    return resultado.rows[0] || null;
  }

  async anular(id, motivo, usuarioId, client) {
    const resultado = await ejecutar(
      client,
      `UPDATE contratos SET
         estado = 'ANULADO',
         motivo_anulacion = $2,
         anulado_por = $3,
         anulado_at = NOW(),
         updated_by = $3,
         updated_at = NOW()
       WHERE id = $1 AND estado <> 'ANULADO'
       RETURNING id`,
      [id, motivo, usuarioId]
    );
    return resultado.rows[0] || null;
  }

  async actualizarDocumento(id, documentoId, usuarioId, client) {
    await ejecutar(
      client,
      `UPDATE contratos SET documento_id = $2, updated_by = $3, updated_at = NOW()
       WHERE id = $1`,
      [id, documentoId, usuarioId]
    );
  }

  async reemplazarResponsables(contratoId, responsables, client) {
    await ejecutar(client, 'DELETE FROM contrato_responsables WHERE contrato_id = $1', [contratoId]);
    if (!responsables.length) return;

    const valores = [];
    const params = [contratoId];
    responsables.forEach((responsable) => {
      params.push(responsable.usuario_id, responsable.tipo);
      valores.push(`($1, $${params.length - 1}, $${params.length})`);
    });

    await ejecutar(
      client,
      `INSERT INTO contrato_responsables (contrato_id, usuario_id, tipo)
       VALUES ${valores.join(', ')}`,
      params
    );
  }

  async listarResponsables(contratoId, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT cr.id, cr.usuario_id, cr.tipo, cr.activo,
              u.full_name AS nombre, u.email
       FROM contrato_responsables cr
       JOIN users u ON u.id = cr.usuario_id
       WHERE cr.contrato_id = $1
       ORDER BY CASE cr.tipo WHEN 'PRINCIPAL' THEN 0 ELSE 1 END, u.full_name`,
      [contratoId]
    );
    return resultado.rows;
  }

  async listarAjustes(contratoId) {
    const resultado = await query(
      `SELECT ${CAMPOS_AJUSTE}
       FROM contrato_ajustes a
       LEFT JOIN users u ON u.id = a.aplicado_por
       WHERE a.contrato_id = $1
       ORDER BY a.fecha_efectiva DESC, a.created_at DESC`,
      [contratoId]
    );
    return resultado.rows;
  }

  async insertarAjuste(datos, client) {
    const resultado = await ejecutar(
      client,
      `INSERT INTO contrato_ajustes (
         contrato_id, fecha_efectiva, tarifa_anterior, tarifa_nueva,
         porcentaje, aplicado_por, nota
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        datos.contrato_id,
        datos.fecha_efectiva,
        datos.tarifa_anterior,
        datos.tarifa_nueva,
        datos.porcentaje,
        datos.aplicado_por,
        datos.nota,
      ]
    );
    return resultado.rows[0];
  }

  /**
   * Suma meses conservando el día ancla del contrato (p. ej. 31-ago + 6m →
   * 28-feb → 31-ago, en lugar de derivar a 28-ago). Si el mes destino es más
   * corto, se usa su último día.
   */
  async calcularSiguienteCiclo(fecha, meses, diaAncla = null, client = null) {
    const [anio, mes, dia] = String(fecha).slice(0, 10).split('-').map(Number);
    const ancla = Number(diaAncla) || dia;
    const total = anio * 12 + (mes - 1) + Number(meses);
    const nuevoAnio = Math.floor(total / 12);
    const nuevoMes = (total % 12) + 1;
    const ultimoDia = new Date(Date.UTC(nuevoAnio, nuevoMes, 0)).getUTCDate();
    const nuevoDia = Math.min(ancla, ultimoDia);
    return `${nuevoAnio}-${String(nuevoMes).padStart(2, '0')}-${String(nuevoDia).padStart(2, '0')}`;
  }

  async actualizarCiclo(id, { tarifa, fechaProximoAjuste, usuarioId }, client) {
    await ejecutar(
      client,
      `UPDATE contratos SET
         tarifa_vigente = $2,
         fecha_proximo_ajuste = $3,
         updated_by = $4,
         updated_at = NOW()
       WHERE id = $1`,
      [id, tarifa, fechaProximoAjuste, usuarioId]
    );
  }

  async cancelarAlertasPendientes(contratoId, desdeCiclo, client) {
    const resultado = await ejecutar(
      client,
      `UPDATE contrato_alertas SET
         estado = 'CANCELADA',
         updated_at = NOW()
       WHERE contrato_id = $1
         AND estado = 'PENDIENTE'
         AND ciclo_ajuste >= $2
       RETURNING id, canal, graph_event_id, usuario_id`,
      [contratoId, desdeCiclo]
    );
    return resultado.rows;
  }

  async cancelarTodasAlertasPendientes(contratoId, client) {
    return this.cancelarAlertasPendientes(contratoId, '1900-01-01', client);
  }

  /**
   * Cancela las alertas que ya no deben existir al anular un contrato:
   * las pendientes de cualquier canal y los eventos de calendario ya creados.
   * Los correos ya enviados se conservan como histórico.
   */
  async cancelarAlertasDelContrato(contratoId, client = null) {
    const resultado = await ejecutar(
      client,
      `UPDATE contrato_alertas SET
         estado = 'CANCELADA',
         updated_at = NOW()
       WHERE contrato_id = $1
         AND (
           estado = 'PENDIENTE'
           OR (estado = 'ENVIADA' AND canal = 'CALENDARIO')
         )
       RETURNING id, canal, graph_event_id, usuario_id`,
      [contratoId]
    );
    return resultado.rows;
  }

  async alertasCalendarioConEvento(contratoId, ciclo, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT a.id, a.tipo_alerta, a.usuario_id, a.graph_event_id,
              to_char(a.fecha_programada, 'YYYY-MM-DD') AS fecha_programada,
              u.email AS usuario_email
       FROM contrato_alertas a
       JOIN users u ON u.id = a.usuario_id
       WHERE a.contrato_id = $1
         AND a.ciclo_ajuste = $2
         AND a.canal = 'CALENDARIO'
         AND a.estado = 'ENVIADA'
         AND a.graph_event_id IS NOT NULL`,
      [contratoId, ciclo]
    );
    return resultado.rows;
  }

  async moverAlertaCiclo(id, { ciclo, fechaProgramada }, client = null) {
    await ejecutar(
      client,
      `UPDATE contrato_alertas SET
         ciclo_ajuste = $2,
         fecha_programada = $3,
         updated_at = NOW()
       WHERE id = $1`,
      [id, ciclo, fechaProgramada]
    );
  }

  async cancelarAlerta(id, client = null) {
    await ejecutar(
      client,
      `UPDATE contrato_alertas SET estado = 'CANCELADA', updated_at = NOW() WHERE id = $1`,
      [id]
    );
  }

  async resumen(client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT
         COUNT(*) FILTER (WHERE ${ESTADO_CALCULADO_SQL} = 'VIGENTE')::int AS vigentes,
         COUNT(*) FILTER (WHERE ${ESTADO_CALCULADO_SQL} = 'POR_AJUSTAR')::int AS por_ajustar,
         COUNT(*) FILTER (WHERE ${ESTADO_CALCULADO_SQL} = 'VENCIDO')::int AS vencidos,
         COUNT(*) FILTER (WHERE c.estado = 'ANULADO')::int AS anulados,
         COUNT(*) FILTER (WHERE c.estado = 'TERMINADO')::int AS terminados,
         COUNT(*)::int AS total
       FROM contratos c`,
      []
    );
    return resultado.rows[0];
  }

  async listarParaExportar(filtros) {
    const { where, params } = construirFiltros(filtros);
    const resultado = await query(
      `SELECT ${CAMPOS_CONTRATO}
       ${FROM_CONTRATO}
       ${where}
       ORDER BY co.name ASC, c.codigo ASC`,
      params
    );
    return resultado.rows;
  }

  async listarAlertas(contratoId) {
    const resultado = await query(
      `SELECT a.id, a.contrato_id,
              to_char(a.ciclo_ajuste, 'YYYY-MM-DD') AS ciclo_ajuste,
              a.tipo_alerta, a.canal,
              to_char(a.fecha_programada, 'YYYY-MM-DD') AS fecha_programada,
              a.estado, a.reintentable, a.graph_event_id, a.intentos,
              a.ultimo_error, a.ultimo_error_codigo,
              a.destinatarios_email,
              a.enviada_at, a.evento_borrado_at, a.updated_at,
              a.usuario_id, u.full_name AS usuario_nombre
       FROM contrato_alertas a
       LEFT JOIN users u ON u.id = a.usuario_id
       WHERE a.contrato_id = $1
       ORDER BY a.ciclo_ajuste DESC, a.fecha_programada ASC, a.tipo_alerta`,
      [contratoId]
    );
    return resultado.rows;
  }

  async obtenerAlerta(id) {
    const resultado = await query(
      `SELECT a.*, c.codigo, c.estado AS contrato_estado,
              co.name AS empresa_nombre
       FROM contrato_alertas a
       JOIN contratos c ON c.id = a.contrato_id
       JOIN companies co ON co.id = c.empresa_id
       WHERE a.id = $1`,
      [id]
    );
    return resultado.rows[0] || null;
  }

  async actualizarAlerta(id, campos) {
    const asignaciones = [];
    const params = [id];
    const permitidos = [
      'estado',
      'reintentable',
      'graph_event_id',
      'intentos',
      'ultimo_error',
      'ultimo_error_codigo',
      'enviada_at',
      'evento_borrado_at',
      'destinatarios_email',
      'fecha_programada',
    ];

    for (const campo of permitidos) {
      if (Object.prototype.hasOwnProperty.call(campos, campo)) {
        params.push(campos[campo]);
        asignaciones.push(`${campo} = $${params.length}`);
      }
    }
    if (!asignaciones.length) return;
    asignaciones.push('updated_at = NOW()');

    await query(
      `UPDATE contrato_alertas SET ${asignaciones.join(', ')} WHERE id = $1`,
      params
    );
  }

  async obtenerConfig(client = null) {
    await ejecutar(
      client,
      'INSERT INTO contratos_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING'
    );
    const resultado = await ejecutar(client, 'SELECT * FROM contratos_config WHERE id = 1');
    return resultado.rows[0];
  }

  async actualizarConfig(datos, usuarioId, client = null) {
    const resultado = await ejecutar(
      client,
      `UPDATE contratos_config SET
         dias_alertas = $1,
         dias_escalamiento = $2,
         roles_destinatarios = $3,
         roles_escalamiento = $4,
         recordatorio_minutos = $5,
         evento_dia_ajuste = $6,
         actualizado_por = $7,
         updated_at = NOW()
       WHERE id = 1
       RETURNING *`,
      [
        datos.dias_alertas,
        datos.dias_escalamiento,
        datos.roles_destinatarios,
        datos.roles_escalamiento,
        datos.recordatorio_minutos,
        datos.evento_dia_ajuste,
        usuarioId,
      ]
    );
    return resultado.rows[0];
  }

  async tipoDocumentoContrato(client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, nombre FROM tipos_documento WHERE slug = 'contrato' LIMIT 1`,
      []
    );
    return resultado.rows[0] || null;
  }

  async empresaPorId(id, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, name, nit FROM companies WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    return resultado.rows[0] || null;
  }

  async empresaPorNit(nit, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, name, nit FROM companies
       WHERE regexp_replace(COALESCE(nit, ''), '[^0-9A-Za-z]', '', 'g') = $1
         AND deleted_at IS NULL
       LIMIT 1`,
      [nit]
    );
    return resultado.rows[0] || null;
  }

  async usuarioPorEmail(email, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, full_name, email FROM users
       WHERE lower(email) = lower($1) AND COALESCE(is_active, TRUE) = TRUE
       LIMIT 1`,
      [email]
    );
    return resultado.rows[0] || null;
  }

  async usuarioPorId(id, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, full_name, email FROM users
       WHERE id = $1 AND COALESCE(is_active, TRUE) = TRUE`,
      [id]
    );
    return resultado.rows[0] || null;
  }

  async listarRoles(client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT slug, nombre FROM roles WHERE activo = TRUE ORDER BY nombre`,
      []
    );
    return resultado.rows;
  }

  async rolesExistentes(slugs, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT slug FROM roles WHERE activo = TRUE AND slug = ANY($1::text[])`,
      [slugs]
    );
    return resultado.rows.map((fila) => fila.slug);
  }

  async usuariosPorRoles(slugs, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT DISTINCT u.id, u.full_name, u.email, r.slug AS rol
       FROM users u
       JOIN roles r ON r.id = u.rol_id
       WHERE COALESCE(u.is_active, TRUE) = TRUE
         AND r.slug = ANY($1::text[])
       ORDER BY u.full_name`,
      [slugs]
    );
    return resultado.rows;
  }

  async listarUsuariosActivos(search = '') {
    const params = [];
    let filtro = '';
    if (search) {
      params.push(`%${search}%`);
      filtro = 'AND (u.full_name ILIKE $1 OR u.email ILIKE $1)';
    }
    const resultado = await query(
      `SELECT u.id, u.full_name AS nombre, u.email
       FROM users u
       WHERE COALESCE(u.is_active, TRUE) = TRUE ${filtro}
       ORDER BY u.full_name ASC
       LIMIT 50`,
      params
    );
    return resultado.rows;
  }

  async usuariosPorIds(ids, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT u.id, u.full_name, u.email, r.slug AS rol
       FROM users u
       LEFT JOIN roles r ON r.id = u.rol_id
       WHERE COALESCE(u.is_active, TRUE) = TRUE
         AND u.id = ANY($1::uuid[])
       ORDER BY u.full_name`,
      [ids]
    );
    return resultado.rows;
  }

  async contratosParaAlertas(client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT c.id, c.codigo, c.empresa_id, c.estado, c.moneda, c.tarifa_vigente,
              to_char(c.fecha_proximo_ajuste, 'YYYY-MM-DD') AS fecha_proximo_ajuste,
              co.name AS empresa_nombre
       FROM contratos c
       JOIN companies co ON co.id = c.empresa_id
       WHERE c.estado = 'VIGENTE'
         AND (c.fecha_fin IS NULL OR c.fecha_fin >= CURRENT_DATE)
       ORDER BY c.fecha_proximo_ajuste ASC`,
      []
    );
    return resultado.rows;
  }

  /**
   * Persiste el estado TERMINADO de los contratos cuya fecha_fin ya pasó.
   * Devuelve los ids afectados para cancelar sus alertas pendientes.
   */
  async contratosVencidosParaTerminar(client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id FROM contratos
       WHERE estado = 'VIGENTE'
         AND fecha_fin IS NOT NULL
         AND fecha_fin < CURRENT_DATE`,
      []
    );
    return resultado.rows.map((fila) => fila.id);
  }

  async marcarTerminados(client = null) {
    const resultado = await ejecutar(
      client,
      `UPDATE contratos SET estado = 'TERMINADO', updated_at = NOW()
       WHERE estado = 'VIGENTE'
         AND fecha_fin IS NOT NULL
         AND fecha_fin < CURRENT_DATE
       RETURNING id`,
      []
    );
    return resultado.rows.map((fila) => fila.id);
  }

  async cancelarAlertasPendientesDeContratos(ids, client = null) {
    if (!ids.length) return [];
    const resultado = await ejecutar(
      client,
      `UPDATE contrato_alertas SET estado = 'CANCELADA', updated_at = NOW()
       WHERE contrato_id = ANY($1::uuid[]) AND estado = 'PENDIENTE'
       RETURNING id, canal, graph_event_id, usuario_id`,
      [ids]
    );
    return resultado.rows;
  }

  async cancelarCalendarioDeUsuarios(contratoId, ciclo, usuarioIds, client = null) {
    if (!usuarioIds.length) return [];
    const resultado = await ejecutar(
      client,
      `UPDATE contrato_alertas SET estado = 'CANCELADA', updated_at = NOW()
       WHERE contrato_id = $1
         AND ciclo_ajuste = $2
         AND canal = 'CALENDARIO'
         AND usuario_id = ANY($3::uuid[])
         AND estado IN ('PENDIENTE', 'ENVIADA')
       RETURNING id, graph_event_id, usuario_id`,
      [contratoId, ciclo, usuarioIds]
    );
    return resultado.rows;
  }

  async alertasEmailPendientesCiclo(contratoId, ciclo, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, tipo_alerta
       FROM contrato_alertas
       WHERE contrato_id = $1
         AND ciclo_ajuste = $2
         AND canal = 'EMAIL'
         AND estado = 'PENDIENTE'`,
      [contratoId, ciclo]
    );
    return resultado.rows;
  }

  async responsablesActivos(contratoId, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT cr.usuario_id, cr.tipo, u.full_name AS nombre, u.email
       FROM contrato_responsables cr
       JOIN users u ON u.id = cr.usuario_id
       WHERE cr.contrato_id = $1 AND cr.activo = TRUE
       ORDER BY CASE cr.tipo WHEN 'PRINCIPAL' THEN 0 ELSE 1 END`,
      [contratoId]
    );
    return resultado.rows;
  }

  async pendientesParaUsuario(usuarioId, rolesGlobales) {
    const resultado = await query(
      `SELECT c.id, c.codigo, co.name AS empresa_nombre,
              to_char(c.fecha_proximo_ajuste, 'YYYY-MM-DD') AS fecha_proximo_ajuste,
              (c.fecha_proximo_ajuste - CURRENT_DATE)::int AS dias_para_ajuste,
              ${ESTADO_CALCULADO_SQL} AS estado_calculado
       FROM contratos c
       JOIN companies co ON co.id = c.empresa_id
       WHERE c.estado = 'VIGENTE'
         AND (c.fecha_fin IS NULL OR c.fecha_fin >= CURRENT_DATE)
         AND c.fecha_proximo_ajuste <= CURRENT_DATE + 60
         AND (
           EXISTS (
             SELECT 1 FROM contrato_responsables cr
             WHERE cr.contrato_id = c.id AND cr.usuario_id = $1 AND cr.activo = TRUE
           )
           OR EXISTS (
             SELECT 1 FROM users u
             JOIN roles r ON r.id = u.rol_id
             WHERE u.id = $1 AND r.slug = ANY($2::text[])
           )
         )
       ORDER BY c.fecha_proximo_ajuste ASC
       LIMIT 10`,
      [usuarioId, rolesGlobales]
    );
    return resultado.rows;
  }

  async alertasPendientesDeEnvio(limite = 200, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT a.*, c.codigo, c.estado AS contrato_estado,
              to_char(c.fecha_proximo_ajuste, 'YYYY-MM-DD') AS fecha_proximo_ajuste,
              co.name AS empresa_nombre
       FROM contrato_alertas a
       JOIN contratos c ON c.id = a.contrato_id
       JOIN companies co ON co.id = c.empresa_id
       WHERE a.canal = 'EMAIL'
         AND (
           (a.estado = 'PENDIENTE' AND a.fecha_programada <= CURRENT_DATE)
           OR (
             a.estado = 'ERROR'
             AND a.reintentable = TRUE
             AND a.intentos < 5
             AND a.fecha_programada >= CURRENT_DATE - 3
           )
         )
       ORDER BY a.fecha_programada ASC, a.id ASC
       LIMIT $1`,
      [limite]
    );
    return resultado.rows;
  }

  async alertasCalendarioPendientes(limite = 500, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT a.*, c.codigo, c.estado AS contrato_estado,
              to_char(c.fecha_proximo_ajuste, 'YYYY-MM-DD') AS fecha_proximo_ajuste,
              co.name AS empresa_nombre,
              u.email AS usuario_email,
              u.full_name AS usuario_nombre,
              cfg.recordatorio_minutos
       FROM contrato_alertas a
       JOIN contratos c ON c.id = a.contrato_id
       JOIN companies co ON co.id = c.empresa_id
       JOIN users u ON u.id = a.usuario_id
       CROSS JOIN contratos_config cfg
       WHERE a.canal = 'CALENDARIO'
         AND (
           a.estado = 'PENDIENTE'
           OR (
             a.estado = 'ERROR'
             AND (
               -- Un buzón fuera de la política de Graph (403) depende de un
               -- administrador externo: se reintenta con espera creciente
               -- (1, 2, 4, 8, 16 y luego cada 30 días) en vez de a diario.
               (
                 a.ultimo_error_codigo = '403'
                 AND a.updated_at <=
                   NOW() -
                   (LEAST(POWER(2, GREATEST(a.intentos - 1, 0)), 30)::int || ' days')::interval
               )
               OR (
                 a.ultimo_error_codigo IS DISTINCT FROM '403'
                 AND a.reintentable = TRUE
                 AND a.intentos < 5
               )
             )
           )
         )
         AND a.fecha_programada <= CURRENT_DATE + 30
       ORDER BY a.fecha_programada ASC, a.id ASC
       LIMIT $1`,
      [limite]
    );
    return resultado.rows;
  }

  async alertasCalendarioDelCiclo(contratoId, ciclo, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, tipo_alerta, usuario_id, estado, graph_event_id, evento_borrado_at,
              to_char(fecha_programada, 'YYYY-MM-DD') AS fecha_programada
       FROM contrato_alertas
       WHERE contrato_id = $1
         AND ciclo_ajuste = $2
         AND canal = 'CALENDARIO'
       ORDER BY id`,
      [contratoId, ciclo]
    );
    return resultado.rows;
  }

  async alertasDeContratoYCiclo(contratoId, ciclo, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT id, tipo_alerta, canal, usuario_id, estado, graph_event_id,
              to_char(fecha_programada, 'YYYY-MM-DD') AS fecha_programada
       FROM contrato_alertas
       WHERE contrato_id = $1 AND ciclo_ajuste = $2`,
      [contratoId, ciclo]
    );
    return resultado.rows;
  }

  async alertasCalendarioCanceladas(limite = 200, client = null) {
    const resultado = await ejecutar(
      client,
      `SELECT a.id, a.graph_event_id, u.email AS usuario_email
       FROM contrato_alertas a
       LEFT JOIN users u ON u.id = a.usuario_id
       WHERE a.canal = 'CALENDARIO'
         AND a.estado = 'CANCELADA'
         AND a.graph_event_id IS NOT NULL
         AND a.evento_borrado_at IS NULL
       ORDER BY a.updated_at ASC
       LIMIT $1`,
      [limite]
    );
    return resultado.rows;
  }

  async registrarAlerta(datos, client = null) {
    const resultado = await ejecutar(
      client,
      `INSERT INTO contrato_alertas (
         contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id,
         destinatarios_email, fecha_programada, graph_event_id
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT DO NOTHING
       RETURNING *`,
      [
        datos.contrato_id,
        datos.ciclo_ajuste,
        datos.tipo_alerta,
        datos.canal,
        datos.usuario_id || null,
        datos.destinatarios_email || [],
        datos.fecha_programada,
        datos.graph_event_id || null,
      ]
    );
    return resultado.rows[0] || null;
  }
}

export const contratosRepository = new ContratosRepository();
