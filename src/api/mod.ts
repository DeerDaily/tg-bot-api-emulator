import { Hono } from 'hono';

import type { ControlOperationContract } from './contracts/operation_contract.ts';
import { controlErrorResponse } from './control_error_response.ts';
import { composeSessionRoutes, type SessionLifecycle } from './sessions/mod.ts';

export interface EmulationApiDependencies {
  readonly sessionLifecycle: SessionLifecycle;
  readonly publicOrigin: string;
}

/** A composed HTTP API paired with every control operation contract registered on it. */
interface ComposedEmulationApi {
  readonly api: Hono;
  readonly registeredOperations: readonly ControlOperationContract[];
}

/** Composes the HTTP interface and returns it alongside its registered control contracts. */
export function composeEmulationApi(
  { sessionLifecycle, publicOrigin }: EmulationApiDependencies,
): ComposedEmulationApi {
  const api = new Hono();
  const { routes, registeredOperations } = composeSessionRoutes({ sessionLifecycle, publicOrigin });

  api.route('/sessions', routes);
  // Every Bot API path under a session's root has a route of its own, so only control requests
  // reach this answer.
  api.notFound((context) => controlErrorResponse(context, 404, 'route_not_found'));

  return { api, registeredOperations };
}

/** Composes the HTTP interface for controlling and interacting with emulation sessions. */
export function createEmulationApi(dependencies: EmulationApiDependencies): Hono {
  return composeEmulationApi(dependencies).api;
}
