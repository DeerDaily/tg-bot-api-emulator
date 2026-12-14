import { type Context, Hono, type MiddlewareHandler } from 'hono';
import { basePath } from 'hono/route';

import type { ControlOperationContract } from '../contracts/operation_contract.ts';
import { createSessionContract, deleteSessionContract } from '../contracts/sessions.ts';
import type { EmulationSession, EmulationSessionOptions } from '../../session/emulation_session.ts';
import { SESSION_NOT_FOUND_REASON, sessionNotFoundResponse } from '../control_error_response.ts';
import {
  ControlRouteRegistry,
  createRootControlRegistrar,
  createSessionControlRegistrar,
} from '../control_operation_route.ts';
import { registerAccountRoutes } from './accounts/mod.ts';
import { registerBotActivityRoutes } from './bot_activity/mod.ts';
import { createBotApiRoutes } from './bot_api/mod.ts';
import { registerBotRoutes } from './bots/mod.ts';
import { registerFileRoutes } from './files/mod.ts';
import { registerInlineQueryCacheRoutes } from './inline_queries/mod.ts';
import { registerPollRoutes } from './polls/mod.ts';
import type { SessionRouteContextTypes } from './session_route_context_types.ts';
import { registerSupergroupRoutes } from './supergroups/mod.ts';
import { registerWebResourceRoutes } from './web_resources/mod.ts';

const SESSION_ID_PARAMETER = 'sessionId';
const SESSION_PATH = `/:${SESSION_ID_PARAMETER}` as const;
const BOT_API_PATH = `${SESSION_PATH}/bot-api` as const;

/** Where the session routes are mounted within the server, as a contract path template. */
const SESSION_COLLECTION_MOUNT_PATH = '/sessions';

export interface SessionLifecycle {
  createSession(options: EmulationSessionOptions): EmulationSession;
  endSession(sessionId: string): boolean;
  getSessionById(sessionId: string): EmulationSession | undefined;
}

interface SessionRouteDependencies {
  readonly sessionLifecycle: SessionLifecycle;
  readonly publicOrigin: string;
}

interface ComposedSessionRoutes {
  readonly routes: Hono<SessionRouteContextTypes>;
  readonly registeredOperations: readonly ControlOperationContract[];
}

export function composeSessionRoutes(
  { sessionLifecycle, publicOrigin }: SessionRouteDependencies,
): ComposedSessionRoutes {
  const sessionRoutes = new Hono<SessionRouteContextTypes>();
  const registry = new ControlRouteRegistry();
  const rootRegistrar = createRootControlRegistrar(
    sessionRoutes,
    SESSION_COLLECTION_MOUNT_PATH,
    registry,
  );

  rootRegistrar.register(createSessionContract, ({ body }, context) => {
    const session = sessionLifecycle.createSession({ uploadProfile: body.upload_profile });
    const sessionPath = `${basePath(context)}/${session.id}`;
    return {
      status: 201,
      headers: { Location: sessionPath },
      createdSessionId: session.id,
      body: {
        id: session.id,
        botApiRoot: new URL(`${sessionPath}/bot-api`, publicOrigin).href,
        uploadProfile: session.uploadProfile,
      },
    };
  });

  rootRegistrar.register(
    deleteSessionContract,
    ({ params }) =>
      sessionLifecycle.endSession(params.sessionId)
        ? { status: 204 }
        : { status: 404, body: { reason: SESSION_NOT_FOUND_REASON } },
  );

  // The Bot API's responses are Telegram's, so a bot of an unknown session gets a 404 without the
  // control API's error body, and without a Bot API envelope, as no bot is authenticated yet.
  const requireBotApiSession = createSessionRequirement(
    sessionLifecycle,
    (context) => context.body(null, 404),
  );
  const requireControlSession = createSessionRequirement(
    sessionLifecycle,
    sessionNotFoundResponse,
  );
  sessionRoutes.use(`${BOT_API_PATH}/*`, requireBotApiSession);
  sessionRoutes.route(BOT_API_PATH, createBotApiRoutes());

  // Every session-scoped control route registers directly on `sessionRoutes` with
  // `requireControlSession` attached per route, so unmatched paths or methods fall through to
  // `route_not_found` without running session middleware.
  const sessionRegistrar = createSessionControlRegistrar(
    sessionRoutes,
    SESSION_COLLECTION_MOUNT_PATH,
    requireControlSession,
    registry,
  );
  registerAccountRoutes(sessionRegistrar);
  registerBotRoutes(sessionRegistrar);
  registerBotActivityRoutes(sessionRegistrar);
  registerFileRoutes(sessionRegistrar);
  registerWebResourceRoutes(sessionRegistrar);
  registerPollRoutes(sessionRegistrar);
  registerInlineQueryCacheRoutes(sessionRegistrar);
  registerSupergroupRoutes(sessionRegistrar);

  return {
    routes: sessionRoutes,
    registeredOperations: registry.listRegisteredOperations(),
  };
}

/**
 * Creates middleware that resolves the session a route's path names, answering a request for an
 * unknown session as `answerUnknownSession` does.
 */
function createSessionRequirement(
  sessionLifecycle: SessionLifecycle,
  answerUnknownSession: (context: Context) => Response,
): MiddlewareHandler<SessionRouteContextTypes> {
  return async (context, next) => {
    const sessionId = context.req.param(SESSION_ID_PARAMETER);
    const session = sessionId === undefined
      ? undefined
      : sessionLifecycle.getSessionById(sessionId);
    if (session === undefined) {
      return answerUnknownSession(context);
    }

    context.set('emulationSession', session);
    await next();
  };
}
