import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(process.argv[2]);
const cli = fileURLToPath(new URL('../../src/cli.ts', import.meta.url));
const environment = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  ['SYSTEMROOT', 'WINDIR', 'COMSPEC', 'PATH', 'PATHEXT'].includes(name.toUpperCase())));
Object.assign(environment, {
  APP_OUTPUT_DIR: join(root, 'outputs'), APP_CACHE_DIR: join(root, 'cache'),
  HOME: root, USERPROFILE: root,
});

function run(args, request) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', cli, ...args], {
    input: JSON.stringify(request), cwd: root, env: environment, encoding: 'utf8', timeout: 60_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr);
  process.stdout.write(result.stdout);
  return JSON.parse(result.stdout);
}

const operationId = randomUUID();
const saved = run(['--save-web-page-stdin', '--web-operation-id', operationId], {
  contract_version: 2, operation_id: operationId,
  task_id: '20261102-123456-web-' + randomUUID().replaceAll('-', '').slice(0, 16),
  article: {
    title: '跨语言正文核验', text: '保留UTF-8正文、空白和表情🙂。\r\n'.repeat(6),
    markdown: '## 正文结构\n\n- 第一条\n- 第二条\n', sourceUrl: 'https://www.python.org/doc/?id=12',
  },
});
if (saved.status !== 'completed') throw new Error('Web save failed');
for (const target of ['summary', 'insights', 'dissection', 'draft']) {
  const request = { task_id: saved.task_id, target, output_language: 'zh-CN' };
  if (target === 'draft') Object.assign(request, { insight_id: 1, platform: 'xiaohongshu' });
  run(['--retry-insights-stdin'], request);
}
