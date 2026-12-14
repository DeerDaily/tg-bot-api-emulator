/**
 * Calls control API operations as their contracts declare them: the method, the path with its
 * parameters, the query and the JSON body come from the contract, and the success response is read
 * by its kind, as JSON the contract's schema checks, as no content, or as bytes. An operation whose
 * contract declares an action receipt is called as an action, which returns the receipt as well.
 */
import type { z } from 'zod';

import type { ActionReceiptSource } from '../../src/api/contracts/action_receipts.ts';
import {
  type BytesSuccessContract,
  type ControlOperationContract,
  type ControlOperationRequest,
  type EmptySuccessContract,
  type JsonSuccessContract,
  readPathPlaceholders,
} from '../../src/api/contracts/operation_contract.ts';
import type { ActionOutcome, ActionReceipt, RequestDetails } from './types.ts';
import {
  requestBytes,
  requestEmptyAction,
  requestEmptyResponse,
  requestJson,
  requestJsonAction,
} from './utils.ts';

/** Where and how a client sends control requests. */
export interface ControlOperationTransport {
  /** The emulator's root URL, ending in `/`, which contract paths are relative to. */
  readonly serverRoot: URL;
  readonly fetch: typeof globalThis.fetch;
}

/** A contract of an operation that acts, whose success answers with an action receipt. */
type ActingContract = ControlOperationContract & {
  readonly success: { readonly actionReceipt: ActionReceiptSource };
};

/**
 * A contract of an operation whose success answers with no action receipt, such as a read or
 * ending a session.
 */
type NonActingContract = ControlOperationContract & {
  readonly success: { readonly actionReceipt?: undefined };
};

/** How a call of an operation whose success response is JSON is made. */
interface JsonOperationCallOptions {
  /**
   * Abandons the call when it aborts, as `requestJson` describes, such as a bot activity read that
   * a wait no longer needs.
   */
  readonly signal?: AbortSignal;
}

/**
 * Calls an operation without an action receipt whose success response is JSON, and returns it as
 * the contract reads it.
 */
export function callJsonOperation<Contract extends JsonSuccessContract & NonActingContract>(
  transport: ControlOperationTransport,
  contract: Contract,
  request: ControlOperationRequest<Contract>,
  { signal }: JsonOperationCallOptions = {},
): Promise<z.output<Contract['success']['body']['schema']>> {
  return requestJson<Contract['success']['body']['schema']>(transport.fetch, {
    method: contract.method,
    url: buildOperationUrl(transport.serverRoot, contract, request),
    expectedStatus: contract.success.status,
    responseSchema: contract.success.body.schema,
    body: request.body,
    ...(signal === undefined ? {} : { signal }),
  });
}

/**
 * Calls an action whose success response is JSON, and returns the JSON as the contract reads it,
 * with the action's receipt.
 */
export function callJsonAction<Contract extends JsonSuccessContract & ActingContract>(
  transport: ControlOperationTransport,
  contract: Contract,
  request: ControlOperationRequest<Contract>,
): Promise<ActionOutcome<z.output<Contract['success']['body']['schema']>>> {
  return callRefinedJsonAction<Contract, Contract['success']['body']['schema']>(
    transport,
    contract,
    request,
    contract.success.body.schema,
  );
}

/**
 * Calls an action whose success response is JSON, and returns the JSON as `responseSchema` reads
 * it, with the action's receipt. `responseSchema` is the contract's schema refined to what the call
 * promises, such as a message of the chat it sends to; a response the refinement refuses fails as
 * one that breaks the contract does, with the response's status and raw body.
 */
export function callRefinedJsonAction<
  Contract extends JsonSuccessContract & ActingContract,
  Schema extends Contract['success']['body']['schema'],
>(
  transport: ControlOperationTransport,
  contract: Contract,
  request: ControlOperationRequest<Contract>,
  responseSchema: Schema,
): Promise<ActionOutcome<z.output<Schema>>> {
  const { url, verifyReceipt } = prepareActionCall(transport, contract, request);
  return requestJsonAction<Schema>(transport.fetch, {
    method: contract.method,
    url,
    expectedStatus: contract.success.status,
    responseSchema,
    body: request.body,
    verifyReceipt,
  });
}

/** Calls an operation without an action receipt whose success response has no content. */
export function callEmptyOperation<Contract extends EmptySuccessContract & NonActingContract>(
  transport: ControlOperationTransport,
  contract: Contract,
  request: ControlOperationRequest<Contract>,
): Promise<void> {
  return requestEmptyResponse(transport.fetch, {
    method: contract.method,
    url: buildOperationUrl(transport.serverRoot, contract, request),
    expectedStatus: contract.success.status,
    body: request.body,
  });
}

/** Calls an action whose success response has no content, and returns the action's receipt. */
export function callEmptyAction<Contract extends EmptySuccessContract & ActingContract>(
  transport: ControlOperationTransport,
  contract: Contract,
  request: ControlOperationRequest<Contract>,
): Promise<ActionReceipt> {
  const { url, verifyReceipt } = prepareActionCall(transport, contract, request);
  return requestEmptyAction(transport.fetch, {
    method: contract.method,
    url,
    expectedStatus: contract.success.status,
    body: request.body,
    verifyReceipt: (receipt) => verifyReceipt(receipt, undefined),
  });
}

/**
 * Calls an operation whose success response is bytes, and returns them once their media type is
 * within the contract's range.
 */
export function callBytesOperation<Contract extends BytesSuccessContract & NonActingContract>(
  transport: ControlOperationTransport,
  contract: Contract,
  request: ControlOperationRequest<Contract>,
): Promise<Uint8Array> {
  return requestBytes(transport.fetch, {
    method: contract.method,
    url: buildOperationUrl(transport.serverRoot, contract, request),
    expectedStatus: contract.success.status,
    mediaTypeRange: contract.success.body.mediaTypeRange,
    body: request.body,
  });
}

/** The method and absolute URL of a call of an operation, as an error describes the request. */
export function describeOperationCall(
  transport: ControlOperationTransport,
  contract: ControlOperationContract,
  request: { readonly params?: object; readonly query?: object },
): RequestDetails {
  return {
    method: contract.method,
    url: buildOperationUrl(transport.serverRoot, contract, request),
  };
}

/**
 * Snapshots an action's path parameters once so URL construction and action-receipt verification
 * observe the exact same parameter values.
 */
function prepareActionCall(
  transport: ControlOperationTransport,
  contract: ActingContract,
  request: { readonly params?: object; readonly query?: object },
): {
  readonly url: string;
  readonly verifyReceipt: (receipt: ActionReceipt, body: unknown) => string | undefined;
} {
  const parameterValues = snapshotParams(request.params);
  const verifyReceipt = createActionReceiptVerifier(contract, parameterValues);
  const url = buildOperationUrlFromParams(
    transport.serverRoot,
    contract,
    parameterValues,
    request.query,
  );
  return { url, verifyReceipt };
}

function snapshotParams(params: object | undefined): ReadonlyMap<string, unknown> {
  return new Map(Object.entries(params ?? {}));
}

function buildOperationUrl(
  serverRoot: URL,
  contract: ControlOperationContract,
  { params, query }: { readonly params?: object; readonly query?: object },
): string {
  return buildOperationUrlFromParams(serverRoot, contract, snapshotParams(params), query);
}

/**
 * The absolute URL of a request: the contract's path with each placeholder replaced by its
 * encoded parameter, and the query's parameters, which an omitted optional one is left out of.
 * A single-valued parameter is written as its text, an integer in decimal digits, or a boolean as
 * `true` or `false`; a `deepObject` one as a `name[member]=text` pair per member; and a `json` one
 * as the text `JSON.stringify` writes, which runs any `toJSON` hook its value has.
 *
 * @throws {TypeError} when a parameter's value is not one its serialization writes, which only a
 * value its type does not describe can be.
 */
function buildOperationUrlFromParams(
  serverRoot: URL,
  contract: ControlOperationContract,
  parameterValues: ReadonlyMap<string, unknown>,
  query: object | undefined,
): string {
  let path: string = contract.path;
  for (const name of readPathPlaceholders(contract.path)) {
    path = path.replace(
      `{${name}}`,
      encodeURIComponent(writeParameterText(contract, name, parameterValues.get(name))),
    );
  }
  const url = new URL(path.slice(1), serverRoot);
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    const serialization = contract.querySerialization !== undefined &&
        Object.hasOwn(contract.querySerialization, name)
      ? contract.querySerialization[name]
      : undefined;
    switch (serialization) {
      case undefined:
        url.searchParams.append(name, writeParameterText(contract, name, value));
        break;
      case 'deepObject':
        for (const [member, memberValue] of readObjectMembers(contract, name, value)) {
          url.searchParams.append(
            `${name}[${member}]`,
            writeParameterText(contract, `${name}[${member}]`, memberValue),
          );
        }
        break;
      case 'json':
        url.searchParams.append(name, JSON.stringify(value));
        break;
      default: {
        const unhandledSerialization: never = serialization;
        throw new Error(`Unhandled query parameter serialization: ${unhandledSerialization}`);
      }
    }
  }
  return url.href;
}

/** The text of a single-valued parameter: text as it is, or a finite number's or boolean's. */
function writeParameterText(
  contract: ControlOperationContract,
  name: string,
  value: unknown,
): string {
  if (typeof value === 'string') return value;
  if ((typeof value === 'number' && Number.isFinite(value)) || typeof value === 'boolean') {
    return String(value);
  }
  throw new TypeError(
    `${contract.operationId} takes its ${name} parameter as text, a number, or a boolean`,
  );
}

function createActionReceiptVerifier(
  contract: ActingContract,
  parameterValues: ReadonlyMap<string, unknown>,
): (receipt: ActionReceipt, body: unknown) => string | undefined {
  const receiptSource = contract.success.actionReceipt;
  switch (receiptSource) {
    case 'before_action': {
      const expectedSessionId = readRequestSessionId(contract, parameterValues);
      return (receipt) =>
        receipt.sessionId === expectedSessionId
          ? undefined
          : `an action receipt for session ${receipt.sessionId}, expected ${expectedSessionId}`;
    }
    case 'session_creation':
      return (receipt, body) => {
        const createdSessionId = readCreatedSessionId(body);
        if (createdSessionId === undefined) {
          return 'no created session ID to verify its action receipt against';
        }
        if (receipt.sessionId !== createdSessionId) {
          return `an action receipt for session ${receipt.sessionId}, expected created session ${createdSessionId}`;
        }
        if (receipt.activityPosition !== 0) {
          return `a session-creation action receipt at activity position ${receipt.activityPosition}, expected 0`;
        }
        return undefined;
      };
    default: {
      const unhandledSource: never = receiptSource;
      throw new Error(`Unhandled action receipt source: ${unhandledSource}`);
    }
  }
}

function readRequestSessionId(
  contract: ActingContract,
  parameterValues: ReadonlyMap<string, unknown>,
): string {
  const sessionId = parameterValues.get('sessionId');
  if (typeof sessionId === 'string') {
    return sessionId;
  }
  throw new TypeError(`${contract.operationId} requires a string sessionId path parameter`);
}

function readCreatedSessionId(body: unknown): string | undefined {
  if (body !== null && typeof body === 'object' && 'id' in body && typeof body.id === 'string') {
    return body.id;
  }
  return undefined;
}

function readObjectMembers(
  contract: ControlOperationContract,
  name: string,
  value: unknown,
): [member: string, value: unknown][] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`${contract.operationId} takes its ${name} parameter as an object`);
  }
  return Object.entries(value);
}
