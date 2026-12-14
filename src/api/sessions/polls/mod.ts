import { INVALID_REQUEST_REASON } from '../../contracts/control_errors.ts';
import { expirePollContract } from '../../contracts/polls.ts';
import { isInt64DecimalText } from '../../../types/telegram_int64.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { presentPoll } from '../poll_presentation.ts';

/**
 * Routes that control polls' time, which the emulator does not let pass by itself: a test makes a
 * poll's closing time arrive when it chooses.
 */
export function registerPollRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(expirePollContract, ({ params: { pollId } }, session) => {
    // The contract states the ID's form and length; its range is a rule JSON Schema cannot state.
    if (!isInt64DecimalText(pollId)) {
      return {
        status: 400,
        body: {
          reason: INVALID_REQUEST_REASON,
          issues: [{
            source: 'path',
            path: ['pollId'],
            code: 'invalid_value',
            message: 'A poll ID is at most the largest signed 64-bit integer',
          }],
        },
      };
    }
    const { polls, botMessageViews } = session;
    const result = polls.expirePoll(pollId);
    if (result.expired) {
      return {
        status: 200,
        body: { poll: presentPoll(botMessageViews.viewPollForCreator(result.poll)) },
      };
    }
    return result.reason === 'poll_not_found'
      ? { status: 404, body: { reason: result.reason } }
      : { status: 409, body: { reason: result.reason } };
  });
}
