import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: {
  'skip-anchors': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
} });
if (values.help) {
  console.log('在项目根目录运行 npx tsx <skill-dir>/scripts/verify-notes.ts [--skip-anchors]');
  process.exit(0);
}

function run(script: string) {
  const path = fileURLToPath(new URL(`./${script}.ts`, import.meta.url));
  // Preserve the TS loader when the entry point was started through tsx.
  const result = spawnSync(process.execPath, [...process.execArgv, path], { stdio: 'inherit' });
  if (result.error) console.error(`${script} 启动失败：${result.error.message}`);
  if (result.signal) console.error(`${script} 收到 ${result.signal}`);
  return result.status ?? 1;
}

for (const script of ['verify-agent-note-tree', 'verify-agent-note-format', 'verify-archived-agent-notes']) {
  const status = run(script);
  if (status !== 0) process.exit(status);
}
if (!values['skip-anchors'] && run('check-note-anchors') !== 0) {
  console.warn('锚点报告生成失败，三项笔记校验已通过。');
}
