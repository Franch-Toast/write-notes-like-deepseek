import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('..', import.meta.url));
const installer = join(source, 'scripts/install-project.mjs');
const name = 'write-notes-like-deepseek';
const vendor = `.agents/vendor/${name}`;
const verify = `.agents/skills/${name}/scripts/verify-notes.ts`;
const workflow = '.github/workflows/verify-notes.yml';
const env = { ...process.env, GIT_ALLOW_PROTOCOL: 'file', GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com' };
env.GIT_COMMITTER_NAME = env.GIT_AUTHOR_NAME;
env.GIT_COMMITTER_EMAIL = env.GIT_AUTHOR_EMAIL;
delete env.AGENT_NOTE_ARCHIVE_BASE_REF;

function run(cwd, program, args, success = true) {
  const result = spawnSync(program, args, { cwd, env, encoding: 'utf8' });
  if (result.error) throw result.error;
  const output = result.stdout + result.stderr;
  assert.equal(result.status === 0, success, `${program} ${args.join(' ')}\n${output}`);
  return output.trimEnd();
}

const git = (cwd, ...args) => run(cwd, 'git', args);
const pin = git(source, 'rev-parse', 'HEAD');
const install = (target, args = [], success = true) =>
  run(target, process.execPath, [installer, '--source', source, '--ref', pin, ...args], success);

function host(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'notes project ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  git(root, 'init', '--quiet');
  return root;
}

test('preview, project setup, local-only note folders, and clean clone', t => {
  const upstream = host(t);
  cpSync(join(source, 'skills', name), join(upstream, 'skills', name), { recursive: true });
  git(upstream, 'add', '.');
  git(upstream, 'commit', '--quiet', '-m', 'Package current skill');
  const version = git(upstream, 'rev-parse', 'HEAD');
  const setup = (target, ...args) => install(target, ['--source', upstream, '--ref', version, ...args]);
  const root = host(t);
  mkdirSync(join(root, 'src'));
  const preview = setup(root, '--target', 'src', '--dry-run');
  assert.match(preview, /24 个笔记分类目录/);
  assert.deepEqual(readdirSync(root).sort(), ['.git', 'src']);
  assert.equal(git(root, 'status', '--short'), '');

  setup(root);
  assert.equal(git(root, 'rev-parse', `:${vendor}`), version);
  assert.equal(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), '@AGENTS.md\n');
  const yaml = readFileSync(join(root, workflow), 'utf8');
  assert.match(yaml, /git submodule update --init[\s\S]+tsx "\$scripts\/verify-notes\.ts" --skip-anchors/);
  assert.equal(existsSync(join(root, '.agents/verify-notes.mjs')), false);
  const expected = ['architecture', 'bug-fix', 'feature', 'process', 'simplification', 'testing'];
  const noteRoot = join(root, '.agents/notes');
  const lifecycles = ['archived', 'implemented', 'proposed', 'rejected'];
  assert.deepEqual(readdirSync(noteRoot).sort(), lifecycles);
  for (const lifecycle of lifecycles) {
    assert.deepEqual(readdirSync(join(noteRoot, lifecycle)).sort(), expected);
    for (const category of expected) assert.deepEqual(readdirSync(join(noteRoot, lifecycle, category)), []);
  }
  const status = git(root, 'status', '--porcelain');
  assert.match(setup(root), /接入已就绪/);
  assert.equal(git(root, 'status', '--porcelain'), status);
  const custom = `${yaml}\n# Existing project customization\n`;
  writeFileSync(join(root, workflow), custom);
  assert.match(setup(root), /保留已有工作流/);
  assert.equal(readFileSync(join(root, workflow), 'utf8'), custom);
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '-m', 'Install skill');

  const clone = join(root, 'src', 'clone');
  git(root, 'clone', '--quiet', root, clone);
  const skill = client => realpathSync(join(clone, client, `skills/${name}/SKILL.md`));
  assert.equal(existsSync(join(clone, '.agents/notes')), false);
  const command = ['--yes', '--package=tsx@4.21.0', 'tsx', verify];
  assert.equal(existsSync(join(clone, verify)), false);
  setup(clone);
  assert.equal(skill('.claude'), skill('.agents'));
  assert.equal(git(join(clone, vendor), 'rev-parse', 'HEAD'), version);
  assert.match(run(clone, 'npx', command), /0 note\(s\) tree[\s\S]+0 archived note\(s\) verified[\s\S]+anchors found/);
  assert.equal(git(clone, 'status', '--porcelain'), '');
  writeFileSync(join(clone, '.agents/notes/implemented/feature/2026-12-08-invalid.md'), '# Invalid note\n');
  assert.match(run(clone, 'npx', command, false), /implemented\/feature\/2026-12-08-invalid\.md/);
});

test('existing repo rules and Claude skills survive partial setup and retries', t => {
  const root = host(t);
  const agents = '# Existing repo rules\r\n\r\nKeep these.\r\n';
  const claude = '# Claude rules\n\n```md\n@AGENTS.md\n```\n';
  writeFileSync(join(root, 'AGENTS.md'), agents);
  writeFileSync(join(root, 'CLAUDE.md'), claude);
  mkdirSync(join(root, '.claude/skills/existing'), { recursive: true });
  writeFileSync(join(root, '.claude/skills/existing/SKILL.md'), '# Existing skill');
  writeFileSync(join(root, '.gitignore'), '.*\n');
  const before = git(root, 'status', '--porcelain');
  assert.match(install(root, [], false), /\.gitignore:1:[^\n]+\.agents\/notes/);
  assert.equal(git(root, 'status', '--porcelain'), before);
  assert.equal(existsSync(join(root, '.agents')), false);
  writeFileSync(join(root, '.gitignore'), '.*\n!/.agents/\n!/.claude/\n!/.gitmodules\n');

  const result = install(root, ['--no-github-actions']);
  assert.match(result, /保留已有 AGENTS\.md 正文/);
  assert.match(result, /保留已有 CLAUDE\.md 正文/);
  const updatedAgents = readFileSync(join(root, 'AGENTS.md'), 'utf8');
  assert.ok(updatedAgents.startsWith(agents));
  assert.match(updatedAgents, /\r\n<!-- write-notes-like-deepseek:start -->\r\n/);
  assert.equal(readFileSync(join(root, 'CLAUDE.md'), 'utf8'), `${claude}\n@AGENTS.md\n`);
  assert.equal(readFileSync(join(root, '.claude/skills/existing/SKILL.md'), 'utf8'), '# Existing skill');
  assert.equal(existsSync(join(root, workflow)), false);
  assert.match(install(root, ['--no-github-actions']), /接入已就绪/);
  assert.equal(readFileSync(join(root, 'AGENTS.md'), 'utf8'), updatedAgents);
});

test('a failed source fetch leaves no staged files and can be retried', t => {
  const root = host(t);
  install(root, ['--source', join(root, 'missing-upstream')], false);
  assert.equal(git(root, 'status', '--porcelain'), '');
  assert.deepEqual(readdirSync(join(root, '.agents/vendor')), []);
  install(root);
  assert.equal(git(root, 'rev-parse', `:${vendor}`), pin);
});
