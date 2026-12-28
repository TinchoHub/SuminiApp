-- ============================================================================
-- SuminiApp - Migración 004b (Fase 2 OPCIONAL): Eliminar columnas duplicadas
-- de turno en public.ordenes_compra
--
-- IMPORTANTE — NO EJECUTAR ANTES DEL DESPLIEGUE DEL BACKEND (Commit 5):
--   Ejecutar esta migración únicamente DESPUÉS de:
--     1. Aplicar 004_turnos_atomico.sql en producción (backfill + RPC).
--     2. Desplegar el backend de Commit 5 en Render y verificar que el portal
--        público (disponibilidad + agendamiento) y el calendario funcionan
--        leyendo y escribiendo exclusivamente en public.turnos.
--     3. Verificar que no quedan OCs activas con fecha_turno sin fila en turnos:
--        SELECT COUNT(*) FROM public.ordenes_compra oc
--        WHERE oc.fecha_turno IS NOT NULL
--          AND UPPER(COALESCE(oc.estado, '')) <> 'ANULADA'
--          AND NOT EXISTS (SELECT 1 FROM public.turnos t WHERE t.orden_compra_id = oc.id);
--        (Debe devolver 0)
-- ============================================================================

BEGIN;

DROP INDEX IF EXISTS public.idx_ordenes_compra_fecha_turno;

ALTER TABLE public.ordenes_compra
  DROP COLUMN IF EXISTS fecha_turno,
  DROP COLUMN IF EXISTS hora_turno,
  DROP COLUMN IF EXISTS patente_vehiculo,
  DROP COLUMN IF EXISTS datos_chofer;

COMMIT;
