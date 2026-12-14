/**
 * Where action receipts are declared and captured: on the success of exactly the control
 * operations that act, in the OpenAPI document and in the contracts, which refuse a receipt they
 * cannot give, and just before each route's action. Every documented response a test exercises is
 * checked against the document, so the document's declarations are what make each acting
 * operation's success carry its receipt.
 */
import { assertEquals, assertThrows } from '@std/assert';
import { Hono } from 'hono';
import { z } from 'zod';

import { ACTION_RECEIPT_SESSION_ID_HEADER } from '../src/api/contracts/action_receipts.ts';
import { controlRefusalSchema } from '../src/api/contracts/control_errors.ts';
import {
  type ControlOperationContract,
  defineControlOperation,
} from '../src/api/contracts/operation_contract.ts';
import { deleteSessionContract } from '../src/api/contracts/sessions.ts';
import {
  ControlRouteRegistry,
  createRootControlRegistrar,
  createSessionControlRegistrar,
} from '../src/api/control_operation_route.ts';
import type { SessionRouteContextTypes } from '../src/api/sessions/session_route_context_types.ts';
import type { EmulationSession } from '../src/session/emulation_session.ts';
import { readOpenApiDocument } from './support/openapi_conformance/openapi_document.ts';
import { buildSessionServices } from './support/session_services.ts';

const RECEIPT_HEADER_NAMES = ['action-receipt-session-id', 'action-receipt-activity-position'];

/** Ending a session leaves no log for a receipt to point into. */
const OPERATIONS_ACTING_WITHOUT_RECEIPT = new Set(['deleteSession']);

Deno.test('Exactly the control operations that act declare an action receipt', () => {
  const controlOperations = readOpenApiDocument().operations.filter(({ pathTemplate }) =>
    !pathTemplate.includes('/bot-api/')
  );
  const declarations = controlOperations.map(({ operationId, responses }) => {
    const successes = [...responses].filter(([status]) => status.startsWith('2'));
    const receiptHeaders = successes.flatMap(([, response]) =>
      RECEIPT_HEADER_NAMES.filter((name) => response.headers.get(name)?.required === true)
    );
    return { operationId, receiptHeaders };
  });

  assertEquals(
    declarations,
    controlOperations.map(({ operationId, method }) => ({
      operationId,
      receiptHeaders: method === 'get' || OPERATIONS_ACTING_WITHOUT_RECEIPT.has(operationId)
        ? []
        : RECEIPT_HEADER_NAMES,
    })),
    'Expected both receipt headers required on the success of each acting operation, and no other',
  );
});

const touchNoteContract = defineControlOperation({
  operationId: 'touchNote',
  method: 'POST',
  path: '/notes/{noteId}/touches',
  params: z.strictObject({ noteId: z.string() }),
  success: { status: 204, body: { kind: 'empty' }, actionReceipt: 'before_action' },
  refusals: {},
});

Deno.test('A contract refuses a receipt on a read, or receipt headers of its own', () => {
  const widenedGetWithReceipt: ControlOperationContract = {
    ...touchNoteContract,
    method: 'GET',
  };
  assertThrows(
    () => defineControlOperation(widenedGetWithReceipt),
    Error,
    'answers with no action receipt',
  );
  // HTTP compares header names without regard to letter case.
  for (
    const name of [
      ACTION_RECEIPT_SESSION_ID_HEADER,
      'action-receipt-session-id',
      'ACTION-RECEIPT-ACTIVITY-POSITION',
      'Content-Type',
      'content-type',
    ]
  ) {
    assertThrows(
      () =>
        defineControlOperation({
          ...touchNoteContract,
          success: { ...touchNoteContract.success, headers: z.object({ [name]: z.string() }) },
        }),
      Error,
      'which its route writes',
      `Expected ${name} refused`,
    );
  }
  assertThrows(
    () =>
      defineControlOperation({
        ...touchNoteContract,
        success: {
          ...touchNoteContract.success,
          headers: z.object({ Location: z.string(), location: z.string() }),
        },
      }),
    Error,
    'header twice',
  );
});

const touchNoteWithRefusalContract = defineControlOperation({
  operationId: 'touchNoteWithRefusal',
  method: 'POST',
  path: '/notes/{noteId}/touches',
  params: z.strictObject({ noteId: z.string() }),
  success: { status: 204, body: { kind: 'empty' }, actionReceipt: 'before_action' },
  refusals: { 409: controlRefusalSchema(['note_locked']) },
});

const readNoteContract = defineControlOperation({
  operationId: 'readNote',
  method: 'GET',
  path: '/notes/{noteId}',
  params: z.strictObject({ noteId: z.string() }),
  success: { status: 204, body: { kind: 'empty' } },
  refusals: {},
});

function createBoundSessionRegistrar(session: EmulationSession) {
  const routes = new Hono<SessionRouteContextTypes>();
  const caughtErrors: unknown[] = [];
  routes.onError((error, context) => {
    caughtErrors.push(error);
    return context.text('Injected test failure', 500);
  });
  const registrar = createSessionControlRegistrar(routes, '', (context, next) => {
    context.set('emulationSession', session);
    return next();
  });
  return { routes, registrar, app: routes, caughtErrors };
}

Deno.test('A root registrar rejects before_action contracts at compile time and runtime', () => {
  const routes = new Hono<SessionRouteContextTypes>();
  const rootRegistrar = createRootControlRegistrar(routes, '');

  assertThrows(
    () =>
      rootRegistrar.register(
        // @ts-expect-error A root registrar cannot accept a before_action receipt contract.
        touchNoteContract,
        () => ({ status: 204 }),
      ),
    Error,
    'captures a receipt outside a session',
  );
});

Deno.test('Session registrar enforces read, sync, prepared, and settling contracts at compile time', () => {
  const routes = new Hono<SessionRouteContextTypes>();
  const registrar = createSessionControlRegistrar(routes, '', (_context, next) => next());

  const _compileChecks = () => {
    // @ts-expect-error registerRead rejects non-GET contracts even when they declare no receipt.
    registrar.registerRead(deleteSessionContract, () => ({ status: 204 }));
    // @ts-expect-error registerRead rejects contracts declaring a before_action receipt.
    registrar.registerRead(touchNoteContract, () => ({ status: 204 }));
    // @ts-expect-error registerAction only accepts contracts with a before_action receipt.
    registrar.registerAction(readNoteContract, () => ({ status: 204 }));
    // @ts-expect-error registerAction handlers must be synchronous.
    registrar.registerAction(touchNoteContract, async () => {
      await Promise.resolve();
      return { status: 204 };
    });
    registrar.registerPreparedAction(touchNoteContract, {
      prepare: () => Promise.resolve('prepared'),
      // @ts-expect-error registerPreparedAction execute handlers must be synchronous.
      execute: async () => {
        await Promise.resolve();
        return { status: 204 };
      },
    });
    // @ts-expect-error registerSettlingAction admission handlers must be synchronous.
    registrar.registerSettlingAction(touchNoteWithRefusalContract, async () => {
      await Promise.resolve();
      return { status: 409, body: { reason: 'note_locked' } };
    });
    // @ts-expect-error registerSettlingAction immediate outcomes must be refusals, not successes.
    registrar.registerSettlingAction(touchNoteWithRefusalContract, () => ({ status: 204 }));
  };
  void _compileChecks;
});

Deno.test('ControlRouteRegistry rejects duplicates and leaves registry clean when registration fails', () => {
  const registry = new ControlRouteRegistry();
  const routes = new Hono<SessionRouteContextTypes>();
  const rootRegistrar = createRootControlRegistrar(routes, '', registry);
  const sessionRegistrar = createSessionControlRegistrar(
    routes,
    '',
    (_context, next) => next(),
    registry,
  );

  // A failed mount-path validation must not record the contract in the registry.
  const wrongMountRegistrar = createRootControlRegistrar(routes, '/wrong', registry);
  assertThrows(
    () => wrongMountRegistrar.register(deleteSessionContract, () => ({ status: 204 })),
    Error,
    'is not within /wrong',
  );
  assertEquals(registry.listRegisteredOperations(), []);

  rootRegistrar.register(readNoteContract, () => ({ status: 204 }));

  assertThrows(
    () =>
      sessionRegistrar.registerRead(
        defineControlOperation({
          ...readNoteContract,
          path: '/other-notes/{noteId}',
        }),
        () => ({ status: 204 }),
      ),
    Error,
    'Duplicate control operationId readNote',
  );

  assertThrows(
    () =>
      sessionRegistrar.registerRead(
        defineControlOperation({
          ...readNoteContract,
          operationId: 'readNoteAlias',
          path: '/notes/{otherId}',
          params: z.strictObject({ otherId: z.string() }),
        }),
        () => ({ status: 204 }),
      ),
    Error,
    'Duplicate control route GET /notes/{otherId} (readNoteAlias)',
  );
});

Deno.test('An entry an action records before it answers follows its receipt', async () => {
  using session = buildSessionServices({ id: 'receipts' });
  const { registrar, app } = createBoundSessionRegistrar(session);
  // Each action records a bot's call synchronously, as a held poll's delivery might be recorded
  // before the action's response is sent.
  registrar.registerAction(touchNoteContract, () => {
    recordCall(session);
    return { status: 204 };
  });

  const responses = [
    await app.request('http://notes.example/notes/1/touches', { method: 'POST' }),
    await app.request('http://notes.example/notes/1/touches', { method: 'POST' }),
  ];

  assertEquals(
    responses.map(({ headers }) => [
      headers.get('Action-Receipt-Session-Id'),
      headers.get('Action-Receipt-Activity-Position'),
    ]),
    [['receipts', '0'], ['receipts', '1']],
    'Expected each receipt to be the head before its action recorded its entry',
  );
});

Deno.test("A route writes its own headers over a handler's, whatever their letter case", async () => {
  using session = buildSessionServices({ id: 'receipts' });
  const { registrar, app } = createBoundSessionRegistrar(session);
  // A contract that `defineControlOperation` would refuse, as a handler its types do not describe.
  const contract = {
    ...touchNoteContract,
    success: {
      status: 200,
      body: { kind: 'json', schema: z.strictObject({}) },
      headers: z.object({ 'action-receipt-session-id': z.string(), 'content-type': z.string() }),
      actionReceipt: 'before_action',
    },
  } as const;
  registrar.registerAction(contract, () => ({
    status: 200,
    headers: { 'action-receipt-session-id': 'forged', 'content-type': 'text/plain' },
    body: {},
  }));

  const response = await app.request('http://notes.example/notes/1/touches', { method: 'POST' });
  await response.body?.cancel();

  assertEquals(
    [response.headers.get('Action-Receipt-Session-Id'), response.headers.get('Content-Type')],
    ['receipts', 'application/json'],
    "Expected the receipt and media type the route wrote, not joined to the handler's",
  );
});

Deno.test('registerSettlingAction awaits settlement strictly after publication and skips it on refusal or abort', async () => {
  using session = buildSessionServices({ id: 'settling' });
  const { registrar, app, caughtErrors } = createBoundSessionRegistrar(session);
  const events: string[] = [];
  let mode: 'settle' | 'refuse' | 'abort' = 'settle';
  const abortError = new Error('Injected settling abort');

  registrar.registerSettlingAction(touchNoteWithRefusalContract, () => {
    if (mode === 'refuse') {
      return { status: 409, body: { reason: 'note_locked' } };
    }
    recordCall(session);
    session.transactions.runAfterPublication(() => {
      events.push(`published:head=${session.botActivity.getHeadPosition()}`);
    });
    if (mode === 'abort') {
      throw abortError;
    }
    events.push('returned_waiter');
    return {
      settle: () => {
        events.push(`settled:head=${session.botActivity.getHeadPosition()}`);
        return Promise.resolve({ status: 204 as const });
      },
    };
  });

  const settledResponse = await app.request('http://notes.example/notes/1/touches', {
    method: 'POST',
  });
  assertEquals(settledResponse.status, 204);
  assertEquals(
    [
      settledResponse.headers.get('Action-Receipt-Session-Id'),
      settledResponse.headers.get('Action-Receipt-Activity-Position'),
    ],
    ['settling', '0'],
  );
  assertEquals(events, ['returned_waiter', 'published:head=1', 'settled:head=1']);

  mode = 'refuse';
  events.length = 0;
  const refusedResponse = await app.request('http://notes.example/notes/1/touches', {
    method: 'POST',
  });
  assertEquals(refusedResponse.status, 409);
  assertEquals(await refusedResponse.json(), { reason: 'note_locked' });
  assertEquals(refusedResponse.headers.get('Action-Receipt-Session-Id'), null);
  assertEquals(events, []);

  mode = 'abort';
  const abortedResponse = await app.request('http://notes.example/notes/1/touches', {
    method: 'POST',
  });
  await abortedResponse.body?.cancel();
  assertEquals(abortedResponse.status, 500);
  assertEquals(caughtErrors, [abortError]);
  assertEquals(events, []);
  assertEquals(session.botActivity.getHeadPosition(), 1);
});

Deno.test('registerPreparedAction handles session end before and during prepare, and rolls back on execute throw', async () => {
  using endedBefore = buildSessionServices({ id: 'ended-before' });
  endedBefore.end();
  let prepareRan = false;
  let executeRan = false;
  const beforeHarness = createBoundSessionRegistrar(endedBefore);
  beforeHarness.registrar.registerPreparedAction(touchNoteWithRefusalContract, {
    prepare: () => {
      prepareRan = true;
      return Promise.resolve('prepared');
    },
    execute: () => {
      executeRan = true;
      return { status: 204 };
    },
  });
  const endedBeforeResponse = await beforeHarness.app.request(
    'http://notes.example/notes/1/touches',
    { method: 'POST' },
  );
  assertEquals(endedBeforeResponse.status, 404);
  assertEquals(await endedBeforeResponse.json(), { reason: 'session_not_found' });
  assertEquals([prepareRan, executeRan], [false, false]);

  using endedDuring = buildSessionServices({ id: 'ended-during' });
  let signalAbortedDuringPrepare = false;
  let executeRanAfterEnd = false;
  const duringHarness = createBoundSessionRegistrar(endedDuring);
  duringHarness.registrar.registerPreparedAction(touchNoteWithRefusalContract, {
    prepare: (_request, activeSession, _context, signal) => {
      activeSession.end();
      signalAbortedDuringPrepare = signal.aborted;
      // Even a refusal prepared while the session ended must answer 404 session_not_found.
      return Promise.resolve({ refused: true as const });
    },
    execute: (_prepared) => {
      executeRanAfterEnd = true;
      return { status: 409, body: { reason: 'note_locked' as const } };
    },
  });
  const endedDuringResponse = await duringHarness.app.request(
    'http://notes.example/notes/1/touches',
    { method: 'POST' },
  );
  assertEquals(endedDuringResponse.status, 404);
  assertEquals(await endedDuringResponse.json(), { reason: 'session_not_found' });
  assertEquals([signalAbortedDuringPrepare, executeRanAfterEnd], [true, false]);

  using rollbackSession = buildSessionServices({ id: 'prepared-rollback' });
  const rollbackHarness = createBoundSessionRegistrar(rollbackSession);
  const executeError = new Error('Injected prepared execute failure');
  rollbackHarness.registrar.registerPreparedAction(touchNoteWithRefusalContract, {
    prepare: () => Promise.resolve('ok'),
    execute: () => {
      recordCall(rollbackSession);
      throw executeError;
    },
  });
  const rollbackResponse = await rollbackHarness.app.request(
    'http://notes.example/notes/1/touches',
    { method: 'POST' },
  );
  await rollbackResponse.body?.cancel();
  assertEquals(rollbackResponse.status, 500);
  assertEquals(rollbackHarness.caughtErrors, [executeError]);
  assertEquals(rollbackSession.botActivity.getHeadPosition(), 0);
});

/** Records a call of a bot that does not exist, which the log takes as given. */
function recordCall(session: EmulationSession): void {
  session.botActivity.recordBotApiCall({
    botId: 1,
    method: 'getMe',
    requestedMethod: 'getMe',
    via: 'http',
    parameters: {},
    uploadedFiles: [],
    answer: { ok: true, result: true },
  });
}
