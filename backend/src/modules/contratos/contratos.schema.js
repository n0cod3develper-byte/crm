import { z } from 'zod';
import { AppError } from '../../utils/errors.js';
import {
  ESTADOS_CALCULADOS,
  DIAS_ALERTA_PERMITIDOS,
  TIPOS_RESPONSABLE,
} from './contratos.constants.js';

const fecha = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe tener formato YYYY-MM-DD')
  .refine((valor) => {
    const fechaObj = new Date(`${valor}T00:00:00Z`);
    return !Number.isNaN(fechaObj.getTime()) && fechaObj.toISOString().slice(0, 10) === valor;
  }, 'La fecha no es válida');

const fechaOpcional = z.preprocess(
  (valor) => (valor === '' || valor === undefined ? null : valor),
  fecha.nullable()
);

const textoOpcional = (max) =>
  z.preprocess(
    (valor) => (valor === '' || valor === undefined ? null : valor),
    z.string().trim().max(max).nullable()
  );

const criterioAjuste = z.preprocess(
  (valor) => (valor === '' || valor === undefined ? null : valor),
  z.enum(['PORCENTAJE', 'IPC', 'FIJO', 'OTRO']).nullable()
);

const valorCriterio = z.preprocess(
  (valor) => (valor === '' || valor === undefined || valor === null ? null : valor),
  z.coerce.number().finite().min(0).max(9999999999999.99).nullable()
);

const urlOpcional = z.preprocess(
  (valor) => (valor === '' || valor === undefined ? null : valor),
  z
    .string()
    .trim()
    .max(1000)
    .refine((valor) => /^https?:\/\//i.test(valor), 'La URL debe iniciar con http:// o https://')
    .nullable()
);

export const responsableSchema = z.object({
  usuario_id: z.string().uuid(),
  tipo: z.enum(TIPOS_RESPONSABLE).default('PRINCIPAL'),
});

/**
 * Coherencia temporal del contrato: el fin no puede ir antes del inicio y el
 * próximo ajuste debe caer dentro de la vigencia (si el contrato tiene fin).
 * Se aplica al crear, al importar y al editar.
 */
function validarCoherenciaFechas(datos, ctx) {
  if (datos.fecha_inicio && datos.fecha_fin && datos.fecha_fin < datos.fecha_inicio) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fecha_fin'],
      message: 'La fecha de fin no puede ser anterior a la fecha de inicio',
    });
  }
  if (
    datos.fecha_fin &&
    datos.fecha_proximo_ajuste &&
    datos.fecha_proximo_ajuste > datos.fecha_fin
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['fecha_proximo_ajuste'],
      message:
        'La fecha del próximo ajuste no puede ser posterior a la fecha de fin del contrato',
    });
  }
}

const contratoBase = z.object({
  empresa_id: z.string().uuid(),
  codigo: z
    .string()
    .trim()
    .min(1, 'El código es obligatorio')
    .max(50)
    .regex(/^[A-Za-z0-9._-]+$/, 'El código solo permite letras, números, punto, guion y guion bajo')
    .transform((valor) => valor.toUpperCase()),
  objeto: textoOpcional(2000),
  fecha_inicio: fecha,
  fecha_fin: fechaOpcional,
  periodicidad_ajuste_meses: z.coerce.number().int().min(1).max(60),
  fecha_proximo_ajuste: fechaOpcional,
  tarifa_vigente: z.coerce.number().finite().min(0).max(9999999999999.99),
  moneda: z
    .string()
    .trim()
    .length(3)
    .transform((valor) => valor.toUpperCase())
    .default('COP'),
  unidad_tarifa: textoOpcional(50),
  criterio_ajuste: criterioAjuste.optional(),
  valor_criterio: valorCriterio.optional(),
  documento_url: urlOpcional,
  observaciones: textoOpcional(2000),
  responsables: z.array(responsableSchema).min(1).max(20),
});

export const crearContratoSchema = contratoBase.superRefine(validarCoherenciaFechas);

export const actualizarContratoSchema = contratoBase
  .partial()
  .superRefine(validarCoherenciaFechas);

export const aplicarAjusteSchema = z.object({
  fecha_efectiva: fecha,
  tarifa_nueva: z.coerce.number().finite().min(0).max(9999999999999.99),
  porcentaje: z.coerce.number().finite().min(-1000).max(1000).nullable().optional(),
  nota: textoOpcional(2000),
  fecha_proximo_ajuste_actual: fecha,
});

export const anularContratoSchema = z.object({
  motivo: z.string().trim().min(10, 'El motivo debe tener al menos 10 caracteres').max(500),
});

export const listarContratosSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  search: z.string().trim().max(200).optional(),
  estado: z.enum(ESTADOS_CALCULADOS).optional(),
  empresa_id: z.string().uuid().optional(),
  desde: fecha.optional(),
  hasta: fecha.optional(),
});

export const configuracionSchema = z.object({
  dias_alertas: z
    .array(z.coerce.number().int().refine((n) => DIAS_ALERTA_PERMITIDOS.includes(n), 'Día no permitido'))
    .min(1)
    .max(DIAS_ALERTA_PERMITIDOS.length)
    .optional(),
  dias_escalamiento: z
    .array(z.coerce.number().int().refine((n) => DIAS_ALERTA_PERMITIDOS.includes(n), 'Día no permitido'))
    .max(DIAS_ALERTA_PERMITIDOS.length)
    .optional(),
  roles_destinatarios: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  roles_escalamiento: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
  recordatorio_minutos: z.coerce.number().int().min(0).max(10080).optional(),
  evento_dia_ajuste: z.boolean().optional(),
});

export function validar(schema, datos) {
  const resultado = schema.safeParse(datos);
  if (!resultado.success) {
    const detalles = resultado.error.flatten();
    const primerMensaje =
      Object.values(detalles.fieldErrors).flat().find(Boolean) ||
      detalles.formErrors[0] ||
      'Datos inválidos';
    throw new AppError(primerMensaje, 422, detalles);
  }
  return resultado.data;
}
