import 'dotenv/config';
import fs from 'fs';
import os from 'os';
import path from 'path';
import ExcelJS from 'exceljs';
import { db } from '../../../config/database.js';
import { contratosRepository } from '../contratos.repository.js';
import { contratosService } from '../contratos.service.js';
import { contratosImportService } from '../contratos.import.service.js';
import {
  contratosAlertasService,
  normalizarErrorCalendario,
} from '../contratos.alertas.service.js';

/**
 * Pruebas de integración del módulo de contratos contra PostgreSQL.
 * Se omiten si la base conectada no parece de prueba.
 */
let disponible = false;
let nombreBase = '';
try {
  const r = await db.query('SELECT current_database() AS db');
  nombreBase = r.rows[0].db;
  disponible = /(prueba|test|dev|local|sandbox|tmp|respaldo)/i.test(nombreBase);
} catch {
  disponible = false;
}

if (!disponible) {
  console.warn(
    `\n⚠️  Suite de integración de contratos OMITIDA: ${
      nombreBase ? `la base "${nombreBase}" no parece de prueba` : 'sin conexión'
    }.\n`
  );
}

const cond = disponible ? describe : describe.skip;
const PREFIJO = `TST-${Date.now()}`;
const creados = [];
let empresaId = null;
let empresaNit = null;
let usuarios = [];

const req = {
  userId: null,
  user: { id: null, full_name: 'Pruebas Contratos' },
  originalUrl: '/test/contratos',
  method: 'POST',
  ip: '127.0.0.1',
  get: () => 'jest',
};

async function crearContrato(codigo, fechaAjuste, extra = {}) {
  const id = await contratosRepository.crear(
    {
      empresa_id: empresaId,
      codigo,
      objeto: 'Contrato temporal de pruebas',
      fecha_inicio: '2026-01-01',
      fecha_fin: null,
      periodicidad_ajuste_meses: 12,
      fecha_proximo_ajuste: fechaAjuste,
      tarifa_vigente: 1000000,
      moneda: 'COP',
      unidad_tarifa: 'MENSUAL',
      documento_url: null,
      observaciones: 'Prueba automatizada',
      usuario_id: usuarios[0].id,
      ...extra,
    },
    null
  );
  creados.push(id);
  await contratosRepository.reemplazarResponsables(
    id,
    [{ usuario_id: usuarios[0].id, tipo: 'PRINCIPAL' }],
    null
  );
  return id;
}

async function alertasDe(contratoId) {
  return (await contratosRepository.listarAlertas(contratoId)).sort((a, b) => a.id - b.id);
}

beforeAll(async () => {
  if (!disponible) return;
  const empresa = await db.query(
    `SELECT id, nit FROM companies WHERE nit IS NOT NULL
     ORDER BY created_at ASC NULLS LAST LIMIT 1`
  );
  const users = await db.query(
    `SELECT id, email FROM users WHERE is_active = TRUE AND email IS NOT NULL ORDER BY created_at ASC LIMIT 2`
  );
  empresaId = empresa.rows[0]?.id || null;
  empresaNit = empresa.rows[0]?.nit || null;
  usuarios = users.rows;
  if (!empresaId || !empresaNit || !usuarios.length) {
    throw new Error('La base de prueba no tiene empresa con NIT o usuarios activos');
  }
  req.userId = usuarios[0].id;
  req.user.id = usuarios[0].id;
});

afterEach(async () => {
  if (!disponible) return;
  while (creados.length) {
    const id = creados.pop();
    await db.query('DELETE FROM contratos WHERE id = $1', [id]);
  }
  await db.query(`DELETE FROM audit_logs WHERE ruta LIKE '/test/contratos%'`);
});

cond('Contratos: reintento de calendario 403', () => {
  test('un 403 superado 5 intentos respeta el backoff creciente', async () => {
    const ajuste = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS fecha`
    );
    const contratoId = await crearContrato(`${PREFIJO}-403`, ajuste.rows[0].fecha);

    // T-30 falló hace 31 días con 11 intentos: el backoff ya venció (30 días).
    // DIA_AJUSTE falló ayer con 3 intentos: debe esperar 4 días.
    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada,
          estado, reintentable, intentos, ultimo_error_codigo, ultimo_error, updated_at)
       VALUES
         ($1, $2, 'T-30', 'CALENDARIO', $3, $2, 'ERROR', TRUE, 11, '403',
          'Calendario no habilitado', NOW() - INTERVAL '31 days'),
         ($1, $2, 'T-15', 'CALENDARIO', $3, $2, 'ERROR', TRUE, 11, '500',
          'Error temporal', NOW() - INTERVAL '31 days'),
         ($1, $2, 'DIA_AJUSTE', 'CALENDARIO', $3, $2, 'ERROR', TRUE, 3, '403',
          'Calendario no habilitado', NOW() - INTERVAL '1 day'),
         ($1, $2, 'T-7',  'CALENDARIO', $3, $2, 'ENVIADA', TRUE, 1, NULL, NULL, NOW())`,
      [contratoId, ajuste.rows[0].fecha, usuarios[0].id]
    );

    const pendientes = await contratosRepository.alertasCalendarioPendientes(500);
    const delContrato = pendientes.filter((a) => a.contrato_id === contratoId);

    expect(delContrato).toHaveLength(1);
    expect(delContrato[0].tipo_alerta).toBe('T-30');
    expect(delContrato[0].ultimo_error_codigo).toBe('403');
    expect(delContrato[0].intentos).toBe(11);
  });

  test('un 403 fuera de la ventana de 30 días no se procesa', async () => {
    const ajuste = await db.query(
      `SELECT to_char(CURRENT_DATE + 60, 'YYYY-MM-DD') AS fecha`
    );
    const contratoId = await crearContrato(`${PREFIJO}-403-FUERA`, ajuste.rows[0].fecha);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada,
          estado, reintentable, intentos, ultimo_error_codigo)
       VALUES ($1, $2, 'T-60', 'CALENDARIO', $3, CURRENT_DATE + 31, 'ERROR', TRUE, 11, '403')`,
      [contratoId, ajuste.rows[0].fecha, usuarios[0].id]
    );

    const pendientes = await contratosRepository.alertasCalendarioPendientes(500);
    expect(pendientes.some((a) => a.contrato_id === contratoId)).toBe(false);
  });

  test('el detalle expone updated_at en las alertas', async () => {
    const ajuste = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS fecha`
    );
    const contratoId = await crearContrato(`${PREFIJO}-UPDATED`, ajuste.rows[0].fecha);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada,
          estado, reintentable, intentos, ultimo_error_codigo)
       VALUES ($1, $2, 'T-30', 'CALENDARIO', $3, $2, 'ERROR', TRUE, 1, '403')`,
      [contratoId, ajuste.rows[0].fecha, usuarios[0].id]
    );

    const detalle = await contratosService.obtener(contratoId);
    expect(detalle.alertas).toHaveLength(1);
    expect(detalle.alertas[0].updated_at).toBeTruthy();
  });
});

cond('Contratos: ciclo de alertas', () => {
  test('cambiar la fecha del próximo ajuste cancela las alertas del ciclo anterior', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS actual,
              to_char(CURRENT_DATE + 50, 'YYYY-MM-DD') AS nueva`
    );
    const contratoId = await crearContrato(`${PREFIJO}-CICLO`, fecha.rows[0].actual);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada, estado)
       VALUES
         ($1, $2, 'T-30', 'CALENDARIO', $3, $2, 'PENDIENTE'),
         ($1, $2, 'T-30', 'EMAIL', NULL, $2, 'PENDIENTE')`,
      [contratoId, fecha.rows[0].actual, usuarios[0].id]
    );

    const resultado = await contratosService.actualizar(
      contratoId,
      { fecha_proximo_ajuste: fecha.rows[0].nueva },
      req
    );

    expect(resultado.contrato.fecha_proximo_ajuste).toBe(fecha.rows[0].nueva);
    expect(resultado.alertas_canceladas).toBe(2);

    const alertas = await alertasDe(contratoId);
    expect(alertas).toHaveLength(2);
    expect(alertas.every((a) => a.estado === 'CANCELADA')).toBe(true);
  });

  test('cambiar la fecha no deja eventos del ciclo anterior y conserva el correo enviado', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS actual,
              to_char(CURRENT_DATE + 50, 'YYYY-MM-DD') AS nueva`
    );
    const contratoId = await crearContrato(`${PREFIJO}-EVENTO`, fecha.rows[0].actual);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada,
          estado, graph_event_id)
       VALUES ($1, $2, 'DIA_AJUSTE', 'CALENDARIO', $3, $2, 'ENVIADA',
               'evento-de-prueba-inexistente')`,
      [contratoId, fecha.rows[0].actual, usuarios[0].id]
    );
    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, destinatarios_email,
          fecha_programada, estado)
       VALUES ($1, $2, 'T-30', 'EMAIL', $3, $2, 'ENVIADA')`,
      [contratoId, fecha.rows[0].actual, [usuarios[0].email]]
    );

    const resultado = await contratosService.actualizar(
      contratoId,
      { fecha_proximo_ajuste: fecha.rows[0].nueva },
      req
    );

    const alertas = await alertasDe(contratoId);
    const calendario = alertas.find((a) => a.canal === 'CALENDARIO');
    const correo = alertas.find((a) => a.canal === 'EMAIL');

    expect(calendario.estado).toBe('CANCELADA');
    expect(correo.estado).toBe('ENVIADA');
    expect(resultado.eventos_reprogramados).toBe(0);
  });

  test('aplicar un ajuste registra historial y cancela las alertas del ciclo', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 10, 'YYYY-MM-DD') AS actual`
    );
    const contratoId = await crearContrato(`${PREFIJO}-AJUSTE`, fecha.rows[0].actual);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada, estado)
       VALUES ($1, $2, 'T-30', 'CALENDARIO', $3, $2, 'PENDIENTE')`,
      [contratoId, fecha.rows[0].actual, usuarios[0].id]
    );

    const resultado = await contratosService.aplicarAjuste(
      contratoId,
      {
        fecha_efectiva: fecha.rows[0].actual,
        tarifa_nueva: 1200000,
        porcentaje: null,
        nota: 'Ajuste de prueba',
        fecha_proximo_ajuste_actual: fecha.rows[0].actual,
      },
      req
    );

    expect(Number(resultado.ajuste.tarifa_anterior)).toBe(1000000);
    expect(Number(resultado.ajuste.tarifa_nueva)).toBe(1200000);
    expect(Number(resultado.ajuste.porcentaje)).toBe(20);
    expect(resultado.ajuste.fecha_proximo_ajuste > fecha.rows[0].actual).toBe(true);
    expect(resultado.contrato.ajustes).toHaveLength(1);
    expect(resultado.alertas_canceladas).toBe(1);

    const alertas = await alertasDe(contratoId);
    expect(alertas[0].estado).toBe('CANCELADA');
  });

  test('anular el contrato cancela todas sus alertas pendientes', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS actual`
    );
    const contratoId = await crearContrato(`${PREFIJO}-ANULAR`, fecha.rows[0].actual);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada, estado)
       VALUES
         ($1, $2, 'T-30', 'CALENDARIO', $3, $2, 'PENDIENTE'),
         ($1, $2, 'T-30', 'EMAIL', NULL, $2, 'PENDIENTE')`,
      [contratoId, fecha.rows[0].actual, usuarios[0].id]
    );

    const resultado = await contratosService.anular(
      contratoId,
      { motivo: 'Contrato anulado por prueba automatizada' },
      req
    );

    expect(resultado.contrato.estado_contractual).toBe('ANULADO');
    expect(resultado.alertas_canceladas).toBe(2);
    const alertas = await alertasDe(contratoId);
    expect(alertas.every((a) => a.estado === 'CANCELADA')).toBe(true);
  });

  test('dos ajustes concurrentes: uno gana y el otro recibe 409', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 10, 'YYYY-MM-DD') AS actual`
    );
    const contratoId = await crearContrato(`${PREFIJO}-CONCURRENTE`, fecha.rows[0].actual);
    const datos = {
      fecha_efectiva: fecha.rows[0].actual,
      tarifa_nueva: 1100000,
      porcentaje: null,
      nota: 'Ajuste concurrente de prueba',
      fecha_proximo_ajuste_actual: fecha.rows[0].actual,
    };

    const resultados = await Promise.allSettled([
      contratosService.aplicarAjuste(contratoId, datos, req),
      contratosService.aplicarAjuste(contratoId, datos, req),
    ]);

    const exitosos = resultados.filter((r) => r.status === 'fulfilled');
    const fallidos = resultados.filter((r) => r.status === 'rejected');
    expect(exitosos).toHaveLength(1);
    expect(fallidos).toHaveLength(1);
    expect(fallidos[0].reason.statusCode).toBe(409);

    const ajustes = await db.query(
      `SELECT COUNT(*)::int AS n FROM contrato_ajustes WHERE contrato_id = $1`,
      [contratoId]
    );
    expect(ajustes.rows[0].n).toBe(1);
  });
});

cond('Contratos: datos y ciclo (L3)', () => {
  test('rechaza un próximo ajuste posterior a la fecha de fin al editar', async () => {
    const contratoId = await crearContrato(`${PREFIJO}-FECHAS`, '2026-09-01', {
      fecha_inicio: '2026-01-01',
      fecha_fin: '2026-12-31',
    });

    await expect(
      contratosService.actualizar(
        contratoId,
        { fecha_fin: '2026-12-31', fecha_proximo_ajuste: '2027-06-01' },
        req
      )
    ).rejects.toThrow(/posterior a la fecha de fin/);

    // Sin tocar fechas la edición sigue permitida aunque el ciclo histórico
    // esté fuera de vigencia.
    await expect(
      contratosService.actualizar(contratoId, { observaciones: 'Sin cambios de fecha' }, req)
    ).resolves.toBeTruthy();
  });

  test('un contrato con fecha_fin vencida se marca TERMINADO y deja de alertar', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS actual`
    );
    const contratoId = await crearContrato(`${PREFIJO}-TERMINADO`, fecha.rows[0].actual, {
      fecha_inicio: '2025-01-01',
      fecha_fin: '2025-06-01',
    });

    const previos = await db.query(
      `SELECT id, estado FROM contratos
       WHERE estado = 'VIGENTE' AND fecha_fin IS NOT NULL AND fecha_fin < CURRENT_DATE`
    );

    const terminados = await contratosRepository.marcarTerminados();
    expect(terminados).toContain(contratoId);

    const detalle = await contratosService.obtener(contratoId);
    expect(detalle.estado_contractual).toBe('TERMINADO');

    const paraAlertas = await contratosRepository.contratosParaAlertas();
    expect(paraAlertas.some((c) => c.id === contratoId)).toBe(false);

    await expect(
      contratosService.aplicarAjuste(
        contratoId,
        {
          fecha_efectiva: fecha.rows[0].actual,
          tarifa_nueva: 1100000,
          porcentaje: null,
          nota: 'No debe aplicarse',
          fecha_proximo_ajuste_actual: fecha.rows[0].actual,
        },
        req
      )
    ).rejects.toMatchObject({ statusCode: 409 });

    // Restaurar contratos ajenos que la prueba pudo marcar.
    for (const fila of previos.rows) {
      if (fila.id !== contratoId) {
        await db.query('UPDATE contratos SET estado = $2 WHERE id = $1', [
          fila.id,
          fila.estado,
        ]);
      }
    }
  });

  test('cambiar responsables retira al anterior y programa al nuevo', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS actual`
    );
    const contratoId = await crearContrato(`${PREFIJO}-RESP`, fecha.rows[0].actual);

    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, usuario_id, fecha_programada, estado)
       VALUES ($1, $2, 'DIA_AJUSTE', 'CALENDARIO', $3, $2, 'PENDIENTE')`,
      [contratoId, fecha.rows[0].actual, usuarios[0].id]
    );
    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, destinatarios_email,
          fecha_programada, estado)
       VALUES ($1, $2, 'T-30', 'EMAIL', $3, $2, 'PENDIENTE')`,
      [contratoId, fecha.rows[0].actual, [usuarios[0].email]]
    );

    const resultado = await contratosService.actualizar(
      contratoId,
      { responsables: [{ usuario_id: usuarios[1].id, tipo: 'PRINCIPAL' }] },
      req
    );

    expect(resultado.reprogramacion_responsables.removidos).toBe(1);
    expect(resultado.reprogramacion_responsables.agregados).toBe(1);

    const alertas = await alertasDe(contratoId);
    const calendarioAnterior = alertas.find(
      (a) => a.canal === 'CALENDARIO' && a.usuario_id === usuarios[0].id
    );
    expect(calendarioAnterior.estado).toBe('CANCELADA');

    const calendarioNuevo = alertas.find(
      (a) => a.canal === 'CALENDARIO' && a.usuario_id === usuarios[1].id
    );
    expect(calendarioNuevo).toBeTruthy();
    expect(calendarioNuevo.estado).toBe('PENDIENTE');

    const correo = alertas.find((a) => a.canal === 'EMAIL');
    expect(correo.destinatarios_email).toContain(usuarios[1].email);
  });

  test('los eventos de calendario cubren responsables y roles seleccionados', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 45, 'YYYY-MM-DD') AS actual`
    );
    const rol = (
      await db.query(
        `SELECT r.slug
         FROM roles r
         JOIN users u ON u.rol_id = r.id
         WHERE r.activo = TRUE
           AND COALESCE(u.is_active, TRUE) = TRUE
           AND u.email IS NOT NULL
         GROUP BY r.slug
         ORDER BY COUNT(*) DESC, r.slug
         LIMIT 1`
      )
    ).rows[0]?.slug;
    if (!rol) return;

    const usuariosRol = (
      await db.query(
        `SELECT u.id
         FROM users u
         JOIN roles r ON r.id = u.rol_id
         WHERE r.slug = $1
           AND COALESCE(u.is_active, TRUE) = TRUE
           AND u.email IS NOT NULL`,
        [rol]
      )
    ).rows.map((fila) => fila.id);

    const original = await contratosRepository.obtenerConfig();
    await contratosRepository.actualizarConfig(
      {
        ...original,
        roles_destinatarios: [rol],
        roles_escalamiento: original.roles_escalamiento,
      },
      null
    );

    try {
      const contratoId = await crearContrato(`${PREFIJO}-ROLCAL`, fecha.rows[0].actual);
      await contratosAlertasService.reconciliarCalendario({
        contratoIds: [contratoId],
      });

      const calendario = (await alertasDe(contratoId)).filter(
        (alerta) => alerta.canal === 'CALENDARIO' && alerta.estado === 'PENDIENTE'
      );
      const ids = new Set(calendario.map((alerta) => alerta.usuario_id));

      expect(ids.has(usuarios[0].id)).toBe(true);
      for (const usuarioId of usuariosRol) {
        expect(ids.has(usuarioId)).toBe(true);
      }
    } finally {
      await contratosRepository.actualizarConfig(original, null);
    }
  });

  test('cada evento de calendario usa los mismos buzones que el correo de su tipo', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 45, 'YYYY-MM-DD') AS actual`
    );
    const rol = (
      await db.query(
        `SELECT r.slug
         FROM roles r
         JOIN users u ON u.rol_id = r.id
         WHERE r.activo = TRUE
           AND COALESCE(u.is_active, TRUE) = TRUE
           AND u.email IS NOT NULL
         GROUP BY r.slug
         ORDER BY COUNT(*) DESC, r.slug
         LIMIT 1`
      )
    ).rows[0]?.slug;
    if (!rol) return;

    const usuariosRol = (
      await db.query(
        `SELECT u.id
         FROM users u
         JOIN roles r ON r.id = u.rol_id
         WHERE r.slug = $1
           AND COALESCE(u.is_active, TRUE) = TRUE
           AND u.email IS NOT NULL`,
        [rol]
      )
    ).rows.map((fila) => fila.id);

    const original = await contratosRepository.obtenerConfig();
    await contratosRepository.actualizarConfig(
      {
        ...original,
        dias_escalamiento: [30],
        roles_destinatarios: [],
        roles_escalamiento: [rol],
      },
      null
    );

    try {
      const contratoId = await crearContrato(`${PREFIJO}-CANALCAL`, fecha.rows[0].actual);
      await contratosAlertasService.reconciliarCalendario({ contratoIds: [contratoId] });

      const calendario = (await alertasDe(contratoId)).filter(
        (alerta) => alerta.canal === 'CALENDARIO' && alerta.estado === 'PENDIENTE'
      );
      const idsDe = (tipo) =>
        new Set(
          calendario
            .filter((alerta) => alerta.tipo_alerta === tipo)
            .map((alerta) => alerta.usuario_id)
        );

      // El correo T-30 escala (30 está en dias_escalamiento): su evento incluye
      // al rol de escalamiento. El correo del día del ajuste no escala: su
      // evento solo va a los responsables.
      expect(idsDe('T-30')).toEqual(new Set([usuarios[0].id, ...usuariosRol]));
      expect(idsDe('DIA_AJUSTE')).toEqual(new Set([usuarios[0].id]));
    } finally {
      await contratosRepository.actualizarConfig(original, null);
    }
  });

  test('guarda y actualiza el criterio de ajuste', async () => {
    const fecha = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS actual`
    );
    const contratoId = await crearContrato(`${PREFIJO}-CRITERIO`, fecha.rows[0].actual, {
      criterio_ajuste: 'PORCENTAJE',
      valor_criterio: 8.5,
    });

    let detalle = await contratosService.obtener(contratoId);
    expect(detalle.criterio_ajuste).toBe('PORCENTAJE');
    expect(Number(detalle.valor_criterio)).toBe(8.5);

    await contratosService.actualizar(
      contratoId,
      { criterio_ajuste: 'IPC', valor_criterio: 5.2 },
      req
    );

    detalle = await contratosService.obtener(contratoId);
    expect(detalle.criterio_ajuste).toBe('IPC');
    expect(Number(detalle.valor_criterio)).toBe(5.2);
  });

  test('el ciclo conserva el día ancla en meses cortos', async () => {
    expect(await contratosRepository.calcularSiguienteCiclo('2026-08-31', 6, 31)).toBe(
      '2027-02-28'
    );
    expect(await contratosRepository.calcularSiguienteCiclo('2027-02-28', 6, 31)).toBe(
      '2027-08-31'
    );
    expect(await contratosRepository.calcularSiguienteCiclo('2026-01-15', 1, 15)).toBe(
      '2026-02-15'
    );
  });
});

async function escribirExcel(filas) {
  const workbook = new ExcelJS.Workbook();
  const hoja = workbook.addWorksheet('Contratos');
  hoja.addRow([
    'NIT Empresa *',
    'Código *',
    'Fecha Inicio * (AAAA-MM-DD)',
    'Tarifa Vigente *',
  ]);
  filas.forEach((fila) => hoja.addRow(fila));
  const ruta = path.join(
    os.tmpdir(),
    `contratos-${Date.now()}-${Math.floor(Math.random() * 1e6)}.xlsx`
  );
  await workbook.xlsx.writeFile(ruta);
  return ruta;
}

cond('Contratos: importación parcial', () => {
  test('inserta las filas válidas y reporta las inválidas sin abortar todo', async () => {
    const codigo = `${PREFIJO}-IMP`;
    const ruta = await escribirExcel([
      [empresaNit, codigo, '2026-02-01', 1000000],
      ['999999999', `${PREFIJO}-IMP-MAL`, '2026-02-01', 1000000],
      [empresaNit, codigo, '2026-02-01', 1000000],
    ]);

    try {
      const resultado = await contratosImportService.importar({ path: ruta }, req);

      expect(resultado.total).toBe(3);
      expect(resultado.insertados).toBe(1);
      expect(resultado.omitidos).toBe(2);
      expect(resultado.errores).toHaveLength(2);
      expect(resultado.errores[0].fila).toBe(3);
      expect(resultado.errores[1].motivo).toMatch(/ya existe/i);

      const creado = await db.query(
        `SELECT id FROM contratos WHERE empresa_id = $1 AND codigo = $2`,
        [empresaId, codigo]
      );
      expect(creado.rowCount).toBe(1);
      creados.push(creado.rows[0].id);
    } finally {
      fs.unlinkSync(ruta);
    }
  });

  test('la plantilla se genera con las columnas obligatorias', async () => {
    const buffer = await contratosImportService.generarPlantilla();
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
    const hoja = workbook.getWorksheet('Contratos');
    const encabezados = [];
    hoja.getRow(1).eachCell((celda) => encabezados.push(String(celda.value)));

    expect(encabezados).toContain('NIT Empresa *');
    expect(encabezados).toContain('Código *');
    expect(encabezados).toContain('Fecha Inicio * (AAAA-MM-DD)');
    expect(encabezados).toContain('Tarifa Vigente *');
  });
});

cond('Contratos: DRY RUN y errores de Graph', () => {
  test('generarAlertas en DRY RUN no escribe alertas ni cambia estados', async () => {
    const fechas = await db.query(
      `SELECT to_char(CURRENT_DATE + 60, 'YYYY-MM-DD') AS proxima`
    );
    const vencido = await crearContrato(`${PREFIJO}-DRY-TERM`, fechas.rows[0].proxima, {
      fecha_inicio: '2020-01-01',
      fecha_fin: '2020-02-01',
    });
    const vigente = await crearContrato(`${PREFIJO}-DRY-GEN`, fechas.rows[0].proxima);

    await contratosAlertasService.generarAlertas({ dryRun: true });

    const estados = await db.query(
      `SELECT id, estado,
              (SELECT count(*) FROM contrato_alertas a WHERE a.contrato_id = c.id) AS alertas
       FROM contratos c WHERE id = ANY($1::uuid[])`,
      [[vencido, vigente]]
    );
    const porId = Object.fromEntries(estados.rows.map((f) => [f.id, f]));
    expect(porId[vencido].estado).toBe('VIGENTE');
    expect(Number(porId[vencido].alertas)).toBe(0);
    expect(Number(porId[vigente].alertas)).toBe(0);
  });

  test('enviarPendientes en DRY RUN no marca ERROR una alerta sin destinatarios', async () => {
    const ajuste = await db.query(
      `SELECT to_char(CURRENT_DATE + 20, 'YYYY-MM-DD') AS fecha`
    );
    const contratoId = await crearContrato(`${PREFIJO}-DRY-MAIL`, ajuste.rows[0].fecha);
    await db.query(
      `INSERT INTO contrato_alertas
         (contrato_id, ciclo_ajuste, tipo_alerta, canal, destinatarios_email, fecha_programada, estado)
       VALUES ($1, $2, 'T-30', 'EMAIL', '{}', CURRENT_DATE, 'PENDIENTE')`,
      [contratoId, ajuste.rows[0].fecha]
    );

    await contratosAlertasService.enviarPendientes({ dryRun: true });

    const alerta = await db.query(
      `SELECT estado, intentos FROM contrato_alertas WHERE contrato_id = $1`,
      [contratoId]
    );
    expect(alerta.rows).toHaveLength(1);
    expect(alerta.rows[0].estado).toBe('PENDIENTE');
    expect(alerta.rows[0].intentos).toBe(0);
  });

  test('normalizarErrorCalendario distingue 401 y 403', () => {
    const noAuth = normalizarErrorCalendario({ statusCode: 401, message: 'Unauthorized' });
    const prohibido = normalizarErrorCalendario({
      statusCode: 403,
      code: 'ErrorAccessDenied',
      message: 'Access denied',
    });

    expect(noAuth.codigo).toBe('401');
    expect(noAuth.mensaje).toMatch(/autenticación/i);
    const inexistente = normalizarErrorCalendario({
      statusCode: 404,
      code: 'ErrorInvalidUser',
      message: 'invalid user',
    });

    expect(prohibido.codigo).toBe('403');
    expect(prohibido.mensaje).toMatch(/política de acceso/i);
    expect(prohibido.reintentable).toBe(true);
    expect(inexistente.codigo).toBe('404');
    expect(inexistente.reintentable).toBe(false);
    expect(inexistente.mensaje).toMatch(/no existe/i);
  });
});
