/**
 * The HTTP harness through which tests talk to an emulator running in the test's own process:
 * building the emulator, creating sessions on it, and exchanging JSON with its routes.
 */
import type { z } from 'zod';
import { createEmulationApi } from '../../src/api/mod.ts';
import type { WallClock } from '../../src/timing/session/session_timing.ts';
import type { UploadProfile } from '../../src/types/upload_profile.ts';
import type { ControlErrorBody } from '../../clients/typescript/mod.ts';
import {
  createInProcessEmulatorWithHandler,
  type InProcessEmulator,
} from '../../clients/typescript/in_process/in_process_emulator.ts';
import { withOpenApiConformanceCheck } from './openapi_conformance/conformance_middleware.ts';
import { createRealTimeScheduler } from './scheduler.ts';

/** The public origin a test emulator names in the absolute URLs it returns. */
export const TEST_PUBLIC_ORIGIN = 'http://emulator.example:9000';

/** An emulation API that tests send requests to by path, without a network. */
export interface EmulationApi {
  /** Sends a request to `path`, an absolute path on the emulation API. */
  request(path: string, init?: RequestInit): Response | Promise<Response>;
}

/** The in-process emulator tests use, which they also reach by path. */
export interface TestInProcessEmulator extends InProcessEmulator, EmulationApi {
  /** Sends a request to `path`, resolved against the emulator's public origin, through `fetch`. */
  request(path: string, init?: RequestInit): Promise<Response>;
}

/** The settings `POST /sessions` accepts. */
export interface SessionSettings {
  readonly upload_profile?: UploadProfile;
}

/** How a test emulator is built. */
export interface TestEmulatorOptions {
  /** The origin the emulator names in the absolute URLs it returns; `TEST_PUBLIC_ORIGIN` by default. */
  readonly publicOrigin?: string;
  /**
   * The calendar time every session of the emulator dates messages and updates by, such as
   * `FIXED_WALL_CLOCK`; real time when omitted.
   */
  readonly wallClock?: WallClock;
}

/**
 * Creates an in-process emulator with its own, empty set of sessions. It is the supported entry
 * point's emulator with the OpenAPI conformance check in front of its HTTP handler: a response
 * that departs from `openapi/openapi.yaml` rejects the request with an `OpenApiConformanceError`
 * instead of reaching the test.
 */
export function createTestInProcessEmulator(
  { publicOrigin = TEST_PUBLIC_ORIGIN, wallClock }: TestEmulatorOptions = {},
): TestInProcessEmulator {
  const emulator = createInProcessEmulatorWithHandler(
    (dependencies) => withOpenApiConformanceCheck(createEmulationApi(dependencies)).fetch,
    {
      publicOrigin,
      createSessionTiming: wallClock === undefined
        ? undefined
        : () => ({ wallClock, scheduler: createRealTimeScheduler() }),
    },
  );
  return {
    client: emulator.client,
    fetch: emulator.fetch,
    request: (path, init) => emulator.fetch(new URL(path, publicOrigin), init),
    [Symbol.asyncDispose]: () => emulator[Symbol.asyncDispose](),
  };
}

/**
 * Creates a session on `api` through `POST /sessions`, sending `sessionSettings` as its JSON body
 * when given, and returns the session's path from the response's `Location`.
 */
export async function createSession(
  api: EmulationApi,
  sessionSettings?: SessionSettings,
): Promise<string> {
  const response = await api.request(
    '/sessions',
    sessionSettings === undefined ? { method: 'POST' } : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sessionSettings),
    },
  );
  const sessionPath = response.headers.get('Location');
  if (sessionPath === null) {
    throw new Error('Expected the created session to have a Location');
  }
  return sessionPath;
}

/**
 * An in-process test emulator holding one session. Disposing of it, as `await using` does,
 * disposes of the emulator, which ends the session.
 */
interface TestSession extends AsyncDisposable {
  readonly api: TestInProcessEmulator;
  readonly sessionPath: string;
}

/**
 * Creates an in-process test emulator, built with `emulatorOptions`, holding one session, created
 * with `sessionSettings`. The emulator is disposed of again if the session cannot be created.
 */
export async function createTestSession(
  sessionSettings?: SessionSettings,
  emulatorOptions?: TestEmulatorOptions,
): Promise<TestSession> {
  await using disposalOnFailure = new AsyncDisposableStack();
  const api = disposalOnFailure.use(createTestInProcessEmulator(emulatorOptions));
  const sessionPath = await createSession(api, sessionSettings);
  const emulatorDisposal = disposalOnFailure.move();
  return { api, sessionPath, [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync() };
}

/**
 * Sends a request to `api`, with `body` serialized as its JSON body when given, and returns the
 * response status with the parsed JSON body. `Body` is the caller's expectation of the body's shape
 * and is not checked.
 *
 * A response without a body, such as a `204`, still yields its status, but reading its `body`
 * throws, naming the request, rather than yielding a value its type does not allow.
 */
export async function requestJson<Body>(
  api: EmulationApi,
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  path: string,
  body?: unknown,
): Promise<{ status: number; body: Body }> {
  const response = await api.request(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (text.length > 0) {
    return { status: response.status, body: JSON.parse(text) as Body };
  }
  return {
    status: response.status,
    get body(): Body {
      throw new Error(
        `Expected ${method} ${path} to answer with a JSON body, but its ${response.status} response had none`,
      );
    },
  };
}

/** The `RequestInit` of a `method` request carrying `body` as its JSON body. */
export function jsonRequest(method: 'PATCH' | 'POST' | 'PUT', body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

/**
 * Sends a request to `api`, verifies that the response has `expectedStatus`, and parses its JSON
 * body with `schema`, failing loudly on any status or schema mismatch.
 */
export async function requestContractJson<Schema extends z.ZodType>(
  api: EmulationApi,
  method: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT',
  path: string,
  expectedStatus: number,
  schema: Schema,
  body?: unknown,
): Promise<z.output<Schema>> {
  const response = await api.request(path, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (response.status !== expectedStatus) {
    throw new Error(
      `Expected ${method} ${path} to answer ${expectedStatus}, received ${response.status}: ${text}`,
    );
  }
  return schema.parse(JSON.parse(text));
}

export interface RefusalDescription {
  readonly status: number;
  readonly reason: string;
  readonly issues?: readonly {
    readonly source: string;
    readonly path: readonly (string | number)[];
    readonly code: string;
  }[];
}

/** The status and reason of a refusal, and the source, path and code of each of its issues. */
export function describeRefusal(
  { status, body }: { status: number; body: ControlErrorBody },
): RefusalDescription {
  return {
    status,
    reason: body.reason,
    issues: body.issues?.map(({ source, path, code }) => ({ source, path, code })),
  };
}

/** A `400 invalid_request` refusal reporting one issue at `path` in `source`. */
export function invalidRequest(
  source: string,
  path: string | readonly (string | number)[],
  code: string,
): RefusalDescription {
  return {
    status: 400,
    reason: 'invalid_request',
    issues: [{ source, path: typeof path === 'string' ? [path] : path, code }],
  };
}
