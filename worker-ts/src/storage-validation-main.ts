import {MODEL_DIR_ENV} from './protocol/contract.ts';
import {inspectStorage} from './storage-validation.ts';

if (process.argv.length > 2) {
  process.stderr.write('usage: storage-validation\n');
  process.exitCode = 2;
} else {
  try {
    const inspection = await inspectStorage(process.env[MODEL_DIR_ENV]);
    process.stdout.write(`${JSON.stringify(inspection)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
