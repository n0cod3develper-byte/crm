-- Migración 141: Preservar trazabilidad histórica al anular facturas
-- FAC-H-02: En lugar de eliminar las relaciones factura↔remisión/OT al anular,
-- se marcan como "liberadas" para conservar el historial de auditoría.

ALTER TABLE factura_remisiones
  ADD COLUMN IF NOT EXISTS liberada_por_anulacion BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS liberada_at TIMESTAMPTZ;

ALTER TABLE factura_ots
  ADD COLUMN IF NOT EXISTS liberada_por_anulacion BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS liberada_at TIMESTAMPTZ;
