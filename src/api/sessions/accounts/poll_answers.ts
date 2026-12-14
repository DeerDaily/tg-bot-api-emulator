import {
  answerAccountPollContract,
  answerSupergroupAccountPollContract,
  getAccountPollAnswerContract,
  getSupergroupAccountPollAnswerContract,
  retractAccountPollAnswerContract,
  retractSupergroupAccountPollAnswerContract,
} from '../../contracts/poll_answers.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { refusePrivateChatRequest, refuseSupergroupRequest } from './chat_access_refusals.ts';
import {
  viewPrivateChatMessageForBot,
  viewSupergroupChatMessageForAccount,
} from './chat_message_view.ts';

type Polls = EmulationSession['polls'];

/**
 * Routes through which an account reads, sets and retracts its answer to the poll of a message in
 * its private chat with a bot or in a supergroup.
 */
export function registerPollAnswerRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerRead(
    getAccountPollAnswerContract,
    ({ params: { accountId, botId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.getAccountPollAnswer({
        accountId,
        chat: { type: 'private', botId },
        messageId,
      });
      if (!result.found) {
        return refusePrivateChatRequest(result.reason, "a poll answer's lookup");
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: viewPrivateChatMessageForBot(botMessageViews, result.message),
        },
      };
    },
  );

  registrar.registerAction(
    answerAccountPollContract,
    (
      { params: { accountId, botId, messageId }, body: { option_ids } },
      { polls, botMessageViews },
    ) => {
      const result = polls.setAccountPollAnswer({
        accountId,
        chat: { type: 'private', botId },
        messageId,
        optionPositions: option_ids,
      });
      if (!result.answered) {
        return refusePrivatePollAnswer(result.reason);
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: viewPrivateChatMessageForBot(botMessageViews, result.message),
        },
      };
    },
  );

  registrar.registerRead(
    getSupergroupAccountPollAnswerContract,
    ({ params: { accountId, chatId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.getAccountPollAnswer({
        accountId,
        chat: { type: 'supergroup', chatId },
        messageId,
      });
      if (!result.found) {
        return refuseSupergroupRequest(result.reason);
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: viewSupergroupChatMessageForAccount(botMessageViews, result.message, accountId),
        },
      };
    },
  );

  registrar.registerAction(
    answerSupergroupAccountPollContract,
    (
      { params: { accountId, chatId, messageId }, body: { option_ids } },
      { polls, botMessageViews },
    ) => {
      const result = polls.setAccountPollAnswer({
        accountId,
        chat: { type: 'supergroup', chatId },
        messageId,
        optionPositions: option_ids,
      });
      if (!result.answered) {
        return refusePollAnswer(result.reason);
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: viewSupergroupChatMessageForAccount(botMessageViews, result.message, accountId),
        },
      };
    },
  );

  // Retracting chooses no options, as TDLib's `setPollAnswer` does with none.
  registrar.registerAction(
    retractAccountPollAnswerContract,
    ({ params: { accountId, botId, messageId } }, session) => {
      const result = session.polls.setAccountPollAnswer({
        accountId,
        chat: { type: 'private', botId },
        messageId,
        optionPositions: [],
      });
      return result.answered ? { status: 204 } : refusePrivatePollAnswer(result.reason);
    },
  );

  registrar.registerAction(
    retractSupergroupAccountPollAnswerContract,
    ({ params: { accountId, chatId, messageId } }, session) => {
      const result = session.polls.setAccountPollAnswer({
        accountId,
        chat: { type: 'supergroup', chatId },
        messageId,
        optionPositions: [],
      });
      if (result.answered) {
        return { status: 204 };
      }
      return refusePollAnswer(result.reason);
    },
  );
}

/** A poll an account found, with its own answer. */
type AccountPollAnswer = Omit<
  Extract<ReturnType<Polls['getAccountPollAnswer']>, { readonly found: true }>,
  'found'
>;

/**
 * Shows an account's answer to a poll. Options are identified by position, as `option_ids` of the
 * Bot API's `PollAnswer` numbers them, and by their persistent identifiers.
 */
function presentPollAnswer({ poll, chosenOptionPositions }: AccountPollAnswer) {
  return {
    poll_id: poll.id,
    option_ids: [...chosenOptionPositions],
    option_persistent_ids: chosenOptionPositions.map((optionPosition) =>
      poll.options[optionPosition].persistentId
    ),
  };
}

/** Why an account's poll answer was refused. */
type PollAnswerFailureReason = Extract<
  ReturnType<Polls['setAccountPollAnswer']>,
  { readonly answered: false }
>['reason'];

/** A refused poll answer's status, with the body naming its reason. */
type PollAnswerRefusal =
  | {
    readonly status: 400;
    readonly body: { readonly reason: 'multiple_answers_not_allowed' | 'poll_option_not_found' };
  }
  | { readonly status: 403; readonly body: { readonly reason: 'not_a_member' } }
  | {
    readonly status: 404;
    readonly body: {
      readonly reason:
        | 'account_not_found'
        | 'bot_not_found'
        | 'chat_not_found'
        | 'message_not_found'
        | 'message_has_no_poll';
    };
  }
  | {
    readonly status: 409;
    readonly body: {
      readonly reason:
        | 'poll_closed'
        | 'answer_retraction_not_allowed'
        | 'answer_change_not_allowed';
    };
  };

/**
 * A chat or message the account cannot find, or one without a poll, is not found; a chat the
 * account is no member of forbids voting; an answer the poll cannot accept is rejected; and an
 * answer the poll's state or settings forbid, such as a change of an answer that cannot be
 * changed, conflicts with it.
 */
function refusePollAnswer(reason: PollAnswerFailureReason): PollAnswerRefusal {
  switch (reason) {
    case 'account_not_found':
    case 'bot_not_found':
    case 'chat_not_found':
    case 'message_not_found':
    case 'message_has_no_poll':
      return { status: 404, body: { reason } };
    case 'not_a_member':
      return { status: 403, body: { reason } };
    case 'multiple_answers_not_allowed':
    case 'poll_option_not_found':
      return { status: 400, body: { reason } };
    case 'poll_closed':
    case 'answer_retraction_not_allowed':
    case 'answer_change_not_allowed':
      return { status: 409, body: { reason } };
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled poll answer failure: ${unhandledReason}`);
    }
  }
}

/**
 * Refuses a poll answer in a private chat as `refusePollAnswer` does.
 *
 * @throws {Error} for an account that is not a member, which only a supergroup can refuse.
 */
function refusePrivatePollAnswer(
  reason: PollAnswerFailureReason,
): Exclude<PollAnswerRefusal, { readonly status: 403 }> {
  const refusal = refusePollAnswer(reason);
  // Only a supergroup has members; a private chat never refuses an answer as `not_a_member`.
  if (refusal.status === 403) {
    throw new Error(`A private chat refused a poll answer as ${refusal.body.reason}`);
  }
  return refusal;
}
