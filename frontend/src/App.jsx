import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';


// Stores & Contexts
import { useAuthStore } from './stores/authStore';
import { useThemeStore } from './stores/themeStore';
import { useAuth } from './contexts/AuthContext';
import { PermissionsProvider } from './contexts/PermissionsContext';
import { ProtectedRoute } from './components/auth/ProtectedRoute';
import { ErrorBoundary, SafeModule } from './components/ErrorBoundary';
import { Sidebar } from './components/layout/Sidebar';

// --- Configuración Global de Cube.js ---


// Lazy loaded pages
const LoginPage = lazy(() => import('./pages/Auth/LoginPage').then(m => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import('./pages/Auth/RegisterPage').then(m => ({ default: m.RegisterPage })));
const AuthCallback = lazy(() => import('./pages/Auth/AuthCallback').then(m => ({ default: m.AuthCallbackPage })));
const ForgotPasswordPage = lazy(() => import('./pages/Auth/ForgotPasswordPage').then(m => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('./pages/Auth/ResetPasswordPage').then(m => ({ default: m.ResetPasswordPage })));
const DashboardPage = lazy(() => import('./pages/Dashboard/DashboardPage').then(m => ({ default: m.DashboardPage })));
const CompaniesPage = lazy(() => import('./pages/Companies/CompaniesPage').then(m => ({ default: m.CompaniesPage })));
const CompanyDetailPage = lazy(() => import('./pages/Companies/CompanyDetailPage').then(m => ({ default: m.CompanyDetailPage })));
const ContactsPage = lazy(() => import('./pages/Contacts/ContactsPage').then(m => ({ default: m.ContactsPage })));
const PipelinePage = lazy(() => import('./pages/Pipeline/PipelinePage').then(m => ({ default: m.PipelinePage })));
const TasksPage = lazy(() => import('./pages/Tasks/TasksPage').then(m => ({ default: m.TasksPage })));
const LeadsPage = lazy(() => import('./pages/Leads/LeadsPage').then(m => ({ default: m.LeadsPage })));
const LeadDetailPage = lazy(() => import('./pages/Leads/LeadDetailPage').then(m => ({ default: m.LeadDetailPage })));
const InventoryPage = lazy(() => import('./pages/Inventory/InventoryPage').then(m => ({ default: m.InventoryPage })));
const CampaignsPage = lazy(() => import('./pages/Campaigns/CampaignsPage').then(m => ({ default: m.CampaignsPage })));
const SupportPage = lazy(() => import('./pages/Support/SupportPage').then(m => ({ default: m.SupportPage })));
const EmployeesPage = lazy(() => import('./pages/Employees/EmployeesPage').then(m => ({ default: m.EmployeesPage })));
const EquiposPage = lazy(() => import('./pages/Equipos/EquiposPage').then(m => ({ default: m.EquiposPage })));
const ContratosPage = lazy(() => import('./pages/Contratos/ContratosPage').then(m => ({ default: m.ContratosPage })));
const EquipoDetailPage = lazy(() => import('./pages/Equipos/EquipoDetailPage').then(m => ({ default: m.EquipoDetailPage })));
const HojaDeVidaPage = lazy(() => import('./pages/Equipos/HojaDeVidaPage').then(m => ({ default: m.HojaDeVidaPage })));
const MantenimientoPage = lazy(() => import('./pages/Mantenimiento/MantenimientoPage').then(m => ({ default: m.MantenimientoPage })));
const OTFormPage = lazy(() => import('./pages/Mantenimiento/OTFormPage').then(m => ({ default: m.OTFormPage })));
const OTDetailPage = lazy(() => import('./pages/Mantenimiento/OTDetailPage').then(m => ({ default: m.OTDetailPage })));
const CatalogDashboardPage = lazy(() => import('./pages/Inventory/CatalogDashboardPage').then(m => ({ default: m.CatalogDashboardPage })));
const CatalogListPage = lazy(() => import('./pages/Inventory/CatalogListPage').then(m => ({ default: m.CatalogListPage })));
const CatalogFormPage = lazy(() => import('./pages/Inventory/CatalogFormPage').then(m => ({ default: m.CatalogFormPage })));
const CatalogItemDetailPage = lazy(() => import('./pages/Inventory/CatalogItemDetailPage').then(m => ({ default: m.CatalogItemDetailPage })));
const MovementsPage = lazy(() => import('./pages/Inventory/MovementsPage').then(m => ({ default: m.MovementsPage })));
const PMAdminPage = lazy(() => import('./pages/Mantenimiento/PMAdminPage').then(m => ({ default: m.PMAdminPage })));
const ComponentesPage = lazy(() => import('./pages/Mantenimiento/ComponentesPage').then(m => ({ default: m.ComponentesPage })));
const CortesContablesPage = lazy(() => import('./pages/Mantenimiento/CortesContablesPage').then(m => ({ default: m.CortesContablesPage })));
const UbicacionesPage = lazy(() => import('./pages/Inventory/UbicacionesPage').then(m => ({ default: m.UbicacionesPage })));
const FamiliesPage = lazy(() => import('./pages/Inventory/FamiliesPage').then(m => ({ default: m.FamiliesPage })));

const ProveedoresListPage = lazy(() => import('./pages/Proveedores/ProveedoresListPage').then(m => ({ default: m.ProveedoresListPage })));
const ProveedorFormPage = lazy(() => import('./pages/Proveedores/ProveedorFormPage').then(m => ({ default: m.ProveedorFormPage })));
const ProveedorFichaPage = lazy(() => import('./pages/Proveedores/ProveedorFichaPage').then(m => ({ default: m.ProveedorFichaPage })));

const ComprasPage = lazy(() => import('./pages/Compras/ComprasPage').then(m => ({ default: m.ComprasPage })));
const DashboardComprasPage = lazy(() => import('./pages/Compras/DashboardComprasPage').then(m => ({ default: m.DashboardComprasPage })));
const SolicitudesListPage = lazy(() => import('./pages/Compras/SolicitudesListPage').then(m => ({ default: m.SolicitudesListPage })));
const SolicitudFormPage = lazy(() => import('./pages/Compras/SolicitudFormPage').then(m => ({ default: m.SolicitudFormPage })));
const ComparacionCotizacionesPage = lazy(() => import('./pages/Compras/ComparacionCotizacionesPage').then(m => ({ default: m.ComparacionCotizacionesPage })));
const OrdenesCompraPage = lazy(() => import('./pages/Compras/OrdenesCompraPage').then(m => ({ default: m.OrdenesCompraPage })));
const OrdenCompraFormPage = lazy(() => import('./pages/Compras/OrdenCompraFormPage').then(m => ({ default: m.OrdenCompraFormPage })));
const AprobacionesPage = lazy(() => import('./pages/Compras/AprobacionesPage').then(m => ({ default: m.AprobacionesPage })));
const RecepcionMercanciaPage = lazy(() => import('./pages/Compras/RecepcionMercanciaPage').then(m => ({ default: m.RecepcionMercanciaPage })));
const Error403Page = lazy(() => import('./pages/Auth/Error403Page').then(m => ({ default: m.Error403Page })));
const FacturacionDashboard = lazy(() => import('./pages/Facturacion/DashboardFacturacionPage').then(m => ({ default: m.DashboardFacturacionPage })));
const OtsPendientesPage = lazy(() => import('./pages/Facturacion/OtsPendientesPage').then(m => ({ default: m.OtsPendientesPage })));
const FacturasListPage = lazy(() => import('./pages/Facturacion/FacturasListPage').then(m => ({ default: m.FacturasListPage })));
const FacturaDetailPage = lazy(() => import('./pages/Facturacion/FacturaDetailPage').then(m => ({ default: m.FacturaDetailPage })));
const FacturaEditPage = lazy(() => import('./pages/Facturacion/FacturaEditPage').then(m => ({ default: m.FacturaEditPage })));
const CentrosCostosPage = lazy(() => import('./pages/CentrosCostos/CentrosCostosPage').then(m => ({ default: m.CentrosCostosPage })));
const RolesPage = lazy(() => import('./pages/Admin/RolesPage').then(m => ({ default: m.RolesPage })));
const UsersPage = lazy(() => import('./pages/Admin/UsersPage').then(m => ({ default: m.UsersPage })));
const ModulesPage = lazy(() => import('./pages/Admin/ModulesPage').then(m => ({ default: m.ModulesPage })));
const BackupsPage = lazy(() => import('./pages/Admin/BackupsPage').then(m => ({ default: m.BackupsPage })));
const AuditoriaPage = lazy(() => import('./pages/Admin/AuditoriaPage').then(m => ({ default: m.AuditoriaPage })));

const CatalogoServiciosPage = lazy(() => import('./pages/CatalogoServicios/CatalogoServiciosPage').then(m => ({ default: m.CatalogoServiciosPage })));
const ServiciosPage = lazy(() => import('./pages/Servicios/ServiciosPage').then(m => ({ default: m.ServiciosPage })));
const RemisionFormPage = lazy(() => import('./pages/Servicios/RemisionFormPage').then(m => ({ default: m.RemisionFormPage })));
const RemisionDetailPage = lazy(() => import('./pages/Servicios/RemisionDetailPage').then(m => ({ default: m.RemisionDetailPage })));

const SalesReportServicios = lazy(() => import('./pages/Reportes/SalesReportServicios').then(m => ({ default: m.SalesReportServicios })));
const SalesReportMantenimiento = lazy(() => import('./pages/Reportes/SalesReportMantenimiento').then(m => ({ default: m.SalesReportMantenimiento })));
const TurnoPage = lazy(() => import('./pages/Turnos/TurnoPage').then(m => ({ default: m.TurnoPage })));
const TurnoSupervisorPage = lazy(() => import('./pages/Turnos/TurnoSupervisorPage').then(m => ({ default: m.TurnoSupervisorPage })));
const ProfilePage = lazy(() => import('./pages/Profile/ProfilePage').then(m => ({ default: m.ProfilePage })));
const MantenimientosProgramados = lazy(() => import('./pages/MantenimientosProgramados').then(m => ({ default: m.default })));

const InformesIndexPage = lazy(() => import('./pages/Informes/InformesIndexPage').then(m => ({ default: m.InformesIndexPage })));
const InformesServiciosPage = lazy(() => import('./pages/Informes/InformesServiciosPage').then(m => ({ default: m.InformesServiciosPage })));
const InformesMantenimientoPage = lazy(() => import('./pages/Informes/InformesMantenimientoPage').then(m => ({ default: m.InformesMantenimientoPage })));
const InformesGestionHumanaPage = lazy(() => import('./pages/Informes/InformesGestionHumanaPage').then(m => ({ default: m.InformesGestionHumanaPage })));
const InformesVentasCombustiblePage = lazy(() => import('./pages/Informes/InformesVentasCombustiblePage').then(m => ({ default: m.InformesVentasCombustiblePage })));
const InformeRemisionesLiquidadasPage = lazy(() => import('./pages/Informes/InformeRemisionesLiquidadasPage').then(m => ({ default: m.InformeRemisionesLiquidadasPage })));
const HorasExtrasIndexPage = lazy(() => import('./pages/Informes/HorasExtrasIndexPage').then(m => ({ default: m.HorasExtrasIndexPage })));
const HorasExtrasServiciosPage = lazy(() => import('./pages/Informes/HorasExtrasServiciosPage').then(m => ({ default: m.HorasExtrasServiciosPage })));
const HorasExtrasMantenimientoPage = lazy(() => import('./pages/Informes/HorasExtrasMantenimientoPage').then(m => ({ default: m.HorasExtrasMantenimientoPage })));
const InformeCatalogoPage = lazy(() => import('./pages/Informes/InformeCatalogoPage').then(m => ({ default: m.InformeCatalogoPage })));
const InformeComprasPage = lazy(() => import('./pages/Informes/InformeComprasPage').then(m => ({ default: m.InformeComprasPage })));
const HorasExtrasServiciosV2Page = lazy(() => import('./pages/HorasExtras/HorasExtrasServiciosV2Page').then(m => ({ default: m.HorasExtrasServiciosV2Page })));
const HorasExtrasConfigPage = lazy(() => import('./pages/HorasExtras/HorasExtrasConfigPage').then(m => ({ default: m.HorasExtrasConfigPage })));
const GestionHumanaHorasExtrasPage = lazy(() => import('./pages/HorasExtras/GestionHumanaHorasExtrasPage').then(m => ({ default: m.GestionHumanaHorasExtrasPage })));

// Email Marketing Lazy Pages
const EmailMarketingPage = lazy(() => import('./pages/EmailMarketing/EmailMarketingPage').then(m => ({ default: m.EmailMarketingPage })));
const ContactosListaPage = lazy(() => import('./pages/EmailMarketing/ContactosListaPage').then(m => ({ default: m.ContactosListaPage })));
const PlantillasPage = lazy(() => import('./pages/EmailMarketing/PlantillasPage').then(m => ({ default: m.PlantillasPage })));
const CampanasPage = lazy(() => import('./pages/EmailMarketing/CampanasPage').then(m => ({ default: m.CampanasPage })));
const CampanaDetallePage = lazy(() => import('./pages/EmailMarketing/CampanaDetallePage').then(m => ({ default: m.CampanaDetallePage })));
const UnsubscribePage = lazy(() => import('./pages/EmailMarketing/UnsubscribePage').then(m => ({ default: m.UnsubscribePage })));
const InformesEmailMarketingPage = lazy(() => import('./pages/Informes/InformesEmailMarketingPage').then(m => ({ default: m.InformesEmailMarketingPage })));

const BudgetIndexPage = lazy(() => import('./pages/Presupuestos/BudgetIndexPage').then(m => ({ default: m.BudgetIndexPage })));
const BudgetFormPage = lazy(() => import('./pages/Presupuestos/BudgetFormPage').then(m => ({ default: m.BudgetFormPage })));

const PromptGeneratorPage = lazy(() => import('./pages/Sistemas/PromptGeneratorPage').then(m => ({ default: m.PromptGeneratorPage })));
const InformeDetalleEquiposPage = lazy(() => import('./pages/Informes/InformeDetalleEquiposPage').then(m => ({ default: m.InformeDetalleEquiposPage })));
const ServiciosNegadosPage = lazy(() => import('./pages/ServiciosNegados/ServiciosNegadosPage').then(m => ({ default: m.ServiciosNegadosPage })));
const InformeServiciosNegadosPage = lazy(() => import('./pages/Informes/InformeServiciosNegadosPage').then(m => ({ default: m.InformeServiciosNegadosPage })));
const InformeVentaDejadaPage = lazy(() => import('./pages/Informes/InformeVentaDejadaPage').then(m => ({ default: m.InformeVentaDejadaPage })));

const SupplierQuotesPage = lazy(() => import('./pages/SupplierQuotes/SupplierQuotesPage').then(m => ({ default: m.SupplierQuotesPage })));
const QuotesIndexPage = lazy(() => import('./pages/Quotes/QuotesIndexPage').then(m => ({ default: m.QuotesIndexPage })));
const QuotesPage = lazy(() => import('./pages/Quotes/QuotesPage').then(m => ({ default: m.QuotesPage })));
const QuoteDetailPage = lazy(() => import('./pages/Quotes/QuoteDetailPage').then(m => ({ default: m.QuoteDetailPage })));
const QuotesServiciosPage = lazy(() => import('./pages/Quotes/QuotesServiciosPage').then(m => ({ default: m.QuotesServiciosPage })));
const QuoteServicioFormPage = lazy(() => import('./pages/Quotes/QuoteServicioFormPage').then(m => ({ default: m.QuoteServicioFormPage })));
const SupplierQuoteForm = lazy(() => import('./pages/SupplierQuotes/SupplierQuoteForm').then(m => ({ default: m.SupplierQuoteForm })));
const SupplierQuoteDetail = lazy(() => import('./pages/SupplierQuotes/SupplierQuoteDetail').then(m => ({ default: m.SupplierQuoteDetail })));
const SolicitarCertificadoPage = lazy(() => import('./pages/CertificadosPublico/SolicitarCertificadoPage').then(m => ({ default: m.SolicitarCertificadoPage })));
const DescargarCertificadoPage = lazy(() => import('./pages/CertificadosPublico/DescargarCertificadoPage').then(m => ({ default: m.DescargarCertificadoPage })));
const CertificadoTemplatesPage = lazy(() => import('./pages/Certificados/CertificadoTemplatesPage').then(m => ({ default: m.CertificadoTemplatesPage })));
const ContabilidadDashboardPage = lazy(() => import('./pages/Contabilidad/ContabilidadDashboardPage').then(m => ({ default: m.ContabilidadDashboardPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PageLoader = () => (
  <div style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', background: 'var(--bg-app)' }}>
    <div className="spinner" style={{ width: '2rem', height: '2rem' }} />
  </div>
);

function App() {
  const { user } = useAuth();
  const applyTheme = useThemeStore(s => s.applyTheme);

  useEffect(() => {
    applyTheme();
  }, [applyTheme]);

  return (
    
      <QueryClientProvider client={queryClient}>
        <PermissionsProvider>
        
          <BrowserRouter basename="/">
            <ErrorBoundary>
            <div className="app-root">
              {user && <Sidebar />}
              <div className="app-main">
            <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* Rutas públicas */}
                <Route path="/login" element={<LoginPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/forgot-password" element={<ForgotPasswordPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                <Route path="/certificados/solicitar" element={<SolicitarCertificadoPage />} />
                <Route path="/certificados/descargar/:token" element={<DescargarCertificadoPage />} />
                <Route path="/unsubscribe/:token" element={<UnsubscribePage />} />

                {/* Rutas protegidas */}
                <Route path="/dashboard" element={<SafeModule context="dashboard"><DashboardPage /></SafeModule>} />
                <Route path="/companies" element={<ProtectedRoute modulo="empresas" accion="ver"><CompaniesPage /></ProtectedRoute>} />
                <Route path="/companies/:id" element={<ProtectedRoute modulo="empresas" accion="ver"><CompanyDetailPage /></ProtectedRoute>} />
                <Route path="/inventory" element={<SafeModule context="inventario" modulo="inventario" accion="ver"><InventoryPage /></SafeModule>} />
                <Route path="/inventory/ubicaciones" element={<SafeModule context="inventario" modulo="inventario" accion="ver"><UbicacionesPage /></SafeModule>} />
                <Route path="/catalogo" element={<SafeModule context="inventario" modulo="catalogo" accion="ver"><CatalogDashboardPage /></SafeModule>} />
                <Route path="/catalogo/familias" element={<SafeModule context="inventario" modulo="catalogo" accion="ver"><FamiliesPage /></SafeModule>} />
                <Route path="/catalogo/items" element={<SafeModule context="inventario" modulo="catalogo" accion="ver"><CatalogListPage /></SafeModule>} />
                <Route path="/inventario/movimientos" element={<SafeModule context="inventario" modulo="inventario" accion="ver"><MovementsPage /></SafeModule>} />
                <Route path="/catalogo/:id" element={<SafeModule context="inventario" modulo="catalogo" accion="ver"><CatalogItemDetailPage /></SafeModule>} />
                <Route path="/catalogo/nuevo" element={<SafeModule context="inventario" modulo="catalogo" accion="crear"><CatalogFormPage /></SafeModule>} />
                <Route path="/catalogo/:id/editar" element={<SafeModule context="inventario" modulo="catalogo" accion="editar"><CatalogFormPage /></SafeModule>} />
                <Route path="/mantenimiento" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="ver"><MantenimientoPage /></SafeModule>} />
                <Route path="/mantenimiento/nueva" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="crear"><OTFormPage /></SafeModule>} />
                <Route path="/mantenimiento/ot/:id" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="ver"><OTDetailPage /></SafeModule>} />
                <Route path="/mantenimiento/pm-config" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="crear"><PMAdminPage /></SafeModule>} />
                <Route path="/mantenimiento/componentes" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="crear"><ComponentesPage /></SafeModule>} />
                <Route path="/mantenimiento/cortes" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="ver"><CortesContablesPage /></SafeModule>} />
                <Route path="/mantenimiento/configuracion" element={<SafeModule context="mantenimiento" adminOnly><PMAdminPage /></SafeModule>} />
                <Route path="/mantenimiento/:id/editar" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="editar"><OTFormPage /></SafeModule>} />
                <Route path="/mantenimiento/:id" element={<SafeModule context="mantenimiento" modulo="ordenes_trabajo" accion="ver"><OTDetailPage /></SafeModule>} />
                <Route path="/admin/roles" element={<ProtectedRoute adminOnly><RolesPage /></ProtectedRoute>} />
                <Route path="/admin/usuarios" element={<ProtectedRoute adminOnly><UsersPage /></ProtectedRoute>} />
                <Route path="/admin/modulos" element={<ProtectedRoute adminOnly><ModulesPage /></ProtectedRoute>} />

                {/* Compras (Registro Simple e Historial) */}
                <Route path="/compras" element={<ProtectedRoute modulo="ordenes_compra" accion="ver"><ComprasPage /></ProtectedRoute>} />
                <Route path="/compras/registro" element={<ProtectedRoute modulo="ordenes_compra" accion="crear"><ComprasPage /></ProtectedRoute>} />
                <Route path="/compras/historial" element={<ProtectedRoute modulo="ordenes_compra" accion="ver"><ComprasPage /></ProtectedRoute>} />
                <Route path="/compras/oc" element={<ProtectedRoute modulo="ordenes_compra" accion="ver"><OrdenesCompraPage /></ProtectedRoute>} />
                <Route path="/compras/oc/:id/editar" element={<ProtectedRoute modulo="ordenes_compra" accion="ver"><OrdenCompraFormPage /></ProtectedRoute>} />
                
                {/* Comercial */}
                <Route path="/contacts" element={<ProtectedRoute modulo="contactos" accion="ver"><ContactsPage /></ProtectedRoute>} />
                <Route path="/contacts/:id" element={<ProtectedRoute modulo="contactos" accion="ver"><ContactsPage /></ProtectedRoute>} />
                <Route path="/pipeline" element={<ProtectedRoute modulo="pipeline" accion="ver"><PipelinePage /></ProtectedRoute>} />
                <Route path="/tasks" element={<ProtectedRoute modulo="tareas" accion="ver"><TasksPage /></ProtectedRoute>} />
                {/* Cotizaciones Clientes */}
                <Route path="/quotes" element={<ProtectedRoute modulo="cotizaciones" accion="ver"><QuotesIndexPage /></ProtectedRoute>} />
                
                {/* Mantenimiento */}
                <Route path="/quotes/mantenimiento" element={<ProtectedRoute modulo="cotizaciones" accion="ver"><QuotesPage /></ProtectedRoute>} />
                <Route path="/quotes/mantenimiento/:id" element={<ProtectedRoute modulo="cotizaciones" accion="ver"><QuoteDetailPage /></ProtectedRoute>} />
                
                {/* Servicios */}
                <Route path="/quotes/servicios" element={<ProtectedRoute modulo="cotizaciones" accion="ver"><QuotesServiciosPage /></ProtectedRoute>} />
                <Route path="/quotes/servicios/nueva" element={<ProtectedRoute modulo="cotizaciones" accion="crear"><QuoteServicioFormPage /></ProtectedRoute>} />
                <Route path="/quotes/servicios/:id" element={<ProtectedRoute modulo="cotizaciones" accion="ver"><QuoteServicioFormPage /></ProtectedRoute>} />

                {/* Cotizaciones a Proveedores */}
                <Route path="/supplier-quotes" element={<ProtectedRoute><SupplierQuotesPage /></ProtectedRoute>} />
                <Route path="/supplier-quotes/new" element={<ProtectedRoute><SupplierQuoteForm /></ProtectedRoute>} />
                <Route path="/supplier-quotes/:id" element={<ProtectedRoute><SupplierQuoteDetail /></ProtectedRoute>} />
                <Route path="/supplier-quotes/:id/edit" element={<ProtectedRoute><SupplierQuoteForm /></ProtectedRoute>} />

                {/* Marketing */}
                <Route path="/leads" element={<ProtectedRoute modulo="leads" accion="ver"><LeadsPage /></ProtectedRoute>} />
                <Route path="/leads/:id" element={<ProtectedRoute modulo="leads" accion="ver"><LeadDetailPage /></ProtectedRoute>} />
                <Route path="/campaigns" element={<ProtectedRoute modulo="campanas" accion="ver"><CampaignsPage /></ProtectedRoute>} />

                {/* Operaciones */}
                <Route path="/support" element={<ProtectedRoute modulo="soporte" accion="ver"><SupportPage /></ProtectedRoute>} />
                <Route path="/employees" element={<ProtectedRoute modulo="empleados" accion="ver"><EmployeesPage /></ProtectedRoute>} />
                <Route path="/equipos" element={<ProtectedRoute modulo="equipos" accion="ver"><EquiposPage /></ProtectedRoute>} />
                <Route path="/equipos/:id" element={<ProtectedRoute modulo="equipos" accion="ver"><EquipoDetailPage /></ProtectedRoute>} />
                <Route path="/equipos/:id/hoja-de-vida" element={<ProtectedRoute modulo="equipos" accion="ver"><HojaDeVidaPage /></ProtectedRoute>} />
                <Route path="/contratos" element={<ProtectedRoute modulo="contratos" accion="ver"><ContratosPage /></ProtectedRoute>} />
                <Route path="/turnos" element={<ProtectedRoute modulo="turnos" accion="ver"><TurnoPage /></ProtectedRoute>} />
                <Route path="/turnos/supervisor" element={<ProtectedRoute modulo="turnos" accion="ver"><TurnoSupervisorPage /></ProtectedRoute>} />

                {/* Servicios / Remisiones */}
                <Route path="/catalogo-servicios" element={<ProtectedRoute><CatalogoServiciosPage /></ProtectedRoute>} />
                <Route path="/servicios" element={<ProtectedRoute><ServiciosPage /></ProtectedRoute>} />
                <Route path="/servicios/nueva" element={<ProtectedRoute><RemisionFormPage /></ProtectedRoute>} />
                <Route path="/servicios/:id" element={<ProtectedRoute><RemisionDetailPage /></ProtectedRoute>} />
                <Route path="/servicios/:id/editar" element={<ProtectedRoute><RemisionFormPage /></ProtectedRoute>} />

                {/* Facturación */}
                <Route path="/facturacion" element={<ProtectedRoute modulo="facturacion" accion="ver"><FacturacionDashboard /></ProtectedRoute>} />
                <Route path="/facturacion/pendientes" element={<ProtectedRoute modulo="facturacion" accion="ver"><OtsPendientesPage /></ProtectedRoute>} />
                <Route path="/facturacion/facturas" element={<ProtectedRoute modulo="facturacion" accion="ver"><FacturasListPage /></ProtectedRoute>} />
                <Route path="/facturacion/facturas/:id" element={<ProtectedRoute modulo="facturacion" accion="ver"><FacturaDetailPage /></ProtectedRoute>} />
                <Route path="/facturacion/facturas/:id/editar" element={<ProtectedRoute modulo="facturacion" accion="editar"><FacturaEditPage /></ProtectedRoute>} />

                {/* Centros de Costos */}
                <Route path="/centros-costos" element={<ProtectedRoute modulo="centros_costos" accion="ver"><CentrosCostosPage /></ProtectedRoute>} />

                {/* Contabilidad */}
                <Route path="/contabilidad" element={<ProtectedRoute modulo="contabilidad" accion="ver"><ContabilidadDashboardPage /></ProtectedRoute>} />

                {/* Logística */}
                <Route path="/proveedores" element={<ProtectedRoute modulo="proveedores" accion="ver"><ProveedoresListPage /></ProtectedRoute>} />
                <Route path="/proveedores/nuevo" element={<ProtectedRoute modulo="proveedores" accion="crear"><ProveedorFormPage /></ProtectedRoute>} />
                <Route path="/proveedores/:id" element={<ProtectedRoute modulo="proveedores" accion="ver"><ProveedorFichaPage /></ProtectedRoute>} />

                {/* Analítica / BI */}
                
                <Route path="/reportes/servicios" element={<ProtectedRoute><SalesReportServicios /></ProtectedRoute>} />
                <Route path="/reportes/mantenimiento" element={<ProtectedRoute><SalesReportMantenimiento /></ProtectedRoute>} />

                {/* Informes */}
                <Route path="/informes" element={<ProtectedRoute><InformesIndexPage /></ProtectedRoute>} />
                <Route path="/informes/dinamicos" element={<ProtectedRoute><InformesIndexPage /></ProtectedRoute>} />
                <Route path="/informes/servicios" element={<ProtectedRoute><InformesServiciosPage /></ProtectedRoute>} />
                <Route path="/informes/mantenimiento" element={<ProtectedRoute><InformesMantenimientoPage /></ProtectedRoute>} />
                <Route path="/informes/gestion-humana" element={<ProtectedRoute><InformesGestionHumanaPage /></ProtectedRoute>} />
                <Route path="/informes/ventas-combustible" element={<ProtectedRoute><InformesVentasCombustiblePage /></ProtectedRoute>} />
                <Route path="/informes/remisiones-liquidadas" element={<ProtectedRoute><InformeRemisionesLiquidadasPage /></ProtectedRoute>} />
                <Route path="/informes/horas-extras" element={<ProtectedRoute><HorasExtrasIndexPage /></ProtectedRoute>} />
                <Route path="/informes/horas-extras/servicios" element={<ProtectedRoute><HorasExtrasServiciosPage /></ProtectedRoute>} />
                <Route path="/informes/horas-extras/mantenimiento" element={<ProtectedRoute><HorasExtrasMantenimientoPage /></ProtectedRoute>} />
                <Route path="/informes/horas-extras/gestion-humana" element={<ProtectedRoute><GestionHumanaHorasExtrasPage /></ProtectedRoute>} />
                <Route path="/horas-extras/configuracion" element={<ProtectedRoute><HorasExtrasConfigPage /></ProtectedRoute>} />
                <Route path="/informes/email-marketing" element={<ProtectedRoute><InformesEmailMarketingPage /></ProtectedRoute>} />
                <Route path="/informes/catalogo" element={<ProtectedRoute><InformeCatalogoPage /></ProtectedRoute>} />
                <Route path="/informes/compras" element={<ProtectedRoute><InformeComprasPage /></ProtectedRoute>} />

                {/* Email Marketing CRUD routes */}
                <Route path="/email-marketing" element={<ProtectedRoute modulo="email_marketing" accion="ver"><EmailMarketingPage /></ProtectedRoute>} />
                <Route path="/email-marketing/contactos" element={<ProtectedRoute modulo="email_marketing" accion="ver"><ContactosListaPage /></ProtectedRoute>} />
                <Route path="/email-marketing/plantillas" element={<ProtectedRoute modulo="email_marketing" accion="ver"><PlantillasPage /></ProtectedRoute>} />
                <Route path="/email-marketing/campanas" element={<ProtectedRoute modulo="email_marketing" accion="ver"><CampanasPage /></ProtectedRoute>} />
                <Route path="/email-marketing/campanas/:id" element={<ProtectedRoute modulo="email_marketing" accion="ver"><CampanaDetallePage /></ProtectedRoute>} />

                {/* Presupuestos */}
                <Route path="/presupuestos" element={<ProtectedRoute><BudgetIndexPage /></ProtectedRoute>} />
                <Route path="/presupuestos/area/:areaId" element={<ProtectedRoute><BudgetFormPage /></ProtectedRoute>} />

                {/* Perfil */}
                <Route path="/perfil" element={<ProtectedRoute><ProfilePage /></ProtectedRoute>} />

                {/* Programación de Mantenimientos */}
                <Route path="/mantenimientos-programados/*" element={<ProtectedRoute><MantenimientosProgramados /></ProtectedRoute>} />

                {/* Informes Mantenimiento */}
                <Route path="/informes/mantenimiento/detalle-equipos" element={<ProtectedRoute><InformeDetalleEquiposPage /></ProtectedRoute>} />

                {/* Sistemas */}
                <Route path="/sistemas/generador-prompts" element={<ProtectedRoute adminOnly><PromptGeneratorPage /></ProtectedRoute>} />

                {/* Admin Usuarios */}
                <Route path="/admin/users" element={<ProtectedRoute adminOnly><UsersPage /></ProtectedRoute>} />
                <Route path="/admin/backups" element={<ProtectedRoute adminOnly><BackupsPage /></ProtectedRoute>} />
                <Route path="/admin/auditoria" element={<ProtectedRoute adminOnly><AuditoriaPage /></ProtectedRoute>} />

                {/* Plantillas de Certificado */}
                <Route path="/certificados/plantillas" element={<ProtectedRoute modulo="empleados" accion="ver"><CertificadoTemplatesPage /></ProtectedRoute>} />

                {/* Servicios Negados */}
                <Route path="/servicios-negados" element={<ProtectedRoute><ServiciosNegadosPage /></ProtectedRoute>} />
                <Route path="/informes/servicios-negados" element={<ProtectedRoute><InformeServiciosNegadosPage /></ProtectedRoute>} />
                <Route path="/informes/venta-dejada-percibir" element={<ProtectedRoute><InformeVentaDejadaPage /></ProtectedRoute>} />
                <Route path="/informes/hoja-de-vida" element={<ProtectedRoute><HojaDeVidaPage /></ProtectedRoute>} />

                {/* Redirect raíz */}
                <Route path="/403" element={<Error403Page />} />
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
              </Routes>
            </Suspense>
              </div>
            </div>
            </ErrorBoundary>
          </BrowserRouter>
        </PermissionsProvider>

        <Toaster
          position="top-right"
          toastOptions={{
            style: {
              background: 'var(--bg-elevated)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-color)',
              fontFamily: 'var(--font-sans)',
              fontSize: '14px',
            },
            success: { iconTheme: { primary: '#22c55e', secondary: 'white' } },
            error: { iconTheme: { primary: '#ef4444', secondary: 'white' } },
          }}
        />
      </QueryClientProvider>
    
  );
}

export default App;
