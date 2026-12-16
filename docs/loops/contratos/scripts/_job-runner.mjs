import { ejecutarJobContratosAlertas } from '../../../../backend/src/jobs/contratosAlertas.job.js';

try {
  const r = await ejecutarJobContratosAlertas({ dryRun: process.argv[2] !== 'send' });
  console.log('JOB_RESULT ' + JSON.stringify(r));
} catch (e) {
  console.log('JOB_ERROR ' + JSON.stringify({ message: e.message, code: e.code }));
}
process.exit(0);
