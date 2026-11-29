import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { commitTaskArtifacts, recoverTaskArtifacts } from '../../src/artifacts/task-transaction.ts';

const [operation, taskDir] = process.argv.slice(2);
if (operation === 'recover') {
  console.log(await recoverTaskArtifacts(taskDir));
} else if (operation === 'interrupted') {
  await commitTaskArtifacts(taskDir, {
    'article/article.txt': Buffer.from('TypeScript article revision\n'),
    'article/article.md': Buffer.from('# TypeScript article revision\n'),
    'task.json': await readFile(join(taskDir, 'task.json')),
  }, {
    onFault(point) {
      if (point === 'after_replace:article/article.txt') process.exit(73);
    },
  });
  throw new Error('Commit completed before the requested interruption');
} else {
  throw new Error('Unknown journal operation');
}
