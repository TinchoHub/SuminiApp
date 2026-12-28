import crypto from 'crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { createTestDbPool } from '../helpers/testDb.js';

describe('RPC agendar_turno_oc — atomicidad sin sobreventa y fuente única en turnos (Postgres real)', () => {
  const pool = createTestDbPool();

  afterAll(async () => {
    await pool.end();
  });

  // 2099-12-07 es Lunes (dia_semana = 1), 2099-12-06 es Domingo (dia_semana = 0)
  const LUNES_FUTURO = '2099-12-07';
  const DOMINGO_FUTURO = '2099-12-06';

  async function seedDisponibilidad({ diaSemana = 1, cuposPorHora = 1, activo = true, horaInicio = '08:00', horaFin = '16:00' } = {}) {
    const prev = await pool.query(
      'SELECT * FROM public.configuracion_disponibilidad WHERE dia_semana = $1',
      [diaSemana]
    );
    const prevRow = prev.rows[0] || null;
    const nombres = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

    await pool.query(
      `INSERT INTO public.configuracion_disponibilidad (
         dia_semana, nombre_dia, hora_inicio, hora_fin, cupos_por_hora, activo
       )
       VALUES ($1, $2, $3::time, $4::time, $5, $6)
       ON CONFLICT (dia_semana) DO UPDATE
       SET hora_inicio = EXCLUDED.hora_inicio,
           hora_fin = EXCLUDED.hora_fin,
           cupos_por_hora = EXCLUDED.cupos_por_hora,
           activo = EXCLUDED.activo`,
      [diaSemana, nombres[diaSemana], horaInicio, horaFin, cuposPorHora, activo]
    );

    return async () => {
      if (prevRow) {
        await pool.query(
          `UPDATE public.configuracion_disponibilidad
           SET hora_inicio = $2, hora_fin = $3, cupos_por_hora = $4, activo = $5
           WHERE dia_semana = $1`,
          [diaSemana, prevRow.hora_inicio, prevRow.hora_fin, prevRow.cupos_por_hora, prevRow.activo]
        );
      } else {
        await pool.query('DELETE FROM public.configuracion_disponibilidad WHERE dia_semana = $1', [
          diaSemana
        ]);
      }
    };
  }

  async function seedOrdenes({ count = 1, estado = 'PENDIENTE_TURNO', fechaLimite = '2099-12-31' } = {}) {
    const suffix = crypto.randomUUID().slice(0, 8);
    const provRes = await pool.query(
      `INSERT INTO public.proveedores (nombre, email_contacto) VALUES ($1, $2) RETURNING id`,
      [`Prov Turno ${suffix}`, `turno-${suffix}@test.local`]
    );
    const proveedorId = provRes.rows[0].id;

    const ocIds = [];
    for (let i = 0; i < count; i += 1) {
      const ocRes = await pool.query(
        `INSERT INTO public.ordenes_compra (
           numero_oc, proveedor_id, fecha_emision, fecha_limite_entrega, estado, token_acceso
         )
         VALUES ($1, $2, '2026-12-01', $3::date, $4, $5)
         RETURNING id`,
        [`OC-T-${suffix}-${i}`, proveedorId, fechaLimite, estado, crypto.randomUUID()]
      );
      ocIds.push(ocRes.rows[0].id);
    }

    const cleanup = async () => {
      for (const ocId of ocIds) {
        await pool.query('DELETE FROM public.ordenes_compra WHERE id = $1', [ocId]);
      }
      await pool.query('DELETE FROM public.proveedores WHERE id = $1', [proveedorId]);
    };

    return { ocIds, proveedorId, cleanup };
  }

  async function callAgendarRpc(
    clientOrPool,
    { ocId, fecha = LUNES_FUTURO, hora = '09:00', patente = 'AA123BB', chofer = 'Juan', hoy = '2026-12-28' }
  ) {
    return clientOrPool.query(
      `SELECT public.agendar_turno_oc($1::uuid, $2::date, $3::time, $4::text, $5::text, $6::date) AS res`,
      [ocId, fecha, hora, patente, chofer, hoy]
    );
  }

  it('agendar_turno_oc es SECURITY DEFINER con search_path=public y EXECUTE solo para service_role', async () => {
    const fnRes = await pool.query(
      `SELECT p.prosecdef AS security_definer,
              p.proconfig AS config,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'agendar_turno_oc'`
    );

    expect(fnRes.rows.length).toBe(1);
    expect(fnRes.rows[0].security_definer).toBe(true);
    expect(fnRes.rows[0].config).toEqual(expect.arrayContaining(['search_path=public']));
    expect(fnRes.rows[0].anon_exec).toBe(false);
    expect(fnRes.rows[0].auth_exec).toBe(false);
    expect(fnRes.rows[0].service_exec).toBe(true);
  });

  it('concurrencia real sobre el último cupo (cupos_por_hora=1): solo 1 OC reserva y no hay sobreventa', async () => {
    const restoreDisp = await seedDisponibilidad({ diaSemana: 1, cuposPorHora: 1, activo: true });
    const fx = await seedOrdenes({ count: 2 });
    const c1 = await pool.connect();
    const c2 = await pool.connect();

    try {
      const runAsServiceRole = async (client, ocId, patente) => {
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE service_role');
          const r = await callAgendarRpc(client, { ocId, fecha: LUNES_FUTURO, hora: '09:00', patente });
          await client.query('COMMIT');
          return r.rows[0].res;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        }
      };

      const [r1, r2] = await Promise.allSettled([
        runAsServiceRole(c1, fx.ocIds[0], 'AA111AA'),
        runAsServiceRole(c2, fx.ocIds[1], 'BB222BB')
      ]);

      const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
      const rejected = [r1, r2].filter((r) => r.status === 'rejected');

      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);
      expect(rejected[0].reason.code).toBe('P0001');

      const turnosEnHora = await pool.query(
        `SELECT orden_compra_id, patente_vehiculo, estado::text
         FROM public.turnos
         WHERE fecha_turno = $1::date AND hora_inicio = '09:00'::time
           AND orden_compra_id = ANY($2::uuid[])`,
        [LUNES_FUTURO, fx.ocIds]
      );
      expect(turnosEnHora.rows.length).toBe(1);
      expect(turnosEnHora.rows[0].estado).toBe('SOLICITADO');

      // Verificar que NO escribió columnas duplicadas en ordenes_compra
      const ocGanadora = await pool.query(
        'SELECT estado, fecha_turno, hora_turno, patente_vehiculo FROM public.ordenes_compra WHERE id = $1',
        [turnosEnHora.rows[0].orden_compra_id]
      );
      expect(ocGanadora.rows[0].estado).toBe('TURNO_SOLICITADO');
      expect(ocGanadora.rows[0].fecha_turno).toBeNull();
      expect(ocGanadora.rows[0].hora_turno).toBeNull();
      expect(ocGanadora.rows[0].patente_vehiculo).toBeNull();
    } finally {
      c1.release();
      c2.release();
      await fx.cleanup();
      await restoreDisp();
    }
  }, 15000);

  it('reprogramar la misma OC actualiza su turno sin auto-bloquearse ni duplicar filas', async () => {
    const restoreDisp = await seedDisponibilidad({ diaSemana: 1, cuposPorHora: 1, activo: true });
    const fx = await seedOrdenes({ count: 1 });

    try {
      await callAgendarRpc(pool, { ocId: fx.ocIds[0], fecha: LUNES_FUTURO, hora: '09:00', patente: 'AA111AA' });

      // Misma hora con cupo=1 (actualiza patente sin auto-bloquearse)
      await callAgendarRpc(pool, { ocId: fx.ocIds[0], fecha: LUNES_FUTURO, hora: '09:00', patente: 'CC333CC' });

      // Reprogramar a 10:00
      const resReprog = await callAgendarRpc(pool, {
        ocId: fx.ocIds[0],
        fecha: LUNES_FUTURO,
        hora: '10:00',
        patente: 'DD444DD'
      });
      expect(resReprog.rows[0].res.turno.patente_vehiculo).toBe('DD444DD');

      const turnosOc = await pool.query(
        'SELECT hora_inicio::text, patente_vehiculo FROM public.turnos WHERE orden_compra_id = $1',
        [fx.ocIds[0]]
      );
      expect(turnosOc.rows.length).toBe(1);
      expect(turnosOc.rows[0].hora_inicio.slice(0, 5)).toBe('10:00');
      expect(turnosOc.rows[0].patente_vehiculo).toBe('DD444DD');
    } finally {
      await fx.cleanup();
      await restoreDisp();
    }
  }, 15000);

  it('rechaza OC cerrada/anulada, fecha pasada, fuera de fecha límite, día inactivo y hora fuera de franja', async () => {
    const restoreLunes = await seedDisponibilidad({
      diaSemana: 1,
      cuposPorHora: 2,
      activo: true,
      horaInicio: '08:00',
      horaFin: '16:00'
    });
    const restoreDom = await seedDisponibilidad({ diaSemana: 0, cuposPorHora: 1, activo: false });
    const fxAnulada = await seedOrdenes({ count: 1, estado: 'ANULADA' });
    const fxActiva = await seedOrdenes({ count: 1, estado: 'PENDIENTE_TURNO', fechaLimite: '2099-12-10' });

    try {
      // OC Anulada -> P0001
      await expect(
        callAgendarRpc(pool, { ocId: fxAnulada.ocIds[0], fecha: LUNES_FUTURO, hora: '09:00' })
      ).rejects.toMatchObject({ code: 'P0001' });

      // Fecha pasada (< hoy)
      await expect(
        callAgendarRpc(pool, {
          ocId: fxActiva.ocIds[0],
          fecha: '2026-12-01',
          hora: '09:00',
          hoy: '2026-12-28'
        })
      ).rejects.toMatchObject({ code: '22023' });

      // Supera fecha límite
      await expect(
        callAgendarRpc(pool, { ocId: fxActiva.ocIds[0], fecha: '2099-12-14', hora: '09:00' })
      ).rejects.toMatchObject({ code: '22023' });

      // Día inactivo (Domingo)
      await expect(
        callAgendarRpc(pool, { ocId: fxActiva.ocIds[0], fecha: DOMINGO_FUTURO, hora: '09:00' })
      ).rejects.toMatchObject({ code: '22023' });

      // Hora fuera de franja (17:00 cuando termina a las 16:00)
      await expect(
        callAgendarRpc(pool, { ocId: fxActiva.ocIds[0], fecha: LUNES_FUTURO, hora: '17:00' })
      ).rejects.toMatchObject({ code: '22023' });
    } finally {
      await fxAnulada.cleanup();
      await fxActiva.cleanup();
      await restoreLunes();
      await restoreDom();
    }
  }, 15000);
});
