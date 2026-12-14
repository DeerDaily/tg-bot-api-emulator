import { assertEquals, assertThrows } from '@std/assert';
import {
  buildCountBaseline,
  encodeRelativePathToUrl,
  evaluateCountRatchet,
  parseCountBaseline,
  serializeCountBaseline,
  summarizeBaselineUpdate,
} from './support/ratchets/count_baseline.ts';

const MESSAGES = {
  baselineLabel: 'Test count baseline',
  increaseGuidance: 'Use the checked helper instead.',
  updateTaskCommand: 'deno task test:update-baseline',
} as const;

Deno.test('parseCountBaseline validates schema, canonical paths, duplicates, special keys, and scanned scope', () => {
  const scanned = new Set(['tests/a_test.ts', 'tests/b_test.ts']);

  const parsed = parseCountBaseline(
    '{"countsByFile":{"tests/a_test.ts":2}}',
    scanned,
    'baseline.json',
    'Test baseline',
  );
  assertEquals([...parsed.entries()], [['tests/a_test.ts', 2]]);

  // Empty countsByFile is allowed once all debt has been eliminated.
  const empty = parseCountBaseline(
    '{"countsByFile":{}}',
    scanned,
    'empty.json',
    'Test baseline',
  );
  assertEquals(empty.size, 0);

  // Bare `{}` is rejected.
  assertThrows(
    () => parseCountBaseline('{}', scanned, 'bare.json', 'Test baseline'),
    Error,
    'expected only "countsByFile"',
  );
  assertThrows(
    () => parseCountBaseline('{not json', scanned, 'bad.json', 'Test baseline'),
    Error,
    'not valid JSON',
  );
  assertThrows(
    () =>
      parseCountBaseline(
        '{"countsByFile":{"tests/a_test.ts":1,"tests/a_test.ts":2}}',
        scanned,
        'dup.json',
        'Test baseline',
      ),
    Error,
    'lists duplicate key "tests/a_test.ts"',
  );
  assertThrows(
    () =>
      parseCountBaseline(
        '{"countsByFile":{"tests/a_test.ts":1,"tests/\\u0061_test.ts":2}}',
        scanned,
        'unicode-dup.json',
        'Test baseline',
      ),
    Error,
    'lists duplicate key "tests/a_test.ts"',
  );
  assertThrows(
    () =>
      parseCountBaseline(
        '{"countsByFile":{"__proto__":1}}',
        scanned,
        'proto.json',
        'Test baseline',
      ),
    Error,
    'lists stale or out-of-scope file __proto__',
  );

  for (
    const badPath of [
      '/tests/a_test.ts',
      './tests/a_test.ts',
      'tests/../tests/a_test.ts',
      'tests\\a_test.ts',
      'tests//a_test.ts',
    ]
  ) {
    assertThrows(
      () =>
        parseCountBaseline(
          JSON.stringify({ countsByFile: { [badPath]: 1 } }),
          scanned,
          'bad-path.json',
          'Test baseline',
        ),
      Error,
      'non-canonical path',
    );
  }

  for (const badCount of [0, -1, 1.5, '1']) {
    assertThrows(
      () =>
        parseCountBaseline(
          JSON.stringify({ countsByFile: { 'tests/a_test.ts': badCount } }),
          scanned,
          'bad-count.json',
          'Test baseline',
        ),
      Error,
      'positive safe integer',
    );
  }

  // Stale or renamed files fail closed and include the refresh command when provided.
  assertThrows(
    () =>
      parseCountBaseline(
        '{"countsByFile":{"tests/removed_test.ts":1}}',
        scanned,
        'stale.json',
        'Test baseline',
        'deno task test:update-baseline',
      ),
    Error,
    'deno task test:update-baseline',
  );

  // Special URL characters in filesystem names are encoded per segment rather than truncated.
  const encodedUrl = encodeRelativePathToUrl(new URL('file:///repo/'), 'tests/case#1?v=2.ts');
  assertEquals(encodedUrl.href, 'file:///repo/tests/case%231%3Fv%3D2.ts');
  assertEquals(encodedUrl.hash, '');
  assertEquals(encodedUrl.search, '');
});

Deno.test('evaluateCountRatchet enforces strict bidirectional parity and build/serialize round-trips deterministically', () => {
  const scanned = new Set(['tests/a_test.ts', 'tests/b_test.ts', 'tests/c_test.ts']);
  const baseline = new Map([['tests/a_test.ts', 2], ['tests/b_test.ts', 1]]);

  const passing = evaluateCountRatchet(
    new Map([['tests/a_test.ts', 2], ['tests/b_test.ts', 1]]),
    baseline,
    scanned,
    MESSAGES,
  );
  assertEquals(passing.passed, true);
  assertEquals(passing.failures, []);

  // Increase on existing file and unbaselined new file both fail with remediation guidance.
  const increased = evaluateCountRatchet(
    new Map([['tests/a_test.ts', 3], ['tests/b_test.ts', 1], ['tests/c_test.ts', 1]]),
    baseline,
    scanned,
    MESSAGES,
  );
  assertEquals(increased.passed, false);
  assertEquals(increased.increases, [
    { filePath: 'tests/a_test.ts', baselineCount: 2, actualCount: 3 },
    { filePath: 'tests/c_test.ts', baselineCount: 0, actualCount: 1 },
  ]);
  assertEquals(
    increased.failures.some((line) => line.includes('Use the checked helper instead.')),
    true,
  );

  // Decrease fails with distinct refresh guidance so debt elimination cannot leave hidden slack.
  const decreased = evaluateCountRatchet(
    new Map([['tests/a_test.ts', 1]]),
    baseline,
    scanned,
    MESSAGES,
  );
  assertEquals(decreased.passed, false);
  assertEquals(decreased.decreases, [
    { filePath: 'tests/a_test.ts', baselineCount: 2, actualCount: 1 },
    { filePath: 'tests/b_test.ts', baselineCount: 1, actualCount: 0 },
  ]);
  assertEquals(
    decreased.failures.some((line) => line.includes('deno task test:update-baseline')),
    true,
  );

  // Round-trip serialization drops zeroes and sorts keys deterministically.
  const serialized = serializeCountBaseline(
    buildCountBaseline(
      new Map([['tests/b_test.ts', 1], ['tests/c_test.ts', 0], ['tests/a_test.ts', 2]]),
    ),
  );
  assertEquals(
    serialized,
    '{\n  "countsByFile": {\n    "tests/a_test.ts": 2,\n    "tests/b_test.ts": 1\n  }\n}\n',
  );
  assertEquals(
    [...parseCountBaseline(serialized, scanned, 'roundtrip.json', 'Test baseline').entries()],
    [['tests/a_test.ts', 2], ['tests/b_test.ts', 1]],
  );

  // Update summary separates increases, decreases, and removed/renamed files.
  const summary = summarizeBaselineUpdate(
    new Map([['tests/old_test.ts', 1], ['tests/a_test.ts', 2], ['tests/b_test.ts', 1]]),
    new Map([['tests/a_test.ts', 1], ['tests/b_test.ts', 2]]),
    scanned,
  );
  assertEquals(summary, {
    increases: [{ filePath: 'tests/b_test.ts', baselineCount: 1, actualCount: 2 }],
    decreases: [{ filePath: 'tests/a_test.ts', baselineCount: 2, actualCount: 1 }],
    removedFiles: ['tests/old_test.ts'],
  });
});
