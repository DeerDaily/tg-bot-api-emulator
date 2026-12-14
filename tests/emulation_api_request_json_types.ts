/**
 * Check-only type tests for `requestJson` and `requestJsonWithSchema`:
 * - unparameterized `requestJson` yields `unknown` even under contextual typing;
 * - explicit legacy `requestJson<Legacy>` retains its body type without adding a call site;
 * - `requestJsonWithSchema` yields `z.output<Schema>`, including transformed outputs.
 *
 * Verified by `deno task check`; never executed at runtime.
 */
import { z } from 'zod';
import { type EmulationApi, requestJson, requestJsonWithSchema } from './support/emulation_api.ts';
import type { ExpectTrue, IsExactly } from './support/type_conformance.ts';

interface LegacyBody {
  readonly id: number;
}

const transformedSchema = z.strictObject({
  count: z.string().transform((text) => Number(text)),
});

type _RequestJsonReturnTypes = [
  ExpectTrue<IsExactly<Awaited<ReturnType<typeof requestJson>>['body'], unknown>>,
  ExpectTrue<IsExactly<Awaited<ReturnType<typeof requestJson<LegacyBody>>>['body'], LegacyBody>>,
];

async function _checkRequestJsonTyping(api: EmulationApi): Promise<void> {
  // @ts-expect-error Unparameterized requestJson must yield `unknown`, not infer from target type.
  const _inferred: { status: number; body: { x: string } } = await requestJson(api, 'GET', '/x');
  void _inferred;

  const parsed = await requestJsonWithSchema(api, 'GET', '/count', transformedSchema);
  type _TransformedOutput = ExpectTrue<IsExactly<typeof parsed.body, { count: number }>>;
}

void _checkRequestJsonTyping;
