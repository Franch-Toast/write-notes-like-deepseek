/**
 * Verify frozen archived Agent Notes: exact head layout, manifest.json seals,
 * append-only extension vs a git baseline (skipped gracefully without git).
 * Usage:
 *   npx tsx <skill-dir>/scripts/verify-archived-agent-notes.ts          # verify only
 *   npx tsx <skill-dir>/scripts/verify-archived-agent-notes.ts --write  # verify, then seal unsealed files
 * Env: AGENT_NOTE_ARCHIVE_BASE_REF (default HEAD) — git ref the manifest is compared against.
 *      An explicit ref that does not resolve to a commit is an error, never "no history".
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { agentNoteRoot, AGENT_NOTE_CLASSES, IMPLEMENTED_STATUS, sealOf, withArchiveLock } from "./agent-note-tree.ts";

const isWrite = process.argv.includes("--write");
const errors: string[] = [];
const warnings: string[] = [];
const fail = (msg: string) => { errors.push(msg); };

// --- collect archived files (.zh.md is rejected: it would be sealed but never verified)
const archivedDir = join(agentNoteRoot, "archived");
const files: string[] = [];
function scan(dir: string) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) scan(full);
    else if (entry.isFile() && entry.name.endsWith(".md")) {
      const rel = relative(archivedDir, full).split("\\").join("/");
      if (rel === "AGENTS.md") continue;
      const [cls, base, extra] = rel.split("/");
      if (entry.name.endsWith(".zh.md")) fail(`archived/${rel} — .zh.md is not supported in archived/; archive one canonical .md note`);
      else if (extra !== undefined || !base || !(AGENT_NOTE_CLASSES as readonly string[]).includes(cls)) fail(`archived/${rel} — expected archived/{class}/file.md`);
      else if (!/^\d{4}-\d{2}-\d{2}-.+\.md$/.test(base)) fail(`archived/${rel} — filename must be yyyy-mm-dd-topic.md`);
      else files.push(rel);
    }
  }
}
if (existsSync(archivedDir)) scan(archivedDir);

// --- head layout: L1 title / L2 blank / L3 Status / L4 Archived / L5 blank
const TITLE_RE = /^# Agent Note[:：] ?\S/;
const ARCHIVED_RE = /^Archived: \d{4}-\d{2}-\d{2}$/;
for (const rel of files) {
  const lines = readFileSync(join(archivedDir, rel), "utf8").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  if (!TITLE_RE.test(lines[0] ?? "")) fail(`${rel} — line 1 must be \`# Agent Note: <title>\``);
  if (lines[1] !== "") fail(`${rel} — line 2 must be blank`);
  if (!IMPLEMENTED_STATUS.test(lines[2] ?? "")) fail(`${rel} — line 3 must be \`Status: implemented\``);
  if (!ARCHIVED_RE.test(lines[3] ?? "")) fail(`${rel} — line 4 must be \`Archived: YYYY-MM-DD\` immediately below Status`);
  if (lines[4] !== "") fail(`${rel} — line 5 must be blank after Archived`);
}

// --- manifest seals
const manifestPath = join(archivedDir, "manifest.json");
interface Manifest { version: 1; files: Record<string, string>; }
let manifest: Manifest = { version: 1, files: {} };

/** Parse and validate manifest structure; returns null (with an error recorded) when unusable. */
function parseManifest(raw: string, label: string): Manifest | null {
  let data: any;
  try {
    data = JSON.parse(raw);
  } catch {
    fail(`${label} is not valid JSON`);
    return null;
  }
  if (data?.version !== 1 || !data.files || typeof data.files !== "object" || Array.isArray(data.files)) {
    fail(`${label} must be { "version": 1, "files": { ... } }`);
    return null;
  }
  for (const [key, seal] of Object.entries(data.files)) {
    if (typeof seal !== "string" || !/^sha256:[0-9a-f]{64}$/.test(seal)) fail(`${label}: ${key} — invalid seal value`);
  }
  return data as Manifest;
}

if (existsSync(manifestPath)) {
  manifest = parseManifest(readFileSync(manifestPath, "utf8"), "archived/manifest.json") ?? manifest;
} else if (files.length > 0 && !isWrite) {
  fail("archived/manifest.json missing — run with --write to seal existing archived notes");
}

const sealFile = (relFromRoot: string) => sealOf(readFileSync(join(agentNoteRoot, relFromRoot), "utf8"));

for (const rel of files) {
  const key = `archived/${rel}`;
  const entry = manifest.files[key];
  if (!entry) {
    if (isWrite) {
      manifest.files[key] = sealFile(key);
    } else {
      fail(`${key} — missing seal in manifest.json (run with --write)`);
    }
  } else if (entry !== sealFile(key)) {
    fail(`${key} — seal mismatch: archived note was modified after sealing (frozen notes must never change)`);
  }
}
const archivedKeys = new Set(files.map((rel) => `archived/${rel}`));
for (const key of Object.keys(manifest.files)) {
  if (!archivedKeys.has(key)) fail(`${key} — sealed entry has no matching archived/{class}/file.md on disk`);
}

// --- append-only vs git baseline (skipped only when no git / no commit and no explicit ref)
const git = (args: string[], cwd: string) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
const explicitRef = process.env.AGENT_NOTE_ARCHIVE_BASE_REF;
const repoRoot = (() => {
  try {
    return git(["rev-parse", "--show-toplevel"], existsSync(agentNoteRoot) ? agentNoteRoot : process.cwd());
  } catch {
    return null;
  }
})();
const baseRef = explicitRef || "HEAD";
const baseCommit = (() => {
  if (!repoRoot) return null;
  try {
    return git(["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], repoRoot);
  } catch {
    return null;
  }
})();
if (explicitRef !== undefined && !baseCommit) {
  fail(`AGENT_NOTE_ARCHIVE_BASE_REF=${JSON.stringify(explicitRef)} does not resolve to a commit${repoRoot ? "" : " (not a git repository)"}`);
} else if (!repoRoot) {
  warnings.push("not a git repository — append-only check skipped (seal hashes still verified against disk)");
} else if (!baseCommit) {
  warnings.push("no HEAD commit yet — append-only check skipped (seal hashes still verified against disk)");
} else {
  const manifestRel = relative(repoRoot, manifestPath).split("\\").join("/");
  let baselineRaw: string | null = null;
  try {
    baselineRaw = git(["show", `${baseCommit}:${manifestRel}`], repoRoot);
  } catch {
    // Valid commit without a manifest: zero prior seals.
  }
  const baseline = baselineRaw === null ? null : parseManifest(baselineRaw, `archived/manifest.json at ${baseRef}`);
  for (const [key, seal] of Object.entries(baseline?.files ?? {})) {
    if (manifest.files[key] !== seal) {
      fail(`${key} — seal changed/removed relative to ${baseRef}; archived seals are append-only`);
    }
  }
}

if (errors.length) {
  for (const e of errors) console.error(`archived: ${e}`);
  process.exit(1);
}

if (isWrite && files.length > 0) {
  const sorted = Object.fromEntries(Object.entries(manifest.files).sort(([a], [b]) => a.localeCompare(b)));
  withArchiveLock(() => writeFileSync(manifestPath, JSON.stringify({ version: 1, files: sorted }, null, 2) + "\n", "utf8"));
}

for (const w of warnings) console.warn(`warning: ${w}`);
console.log(`ok: ${files.length} archived note(s) verified, ${Object.keys(manifest.files).length} seal(s) in manifest`);
