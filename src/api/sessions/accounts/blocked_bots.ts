import { blockBotContract, unblockBotContract } from '../../contracts/blocked_bots.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';

/** Routes through which an account blocks and unblocks bots. */
export function registerBlockedBotRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    blockBotContract,
    ({ params: { accountId, botId } }, session) => {
      const result = session.botBlocking.blockBot({ accountId, botId });
      return result.applied ? { status: 204 } : { status: 404, body: { reason: result.reason } };
    },
  );

  registrar.registerAction(
    unblockBotContract,
    ({ params: { accountId, botId } }, session) => {
      const result = session.botBlocking.unblockBot({ accountId, botId });
      return result.applied ? { status: 204 } : { status: 404, body: { reason: result.reason } };
    },
  );
}
