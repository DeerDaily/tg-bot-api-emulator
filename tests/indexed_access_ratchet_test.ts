import { assertEquals, assertThrows } from '@std/assert';
import {
  parseDenoCheckDiagnostics,
  validateDenoCheckRun,
} from './support/ratchets/indexed_access_ratchet.ts';

const REPO_ROOT = new URL('file:///workspace/repo/');
const ALLOWED_FILES = new Set([
  'src/a.ts',
  'src/b.ts',
  'src/with space.ts',
  'tests/c_test.ts',
]);

Deno.test('parseDenoCheckDiagnostics counts primary locations, ignores related notes, and handles single-error and ANSI/CRLF output', () => {
  const singleErrorOutput = [
    '\x1b[32mCheck\x1b[0m src/a.ts',
    "\x1b[31mTS2532\x1b[0m [ERROR]: Object is possibly 'undefined'.",
    '    const x = items[0].id;',
    '              ~~~~~~~~',
    '    at file:///workspace/repo/src/a.ts:12:15',
    '',
    'error: Type checking failed.',
  ].join('\r\n');

  const single = parseDenoCheckDiagnostics(singleErrorOutput, REPO_ROOT, ALLOWED_FILES);
  assertEquals(single.diagnostics, [
    { code: '2532', filePath: 'src/a.ts', line: 12, column: 15 },
  ]);
  assertEquals([...single.countsByFile.entries()], [['src/a.ts', 1]]);

  // Multi-error output with multiline messages, multiple related locations, spaces, and repeated location.
  const multiErrorOutput = [
    "TS2322 [ERROR]: Type 'number | undefined' is not assignable to type 'number'.",
    "  Type 'undefined' is not assignable to type 'number'.",
    '    options: poll.options.map(...)',
    '    ~~~~~~~',
    '    at file:///workspace/repo/src/a.ts:861:5',
    '',
    "    The expected type comes from property 'options' which is declared here",
    '      readonly options: readonly BotApiPollOption[];',
    '               ~~~~~~~',
    '        at file:///workspace/repo/src/b.ts:30:12',
    '        at file:///workspace/repo/src/b.ts:31:12',
    '',
    "TS2345 [ERROR]: Argument of type 'string | undefined' is not assignable.",
    '    use(arr[0]);',
    '        ~~~~~~',
    '    at file:///workspace/repo/src/with%20space.ts:4:9',
    '',
    "TS2532 [ERROR]: Object is possibly 'undefined'.",
    '    use(arr[0]);',
    '        ~~~~~~',
    '    at file:///workspace/repo/src/with%20space.ts:4:9',
    '',
    'Found 3 errors.',
    '',
    'error: Type checking failed.',
  ].join('\n');

  const multi = parseDenoCheckDiagnostics(multiErrorOutput, REPO_ROOT, ALLOWED_FILES);
  assertEquals(multi.diagnostics, [
    { code: '2322', filePath: 'src/a.ts', line: 861, column: 5 },
    { code: '2345', filePath: 'src/with space.ts', line: 4, column: 9 },
    { code: '2532', filePath: 'src/with space.ts', line: 4, column: 9 },
  ]);
  // Related locations in src/b.ts must NOT receive a count.
  assertEquals([...multi.countsByFile.entries()], [
    ['src/a.ts', 1],
    ['src/with space.ts', 2],
  ]);

  // Windows drive-letter URLs decode cleanly.
  const winRoot = new URL('file:///C:/work/repo/');
  const winOutput = [
    "TS2532 [ERROR]: Object is possibly 'undefined'.",
    '    at file:///C:/work/repo/src/a.ts:1:1',
    'error: Type checking failed.',
  ].join('\n');
  const winParsed = parseDenoCheckDiagnostics(winOutput, winRoot, ALLOWED_FILES);
  assertEquals(winParsed.diagnostics, [{ code: '2532', filePath: 'src/a.ts', line: 1, column: 1 }]);
});

Deno.test('parseDenoCheckDiagnostics and validateDenoCheckRun fail closed on malformed, truncated, or out-of-scope runs', () => {
  // Clean 0-error exit succeeds.
  const clean = validateDenoCheckRun(
    { code: 0, signal: null, combinedOutput: 'Check src/a.ts\n' },
    REPO_ROOT,
    ALLOWED_FILES,
  );
  assertEquals(clean.diagnostics, []);

  // Missing primary location fails.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        "TS2532 [ERROR]: Object is possibly 'undefined'.\nerror: Type checking failed.",
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'Expected exactly 1 primary location',
  );

  // Ambiguous (2) primary locations in one block fails.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        [
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///workspace/repo/src/a.ts:1:1',
          '    at file:///workspace/repo/src/a.ts:2:1',
        ].join('\n'),
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'Expected exactly 1 primary location',
  );

  // Summary count mismatch fails.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        [
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///workspace/repo/src/a.ts:1:1',
          'Found 2 errors.',
        ].join('\n'),
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'summary reported 2 errors, but parser found 1',
  );

  // Missing summary for >= 2 diagnostics fails.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        [
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///workspace/repo/src/a.ts:1:1',
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///workspace/repo/src/a.ts:2:1',
        ].join('\n'),
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'Expected a "Found N errors." summary line',
  );

  // Unexpected Deno error line (such as module/config error) fails even alongside TS diagnostics.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        [
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///workspace/repo/src/a.ts:1:1',
          'error: Module not found "file:///workspace/repo/src/missing.ts".',
        ].join('\n'),
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'Unexpected Deno error line',
  );

  // Path outside repo root fails.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        [
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///other/place/src/a.ts:1:1',
        ].join('\n'),
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'outside repository root',
  );

  // Path outside scanned roots fails.
  assertThrows(
    () =>
      parseDenoCheckDiagnostics(
        [
          "TS2532 [ERROR]: Object is possibly 'undefined'.",
          '    at file:///workspace/repo/scripts/tool.ts:1:1',
        ].join('\n'),
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'outside scanned roots',
  );

  // Signal termination fails.
  assertThrows(
    () =>
      validateDenoCheckRun(
        { code: 1, signal: 'SIGKILL', combinedOutput: '' },
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'terminated by signal SIGKILL',
  );

  // Nonzero exit with zero parsed diagnostics fails.
  assertThrows(
    () =>
      validateDenoCheckRun(
        { code: 1, signal: null, combinedOutput: 'Check src/a.ts\n' },
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'exited with status 1 but emitted no parseable TypeScript diagnostics',
  );

  // Zero exit with parsed diagnostics fails.
  assertThrows(
    () =>
      validateDenoCheckRun(
        {
          code: 0,
          signal: null,
          combinedOutput:
            "TS2532 [ERROR]: Object is possibly 'undefined'.\n    at file:///workspace/repo/src/a.ts:1:1",
        },
        REPO_ROOT,
        ALLOWED_FILES,
      ),
    Error,
    'exited 0 despite emitting 1 diagnostics',
  );
});
