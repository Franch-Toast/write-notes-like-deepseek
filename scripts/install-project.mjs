import { spawnSync } from 'node:child_process';
import {
  chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readlinkSync,
  realpathSync, renameSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const sourceRoot = fileURLToPath(new URL('..', import.meta.url));
const name = 'write-notes-like-deepseek';
const sourceUrl = `https://github.com/Franch-Toast/${name}.git`;
const vendor = `.agents/vendor/${name}`;
const codexSkill = `.agents/skills/${name}`;
const claudeSkill = `.claude/skills/${name}`;
const notes = '.agents/notes';
const verify = `${codexSkill}/scripts/verify-notes.ts`;
const workflow = '.github/workflows/verify-notes.yml';
const payload = `skills/${name}`;
const init = `git submodule update --init -- ${vendor}`;
// Keep these in sync with the layout defined in the skill and agent-note-tree.ts.
const lifecycles = ['proposed', 'implemented', 'rejected', 'archived'];
const classes = ['feature', 'bug-fix', 'simplification', 'architecture', 'process', 'testing'];
const start = `<!-- ${name}:start -->`;
const end = `<!-- ${name}:end -->`;
const instructions = [
  start,
  '## 项目决策笔记',
  '',
  `涉及行为、架构、跨文件契约、工程流程、测试策略或数据格式的改动，先读 [笔记 Skill](${codexSkill}/SKILL.md) 并搜索 \`${notes}/\` 的相关决定。`,
  '既有决定的事实变化就地更新，新决定先放入 `proposed/`，实现并验收后转入 `implemented/`。',
  `新增、修改或归档笔记后，在仓库根目录运行 \`npx tsx ${verify}\`。早期 Skill 版本请使用 SKILL.md 中的校验命令。`,
  `首次检出后运行 \`${init}\` 初始化 Skill。`,
  end,
].join('\n');

function command(cwd, program, args) {
  const result = spawnSync(program, args, { cwd, encoding: 'utf8' });
  if (result.error) throw result.error;
  return result;
}

function git(cwd, ...args) {
  const result = command(cwd, 'git', args);
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} 执行失败`);
  return result.stdout.trimEnd();
}

function entry(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function linksTo(path, target) {
  if (!entry(path)?.isSymbolicLink()) return false;
  const link = readlinkSync(path);
  return !isAbsolute(link) && resolve(dirname(path), link) === target;
}

function appendMarkdown(current, section) {
  const newline = current.includes('\r\n') ? '\r\n' : '\n';
  let separator = '';
  if (current && !current.endsWith(newline.repeat(2))) {
    separator = current.endsWith(newline) ? newline : newline.repeat(2);
  }
  return current + separator + section.replaceAll('\n', newline) + newline;
}

function importsAgents(contents) {
  let fence = '';
  for (const line of contents.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (marker && !fence) fence = marker;
    else if (marker?.startsWith(fence) && /^ {0,3}(?:`+|~+)\s*$/.test(line)) fence = '';
    else if (!fence && /^ {0,3}@(?:\.\/)?AGENTS\.md\s*$/.test(line)) return true;
  }
  return false;
}

function checkPayload(root) {
  for (const file of ['SKILL.md', 'scripts/verify-agent-note-tree.ts', 'scripts/verify-agent-note-format.ts', 'scripts/verify-archived-agent-notes.ts']) {
    if (!entry(join(root, payload, file))?.isFile()) throw new Error(`Skill 版本缺少 ${payload}/${file}`);
  }
}

function replaceFile(path, contents, mode) {
  const scratch = mkdtempSync(join(dirname(path), '.notes-install-'));
  try {
    const replacement = join(scratch, 'contents');
    writeFileSync(replacement, contents);
    chmodSync(replacement, mode & 0o777);
    renameSync(replacement, path);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function addSubmodule(root, url, pin) {
  const destination = join(root, vendor);
  if (!entry(destination)) {
    const scratch = mkdtempSync(join(root, '.agents/vendor/.notes-skill-'));
    try {
      git(root, 'clone', '--no-checkout', '--', url, scratch);
      if (command(scratch, 'git', ['cat-file', '-e', `${pin}^{commit}`]).status !== 0) {
        git(scratch, 'fetch', 'origin', pin);
      }
      git(scratch, 'checkout', '--detach', pin);
      checkPayload(scratch);
      renameSync(scratch, destination);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  // Git registers the already checked-out commit and stages only .gitmodules and the gitlink.
  git(root, 'submodule', 'add', '--', url, vendor);
  git(root, 'submodule', 'absorbgitdirs', '--', vendor);
}

function submoduleUrl(root) {
  const records = git(root, 'config', '-z', '-f', '.gitmodules', '--get-regexp', '^submodule\..*\.path$');
  const record = records.split('\0').find(value => value.endsWith(`\n${vendor}`));
  if (!record) throw new Error(`.gitmodules 缺少 ${vendor} 的登记。`);
  const configKey = record.slice(0, record.indexOf('\n')).replace(/\.path$/, '.url');
  return git(root, 'config', '-f', '.gitmodules', '--get', configKey);
}

function checkSymlinks(root) {
  const scratch = mkdtempSync(join(root, '.notes-install-'));
  try {
    mkdirSync(join(scratch, 'target'));
    symlinkSync('target', join(scratch, 'link'), 'dir');
  } catch (error) {
    throw new Error(`目标工作树无法创建目录软链接：${error.message}`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function plan(root, options) {
  const actions = [];
  const warnings = [];
  const trackedPaths = new Set();
  const at = path => join(root, path);
  const conflict = path => new Error(`路径已被占用：${path}。请检查现有内容后重试。`);

  function directory(path, label = path) {
    const stat = entry(at(path));
    if (stat && !stat.isDirectory()) throw conflict(path);
    if (!stat) actions.push([`创建 ${label}`, () => mkdirSync(at(path))]);
  }

  function link(path, target) {
    trackedPaths.add(path);
    if (linksTo(at(path), at(target))) return;
    if (entry(at(path))) throw conflict(path);
    const destination = relative(dirname(at(path)), at(target)).split(sep).join('/');
    actions.push([`链接 ${path} -> ${destination}`, () => symlinkSync(destination, at(path), 'dir')]);
  }

  function file(path, update) {
    trackedPaths.add(path);
    const stat = entry(at(path));
    if (stat && !stat.isFile()) throw conflict(path);
    const current = stat ? readFileSync(at(path), 'utf8') : '';
    const next = update(current, stat);
    if (next === current) return;
    const apply = stat ? () => replaceFile(at(path), next, stat.mode) : () => writeFileSync(at(path), next, { flag: 'wx' });
    actions.push([`${stat ? '更新' : '创建'} ${path}`, apply]);
  }

  directory('.agents');
  directory('.agents/vendor');
  directory('.agents/skills');
  directory('.claude');
  const index = git(root, 'ls-files', '--stage', '--', vendor);
  const module = index.match(/^160000 ([0-9a-f]+) 0\t[^\n]+$/)?.[1];
  const pin = options.ref ?? module ?? git(sourceRoot, 'rev-parse', 'HEAD');
  const url = options.source ?? sourceUrl;
  trackedPaths.add(vendor);
  trackedPaths.add('.gitmodules');
  const vendorEntry = entry(at(vendor));
  if (vendorEntry && !vendorEntry.isDirectory()) throw conflict(vendor);
  if (module) {
    if (pin !== module) throw new Error(`${vendor} 已锁定在 ${module}，请在宿主仓库更新子模块版本。`);
    if (options.source && options.source !== submoduleUrl(root)) {
      throw new Error(`${vendor} 已配置其他上游，请在宿主仓库更新子模块 URL。`);
    }
    const state = git(root, 'submodule', 'status', '--', vendor)[0];
    if (state === '-') {
      actions.push([`初始化 ${vendor} @ ${pin}`, () => {
        git(root, 'submodule', 'update', '--init', '--checkout', '--', vendor);
        checkPayload(at(vendor));
      }]);
    } else if (state === ' ') {
      checkPayload(at(vendor));
    } else {
      throw new Error(`${vendor} 工作树与已暂存的子模块版本不一致，请先检查 git submodule status。`);
    }
  } else {
    if (index) throw conflict(vendor);
    if (vendorEntry) {
      if (!entry(at(`${vendor}/.git`))?.isDirectory()
        || git(at(vendor), 'remote', 'get-url', 'origin') !== url
        || git(at(vendor), 'rev-parse', 'HEAD') !== pin
        || git(at(vendor), 'status', '--porcelain')) throw conflict(vendor);
      checkPayload(at(vendor));
    }
    const modulesFile = entry(at('.gitmodules'));
    if (modulesFile && !modulesFile.isFile()) throw conflict('.gitmodules');
    const status = git(root, '--no-optional-locks', 'status', '--porcelain', '--untracked-files=all', '--', '.gitmodules');
    if (status && status[1] !== ' ') throw new Error('.gitmodules 有未暂存的修改，请先处理，以免安装时一并暂存。');
    actions.push([`登记 Git 子模块 ${vendor} @ ${pin}`, () => addSubmodule(root, url, pin)]);
  }

  link(codexSkill, `${vendor}/${payload}`);
  if (linksTo(at('.claude/skills'), at('.agents/skills'))) {
    trackedPaths.add('.claude/skills');
  } else {
    directory('.claude/skills');
    link(claudeSkill, codexSkill);
  }

  file('AGENTS.md', (current, stat) => {
    const markers = current.split(/\r?\n/).filter(line => line === start || line === end);
    if (markers.length && !(markers.length === 2 && markers[0] === start && markers[1] === end)) {
      throw new Error('AGENTS.md 的笔记规则区块标记不完整，请先检查现有内容。');
    }
    const hasRules = markers.length > 0 || current.includes(`${codexSkill}/SKILL.md`);
    if (stat) warnings.push(hasRules ? '保留已有 AGENTS.md，已配置笔记规则。' : '保留已有 AGENTS.md 正文，接入时在末尾追加笔记规则。');
    if (current.includes('.agents/verify-notes.mjs')) warnings.push(`AGENTS.md 引用了旧校验入口。更新 Skill 后可改用 npx tsx ${verify}。`);
    return hasRules ? current : appendMarkdown(current, instructions);
  });
  if (linksTo(at('CLAUDE.md'), at('AGENTS.md'))) {
    trackedPaths.add('CLAUDE.md');
    warnings.push('保留已有 CLAUDE.md，它已链接到 AGENTS.md。');
  } else {
    file('CLAUDE.md', (current, stat) => {
      const imports = importsAgents(current);
      if (stat) warnings.push(imports ? '保留已有 CLAUDE.md，已导入 AGENTS.md。' : '保留已有 CLAUDE.md 正文，接入时在末尾追加 @AGENTS.md。');
      return imports ? current : appendMarkdown(current, '@AGENTS.md');
    });
  }
  if (entry(at('AGENTS.override.md'))) warnings.push('发现 AGENTS.override.md。Codex 会优先读取它，请确认其中有笔记规则。');

  directory(notes);
  let newClasses = 0;
  for (const lifecycle of lifecycles) {
    const parent = `${notes}/${lifecycle}`;
    directory(parent);
    for (const cls of classes) {
      const path = `${parent}/${cls}`;
      const stat = entry(at(path));
      if (stat && !stat.isDirectory()) throw conflict(path);
      if (!stat) newClasses++;
      trackedPaths.add(`${path}/2000-01-01-agent-note.md`);
    }
  }
  if (newClasses) {
    actions.push([`创建 ${newClasses} 个笔记分类目录`, () => {
      for (const lifecycle of lifecycles) {
        for (const cls of classes) mkdirSync(at(`${notes}/${lifecycle}/${cls}`), { recursive: true });
      }
    }]);
  }
  trackedPaths.add(`${notes}/archived/manifest.json`);

  if (!options['no-github-actions']) {
    directory('.github');
    directory('.github/workflows');
    file(workflow, (current, stat) => {
      if (stat) {
        warnings.push(`保留已有工作流 ${workflow}。`);
        return current;
      }
      return readFileSync(join(sourceRoot, payload, 'templates/verify-notes.yml'), 'utf8');
    });
  }

  const ignored = command(root, 'git', ['check-ignore', '-v', '--', ...trackedPaths]);
  if (ignored.status !== 0 && ignored.status !== 1) throw new Error(ignored.stderr.trim());
  const ignoredRules = ignored.stdout.trimEnd().split('\n').filter(line => line && !/:!.*\t/.test(line));
  if (ignoredRules.length) throw new Error(`以下安装路径或笔记路径被 Git 忽略，请调整对应规则后重试：\n${ignoredRules.join('\n')}`);
  return { actions, warnings };
}

function main() {
  const { values: options } = parseArgs({ options: {
    target: { type: 'string' }, source: { type: 'string' }, ref: { type: 'string' },
    'dry-run': { type: 'boolean' }, 'no-github-actions': { type: 'boolean' },
    'github-actions': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (options.help) {
    console.log(`node scripts/install-project.mjs [--target <Git 项目路径>] [--dry-run] [--no-github-actions]\n` +
      `                                [--source <Git URL>] [--ref <完整 commit SHA>]\n` +
      `默认目标为当前 Git 项目，上游为 ${sourceUrl}，初次接入固定到安装器 checkout 的 HEAD。`);
    return;
  }
  if (options['github-actions'] && options['no-github-actions']) throw new Error('请只指定一个 GitHub Actions 选项。');
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('需要 Node.js 20 或更新版本。');
  if (options.ref !== undefined && !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(options.ref)) {
    throw new Error('--ref 需要完整的 Git commit SHA。');
  }
  if (options.ref) options.ref = options.ref.toLowerCase();
  const target = resolve(options.target ?? '.');
  const project = command(target, 'git', ['rev-parse', '--show-toplevel']);
  if (project.status !== 0) throw new Error(`目标不是 Git 工作树：${target}。新项目请先运行 git init。`);
  const root = realpathSync(project.stdout.replace(/\r?\n$/, ''));
  if (root === realpathSync(sourceRoot)) throw new Error('请通过 --target 指定需要接入的宿主项目。');
  const symlinks = command(root, 'git', ['config', '--type=bool', '--get', 'core.symlinks']);
  if (symlinks.status === 0 && symlinks.stdout.trim() === 'false') throw new Error('目标仓库的 core.symlinks=false，无法在检出时恢复共享 Skill 链接。');
  if (symlinks.status !== 0 && symlinks.status !== 1) throw new Error(symlinks.stderr.trim());

  const dryRun = options['dry-run'];
  const lock = resolve(root, git(root, 'rev-parse', '--git-path', `${name}.install.lock`));
  if (!dryRun) {
    try {
      closeSync(openSync(lock, 'wx'));
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error(`安装锁已存在：${lock}。请确认没有安装正在运行，再移除残留的锁。`);
      throw error;
    }
  }
  try {
    const { actions, warnings } = plan(root, options);
    if (spawnSync('npx', ['--version']).status !== 0) {
      warnings.push('未找到 npx。可安装 npm/npx，或使用支持原生 TypeScript 的 Node.js 运行校验入口。');
    }
    for (const client of ['codex', 'claude']) {
      if (spawnSync(client, ['--version'], { timeout: 3000 }).error?.code === 'ENOENT') warnings.push(`PATH 中未找到 ${client}，项目入口仍会创建。`);
    }
    if (!dryRun && actions.length) checkSymlinks(root);
    console.log(`${dryRun ? '预览' : '安装'} ${root}`);
    for (const warning of warnings) console.warn(`提示：${warning}`);
    for (const [label, apply] of actions) {
      console.log(`  ${label}`);
      if (!dryRun) apply();
    }
    if (!actions.length) console.log('接入已就绪。');
    if (!dryRun) {
      if (entry(join(root, verify))?.isFile()) console.log(`在宿主仓库根目录运行 npx tsx ${verify} 校验笔记。`);
      else console.log('当前子模块版本使用独立校验脚本。在宿主仓库根目录运行 Skill 中列出的校验命令。');
      console.log('用 git status 检查生成的文件和子模块。');
    }
  } finally {
    if (!dryRun) rmSync(lock);
  }
}

try {
  main();
} catch (error) {
  console.error(`安装失败：${error.message}`);
  process.exitCode = 1;
}
