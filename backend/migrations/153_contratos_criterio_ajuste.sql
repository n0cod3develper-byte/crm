-- Migración 153: criterio de ajuste de tarifa por contrato.
-- Permite guardar con qué criterio se ajusta la tarifa (porcentaje fijo, IPC,
-- valor fijo u otro) y su valor de referencia. El porcentaje efectivo se sigue
-- registrando en contrato_ajustes al aplicar cada ajuste.

ALTER TABLE contratos
  ADD COLUMN IF NOT EXISTS criterio_ajuste VARCHAR(20)
    CHECK (criterio_ajuste IN ('PORCENTAJE', 'IPC', 'FIJO', 'OTRO')),
  ADD COLUMN IF NOT EXISTS valor_criterio NUMERIC(12,2)
    CHECK (valor_criterio IS NULL OR valor_criterio >= 0);
