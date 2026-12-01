import ExcelJS from 'exceljs';
import { query, withTransaction } from '../../config/database.js';
import { detectarTipoReal } from '../../services/fileTypeService.js';
import { BadRequestError } from '../../utils/errors.js';
import {
  TIPOS_EQUIPO,
  CAPACIDADES_CARGA,
  TIPOS_COMBUSTIBLE,
  CAPACIDADES_NOMINALES,
  MOTORES_FABRICANTE,
  TIPOS_MASTIL,
  TIPOS_PROPULSION,
  ESTADOS_EQUIPO,
} from '../../constants/equipos.js';
import { validarCamposEquipo } from './equipos.validation.js';
import { resolveCentroCosto, insertEquipo } from './equipos.repository.js';

const MAX_FILAS = 500;

// ─── Definición de columnas de la plantilla ────────────────────────────────
const COLUMNAS = [
  { key: 'nit_empresa',          header: 'NIT Empresa *',                    width: 18, requerida: true,  listas: null },
  { key: 'serial',               header: 'Serial *',                         width: 20, requerida: true,  listas: null },
  { key: 'marca',                header: 'Marca *',                          width: 16, requerida: true,  listas: null },
  { key: 'modelo',               header: 'Modelo *',                         width: 16, requerida: true,  listas: null },
  { key: 'motor',                header: 'Fabricante Motor *',               width: 20, requerida: true,  listas: 'motor' },
  { key: 'centro_costo_nombre',  header: 'Centro de Costos *',               width: 24, requerida: true,  listas: null },
  { key: 'tipo_equipo',          header: 'Tipo de Equipo',                   width: 18, requerida: false, listas: 'tipo_equipo' },
  { key: 'capacidad_carga',      header: 'Capacidad de Carga (Ton)',         width: 22, requerida: false, listas: 'capacidad_carga' },
  { key: 'combustible',          header: 'Combustible',                      width: 16, requerida: false, listas: 'combustible' },
  { key: 'tipo_propulsion',      header: 'Tipo de Propulsión',               width: 24, requerida: false, listas: 'tipo_propulsion' },
  { key: 'capacidad_nominal',    header: 'Capacidad Nominal (Ton)',          width: 22, requerida: false, listas: 'capacidad_nominal' },
  { key: 'tipo_mastil',          header: 'Tipo de Mástil',                   width: 18, requerida: false, listas: 'tipo_mastil' },
  { key: 'altura_maxima',        header: 'Altura Máxima (m)',                width: 18, requerida: false, listas: 'altura_maxima' },
  { key: 'serie',                header: 'Serie',                            width: 16, requerida: false, listas: null },
  { key: 'color',                header: 'Color',                            width: 14, requerida: false, listas: null },
  { key: 'horometro_actual',     header: 'Horómetro (h)',                    width: 16, requerida: false, listas: null },
  { key: 'odometro',             header: 'Odómetro (km)',                    width: 16, requerida: false, listas: null },
  { key: 'ubicacion_fisica',     header: 'Ubicación Física',                 width: 26, requerida: false, listas: null },
  { key: 'ciudad_ubicacion',     header: 'Ciudad',                           width: 18, requerida: false, listas: null },
  { key: 'estado',               header: 'Estado',                           width: 20, requerida: false, listas: 'estado' },
  { key: 'motivo_estado',        header: 'Motivo del Estado',                width: 30, requerida: false, listas: null },
  { key: 'soat_vigente',         header: 'SOAT Vigente (SI/NO)',             width: 20, requerida: false, listas: 'soat_vigente' },
  { key: 'soat_vencimiento',     header: 'SOAT Vencimiento (AAAA-MM-DD)',    width: 28, requerida: false, listas: null },
  { key: 'bonificacion_hora',    header: 'Bonificación por Hora',            width: 22, requerida: false, listas: null },
];

const LISTAS = {
  tipo_equipo:      TIPOS_EQUIPO.map(t => t.valor),
  capacidad_carga:  CAPACIDADES_CARGA.map(c => c.valor),
  combustible:      TIPOS_COMBUSTIBLE.map(c => c.valor),
  tipo_propulsion:  TIPOS_PROPULSION.map(p => p.valor),
  capacidad_nominal: CAPACIDADES_NOMINALES.map(c => c.valor),
  tipo_mastil:      TIPOS_MASTIL.map(m => m.valor),
  altura_maxima:    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  motor:            MOTORES_FABRICANTE,
  estado:           ESTADOS_EQUIPO.map(e => e.valor),
  soat_vigente:     ['SI', 'NO'],
};

const LISTAS_TITULOS = {
  tipo_equipo: 'Tipo de Equipo',
  capacidad_carga: 'Capacidad de Carga (Ton)',
  combustible: 'Combustible',
  tipo_propulsion: 'Tipo de Propulsión',
  capacidad_nominal: 'Capacidad Nominal (Ton)',
  tipo_mastil: 'Tipo de Mástil',
  altura_maxima: 'Altura Máxima (m)',
  motor: 'Fabricante Motor',
  estado: 'Estado',
  soat_vigente: 'SOAT Vigente',
};

const LARGOS_MAXIMOS = {
  marca: 100,
  modelo: 100,
  serial: 100,
  serie: 100,
  color: 50,
  ubicacion_fisica: 255,
  ciudad_ubicacion: 100,
  centro_costo_nombre: 255,
};

// ─── Utilidades ────────────────────────────────────────────────────────────
function sinAcentos(valor) {
  return String(valor ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizarEncabezado(valor) {
  return sinAcentos(valor)
    .toLowerCase()
    .replace(/\*/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function normalizarTexto(valor) {
  if (valor === null || valor === undefined) return null;
  let texto = String(valor).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (!texto) return null;
  // Neutraliza fórmulas al escribir texto (Excel/CSV): =, +, @ y tabuladores.
  if (/^[=+@\t\r]/.test(texto)) {
    texto = `'${texto}`;
  }
  return texto;
}

function normalizarEnum(valor) {
  const texto = sinAcentos(valor).trim().toUpperCase().replace(/\s+/g, '_');
  return texto || null;
}

function normalizarDeLista(valor, opciones) {
  const texto = normalizarTexto(valor);
  if (texto === null) return null;
  const buscado = normalizarEnum(texto);
  const encontrado = opciones.find(op => normalizarEnum(op) === buscado);
  return encontrado ?? null;
}

function aNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : NaN;
  const texto = String(valor).trim().replace(',', '.');
  if (!texto) return null;
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : NaN;
}

function aFechaISO(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (valor instanceof Date && !isNaN(valor.getTime())) {
    return valor.toISOString().split('T')[0];
  }
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    // Fecha serial de Excel (base 1899-12-30)
    const ms = Date.UTC(1899, 11, 30) + valor * 86400000;
    const fecha = new Date(ms);
    return isNaN(fecha.getTime()) ? 'INVALIDA' : fecha.toISOString().split('T')[0];
  }
  const texto = String(valor).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(texto)) return 'INVALIDA';
  const fecha = new Date(`${texto}T00:00:00Z`);
  return isNaN(fecha.getTime()) ? 'INVALIDA' : texto;
}

function aBooleano(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'boolean') return valor;
  const texto = sinAcentos(valor).trim().toUpperCase();
  if (['SI', 'SÍ', 'TRUE', 'VERDADERO', '1', 'X'].includes(texto)) return true;
  if (['NO', 'FALSE', 'FALSO', '0'].includes(texto)) return false;
  return 'INVALIDO';
}

function valorCelda(celda) {
  const valor = celda?.value;
  if (valor === null || valor === undefined) return null;
  if (valor instanceof Date) return valor;
  if (typeof valor === 'object') {
    if (Array.isArray(valor.richText)) return valor.richText.map(r => r.text).join('');
    if (valor.text !== undefined) return valor.text;
    if (valor.result !== undefined) return valor.result;
    if (valor.hyperlink !== undefined) return valor.text ?? valor.hyperlink;
  }
  return valor;
}

function derivarCombustible(tipoPropulsion) {
  switch (tipoPropulsion) {
    case 'GLP': return 'GLP';
    case 'GASOLINA': return 'Gasolina';
    case 'ELECTRICO_BATERIA_PLOMO': return 'Eléctrico';
    case 'ELECTRICO_BATERIA_LITIO': return 'Híbrido';
    default: return 'GLP';
  }
}

async function validarFormatoExcel(buffer) {
  if (!buffer || buffer.length === 0) {
    throw new BadRequestError('Debe enviar un archivo Excel (.xlsx)');
  }
  const tipo = await detectarTipoReal(buffer);
  if (!tipo?.valido || tipo.ext !== 'xlsx') {
    throw new BadRequestError('El archivo debe ser un Excel .xlsx válido');
  }
}

// ─── Lectura del archivo ───────────────────────────────────────────────────
async function leerFilas(buffer) {
  await validarFormatoExcel(buffer);

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    throw new BadRequestError('No se pudo leer el archivo Excel. Verifique que no esté dañado');
  }

  const sheet = workbook.getWorksheet('Equipos') || workbook.worksheets[0];
  if (!sheet) {
    throw new BadRequestError('El archivo Excel no contiene hojas de trabajo');
  }

  const encabezados = new Map();
  sheet.getRow(1).eachCell((cell, colNumber) => {
    const normalizado = normalizarEncabezado(valorCelda(cell));
    if (normalizado) encabezados.set(normalizado, colNumber);
  });

  const columnaPorKey = {};
  for (const col of COLUMNAS) {
    const colNumber = encabezados.get(normalizarEncabezado(col.header))
      ?? encabezados.get(normalizarEncabezado(col.key));
    if (colNumber) columnaPorKey[col.key] = colNumber;
  }

  const faltantes = COLUMNAS
    .filter(c => c.requerida && !columnaPorKey[c.key])
    .map(c => c.header.replace(' *', ''));

  if (faltantes.length > 0) {
    throw new BadRequestError(`El archivo no tiene el formato de la plantilla. Faltan columnas: ${faltantes.join(', ')}`);
  }

  const filas = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;

    const fila = {};
    for (const col of COLUMNAS) {
      const colNumber = columnaPorKey[col.key];
      fila[col.key] = colNumber ? valorCelda(row.getCell(colNumber)) : null;
    }

    const tieneDatos = Object.values(fila).some(v => v !== null && v !== undefined && String(v).trim() !== '');
    if (!tieneDatos) return;

    fila._fila = rowNumber;
    filas.push(fila);
  });

  if (filas.length === 0) {
    throw new BadRequestError('El archivo no contiene filas de datos');
  }
  if (filas.length > MAX_FILAS) {
    throw new BadRequestError(`El archivo excede el límite de ${MAX_FILAS} filas (tiene ${filas.length})`);
  }

  return filas;
}

// ─── Validación de filas ───────────────────────────────────────────────────
function normalizarNit(valor) {
  return String(valor ?? '').replace(/[^0-9]/g, '');
}

async function validarFilas(filas) {
  const nits = [...new Set(filas.map(f => normalizarNit(f.nit_empresa)).filter(Boolean))];
  const empresasPorNit = new Map();

  if (nits.length > 0) {
    const res = await query(
      `SELECT id, name, nit FROM companies
       WHERE regexp_replace(COALESCE(nit, ''), '[^0-9]', '', 'g') = ANY($1::text[])`,
      [nits]
    );
    for (const empresa of res.rows) {
      const key = normalizarNit(empresa.nit);
      if (key && !empresasPorNit.has(key)) empresasPorNit.set(key, empresa);
    }
  }

  const seriales = [...new Set(filas.map(f => normalizarTexto(f.serial)).filter(Boolean))];
  const serialesExistentes = new Set();
  if (seriales.length > 0) {
    const res = await query('SELECT serial FROM equipos WHERE serial = ANY($1::text[])', [seriales]);
    for (const row of res.rows) {
      serialesExistentes.add(String(row.serial).toLowerCase());
    }
  }

  const conteoSeriales = new Map();
  for (const fila of filas) {
    const serial = normalizarTexto(fila.serial);
    if (serial) {
      const key = serial.toLowerCase();
      conteoSeriales.set(key, (conteoSeriales.get(key) || 0) + 1);
    }
  }

  const errores = [];
  const filasValidas = [];

  for (const fila of filas) {
    const errs = [];
    const datos = {};

    // NIT / empresa
    const nitTexto = normalizarTexto(fila.nit_empresa);
    const nit = normalizarNit(fila.nit_empresa);
    if (!nitTexto) {
      errs.push('El NIT de la empresa es obligatorio');
    } else {
      const empresa = empresasPorNit.get(nit);
      if (!empresa) {
        errs.push(`No existe una empresa con el NIT ${nitTexto}`);
      } else {
        datos.empresa_id = empresa.id;
        datos.empresa_nombre = empresa.name;
      }
    }
    datos.nit_empresa = nitTexto;

    // Campos de texto obligatorios
    const serial = normalizarTexto(fila.serial);
    if (!serial) errs.push('El serial es obligatorio');
    datos.serial = serial;

    const marca = normalizarTexto(fila.marca);
    if (!marca) errs.push('La marca es obligatoria');
    datos.marca = marca;

    const modelo = normalizarTexto(fila.modelo);
    if (!modelo) errs.push('El modelo es obligatorio');
    datos.modelo = modelo;

    const centro = normalizarTexto(fila.centro_costo_nombre);
    if (!centro) errs.push('El centro de costos es obligatorio');
    datos.centro_costo_nombre = centro;

    // Validaciones de longitud
    for (const [campo, maximo] of Object.entries(LARGOS_MAXIMOS)) {
      const valor = campo === 'centro_costo_nombre' ? centro : datos[campo];
      if (valor && valor.length > maximo) {
        errs.push(`El campo ${campo.replace(/_/g, ' ')} excede ${maximo} caracteres`);
      }
    }

    // Serial duplicado en archivo o ya existente
    if (serial) {
      if ((conteoSeriales.get(serial.toLowerCase()) || 0) > 1) {
        errs.push(`El serial ${serial} está repetido en el archivo`);
      }
      if (serialesExistentes.has(serial.toLowerCase())) {
        errs.push(`El serial ${serial} ya está registrado`);
      }
    }

    // Motor
    const motor = normalizarDeLista(fila.motor, MOTORES_FABRICANTE);
    if (!normalizarTexto(fila.motor)) {
      errs.push('El fabricante del motor es obligatorio');
    } else if (!motor) {
      errs.push(`Fabricante de motor no válido. Valores permitidos: ${MOTORES_FABRICANTE.join(', ')}`);
    }
    datos.motor = motor ?? normalizarEnum(fila.motor);

    // Tipo de equipo (default igual que el formulario manual)
    const tipoEquipoTexto = normalizarTexto(fila.tipo_equipo);
    const tipoEquipo = tipoEquipoTexto ? normalizarDeLista(tipoEquipoTexto, TIPOS_EQUIPO.map(t => t.valor)) : 'MONTACARGAS';
    if (tipoEquipoTexto && !tipoEquipo) {
      errs.push('Tipo de equipo no válido');
    }
    datos.tipo_equipo = tipoEquipo ?? normalizarEnum(tipoEquipoTexto);

    // Capacidad de carga (default 2.5 igual que el formulario manual)
    const capTexto = normalizarTexto(fila.capacidad_carga);
    let capacidadCarga = 2.5;
    if (capTexto !== null) {
      const numero = aNumero(capTexto);
      if (Number.isNaN(numero) || !CAPACIDADES_CARGA.some(c => Math.abs(c.valor - numero) < 0.0001)) {
        errs.push('Capacidad de carga no válida. Valores aceptados: 1.0 a 7.0 Ton en pasos de 0.5');
        capacidadCarga = null;
      } else {
        capacidadCarga = numero;
      }
    }
    datos.capacidad_carga = capacidadCarga;

    // Propulsión (opcional)
    const propulsionTexto = normalizarTexto(fila.tipo_propulsion);
    const propulsion = propulsionTexto ? normalizarDeLista(propulsionTexto, TIPOS_PROPULSION.map(p => p.valor)) : null;
    if (propulsionTexto && !propulsion) {
      errs.push('Tipo de propulsión no válido');
    }
    datos.tipo_propulsion = propulsion ?? normalizarEnum(propulsionTexto);

    // Combustible (opcional, se deriva de la propulsión como en el formulario)
    const combustibleTexto = normalizarTexto(fila.combustible);
    let combustible;
    if (combustibleTexto !== null) {
      combustible = normalizarDeLista(combustibleTexto, TIPOS_COMBUSTIBLE.map(c => c.valor));
      if (!combustible) errs.push('Combustible no válido');
    } else {
      combustible = derivarCombustible(datos.tipo_propulsion);
    }
    datos.combustible = combustible;

    // Capacidad nominal (opcional)
    const capNominalTexto = normalizarTexto(fila.capacidad_nominal);
    let capacidadNominal = null;
    if (capNominalTexto !== null) {
      const numero = aNumero(capNominalTexto);
      if (!Number.isNaN(numero)) {
        const canonica = CAPACIDADES_NOMINALES.find(c => /^\d/.test(c.valor) && Math.abs(Number(c.valor) - numero) < 0.0001);
        capacidadNominal = canonica ? canonica.valor : null;
      } else {
        capacidadNominal = normalizarDeLista(capNominalTexto, CAPACIDADES_NOMINALES.map(c => c.valor));
      }
      if (!capacidadNominal) {
        errs.push('Capacidad nominal no válida. Valores aceptados: 1.5 a 7.0 Ton o ELEVADOR ELÉCTRICO');
      }
    }
    datos.capacidad_nominal = capacidadNominal;

    // Mástil / altura (opcional)
    const mastilTexto = normalizarTexto(fila.tipo_mastil);
    const mastil = mastilTexto ? normalizarDeLista(mastilTexto, TIPOS_MASTIL.map(m => m.valor)) : null;
    if (mastilTexto && !mastil) errs.push('Tipo de mástil no válido');
    datos.tipo_mastil = mastil;

    const alturaTexto = normalizarTexto(fila.altura_maxima);
    let altura = null;
    if (alturaTexto !== null) {
      altura = aNumero(alturaTexto);
      if (Number.isNaN(altura) || altura < 1 || altura > 10) {
        errs.push('La altura máxima debe estar entre 1.0 y 10.0 metros');
        altura = null;
      }
    }
    datos.altura_maxima = altura;

    // Estado (default OPERATIVO)
    const estadoTexto = normalizarTexto(fila.estado);
    const estado = estadoTexto ? normalizarDeLista(estadoTexto, ESTADOS_EQUIPO.map(e => e.valor)) : 'OPERATIVO';
    if (estadoTexto && !estado) errs.push('Estado de equipo no válido');
    datos.estado = estado ?? normalizarEnum(estadoTexto);
    datos.motivo_estado = normalizarTexto(fila.motivo_estado);

    // Campos opcionales de texto
    datos.serie = normalizarTexto(fila.serie);
    datos.color = normalizarTexto(fila.color);
    datos.ubicacion_fisica = normalizarTexto(fila.ubicacion_fisica);
    datos.ciudad_ubicacion = normalizarTexto(fila.ciudad_ubicacion);

    // Horómetro / odómetro / bonificación
    for (const [campo, etiqueta] of [
      ['horometro_actual', 'horómetro'],
      ['odometro', 'odómetro'],
      ['bonificacion_hora', 'bonificación por hora'],
    ]) {
      const texto = normalizarTexto(fila[campo]);
      let numero = 0;
      if (texto !== null) {
        numero = aNumero(texto);
        if (Number.isNaN(numero) || numero < 0) {
          errs.push(`El ${etiqueta} debe ser un número mayor o igual a 0`);
          numero = 0;
        }
      }
      datos[campo] = numero;
    }

    // SOAT
    const soatTexto = normalizarTexto(fila.soat_vigente);
    let soatVigente = false;
    if (soatTexto !== null) {
      const parsed = aBooleano(soatTexto);
      if (parsed === 'INVALIDO') errs.push('SOAT vigente debe ser SI o NO');
      else soatVigente = parsed;
    }

    const soatVencimiento = aFechaISO(fila.soat_vencimiento);
    if (soatVencimiento === 'INVALIDA') {
      errs.push('La fecha de vencimiento del SOAT debe tener el formato AAAA-MM-DD');
    }
    if (soatVencimiento && soatVencimiento !== 'INVALIDA' && soatTexto === null) {
      soatVigente = true;
    }
    datos.soat_vigente = soatVigente;
    datos.soat_vencimiento = soatVencimiento === 'INVALIDA' ? null : soatVencimiento;

    // Reglas compartidas con el alta manual (tipo, capacidad nominal, mástil, altura, propulsión, motor, estado)
    const erroresCompartidos = validarCamposEquipo({
      motor: datos.motor,
      tipo_equipo: datos.tipo_equipo,
      capacidad_nominal: datos.capacidad_nominal,
      tipo_mastil: datos.tipo_mastil,
      altura_maxima: datos.altura_maxima,
      tipo_propulsion: datos.tipo_propulsion,
      estado: datos.estado,
      motivo_estado: datos.motivo_estado,
    });
    for (const error of erroresCompartidos) {
      if (!errs.includes(error)) errs.push(error);
    }

    if (errs.length > 0) {
      errores.push({ fila: fila._fila, serial, errores: errs });
    } else {
      filasValidas.push(datos);
    }
  }

  return {
    total: filas.length,
    validas: filasValidas.length,
    con_errores: errores.length,
    errores,
    filasValidas,
  };
}

// ─── Generación de plantilla ───────────────────────────────────────────────
async function generarPlantilla() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'CRM CARGAR';
  workbook.created = new Date();

  // Hoja de datos
  const sheet = workbook.addWorksheet('Equipos', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.columns = COLUMNAS.map(c => ({ header: c.header, key: c.key, width: c.width }));
  sheet.autoFilter = { from: 'A1', to: `${sheet.getColumn(COLUMNAS.length).letter}1` };

  const headerRow = sheet.getRow(1);
  headerRow.height = 30;
  headerRow.eachCell(cell => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  // Hoja de listas + validaciones de datos
  const listSheet = workbook.addWorksheet('Listas');
  const formulasListas = {};
  Object.entries(LISTAS).forEach(([key, valores], index) => {
    const col = index + 1;
    const headerCell = listSheet.getCell(1, col);
    headerCell.value = LISTAS_TITULOS[key];
    headerCell.font = { bold: true };
    valores.forEach((valor, i) => {
      listSheet.getCell(i + 2, col).value = valor;
    });
    const letter = listSheet.getColumn(col).letter;
    formulasListas[key] = `'Listas'!$${letter}$2:$${letter}$${valores.length + 1}`;
  });
  listSheet.columns.forEach(col => { col.width = 28; });
  listSheet.getRow(1).eachCell(cell => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  });

  COLUMNAS.forEach((col, index) => {
    if (!col.listas) return;
    const colLetter = sheet.getColumn(index + 1).letter;
    for (let fila = 2; fila <= MAX_FILAS + 1; fila += 1) {
      sheet.getCell(`${colLetter}${fila}`).dataValidation = {
        type: 'list',
        allowBlank: !col.requerida,
        formulae: [formulasListas[col.listas]],
        showErrorMessage: true,
        errorTitle: 'Valor no válido',
        error: 'Seleccione un valor de la lista desplegable.',
      };
    }
  });

  // Hoja de instrucciones
  const instructions = workbook.addWorksheet('Instrucciones');
  instructions.columns = [{ width: 110 }];
  const lineas = [
    ['PLANTILLA DE IMPORTACIÓN MASIVA DE EQUIPOS'],
    [''],
    ['1. Diligencie únicamente la hoja "Equipos". No cambie los nombres de las columnas.'],
    [`2. Columnas obligatorias (marcadas con *): NIT Empresa, Serial, Marca, Modelo, Fabricante Motor y Centro de Costos.`],
    ['3. El NIT identifica al cliente. La empresa debe existir previamente en el CRM.'],
    ['4. El Serial es el identificador único del equipo: no puede repetirse en el archivo ni existir ya en el sistema.'],
    ['5. Las columnas con lista desplegable solo aceptan los valores mostrados en la hoja "Listas".'],
    ['6. Valores por defecto si se dejan vacíos: Tipo de Equipo = MONTACARGAS, Capacidad de Carga = 2.5 Ton,'],
    ['   Combustible = GLP (o el equivalente a la propulsión indicada), Estado = OPERATIVO.'],
    ['7. El Centro de Costos se crea automáticamente si no existe para la empresa indicada.'],
    ['8. La fecha de SOAT debe escribirse como AAAA-MM-DD. El campo SOAT Vigente acepta SI o NO.'],
    [`9. Límites: máximo ${MAX_FILAS} filas por archivo y 5 MB de tamaño.`],
    ['10. Flujo recomendado: descargar plantilla → diligenciar → "Validar" en el CRM → corregir errores → "Confirmar importación".'],
    ['11. La importación es atómica: si una fila tiene errores, no se crea ningún equipo.'],
    [''],
    ['IMPORTANTE: no se actualizan equipos existentes. Un serial ya registrado se reporta como error.'],
  ];
  lineas.forEach(([texto], i) => {
    const cell = instructions.getCell(i + 1, 1);
    cell.value = texto;
    cell.alignment = { wrapText: true, vertical: 'top' };
    if (i === 0) cell.font = { bold: true, size: 14 };
  });

  // Hoja de ejemplos
  const examples = workbook.addWorksheet('Ejemplos');
  examples.columns = COLUMNAS.map(c => ({ header: c.header, key: c.key, width: Math.max(c.width, 16) }));
  examples.getRow(1).font = { bold: true };
  examples.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
  examples.addRow({
    nit_empresa: '890.919.352',
    serial: 'EJEMPLO-001',
    marca: 'TOYOTA',
    modelo: '8FGU25',
    motor: 'TOYOTA',
    centro_costo_nombre: 'BODEGA PRINCIPAL',
    tipo_equipo: 'MONTACARGAS',
    capacidad_carga: 2.5,
    combustible: 'GLP',
    tipo_propulsion: 'GLP',
    capacidad_nominal: '2.5',
    tipo_mastil: 'DUPLEX',
    altura_maxima: 3,
    serie: 'SER-001',
    color: 'AMARILLO',
    horometro_actual: 1200,
    odometro: 0,
    ubicacion_fisica: 'Pasillo 1',
    ciudad_ubicacion: 'Bogotá',
    estado: 'OPERATIVO',
    motivo_estado: '',
    soat_vigente: 'SI',
    soat_vencimiento: '2027-01-31',
    bonificacion_hora: 0,
  });
  examples.addRow({
    nit_empresa: '890.919.352',
    serial: 'EJEMPLO-002',
    marca: 'HYSTER',
    modelo: 'H50FT',
    motor: 'NISSAN',
    centro_costo_nombre: 'PLANTA',
    tipo_equipo: 'MONTACARGAS',
    capacidad_carga: 2.5,
    combustible: 'Gasolina',
    tipo_propulsion: 'GASOLINA',
    capacidad_nominal: '2.5',
    tipo_mastil: 'TRIPLEX',
    altura_maxima: 4,
    serie: '',
    color: 'ROJO',
    horometro_actual: 800,
    odometro: 0,
    ubicacion_fisica: '',
    ciudad_ubicacion: 'Medellín',
    estado: 'OPERATIVO',
    motivo_estado: '',
    soat_vigente: 'NO',
    soat_vencimiento: '',
    bonificacion_hora: 0,
  });

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

// ─── API del servicio ──────────────────────────────────────────────────────
export const equiposImportService = {
  generarPlantilla,

  async validarArchivo(buffer) {
    const filas = await leerFilas(buffer);
    const resultado = await validarFilas(filas);
    return {
      total: resultado.total,
      validas: resultado.validas,
      con_errores: resultado.con_errores,
      errores: resultado.errores,
    };
  },

  async confirmarArchivo(buffer, { userId, userName, ipAddress, userAgent } = {}) {
    const filas = await leerFilas(buffer);
    const resultado = await validarFilas(filas);

    if (resultado.errores.length > 0) {
      const error = new BadRequestError(
        `No se importó ningún equipo: ${resultado.con_errores} fila(s) tienen errores. Corrija el archivo y vuelva a intentarlo.`
      );
      error.details = {
        total: resultado.total,
        validas: resultado.validas,
        con_errores: resultado.con_errores,
        errores: resultado.errores,
      };
      throw error;
    }

    const importados = await withTransaction(async (client) => {
      const cacheCentros = new Map();
      const creados = [];

      for (const fila of resultado.filasValidas) {
        const llaveCentro = `${fila.empresa_id}::${fila.centro_costo_nombre.toLowerCase()}`;
        let centroCostoId = cacheCentros.get(llaveCentro);
        if (centroCostoId === undefined) {
          centroCostoId = await resolveCentroCosto(client, fila.empresa_id, fila.centro_costo_nombre);
          cacheCentros.set(llaveCentro, centroCostoId);
        }

        const equipo = await insertEquipo(client, {
          ...fila,
          actualizado_por: userName || 'Sistema',
        }, centroCostoId);

        creados.push(equipo);
      }

      await client.query(
        `INSERT INTO audit_logs (user_id, user_name, modulo, accion, ruta, metodo, datos_despues, ip_address, user_agent)
         VALUES ($1, $2, 'equipos', 'IMPORT', '/api/v1/equipos/import/confirmar', 'POST', $3, $4, $5)`,
        [
          userId || null,
          userName || null,
          JSON.stringify({
            total: resultado.total,
            importadas: creados.length,
            seriales: creados.map(e => e.serial),
          }),
          ipAddress || null,
          userAgent || null,
        ]
      );

      return creados;
    });

    return {
      total: resultado.total,
      importadas: importados.length,
      ids: importados.map(e => e.id),
    };
  },
};
