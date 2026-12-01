-- ============================================================
-- Migración 148: Estado (Activo / Inactivo) para contactos
-- Tipo: ADITIVA
-- Compatibilidad: los contactos existentes quedan como 'Activo'
-- ============================================================

ALTER TABLE contacts
  ADD COLUMN IF NOT EXISTS estado VARCHAR(10) NOT NULL DEFAULT 'Activo'
  CHECK (estado IN ('Activo', 'Inactivo'));

COMMENT ON COLUMN contacts.estado IS
  'Estado del contacto: Activo o Inactivo. No reemplaza el borrado lógico (deleted_at).';
