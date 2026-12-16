-- ============================================================
-- Migración 150: Reparar users.rol_id en entornos nuevos
-- Fecha: 2026-12-01
--
-- El código de auth/RBAC usa users.rol_id, pero ninguna migración
-- anterior creaba la columna. En bases existentes fue agregada a mano;
-- una instalación limpia fallaba al autenticar. Esta migración deja el
-- esquema consistente sin romper bases que ya la tienen.
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS rol_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    WHERE t.relname = 'users'
      AND c.contype = 'f'
      AND pg_get_constraintdef(c.oid) ILIKE '%REFERENCES roles%'
  ) THEN
    ALTER TABLE users
      ADD CONSTRAINT users_rol_id_fkey
      FOREIGN KEY (rol_id) REFERENCES roles(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_rol_id ON users(rol_id);
