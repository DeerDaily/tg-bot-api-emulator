/**
 * Check-only compile-time constraints for `defineControlOperation`: literal `GET` operations
 * cannot declare an action receipt, literal `querySerialization` keys must exist on `query`, and
 * valid contracts retain their literal method, status, body, and serialization types.
 *
 * Verified by `deno task check`; never executed at runtime.
 */
import { z } from 'zod';
import { readBotActivityContract } from '../src/api/contracts/bot_activity.ts';
import {
  type ControlOperationContract,
  defineControlOperation,
} from '../src/api/contracts/operation_contract.ts';
import type { ExpectTrue, IsExactly } from './support/type_conformance.ts';

function _checkControlOperationContractConstraints(): void {
  const validRead = defineControlOperation({
    operationId: 'validRead',
    method: 'GET',
    path: '/items/{itemId}',
    params: z.strictObject({ itemId: z.string() }),
    query: z.strictObject({ filter: z.strictObject({ name: z.string() }), raw: z.unknown() }),
    querySerialization: { filter: 'deepObject', raw: 'json' },
    success: { status: 200, body: { kind: 'json', schema: z.strictObject({ ok: z.boolean() }) } },
    refusals: {},
  });

  const validAction = defineControlOperation({
    operationId: 'validAction',
    method: 'POST',
    path: '/items',
    success: { status: 201, body: { kind: 'empty' }, actionReceipt: 'before_action' },
    refusals: {},
  });

  // Explicit `undefined` for optional `actionReceipt` remains allowed on GET.
  const explicitUndefinedReceipt = defineControlOperation({
    operationId: 'validReadExplicitUndefined',
    method: 'GET',
    path: '/items',
    success: { status: 204, body: { kind: 'empty' }, actionReceipt: undefined },
    refusals: {},
  });

  // Conditional querySerialization preserves literal method and status.
  const makeConditionalRead = (useFilter: boolean) =>
    defineControlOperation({
      operationId: 'conditionalRead',
      method: 'GET',
      path: '/items',
      query: z.strictObject({ filter: z.string(), raw: z.string() }),
      querySerialization: useFilter ? { filter: 'json' } : { raw: 'json' },
      success: { status: 204, body: { kind: 'empty' } },
      refusals: {},
    });
  const conditionalRead = makeConditionalRead(true);

  // Numeric query keys normalize to their string form matching Object.keys.
  const numericQueryKeyRead = defineControlOperation({
    operationId: 'numericQueryKeyRead',
    method: 'GET',
    path: '/items',
    query: z.strictObject({ 0: z.string() }),
    querySerialization: { 0: 'json' },
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });

  // Widened ControlOperationContract still passes compile-time checks to reach runtime guards.
  const widened: ControlOperationContract = validAction;
  defineControlOperation(widened);

  type _PositiveLiteralInference = [
    ExpectTrue<IsExactly<typeof validRead.method, 'GET'>>,
    ExpectTrue<IsExactly<typeof validRead.success.status, 200>>,
    ExpectTrue<IsExactly<typeof validRead.success.body.kind, 'json'>>,
    ExpectTrue<IsExactly<typeof validRead.querySerialization.filter, 'deepObject'>>,
    ExpectTrue<IsExactly<typeof validRead.querySerialization.raw, 'json'>>,
    ExpectTrue<IsExactly<typeof validAction.method, 'POST'>>,
    ExpectTrue<IsExactly<typeof validAction.success.actionReceipt, 'before_action'>>,
    ExpectTrue<
      IsExactly<typeof readBotActivityContract.querySerialization.parameters, 'deepObject'>
    >,
    ExpectTrue<
      IsExactly<typeof readBotActivityContract.querySerialization.parameters_json, 'json'>
    >,
    ExpectTrue<IsExactly<typeof explicitUndefinedReceipt.method, 'GET'>>,
    ExpectTrue<IsExactly<typeof conditionalRead.method, 'GET'>>,
    ExpectTrue<IsExactly<typeof conditionalRead.success.status, 204>>,
    ExpectTrue<IsExactly<typeof numericQueryKeyRead.method, 'GET'>>,
  ];

  // Negative: GET + actionReceipt still fails with a conditional querySerialization map.
  const makeBadConditionalGet = (useFilter: boolean) => {
    const badSuccess = {
      status: 204,
      body: { kind: 'empty' },
      actionReceipt: 'before_action',
    } as const;
    return defineControlOperation({
      operationId: 'badConditionalGet',
      method: 'GET',
      path: '/items',
      query: z.strictObject({ filter: z.string(), raw: z.string() }),
      querySerialization: useFilter ? { filter: 'json' } : { raw: 'json' },
      // @ts-expect-error GET operations cannot declare actionReceipt even with conditional querySerialization.
      success: badSuccess,
      refusals: {},
    });
  };
  void makeBadConditionalGet;

  // Negative: typo in only one branch of a conditional querySerialization map fails.
  const makeBadConditionalTypo = (condition: boolean) =>
    defineControlOperation({
      operationId: 'badConditionalTypo',
      method: 'GET',
      path: '/items',
      query: z.strictObject({ known: z.string() }),
      // @ts-expect-error Undeclared key in one conditional branch is rejected.
      querySerialization: condition ? { known: 'json' } : { typo: 'json' },
      success: { status: 204, body: { kind: 'empty' } },
      refusals: {},
    });
  void makeBadConditionalTypo;

  // Negative: GET + before_action receipt.
  const badGetBeforeActionSuccess = {
    status: 204,
    body: { kind: 'empty' },
    actionReceipt: 'before_action',
  } as const;
  defineControlOperation({
    operationId: 'badGetBeforeAction',
    method: 'GET',
    path: '/items',
    // @ts-expect-error GET operations cannot declare a before_action receipt.
    success: badGetBeforeActionSuccess,
    refusals: {},
  });

  // Negative: GET + session_creation receipt.
  const badGetSessionCreationSuccess = {
    status: 200,
    body: { kind: 'empty' },
    actionReceipt: 'session_creation',
  } as const;
  defineControlOperation({
    operationId: 'badGetSessionCreation',
    method: 'GET',
    path: '/sessions',
    // @ts-expect-error GET operations cannot declare a session_creation receipt.
    success: badGetSessionCreationSuccess,
    refusals: {},
  });

  // Negative: GET spread from a POST action contract.
  defineControlOperation(
    // @ts-expect-error Spreading an action contract with method: 'GET' keeps actionReceipt and fails.
    { ...validAction, method: 'GET' },
  );

  // Negative: querySerialization with missing query schema.
  defineControlOperation({
    operationId: 'badSerializationWithoutQuery',
    method: 'GET',
    path: '/items',
    querySerialization: {
      // @ts-expect-error querySerialization cannot name keys when query is omitted.
      filter: 'json',
    },
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });

  // Negative: querySerialization with typo key.
  defineControlOperation({
    operationId: 'badSerializationTypo',
    method: 'GET',
    path: '/items',
    query: z.strictObject({ filter: z.string() }),
    querySerialization: {
      // @ts-expect-error Typo key is not declared in query.shape.
      fliter: 'json',
    },
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });

  // Negative: querySerialization mixing valid and invalid keys.
  const mixedSerialization = { filter: 'deepObject', extra: 'json' } as const;
  defineControlOperation({
    operationId: 'badSerializationMixed',
    method: 'GET',
    path: '/items',
    query: z.strictObject({ filter: z.string() }),
    // @ts-expect-error Extra key is not declared in query.shape.
    querySerialization: mixedSerialization,
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });

  // Negative: spread adding an undeclared querySerialization key.
  defineControlOperation({
    ...validRead,
    querySerialization: {
      ...validRead.querySerialization,
      // @ts-expect-error Spread key not present on query.shape is rejected.
      bogus: 'json',
    },
  });
}

void _checkControlOperationContractConstraints;
