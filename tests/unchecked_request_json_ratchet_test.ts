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
    REQUEST_JSON_UPDATE_TASK,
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

Deno.test('AST scanner individually counts every direct, aliased, namespace, wrapper, and hoisted call form', () => {
  const cases: readonly {
    readonly label: string;
    readonly filePath?: string;
    readonly source: string;
  }[] = [
    {
      label: 'direct import',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => requestJson<{ ok: boolean }>(api, 'GET', '/');
      `,
    },
    {
      label: 'renamed import',
      source: `
        import { requestJson as req, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => req<string>(api, 'GET', '/');
      `,
    },
    {
      label: 'namespace dot member',
      source: `
        import * as emulation from './support/emulation_api.ts';
        export const f = (api: emulation.EmulationApi) => emulation.requestJson<number>(api, 'GET', '/');
      `,
    },
    {
      label: 'namespace optional chain member',
      source: `
        import * as emulation from './support/emulation_api.ts';
        export const f = (api: emulation.EmulationApi) => emulation?.requestJson<boolean>(api, 'GET', '/');
      `,
    },
    {
      label: 'namespace computed string literal',
      source: `
        import * as emulation from './support/emulation_api.ts';
        export const f = (api: emulation.EmulationApi) => emulation['requestJson']<string>(api, 'GET', '/');
      `,
    },
    {
      label: 'namespace computed static template literal',
      source: `
        import * as emulation from './support/emulation_api.ts';
        export const f = (api: emulation.EmulationApi) => emulation[\`requestJson\`]<{ id: number }>(api, 'GET', '/');
      `,
    },
    {
      label: 'parenthesized TSInstantiationExpression callee',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => (requestJson<{ name: string }>)(api, 'GET', '/');
      `,
    },
    {
      label: 'TSNonNullExpression callee',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => requestJson!<boolean>(api, 'GET', '/');
      `,
    },
    {
      label: 'TSSatisfiesExpression callee',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => (requestJson satisfies typeof requestJson)<number>(api, 'GET', '/');
      `,
    },
    {
      label: 'TSAsExpression callee',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => (requestJson as typeof requestJson)<number>(api, 'GET', '/');
      `,
    },
    {
      label: 'TSInstantiationExpression wrapped in TSSatisfiesExpression',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => (requestJson<number> satisfies typeof requestJson<number>)(api, 'GET', '/');
      `,
    },
    {
      label: 'TSTypeAssertion angle-bracket callee',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => (<typeof requestJson>requestJson)<number>(api, 'GET', '/');
      `,
    },
    {
      label: 'namespace computed key wrapped in as const',
      source: `
        import * as apiHelpers from './support/emulation_api.ts';
        export const f = (api: apiHelpers.EmulationApi) => apiHelpers['requestJson' as const]<number>(api, 'GET', '/');
      `,
    },
    {
      label: 'switch discriminant evaluated before case lexical scope',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export async function f(api: EmulationApi) {
          switch (await requestJson<number>(api, 'GET', '/')) {
            case 1 as never:
              const requestJson = <T>(v: T) => v;
              return requestJson<string>('a');
          }
        }
      `,
    },
    {
      label: 'multiline nested generics with whitespace',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => requestJson<
          { items: Array<{ id: number }> }
        > (api, 'GET', '/');
      `,
    },
    {
      label: 'call inside template literal substitution',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = async (api: EmulationApi) => \`\${await requestJson<{ text: string }>(api, 'GET', '/')}\`;
      `,
    },
    {
      label: 'call before later top-level import declaration',
      source: `
        export const f = (api: EmulationApi) => requestJson<{ ok: boolean }>(api, 'GET', '/');
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
      `,
    },
    {
      label: 'filename containing hash character',
      filePath: 'tests/case#1.ts',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => requestJson<{ ok: boolean }>(api, 'GET', '/');
      `,
    },
  ];

  for (const { label, filePath = 'tests/sample_test.ts', source } of cases) {
    assertEquals(
      countUncheckedRequestJsonCallsInSource(filePath, source, REPO_ROOT_URL),
      1,
      `Expected exactly 1 unchecked call for form: ${label}`,
    );
  }
});

Deno.test('AST scanner ignores untyped calls, type references, shadowed bindings, and unrelated imports', () => {
  const cases: readonly { readonly label: string; readonly source: string }[] = [
    {
      label: 'untyped call',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        export const f = (api: EmulationApi) => requestJson(api, 'GET', '/');
      `,
    },
    {
      label: 'comments, strings, and type references',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        import type * as apiTypes from './support/emulation_api.ts';
        // requestJson<{ comment: true }>(api, 'GET', '/comment')
        export const text = "requestJson<{ str: true }>(api, 'GET', '/str')";
        export type ReturnBody = Awaited<ReturnType<typeof requestJson<{ id: number }>>>['body'];
        export type TypeOnlyNs = typeof apiTypes.requestJson;
        export type Api = EmulationApi;
      `,
    },
    {
      label: 'unrelated requestJson from client utils',
      source: `
        import { requestJson as clientRequestJson } from '../clients/typescript/utils.ts';
        export const f = () => clientRequestJson<unknown>(fetch, {} as never);
      `,
    },
    {
      label: 'for-loop prior declarator shadowing with untyped helper used outside',
      source: `
        import { requestJson, type EmulationApi } from './support/emulation_api.ts';
        const asList = <T>(value: T): T[] => [value];
        export async function run(api: EmulationApi) {
          await requestJson(api, 'GET', '/');
          for (const requestJson = asList, data = requestJson<string>('a'); data.length; data.pop()) {
            void data;
          }
        }
      `,
    },
    {
      label: 'shared switch-block lexical shadowing across cases',
      source: `
        import { requestJson } from './support/emulation_api.ts';
        export function run(tag: number) {
          switch (tag) {
            case 1:
              const requestJson = <T>(v: T) => v;
              return requestJson<number>(1);
            default:
              return requestJson<string>('a');
          }
        }
      `,
    },
    {
      label: 'function-scoped var shadowing across branches',
      source: `
        import { requestJson } from './support/emulation_api.ts';
        export function run(flag: boolean) {
          if (flag) {
            var requestJson = <T>(v: T) => v;
          }
          return requestJson<string>('a');
        }
      `,
    },
    {
      label: 'parameter, local const, local function, and catch shadowing',
      source: `
        import { requestJson } from './support/emulation_api.ts';
        export function a(requestJson: <T>() => T) { return requestJson<string>(); }
        export function b() { const requestJson = <T>() => 1 as T; return requestJson<number>(); }
        export function c() { function requestJson<T>(): T { return 1 as T; } return requestJson<boolean>(); }
        export function d() { try {} catch (requestJson) { return (requestJson as <T>() => T)<string>(); } }
      `,
    },
    {
      label: 'unrelated object method named requestJson',
      source: `
        import { requestJson } from './support/emulation_api.ts';
        const obj = { requestJson: <T>() => undefined as unknown as T };
        export const value = [requestJson, obj.requestJson<string>()];
      `,
    },
  ];

  for (const { label, source } of cases) {
    assertEquals(
      countUncheckedRequestJsonCallsInSource('tests/ignored_test.ts', source, REPO_ROOT_URL),
      0,
      `Expected 0 unchecked calls for ignored case: ${label}`,
    );
  }
});

Deno.test('unbaselined file with a direct unchecked call fails the ratchet naming all three alternatives', () => {
  const newFile = 'tests/brand_new_api_test.ts';
  const count = countUncheckedRequestJsonCallsInSource(
    newFile,
    `
      import { requestJson, type EmulationApi } from './support/emulation_api.ts';
      export const read = (api: EmulationApi) => (requestJson<{ ok: boolean }>)(api, 'GET', '/');
    `,
    REPO_ROOT_URL,
  );
  assertEquals(count, 1);

  const result = evaluateCountRatchet(
    new Map([[newFile, count]]),
    new Map(),
    new Set([newFile]),
    {
      baselineLabel: BASELINE_LABEL,
      increaseGuidance: REQUEST_JSON_INCREASE_GUIDANCE,
      updateTaskCommand: REQUEST_JSON_UPDATE_TASK,
      extraContext: REQUEST_JSON_GRANULARITY_NOTE,
    },
  );
  assertEquals(result.passed, false);
  const message = result.failures.join('\n');
  assertEquals(message.includes(`${newFile}: baseline 0 -> actual 1 (+1)`), true);
  assertEquals(message.includes('clients/typescript/mod.ts'), true);
  assertEquals(message.includes('requestJsonWithSchema'), true);
  assertEquals(message.includes('untyped `requestJson` (`unknown`)'), true);
});
