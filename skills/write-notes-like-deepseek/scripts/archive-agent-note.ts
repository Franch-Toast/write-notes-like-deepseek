/**
 * CLI tool to archive an implemented Agent Note with frozen manifest sealing.
 * Usage: npx tsx <skill-dir>/scripts/archive-agent-note.ts .agents/notes/implemented/<class>/<filename>.md [--superseded-by <new-note-path>]
 * --superseded-by writes a relative link into the NEW note, never into the archived file.
 * Every check runs before the first write; writes happen under the archive lock in the order
 * archived file -> manifest -> remove source -> successor link.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { agentNoteRoot, AGENT_NOTE_CLASSES, markdownLinks, sealOf, walkAgentNoteTree, withArchiveLock } from "./agent-note-tree.ts";
import { checkNoteFormat } from "./verify-agent-note-format.ts";

const fatal = (msg: string): never => {
  console.error(`Error: ${msg}`);
  process.exit(1);
};

const args = process.argv.slice(2);
const targetArg = args[0];
const supersededByArgIdx = args.indexOf("--superseded-by");
const supersededByArg = supersededByArgIdx !== -1 ? args[supersededByArgIdx + 1] : undefined;
if (supersededByArgIdx !== -1 && !supersededByArg) {
  console.error("Error: --superseded-by requires a note path");
  process.exit(1);
}
if (!targetArg) {
  console.error("Usage: npx tsx <skill-dir>/scripts/archive-agent-note.ts <path-to-note> [--superseded-by <new-note-path>]");
  process.exit(1);
}

let successorPath: string | undefined;
if (supersededByArg) {
  successorPath = resolve(process.cwd(), supersededByArg);
  if (!existsSync(successorPath)) {
    console.error(`Error: --superseded-by target not found at ${successorPath}`);
    process.exit(1);
  }
}

const targetPath = resolve(process.cwd(), targetArg);
if (!existsSync(targetPath)) {
  console.error(`Error: target note not found at ${targetPath}`);
  process.exit(1);
}

const relToRoot = relative(agentNoteRoot, targetPath).replace(/\\/g, "/");
const segs = relToRoot.split("/");

if (segs[0] !== "implemented" || segs.length !== 3) {
  console.error(`Error: only notes in .agents/notes/implemented/<class>/ can be archived (got: ${relToRoot})`);
  process.exit(1);
}

const [, cls, filename] = segs;
if (!AGENT_NOTE_CLASSES.includes(cls as any)) fatal(`unknown class "${cls}"`);
if (filename.endsWith(".zh.md")) fatal("legacy .zh.md notes cannot be archived; archive one canonical .md note");
if (!/^\d{4}-\d{2}-\d{2}-.+\.md$/.test(filename)) fatal("filename must be yyyy-mm-dd-topic.md");

// 1. Preflight: nothing is written until every check below passes.
const raw = readFileSync(targetPath, "utf8");
const formatErrors = checkNoteFormat(raw, { lifecycle: "implemented", date: filename.slice(0, 10) });
if (formatErrors.length) fatal(`${relToRoot} must pass the implemented format check first:\n  - ${formatErrors.join("\n  - ")}`);

// Local calendar date, not UTC — toISOString() would roll the archived stamp
// back one day for evening runs east of the prime meridian.
const nowLocal = new Date();
const pad2 = (n: number) => String(n).padStart(2, "0");
const today = `${nowLocal.getFullYear()}-${pad2(nowLocal.getMonth() + 1)}-${pad2(nowLocal.getDate())}`;
// DSH contract: `Archived:` sits immediately below `Status:` (L3/L4). Insert at that
// fixed position, keeping the note's own BOM and line ending.
const header = /^(?:[^\r\n]*(?:\r\n|\n|\r)){2}[^\r\n]*(\r\n|\n|\r)/.exec(raw)!;
const updatedContent = `${header[0]}Archived: ${today}${header[1]}${raw.slice(header[0].length)}`;
const oldTitle = raw.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)[0].replace(/^# Agent Note[:：] ?/, "").trim() || basename(filename, ".md");

let successorRel: string | undefined;
if (successorPath) {
  successorRel = relative(agentNoteRoot, successorPath).replace(/\\/g, "/");
  const successorSegs = successorRel.split("/");
  if (successorSegs.length !== 3 || !["proposed", "implemented", "rejected"].includes(successorSegs[0] ?? "")) {
    fatal(`--superseded-by target must be an active note in {lifecycle}/{class}/ (got: ${successorRel})`);
  }
  if (successorPath === targetPath) fatal("--superseded-by must point to a different note than the one being archived");
}

const archivedDir = join(agentNoteRoot, "archived", cls);
const archivedPath = join(archivedDir, filename);
const newArchivedRel = `archived/${cls}/${filename}`;
const manifestPath = join(agentNoteRoot, "archived", "manifest.json");

// Inside the lock, throw instead of process.exit so the lock is always released.
const abort = (msg: string): never => {
  throw new Error(msg);
};
const archive = () => {
  if (existsSync(archivedPath)) abort(`target archived note already exists at ${archivedPath}; resolve the name collision manually`);

  // An unreadable manifest is an error, never a reason to start a fresh one.
  let files: Record<string, string> = {};
  if (existsSync(manifestPath)) {
    let manifest: any;
    try {
      manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      abort("archived/manifest.json is not valid JSON; restore it (e.g. from git) before archiving");
    }
    if (manifest?.version !== 1 || !manifest.files || typeof manifest.files !== "object" || Array.isArray(manifest.files)) {
      abort('archived/manifest.json must be { "version": 1, "files": { ... } }; restore it before archiving');
    }
    files = manifest.files;
  }

  // 2. Write the archived copy, then seal it, then remove the source.
  mkdirSync(archivedDir, { recursive: true });
  writeFileSync(archivedPath, updatedContent, "utf8");
  const seal = sealOf(updatedContent);
  files[newArchivedRel] = seal;
  const sortedFiles = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(manifestPath, JSON.stringify({ version: 1, files: sortedFiles }, null, 2) + "\n", "utf8");
  rmSync(targetPath);
  console.log(`Moved: ${relToRoot} -> ${newArchivedRel}`);
  console.log(`Sealed in archived/manifest.json with hash ${seal.slice(0, 16)}...`);

  // 3. Successor link last: it is the only optional step.
  if (successorPath && successorRel) {
    const relLink = relative(dirname(successorPath), archivedPath).replace(/\\/g, "/");
    const newRaw = readFileSync(successorPath, "utf8");
    if (!newRaw.includes(newArchivedRel) && !newRaw.includes(relLink)) {
      const eol = /\r\n|\n|\r/.exec(newRaw)?.[0] ?? "\n";
      writeFileSync(successorPath, `${newRaw.replace(/\s*$/, "")}${eol}${eol}[历史快照：${oldTitle}](${relLink})${eol}`, "utf8");
      console.log(`Linked from ${successorRel}: [历史快照：${oldTitle}](${relLink})`);
    }
  }
};
try {
  withArchiveLock(archive);
} catch (e) {
  fatal((e as Error).message);
}

// 4. Report inbound links in active notes (same link rules as the tree check)
const inboundFound: string[] = [];
for (const note of walkAgentNoteTree().notes) {
  const noteFullPath = resolve(agentNoteRoot, note.rel);
  const linked = markdownLinks(readFileSync(noteFullPath, "utf8")).some((href) => {
    const fileTarget = href.split("#")[0];
    return fileTarget && !/^[a-z][a-z\d+.-]*:/i.test(fileTarget) && resolve(dirname(noteFullPath), fileTarget) === targetPath;
  });
  if (linked) inboundFound.push(note.rel);
}

if (inboundFound.length > 0) {
  console.log("\n[Notice] The following active notes link to the archived note:");
  for (const rel of inboundFound) {
    console.log(`  - ${rel}`);
  }
  console.log("Please review and update their relative markdown links if necessary.");
} else {
  console.log("\nNo active notes link to this archived note.");
}
