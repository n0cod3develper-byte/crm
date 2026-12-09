import fs from 'fs';
import ExcelJS from 'exceljs';
import { withTransaction } from '../../config/database.js';
import { BadRequestError } from '../../utils/errors.js';
import { AuditLogRepository } from '../admin/auditLog.repository.js';
import { contratosRepository } from './contratos.repository.js';
import { validar, crearContratoSchema } from './contratos.schema.js';

const MAX_FILAS = 1000;

const COLUMNAS = [
  { key: 'nit', header: 'NIT Empresa *', requerida: true, width: 20 },
  { key: 'codigo', header: 'Código *', requerida: true, width: 18 },
  { key: 'objeto', header: 'Objeto', requerida: false, width: 40 },
  { key: 'fecha_inicio', header: 'Fecha Inicio * (AAAA-MM-DD)', requerida: true, width: 22 },
  { key: 'fecha_fin', header: 'Fecha Fin (AAAA-MM-DD)', requerida: false, width: 22 },
  { key: 'periodicidad', header: 'Periodicidad Ajuste (Meses)', requerida: false, width: 20 },
  { key: 'fecha_proximo_ajuste', header: 'Próximo Ajuste (AAAA-MM-DD)', requerida: false, width: 24 },
  { key: 'tarifa', header: 'Tarifa Vigente *', requerida: true, width: 16 },
  { key: 'moneda', header: 'Moneda', requerida: false, width: 10 },
  { key: 'unidad_tarifa', header: 'Unidad Tarifa', requerida: false, width: 18 },
  { key: 'responsable_email', header: 'Correo Responsable', requerida: false, width: 30 },
  { key: 'documento_url', header: 'URL Documento', requerida: false, width: 30 },
  { key: 'observaciones', header: 'Observaciones', requerida: false, width: 40 },
];

const ALIASES = {
  nit: ['nit_empresa', 'nit', 'empresa_nit'],
  codigo: ['codigo', 'codigo_contrato'],
  objeto: ['objeto', 'descripcion'],
  fecha_inicio: ['fecha_inicio', 'inicio'],
  fecha_fin: ['fecha_fin', 'fin'],
  periodicidad: ['periodicidad_ajuste_meses', 'periodicidad_ajuste', 'periodicidad'],
  fecha_proximo_ajuste: ['proximo_ajuste', 'fecha_proximo_ajuste'],
  tarifa: ['tarifa_vigente', 'tarifa'],
  moneda: ['moneda'],
  unidad_tarifa: ['unidad_tarifa', 'unidad'],
  responsable_email: ['correo_responsable', 'responsable_email', 'email_responsable'],
  documento_url: ['url_documento', 'documento_url'],
  observaciones: ['observaciones'],
};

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

function valorCelda(cell) {
  const valor = cell?.value;
  if (valor === null || valor === undefined) return null;
  if (valor instanceof Date) return valor;
  if (typeof valor === 'object') {
    if (valor.text) return valor.text;
    if (Array.isArray(valor.richText)) {
      return valor.richText.map((parte) => parte.text).join('');
    }
    if (valor.result !== undefined) return valor.result;
    if (valor.hyperlink) return valor.text || valor.hyperlink;
  }
  return valor;
}

function formatearFecha(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    const anio = valor.getFullYear();
    const mes = String(valor.getMonth() + 1).padStart(2, '0');
    const dia = String(valor.getDate()).padStart(2, '0');
    return `${anio}-${mes}-${dia}`;
  }
  if (typeof valor === 'number') {
    const fecha = new Date(Date.UTC(1899, 11, 30) + valor * 86400000);
    return fecha.toISOString().slice(0, 10);
  }

  const texto = String(valor).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(texto);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return texto;
}

function formatearNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return 0;
  if (typeof valor === 'number') return valor;
  const limpio = String(valor).replace(/[^\d,.-]/g, '');
  const conPunto = limpio.includes(',') && !limpio.includes('.')
    ? limpio.replace(',', '.')
    : limpio.replace(/,/g, '');
  const numero = Number(conPunto);
  return Number.isFinite(numero) ? numero : NaN;
}

function normalizarNit(valor) {
  return String(valor ?? '').replace(/[^0-9A-Za-z]/g, '');
}

function texto(valor) {
  if (valor === null || valor === undefined) return null;
  const resultado = String(valor).trim();
  return resultado || null;
}

export class ContratosImportService {
  async importar(archivo, req) {
    const buffer = fs.readFileSync(archivo.path);
    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(buffer);
    } catch {
      throw new BadRequestError('El archivo no es un Excel .xlsx válido');
    }

    const sheet = workbook.worksheets[0];
    if (!sheet) throw new BadRequestError('El archivo no contiene hojas de trabajo');
    if (sheet.rowCount - 1 > MAX_FILAS) {
      throw new BadRequestError(`El archivo supera el máximo de ${MAX_FILAS} filas`);
    }

    const encabezados = new Map();
    sheet.getRow(1).eachCell((cell, colNumber) => {
      const normalizado = normalizarEncabezado(valorCelda(cell));
      if (normalizado) encabezados.set(normalizado, colNumber);
    });

    const columnaPorKey = {};
    for (const col of COLUMNAS) {
      const alias = [col.header, ...(ALIASES[col.key] || [col.key])];
      const encontrada = alias
        .map((nombre) => encabezados.get(normalizarEncabezado(nombre)))
        .find(Boolean);
      if (encontrada) columnaPorKey[col.key] = encontrada;
    }

    const faltantes = COLUMNAS.filter(
      (col) => col.requerida && !columnaPorKey[col.key]
    ).map((col) => col.header.replace(' *', ''));
    if (faltantes.length) {
      throw new BadRequestError(
        `El archivo no tiene el formato esperado. Faltan columnas: ${faltantes.join(', ')}`
      );
    }

    const resultado = {
      total: 0,
      insertados: 0,
      omitidos: 0,
      errores: [],
    };

    const cacheEmpresas = new Map();
    const cacheUsuarios = new Map();

    const leer = (fila, key) => {
      const columna = columnaPorKey[key];
      return columna ? valorCelda(fila.getCell(columna)) : null;
    };

    for (let numeroFila = 2; numeroFila <= sheet.rowCount; numeroFila += 1) {
      const fila = sheet.getRow(numeroFila);
      const nit = normalizarNit(leer(fila, 'nit'));
      const codigo = texto(leer(fila, 'codigo'));

      if (!nit && !codigo) continue;
      resultado.total += 1;

      try {
        if (!nit) throw new Error('NIT de empresa obligatorio');
        if (!codigo) throw new Error('Código de contrato obligatorio');

        let empresa = cacheEmpresas.get(nit);
        if (empresa === undefined) {
          empresa = await contratosRepository.empresaPorNit(nit);
          cacheEmpresas.set(nit, empresa);
        }
        if (!empresa) throw new Error(`No existe una empresa con NIT ${nit}`);

        const email = texto(leer(fila, 'responsable_email'));
        let responsableId = req.userId;
        if (email) {
          let usuario = cacheUsuarios.get(email.toLowerCase());
          if (usuario === undefined) {
            usuario = await contratosRepository.usuarioPorEmail(email);
            cacheUsuarios.set(email.toLowerCase(), usuario);
          }
          if (!usuario) throw new Error(`No existe un usuario activo con correo ${email}`);
          responsableId = usuario.id;
        }

        const datos = validar(crearContratoSchema, {
          empresa_id: empresa.id,
          codigo,
          objeto: texto(leer(fila, 'objeto')),
          fecha_inicio: formatearFecha(leer(fila, 'fecha_inicio')),
          fecha_fin: formatearFecha(leer(fila, 'fecha_fin')),
          periodicidad_ajuste_meses: formatearNumero(leer(fila, 'periodicidad')) || 12,
          fecha_proximo_ajuste: formatearFecha(leer(fila, 'fecha_proximo_ajuste')),
          tarifa_vigente: formatearNumero(leer(fila, 'tarifa')),
          moneda: texto(leer(fila, 'moneda')) || 'COP',
          unidad_tarifa: texto(leer(fila, 'unidad_tarifa')),
          documento_url: texto(leer(fila, 'documento_url')),
          observaciones: texto(leer(fila, 'observaciones')),
          responsables: [{ usuario_id: responsableId, tipo: 'PRINCIPAL' }],
        });

        await withTransaction(async (client) => {
          if (await contratosRepository.existeCodigo(empresa.id, datos.codigo, null, client)) {
            const error = new Error(
              `Ya existe un contrato con código ${datos.codigo} para la empresa`
            );
            error.statusCode = 409;
            throw error;
          }
          const id = await contratosRepository.crear(
            { ...datos, usuario_id: req.userId },
            client
          );
          await contratosRepository.reemplazarResponsables(id, datos.responsables, client);
        });

        resultado.insertados += 1;
      } catch (error) {
        resultado.omitidos += 1;
        if (resultado.errores.length < 100) {
          resultado.errores.push({
            fila: numeroFila,
            codigo: codigo || null,
            motivo: error.message || 'Error desconocido',
          });
        }
      }
    }

    try {
      await AuditLogRepository.insertar({
        userId: req.user?.id,
        userName: req.user?.full_name || req.user?.email,
        modulo: 'contratos',
        accion: 'IMPORTAR_CONTRATOS',
        ruta: req.originalUrl,
        metodo: req.method,
        datosDespues: {
          total: resultado.total,
          insertados: resultado.insertados,
          omitidos: resultado.omitidos,
        },
        ipAddress: req.ip,
        userAgent: req.get?.('user-agent'),
      });
    } catch {
      // La auditoría no debe tumbar la importación.
    }

    return resultado;
  }

  async generarPlantilla() {
    const workbook = new ExcelJS.Workbook();
    const hoja = workbook.addWorksheet('Contratos');
    hoja.columns = COLUMNAS.map((col) => ({
      header: col.header,
      key: col.key,
      width: col.width,
    }));

    const encabezado = hoja.getRow(1);
    encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    encabezado.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A5F' } };
    encabezado.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    hoja.views = [{ state: 'frozen', ySplit: 1 }];

    hoja.addRow({
      nit: '890.919.352',
      codigo: 'CT-EJEMPLO-001',
      objeto: 'Prestación de servicios de mantenimiento',
      fecha_inicio: '2026-01-01',
      fecha_fin: '2027-12-31',
      periodicidad: 12,
      fecha_proximo_ajuste: '2027-01-01',
      tarifa: 1500000,
      moneda: 'COP',
      unidad_tarifa: 'MENSUAL',
      responsable_email: 'responsable@empresa.com',
      documento_url: '',
      observaciones: 'Fila de ejemplo, elimínela antes de importar',
    });

    const instrucciones = workbook.addWorksheet('Instrucciones');
    instrucciones.columns = [{ width: 120 }];
    [
      'IMPORTACIÓN DE CONTRATOS',
      '',
      '1. Diligencie la hoja "Contratos" sin cambiar los nombres de las columnas.',
      '2. NIT Empresa, Código, Fecha Inicio y Tarifa son obligatorios.',
      '3. Las fechas deben tener formato AAAA-MM-DD.',
      '4. Si no se indica Próximo Ajuste, se calcula con la fecha de inicio y la periodicidad.',
      '5. Si no se indica correo del responsable, se asigna al usuario que realiza la importación.',
      '6. Las filas con errores se omiten y se reportan; las filas válidas sí se crean.',
      '7. El código del contrato debe ser único por empresa.',
      '8. El PDF del contrato se adjunta después, desde la ficha del contrato.',
    ].forEach((linea, indice) => {
      const celda = instrucciones.getCell(indice + 1, 1);
      celda.value = linea;
      if (indice === 0) celda.font = { bold: true, size: 14 };
      celda.alignment = { wrapText: true };
    });

    return workbook.xlsx.writeBuffer();
  }
}

export const contratosImportService = new ContratosImportService();
