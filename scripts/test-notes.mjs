// Regression cases from the 2026-12 archive audit. Run: npm run test-notes
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const scripts = resolve(dirname(fileURLToPath(import.meta.url)), '../skills/write-notes-like-deepseek/scripts');
const tsx = ['--yes', '--package=tsx@4.21.0', 'tsx'];
const env = { ...process.env };
delete env.AGENT_NOTE_ROOT;
delete env.AGENT_NOTE_ARCHIVE_BASE_REF;

const note = (title, eol = '\n') => [
  `# Agent Note: ${title}`, '', 'Status: implemented', '', '## Problem', 'p', '',
  '## Decision', 'd', '', '## Alternatives considered', '无', '', '## Consequences', 'c', '',
].join(eol);

function host(t) {
  const dir = mkdtempSync(join(tmpdir(), 'notes-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 't');
  const write = (rel, text) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  };
  const run = (name, args = [], extraEnv = {}) =>
    spawnSync('npx', [...tsx, join(scripts, `${name}.ts`), ...args], { cwd: dir, env: { ...env, ...extraEnv }, encoding: 'utf8' });
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'c'); };
  return { dir, git, write, run, commit, read: rel => readFileSync(join(dir, rel), 'utf8') };
}

const notes = '.agents/notes';
const src = `${notes}/implemented/process/2026-01-01-a.md`;
const archived = `${notes}/archived/process/2026-01-01-a.md`;
const manifest = `${notes}/archived/manifest.json`;

test('archive, then committed seals are append-only and bad refs fail', t => {
  const h = host(t);
  h.write(src, note('a'));
  assert.equal(h.run('archive-agent-note', [src]).status, 0);
  assert.ok(existsSync(join(h.dir, archived)) && !existsSync(join(h.dir, src)));
  assert.equal(h.run('verify-archived-agent-notes').status, 0);
  h.commit();

  h.write(manifest, '{"version":1,"files":{}}\n');
  rmSync(join(h.dir, archived));
  assert.equal(h.run('verify-archived-agent-notes').status, 1, 'removed seal vs HEAD');
  const bad = h.run('verify-archived-agent-notes', [], { AGENT_NOTE_ARCHIVE_BASE_REF: 'no-such-ref' });
  assert.equal(bad.status, 1, 'unresolvable explicit ref must fail');
  assert.match(bad.stderr, /does not resolve to a commit/);
});

test('valid baseline without manifest counts as empty history', t => {
  const h = host(t);
  h.write(`${notes}/README.md`, 'x\n');
  h.commit();
  h.write(src, note('a'));
  assert.equal(h.run('archive-agent-note', [src]).status, 0);
  assert.equal(h.run('verify-archived-agent-notes', [], { AGENT_NOTE_ARCHIVE_BASE_REF: 'HEAD' }).status, 0);
});

test('.zh.md, ghost seal entries and unknown manifest versions are rejected', t => {
  const h = host(t);
  h.write(src.replace('.md', '.zh.md'), note('zh'));
  assert.equal(h.run('archive-agent-note', [src.replace('.md', '.zh.md')]).status, 1);

  h.write(`${notes}/archived/process/2026-01-02-b.zh.md`, 'x\n');
  assert.match(h.run('verify-archived-agent-notes').stderr, /\.zh\.md is not supported/);
  rmSync(join(h.dir, `${notes}/archived/process/2026-01-02-b.zh.md`));

  h.write(src, note('a'));
  h.write(manifest, JSON.stringify({ version: 1, files: { [`implemented/process/2026-01-01-a.md`]: `sha256:${'0'.repeat(64)}` } }));
  assert.match(h.run('verify-archived-agent-notes').stderr, /no matching archived/);
  h.write(manifest, '{"version":2,"files":{}}');
  assert.match(h.run('verify-archived-agent-notes').stderr, /must be \{ "version": 1/);
});

test('failed preflight leaves every file untouched', t => {
  const h = host(t);
  h.write(src, note('a'));
  h.write(manifest, '{bad');
  assert.equal(h.run('archive-agent-note', [src]).status, 1, 'corrupt manifest');
  assert.equal(h.read(manifest), '{bad');

  h.write(manifest, '{"version":1,"files":{}}\n');
  assert.equal(h.run('archive-agent-note', [src, '--superseded-by', src]).status, 1, 'self successor');
  h.write(src, note('a').replace('## Consequences', '## Other'));
  assert.equal(h.run('archive-agent-note', [src]).status, 1, 'missing required section');
  assert.ok(existsSync(join(h.dir, src)) && !existsSync(join(h.dir, archived)));
  assert.equal(h.read(manifest), '{"version":1,"files":{}}\n');
  assert.ok(!existsSync(join(h.dir, `${notes}/.archive.lock`)));
});

test('CRLF + BOM notes archive in place and survive LF/CRLF checkout', t => {
  const h = host(t);
  const raw = `\uFEFF${note('crlf', '\r\n')}`;
  h.write(src, raw);
  assert.equal(h.run('archive-agent-note', [src]).status, 0);
  const out = h.read(archived);
  assert.ok(out.startsWith('\uFEFF# Agent Note: crlf\r\n\r\nStatus: implemented\r\nArchived: '), JSON.stringify(out.slice(0, 60)));
  assert.equal(h.run('verify-archived-agent-notes').status, 0);
  writeFileSync(join(h.dir, archived), out.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n'));
  assert.equal(h.run('verify-archived-agent-notes').status, 0, 'line-ending conversion keeps the seal');
});

test('concurrent archives never lose a seal', async t => {
  const h = host(t);
  const b = src.replace('-a.md', '-b.md');
  h.write(src, note('a'));
  h.write(b, note('b'));
  const go = rel => new Promise(done => {
    const p = spawn('npx', [...tsx, join(scripts, 'archive-agent-note.ts'), rel], { cwd: h.dir, env });
    p.on('close', done);
  });
  const codes = await Promise.all([go(src), go(b)]);
  for (const [i, rel] of [src, b].entries()) {
    if (codes[i] !== 0) assert.equal(h.run('archive-agent-note', [rel]).status, 0, 'retry after lock contention');
  }
  assert.equal(Object.keys(JSON.parse(h.read(manifest)).files).length, 2);
  assert.equal(h.run('verify-archived-agent-notes').status, 0);
});

test('tree check: root strays fail, code-sample links ignored, angle links resolved', t => {
  const h = host(t);
  h.write(src, `${note('a')}\n\`[x](missing.md)\`\n\n\`\`\`\n[y](missing.md)\n\`\`\`\n[z](<2026-01-01-a.md>)\n`);
  assert.equal(h.run('verify-agent-note-tree').status, 0);
  h.write(src, `${note('a')}\n[z](<missing.md>)\n`);
  assert.equal(h.run('verify-agent-note-tree').status, 1);
  h.write(src, note('a'));
  h.write(`${notes}/stray.md`, 'x\n');
  assert.match(h.run('verify-agent-note-tree').stderr, /stray\.md/);
});

test('unified validator reports dangling anchors locally and skips the scan for CI', t => {
  const h = host(t);
  h.write(src, note('a'));
  const dangling = '.agents/notes/implemented/process/2026-01-01-missing.md';
  h.write('src.js', ['// Note', `: ${dangling}\n`].join(''));
  const local = h.run('verify-notes');
  assert.equal(local.status, 0, local.stderr);
  assert.match(local.stdout, /\[dangling anchors\] 1/);
  const ci = h.run('verify-notes', ['--skip-anchors']);
  assert.equal(ci.status, 0, ci.stderr);
  assert.doesNotMatch(ci.stdout, /anchors found/);
  h.write(src, note('a').replace('Status: implemented', 'Status: proposed'));
  assert.equal(h.run('verify-notes', ['--skip-anchors']).status, 1);
});

test('local board keeps multi-line sections', () => {
  const html = readFileSync(resolve(scripts, '../assets/agent-notes-board.html'), 'utf8');
  const body = html.slice(html.indexOf('function parseNote('), html.indexOf('async function scanDirectory'));
  const parseNote = new Function(`${body}; return parseNote;`)();
  const parsed = parseNote(note('a').replace('无', 'one\ntwo\n\nthree'), 'implemented/process/2026-01-01-a.md');
  assert.equal(parsed.alternatives, 'one\ntwo\n\nthree');
});

test('live board finds the Git root and serves note edits without restart', { timeout: 15000 }, async t => {
  const h = host(t);
  h.write(src, note('original'));
  const nested = join(h.dir, '.agents');
  const child = spawn('npx', [...tsx, join(scripts, 'build-board.ts')], {
    cwd: nested, env, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => {
    if (!child.pid || child.exitCode !== null) return;
    if (process.platform === 'win32') child.kill();
    else process.kill(-child.pid, 'SIGTERM');
  });

  let stdout = '';
  const address = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', code => reject(new Error(`board exited with status ${code}`)));
    child.stdout.on('data', chunk => {
      stdout += chunk;
      const url = stdout.match(/http:\/\/127\.0\.0\.1:\d+\//)?.[0];
      if (url) resolve(url);
    });
    t.signal.addEventListener('abort', () => reject(t.signal.reason), { once: true });
  });
  assert.match(await (await fetch(address)).text(), /__LIVE_DATA_URL__ = "\/notes.json"/);
  const url = new URL('notes.json', address);
  const first = await fetch(url);
  assert.equal((await first.json())[0].title, 'original');
  const headers = { 'If-None-Match': first.headers.get('ETag') };
  assert.equal((await fetch(url, { headers })).status, 304);
  h.write(src, note('updated'));
  const second = await fetch(url, { headers });
  assert.equal(second.status, 200);
  assert.equal((await second.json())[0].title, 'updated');
  rmSync(join(h.dir, src));
  assert.deepEqual(await (await fetch(url)).json(), []);
});
