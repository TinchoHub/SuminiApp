import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;
const hhmmRegex = /^\d{2}:\d{2}(:\d{2})?$/;

export const isoDateSchema = z
  .string()
  .regex(isoDateRegex, 'Formato de fecha inválido (esperado YYYY-MM-DD).');

export const proveedorSchema = z
  .object({
    nombre: z.string().trim().min(1).optional(),
    razon_social: z.string().trim().min(1).optional(),
    cuit: z.string().trim().max(30).optional().nullable(),
    email: z.string().trim().email('Email inválido.').optional().nullable().or(z.literal('')),
    email_contacto: z.string().trim().email('Email inválido.').optional().nullable().or(z.literal('')),
    telefono: z.string().trim().max(40).optional().nullable(),
    producto_ids: z.array(z.string().uuid('ID de producto inválido.')).optional()
  })
  .refine((data) => Boolean(data.nombre || data.razon_social), {
    message: 'El nombre o razón social es obligatorio.'
  });

export const proveedorUpdateSchema = z
  .object({
    nombre: z.string().trim().min(1).optional(),
    razon_social: z.string().trim().min(1).optional(),
    cuit: z.string().trim().max(30).optional().nullable(),
    email: z.string().trim().email('Email inválido.').optional().nullable().or(z.literal('')),
    email_contacto: z.string().trim().email('Email inválido.').optional().nullable().or(z.literal('')),
    telefono: z.string().trim().max(40).optional().nullable(),
    vinculos_agregar: z.array(z.string().uuid('ID de producto inválido en vinculos_agregar.')).optional(),
    vinculos_quitar: z.array(z.string().uuid('ID de producto inválido en vinculos_quitar.')).optional()
  })
  .refine((data) => Boolean(data.nombre || data.razon_social), {
    message: 'El nombre o razón social es obligatorio.'
  })
  .refine(
    (data) => {
      if (!data.vinculos_agregar?.length || !data.vinculos_quitar?.length) return true;
      const quitarSet = new Set(data.vinculos_quitar);
      return !data.vinculos_agregar.some((id) => quitarSet.has(id));
    },
    {
      message: 'Un mismo producto no puede figurar en vinculos_agregar y vinculos_quitar al mismo tiempo.'
    }
  );

export const productoCreateSchema = z.object({
  sku: z.string().trim().min(1, 'El SKU es obligatorio.').max(60).optional(),
  descripcion: z.string().trim().min(1, 'La descripción es obligatoria.').max(250).optional(),
  nombre: z.string().trim().min(1).max(250).optional(),
  unidad_medida: z.string().trim().min(1).max(30).optional(),
  material_antiguo: z.string().trim().max(60).optional().nullable()
}).refine((data) => Boolean(data.descripcion || data.nombre), {
  message: 'La descripción del producto es obligatoria.'
});

export const productoUpdateSchema = z.object({
  sku: z.string().trim().min(1).max(60).optional(),
  descripcion: z.string().trim().min(1).max(250).optional(),
  nombre: z.string().trim().min(1).max(250).optional(),
  unidad_medida: z.string().trim().min(1).max(30).optional(),
  material_antiguo: z.string().trim().max(60).optional().nullable()
});

export const ocItemCreateSchema = z.object({
  producto_id: z.string().uuid('ID de producto inválido.'),
  cantidad_solicitada: z.coerce.number().positive('La cantidad solicitada debe ser mayor a 0.')
});

export const ocCreateSchema = z
  .object({
    numero_oc: z.string().trim().min(1, 'El número de OC es obligatorio.').max(60),
    proveedor_id: z.string().uuid('El proveedor es obligatorio.'),
    fecha_emision: isoDateSchema.optional(),
    fecha_limite_entrega: isoDateSchema,
    observaciones: z.string().trim().max(500).optional().nullable(),
    observacion: z.string().trim().max(500).optional().nullable(),
    items: z.array(ocItemCreateSchema).min(1, 'Debes incluir al menos un producto.')
  })
  .refine(
    (data) => !data.fecha_emision || data.fecha_limite_entrega >= data.fecha_emision,
    { message: 'La fecha límite de entrega no puede ser anterior a la fecha de emisión.' }
  );

export const ocItemUpdateSchema = z.object({
  id: z.string().uuid().optional().nullable(),
  producto_id: z.string().uuid('ID de producto inválido.'),
  cantidad_solicitada: z.coerce.number().positive('La cantidad solicitada debe ser mayor a 0.'),
  cantidad_recibida: z.coerce.number().min(0).optional()
});

export const ocUpdateSchema = z
  .object({
    proveedor_id: z.string().uuid().optional(),
    numero_oc: z.string().trim().min(1).max(60).optional(),
    fecha_emision: isoDateSchema.optional(),
    fecha_limite_entrega: isoDateSchema.optional(),
    observaciones: z.string().trim().max(500).optional().nullable(),
    items: z.array(ocItemUpdateSchema).min(1, 'La OC debe contener al menos un producto.').optional()
  })
  .refine(
    (data) =>
      !data.fecha_emision ||
      !data.fecha_limite_entrega ||
      data.fecha_limite_entrega >= data.fecha_emision,
    { message: 'La fecha límite de entrega no puede ser anterior a la fecha de emisión.' }
  );

export const recepcionItemSchema = z.object({
  item_id: z.string().uuid('ID de ítem inválido.'),
  cantidad_ingresada: z.coerce
    .number()
    .int('La cantidad ingresada debe ser un número entero.')
    .min(0, 'La cantidad ingresada no puede ser negativa.')
});

export const recepcionBodySchema = z.union([
  z.array(recepcionItemSchema).min(1, 'No se recibieron ítems para procesar.'),
  z.object({
    items: z.array(recepcionItemSchema).min(1, 'No se recibieron ítems para procesar.'),
    numero_remito: z.string().trim().max(80).optional().nullable(),
    observaciones: z.string().trim().max(500).optional().nullable()
  })
]);

export const anularOcSchema = z.object({
  motivo: z.string().trim().max(300).optional().nullable()
});

export const disponibilidadDiaSchema = z.object({
  dia_semana: z.coerce.number().int().min(0).max(6),
  nombre_dia: z.string().trim().min(1),
  hora_inicio: z.string().regex(hhmmRegex, 'Hora de inicio inválida.'),
  hora_fin: z.string().regex(hhmmRegex, 'Hora de fin inválida.'),
  cupos_por_hora: z.coerce.number().int().min(1).max(50),
  capacidad_maxima: z.coerce.number().int().min(0).optional().nullable(),
  activo: z.boolean()
});

export const disponibilidadUpdateSchema = z.object({
  configuracion: z.array(disponibilidadDiaSchema).min(1, 'La configuración no puede estar vacía.')
});

export const agendarTurnoSchema = z.object({
  orden_compra_id: z.string().uuid('ID de Orden de Compra inválido.').optional(),
  oc_id: z.string().uuid('ID de Orden de Compra inválido.').optional(),
  token_acceso: z.string().trim().min(8, 'El token de acceso es obligatorio.'),
  fecha_turno: isoDateSchema,
  hora_inicio: z.string().regex(hhmmRegex, 'Horario inválido.').optional(),
  hora_turno: z.string().regex(hhmmRegex, 'Horario inválido.').optional(),
  patente_vehiculo: z.string().trim().min(4, 'La patente del vehículo es obligatoria.').max(20),
  datos_chofer: z.string().trim().max(120).optional().nullable()
}).refine((d) => Boolean(d.orden_compra_id || d.oc_id), {
  message: 'Falta el identificador de la Orden de Compra.'
}).refine((d) => Boolean(d.hora_inicio || d.hora_turno), {
  message: 'Falta el horario del turno.'
});

export const usuarioCreateSchema = z.object({
  email: z.string().trim().email('Correo electrónico inválido.'),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.'),
  nombre: z.string().trim().min(2, 'El nombre es obligatorio.').max(120),
  rol: z.string().trim().min(1, 'El rol es obligatorio.').max(60)
});

export const usuarioUpdateSchema = z.object({
  nombre: z.string().trim().min(2, 'El nombre es obligatorio.').max(120),
  rol: z.string().trim().min(1, 'El rol es obligatorio.').max(60)
});

export const rolCreateSchema = z.object({
  id: z.string().trim().min(2, 'El ID del rol es obligatorio.').max(50),
  nombre: z.string().trim().min(2, 'El nombre del rol es obligatorio.').max(80),
  descripcion: z.string().trim().max(240).optional().nullable(),
  modulos: z.array(z.string().trim().min(1)).optional().default([])
});

export const rolPermisosUpdateSchema = z.object({
  modulos: z.array(z.string().trim().min(1))
});

export const uuidSchema = z.string().uuid('Identificador inválido.');

const horaEnPuntoRegex = /^([01]\d|2[0-3]):00(:00)?$/;

export const EXCEPCION_TIPOS = ['CERRADO', 'HORARIO_ESPECIAL', 'CUPOS_ESPECIALES'];

function validarCoherenciaExcepcion(data, ctx) {
  if (data.tipo === 'CERRADO') {
    if (data.hora_inicio || data.hora_fin || data.cupos_por_hora !== null && data.cupos_por_hora !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Una excepción CERRADO no debe incluir horarios ni cupos.'
      });
    }
    return;
  }

  if (data.tipo === 'HORARIO_ESPECIAL') {
    if (!data.hora_inicio || !data.hora_fin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'En HORARIO_ESPECIAL debés indicar hora_inicio y hora_fin en punto (HH:00).'
      });
      return;
    }
    if (data.hora_inicio.slice(0, 5) >= data.hora_fin.slice(0, 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'La hora de inicio debe ser menor a la hora de fin.'
      });
    }
    return;
  }

  if (data.tipo === 'CUPOS_ESPECIALES') {
    if (data.hora_inicio || data.hora_fin) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'En CUPOS_ESPECIALES no se definen horarios; usá HORARIO_ESPECIAL si querés cambiar la franja.'
      });
    }
    if (data.cupos_por_hora === null || data.cupos_por_hora === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'En CUPOS_ESPECIALES debés indicar cupos_por_hora (entre 1 y 50).'
      });
    }
  }
}

const excepcionBaseFields = {
  tipo: z.enum(EXCEPCION_TIPOS, {
    errorMap: () => ({
      message: 'Tipo de excepción inválido (CERRADO, HORARIO_ESPECIAL o CUPOS_ESPECIALES).'
    })
  }),
  hora_inicio: z
    .string()
    .regex(horaEnPuntoRegex, 'La hora de inicio debe ser una hora en punto (HH:00).')
    .optional()
    .nullable(),
  hora_fin: z
    .string()
    .regex(horaEnPuntoRegex, 'La hora de fin debe ser una hora en punto (HH:00).')
    .optional()
    .nullable(),
  cupos_por_hora: z.coerce
    .number()
    .int('Los cupos por hora deben ser un número entero.')
    .min(1, 'El mínimo es 1 cupo por hora.')
    .max(50, 'El máximo es 50 cupos por hora.')
    .optional()
    .nullable(),
  motivo: z.string().trim().max(200, 'El motivo no puede superar los 200 caracteres.').optional().nullable()
};

export const excepcionCreateSchema = z
  .object({
    fecha: isoDateSchema.optional(),
    fecha_desde: isoDateSchema.optional(),
    fecha_hasta: isoDateSchema.optional(),
    sobrescribir: z.boolean().optional().default(false),
    ...excepcionBaseFields
  })
  .superRefine((data, ctx) => {
    const tieneUnica = Boolean(data.fecha);
    const tieneRango = Boolean(data.fecha_desde || data.fecha_hasta);

    if (!tieneUnica && !tieneRango) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Debés indicar fecha o un rango fecha_desde / fecha_hasta.'
      });
    } else if (tieneRango) {
      if (!data.fecha_desde || !data.fecha_hasta) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'Para cargar por rango debés indicar tanto fecha_desde como fecha_hasta.'
        });
      } else if (data.fecha_desde > data.fecha_hasta) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'fecha_desde no puede ser posterior a fecha_hasta.'
        });
      }
    }

    validarCoherenciaExcepcion(data, ctx);
  });

export const excepcionUpdateSchema = z
  .object({
    fecha: isoDateSchema,
    ...excepcionBaseFields
  })
  .superRefine((data, ctx) => {
    validarCoherenciaExcepcion(data, ctx);
  });
