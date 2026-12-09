import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import passport from 'passport';
import { createServer } from 'http';

import { env } from './config/env.js';
import { checkConnection, db } from './config/database.js';
import { connectRedis, redis } from './config/redis.js';
import { initializePassport } from './config/passport.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { generalLimiter, uploadLimiter } from './middleware/rateLimiter.js';
import { requireAuth } from './middleware/auth.js';
import { auditMiddleware } from './middleware/audit.middleware.js';
import { logger } from './utils/logger.js';

// ─── Rutas ───────────────────────────────────────────────────
import authRoutes from './modules/auth/auth.routes.js';
import resetPasswordRoutes from './modules/auth/resetPassword.routes.js';
import companiesRoutes from './modules/companies/companies.routes.js';
import contactsRoutes from './modules/contacts/contacts.routes.js';
import pipelineRoutes from './modules/pipeline/pipeline.routes.js';
import opportunitiesRoutes from './modules/opportunities/opportunities.routes.js';
import tasksRoutes from './modules/tasks/tasks.routes.js';
import supplierQuotesRoutes from './modules/supplier_quotes/supplier_quotes.routes.js';
import quotesRoutes from './modules/quotes/quotes.routes.js';
import quotesServiciosRoutes from './modules/quotes_servicios/quotes_servicios.routes.js';
import leadsRoutes from './modules/leads/leads.routes.js';
import inventoryRoutes from './modules/inventory/inventory.routes.js';
import campaignsRoutes from './modules/campaigns/campaigns.routes.js';
import supportRoutes  from './modules/support/support.routes.js';
import employeesRoutes from './modules/employees/employees.routes.js';
import equiposRoutes from './modules/equipos/equipos.routes.js';
import hojaVidaRoutes from './modules/hojaVida/hojaVida.routes.js';
import mantenimientoRoutes from './modules/mantenimiento/mantenimiento.routes.js';
import proveedoresRoutes from './modules/proveedores/proveedores.routes.js';
import comprasRoutes from './modules/compras/compras.routes.js';
import documentosRoutes from './modules/documentos/documentos.routes.js';
import contratosRoutes from './modules/contratos/contratos.routes.js';
import webhooksRoutes from './modules/webhooks/webhooks.routes.js';
import adminRoutes from './modules/admin/admin.routes.js';
import rolesRoutes from './modules/roles/roles.routes.js';
import backupsRoutes from './modules/admin/backups.routes.js';
import facturacionRoutes from './modules/facturacion/facturacion.routes.js';
import catalogRoutes from './modules/inventory/catalog.routes.js';
import ubicacionesRoutes from './modules/inventory/ubicaciones.routes.js';
import movementsRoutes from './modules/inventory/movements.routes.js';
import catalogoServiciosRoutes from './modules/catalogo_servicios/catalogo_servicios.routes.js';
import serviciosRoutes from './modules/servicios/servicios.routes.js';
import turnosRoutes from './modules/turnos/turnos.routes.js';
import reportsRoutes from './modules/reports/reports.routes.js';
import dashboardRoutes from './modules/dashboard/dashboard.routes.js';
import locativoRoutes from './modules/locativo/locativo.routes.js';
import mantenimientosProgramadosRoutes from './modules/mantenimientos-programados/mantenimientosProgramados.routes.js';
import informesRoutes from './modules/informes/informes.routes.js';
import budgetRoutes from './modules/budget/budget.routes.js';
import promptSpecsRoutes from './modules/prompt-specs/promptSpecs.routes.js';
import certificadosRoutes from './modules/certificados/certificados.routes.js';
import certificadosPublicoRoutes from './modules/certificados/certificadosPublico.routes.js';
import serviciosNegadosRoutes from './modules/servicios_negados/serviciosNegados.routes.js';
import emailMarketingRoutes from './modules/email-marketing/email-marketing.routes.js';
import contabilidadRoutes from './modules/contabilidad/contabilidad.routes.js';
import busquedaGlobalRoutes from './modules/busqueda-global/busquedaGlobal.routes.js';
import horasExtrasRoutes from './modules/horas_extras/horasExtras.routes.js';
import { iniciarJobCierreAutomatico } from './jobs/turnosCierreAutomatico.job.js';
import { iniciarJobSoatEmail } from './jobs/soatEmailNotifier.js';
import { iniciarJobContratosAlertas } from './jobs/contratosAlertas.job.js';
import { iniciarJobCierreContableOT } from './jobs/cierreContableOT.job.js';
import { iniciarJobEnvioCampanas } from './jobs/emailCampanaJob.js';
import { iniciarJobRebotes } from './jobs/emailRebotesJob.js';
import { inicializarFestivos } from './services/calendarioService.js';
import { initBackupCronJob } from './services/backupService.js';

const app = express();
app.set('trust proxy', 1); // Trust first proxy (Traefik)
const httpServer = createServer(app);
// ─── Seguridad ───────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  hsts: {
    maxAge: 31536000,
    includeSubDomains: true,
    preload: true
  },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      connectSrc: ["'self'"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));
// ─── CORS: orígenes permitidos ─────────────────────────────────
const corsOrigins = (() => {
  const origins = [env.FRONTEND_URL];
  if (env.CORS_ORIGINS) {
    env.CORS_ORIGINS.split(',').forEach(o => {
      const trimmed = o.trim();
      if (trimmed && !origins.includes(trimmed)) origins.push(trimmed);
    });
  }
  return origins;
})();

app.use(cors({
  origin: (origin, callback) => {
    // Permitir requests sin origin (apps, curl, etc)
    if (!origin) return callback(null, true);
    if (corsOrigins.includes(origin)) return callback(null, true);
    callback(null, false);
  },
  credentials: true,
  methods: ['GET','POST','PUT','PATCH','DELETE','OPTIONS'],
}));
app.use(generalLimiter);

// ─── Cookies ─────────────────────────────────────────────────
app.use(cookieParser());

// ─── Parsers ─────────────────────────────────────────────────
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Logging HTTP ────────────────────────────────────────────
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev', {
  stream: { write: (msg) => logger.http(msg.trim()) },
}));

// ─── Passport OAuth ──────────────────────────────────────────
initializePassport();
app.use(passport.initialize());

// ─── Audit Middleware (registra operaciones de escritura) ─────
app.use(auditMiddleware);

// ─── Health check ────────────────────────────────────────────
app.get('/health', async (_req, res) => {
  try {
    await checkConnection(); // Verifica PostgreSQL
    let redisStatus = 'disconnected';
    if (redis && redis.status === 'ready') {
      await redis.ping();
      redisStatus = 'connected';
    }
    res.json({
      status: 'ok',
      env: env.NODE_ENV,
      timestamp: new Date().toISOString(),
      services: {
        database: 'connected',
        redis: redisStatus
      }
    });
  } catch (error) {
    logger.error('Health check failed', { error: error.message });
    res.status(503).json({
      status: 'error',
      timestamp: new Date().toISOString(),
      error: error.message
    });
  }
});

// ─── Versión desplegada ──────────────────────────────────────
app.get('/version', async (_req, res) => {
  try {
    const { rows } = await db.query(
      'SELECT filename, applied_at FROM _migrations ORDER BY id DESC LIMIT 1'
    );
    res.json({
      name: '@cargar-crm/backend',
      version: '1.0.0',
      env: env.NODE_ENV,
      ultima_migracion: rows[0] || null,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logger.error('Version check failed', { error: error.message });
    res.status(503).json({ status: 'error', error: error.message });
  }
});

// ─── API v1 ──────────────────────────────────────────────────
const API = '/api/v1';
app.use(`${API}/webhooks`,      webhooksRoutes);
app.use(`${API}/admin/roles`,   rolesRoutes);
app.use(`${API}/admin`,         adminRoutes);
app.use(`/api/backups`,         backupsRoutes); // Ruta especificada en los requerimientos
app.use(`${API}/me`,            adminRoutes); // Reutilizamos el router para /me
app.use(`${API}/auth`,          authRoutes);
app.use(`${API}/auth`,          resetPasswordRoutes);
app.use(`${API}/companies`,     companiesRoutes);
app.use(`${API}/contacts`,      contactsRoutes);
app.use(`${API}/pipeline`,      pipelineRoutes);
app.use(`${API}/opportunities`, opportunitiesRoutes);
app.use(`${API}/tasks`,         tasksRoutes);
app.use(`${API}/supplier-quotes`, supplierQuotesRoutes);
app.use(`${API}/quotes`,          quotesRoutes);
app.use(`${API}/quotes-servicios`, quotesServiciosRoutes);
app.use(`${API}/leads`,           leadsRoutes);
app.use(`${API}/inventory`,     inventoryRoutes);
app.use(`${API}/catalogo`,      catalogRoutes);
app.use(`${API}/ubicaciones`,   ubicacionesRoutes);
app.use(`${API}/movements`,     movementsRoutes);

// Módulos adicionales — se irán agregando por sprint
app.use(`${API}/campaigns`,     campaignsRoutes);
app.use(`${API}/support`,     supportRoutes);
app.use(`${API}/employees`,   employeesRoutes);

import empleadosLlamadosRoutes from './modules/empleados-llamados/llamados.routes.js';
import saludOcupacionalRoutes from './modules/salud-ocupacional/salud.routes.js';
app.use(`${API}/empleados-llamados`, empleadosLlamadosRoutes);
app.use(`${API}/salud-ocupacional`, saludOcupacionalRoutes);
app.use(`${API}/equipos`,     equiposRoutes);
app.use(`${API}/equipos`,     hojaVidaRoutes);
app.use(`${API}/mantenimiento`, mantenimientoRoutes);
app.use(`${API}/proveedores`, proveedoresRoutes);
app.use(`${API}/compras`, comprasRoutes);
app.use(`${API}/documentos`, documentosRoutes);
app.use(`${API}/contratos`, contratosRoutes);
app.use(`${API}/facturacion`, facturacionRoutes);
app.use(`${API}/catalogo-servicios`, catalogoServiciosRoutes);
app.use(`${API}/servicios`, serviciosRoutes);
app.use(`${API}/turnos`,   turnosRoutes);
app.use(`${API}/certificados-publico`, certificadosPublicoRoutes);
app.use(`${API}/certificados`, certificadosRoutes);
app.use(`${API}/servicios-negados`, serviciosNegadosRoutes);
// ─── Archivos estáticos públicos (avatares, email marketing, catálogo) ───
// Deben servirse sin autenticación para que <img> tags funcionen en clientes de correo
// y en componentes React que usan <img src="/uploads/...">
app.use('/uploads/avatars', express.static('uploads/avatars'));
app.use('/uploads/email-marketing', express.static('uploads/email-marketing'));
app.use('/uploads/general', express.static('uploads/general'));

// ─── Archivos estáticos protegidos ───────────────────────────
// Los demás uploads requieren autenticación JWT (vía cookie o header)
app.use('/uploads', requireAuth, express.static('uploads'));

// Atendiendo solicitud específica de ruta por empresa
app.get(`${API}/empresas/:id/equipos`, (req, res, next) => {
  req.url = `/by-company/${req.params.id}`;
  equiposRoutes(req, res, next);
});
// app.use(`${API}/automations`, automationsRoutes);
// app.use(`${API}/ai`,          aiRoutes);
// app.use(`${API}/telephony`,   telephonyRoutes);
app.use(`${API}/inventario/locativo`, locativoRoutes);
app.use(`${API}/dashboard`,  dashboardRoutes);
app.use(`${API}/reports`,     reportsRoutes);
app.use(`${API}/informes`,    informesRoutes);
app.use(`${API}/budget`,      budgetRoutes);
app.use(`${API}/mantenimientos-programados`, mantenimientosProgramadosRoutes);

import centrosCostosRoutes from './modules/centros_costos/centros_costos.routes.js';
// ─── Prompt Specs (bajo /api/prompt-specs, no /api/v1) ────
app.use('/api/prompt-specs', promptSpecsRoutes);
app.use(`${API}/centros-costos`, centrosCostosRoutes);
app.use(`${API}/contabilidad`, contabilidadRoutes);
app.use(`${API}/busqueda-global`, busquedaGlobalRoutes);
app.use(`${API}/horas-extras`, horasExtrasRoutes);
// ─── Email Marketing (tracking público + rutas protegidas) ───
app.use('/api/email-marketing', emailMarketingRoutes);
app.use(`${API}/email-marketing`, emailMarketingRoutes);

// ─── 404 y manejo de errores ─────────────────────────────────
app.use(notFoundHandler);
app.use(errorHandler);

// ─── Bootstrap ───────────────────────────────────────────────
async function bootstrap() {
  const dbOk = await checkConnection();
  if (!dbOk) {
    logger.error('No se pudo iniciar: falla de conexión a PostgreSQL');
    process.exit(1);
  }

  // Ejecutar migraciones automáticamente
  try {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const backendRoot = path.resolve(__dirname, '..');
    const runnerPath = path.join(backendRoot, 'migrations', 'runner.js');
    logger.info('🔄 Ejecutando migraciones automáticas...');
    const output = execSync(`node "${runnerPath}"`, { cwd: backendRoot, stdio: 'pipe', encoding: 'utf-8' });
    logger.info('✅ Migraciones completadas:\n' + output);
  } catch (err) {
    // Un fallo de migración deja el esquema en un estado indeterminado: no se
    // debe arrancar el servidor con la base a medio migrar.
    logger.error('❌ Error ejecutando migraciones; se aborta el arranque', {
      error: err.message,
      output: err.stdout || '',
      stderr: err.stderr || '',
    });
    process.exit(1);
  }

  await connectRedis();

  // Iniciar job de cierre automático de turnos (23:59 America/Bogota)
  iniciarJobCierreAutomatico();

  // Iniciar job de notificaciones de SOAT (06:00 America/Bogota)
  iniciarJobSoatEmail();

  // Iniciar job de alertas de contratos (07:00 America/Bogota)
  if (env.CONTRATOS_JOB_ENABLED) {
    iniciarJobContratosAlertas();
  } else {
    logger.info('[Contratos] Job de alertas deshabilitado por CONTRATOS_JOB_ENABLED=false');
  }

  // Iniciar job de cierre contable mensual de OTs
  iniciarJobCierreContableOT();

  // Iniciar jobs de Email Marketing
  iniciarJobEnvioCampanas();   // Cada 3 minutos — procesa lotes de envío
  iniciarJobRebotes();         // Cada hora — detecta rebotes (NDR) en el buzón

  // Iniciar job de backups automático (02:00 AM)
  initBackupCronJob();

  // Inicializar festivos colombianos para año actual y siguiente
  inicializarFestivos().catch((err) =>
    logger.warn('[Festivos] No se pudieron inicializar los festivos', { error: err.message })
  );

  // Ejecutar migración automática pendiente para quitar UNIQUEs (solicitado para producción)
  try {
    await db.query('ALTER TABLE facturas DROP CONSTRAINT IF EXISTS facturas_numero_factura_key;');
    logger.info('✅ Constraint UNIQUE facturas_numero_factura_key eliminado (si existía)');
    await db.query('ALTER TABLE factura_remisiones DROP CONSTRAINT IF EXISTS factura_remisiones_remision_id_key;');
    logger.info('✅ Constraint UNIQUE factura_remisiones_remision_id_key eliminado (si existía)');
    await db.query('ALTER TABLE factura_ots DROP CONSTRAINT IF EXISTS factura_ots_ot_id_key;');
    logger.info('✅ Constraint UNIQUE factura_ots_ot_id_key eliminado (si existía)');
  } catch (err) {
    logger.warn('⚠️ No se pudo eliminar algún constraint UNIQUE de facturación', { error: err.message });
  }

  httpServer.listen(env.PORT, () => {
    logger.info(`🚀  CARGAR CRM API iniciada`, {
      port: env.PORT,
      env: env.NODE_ENV,
      url: `http://localhost:${env.PORT}/api/v1`,
    });
  });
}

bootstrap().catch((err) => {
  logger.error('Error fatal en bootstrap', { error: err.message });
  process.exit(1);
});

export default app;
