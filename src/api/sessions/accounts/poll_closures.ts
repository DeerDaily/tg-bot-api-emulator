import {
  stopAccountPollContract,
  stopSupergroupAccountPollContract,
} from '../../contracts/poll_answers.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';

type Polls = EmulationSession['polls'];

/**
 * Routes through which an account stops the poll it sent in a message of its private chat with a
 * bot or of a supergroup, as TDLib's `stopPoll` does for a user. Each answers with the message,
 * whose poll is now closed.
 */
export function registerPollClosureRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    stopAccountPollContract,
    ({ params: { accountId, botId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.stopPrivateAccountPoll({ accountId, botId, messageId });
      if (!result.stopped) {
        return refusePrivatePollClosure(result.reason);
      }
      return {
        status: 200,
        body: { message: botMessageViews.viewPrivateMessageForBot(result.message) },
      };
    },
  );

  registrar.registerAction(
    stopSupergroupAccountPollContract,
    ({ params: { accountId, chatId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.stopSupergroupAccountPoll({ accountId, chatId, messageId });
      if (!result.stopped) {
        return refuseSupergroupPollClosure(result.reason);
      }
      return {
        status: 200,
        body: {
          message: botMessageViews.viewSupergroupMessage(result.message, accountId),
        },
      };
    },
  );
}

type PrivatePollClosureFailureReason = Extract<
  ReturnType<Polls['stopPrivateAccountPoll']>,
  { readonly stopped: false }
>['reason'];

type SupergroupPollClosureFailureReason = Extract<
  ReturnType<Polls['stopSupergroupAccountPoll']>,
  { readonly stopped: false }
>['reason'];

/**
 * A private chat or message the account cannot find, or one without a poll, is not found; a poll
 * the account did not send through that message forbids stopping it; and a closed poll conflicts
 * with stopping it again.
 */
function refusePrivatePollClosure(reason: PrivatePollClosureFailureReason) {
  switch (reason) {
    case 'account_not_found':
    case 'bot_not_found':
    case 'message_not_found':
    case 'message_has_no_poll':
      return { status: 404, body: { reason } } as const;
    case 'poll_not_stoppable':
      return { status: 403, body: { reason } } as const;
    case 'poll_already_closed':
      return { status: 409, body: { reason } } as const;
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled private poll closure failure: ${unhandledReason}`);
    }
  }
}

/** Refuses a supergroup poll closure, adding non-member (403) and missing supergroup (404). */
function refuseSupergroupPollClosure(reason: SupergroupPollClosureFailureReason) {
  switch (reason) {
    case 'not_a_member':
      return { status: 403, body: { reason } } as const;
    case 'chat_not_found':
      return { status: 404, body: { reason } } as const;
    default:
      return refusePrivatePollClosure(reason);
  }
}
