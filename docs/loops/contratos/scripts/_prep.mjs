import { db } from '../../../../backend/src/config/database.js';

const contratos = await db.query('select id, codigo, fecha_proximo_ajuste from contratos');
console.log('CONTRATOS PREVIOS:', JSON.stringify(contratos.rows));

if (process.argv[2] === 'clean') {
  const del = await db.query('delete from contrato_alertas where id = 3 returning id');
  console.log('ALERTA ELIMINADA:', JSON.stringify(del.rows));
  for (const c of contratos.rows) {
    const off = await db.query(
      'update contrato_responsables set activo = false where contrato_id = $1 returning usuario_id',
      [c.id]
    );
    console.log('RESPONSABLES DESACTIVADOS contrato', c.codigo, ':', off.rowCount);
  }
}

if (process.argv[2] === 'restore') {
  for (const c of contratos.rows) {
    const on = await db.query(
      'update contrato_responsables set activo = true where contrato_id = $1 returning usuario_id',
      [c.id]
    );
    console.log('RESPONSABLES RESTAURADOS contrato', c.codigo, ':', on.rowCount);
  }
}

process.exit(0);
