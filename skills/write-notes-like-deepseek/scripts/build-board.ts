#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const LIFECYCLES = ['implemented', 'proposed', 'rejected', 'archived'];
const templatePath = fileURLToPath(new URL('../assets/agent-notes-board.html', import.meta.url));

/** Blank out fenced code-block lines so `## ` headings and [](.md) links inside them are never parsed as note structure. */
function stripFencedBlocks(raw: string): string {
  let inFence = false;
  return raw
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => {
      if (/^\s{0,3}```/.test(l)) {
        inFence = !inFence;
        return "";
      }
      return inFence ? "" : l;
    })
    .join("\n");
}

function parseNoteContent(raw: string, relPath: string, slugToId: Map<string, string>) {
  const parseable = stripFencedBlocks(raw);
  const slug = relPath.split('/').pop()!.replace(/\.md$/, '');
  const parts = relPath.split('/');
  const lifecycle = parts[0];
  const cls = parts[1] || 'architecture';

  let title = slug;
  let status = lifecycle;
  let date = '';

  const dMatch = /^(\d{4}-\d{2}-\d{2})/.exec(slug);
  if (dMatch) date = dMatch[1];

  const h1Match = /^# Agent Note[^:：]*[:：]\s*(.*)$/m.exec(parseable);
  if (h1Match) title = h1Match[1].trim();

  function extractSection(secNamePattern: string) {
    const re = new RegExp(`^## (?:${secNamePattern})(?:[（(][^\\n]*)?\\s*\\n+([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, 'm');
    const m = re.exec(parseable);
    return m ? m[1].trim() : '';
  }

  const problem = extractSection('Problem|问题');
  const decision = extractSection('Decision|Proposal|决定|决策|提议|方案|提案');
  const alternatives = extractSection('Alternatives considered|.{0,8}?(?:替代方案|备选(?:方案)?|其他做法)');
  const consequences = extractSection('Consequences|后果|影响|结果|结果与代价|影响与验证|后果与边界');

  const links: string[] = [];
  for (const m of parseable.matchAll(/\]\(([^)]+\.md)\)/g)) {
    let targetHref = m[1].split('#')[0].trim();
    if (targetHref.includes('://')) continue;
    targetHref = targetHref.replace(/\.zh\.md$/, '.md');
    const segs = `${lifecycle}/${cls}/${targetHref}`.split('/');
    const resolved: string[] = [];
    for (const s of segs) {
      if (!s || s === '.') continue;
      if (s === '..') resolved.pop();
      else resolved.push(s);
    }
    const cleanTarget = resolved.join('/');

    let finalTarget = '';
    if (slugToId.has(cleanTarget)) {
      finalTarget = slugToId.get(cleanTarget)!;
    } else {
      const targetSlug = targetHref.split('/').pop()!.replace(/\.md$/, '');
      if (slugToId.has(targetSlug)) {
        finalTarget = slugToId.get(targetSlug)!;
      }
    }
    if (finalTarget && finalTarget !== relPath) {
      links.push(finalTarget);
    }
  }

  return {
    id: relPath,
    slug,
    lifecycle,
    cls,
    date,
    title,
    status,
    problem,
    decision,
    alternatives,
    consequences,
    outLinks: [...new Set(links)],
    rawBody: raw,
  };
}

function walk(dir: string) {
  const noteFiles = new Map<string, string>(); // relPath -> fullPath

  function scan(currentDir: string) {
    const items = readdirSync(currentDir, { withFileTypes: true });
    for (const entry of items) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = join(currentDir, entry.name);

      if (entry.isDirectory()) {
        scan(fullPath);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        const isZh = entry.name.endsWith('.zh.md');
        const relPath = relative(dir, fullPath).replace(/\\/g, '/');
        const cleanRel = isZh ? relPath.replace(/\.zh\.md$/, '.md') : relPath;
        const parts = cleanRel.split('/');

        if (parts.length >= 3 && LIFECYCLES.includes(parts[0])) {
          if (!noteFiles.has(cleanRel) || isZh) {
            noteFiles.set(cleanRel, fullPath);
          }
        }
      }
    }
  }

  scan(dir);

  const slugToId = new Map<string, string>();
  const paths = [...noteFiles.keys()].sort();
  for (const relPath of paths) {
    const slug = relPath.split('/').pop()!.replace(/\.md$/, '');
    slugToId.set(slug, relPath);
    slugToId.set(relPath, relPath);
  }

  const results: ReturnType<typeof parseNoteContent>[] = [];
  for (const relPath of paths) {
    try {
      const raw = readFileSync(noteFiles.get(relPath)!, 'utf8');
      results.push(parseNoteContent(raw, relPath, slugToId));
    } catch (err) {
      console.warn(`⚠️ Error reading ${relPath}:`, err);
    }
  }

  return results;
}

function checkTargetSafety(path: string, force: boolean) {
  if (force || !existsSync(path)) return;
  const existing = readFileSync(path, 'utf8');
  if (!existing.includes('generator" content="agent-notes-board"') && !existing.includes('id="brand-project-title"')) {
    throw new Error(`目标文件 ${path} 已存在。请指定其他路径，或使用 --force 确认覆盖。`);
  }
}

function projectRoot(target = '.') {
  const path = resolve(target);
  if (!existsSync(path) || !statSync(path).isDirectory()) throw new Error(`项目目录不可用（${path}）`);
  const git = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: path, encoding: 'utf8' });
  return git.status === 0 ? git.stdout.replace(/\r?\n$/, '') : path;
}

function boardTemplate(title = '工程决策看板') {
  const escaped = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return readFileSync(templatePath, 'utf8').replace('id="brand-project-title">工程决策看板<', () => `id="brand-project-title">${escaped}<`);
}

function serveBoard(notesDir: string, title: string | undefined, port: number) {
  const page = boardTemplate(title).replace('window.__LIVE_DATA_URL__ = null;', 'window.__LIVE_DATA_URL__ = "/notes.json";');
  const host = '127.0.0.1';
  const server = createServer((request, response) => {
    const address = server.address();
    if (typeof address !== 'object' || !address || request.headers.host !== `${host}:${address.port}`) {
      response.writeHead(403).end();
    } else if (request.method === 'GET' && request.url === '/') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(page);
    } else if (request.method === 'GET' && request.url === '/notes.json') {
      try {
        const body = JSON.stringify(existsSync(notesDir) ? walk(notesDir) : []);
        const etag = `"${createHash('sha256').update(body).digest('hex')}"`;
        const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ETag: etag };
        if (request.headers['if-none-match'] === etag) response.writeHead(304, headers).end();
        else response.writeHead(200, headers).end(body);
      } catch (error) {
        console.error(`读取笔记失败（${notesDir}）`, error);
        response.writeHead(500).end();
      }
    } else {
      response.writeHead(404).end();
    }
  });
  server.on('error', error => {
    console.error('看板启动失败', error.message);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = server.address();
    if (address && typeof address === 'object') console.log(`打开 http://${host}:${address.port}/ 查看实时看板`);
    console.log(`笔记目录 ${notesDir}`);
  });
}

function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    project: { type: 'string' }, notes: { type: 'string' }, port: { type: 'string' }, title: { type: 'string' },
    init: { type: 'boolean' }, bundle: { type: 'boolean' }, 'metadata-only': { type: 'boolean' },
    force: { type: 'boolean', short: 'f' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('build-board.ts [--project <路径>] [--notes <笔记目录>] [--port <端口>] [--title <名称>]');
    console.log('build-board.ts --init [board.html] [名称]');
    console.log('build-board.ts --bundle [笔记目录] [demo.html] [名称] [--metadata-only]');
    return;
  }
  if (values.init && values.bundle) throw new Error('--init 与 --bundle 请选其一。');
  if (values.init) {
    if (values.project || values.notes || values.port || values['metadata-only'] || positionals.length > 2) {
      throw new Error('--init 接受输出路径和标题。');
    }
    const [output = 'board.html', title] = positionals;
    checkTargetSafety(output, values.force ?? false);
    writeFileSync(output, boardTemplate(values.title ?? title));
    console.log(`看板已生成（${resolve(output)}）。在浏览器打开并选择笔记目录。`);
    return;
  }
  const bundle = values.bundle || positionals.length > 0 || values['metadata-only'];
  const [notes, output = 'demo.html', title] = positionals;
  const root = projectRoot(values.project);
  const notesDir = resolve(values.notes ?? notes ?? join(root, '.agents/notes'));
  if ((bundle || values.notes || existsSync(notesDir)) && (!existsSync(notesDir) || !statSync(notesDir).isDirectory())) {
    throw new Error(`笔记目录不可用（${notesDir}）`);
  }
  if (!bundle) {
    const port = Number(values.port ?? 0);
    if ((values.port !== undefined && !/^\d+$/.test(values.port)) || !Number.isInteger(port) || port > 65535) {
      throw new Error('--port 需要 0 到 65535 之间的整数。');
    }
    serveBoard(notesDir, values.title, port);
    return;
  }
  if (values.port !== undefined || positionals.length > 3) throw new Error('请检查 --bundle 的参数。');

  checkTargetSafety(output, values.force ?? false);
  const dataset = walk(notesDir);
  if (values['metadata-only']) {
    for (const note of dataset) {
      note.problem = '[正文已脱敏]';
      note.decision = '[正文已脱敏]';
      note.alternatives = '';
      note.consequences = '';
      note.rawBody = `# Agent Note: ${note.title}\n\nStatus: ${note.status}\n\n<!-- content redacted for public demo -->`;
    }
  }
  const json = JSON.stringify(dataset).replace(/</g, '\\u003c');
  const html = boardTemplate(values.title ?? title).replace('window.__INLINE_DATA__ = null;', () => `window.__INLINE_DATA__ = ${json};`);
  writeFileSync(output, html);
  const contents = values['metadata-only'] ? '笔记元数据' : '笔记正文';
  console.log(`看板已生成（${resolve(output)}），内置 ${dataset.length} 篇${contents}。`);
}

try {
  main();
} catch (error) {
  console.error('生成看板失败', error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
