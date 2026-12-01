-- ============================================================
-- Migración 149: Municipio en órdenes de trabajo
-- Tipo: ADITIVA
-- Compatibilidad: NULL para las OT existentes
-- ============================================================

ALTER TABLE ordenes_trabajo ADD COLUMN IF NOT EXISTS municipio VARCHAR(100);

COMMENT ON COLUMN ordenes_trabajo.municipio IS
  'Municipio donde se presta el servicio de la orden de trabajo.';
