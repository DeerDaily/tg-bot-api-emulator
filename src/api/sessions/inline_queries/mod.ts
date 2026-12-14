import { expireInlineAnswerCacheContract } from '../../contracts/inline_queries.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';

/**
 * Routes that control the inline answer cache, which the emulator does not expire as time passes:
 * a test chooses when a query's request reaches its bot again. They act on the whole session, as
 * an answer that is not personal is reused for every account.
 */
export function registerInlineQueryCacheRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    expireInlineAnswerCacheContract,
    ({ params: { inlineQueryId } }, session) => {
      const result = session.inlineQueries.expireAnswerCache(inlineQueryId);
      if (result.expired) {
        return { status: 204 };
      }
      return result.reason === 'inline_query_not_found'
        ? { status: 404, body: { reason: result.reason } }
        : { status: 409, body: { reason: result.reason } };
    },
  );
}
