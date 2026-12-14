import {
  answerAccountPollContract,
  answerSupergroupAccountPollContract,
  getAccountPollAnswerContract,
  getSupergroupAccountPollAnswerContract,
  retractAccountPollAnswerContract,
  retractSupergroupAccountPollAnswerContract,
} from '../../contracts/poll_answers.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import { requirePollOption } from '../../../types/poll.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { refuseSupergroupRequest } from './chat_access_refusals.ts';

type Polls = EmulationSession['polls'];

/**
 * Routes through which an account reads, sets and retracts its answer to the poll of a message in
 * its private chat with a bot or in a supergroup.
 */
export function registerPollAnswerRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerRead(
    getAccountPollAnswerContract,
    ({ params: { accountId, botId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.getPrivateAccountPollAnswer({ accountId, botId, messageId });
      if (!result.found) {
        return { status: 404, body: { reason: result.reason } };
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: botMessageViews.viewPrivateMessageForBot(result.message),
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
      const result = polls.setPrivateAccountPollAnswer({
        accountId,
        botId,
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
          message: botMessageViews.viewPrivateMessageForBot(result.message),
        },
      };
    },
  );

  registrar.registerRead(
    getSupergroupAccountPollAnswerContract,
    ({ params: { accountId, chatId, messageId } }, { polls, botMessageViews }) => {
      const result = polls.getSupergroupAccountPollAnswer({ accountId, chatId, messageId });
      if (!result.found) {
        return refuseSupergroupRequest(result.reason);
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: botMessageViews.viewSupergroupMessage(result.message, accountId),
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
      const result = polls.setSupergroupAccountPollAnswer({
        accountId,
        chatId,
        messageId,
        optionPositions: option_ids,
      });
      if (!result.answered) {
        return refuseSupergroupPollAnswer(result.reason);
      }
      return {
        status: 200,
        body: {
          poll_answer: presentPollAnswer(result),
          message: botMessageViews.viewSupergroupMessage(result.message, accountId),
        },
      };
    },
  );

  // Retracting chooses no options, as TDLib's `setPollAnswer` does with none.
  registrar.registerAction(
    retractAccountPollAnswerContract,
    ({ params: { accountId, botId, messageId } }, session) => {
      const result = session.polls.setPrivateAccountPollAnswer({
        accountId,
        botId,
        messageId,
        optionPositions: [],
      });
      return result.answered ? { status: 204 } : refusePrivatePollAnswer(result.reason);
    },
  );

  registrar.registerAction(
    retractSupergroupAccountPollAnswerContract,
    ({ params: { accountId, chatId, messageId } }, session) => {
      const result = session.polls.setSupergroupAccountPollAnswer({
        accountId,
        chatId,
        messageId,
        optionPositions: [],
      });
      return result.answered ? { status: 204 } : refuseSupergroupPollAnswer(result.reason);
    },
  );
}

/** A poll an account found, with its own answer. */
type AccountPollAnswer = Pick<
  Extract<ReturnType<Polls['getPrivateAccountPollAnswer']>, { readonly found: true }>,
  'poll' | 'chosenOptionPositions'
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
      requirePollOption(poll, optionPosition).persistentId
    ),
  };
}

type PrivatePollAnswerFailureReason = Extract<
  ReturnType<Polls['setPrivateAccountPollAnswer']>,
  { readonly answered: false }
>['reason'];

type SupergroupPollAnswerFailureReason = Extract<
  ReturnType<Polls['setSupergroupAccountPollAnswer']>,
  { readonly answered: false }
>['reason'];

/**
 * Refuses a poll answer in a private chat: missing account/bot/message or non-poll message is 404,
 * invalid option choice is 400, and poll state conflicts are 409.
 */
function refusePrivatePollAnswer(reason: PrivatePollAnswerFailureReason) {
  switch (reason) {
    case 'account_not_found':
    case 'bot_not_found':
    case 'message_not_found':
    case 'message_has_no_poll':
      return { status: 404, body: { reason } } as const;
    case 'multiple_answers_not_allowed':
    case 'poll_option_not_found':
      return { status: 400, body: { reason } } as const;
    case 'poll_closed':
    case 'answer_retraction_not_allowed':
    case 'answer_change_not_allowed':
      return { status: 409, body: { reason } } as const;
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled private poll answer failure: ${unhandledReason}`);
    }
  }
}

/**
 * Refuses a poll answer in a supergroup: non-members are forbidden (403), missing chats are 404,
 * and common reasons map as for private chats.
 */
function refuseSupergroupPollAnswer(reason: SupergroupPollAnswerFailureReason) {
  switch (reason) {
    case 'not_a_member':
      return { status: 403, body: { reason } } as const;
    case 'chat_not_found':
      return { status: 404, body: { reason } } as const;
    default:
      return refusePrivatePollAnswer(reason);
  }
}
