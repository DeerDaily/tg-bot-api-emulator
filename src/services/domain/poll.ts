import type { ChatDomainEvent } from '../../types/chat_domain_event.ts';
import {
  checkPollAnswer,
  getVoterAnswer,
  type Poll,
  type PollAnswerFailureReason,
  type PollId,
  toChosenOptionPositions,
} from '../../types/poll.ts';
import {
  canAccountEditMessage,
  canBotEditMessage,
  type ChatMessage,
} from '../../types/virtual_message.ts';
import type {
  AccountChatMessageKey,
  AccountChatMessageLookupFailureReason,
  AccountChatMessageReader,
} from './account_chat_message.ts';

/** A message showing a poll, as an account that can read its chat addresses it. */
export type AccountPollMessageKey = AccountChatMessageKey;

interface SetAccountPollAnswerInput extends AccountPollMessageKey {
  /**
   * The positions of the chosen options, counted from 0, in any order; a repeated position counts
   * once. None retracts the account's answer.
   */
  readonly optionPositions: readonly number[];
}

/**
 * Why an account cannot find a poll message: the account or bot does not exist, the supergroup
 * does not exist or the account is no member of it, the chat has no such message, or the message
 * shows no poll.
 */
type PollMessageLookupFailureReason =
  | AccountChatMessageLookupFailureReason
  | 'message_has_no_poll';

/** A poll an account found through a message showing it, with the account's own answer. */
interface AccountPollAnswer {
  readonly poll: Poll;
  readonly message: ChatMessage;
  /** The options the account chose, as positions in increasing order; none without an answer. */
  readonly chosenOptionPositions: readonly number[];
}

type GetAccountPollAnswerResult =
  | ({ readonly found: true } & AccountPollAnswer)
  | { readonly found: false; readonly reason: PollMessageLookupFailureReason };

/**
 * The result of a poll's closing time arriving: the closed poll, or why it cannot close that way:
 * no such poll, a poll without a closing time, which stays open until it is stopped, or a poll
 * that is already closed.
 */
type ExpirePollResult =
  | { readonly expired: true; readonly poll: Poll }
  | {
    readonly expired: false;
    readonly reason: 'poll_not_found' | 'poll_without_closing_time' | 'poll_already_closed';
  };

/**
 * Why an account cannot stop the poll of a message it found: the account did not send the
 * message, as `canAccountEditMessage` decides, or the poll is already closed.
 */
type AccountPollStopFailureReason = 'poll_not_stoppable' | 'poll_already_closed';

type StopAccountPollResult =
  | { readonly stopped: true; readonly poll: Poll; readonly message: ChatMessage }
  | {
    readonly stopped: false;
    readonly reason: PollMessageLookupFailureReason | AccountPollStopFailureReason;
  };

type SetAccountPollAnswerResult =
  | ({ readonly answered: true } & AccountPollAnswer)
  | {
    readonly answered: false;
    readonly reason: PollMessageLookupFailureReason | PollAnswerFailureReason;
  };

interface PollStore {
  getPoll(pollId: PollId): Poll | undefined;
  setVoterAnswer(pollId: PollId, voterId: number, chosenOptionPositions: readonly number[]): Poll;
  closePoll(pollId: PollId): Poll;
}

/** The session's transactions: each command runs in one, and emits its event into it. */
interface PollTransactions {
  /** Runs a command in the transaction of the command executing, or in one of its own. */
  withinTransaction<Result>(command: () => Result): Result;
  emit(event: ChatDomainEvent): void;
}

interface PollServiceDependencies {
  readonly accountChatMessages: AccountChatMessageReader;
  readonly polls: PollStore;
  /** Runs each vote, stop and expiry as one transaction, which receives its event. */
  readonly transactions: PollTransactions;
}

type PollMessageResolution =
  | { readonly resolved: true; readonly message: ChatMessage; readonly poll: Poll }
  | { readonly resolved: false; readonly reason: PollMessageLookupFailureReason };

/**
 * Carries out accounts' votes in polls, as TDLib's `setPollAnswer` does for a user: an account
 * answers a poll shown by a message of its private chat with a bot or of a supergroup it is a
 * member of, changes its answer, or retracts it, as the poll allows. A forward shows the same
 * poll as the message it repeats, so a vote through either counts once in that poll. Each changed
 * answer is published, for a bot that sent the poll to observe. An account also stops the polls it
 * sent, as TDLib's `stopPoll` does for a user.
 *
 * Each change runs as one transaction, checks included: the poll's new answers or closure and the
 * updates its event becomes are published together, or not at all.
 */
export class PollService {
  readonly #accountChatMessages: AccountChatMessageReader;
  readonly #polls: PollStore;
  readonly #transactions: PollTransactions;

  constructor({ accountChatMessages, polls, transactions }: PollServiceDependencies) {
    this.#accountChatMessages = accountChatMessages;
    this.#polls = polls;
    this.#transactions = transactions;
  }

  /** Returns the poll a message shows to an account that can read it, with the account's answer. */
  getAccountPollAnswer(key: AccountPollMessageKey): GetAccountPollAnswerResult {
    const resolution = this.#resolvePollMessage(key);
    if (!resolution.resolved) {
      return { found: false, reason: resolution.reason };
    }
    const { message, poll } = resolution;
    return {
      found: true,
      poll,
      message,
      chosenOptionPositions: getVoterAnswer(poll, key.accountId),
    };
  }

  /**
   * Replaces an account's answer to the poll a message shows, after the poll's checks, which
   * `checkPollAnswer` makes; no options retract the answer. A changed answer is published for the
   * bot that sent the poll. In a poll that allows revoting, an answer that chooses the options the
   * account already chose leaves the poll as it is and publishes nothing; a poll that disallows
   * revoting refuses any answer from an account that has answered.
   */
  setAccountPollAnswer(input: SetAccountPollAnswerInput): SetAccountPollAnswerResult {
    return this.#transactions.withinTransaction(() => {
      const resolution = this.#resolvePollMessage(input);
      if (!resolution.resolved) {
        return { answered: false, reason: resolution.reason };
      }
      const { message, poll } = resolution;
      const chosenOptionPositions = toChosenOptionPositions(input.optionPositions);
      const answerFailure = checkPollAnswer(poll, input.accountId, chosenOptionPositions);
      if (answerFailure !== undefined) {
        return { answered: false, reason: answerFailure };
      }
      const previousOptionPositions = getVoterAnswer(poll, input.accountId);
      if (areSameOptionPositions(previousOptionPositions, chosenOptionPositions)) {
        return { answered: true, poll, message, chosenOptionPositions };
      }

      const answeredPoll = this.#polls.setVoterAnswer(
        poll.id,
        input.accountId,
        chosenOptionPositions,
      );
      this.#transactions.emit({
        type: 'poll_answer_changed',
        poll: answeredPoll,
        voterId: input.accountId,
        chosenOptionPositions,
      });
      return { answered: true, poll: answeredPoll, message, chosenOptionPositions };
    });
  }

  /**
   * Stops the poll a message shows, as TDLib's `stop_poll` does for a user once
   * `get_message_poll_id` has found the poll: the account must be able to edit the message, which
   * only the account that sent it can, and not through a forward, and the poll must be open. The
   * poll keeps its votes and accepts no more answers; the message keeps its content and gains no
   * edit date. The closure is published as a bot's stop is; no bot observes an account's poll.
   */
  stopAccountPoll(key: AccountPollMessageKey): StopAccountPollResult {
    return this.#transactions.withinTransaction(() => {
      const resolution = this.#resolvePollMessage(key);
      if (!resolution.resolved) {
        return { stopped: false, reason: resolution.reason };
      }
      const { message, poll } = resolution;
      if (!canAccountEditMessage(message, key.accountId)) {
        return { stopped: false, reason: 'poll_not_stoppable' };
      }
      if (poll.isClosed) {
        return { stopped: false, reason: 'poll_already_closed' };
      }
      const closedPoll = this.#polls.closePoll(poll.id);
      this.#transactions.emit({ type: 'poll_closed', poll: closedPoll });
      return { stopped: true, poll: closedPoll, message };
    });
  }

  /**
   * Closes a poll as its `close_date` arriving does, which tests choose to happen now: the emulator
   * does not close polls as time passes. The poll keeps its votes, and the bot that sent it
   * observes its closure, as Telegram's servers report a poll that closed by itself.
   */
  expirePoll(pollId: PollId): ExpirePollResult {
    return this.#transactions.withinTransaction(() => {
      const poll = this.#polls.getPoll(pollId);
      if (poll === undefined) {
        return { expired: false, reason: 'poll_not_found' };
      }
      if (poll.isClosed) {
        return { expired: false, reason: 'poll_already_closed' };
      }
      if (poll.closingTime === undefined) {
        return { expired: false, reason: 'poll_without_closing_time' };
      }
      const closedPoll = this.#polls.closePoll(pollId);
      this.#transactions.emit({ type: 'poll_closed', poll: closedPoll });
      return { expired: true, poll: closedPoll };
    });
  }

  /**
   * Finds a message the account can read, and the poll it shows, as TDLib's `get_message_poll_id`
   * does.
   */
  #resolvePollMessage(key: AccountPollMessageKey): PollMessageResolution {
    const lookup = this.#accountChatMessages.findMessage(key);
    if (!lookup.found) {
      return { resolved: false, reason: lookup.reason };
    }
    const { message } = lookup;
    if (message.content.kind !== 'poll') {
      return { resolved: false, reason: 'message_has_no_poll' };
    }
    const poll = this.#polls.getPoll(message.content.pollId);
    if (poll === undefined) {
      throw new Error(`Poll ${message.content.pollId} of message ${message.id} does not exist`);
    }
    return { resolved: true, message, poll };
  }
}

/**
 * Why a bot cannot stop the poll of a message it found: the message shows no poll, the bot cannot
 * edit the message, or the poll is already closed.
 */
export type PollStopFailureReason =
  | 'message_has_no_poll'
  | 'poll_not_stoppable'
  | 'poll_already_closed';

interface PollLookup {
  getPoll(pollId: PollId): Poll | undefined;
}

/**
 * Finds the poll a bot stops through a message, as TDLib's `get_message_poll_id` and `stop_poll`
 * check it once the Bot API server has found the message: the message must show a poll, the bot
 * must be able to edit the message, as `canBotEditMessage` decides, and the poll must be open.
 * Only the bot that sent a poll can edit its message, so only it stops the poll; a forward of the
 * poll cannot be edited.
 */
export function findStoppablePoll(
  message: ChatMessage,
  botId: number,
  polls: PollLookup,
):
  | { readonly found: true; readonly poll: Poll }
  | { readonly found: false; readonly reason: PollStopFailureReason } {
  if (message.content.kind !== 'poll') {
    return { found: false, reason: 'message_has_no_poll' };
  }
  if (!canBotEditMessage(message, botId)) {
    return { found: false, reason: 'poll_not_stoppable' };
  }
  const poll = polls.getPoll(message.content.pollId);
  if (poll === undefined) {
    throw new Error(`Poll ${message.content.pollId} of message ${message.id} does not exist`);
  }
  return poll.isClosed ? { found: false, reason: 'poll_already_closed' } : { found: true, poll };
}

function areSameOptionPositions(
  first: readonly number[],
  second: readonly number[],
): boolean {
  return first.length === second.length &&
    first.every((optionPosition, index) => optionPosition === second[index]);
}
