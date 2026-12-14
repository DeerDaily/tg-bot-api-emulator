import type { EventEmittingTransactions } from '../../transactions/session/session_transactions.ts';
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
  type PrivateMessage,
  type SupergroupMessage,
} from '../../types/virtual_message.ts';
import type {
  AccountChatMessageReader,
  AccountPrivateChatMessageKey,
  AccountPrivateChatMessageLookupFailureReason,
  AccountSupergroupMessageKey,
  AccountSupergroupMessageLookupFailureReason,
} from './account_chat_message.ts';

/** A private-chat message showing a poll, as an account addresses it. */
export type PrivateAccountPollMessageKey = AccountPrivateChatMessageKey;

/** A supergroup message showing a poll, as an account addresses it. */
export type SupergroupAccountPollMessageKey = AccountSupergroupMessageKey;

interface SetPrivateAccountPollAnswerInput extends PrivateAccountPollMessageKey {
  /**
   * The positions of the chosen options, counted from 0, in any order; a repeated position counts
   * once. None retracts the account's answer.
   */
  readonly optionPositions: readonly number[];
}

interface SetSupergroupAccountPollAnswerInput extends SupergroupAccountPollMessageKey {
  /**
   * The positions of the chosen options, counted from 0, in any order; a repeated position counts
   * once. None retracts the account's answer.
   */
  readonly optionPositions: readonly number[];
}

/** Why an account cannot find a poll message in its private chat with a bot. */
type PrivatePollMessageLookupFailureReason =
  | AccountPrivateChatMessageLookupFailureReason
  | 'message_has_no_poll';

/** Why an account cannot find a poll message in a supergroup. */
type SupergroupPollMessageLookupFailureReason =
  | AccountSupergroupMessageLookupFailureReason
  | 'message_has_no_poll';

/** A poll an account found through a message showing it, with the account's own answer. */
interface AccountPollAnswer<Message extends ChatMessage> {
  readonly poll: Poll;
  readonly message: Message;
  /** The options the account chose, as positions in increasing order; none without an answer. */
  readonly chosenOptionPositions: readonly number[];
}

type GetAccountPollAnswerResult<
  Message extends ChatMessage,
  LookupFailureReason extends string,
> =
  | ({ readonly found: true } & AccountPollAnswer<Message>)
  | { readonly found: false; readonly reason: LookupFailureReason };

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

type StopAccountPollResult<
  Message extends ChatMessage,
  LookupFailureReason extends string,
> =
  | { readonly stopped: true; readonly poll: Poll; readonly message: Message }
  | {
    readonly stopped: false;
    readonly reason: LookupFailureReason | AccountPollStopFailureReason;
  };

type SetAccountPollAnswerResult<
  Message extends ChatMessage,
  LookupFailureReason extends string,
> =
  | ({ readonly answered: true } & AccountPollAnswer<Message>)
  | {
    readonly answered: false;
    readonly reason: LookupFailureReason | PollAnswerFailureReason;
  };

interface PollStore {
  getPoll(pollId: PollId): Poll | undefined;
  setVoterAnswer(pollId: PollId, voterId: number, chosenOptionPositions: readonly number[]): Poll;
  closePoll(pollId: PollId): Poll;
}

/** The session's transactions: each command runs in one, and emits its event into it. */
type PollTransactions = EventEmittingTransactions;

type PollAccountMessageReader = Pick<
  AccountChatMessageReader,
  'findPrivateMessage' | 'findSupergroupMessage'
>;

interface PollServiceDependencies {
  readonly accountChatMessages: PollAccountMessageReader;
  readonly polls: PollStore;
  /** Runs each vote, stop and expiry as one transaction, which receives its event. */
  readonly transactions: PollTransactions;
}

type PollMessageResolution<Message extends ChatMessage, LookupFailureReason extends string> =
  | { readonly resolved: true; readonly message: Message; readonly poll: Poll }
  | { readonly resolved: false; readonly reason: LookupFailureReason };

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
  readonly #accountChatMessages: PollAccountMessageReader;
  readonly #polls: PollStore;
  readonly #transactions: PollTransactions;

  constructor({ accountChatMessages, polls, transactions }: PollServiceDependencies) {
    this.#accountChatMessages = accountChatMessages;
    this.#polls = polls;
    this.#transactions = transactions;
  }

  /** Returns the poll a private-chat message shows to an account, with the account's answer. */
  getPrivateAccountPollAnswer(
    key: PrivateAccountPollMessageKey,
  ): GetAccountPollAnswerResult<PrivateMessage, PrivatePollMessageLookupFailureReason> {
    return this.#getAccountPollAnswer(
      key.accountId,
      this.#resolvePollMessage(this.#accountChatMessages.findPrivateMessage(key)),
    );
  }

  /** Returns the poll a supergroup message shows to a member account, with the account's answer. */
  getSupergroupAccountPollAnswer(
    key: SupergroupAccountPollMessageKey,
  ): GetAccountPollAnswerResult<SupergroupMessage, SupergroupPollMessageLookupFailureReason> {
    return this.#getAccountPollAnswer(
      key.accountId,
      this.#resolvePollMessage(this.#accountChatMessages.findSupergroupMessage(key)),
    );
  }

  /**
   * Replaces an account's answer to the poll a private-chat message shows, after the poll's checks,
   * which `checkPollAnswer` makes; no options retract the answer.
   */
  setPrivateAccountPollAnswer(
    input: SetPrivateAccountPollAnswerInput,
  ): SetAccountPollAnswerResult<PrivateMessage, PrivatePollMessageLookupFailureReason> {
    return this.#setAccountPollAnswer(
      input.accountId,
      input.optionPositions,
      () => this.#resolvePollMessage(this.#accountChatMessages.findPrivateMessage(input)),
    );
  }

  /**
   * Replaces an account's answer to the poll a supergroup message shows, after the poll's checks,
   * which `checkPollAnswer` makes; no options retract the answer.
   */
  setSupergroupAccountPollAnswer(
    input: SetSupergroupAccountPollAnswerInput,
  ): SetAccountPollAnswerResult<SupergroupMessage, SupergroupPollMessageLookupFailureReason> {
    return this.#setAccountPollAnswer(
      input.accountId,
      input.optionPositions,
      () => this.#resolvePollMessage(this.#accountChatMessages.findSupergroupMessage(input)),
    );
  }

  /** Stops the poll a private-chat message shows, when the account sent it and the poll is open. */
  stopPrivateAccountPoll(
    key: PrivateAccountPollMessageKey,
  ): StopAccountPollResult<PrivateMessage, PrivatePollMessageLookupFailureReason> {
    return this.#stopAccountPoll(
      key.accountId,
      () => this.#resolvePollMessage(this.#accountChatMessages.findPrivateMessage(key)),
    );
  }

  /** Stops the poll a supergroup message shows, when the account sent it and the poll is open. */
  stopSupergroupAccountPoll(
    key: SupergroupAccountPollMessageKey,
  ): StopAccountPollResult<SupergroupMessage, SupergroupPollMessageLookupFailureReason> {
    return this.#stopAccountPoll(
      key.accountId,
      () => this.#resolvePollMessage(this.#accountChatMessages.findSupergroupMessage(key)),
    );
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

  #getAccountPollAnswer<Message extends ChatMessage, LookupFailureReason extends string>(
    accountId: number,
    resolution: PollMessageResolution<Message, LookupFailureReason>,
  ): GetAccountPollAnswerResult<Message, LookupFailureReason> {
    if (!resolution.resolved) {
      return { found: false, reason: resolution.reason };
    }
    const { message, poll } = resolution;
    return {
      found: true,
      poll,
      message,
      chosenOptionPositions: getVoterAnswer(poll, accountId),
    };
  }

  #setAccountPollAnswer<Message extends ChatMessage, LookupFailureReason extends string>(
    accountId: number,
    optionPositions: readonly number[],
    resolve: () => PollMessageResolution<Message, LookupFailureReason>,
  ): SetAccountPollAnswerResult<Message, LookupFailureReason> {
    return this.#transactions.withinTransaction(() => {
      const resolution = resolve();
      if (!resolution.resolved) {
        return { answered: false, reason: resolution.reason };
      }
      const { message, poll } = resolution;
      const chosenOptionPositions = toChosenOptionPositions(optionPositions);
      const answerFailure = checkPollAnswer(poll, accountId, chosenOptionPositions);
      if (answerFailure !== undefined) {
        return { answered: false, reason: answerFailure };
      }
      const previousOptionPositions = getVoterAnswer(poll, accountId);
      if (areSameOptionPositions(previousOptionPositions, chosenOptionPositions)) {
        return { answered: true, poll, message, chosenOptionPositions };
      }

      const answeredPoll = this.#polls.setVoterAnswer(poll.id, accountId, chosenOptionPositions);
      this.#transactions.emit({
        type: 'poll_answer_changed',
        poll: answeredPoll,
        voterId: accountId,
        chosenOptionPositions,
      });
      return { answered: true, poll: answeredPoll, message, chosenOptionPositions };
    });
  }

  #stopAccountPoll<Message extends ChatMessage, LookupFailureReason extends string>(
    accountId: number,
    resolve: () => PollMessageResolution<Message, LookupFailureReason>,
  ): StopAccountPollResult<Message, LookupFailureReason> {
    return this.#transactions.withinTransaction(() => {
      const resolution = resolve();
      if (!resolution.resolved) {
        return { stopped: false, reason: resolution.reason };
      }
      const { message, poll } = resolution;
      if (!canAccountEditMessage(message, accountId)) {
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
   * Resolves the poll shown by a message lookup, as TDLib's `get_message_poll_id` does.
   */
  #resolvePollMessage<Message extends ChatMessage, LookupFailureReason extends string>(
    lookup:
      | { readonly found: true; readonly message: Message }
      | { readonly found: false; readonly reason: LookupFailureReason },
  ): PollMessageResolution<Message, LookupFailureReason | 'message_has_no_poll'> {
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
