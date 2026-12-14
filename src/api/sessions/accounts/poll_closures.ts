import {
  stopAccountPollContract,
  stopSupergroupAccountPollContract,
} from '../../contracts/poll_answers.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import {
  viewPrivateChatMessageForBot,
  viewSupergroupChatMessageForAccount,
} from './chat_message_view.ts';

/**
 * Routes through which an account stops the poll it sent in a message of its private chat with a
 * bot or of a supergroup, as TDLib's `stopPoll` does for a user. Each answers with the message,
 * whose poll is now closed.
 */
export function registerPollClosureRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerAction(
    stopAccountPollContract,
    ({ params: { accountId, botId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.stopAccountPoll({
        accountId,
        chat: { type: 'private', botId },
        messageId,
      });
      if (!result.stopped) {
        return refusePollClosure(result.reason);
      }
      return {
        status: 200,
        body: { message: viewPrivateChatMessageForBot(botMessageViews, result.message) },
      };
    },
  );

  registrar.registerAction(
    stopSupergroupAccountPollContract,
    ({ params: { accountId, chatId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.stopAccountPoll({
        accountId,
        chat: { type: 'supergroup', chatId },
        messageId,
      });
      if (!result.stopped) {
        return refusePollClosure(result.reason);
      }
      return {
        status: 200,
        body: {
          message: viewSupergroupChatMessageForAccount(botMessageViews, result.message, accountId),
        },
      };
    },
  );
}

/**
 * A chat or message the account cannot find, or one without a poll, is not found; a chat the
 * account is no member of, or a poll it did not send through that message, forbids stopping it;
 * and a closed poll conflicts with stopping it again.
 */
function refusePollClosure(
  reason: Extract<
    ReturnType<EmulationSession['polls']['stopAccountPoll']>,
    { readonly stopped: false }
  >['reason'],
) {
  switch (reason) {
    case 'account_not_found':
    case 'bot_not_found':
    case 'chat_not_found':
    case 'message_not_found':
    case 'message_has_no_poll':
      return { status: 404, body: { reason } } as const;
    case 'not_a_member':
    case 'poll_not_stoppable':
      return { status: 403, body: { reason } } as const;
    case 'poll_already_closed':
      return { status: 409, body: { reason } } as const;
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled poll closure failure: ${unhandledReason}`);
    }
  }
}
