/**
 * Shared baseline persistence and strict bidirectional ratchet comparison for per-file count gates.
 *
 * Each baseline stores `{ "countsByFile": { "<repo-relative-path>": <positive-integer> } }` with
 * deterministic ASCII key sorting. Check mode rejects both increases (new debt) and decreases
 * (stale high watermarks that would otherwise leave reusable slack). Per-file counts still allow
 * replacing one occurrence with another inside the same file.
 */
import { assertNoDuplicateJsonObjectKeys } from '../json_duplicate_keys.ts';

/** Serialized per-file count baseline document. */
interface CountBaseline {
  readonly countsByFile: Readonly<Record<string, number>>;
}

/** One file whose observed count differs from its baselined count. */
interface CountDrift {
  readonly filePath: string;
  readonly baselineCount: number;
  readonly actualCount: number;
}

/** Result of evaluating observed per-file counts against a committed baseline. */
interface CountRatchetResult {
  readonly passed: boolean;
  readonly increases: readonly CountDrift[];
  readonly decreases: readonly CountDrift[];
  readonly outOfScopeFiles: readonly string[];
  readonly failures: readonly string[];
}

/** Guidance strings rendered when a count ratchet fails. */
interface CountRatchetMessages {
  readonly baselineLabel: string;
  readonly increaseGuidance: string;
  readonly updateTaskCommand: string;
  readonly extraContext?: string;
}

/** Summary of how a baseline update changes the persisted counts. */
interface BaselineUpdateSummary {
  readonly increases: readonly CountDrift[];
  readonly decreases: readonly CountDrift[];
  readonly removedFiles: readonly string[];
}

const SKIPPED_DIRECTORY_NAMES = new Set(['.deno', '.git', 'dist', 'node_modules', 'npm']);

/** Compares ASCII strings deterministically without locale dependence. */
function compareAscii(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * Encodes a canonical repo-relative filesystem path as a `file://` URL under `repoRootUrl`,
 * escaping every path segment so characters such as `#`, `?`, `%`, or spaces are preserved
 * literally rather than interpreted as URL fragments or queries.
 */
export function encodeRelativePathToUrl(
  repoRootUrl: URL,
  relativePath: string,
  { trailingSlash = false }: { readonly trailingSlash?: boolean } = {},
): URL {
  const normalizedRootUrl = repoRootUrl.href.endsWith('/')
    ? repoRootUrl
    : new URL(`${repoRootUrl.href}/`);
  const encoded = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return new URL(trailingSlash ? `${encoded}/` : encoded, normalizedRootUrl);
}

/**
 * Recursively lists `.ts` files under `roots` relative to `repoRootUrl`, sorted in ASCII order and
 * skipping symlinks and generated directories.
 */
export function listTypeScriptFiles(
  repoRootUrl: URL,
  roots: readonly string[],
): string[] {
  const files: string[] = [];

  function walk(relativeDir: string): void {
    const dirUrl = encodeRelativePathToUrl(repoRootUrl, relativeDir, { trailingSlash: true });
    const entries: Deno.DirEntry[] = [];
    for (const entry of Deno.readDirSync(dirUrl)) {
      entries.push(entry);
    }
    entries.sort((left, right) => compareAscii(left.name, right.name));
    for (const entry of entries) {
      if (entry.isSymlink) continue;
      const entryPath = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory) {
        if (SKIPPED_DIRECTORY_NAMES.has(entry.name)) continue;
        walk(entryPath);
      } else if (entry.isFile && entry.name.endsWith('.ts')) {
        files.push(entryPath);
      }
    }
  }

  for (const root of roots) {
    const trimmed = root.replace(/\/+$/, '');
    walk(trimmed);
  }
  return files.sort(compareAscii);
}

/**
 * Validates and parses a per-file count baseline JSON document against the scanned file set.
 *
 * Rejects invalid JSON, duplicate keys (including Unicode escapes), unexpected root shapes (such
 * as bare `{}`), non-canonical paths, non-positive or non-integer counts, and stale or out-of-scope
 * file paths. An empty `{ "countsByFile": {} }` document is valid when no debt remains.
 */
export function parseCountBaseline(
  text: string,
  scannedFiles: ReadonlySet<string>,
  sourceName: string,
  baselineLabel: string,
  updateTaskCommand?: string,
): ReadonlyMap<string, number> {
  const parsed = parseCountBaselineRaw(text, sourceName, baselineLabel);
  for (const filePath of parsed.keys()) {
    if (!scannedFiles.has(filePath)) {
      const refreshHint = updateTaskCommand === undefined
        ? ''
        : `; refresh the baseline locally with \`${updateTaskCommand}\``;
      throw new Error(
        `${baselineLabel} ${sourceName} lists stale or out-of-scope file ${filePath}${refreshHint}`,
      );
    }
  }
  return parsed;
}

/**
 * Parses a baseline document structurally without requiring every listed file to still exist, used
 * only by baseline update mode to compare previous entries against the newly scanned counts.
 */
export function parseCountBaselineRaw(
  text: string,
  sourceName: string,
  baselineLabel: string,
): ReadonlyMap<string, number> {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${baselineLabel} ${sourceName} is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  assertNoDuplicateJsonObjectKeys(text, `${baselineLabel} ${sourceName}`);
  if (!isPlainRecord(raw)) {
    throw new Error(`${baselineLabel} ${sourceName} must be a JSON object`);
  }
  const rootEntries = Object.entries(raw);
  const firstRootEntry = rootEntries[0];
  if (
    rootEntries.length !== 1 || firstRootEntry === undefined || firstRootEntry[0] !== 'countsByFile'
  ) {
    throw new Error(
      `${baselineLabel} ${sourceName} has an invalid shape: expected only "countsByFile"`,
    );
  }
  const rawCounts = firstRootEntry[1];
  if (!isPlainRecord(rawCounts)) {
    throw new Error(
      `${baselineLabel} ${sourceName} has an invalid shape: "countsByFile" must be an object`,
    );
  }
  const parsed = new Map<string, number>();
  for (const [filePath, count] of Object.entries(rawCounts)) {
    if (!isCanonicalRepoRelativePath(filePath)) {
      throw new Error(
        `${baselineLabel} ${sourceName} lists non-canonical path ${JSON.stringify(filePath)}`,
      );
    }
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 1) {
      throw new Error(
        `${baselineLabel} ${sourceName} has invalid count ${
          JSON.stringify(count)
        } for ${filePath}; expected a positive safe integer`,
      );
    }
    parsed.set(filePath, count);
  }
  return parsed;
}

/** Builds a deterministic baseline containing only files with a positive count. */
export function buildCountBaseline(countsByFile: ReadonlyMap<string, number>): CountBaseline {
  const sortedPaths = [...countsByFile.keys()].sort(compareAscii);
  const serialized: Record<string, number> = {};
  for (const filePath of sortedPaths) {
    const count = countsByFile.get(filePath);
    if (count === undefined || count <= 0) continue;
    serialized[filePath] = count;
  }
  return { countsByFile: serialized };
}

/** Serializes a count baseline to formatted JSON ending with a newline. */
export function serializeCountBaseline(baseline: CountBaseline): string {
  return `${JSON.stringify(baseline, null, 2)}\n`;
}

/** Summarizes total occurrences across a baseline or count map. */
export function sumCounts(countsByFile: ReadonlyMap<string, number>): number {
  let total = 0;
  for (const count of countsByFile.values()) {
    total += count;
  }
  return total;
}

/**
 * Evaluates observed per-file counts against `baselineCountsByFile` over `scannedFiles`.
 *
 * Fails on out-of-scope observations, any count increase (including new files), and any count
 * decrease (so debt reductions must tighten the baseline rather than leaving reusable slack).
 */
export function evaluateCountRatchet(
  actualCountsByFile: ReadonlyMap<string, number>,
  baselineCountsByFile: ReadonlyMap<string, number>,
  scannedFiles: ReadonlySet<string>,
  messages: CountRatchetMessages,
): CountRatchetResult {
  const { increases, decreases, staleBaselineFiles, outOfScopeActualFiles } = diffCountsByFile(
    baselineCountsByFile,
    actualCountsByFile,
    scannedFiles,
  );
  const outOfScopeFiles = [...new Set([...outOfScopeActualFiles, ...staleBaselineFiles])].sort(
    compareAscii,
  );

  const failures: string[] = [];
  if (outOfScopeFiles.length > 0) {
    failures.push(
      `${messages.baselineLabel} encountered out-of-scope or stale path(s): ${
        outOfScopeFiles.join(', ')
      }`,
      `If files were removed or renamed, refresh the baseline locally with \`${messages.updateTaskCommand}\` and review the diff.`,
    );
  }
  if (increases.length > 0) {
    failures.push(
      `${messages.baselineLabel} regressed in ${increases.length} file(s):`,
      ...increases.map(({ filePath, baselineCount, actualCount }) =>
        `  - ${filePath}: baseline ${baselineCount} -> actual ${actualCount} (+${
          actualCount - baselineCount
        })`
      ),
      `Remediation: ${messages.increaseGuidance}`,
    );
  }
  if (decreases.length > 0) {
    failures.push(
      `${messages.baselineLabel} improved in ${decreases.length} file(s) and must be tightened so debt cannot silently return:`,
      ...decreases.map(({ filePath, baselineCount, actualCount }) =>
        `  - ${filePath}: baseline ${baselineCount} -> actual ${actualCount} (-${
          baselineCount - actualCount
        })`
      ),
      `Refresh the committed baseline locally with \`${messages.updateTaskCommand}\` and review the diff.`,
    );
  }
  if (failures.length > 0 && messages.extraContext !== undefined) {
    failures.push(messages.extraContext);
  }

  return {
    passed: failures.length === 0,
    increases,
    decreases,
    outOfScopeFiles,
    failures,
  };
}

/** Computes increases, decreases, and removed files between a previous baseline and new counts. */
export function summarizeBaselineUpdate(
  previousBaseline: ReadonlyMap<string, number>,
  nextCountsByFile: ReadonlyMap<string, number>,
  scannedFiles: ReadonlySet<string>,
): BaselineUpdateSummary {
  const { increases, decreases, staleBaselineFiles } = diffCountsByFile(
    previousBaseline,
    nextCountsByFile,
    scannedFiles,
  );
  return { increases, decreases, removedFiles: staleBaselineFiles };
}

function diffCountsByFile(
  baselineCountsByFile: ReadonlyMap<string, number>,
  actualCountsByFile: ReadonlyMap<string, number>,
  scannedFiles: ReadonlySet<string>,
): {
  readonly increases: readonly CountDrift[];
  readonly decreases: readonly CountDrift[];
  readonly staleBaselineFiles: readonly string[];
  readonly outOfScopeActualFiles: readonly string[];
} {
  const outOfScopeActualFiles = [...actualCountsByFile.keys()]
    .filter((filePath) => !scannedFiles.has(filePath))
    .sort(compareAscii);
  const staleBaselineFiles = [...baselineCountsByFile.keys()]
    .filter((filePath) => !scannedFiles.has(filePath))
    .sort(compareAscii);

  const increases: CountDrift[] = [];
  const decreases: CountDrift[] = [];
  for (const filePath of [...scannedFiles].sort(compareAscii)) {
    const baselineCount = baselineCountsByFile.get(filePath) ?? 0;
    const actualCount = actualCountsByFile.get(filePath) ?? 0;
    if (actualCount > baselineCount) {
      increases.push({ filePath, baselineCount, actualCount });
    } else if (actualCount < baselineCount) {
      decreases.push({ filePath, baselineCount, actualCount });
    }
  }
  return { increases, decreases, staleBaselineFiles, outOfScopeActualFiles };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCanonicalRepoRelativePath(filePath: string): boolean {
  if (
    filePath.length === 0 ||
    filePath.startsWith('/') ||
    filePath.endsWith('/') ||
    filePath.includes('\\') ||
    filePath.includes('\0')
  ) {
    return false;
  }
  const segments = filePath.split('/');
  return segments.every((segment) => segment.length > 0 && segment !== '.' && segment !== '..');
}
