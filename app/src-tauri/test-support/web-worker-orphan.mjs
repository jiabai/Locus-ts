import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { renameSync, writeFileSync } from 'node:fs';
import { setTimeout } from 'node:timers/promises';

const [script, mode, destination] = process.argv.slice(1);
if (mode === 'child') {
  await setTimeout(120_000);
} else {
  if (!['crash', 'success', 'wait'].includes(mode)) throw new Error('Unknown process-tree mode');
  process.stdin.resume();
  await once(process.stdin, 'end');
  const child = spawn(process.execPath, [script, 'child'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  await once(child, 'spawn');
  writeFileSync(destination + '.pending', JSON.stringify({ root: process.pid, child: child.pid }));
  renameSync(destination + '.pending', destination);
  if (mode === 'wait') await setTimeout(120_000);
  process.exit(mode === 'success' ? 0 : 7);
}
