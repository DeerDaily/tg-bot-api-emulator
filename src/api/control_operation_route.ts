/**
 * Registers control routes from their operations' contracts: the route's method and path come from
 * the contract, the request is decoded by its wire schemas, the handler's response is typed by the
 * responses it declares, and each action's execution lifecycle is declared explicitly rather than
 * inferred from whether a handler happens to be `async`.
 */
import type { Context, Hono, MiddlewareHandler } from 'hono';

import {
  type ControlOperationContract,
  type ControlOperationRefusal,
  type ControlOperationResponse,
  type DecodedControlRequest,
  readPathPlaceholders,
} from './contracts/operation_contract.ts';
import { isContentTypeInRange } from '../http_grammar/media_type.ts';
import type { EmulationSession } from '../session/emulation_session.ts';
import {
  invalidControlRequestResponse,
  sessionNotFoundResponse,
} from './control_error_response.ts';
import {
  type ActionReceipt,
  captureActionReceipt,
  createdSessionReceipt,
  writeActionReceiptHeaders,
} from './sessions/action_receipt.ts';
import {
  createPathParameterReader,
  createQueryReader,
  type PathParameterReader,
  type QueryReader,
} from './control_parameter_reading.ts';
import type { ControlRequestInputReading } from './sessions/control_request_input.ts';
import { readJsonRequestBody } from './sessions/json_request_body.ts';
import type { SessionRouteContextTypes } from './sessions/session_route_context_types.ts';

/** A control operation served outside a session (e.g. session creation or deletion). */
type RootControlOperationContract = ControlOperationContract & {
  readonly success: { readonly actionReceipt?: 'session_creation' | undefined };
};

/** A read-only session control operation (`GET` without an action receipt). */
type SessionReadContract = ControlOperationContract & {
  readonly method: 'GET';
  readonly success: { readonly actionReceipt?: undefined };
};

/** A session-scoped acting control operation whose success carries a `before_action` receipt. */
type SessionActionContract = ControlOperationContract & {
  readonly success: { readonly actionReceipt: 'before_action' };
};

type RootControlOperationHandler<Contract extends RootControlOperationContract> = (
  request: DecodedControlRequest<Contract>,
  context: Context,
) => ControlOperationResponse<Contract> | Promise<ControlOperationResponse<Contract>>;

type SessionReadHandler<Contract extends SessionReadContract> = (
  request: DecodedControlRequest<Contract>,
  session: EmulationSession,
  context: Context<SessionRouteContextTypes>,
) => ControlOperationResponse<Contract> | Promise<ControlOperationResponse<Contract>>;

/** Synchronous acting handler executed inside `session.transactions.execute`. */
type SessionSyncActionHandler<Contract extends SessionActionContract> = (
  request: DecodedControlRequest<Contract>,
  session: EmulationSession,
  context: Context<SessionRouteContextTypes>,
) => ControlOperationResponse<Contract>;

/**
 * Two-phase acting operation whose async read-only `prepare` runs before the commit transaction,
 * followed by synchronous `execute` inside one `session.transactions.execute` commit boundary.
 */
interface SessionPreparedAction<Contract extends SessionActionContract, Prepared> {
  readonly prepare: (
    request: DecodedControlRequest<Contract>,
    session: EmulationSession,
    context: Context<SessionRouteContextTypes>,
    signal: AbortSignal,
  ) => Promise<Prepared>;
  readonly execute: (
    prepared: NoInfer<Prepared>,
    session: EmulationSession,
    context: Context<SessionRouteContextTypes>,
  ) => ControlOperationResponse<Contract>;
}

/**
 * Outcome of a synchronously admitted settling action: an immediate refusal (carrying no receipt
 * and skipping settlement), or a read-only `settle` callback awaited strictly after publication.
 */
type SessionSettlingActionOutcome<Contract extends SessionActionContract> =
  | ControlOperationRefusal<Contract>
  | { readonly settle: () => Promise<ControlOperationResponse<Contract>> };

type SessionSettlingActionHandler<Contract extends SessionActionContract> = (
  request: DecodedControlRequest<Contract>,
  session: EmulationSession,
  context: Context<SessionRouteContextTypes>,
) => SessionSettlingActionOutcome<Contract>;

/** A response as the route serializes it, whichever operation's it is. */
interface SerializableResponse {
  readonly status: number;
  readonly headers?: Readonly<Record<string, unknown>>;
  readonly body?: unknown;
  readonly mediaType?: string;
  /** The session a success created, which its receipt names when the contract says so. */
  readonly createdSessionId?: string;
  readonly then?: never;
}

type SerializableSettlingOutcome =
  | SerializableResponse
  | {
    readonly settle: () => Promise<SerializableResponse>;
    readonly then?: never;
  };

/** The media type of a JSON body, as control routes answer with it. */
const JSON_MEDIA_TYPE = 'application/json';

/**
 * Tracks every control operation registered on an API instance, rejecting duplicate `operationId`s
 * and duplicate `METHOD path` templates (including templates differing only in placeholder names).
 */
export class ControlRouteRegistry {
  readonly #contracts: ControlOperationContract[] = [];
  readonly #seenOperationIds = new Set<string>();
  readonly #seenNormalizedRoutes = new Set<string>();

  record(contract: ControlOperationContract): void {
    if (this.#seenOperationIds.has(contract.operationId)) {
      throw new Error(`Duplicate control operationId ${contract.operationId}`);
    }
    const routeKey = `${contract.method} ${normalizeRouteTemplate(contract.path)}`;
    if (this.#seenNormalizedRoutes.has(routeKey)) {
      throw new Error(
        `Duplicate control route ${contract.method} ${contract.path} (${contract.operationId})`,
      );
    }
    this.#seenOperationIds.add(contract.operationId);
    this.#seenNormalizedRoutes.add(routeKey);
    this.#contracts.push(contract);
  }

  listRegisteredOperations(): readonly ControlOperationContract[] {
    return [...this.#contracts];
  }
}

/** Registers root-level control operations served outside a session. */
interface RootControlRegistrar {
  register<Contract extends RootControlOperationContract>(
    contract: Contract,
    handle: NoInfer<RootControlOperationHandler<Contract>>,
  ): void;
}

/**
 * Registers session-scoped control operations with session-lookup middleware attached to each
 * route and an explicit execution lifecycle for reads, synchronous actions, prepared actions, and
 * settling actions.
 */
export interface SessionControlRegistrar {
  registerRead<Contract extends SessionReadContract>(
    contract: Contract,
    handle: NoInfer<SessionReadHandler<Contract>>,
  ): void;
  registerAction<Contract extends SessionActionContract>(
    contract: Contract,
    handle: NoInfer<SessionSyncActionHandler<Contract>>,
  ): void;
  registerPreparedAction<Contract extends SessionActionContract, Prepared>(
    contract: Contract,
    action: SessionPreparedAction<Contract, Prepared>,
  ): void;
  registerSettlingAction<Contract extends SessionActionContract>(
    contract: Contract,
    handle: NoInfer<SessionSettlingActionHandler<Contract>>,
  ): void;
}

/**
 * Creates a registrar for root-level control operations mounted under `mountPath`, rejecting
 * `before_action` contracts at compile time and duplicate operations at registration time.
 */
export function createRootControlRegistrar(
  routes: Hono<SessionRouteContextTypes>,
  mountPath: string,
  registry: ControlRouteRegistry = new ControlRouteRegistry(),
): RootControlRegistrar {
  return {
    register<Contract extends RootControlOperationContract>(
      contract: Contract,
      handle: NoInfer<RootControlOperationHandler<Contract>>,
    ): void {
      assertRootOperationReceipt(contract);
      const routePath = toRoutePath(contract, mountPath);
      const parameterReaders = createParameterReaders(contract);
      registry.record(contract);
      routes.on(contract.method, routePath, async (context) => {
        const request = await decodeControlRequest(contract, parameterReaders, context);
        if (!request.valid) {
          return invalidControlRequestResponse(context, request.issues);
        }
        const response: SerializableResponse = await handle(request.value, context);
        return serializeControlResponse(contract, response, undefined);
      });
    },
  };
}

/**
 * Creates a registrar for session-scoped control operations mounted under `mountPath`. Every route
 * registered through it runs `requireSession` before decoding and receives the resolved
 * `EmulationSession` directly.
 */
export function createSessionControlRegistrar(
  routes: Hono<SessionRouteContextTypes>,
  mountPath: string,
  requireSession: MiddlewareHandler<SessionRouteContextTypes>,
  registry: ControlRouteRegistry = new ControlRouteRegistry(),
): SessionControlRegistrar {
  function registerSessionRoute<Contract extends ControlOperationContract>(
    contract: Contract,
    run: (
      request: DecodedControlRequest<Contract>,
      session: EmulationSession,
      context: Context<SessionRouteContextTypes>,
    ) => Response | Promise<Response>,
  ): void {
    const routePath = toRoutePath(contract, mountPath);
    const parameterReaders = createParameterReaders(contract);
    registry.record(contract);
    routes.on(contract.method, routePath, requireSession, async (context) => {
      const request = await decodeControlRequest(contract, parameterReaders, context);
      if (!request.valid) {
        return invalidControlRequestResponse(context, request.issues);
      }
      const session = readBoundSession(contract, context);
      return await run(request.value, session, context);
    });
  }

  return {
    registerRead<Contract extends SessionReadContract>(
      contract: Contract,
      handle: NoInfer<SessionReadHandler<Contract>>,
    ): void {
      registerSessionRoute(contract, async (request, session, context) => {
        const response: SerializableResponse = await handle(request, session, context);
        return serializeControlResponse(contract, response, undefined);
      });
    },

    registerAction<Contract extends SessionActionContract>(
      contract: Contract,
      handle: NoInfer<SessionSyncActionHandler<Contract>>,
    ): void {
      registerSessionRoute(contract, (request, session, context) => {
        const receiptBeforeAction = captureActionReceipt(session);
        const execution = session.transactions.execute(
          (): SerializableResponse => handle(request, session, context),
        );
        if (!execution.executed) {
          return sessionNotFoundResponse(context);
        }
        return serializeControlResponse(contract, execution.result, receiptBeforeAction);
      });
    },

    registerPreparedAction<Contract extends SessionActionContract, Prepared>(
      contract: Contract,
      action: SessionPreparedAction<Contract, Prepared>,
    ): void {
      registerSessionRoute(contract, async (request, session, context) => {
        if (!session.lifetime.admitsCommits) {
          return sessionNotFoundResponse(context);
        }
        const receiptBeforeAction = captureActionReceipt(session);
        const prepared = await action.prepare(
          request,
          session,
          context,
          session.lifetime.bind(context.req.raw.signal),
        );
        const execution = session.transactions.execute(
          (): SerializableResponse => action.execute(prepared, session, context),
        );
        if (!execution.executed) {
          return sessionNotFoundResponse(context);
        }
        return serializeControlResponse(contract, execution.result, receiptBeforeAction);
      });
    },

    registerSettlingAction<Contract extends SessionActionContract>(
      contract: Contract,
      handle: NoInfer<SessionSettlingActionHandler<Contract>>,
    ): void {
      registerSessionRoute(contract, async (request, session, context) => {
        const receiptBeforeAction = captureActionReceipt(session);
        const execution = session.transactions.execute(
          (): SerializableSettlingOutcome => handle(request, session, context),
        );
        if (!execution.executed) {
          return sessionNotFoundResponse(context);
        }
        const response = 'settle' in execution.result
          ? await execution.result.settle()
          : execution.result;
        return serializeControlResponse(contract, response, receiptBeforeAction);
      });
    },
  };
}

function assertRootOperationReceipt(contract: ControlOperationContract): void {
  if (contract.success.actionReceipt === 'before_action') {
    throw new Error(`${contract.operationId} captures a receipt outside a session`);
  }
}

function createParameterReaders(contract: ControlOperationContract): ParameterReaders {
  return {
    path: contract.params === undefined
      ? undefined
      : createPathParameterReader(contract, contract.params),
    query: contract.query === undefined ? undefined : createQueryReader(contract, contract.query),
  };
}

function normalizeRouteTemplate(path: string): string {
  return path.replace(/\{[^{}]+\}/g, '{}');
}

/**
 * The session bound by `requireSession` for a session-scoped route.
 *
 * @throws {Error} when `requireSession` did not bind a session on the route context.
 */
function readBoundSession(
  contract: ControlOperationContract,
  context: Context<SessionRouteContextTypes>,
): EmulationSession {
  const session: EmulationSession | undefined = context.get('emulationSession');
  if (session === undefined) {
    throw new Error(`${contract.operationId} ran without a bound session`);
  }
  return session;
}

/**
 * The receipt a success carries: the one captured before its action, or the one of the session it
 * created; `undefined` for an operation that declares none.
 *
 * @throws {Error} when a success that names a created session's receipt names no session.
 */
function readSuccessReceipt(
  contract: ControlOperationContract,
  response: SerializableResponse,
  receiptBeforeAction: ActionReceipt | undefined,
): ActionReceipt | undefined {
  switch (contract.success.actionReceipt) {
    case undefined:
      return undefined;
    case 'before_action':
      return receiptBeforeAction;
    case 'session_creation':
      if (response.createdSessionId === undefined) {
        throw new Error(`${contract.operationId} answered without the session it created`);
      }
      return createdSessionReceipt(response.createdSessionId);
    default: {
      const unhandledSource: never = contract.success.actionReceipt;
      throw new Error(`Unhandled action receipt source: ${unhandledSource}`);
    }
  }
}

/** The Hono path of the operation within its mount: `/:sessionId` for `/sessions/{sessionId}`. */
function toRoutePath(contract: ControlOperationContract, mountPath: string): string {
  if (contract.path !== mountPath && !contract.path.startsWith(`${mountPath}/`)) {
    throw new Error(`${contract.operationId}'s path ${contract.path} is not within ${mountPath}`);
  }
  let routePath = contract.path.slice(mountPath.length);
  for (const name of readPathPlaceholders(routePath)) {
    routePath = routePath.replace(`{${name}}`, `:${name}`);
  }
  return routePath === '' ? '/' : routePath;
}

/** The readers of an operation's path parameters and query, for the parts it reads. */
interface ParameterReaders {
  readonly path: PathParameterReader | undefined;
  readonly query: QueryReader | undefined;
}

/**
 * Reads each part of the request the operation reads with the contract's wire schema, reporting
 * the issues of every part that breaks it.
 */
async function decodeControlRequest<Contract extends ControlOperationContract>(
  contract: Contract,
  parameterReaders: ParameterReaders,
  context: Context,
): Promise<ControlRequestInputReading<DecodedControlRequest<Contract>>> {
  const readings: [part: string, reading: ControlRequestInputReading<unknown>][] = [];
  if (parameterReaders.path !== undefined) {
    readings.push(['params', parameterReaders.path(context.req.param())]);
  }
  if (parameterReaders.query !== undefined) {
    readings.push(['query', parameterReaders.query(new URL(context.req.url).searchParams)]);
  }
  if (contract.body !== undefined) {
    readings.push([
      'body',
      await readJsonRequestBody(context.req, contract.body.schema, {
        allowsEmptyBody: !contract.body.required,
      }),
    ]);
  }

  const issues = readings.flatMap(([, reading]) => reading.valid ? [] : reading.issues);
  if (issues.length > 0) {
    return { valid: false, issues };
  }
  const decodedRequest = Object.fromEntries(
    readings.map(([part, reading]) => [part, reading.valid ? reading.value : undefined]),
  );
  // Each part is the output of the contract's own schema for it, and a part the contract does not
  // read is absent, which is what `DecodedControlRequest` describes; TypeScript cannot relate the
  // contract's generic schemas to that conditional type.
  return { valid: true, value: decodedRequest as DecodedControlRequest<Contract> };
}

/**
 * Writes a handler's response as its operation declares it: a refusal or a JSON success as JSON,
 * an empty success without content, and a bytes success as its media type. A success carries the
 * action receipt its operation declares; a refusal carries none.
 *
 * @throws {Error} when the handler gave a status the operation does not declare, or a bytes body
 * that is not bytes, which only a handler its types do not describe can give, or bytes of a media
 * type outside the contract's range.
 */
function serializeControlResponse(
  contract: ControlOperationContract,
  response: SerializableResponse,
  receiptBeforeAction: ActionReceipt | undefined,
): Response {
  const { status, body, mediaType } = response;
  const headers = toHeaders(contract, response.headers ?? {});
  if (status !== contract.success.status) {
    if (!Object.hasOwn(contract.refusals, status)) {
      throw new Error(`${contract.operationId} does not declare a ${status} response`);
    }
    return jsonResponse(status, headers, body);
  }
  const receipt = readSuccessReceipt(contract, response, receiptBeforeAction);
  if (receipt !== undefined) {
    setHeaders(headers, writeActionReceiptHeaders(receipt));
  }
  const successBody = contract.success.body;
  switch (successBody.kind) {
    case 'json':
      return jsonResponse(status, headers, body);
    case 'empty':
      return new Response(null, { status, headers });
    case 'bytes':
      if (!(body instanceof Uint8Array) || mediaType === undefined) {
        throw new Error(`${contract.operationId} answered without bytes and their media type`);
      }
      if (!isContentTypeInRange(mediaType, successBody.mediaTypeRange)) {
        throw new Error(
          `${contract.operationId} answered with bytes outside ${successBody.mediaTypeRange}`,
        );
      }
      headers.set('Content-Type', mediaType);
      return new Response(toArrayBufferBytes(body), { status, headers });
    default: {
      const unhandledBody: never = successBody;
      throw new Error(`Unhandled response body: ${JSON.stringify(unhandledBody)}`);
    }
  }
}

/**
 * The headers a handler gave its response, leaving out an optional header the response does not
 * carry. They are kept as `Headers`, which name each header without regard to letter case, so
 * that a header the route writes later replaces any the handler gave rather than joining it.
 *
 * @throws {Error} when a header's value is not text, which only a contract whose header schema
 * gives another type can make.
 */
function toHeaders(
  contract: ControlOperationContract,
  handlerHeaders: Readonly<Record<string, unknown>>,
): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(handlerHeaders)) {
    if (value === undefined) continue;
    if (typeof value !== 'string') {
      throw new Error(`${contract.operationId} gave its ${name} header a value that is not text`);
    }
    headers.set(name, value);
  }
  return headers;
}

/** Sets each of the headers by name, replacing a header of that name in any letter case. */
function setHeaders(headers: Headers, values: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(values)) {
    headers.set(name, value);
  }
}

/** The same bytes over an `ArrayBuffer`, which a response body needs, copying only shared memory. */
function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : new Uint8Array(bytes);
}

function jsonResponse(status: number, headers: Headers, body: unknown): Response {
  headers.set('Content-Type', JSON_MEDIA_TYPE);
  return new Response(JSON.stringify(body), { status, headers });
}
