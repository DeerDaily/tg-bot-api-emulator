/**
 * Ratchet gate for TypeScript's `noUncheckedIndexedAccess` compiler option across `src/`, `tests/`,
 * `clients/`, and `docs/clients/`.
 *
 * Runs `deno check` with a sibling temporary config that enables `noUncheckedIndexedAccess: true`
 * on top of `deno.json`, verifies via a known-bad smoke fixture outside the four scanned roots that
 * the flag is actively enforced, parses primary diagnostic locations strictly (failing closed on
 * partial parses, summary mismatches, signals, or infrastructure errors), and compares per-file
 * counts against `tests/support/ratchets/indexed_access_baseline.json`.
 *
 * Usage:
 * - Check: `deno task indexed-access:check`
 * - Update baseline locally: `deno task indexed-access:update-baseline`
 */
import {
  buildCountBaseline,
  evaluateCountRatchet,
  listTypeScriptFiles,
  parseCountBaseline,
  parseCountBaselineRaw,
  serializeCountBaseline,
  sumCounts,
  summarizeBaselineUpdate,
} from './count_baseline.ts';

/** Source roots checked under `noUncheckedIndexedAccess`, matching `deno task check`. */
export const INDEXED_ACCESS_SCAN_ROOTS = ['src', 'tests', 'clients', 'docs/clients'] as const;

const DENO_IMPORT_ALLOWLIST = 'cdn.jsdelivr.net,cdn.skypack.dev,jsr.io';
const REPO_ROOT_URL = new URL('../../../', import.meta.url);
const DEFAULT_BASELINE_URL = new URL('./indexed_access_baseline.json', import.meta.url);

const INDEXED_ACCESS_BASELINE_LABEL = 'noUncheckedIndexedAccess baseline';
const INDEXED_ACCESS_UPDATE_TASK = 'deno task indexed-access:update-baseline';
const INDEXED_ACCESS_INCREASE_GUIDANCE =
  'Guard indexed lookups explicitly (for example, read the element once and narrow `undefined`, or use an explicit invariant helper) instead of assuming index presence or adding `!` non-null assertions. Note that bare `.at()` or destructuring does not prove presence without narrowing.';

const ANSI_ESCAPE_PATTERN = new RegExp(`${String.fromCharCode(0x1b)}\\[[0-9;]*m`, 'g');
const DIAGNOSTIC_HEADER_PATTERN = /^TS(\d+) \[ERROR\]:/;
const PRIMARY_LOCATION_PATTERN = /^ {4}at (file:\/\/.+):(\d+):(\d+)$/;
const SUMMARY_LINE_PATTERN = /^Found (\d+) errors?\.$/;
const EXPECTED_TYPECHECK_FAILURE_LINE = 'error: Type checking failed.';

/** One primary TypeScript diagnostic parsed from `deno check` output. */
export interface ParsedTypeScriptDiagnostic {
  readonly code: string;
  readonly filePath: string;
  readonly line: number;
  readonly column: number;
}

/** Parsed result of a `deno check` invocation under `noUncheckedIndexedAccess`. */
export interface ParsedDenoCheckOutput {
  readonly diagnostics: readonly ParsedTypeScriptDiagnostic[];
  readonly countsByFile: ReadonlyMap<string, number>;
}

/**
 * Parses `deno check` output into primary diagnostics and per-file counts, failing closed on any
 * malformed diagnostic block, missing or ambiguous primary location, mismatched summary total,
 * unexpected `error:` line, or file path outside `repoRootUrl` / `allowedFiles`.
 */
export function parseDenoCheckDiagnostics(
  rawOutput: string,
  repoRootUrl: URL,
  allowedFiles: ReadonlySet<string> | undefined,
  { allowExternalFilePath }: { readonly allowExternalFilePath?: string } = {},
): ParsedDenoCheckOutput {
  const normalized = rawOutput.replace(/\r\n?/g, '\n').replace(ANSI_ESCAPE_PATTERN, '');
  const lines = normalized.split('\n');
  const rootPath = normalizeDirectoryPath(decodeFileUrlPath(normalizeDirUrl(repoRootUrl)));

  const diagnostics: ParsedTypeScriptDiagnostic[] = [];
  const countsByFile = new Map<string, number>();

  let summaryCount: number | undefined;
  let currentHeader: { readonly code: string; readonly lineNumber: number } | undefined;
  let currentPrimaryLocations: {
    readonly fileUrl: string;
    readonly line: number;
    readonly column: number;
  }[] = [];

  const flushCurrentBlock = (): void => {
    if (currentHeader === undefined) return;
    if (currentPrimaryLocations.length !== 1) {
      throw buildParseError(
        `Expected exactly 1 primary location for TS${currentHeader.code} at output line ${currentHeader.lineNumber}, found ${currentPrimaryLocations.length}`,
        normalized,
      );
    }
    const primary = currentPrimaryLocations[0];
    if (primary === undefined) {
      throw buildParseError('Unexpected empty primary location list', normalized);
    }
    const resolvedPath = resolveDiagnosticFilePath(
      primary.fileUrl,
      rootPath,
      allowedFiles,
      allowExternalFilePath,
      normalized,
    );
    diagnostics.push({
      code: currentHeader.code,
      filePath: resolvedPath,
      line: primary.line,
      column: primary.column,
    });
    countsByFile.set(resolvedPath, (countsByFile.get(resolvedPath) ?? 0) + 1);
    currentHeader = undefined;
    currentPrimaryLocations = [];
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    const headerMatch = DIAGNOSTIC_HEADER_PATTERN.exec(line);
    if (headerMatch !== null) {
      flushCurrentBlock();
      const code = headerMatch[1];
      if (code === undefined) {
        throw buildParseError(`Missing error code at output line ${index + 1}`, normalized);
      }
      currentHeader = { code, lineNumber: index + 1 };
      currentPrimaryLocations = [];
      continue;
    }

    const summaryMatch = SUMMARY_LINE_PATTERN.exec(line);
    if (summaryMatch !== null) {
      flushCurrentBlock();
      if (summaryCount !== undefined) {
        throw buildParseError(
          `Found duplicate diagnostic summary line at output line ${index + 1}`,
          normalized,
        );
      }
      const parsedTotal = Number(summaryMatch[1]);
      if (!Number.isSafeInteger(parsedTotal) || parsedTotal < 1) {
        throw buildParseError(
          `Invalid diagnostic summary count "${summaryMatch[1]}" at output line ${index + 1}`,
          normalized,
        );
      }
      summaryCount = parsedTotal;
      continue;
    }

    if (line.startsWith('error:')) {
      flushCurrentBlock();
      if (line.trim() !== EXPECTED_TYPECHECK_FAILURE_LINE) {
        throw buildParseError(
          `Unexpected Deno error line: ${JSON.stringify(line)}`,
          normalized,
        );
      }
      continue;
    }

    if (currentHeader !== undefined) {
      const locationMatch = PRIMARY_LOCATION_PATTERN.exec(line);
      if (locationMatch !== null) {
        const fileUrl = locationMatch[1];
        const lineNum = Number(locationMatch[2]);
        const colNum = Number(locationMatch[3]);
        if (
          fileUrl === undefined ||
          !Number.isSafeInteger(lineNum) ||
          !Number.isSafeInteger(colNum)
        ) {
          throw buildParseError(
            `Malformed primary location at output line ${index + 1}: ${line}`,
            normalized,
          );
        }
        currentPrimaryLocations.push({ fileUrl, line: lineNum, column: colNum });
      }
    }
  }

  flushCurrentBlock();

  if (summaryCount !== undefined && summaryCount !== diagnostics.length) {
    throw buildParseError(
      `Diagnostic summary reported ${summaryCount} errors, but parser found ${diagnostics.length} primary diagnostics`,
      normalized,
    );
  }
  if (summaryCount === undefined && diagnostics.length > 1) {
    throw buildParseError(
      `Expected a "Found N errors." summary line for ${diagnostics.length} diagnostics, but none was present`,
      normalized,
    );
  }

  return { diagnostics, countsByFile };
}

/**
 * Validates process termination state alongside parsed diagnostics, failing closed on OS signals,
 * nonzero exits without diagnostics, or zero exits with diagnostics.
 */
export function validateDenoCheckRun(
  result: {
    readonly code: number;
    readonly signal: Deno.Signal | null;
    readonly combinedOutput: string;
  },
  repoRootUrl: URL,
  allowedFiles: ReadonlySet<string> | undefined,
  options?: { readonly allowExternalFilePath?: string },
): ParsedDenoCheckOutput {
  if (result.signal !== null) {
    throw buildParseError(
      `deno check terminated by signal ${result.signal}`,
      result.combinedOutput,
    );
  }
  const parsed = parseDenoCheckDiagnostics(
    result.combinedOutput,
    repoRootUrl,
    allowedFiles,
    options,
  );
  if (result.code === 0) {
    if (parsed.diagnostics.length > 0) {
      throw buildParseError(
        `deno check exited 0 despite emitting ${parsed.diagnostics.length} diagnostics`,
        result.combinedOutput,
      );
    }
    return parsed;
  }
  if (parsed.diagnostics.length === 0) {
    throw buildParseError(
      `deno check exited with status ${result.code} but emitted no parseable TypeScript diagnostics`,
      result.combinedOutput,
    );
  }
  return parsed;
}

if (import.meta.main) {
  const args = Deno.args;
  const updateBaseline = args[0] === '--update-baseline';
  if (args.length !== (updateBaseline ? 1 : 0)) {
    console.error('Usage: indexed_access_ratchet.ts [--update-baseline]');
    Deno.exit(2);
  }

  try {
    runIndexedAccessRatchet({ updateBaseline });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error(formatToolchainContext());
    Deno.exit(1);
  }
}

function runIndexedAccessRatchet({ updateBaseline }: { readonly updateBaseline: boolean }): void {
  const repoRootPath = decodeFileUrlPath(normalizeDirUrl(REPO_ROOT_URL)).replace(/\/$/, '');
  const scannedFiles = new Set(listTypeScriptFiles(REPO_ROOT_URL, INDEXED_ACCESS_SCAN_ROOTS));
  const tempConfigPath = createTempIndexedAccessConfig(repoRootPath);

  try {
    verifyIndexedAccessSmokeFixture(repoRootPath, tempConfigPath);

    const checkRun = runDenoCheck(tempConfigPath, [...INDEXED_ACCESS_SCAN_ROOTS]);
    const parsed = validateDenoCheckRun(checkRun, REPO_ROOT_URL, scannedFiles);
    const totalDiagnostics = parsed.diagnostics.length;
    const totalFilesWithDebt = parsed.countsByFile.size;

    if (updateBaseline) {
      const previousBaseline = readExistingBaselineForUpdate(DEFAULT_BASELINE_URL);
      const summary = summarizeBaselineUpdate(
        previousBaseline,
        parsed.countsByFile,
        scannedFiles,
      );
      const nextBaseline = buildCountBaseline(parsed.countsByFile);
      Deno.writeTextFileSync(DEFAULT_BASELINE_URL, serializeCountBaseline(nextBaseline));
      console.log(
        `Updated noUncheckedIndexedAccess baseline: ${totalDiagnostics} primary diagnostics across ${totalFilesWithDebt} files (${scannedFiles.size} scanned).`,
      );
      if (summary.decreases.length > 0) {
        console.log(`Reduced debt in ${summary.decreases.length} file(s):`);
        for (const { filePath, baselineCount, actualCount } of summary.decreases) {
          console.log(`  - ${filePath}: ${baselineCount} -> ${actualCount}`);
        }
      }
      if (summary.removedFiles.length > 0) {
        console.log(`Pruned ${summary.removedFiles.length} removed file(s):`);
        for (const filePath of summary.removedFiles) {
          console.log(`  - ${filePath}`);
        }
      }
      if (summary.increases.length > 0) {
        console.warn(
          `WARNING: baseline update recorded INCREASES in ${summary.increases.length} file(s) — review carefully before committing:`,
        );
        for (const { filePath, baselineCount, actualCount } of summary.increases) {
          console.warn(
            `  - ${filePath}: ${baselineCount} -> ${actualCount} (+${actualCount - baselineCount})`,
          );
        }
      }
      return;
    }

    const baselineText = readBaselineTextOrThrow(DEFAULT_BASELINE_URL);
    const baseline = parseCountBaseline(
      baselineText,
      scannedFiles,
      DEFAULT_BASELINE_URL.pathname,
      INDEXED_ACCESS_BASELINE_LABEL,
    );
    const gate = evaluateCountRatchet(parsed.countsByFile, baseline, scannedFiles, {
      baselineLabel: INDEXED_ACCESS_BASELINE_LABEL,
      increaseGuidance: INDEXED_ACCESS_INCREASE_GUIDANCE,
      updateTaskCommand: INDEXED_ACCESS_UPDATE_TASK,
      extraContext:
        `Note: per-file counts allow replacing one diagnostic with another within the same file. ${formatToolchainContext()}`,
    });

    if (!gate.passed) {
      console.error('noUncheckedIndexedAccess ratchet check failed:\n');
      for (const failure of gate.failures) {
        console.error(failure);
      }
      Deno.exit(1);
    }

    console.log(
      `noUncheckedIndexedAccess ratchet passed: ${totalDiagnostics} primary diagnostics across ${totalFilesWithDebt} files (baseline ${
        sumCounts(baseline)
      }, ${scannedFiles.size} scanned).`,
    );
  } finally {
    safeRemoveFile(tempConfigPath);
  }
}

/**
 * Proves that the generated config and `deno check` invocation genuinely enforce
 * `noUncheckedIndexedAccess` by checking a known-bad one-line fixture outside the repository roots.
 */
function verifyIndexedAccessSmokeFixture(repoRootPath: string, tempConfigPath: string): void {
  const smokeFilePath = Deno.makeTempFileSync({
    dir: repoRootPath,
    prefix: '.deno-indexed-access-smoke-',
    suffix: '.ts',
  });
  try {
    Deno.writeTextFileSync(
      smokeFilePath,
      [
        "const values: readonly string[] = ['ok'];",
        'const first: string = values[0];',
        'void first;',
        '',
      ].join('\n'),
    );
    const smokeRun = runDenoCheck(tempConfigPath, [smokeFilePath]);
    const parsed = validateDenoCheckRun(smokeRun, REPO_ROOT_URL, undefined, {
      allowExternalFilePath: normalizeFilePath(smokeFilePath),
    });
    const diagnostic = parsed.diagnostics[0];
    if (
      parsed.diagnostics.length !== 1 ||
      diagnostic === undefined ||
      diagnostic.code !== '2322' ||
      diagnostic.line !== 2
    ) {
      throw new Error(
        `noUncheckedIndexedAccess smoke check failed: expected 1 TS2322 diagnostic at line 2 of ${smokeFilePath}, received ${
          JSON.stringify(parsed.diagnostics)
        }`,
      );
    }
  } finally {
    safeRemoveFile(smokeFilePath);
  }
}

function createTempIndexedAccessConfig(repoRootPath: string): string {
  const denoConfigUrl = new URL('./deno.json', normalizeDirUrl(REPO_ROOT_URL));
  const rawConfig: unknown = JSON.parse(Deno.readTextFileSync(denoConfigUrl));
  if (typeof rawConfig !== 'object' || rawConfig === null || Array.isArray(rawConfig)) {
    throw new Error('Expected deno.json to be a JSON object');
  }
  const configRecord = rawConfig as Record<string, unknown>;
  const existingCompilerOptions = configRecord.compilerOptions;
  const mergedCompilerOptions = typeof existingCompilerOptions === 'object' &&
      existingCompilerOptions !== null &&
      !Array.isArray(existingCompilerOptions)
    ? {
      ...(existingCompilerOptions as Record<string, unknown>),
      noUncheckedIndexedAccess: true,
    }
    : { noUncheckedIndexedAccess: true };

  const tempConfigPath = Deno.makeTempFileSync({
    dir: repoRootPath,
    prefix: '.deno-indexed-access-',
    suffix: '.json',
  });
  Deno.writeTextFileSync(
    tempConfigPath,
    `${JSON.stringify({ ...configRecord, compilerOptions: mergedCompilerOptions }, null, 2)}\n`,
  );
  return tempConfigPath;
}

function runDenoCheck(
  configPath: string,
  targets: readonly string[],
): { readonly code: number; readonly signal: Deno.Signal | null; readonly combinedOutput: string } {
  const command = new Deno.Command('deno', {
    args: [
      'check',
      '--config',
      configPath,
      `--allow-import=${DENO_IMPORT_ALLOWLIST}`,
      ...targets,
    ],
    cwd: decodeFileUrlPath(normalizeDirUrl(REPO_ROOT_URL)).replace(/\/$/, ''),
    env: { NO_COLOR: '1' },
    stdout: 'piped',
    stderr: 'piped',
  });
  const output = command.outputSync();
  const decoder = new TextDecoder();
  const stdoutText = decoder.decode(output.stdout);
  const stderrText = decoder.decode(output.stderr);
  const combinedOutput = [stdoutText, stderrText].filter((chunk) => chunk.length > 0).join('\n');
  return { code: output.code, signal: output.signal, combinedOutput };
}

function readBaselineTextOrThrow(baselineUrl: URL): string {
  try {
    return Deno.readTextFileSync(baselineUrl);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(
        `noUncheckedIndexedAccess baseline not found at ${baselineUrl.pathname}; generate it locally with \`${INDEXED_ACCESS_UPDATE_TASK}\``,
      );
    }
    throw error;
  }
}

function readExistingBaselineForUpdate(baselineUrl: URL): ReadonlyMap<string, number> {
  try {
    const text = Deno.readTextFileSync(baselineUrl);
    return parseCountBaselineRaw(text, baselineUrl.pathname, INDEXED_ACCESS_BASELINE_LABEL);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      return new Map();
    }
    throw error;
  }
}

function resolveDiagnosticFilePath(
  fileUrlText: string,
  normalizedRootDirPath: string,
  allowedFiles: ReadonlySet<string> | undefined,
  allowExternalFilePath: string | undefined,
  rawOutput: string,
): string {
  let decodedPath: string;
  try {
    decodedPath = normalizeFilePath(decodeFileUrlPath(new URL(fileUrlText)));
  } catch {
    throw buildParseError(`Invalid diagnostic file URL: ${fileUrlText}`, rawOutput);
  }

  if (allowExternalFilePath !== undefined) {
    if (decodedPath !== normalizeFilePath(allowExternalFilePath)) {
      throw buildParseError(
        `Diagnostic location ${decodedPath} did not match expected smoke fixture ${allowExternalFilePath}`,
        rawOutput,
      );
    }
    return decodedPath;
  }

  if (!decodedPath.startsWith(normalizedRootDirPath)) {
    throw buildParseError(
      `Diagnostic location ${decodedPath} is outside repository root ${normalizedRootDirPath}`,
      rawOutput,
    );
  }
  const relativePath = decodedPath.slice(normalizedRootDirPath.length);
  if (allowedFiles !== undefined && !allowedFiles.has(relativePath)) {
    throw buildParseError(
      `Diagnostic location ${relativePath} is outside scanned roots (${
        INDEXED_ACCESS_SCAN_ROOTS.join(', ')
      })`,
      rawOutput,
    );
  }
  return relativePath;
}

function normalizeDirUrl(url: URL): URL {
  return url.href.endsWith('/') ? url : new URL(`${url.href}/`);
}

function decodeFileUrlPath(url: URL): string {
  if (url.protocol !== 'file:') {
    throw new Error(`Expected file:// URL, received ${url.href}`);
  }
  const decoded = decodeURIComponent(url.pathname);
  // Strip the leading slash before a Windows drive letter (`/C:/...` -> `C:/...`).
  return /^\/[A-Za-z]:\//.test(decoded) ? decoded.slice(1) : decoded;
}

function normalizeFilePath(path: string): string {
  return path.replace(/\\/g, '/');
}

function normalizeDirectoryPath(path: string): string {
  const normalized = normalizeFilePath(path);
  return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

function formatToolchainContext(): string {
  return `Toolchain: Deno ${Deno.version.deno} / TypeScript ${Deno.version.typescript}.`;
}

function buildParseError(reason: string, rawOutput: string): Error {
  const excerpt = rawOutput.length > 2000
    ? `${rawOutput.slice(0, 1000)}\n...\n${rawOutput.slice(-1000)}`
    : rawOutput;
  return new Error(`${reason}\nRaw deno check output:\n${excerpt}`);
}

function safeRemoveFile(path: string): void {
  try {
    Deno.removeSync(path);
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) {
      throw error;
    }
  }
}
