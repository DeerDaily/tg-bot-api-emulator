/**
 * Ratchet test forbidding newly added unchecked `requestJson<Body>(...)` calls bound to
 * `tests/support/emulation_api.ts`, plus AST scanner unit tests.
 *
 * Local-only baseline refresh (when reducing debt):
 * `deno task ratchet:request-json:update-baseline`
 */
import { assertEquals } from '@std/assert';
import {
  buildCountBaseline,
  evaluateCountRatchet,
  parseCountBaseline,
  parseCountBaselineRaw,
  serializeCountBaseline,
  summarizeBaselineUpdate,
} from './support/ratchets/count_baseline.ts';
import {
  countUncheckedRequestJsonCallsInSource,
  REQUEST_JSON_GRANULARITY_NOTE,
  REQUEST_JSON_INCREASE_GUIDANCE,
  REQUEST_JSON_UPDATE_TASK,
  scanRepositoryUncheckedRequestJsonCalls,
} from './support/ratchets/request_json_ratchet.ts';

const REPO_ROOT_URL = new URL('../', import.meta.url);
const BASELINE_URL = new URL(
  './support/ratchets/unchecked_request_json_baseline.json',
  import.meta.url,
);
const BASELINE_LABEL = 'Unchecked requestJson<T> baseline';

Deno.test('unchecked requestJson<T> calls do not drift from the committed baseline', () => {
  const { scannedFiles, countsByFile } = scanRepositoryUncheckedRequestJsonCalls(REPO_ROOT_URL);
  const updateBaseline = Deno.args.includes('--update-baseline');

  if (updateBaseline) {
    let previousBaseline: ReadonlyMap<string, number> = new Map();
    try {
      previousBaseline = parseCountBaselineRaw(
        Deno.readTextFileSync(BASELINE_URL),
        BASELINE_URL.pathname,
        BASELINE_LABEL,
      );
    } catch (error) {
      if (!(error instanceof Deno.errors.NotFound)) {
        throw error;
      }
    }
    const summary = summarizeBaselineUpdate(previousBaseline, countsByFile, scannedFiles);
    const nextBaseline = buildCountBaseline(countsByFile);
    Deno.writeTextFileSync(BASELINE_URL, serializeCountBaseline(nextBaseline));
    if (summary.increases.length > 0) {
      console.warn(
        `WARNING: unchecked requestJson<T> baseline update recorded increases in ${summary.increases.length} file(s):`,
      );
      for (const { filePath, baselineCount, actualCount } of summary.increases) {
        console.warn(`  - ${filePath}: ${baselineCount} -> ${actualCount}`);
      }
    }
    return;
  }

  const baseline = parseCountBaseline(
    Deno.readTextFileSync(BASELINE_URL),
    scannedFiles,
    BASELINE_URL.pathname,
    BASELINE_LABEL,
  );
  const result = evaluateCountRatchet(countsByFile, baseline, scannedFiles, {
    baselineLabel: BASELINE_LABEL,
    increaseGuidance: REQUEST_JSON_INCREASE_GUIDANCE,
    updateTaskCommand: REQUEST_JSON_UPDATE_TASK,
    extraContext: REQUEST_JSON_GRANULARITY_NOTE,
  });
  if (!result.passed) {
    throw new Error(result.failures.join('\n'));
  }
});

Deno.test('AST scanner tracks direct, aliased, namespace, multiline, and hoisted requestJson<T> calls', () => {
  const source = [
    // Call before a later top-level import declaration (hoisted ESM import).
    'async function beforeImport(api: unknown) {',
    '  return await requestJson<{ ok: boolean }>(api as never, "GET", "/early");',
    '}',
    'import {',
    '  requestJson,',
    '  requestJson as req,',
    '  type EmulationApi,',
    '} from "./support/emulation_api.ts";',
    'import * as emulation from "./support/emulation_api.ts";',
    'async function run(api: EmulationApi) {',
    '  const a = await requestJson<',
    '    { items: Array<{ id: number }> }',
    '  > (api, "GET", "/nested");',
    '  const b = await req<string>(api, "GET", "/alias");',
    '  const c = await emulation.requestJson<number>(api, "GET", "/ns");',
    '  const d = await emulation?.requestJson<boolean>(api, "GET", "/opt");',
    '  const e = await emulation["requestJson"]<string>(api, "GET", "/computed");',
    '  const f = `${await requestJson<{ text: string }>(api, "GET", "/tpl")}`;',
    '  // Untyped calls are safe and not counted:',
    '  const untyped = await requestJson(api, "GET", "/untyped");',
    '  return [a, b, c, d, e, f, untyped, beforeImport];',
    '}',
  ].join('\n');

  assertEquals(
    countUncheckedRequestJsonCallsInSource('tests/sample_test.ts', source, REPO_ROOT_URL),
    7,
  );
});

Deno.test('AST scanner ignores comments, strings, type references, shadowed locals, and unrelated requestJson imports', () => {
  const source = [
    'import { requestJson as clientRequestJson } from "../clients/typescript/utils.ts";',
    'import { requestJson, type EmulationApi } from "./support/emulation_api.ts";',
    'import type * as apiTypes from "./support/emulation_api.ts";',
    '',
    '// requestJson<{ comment: true }>(api, "GET", "/comment")',
    "const text = \"requestJson<{ str: true }>(api, 'GET', '/str')\";",
    'type ReturnBody = Awaited<ReturnType<typeof requestJson<{ id: number }>>>["body"];',
    'type TypeOnlyNs = typeof apiTypes.requestJson;',
    '',
    'function shadowedParam(requestJson: <T>() => T) {',
    '  return requestJson<string>();',
    '}',
    'function shadowedLocal() {',
    '  const requestJson = <T>() => undefined as unknown as T;',
    '  return requestJson<number>();',
    '}',
    'function shadowedFunction() {',
    '  function requestJson<T>(): T { return undefined as unknown as T; }',
    '  return requestJson<boolean>();',
    '}',
    'function unrelatedImport() {',
    '  return clientRequestJson<unknown>(fetch, {} as never);',
    '}',
    'const obj = { requestJson: <T>() => undefined as unknown as T };',
    'const methodCall = obj.requestJson<string>();',
    'export { text, shadowedParam, shadowedLocal, shadowedFunction, unrelatedImport, methodCall };',
    'export type { EmulationApi, ReturnBody, TypeOnlyNs };',
  ].join('\n');

  assertEquals(
    countUncheckedRequestJsonCallsInSource('tests/ignored_test.ts', source, REPO_ROOT_URL),
    0,
  );
});
