-- 147: Normaliza equipos.motor a MAYÚSCULAS solo para valores de la lista nueva.
-- No toca valores legados (N/A, Hyster, etc.) ni agrega constraints.
-- Idempotente: una segunda ejecución no modifica filas.
-- El runner ya envuelve la migración en una transacción.

UPDATE equipos
SET motor = UPPER(BTRIM(motor))
WHERE motor IS NOT NULL
  AND UPPER(BTRIM(motor)) IN (
    'NISSAN', 'TOYOTA', 'CAT', 'MAZDA', 'ISUZU',
    'CUMMINS', 'FORD', 'CONTINENTAL', 'PERKINS'
  )
  AND motor <> UPPER(BTRIM(motor));
