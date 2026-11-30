-- Migración 143: Dar permiso puede_editar a gerencia en cotizaciones-servicios
-- COT-F-10: verificarPermiso exige puede_editar=TRUE para rutas PUT/PATCH de cotizaciones.
-- La migración 135 creó el rol gerencia solo con puede_ver y puede_exportar,
-- lo que bloqueaba a gerencia con 403 al intentar cambiar estado o editar cotizaciones.

UPDATE roles_permisos
SET puede_editar = TRUE
WHERE rol_id = (SELECT id FROM roles WHERE slug = 'gerencia')
  AND modulo_id = (SELECT id FROM modulos_sistema WHERE slug = 'cotizaciones-servicios');
