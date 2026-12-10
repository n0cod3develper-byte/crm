// IMPORTANTE: dotenv debe cargarse ANTES de cualquier import que use process.env
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import pg from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Cargar .env desde la raíz del backend
const dotenvPath = path.join(__dirname, '..', '.env');
if (fs.existsSync(dotenvPath)) {
  const dotenv = require('dotenv');
  dotenv.config({ path: dotenvPath });
  console.log(`📄 Cargando variables desde: ${dotenvPath}`);
} else {
  console.warn('⚠️  No se encontró .env, usando variables de entorno del sistema');
}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('❌ DATABASE_URL no está definida. Verifica tu archivo .env');
  process.exit(1);
}

const { Pool } = pg;
const pool = new Pool({ connectionString: DATABASE_URL });

// Clave única para el advisory lock (número arbitrario pero fijo para este proyecto)
const MIGRATION_LOCK_KEY = 123456789;

// Archivos de migración en orden
const MIGRATION_FILES = [
  '001_initial_schema.sql',
  '002_support_module.sql',
  '003_employees_module.sql',
  '004_fix_support_assignment.sql',
  '005_equipos_module.sql',
  '006_mantenimiento_module.sql',
  '007_proveedores_compras_module.sql',
  '008_preventivo_module.sql',
  '009_fix_horometro_frecuencia.sql',
  '010_add_password_to_users.sql',
  '011_clerk_rbac.sql',
  '012_facturacion_module.sql',
  '013_unified_catalog.sql',
  '014_bodegas_and_seeds.sql',
  '015_add_marca_to_inventory.sql',
  '016_update_catalog_view.sql',
  '017_optimization_indexes.sql',
  '018_add_image_to_catalog_view.sql',
  '019_inventory_movement_upgrade.sql',
  '020_clerk_user_id_nullable.sql',
  '021_inventory_upgrade.sql',
  '022_catalogo_servicios.sql',
  '023_servicios_remision.sql',
  '024_add_remision_fields.sql',
  '025_liquidacion_horas_laborales.sql',
  '026_fix_remision_estados.sql',
  '027_segundo_operario_tiempos.sql',
  '028_segundo_operario_horometros.sql',
  '029_segundo_operario_fecha.sql',
  '030_turnos_module.sql',
  '031_fix_view_id.sql',
  '032_desglose_recargos_cst.sql',
  '033_update_view_cst_desglose.sql',
  '034_add_phone2_to_companies.sql',
  '035_servicios_to_facturacion.sql',
  '036_fix_remision_estado_facturada.sql',
  '037_company_new_fields_and_tipo_servicio.sql',
  '038_add_cantidad_tipo_catalogo_servicios.sql',
  '039_fix_tipo_servicio_check_encoding.sql',
  '040_equipos_extended_fields.sql',
  '041_soat_fields.sql',
  '042_areas_inventario.sql',
  '043_sistemas_asset_fields.sql',
  '044_fix_sistemas_missing_columns.sql',
  '045_employee_document_fields.sql',
  '046_fix_responsable_fk.sql',
  '047_sst_fields.sql',
  '048_locativo_module.sql',
  '049_activity_log.sql',
  '050_mantenimientos_programados_module.sql',
  '051_seed_areas_inventario.sql',
  '052_add_invitation_columns.sql',
  '053_drop_fullname_notnull.sql',
  '054_add_missing_modules.sql',
  '055_add_email_fields_to_companies.sql',
  '056_company_service_addresses_and_remision_relations.sql',
  '057_remision_multiples_servicios.sql',
  '058_remision_servicios_fields.sql',
  '059_item_iva.sql',
  '060_update_equipos_constraints.sql',
  '061_companies_required_fields.sql',
  '062_equipos_bonificacion_hora.sql',
  '063_servicios_equipo_optional.sql',
  '064_servicios_bonificacion_hora.sql',
  '065_soat_email_notifications.sql',
  '066_prompt_specs.sql',
  '067_roles_dinamicos.sql',
  '068_proveedores_nuevos_campos.sql',
  '069_centros_costos_module.sql',
  '070_centros_costos_permissions.sql',
  '071_centro_costo_items.sql',
  '072_supplier_quotes_module.sql',
  '073_quote_items_proveedor.sql',
  '074_supplier_quote_items_proveedor.sql',
  '075_supplier_quote_items_empresa.sql',
  '076_add_estibador_tipo_equipo.sql',
  '076_supplier_quotes_reestructura.sql',
  '077_supplier_quotes_numero.sql',
  '078_supplier_quote_items_iva.sql',
  '079_supplier_quotes_global_iva.sql',
  '080_quote_items_extended_fields.sql',
  '081_fix_autorizado_por_fk.sql',
  '082_add_supplier_quote_id.sql',
  '083_ot_liquidacion_quotes.sql',
  '084_fix_tipo_legacy_default.sql',
  '085_budget_mantenimiento.sql',
  '086_mantenimiento_componentes.sql',
  '087_add_componente_to_ordenes.sql',
  '088_add_mime_type_documentos.sql',
  '089_add_employee_missing_columns.sql',
  '090_add_ot_tecnicos_cliente_times.sql',
  '091_add_tiempo_envio_supplier_quotes.sql',
  '092_update_tipo_equipo_cargador_bateria.sql',
  '093_tasks_enterprise_fields.sql',
  '094_ot_actividades_correctivas.sql',
  '095_ot_mano_obra_adicional.sql',
  '096_cierre_contable_ot.sql',
  '097_create_audit_logs.sql',
  '098_optimization_informes_indexes.sql',
  '099_password_reset_tokens.sql',
  '100_servicios_negados.sql',
  '101_empleados_llamados.sql',
  '102_salud_ocupacional.sql',
  '103_certificado_templates.sql',
  '104_correo_personal_and_certificado_otp.sql',
  '105_remision_consecutivo_sync.sql',
  '106_email_marketing_module.sql',
  '107_email_marketing_modulos_sistema.sql',
  '108_email_consentimiento.sql',
  '109_quotes_servicios.sql',
  '110_equipos_centro_costo.sql',
  '111_equipos_repuestos_compatibles.sql',
  '112_quotes_servicios_valido_hasta.sql',
  '113_quotes_servicios_items_catalogo.sql',
  '114_reset_consecutivo_cotizacion_servicio.sql',
  '115_sync_ordenes_trabajo_columns.sql',
  '116_facturacion_parcial_remisiones.sql',
  '117_facturacion_parcial_ots.sql',
  '118_gestion_humana_subrayados.sql',
  '119_capacidad_nominal_elevador_electrico.sql',
  '120_remision_tramos_equipo.sql',
  '121_cierre_contable_v2.sql',
  '122_modulo_contabilidad.sql',
  '123_liquidacion_ajustes.sql',
  '124_quotes_servicios_terms.sql',
  '125_categoria_ubicacion_default.sql',
  '127_fix_indice_ubicacion_bodega.sql',
  '126_familias_consecutivo_automatico.sql',
  '128_catalogo_completo_timestamps.sql',
  '129_busqueda_global_indexes.sql',
  '129_codigo_interno_por_familia.sql',
  '130_remision_dias_fijo_horometros.sql',
  '131_movimientos_view_ot_cliente.sql',
  '132_horas_extras_module.sql',
  '133_jornadas_laborales.sql',
  '134_compras_registro_simple.sql',
  '135_rol_gerencia.sql',
  '136_dashboard_gerencia_indexes.sql',
  '137_remisiones_motivo_anulacion.sql',
  // ── Leads module (4 Nov 2026) ──
  '138_leads_asignacion_empleado.sql',
  '139_lead_history.sql',
  '140_leads_borrado_logico.sql',
  '141_lead_gestiones.sql',
  '142_lead_historial_nota_inmutabilidad.sql',
  // ── Facturación: trazabilidad anulación (18 Nov 2026) ──
  '141_factura_relaciones_trazabilidad.sql',
  '142_fix_vistas_liberada_anulacion.sql',
  // ── Cotizaciones: historial y notificaciones (5 Nov 2026) ──
  '143_cotizaciones_historial_trazabilidad.sql',
  '144_notificaciones_genericas.sql',
  '145_ubicacion_consecutivo_por_familia.sql',
  // ── Empleados: nuevos campos laborales y personales (27 Nov 2026) ──
  '146_employees_nuevos_campos.sql',
  // ── Equipos: normalización de fabricantes de motor (30 Nov 2026) ──
  '147_normalizar_motor_fabricante.sql',
  // ── Contactos: estado Activo/Inactivo (30 Nov 2026) ──
  '148_contacts_estado.sql',
  // ── Mantenimiento: municipio en OT (30 Nov 2026) ──
  '149_ordenes_trabajo_municipio.sql',
  // ── Contratos: reparación RBAC y módulo de contratos (1 Dic 2026) ──
  '150_fix_users_rol_id.sql',
  '151_contratos_module.sql',
  // ── Gerencia: permiso de edición en cotizaciones-servicios (renumerada desde 143) ──
  '152_gerencia_editar_cotizaciones_servicios.sql',
  // ── Contratos: criterio de ajuste de tarifa (9 Dic 2026) ──
  '153_contratos_criterio_ajuste.sql',
];

/**
 * Detecta huecos en la numeración de migraciones y emite warnings.
 * No bloquea la ejecución — solo alerta al desarrollador.
 */
function verificarNumeracionMigraciones(files) {
  const nums = files
    .map(f => parseInt(f.split('_')[0], 10))
    .filter(n => !isNaN(n));

  for (let i = 1; i < nums.length; i++) {
    if (nums[i] !== nums[i - 1] && nums[i] !== nums[i - 1] + 1) {
      console.warn(`⚠️  Posible hueco en numeración de migraciones entre ${nums[i - 1]} y ${nums[i]}`);
    }
  }
}

async function ensureMigrationsTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id        SERIAL PRIMARY KEY,
      filename  TEXT NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function getAppliedMigrations(client) {
  const res = await client.query('SELECT filename FROM _migrations ORDER BY id');
  return new Set(res.rows.map(r => r.filename));
}

async function runMigrations() {
  verificarNumeracionMigraciones(MIGRATION_FILES);

  console.log('🚀 Iniciando runner de migraciones...');
  console.log(`🔗 Conectando a: ${DATABASE_URL.replace(/:([^:@]+)@/, ':***@')}`);

  const client = await pool.connect();

  try {
    // Lock global: si otra instancia está migrando, esperamos su turno (no
    // es try-lock a propósito: así la réplica que gana termina antes y las
    // demás continúan inmediatamente después con las migraciones ya aplicadas).
    console.log(`🔒 Adquiriendo advisory lock de migraciones (${MIGRATION_LOCK_KEY})...`);
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_KEY]);

    await ensureMigrationsTable(client);
    const applied = await getAppliedMigrations(client);

    let count = 0;
    for (const filename of MIGRATION_FILES) {
      if (applied.has(filename)) {
        console.log(`⏭️  Saltando (ya aplicada): ${filename}`);
        continue;
      }

      const filePath = path.join(__dirname, filename);
      if (!fs.existsSync(filePath)) {
        console.warn(`⚠️  Archivo no encontrado, saltando: ${filename}`);
        continue;
      }

      const sql = fs.readFileSync(filePath, 'utf8');
      console.log(`⚙️  Aplicando: ${filename}...`);

      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query(
          'INSERT INTO _migrations (filename) VALUES ($1)',
          [filename]
        );
        await client.query('COMMIT');
        console.log(`✅ ${filename} aplicada correctamente`);
        count++;
      } catch (err) {
        await client.query('ROLLBACK');
        console.error(`❌ Error en ${filename}: ${err.message}`);
        throw err;
      }
    }

    if (count === 0) {
      console.log('✅ La base de datos ya está al día. No hay migraciones nuevas.');
    } else {
      console.log(`\n🎉 ${count} migración(es) aplicada(s) con éxito.`);
    }

  } catch (err) {
    console.error('❌ Migración fallida:', err.message);
    process.exit(1);
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_KEY]);
    } catch { /* la conexión pudo morir; el lock muere con ella */ }
    client.release();
    await pool.end();
  }
}

runMigrations();
