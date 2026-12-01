import {
  TIPOS_EQUIPO,
  CAPACIDADES_NOMINALES,
  MOTORES_FABRICANTE,
  TIPOS_MASTIL,
  TIPOS_PROPULSION,
  ESTADOS_EQUIPO,
  ESTADOS_REQUIEREN_MOTIVO,
} from '../../constants/equipos.js';

/**
 * Valida los campos técnicos de un equipo.
 * Devuelve un arreglo con los mensajes de error (vacío si todo es válido).
 *
 * Se comparte entre el alta/edición manual y la importación masiva para
 * garantizar exactamente las mismas reglas de negocio.
 */
export function validarCamposEquipo(body = {}, { motorActual } = {}) {
  const {
    motor,
    tipo_equipo,
    capacidad_nominal,
    tipo_mastil,
    altura_maxima,
    tipo_propulsion,
    estado,
    motivo_estado,
  } = body;

  const errores = [];

  const tiposValidos = TIPOS_EQUIPO.map(t => t.valor);
  if (tipo_equipo && !tiposValidos.includes(tipo_equipo)) {
    errores.push('Tipo de equipo no válido');
  }

  if (capacidad_nominal) {
    const validCaps = CAPACIDADES_NOMINALES.map(c => c.valor);
    if (!validCaps.includes(capacidad_nominal)) {
      errores.push('Capacidad nominal no válida. Valores aceptados: 1.5 a 7.0 Ton o ELEVADOR ELÉCTRICO');
    }
  }

  const mastilesValidos = TIPOS_MASTIL.map(m => m.valor);
  if (tipo_mastil && !mastilesValidos.includes(tipo_mastil)) {
    errores.push('Tipo de mástil no válido');
  }

  if (altura_maxima) {
    const alt = parseFloat(altura_maxima);
    if (alt < 1.0 || alt > 10.0 || isNaN(alt)) {
      errores.push('La altura máxima debe estar entre 1.0 y 10.0 metros');
    }
  }

  const propulsionValida = TIPOS_PROPULSION.map(p => p.valor);
  if (tipo_propulsion && !propulsionValida.includes(tipo_propulsion)) {
    errores.push('Tipo de propulsión no válido');
  }

  if (motor !== undefined || motorActual === undefined) {
    // En creación es obligatorio; en actualización solo se omite si la clave no viene en el body.
    const motorNormalizado = typeof motor === 'string' ? motor.trim() : '';
    if (!motorNormalizado) {
      errores.push('El fabricante del motor es obligatorio');
    } else if (!MOTORES_FABRICANTE.includes(motor) && motor !== motorActual) {
      // Se acepta el valor legado ya guardado para no romper equipos existentes (Hyster, etc.).
      errores.push(`Fabricante de motor no válido. Valores permitidos: ${MOTORES_FABRICANTE.join(', ')}`);
    }
  }

  const estadosValidos = ESTADOS_EQUIPO.map(e => e.valor);
  if (estado) {
    if (!estadosValidos.includes(estado)) {
      errores.push('Estado de equipo no válido');
    } else if (ESTADOS_REQUIEREN_MOTIVO.includes(estado) && (!motivo_estado || !motivo_estado.trim())) {
      errores.push(`El motivo es obligatorio para el estado ${estado}`);
    }
  }

  return errores;
}
