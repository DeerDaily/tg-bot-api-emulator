/**
 * The control operations' contracts and the hand-written OpenAPI document describe each operation
 * alike: its route, parameters, request body, statuses, headers and bodies. Neither is generated
 * from the other, so this check is what keeps them in step.
 */
import { assertEquals } from '@std/assert';
import { z } from 'zod';

import { getPrivateMessageHistoryContract } from '../src/api/contracts/account_messages.ts';
import { createAccountContract } from '../src/api/contracts/accounts.ts';
import { createBotContract } from '../src/api/contracts/bots.ts';
import { supergroupMessageSchema } from '../src/api/contracts/chat_messages.ts';
import { controlRefusalSchema } from '../src/api/contracts/control_errors.ts';
import {
  type ControlOperationContract,
  defineControlOperation,
} from '../src/api/contracts/operation_contract.ts';
import { createSessionContract, deleteSessionContract } from '../src/api/contracts/sessions.ts';
import { composeEmulationApi } from '../src/api/mod.ts';
import { listBotApiMethodNames } from '../src/api/sessions/bot_api/method_catalogue.ts';
import { QUEUEABLE_SERVER_ERROR_CODES } from '../src/protocol/bot_control.ts';
import { findContractDrift } from './support/control_contract_consistency/contract_drift.ts';
import { discoverControlOperationContracts } from './support/control_contract_consistency/discover_contracts.ts';
import {
  describeSchemaDifferences,
  JsonSchemaCanonicalizer,
} from './support/control_contract_consistency/json_schema_canonical_form.ts';
import { readWireJsonSchema } from './support/control_contract_consistency/wire_json_schema.ts';
import { JsonSchemaValidator } from './support/openapi_conformance/json_schema_validator.ts';
import {
  type DocumentedOperation,
  readOpenApiDocument,
} from './support/openapi_conformance/openapi_document.ts';

const CONTROL_OPERATION_CONTRACTS = await discoverControlOperationContracts();
const document = readOpenApiDocument();
const canonicalizer = new JsonSchemaCanonicalizer(
  document.schemaFiles,
  new JsonSchemaValidator(new Map()),
);

Deno.test('Discovered control contracts match every documented control operation bidirectionally', () => {
  const documentedControlOps = document.operations.filter(({ pathTemplate }) =>
    !pathTemplate.includes('/bot-api/')
  );
  const summarizeContract = (contract: ControlOperationContract) =>
    `${contract.operationId} (${contract.method} ${contract.path})`;
  const summarizeDocumented = (operation: DocumentedOperation) =>
    `${operation.operationId} (${operation.method.toUpperCase()} ${operation.pathTemplate})`;

  assertEquals(
    CONTROL_OPERATION_CONTRACTS.map(summarizeContract).sort(),
    documentedControlOps.map(summarizeDocumented).sort(),
    'Expected src/api/contracts/*.ts to declare the exact set of OpenAPI control operations',
  );
});

Deno.test('Composed emulation API mounts every discovered control contract and routes each session path to requireSession', async () => {
  const { api, registeredOperations } = composeEmulationApi({
    sessionLifecycle: {
      createSession: () => {
        throw new Error('The reachability probe creates no session');
      },
      endSession: () => false,
      getSessionById: () => undefined,
    },
    publicOrigin: 'http://emulator.test',
  });
  const summarizeContract = (contract: ControlOperationContract) =>
    `${contract.operationId} (${contract.method} ${contract.path})`;

  assertEquals(
    registeredOperations.map(summarizeContract).sort(),
    CONTROL_OPERATION_CONTRACTS.map(summarizeContract).sort(),
    'Expected composeEmulationApi() to mount the exact set of discovered control contracts',
  );

  // Every session-scoped contract must reach requireSession (404 session_not_found), never 404 route_not_found.
  const sessionContracts = CONTROL_OPERATION_CONTRACTS.filter((contract) =>
    contract.path.startsWith('/sessions/{sessionId}/')
  );
  const reachabilityProblems: string[] = [];
  for (const contract of sessionContracts) {
    const concretePath = contract.path
      .replace('{sessionId}', 'missing-session')
      .replace(/\{[^{}]+\}/g, '1');
    const response = await api.request(concretePath, { method: contract.method });
    const rawBody = await response.text();
    let parsedReason: unknown;
    try {
      parsedReason = (JSON.parse(rawBody) as { readonly reason?: unknown }).reason;
    } catch {
      reachabilityProblems.push(
        `${contract.operationId} (${contract.method} ${concretePath}): expected JSON 404 session_not_found, got ${response.status} non-JSON body ${
          JSON.stringify(rawBody)
        }`,
      );
      continue;
    }
    if (response.status !== 404 || parsedReason !== 'session_not_found') {
      reachabilityProblems.push(
        `${contract.operationId} (${contract.method} ${concretePath}): expected 404 session_not_found, got ${response.status} ${rawBody}`,
      );
    }
  }
  assertEquals(
    reachabilityProblems,
    [],
    `Unreachable session control routes:\n${reachabilityProblems.join('\n')}`,
  );

  // Root routes are mounted and distinct from unmounted paths / wrong methods / trailing slashes.
  const createSessionBadBody = await api.request('/sessions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ upload_profile: 'invalid' }),
  });
  assertEquals(createSessionBadBody.status, 400);
  assertEquals((await createSessionBadBody.json()).reason, 'invalid_request');

  const deleteMissingSession = await api.request('/sessions/missing-session', { method: 'DELETE' });
  assertEquals(deleteMissingSession.status, 404);
  assertEquals(await deleteMissingSession.json(), { reason: 'session_not_found' });

  for (
    const [method, path] of [
      ['DELETE', '/sessions'],
      ['GET', '/sessions/missing-session/nonexistent'],
      ['GET', '/sessions/missing-session/accounts/1/unknown'],
      ['POST', '/sessions/missing-session/accounts/'],
    ] as const
  ) {
    const response = await api.request(path, { method });
    assertEquals(
      [response.status, await response.json()],
      [404, { reason: 'route_not_found' }],
      `Expected ${method} ${path} to answer 404 route_not_found`,
    );
  }
});

Deno.test('Every implemented Bot API method has a POST OpenAPI entry documenting 429 and all queueable server errors', () => {
  const botApiMethodPrefix = '/sessions/{sessionId}/bot-api/bot{token}/';
  const documentedBotApiPosts = document.operations.filter(({ method, pathTemplate }) =>
    method === 'post' &&
    pathTemplate.startsWith(botApiMethodPrefix) &&
    !pathTemplate.endsWith('/{method}')
  );
  const documentedMethodsByName = new Map(
    documentedBotApiPosts.map((operation) => [
      operation.pathTemplate.slice(botApiMethodPrefix.length),
      operation,
    ]),
  );
  const implementedMethods = [...listBotApiMethodNames()].sort();
  assertEquals(
    [...documentedMethodsByName.keys()].sort(),
    implementedMethods,
    'Expected OpenAPI Bot API POST operations to match listBotApiMethodNames() in src/api/sessions/bot_api/method_catalogue.ts',
  );

  const botApiErrorSchemaUrl = new URL(
    '../openapi/components/schemas/BotApiErrorResponse.yaml',
    import.meta.url,
  ).href;
  const expectedErrorSchema = canonicalizer.canonicalize({ $ref: botApiErrorSchemaUrl });
  const expectedRetryAfterSchema = canonicalizer.canonicalize({ type: 'integer', minimum: 1 });
  const requiredErrorStatuses = [429, ...QUEUEABLE_SERVER_ERROR_CODES];
  const problems: string[] = [];

  for (const methodName of implementedMethods) {
    const operation = documentedMethodsByName.get(methodName)!;
    const pathFile = `openapi/paths/sessions_{sessionId}_bot-api_bot{token}_${methodName}.yaml`;
    for (const statusCode of requiredErrorStatuses) {
      const status = String(statusCode);
      const response = operation.responses.get(status);
      if (response === undefined) {
        problems.push(
          `${pathFile}: missing '${status}' response (required by src/protocol/bot_control.ts)`,
        );
        continue;
      }
      const mediaType = response.content.get('application/json');
      if (mediaType?.schema === undefined) {
        problems.push(`${pathFile}: response '${status}' must define application/json schema`);
        continue;
      }
      const canonical = canonicalizer.canonicalize(mediaType.schema);
      if (describeSchemaDifferences(expectedErrorSchema, canonical).length > 0) {
        problems.push(
          `${pathFile}: response '${status}' must reference BotApiErrorResponse.yaml`,
        );
      }
      if (statusCode === 429) {
        const retryAfter = response.headers.get('retry-after');
        const retryAfterSchema = retryAfter?.schema === undefined
          ? undefined
          : canonicalizer.canonicalize(retryAfter.schema);
        if (
          retryAfter?.required !== true ||
          retryAfterSchema === undefined ||
          describeSchemaDifferences(expectedRetryAfterSchema, retryAfterSchema).length > 0
        ) {
          problems.push(
            `${pathFile}: response '429' must declare required Retry-After integer header with minimum 1 (BotApiRateLimited.yaml)`,
          );
        }
      } else if (response.headers.has('retry-after')) {
        problems.push(
          `${pathFile}: response '${status}' must not declare Retry-After header (use BotApiServerError.yaml)`,
        );
      }
    }
  }
  assertEquals(problems, [], `Bot API OpenAPI error-response gaps:\n${problems.join('\n')}`);
});

Deno.test('Swapping PrivateMessage and SupergroupMessage in a history contract is drift', () => {
  const wrongHistoryContract = defineControlOperation({
    ...getPrivateMessageHistoryContract,
    success: {
      status: 200,
      body: {
        kind: 'json',
        schema: z.strictObject({ messages: z.array(supergroupMessageSchema) }),
      },
    },
  });

  const drift = findContractDrift(
    wrongHistoryContract,
    [findOperation('getPrivateMessageHistory')],
    canonicalizer,
  );

  assertDrift(drift, [
    'response 200 /properties/messages/items/x-telegram-type-variant: the contract has "supergroup", the document has "private"',
  ]);
});

for (const contract of CONTROL_OPERATION_CONTRACTS) {
  Deno.test(`The ${contract.operationId} contract agrees with the OpenAPI document`, () => {
    const drift = findContractDrift(contract, document.operations, canonicalizer);
    if (drift.length > 0) {
      throw new Error(`Expected no drift for ${contract.operationId}:\n${drift.join('\n')}`);
    }
  });
}

Deno.test('A field only the contract has, or only the document has, is drift', () => {
  const documented = findOperation('createAccount');
  const contractWithNickname = defineControlOperation({
    ...createAccountContract,
    body: {
      required: true,
      schema: z.strictObject({ first_name: z.string().min(1).max(64), nickname: z.string() }),
    },
  });

  const drift = findContractDrift(contractWithNickname, [documented], canonicalizer);

  for (
    const expected of [
      'request body /properties/nickname: the contract has {"type":"string"}, the document has nothing',
      'request body /properties/phone_number: the contract has nothing, the document has',
    ]
  ) {
    if (!drift.some((difference) => difference.startsWith(expected))) {
      throw new Error(`Expected drift starting ${expected}, found:\n${drift.join('\n')}`);
    }
  }
});

Deno.test('A changed limit, default or required field is drift', () => {
  const documented = findOperation('createSession');
  const contract = defineControlOperation({
    ...createSessionContract,
    body: {
      required: true,
      schema: z.strictObject({ upload_profile: z.enum(['cloud', 'local']).default('local') }),
    },
  });
  const accountContract = defineControlOperation({
    ...createAccountContract,
    body: {
      ...createAccountContract.body,
      schema: createAccountContract.body.schema.extend({ first_name: z.string().min(1).max(65) }),
    },
  });

  const drift = [
    ...findContractDrift(contract, [documented], canonicalizer),
    ...findContractDrift(accountContract, [findOperation('createAccount')], canonicalizer),
  ];

  assertDrift(drift, [
    'request body: the contract requires it',
    'request body /properties/upload_profile/default: the contract has "local", the document has "cloud"',
    'request body /properties/first_name/maxLength: the contract has 65, the document has 64',
  ]);
});

Deno.test('A status, reason or header only one side declares is drift', () => {
  const documented = findOperation('createBot');
  const contract = defineControlOperation({
    ...createBotContract,
    success: { ...createBotContract.success, headers: undefined },
    refusals: {
      400: createBotContract.refusals[400],
      404: createBotContract.refusals[404],
      409: controlRefusalSchema(['username_taken', 'username_reserved']),
      422: controlRefusalSchema(['bot_unwanted']),
    },
  });

  const drift = findContractDrift(contract, [documented], canonicalizer);

  assertDrift(drift, [
    'response 507: only the document has it',
    'response 422: only the contract has it',
    'response 201 header location: only the document has it',
    'response 409 /properties/reason/const: the contract has nothing, the document has "username_taken"',
    'response 409 /properties/reason/enum: the contract has ["username_reserved","username_taken"], the document has nothing',
  ]);
});

Deno.test('An action receipt only one side declares is drift', () => {
  const contractWithoutReceipt = defineControlOperation({
    ...createBotContract,
    success: { ...createBotContract.success, actionReceipt: undefined },
  });
  const contractWithReceipt = defineControlOperation({
    ...deleteSessionContract,
    success: { ...deleteSessionContract.success, actionReceipt: 'before_action' },
  });

  const drift = [
    ...findContractDrift(contractWithoutReceipt, [findOperation('createBot')], canonicalizer),
    ...findContractDrift(contractWithReceipt, [findOperation('deleteSession')], canonicalizer),
  ];

  assertDrift(drift, [
    'response 201 header action-receipt-session-id: only the document has it',
    'response 201 header action-receipt-activity-position: only the document has it',
    'response 204 header action-receipt-session-id: only the contract has it',
    'response 204 header action-receipt-activity-position: only the contract has it',
  ]);
});

Deno.test('A header the contract declares in two letter cases is drift', () => {
  const documented = findOperation('createBot');
  // A contract that `defineControlOperation` would refuse, compared as it stands.
  const contract: ControlOperationContract = {
    ...createBotContract,
    success: {
      ...createBotContract.success,
      headers: z.object({ Location: z.string(), location: z.string() }),
    },
  };

  const drift = findContractDrift(contract, [documented], canonicalizer);

  if (!drift.includes('response 201 header location: the contract declares it twice')) {
    throw new Error(`Expected the repeated header as drift, found:\n${drift.join('\n')}`);
  }
});

Deno.test('A wire schema whose JSON Schema would leave out a check is refused', () => {
  const cases: readonly (readonly [label: string, schema: z.ZodType])[] = [
    ['a refinement', z.strictObject({ name: z.string().refine((name) => name !== 'root') })],
    ['a transform', z.strictObject({ count: z.string().transform(Number) })],
    ['a coercion', z.strictObject({ count: z.coerce.number() })],
  ];
  for (const [label, schema] of cases) {
    let refused = false;
    try {
      readWireJsonSchema(schema, 'input');
    } catch {
      refused = true;
    }
    if (!refused) throw new Error(`Expected a wire schema with ${label} to be refused`);
  }
});

function findOperation(operationId: string): DocumentedOperation {
  const operation = document.operations.find((item) => item.operationId === operationId);
  if (operation === undefined) throw new Error(`The document has no operation ${operationId}`);
  return operation;
}

function assertDrift(drift: readonly string[], expected: readonly string[]): void {
  const sortedDrift = [...drift].sort();
  const sortedExpected = [...expected].sort();
  assertEquals(
    sortedDrift,
    sortedExpected,
    `Expected exactly this drift:\n${sortedExpected.join('\n')}\nfound:\n${sortedDrift.join('\n')}`,
  );
}
