import crypto from 'crypto';
import { describe, it, expect, afterAll } from 'vitest';
import { createTestDbPool } from '../helpers/testDb.js';

describe('Excepciones de disponibilidad — tabla, RLS, concurrencia y RPC agendar_turno_oc (Postgres real)', () => {
  const pool = createTestDbPool();

  afterAll(async () => {
    await pool.end();
  });

  // Fechas dedicadas (Miércoles=3, Jueves=4, Viernes=5, Sábado=6) para no chocar con turnos-atomic (Domingo=0, Lunes=1)
  const MIERCOLES_EXC = '2099-11-04'; // dia_semana = 3
  const JUEVES_EXC = '2099-11-05';    // dia_semana = 4
  const VIERNES_EXC = '2099-11-06';   // dia_semana = 5
  const SABADO_EXC = '2099-11-07';    // dia_semana = 6
  const HOY_TEST = '2026-12-28';

  async function seedDisponibilidad({
    diaSemana = 1,
    cuposPorHora = 2,
    activo = true,
    horaInicio = '08:00',
    horaFin = '16:00'
  } = {}) {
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

  async function seedOrdenes({ count = 1, fechaLimite = '2099-12-31' } = {}) {
    const suffix = crypto.randomUUID().slice(0, 8);
    const provRes = await pool.query(
      `INSERT INTO public.proveedores (nombre, email_contacto) VALUES ($1, $2) RETURNING id`,
      [`Prov Exc ${suffix}`, `exc-${suffix}@test.local`]
    );
    const proveedorId = provRes.rows[0].id;

    const ocIds = [];
    for (let i = 0; i < count; i += 1) {
      const ocRes = await pool.query(
        `INSERT INTO public.ordenes_compra (
           numero_oc, proveedor_id, fecha_emision, fecha_limite_entrega, estado, token_acceso
         )
         VALUES ($1, $2, '2026-12-01', $3::date, 'PENDIENTE_TURNO', $4)
         RETURNING id`,
        [`OC-E-${suffix}-${i}`, proveedorId, fechaLimite, crypto.randomUUID()]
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

  async function cleanupExcepciones(fechas) {
    for (const f of fechas) {
      await pool.query('DELETE FROM public.configuracion_excepciones WHERE fecha = $1::date', [f]).catch(() => {});
    }
  }

  async function callAgendarRpc(
    clientOrPool,
    { ocId, fecha = JUEVES_EXC, hora = '09:00', patente = 'AA123BB', chofer = 'Test', hoy = HOY_TEST }
  ) {
    return clientOrPool.query(
      `SELECT public.agendar_turno_oc($1::uuid, $2::date, $3::time, $4::text, $5::text, $6::date) AS res`,
      [ocId, fecha, hora, patente, chofer, hoy]
    );
  }

  async function callGuardarExcepcion(
    clientOrPool,
    {
      fecha,
      tipo,
      horaInicio = null,
      horaFin = null,
      cuposPorHora = null,
      motivo = null,
      creadoPor = null,
      excepcionId = null,
      hoy = HOY_TEST,
      updatedAt = new Date().toISOString()
    }
  ) {
    return clientOrPool.query(
      `SELECT public.guardar_excepcion_disponibilidad(
         $1::date, $2::text, $3::time, $4::time, $5::integer, $6::text, $7::uuid, $8::uuid, $9::date, $10::timestamptz
       ) AS res`,
      [fecha, tipo, horaInicio, horaFin, cuposPorHora, motivo, creadoPor, excepcionId, hoy, updatedAt]
    );
  }

  it('tabla configuracion_excepciones tiene RLS sin grants públicos, y agendar_turno_oc + guardar_excepcion_disponibilidad conservan search_path=public y EXECUTE solo para service_role', async () => {
    const tblRes = await pool.query(
      `SELECT c.relrowsecurity AS rls_enabled,
              has_table_privilege('anon', c.oid, 'SELECT') AS anon_sel,
              has_table_privilege('authenticated', c.oid, 'SELECT') AS auth_sel,
              has_table_privilege('service_role', c.oid, 'INSERT') AS service_ins
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'configuracion_excepciones'`
    );
    expect(tblRes.rows.length).toBe(1);
    expect(tblRes.rows[0].rls_enabled).toBe(true);
    expect(tblRes.rows[0].anon_sel).toBe(false);
    expect(tblRes.rows[0].auth_sel).toBe(false);
    expect(tblRes.rows[0].service_ins).toBe(true);

    const fnRes = await pool.query(
      `SELECT p.proname,
              pg_get_function_identity_arguments(p.oid) AS args,
              p.prosecdef AS security_definer,
              p.proconfig AS config,
              has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
              has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
              has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_exec
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('agendar_turno_oc', 'guardar_excepcion_disponibilidad')
       ORDER BY p.proname`
    );
    expect(fnRes.rows.length).toBe(2);

    const agendarFn = fnRes.rows.find((r) => r.proname === 'agendar_turno_oc');
    expect(agendarFn.args).toBe(
      'p_orden_compra_id uuid, p_fecha_turno date, p_hora_inicio time without time zone, p_patente_vehiculo text, p_datos_chofer text, p_hoy_local date'
    );
    for (const row of fnRes.rows) {
      expect(row.security_definer).toBe(true);
      expect(row.config).toEqual(expect.arrayContaining(['search_path=public']));
      expect(row.anon_exec).toBe(false);
      expect(row.auth_exec).toBe(false);
      expect(row.service_exec).toBe(true);
    }
  }, 15000);

  it('día CERRADO rechaza agendamiento con 22023 sin exponer motivo interno, y sin excepción funciona igual que antes', async () => {
    const restoreJueves = await seedDisponibilidad({ diaSemana: 4, cuposPorHora: 2, activo: true });
    const restoreViernes = await seedDisponibilidad({ diaSemana: 5, cuposPorHora: 2, activo: true });
    const fx = await seedOrdenes({ count: 2 });

    try {
      await cleanupExcepciones([JUEVES_EXC, VIERNES_EXC]);

      // Crear excepción CERRADO en JUEVES_EXC con motivo interno confidencial
      await callGuardarExcepcion(pool, {
        fecha: JUEVES_EXC,
        tipo: 'CERRADO',
        motivo: 'Inventario interno confidencial'
      });

      // Intentar agendar en JUEVES_EXC -> 22023 y NO debe incluir el texto del motivo
      let caughtErr = null;
      try {
        await callAgendarRpc(pool, { ocId: fx.ocIds[0], fecha: JUEVES_EXC, hora: '09:00' });
      } catch (err) {
        caughtErr = err;
      }
      expect(caughtErr).not.toBeNull();
      expect(caughtErr.code).toBe('22023');
      expect(String(caughtErr.message)).not.toMatch(/Inventario interno confidencial/i);

      // VIERNES_EXC sin excepción sigue funcionando normalmente con la regla semanal
      const resOk = await callAgendarRpc(pool, { ocId: fx.ocIds[1], fecha: VIERNES_EXC, hora: '09:00' });
      expect(resOk.rows[0].res.estado).toBe('TURNO_SOLICITADO');
    } finally {
      await cleanupExcepciones([JUEVES_EXC, VIERNES_EXC]);
      await fx.cleanup();
      await restoreJueves();
      await restoreViernes();
    }
  }, 15000);

  it('HORARIO_ESPECIAL limita las horas permitidas e incluso habilita un día semanal inactivo (Sábado)', async () => {
    const restoreJueves = await seedDisponibilidad({
      diaSemana: 4,
      cuposPorHora: 2,
      activo: true,
      horaInicio: '08:00',
      horaFin: '16:00'
    });
    const restoreSab = await seedDisponibilidad({ diaSemana: 6, cuposPorHora: 1, activo: false });
    const fx = await seedOrdenes({ count: 2 });

    try {
      await cleanupExcepciones([JUEVES_EXC, SABADO_EXC]);

      // Reducir Jueves a 09:00 - 12:00
      await callGuardarExcepcion(pool, {
        fecha: JUEVES_EXC,
        tipo: 'HORARIO_ESPECIAL',
        horaInicio: '09:00',
        horaFin: '12:00',
        motivo: 'Jornada reducida'
      });

      // 08:00 (antes de 09:00) y 12:00 (en el límite superior) deben rechazarse con 22023
      await expect(
        callAgendarRpc(pool, { ocId: fx.ocIds[0], fecha: JUEVES_EXC, hora: '08:00' })
      ).rejects.toMatchObject({ code: '22023' });
      await expect(
        callAgendarRpc(pool, { ocId: fx.ocIds[0], fecha: JUEVES_EXC, hora: '12:00' })
      ).rejects.toMatchObject({ code: '22023' });

      // 10:00 sí entra en la franja especial
      const resJueves = await callAgendarRpc(pool, { ocId: fx.ocIds[0], fecha: JUEVES_EXC, hora: '10:00' });
      expect(resJueves.rows[0].res.estado).toBe('TURNO_SOLICITADO');

      // Habilitar Sábado extraordinario 09:00 - 11:00 con 1 cupo/h
      await callGuardarExcepcion(pool, {
        fecha: SABADO_EXC,
        tipo: 'HORARIO_ESPECIAL',
        horaInicio: '09:00',
        horaFin: '11:00',
        cuposPorHora: 1,
        motivo: 'Apertura extraordinaria'
      });
      const resSab = await callAgendarRpc(pool, { ocId: fx.ocIds[1], fecha: SABADO_EXC, hora: '09:00' });
      expect(resSab.rows[0].res.estado).toBe('TURNO_SOLICITADO');

      // CUPOS_ESPECIALES sobre Sábado inactivo debe rechazarse (22023)
      await cleanupExcepciones([SABADO_EXC]);
      await expect(
        callGuardarExcepcion(pool, {
          fecha: SABADO_EXC,
          tipo: 'CUPOS_ESPECIALES',
          cuposPorHora: 3
        })
      ).rejects.toMatchObject({ code: '22023' });
    } finally {
      await cleanupExcepciones([JUEVES_EXC, SABADO_EXC]);
      await fx.cleanup();
      await restoreJueves();
      await restoreSab();
    }
  }, 15000);

  it('CUPOS_ESPECIALES se respeta bajo concurrencia real (cupo reducido de 3 a 1) e informa turnos vigentes afectados y excedentes por hora sin cancelarlos', async () => {
    const restoreMiercoles = await seedDisponibilidad({
      diaSemana: 3,
      cuposPorHora: 3,
      activo: true,
      horaInicio: '08:00',
      horaFin: '16:00'
    });
    const fx = await seedOrdenes({ count: 4 });
    const c1 = await pool.connect();
    const c2 = await pool.connect();

    try {
      await cleanupExcepciones([MIERCOLES_EXC]);

      // 1) Reducir cupos del Miércoles de 3 a 1 mediante CUPOS_ESPECIALES
      await callGuardarExcepcion(pool, {
        fecha: MIERCOLES_EXC,
        tipo: 'CUPOS_ESPECIALES',
        cuposPorHora: 1,
        motivo: 'Mantenimiento de autoelevador'
      });

      // 2) Dos OCs compiten simultáneamente por el único cupo a las 09:00
      const runAsServiceRole = async (client, ocId, patente) => {
        try {
          await client.query('BEGIN');
          await client.query('SET LOCAL ROLE service_role');
          const r = await callAgendarRpc(client, { ocId, fecha: MIERCOLES_EXC, hora: '09:00', patente });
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

      // 3) Agregar 2 turnos vigentes a las 11:00 + 1 COMPLETADO a las 10:00, luego bajar cupos a 1 -> debe informar excedente en 11:00
      await pool.query(
        `INSERT INTO public.turnos (orden_compra_id, fecha_turno, hora_inicio, hora_fin, patente_vehiculo, estado)
         VALUES ($1, $2::date, '10:00'::time, '11:00'::time, 'CC333CC', 'COMPLETADO'::public.status_turno),
                ($3, $2::date, '11:00'::time, '12:00'::time, 'DD444DD', 'CONFIRMADO'::public.status_turno)`,
        [fx.ocIds[2], MIERCOLES_EXC, fx.ocIds[3]]
      );
      // Agendar un 2do turno en la misma hora 11:00 tras subir temporalmente a 2, luego bajar a 1
      const excIdRes = await pool.query(
        'SELECT id FROM public.configuracion_excepciones WHERE fecha = $1::date',
        [MIERCOLES_EXC]
      );
      await callGuardarExcepcion(pool, {
        fecha: MIERCOLES_EXC,
        tipo: 'CUPOS_ESPECIALES',
        cuposPorHora: 2,
        excepcionId: excIdRes.rows[0].id
      });
      const perdedoraOc = fx.ocIds[0] === fulfilled[0].value.oc_id ? fx.ocIds[1] : fx.ocIds[0];
      await callAgendarRpc(pool, { ocId: perdedoraOc, fecha: MIERCOLES_EXC, hora: '11:00', patente: 'EE555EE' });

      // Bajar cupos de 2 a 1 -> debe informar excedente=1 a las 11:00 (2 vigentes vs cupo 1)
      const resReduccion = await callGuardarExcepcion(pool, {
        fecha: MIERCOLES_EXC,
        tipo: 'CUPOS_ESPECIALES',
        cuposPorHora: 1,
        excepcionId: excIdRes.rows[0].id
      });
      const payloadRed = resReduccion.rows[0].res;
      expect(payloadRed.excedentes_por_hora).toEqual([
        { hora: '11:00', turnos_vigentes: 2, cupo_nuevo: 1, excedente: 1 }
      ]);
      expect(payloadRed.turnos_afectados.length).toBe(2);

      // 4) Cerrar ese día -> cuenta solo los 3 turnos vigentes (09:00 + 2 de 11:00), NO el COMPLETADO de 10:00, y NO cancela ninguno
      const saved = await callGuardarExcepcion(pool, {
        fecha: MIERCOLES_EXC,
        tipo: 'CERRADO',
        motivo: 'Feriado decretado',
        excepcionId: excIdRes.rows[0].id
      });

      const payload = saved.rows[0].res;
      expect(payload.excepcion.tipo).toBe('CERRADO');
      expect(payload.turnos_afectados.length).toBe(3);
      expect(payload.turnos_afectados.every((t) => t.estado !== 'COMPLETADO' && t.estado !== 'CANCELADO')).toBe(true);

      const turnoCheck = await pool.query(
        `SELECT estado::text FROM public.turnos WHERE id = $1`,
        [payload.turnos_afectados[0].turno_id]
      );
      expect(['SOLICITADO', 'CONFIRMADO']).toContain(turnoCheck.rows[0].estado);
    } finally {
      c1.release();
      c2.release();
      await cleanupExcepciones([MIERCOLES_EXC]);
      await fx.cleanup();
      await restoreMiercoles();
    }
  }, 25000);

  it('editar una excepción moviéndola a una fecha que ya tiene otra lanza SQLSTATE 23505', async () => {
    try {
      await cleanupExcepciones([JUEVES_EXC, VIERNES_EXC]);

      const exc1 = await callGuardarExcepcion(pool, {
        fecha: JUEVES_EXC,
        tipo: 'CERRADO',
        motivo: 'Feriado 1'
      });
      await callGuardarExcepcion(pool, {
        fecha: VIERNES_EXC,
        tipo: 'CERRADO',
        motivo: 'Feriado 2'
      });

      const exc1Id = exc1.rows[0].res.excepcion.id;

      await expect(
        callGuardarExcepcion(pool, {
          fecha: VIERNES_EXC,
          tipo: 'CERRADO',
          motivo: 'Intento duplicado',
          excepcionId: exc1Id
        })
      ).rejects.toMatchObject({ code: '23505' });
    } finally {
      await cleanupExcepciones([JUEVES_EXC, VIERNES_EXC]);
    }
  }, 15000);
});
