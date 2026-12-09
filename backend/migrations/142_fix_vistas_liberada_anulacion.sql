-- Migración 142: Corregir vistas SQL para excluir relaciones liberadas por anulación
-- FAC-F-03: Las vistas 116/117 calculan SUM sin filtrar liberada_por_anulacion=TRUE,
-- lo que hace que OTs/remisiones liberadas aparezcan con saldo=0 y no se puedan refacturar.
-- Solución: CREATE OR REPLACE VIEW (sin DROP — no rompe dependencias en producción).

-- ─── 1. Vista: ots_pendientes_facturar ───────────────────────────────────────
CREATE OR REPLACE VIEW ots_pendientes_facturar AS
SELECT
  ot.id,
  ot.consecutivo,
  ot.tipo_mantenimiento,
  ot.estado,
  ot.empresa_id,
  e.name AS empresa_nombre,
  e.nit AS empresa_nit,
  e.condicion_pago,
  liq.fecha_liquidacion,
  (EXTRACT(day FROM (now() - liq.fecha_liquidacion)))::integer AS dias_desde_liquidacion,
  liq.subtotal AS subtotal_original,
  liq.impuesto_valor AS iva_original,
  liq.total_final AS total_original,
  -- Saldo pendiente: excluir relaciones marcadas como liberadas por anulación
  (liq.total_final - COALESCE(
    (SELECT SUM(fo.total_ot) FROM factura_ots fo
     WHERE fo.ot_id = ot.id
       AND (fo.liberada_por_anulacion IS NULL OR fo.liberada_por_anulacion = FALSE)),
  0)) AS saldo_pendiente,
  (liq.total_final - COALESCE(
    (SELECT SUM(fo.total_ot) FROM factura_ots fo
     WHERE fo.ot_id = ot.id
       AND (fo.liberada_por_anulacion IS NULL OR fo.liberada_por_anulacion = FALSE)),
  0)) AS total,
  ((liq.total_final - COALESCE(
    (SELECT SUM(fo.total_ot) FROM factura_ots fo
     WHERE fo.ot_id = ot.id
       AND (fo.liberada_por_anulacion IS NULL OR fo.liberada_por_anulacion = FALSE)),
  0)) / 1.19) AS subtotal,
  ((liq.total_final - COALESCE(
    (SELECT SUM(fo.total_ot) FROM factura_ots fo
     WHERE fo.ot_id = ot.id
       AND (fo.liberada_por_anulacion IS NULL OR fo.liberada_por_anulacion = FALSE)),
  0)) - ((liq.total_final - COALESCE(
    (SELECT SUM(fo.total_ot) FROM factura_ots fo
     WHERE fo.ot_id = ot.id
       AND (fo.liberada_por_anulacion IS NULL OR fo.liberada_por_anulacion = FALSE)),
  0)) / 1.19)) AS iva_valor
FROM ordenes_trabajo ot
JOIN companies e ON ot.empresa_id = e.id
JOIN ot_liquidacion liq ON liq.orden_trabajo_id = ot.id
WHERE ot.estado IN ('LIQUIDADA', 'PARCIALMENTE_FACTURADA')
  AND (liq.total_final - COALESCE(
    (SELECT SUM(fo.total_ot) FROM factura_ots fo
     WHERE fo.ot_id = ot.id
       AND (fo.liberada_por_anulacion IS NULL OR fo.liberada_por_anulacion = FALSE)),
  0)) > 0;

-- ─── 2. Vista: remisiones_pendientes_facturar ────────────────────────────────
CREATE OR REPLACE VIEW remisiones_pendientes_facturar AS
SELECT
  r.id,
  r.numero_remision AS consecutivo,
  r.company_id AS empresa_id,
  c.name AS empresa_nombre,
  c.nit AS empresa_nit,
  r.created_at AS fecha_creacion,
  r.updated_at AS fecha_liquidacion,
  r.total_bruto AS subtotal_original,
  r.iva_valor AS iva_original,
  r.total_neto AS total_original,
  -- Total facturado: excluir relaciones liberadas por anulación
  COALESCE(
    (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
     WHERE fr.remision_id = r.id
       AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
  0) AS total_facturado,
  -- Saldo pendiente
  r.total_neto - COALESCE(
    (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
     WHERE fr.remision_id = r.id
       AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
  0) AS total,
  (r.total_neto - COALESCE(
    (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
     WHERE fr.remision_id = r.id
       AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
  0)) / NULLIF(r.total_neto, 0) AS proporcion,
  -- Subtotal e IVA proporcionales al saldo
  (r.total_bruto * (
    (r.total_neto - COALESCE(
      (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
       WHERE fr.remision_id = r.id
         AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
    0)) / NULLIF(r.total_neto, 0)
  ))::numeric(14,2) AS subtotal,
  (r.iva_valor * (
    (r.total_neto - COALESCE(
      (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
       WHERE fr.remision_id = r.id
         AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
    0)) / NULLIF(r.total_neto, 0)
  ))::numeric(14,2) AS iva_valor,
  r.forma_pago AS condicion_pago,
  EXTRACT(DAY FROM NOW() - r.updated_at)::int AS dias_desde_liquidacion,
  r.factura_id
FROM remisiones r
JOIN companies c ON c.id = r.company_id
WHERE r.estado IN ('LIQUIDADA', 'PARCIALMENTE_FACTURADA')
  AND r.deleted_at IS NULL
  AND (r.total_neto - COALESCE(
    (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
     WHERE fr.remision_id = r.id
       AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
  0)) > 0.01;

-- ─── 3. Vista: resumen_cartera_por_empresa ───────────────────────────────────
CREATE OR REPLACE VIEW resumen_cartera_por_empresa AS
WITH ots_data AS (
  SELECT
    e.id AS empresa_id,
    e.name,
    e.nit,
    COUNT(CASE WHEN ot.estado = 'LIQUIDADA'  THEN 1 END) AS ots_por_facturar,
    COUNT(CASE WHEN ot.estado = 'FACTURADA'  THEN 1 END) AS ots_facturadas,
    SUM(CASE WHEN ot.estado = 'LIQUIDADA'
      THEN liq.total_final ELSE 0 END) AS valor_pendiente_facturar,
    SUM(CASE WHEN ot.estado = 'FACTURADA'
      THEN liq.total_final ELSE 0 END) AS valor_facturado_total,
    MAX(liq.fecha_liquidacion) AS ultima_liquidacion
  FROM companies e
  JOIN ordenes_trabajo ot ON ot.empresa_id = e.id
  JOIN ot_liquidacion liq ON liq.orden_trabajo_id = ot.id
  WHERE ot.estado IN ('LIQUIDADA', 'FACTURADA')
  GROUP BY e.id, e.name, e.nit
),
remisiones_data AS (
  SELECT
    e.id AS empresa_id,
    e.name,
    e.nit,
    COUNT(CASE WHEN r.estado IN ('LIQUIDADA', 'PARCIALMENTE_FACTURADA') THEN 1 END) AS rem_por_facturar,
    COUNT(CASE WHEN r.estado = 'FACTURADA' THEN 1 END) AS rem_facturadas,
    -- Saldo pendiente: excluir relaciones liberadas por anulación
    SUM(CASE WHEN r.estado IN ('LIQUIDADA', 'PARCIALMENTE_FACTURADA')
      THEN r.total_neto - COALESCE(
        (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
         WHERE fr.remision_id = r.id
           AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
      0) ELSE 0 END) AS rem_valor_pendiente,
    -- Valor facturado: excluir relaciones liberadas por anulación
    SUM(COALESCE(
      (SELECT SUM(fr.total_rem) FROM factura_remisiones fr
       WHERE fr.remision_id = r.id
         AND (fr.liberada_por_anulacion IS NULL OR fr.liberada_por_anulacion = FALSE)),
    0)) AS rem_valor_facturado,
    MAX(r.updated_at) AS ultima_liquidacion
  FROM companies e
  JOIN remisiones r ON r.company_id = e.id
  WHERE r.estado IN ('LIQUIDADA', 'PARCIALMENTE_FACTURADA', 'FACTURADA')
    AND r.deleted_at IS NULL
  GROUP BY e.id, e.name, e.nit
)
SELECT
  COALESCE(o.empresa_id, r.empresa_id) AS empresa_id,
  COALESCE(o.name, r.name) AS name,
  COALESCE(o.nit, r.nit) AS nit,
  COALESCE(o.ots_por_facturar, 0) + COALESCE(r.rem_por_facturar, 0) AS ots_por_facturar,
  COALESCE(o.ots_facturadas, 0) + COALESCE(r.rem_facturadas, 0) AS ots_facturadas,
  COALESCE(o.valor_pendiente_facturar, 0) + COALESCE(r.rem_valor_pendiente, 0) AS valor_pendiente_facturar,
  COALESCE(o.valor_facturado_total, 0) + COALESCE(r.rem_valor_facturado, 0) AS valor_facturado_total,
  GREATEST(o.ultima_liquidacion, r.ultima_liquidacion) AS ultima_liquidacion
FROM ots_data o
FULL OUTER JOIN remisiones_data r ON o.empresa_id = r.empresa_id;
