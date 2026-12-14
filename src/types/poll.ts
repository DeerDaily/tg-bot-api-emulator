import type { ChatMessage, FormattedText, TextEntity } from './virtual_message.ts';

/**
 * Telegram's poll `id`: the decimal text of the positive 64-bit identifier of a poll. Every
 * forward of a poll's message shows the same poll, while a copy creates a new one.
 */
export type PollId = string;

/** The most characters of a poll question that Telegram accepts from bots, as TDLib limits it. */
export const MAX_POLL_QUESTION_LENGTH = 300;

/**
 * The most characters of a poll question that Telegram accepts from users, as TDLib's
 * `create_input_message_content` limits it for a client that is not a bot.
 */
export const MAX_ACCOUNT_POLL_QUESTION_LENGTH = 255;

/** The most characters of a poll option's text, as TDLib's `PollOption::get_poll_option` limits. */
export const MAX_POLL_OPTION_TEXT_LENGTH = 100;

/** The most line feeds a quiz's explanation holds, as the Bot API documents it. */
export const MAX_QUIZ_EXPLANATION_LINE_FEEDS = 2;

/**
 * What kind of poll it is: a regular poll, or a quiz, whose correct options and explanation only
 * some observers see, as `showsQuizSolution` decides.
 */
export type PollType =
  | { readonly kind: 'regular' }
  | {
    readonly kind: 'quiz';
    /** The positions of the correct options, in increasing order; at least one. */
    readonly correctOptionPositions: readonly number[];
    /** What clients show a voter who chose a wrong option; empty for none. */
    readonly explanation: FormattedText;
  };

/** When a poll closes by itself, as the Bot API shows it with `open_period` and `close_date`. */
export interface PollClosingTime {
  /** How long the poll stays open after it is sent. */
  readonly openPeriodSeconds: number;
  readonly closeDateUnixSeconds: number;
}

/** An answer option of a poll. */
interface PollOption {
  /**
   * The Bot API's `persistent_id`, which keeps identifying the option however options are added
   * or deleted. Telegram's servers choose these identifiers; the emulator uses the decimal text of
   * the option's position when the poll was created.
   */
  readonly persistentId: string;
  /** The option's text, whose only entities are custom emoji, as TDLib keeps them. */
  readonly text: FormattedText;
}

/**
 * The account or bot that created a poll by sending it, which owns it. Only the creator stops the
 * poll, through the message that sent it, and only a creating bot receives the poll's updates: as
 * the Bot API documents for `Update`, bots receive votes only in polls they sent.
 */
type PollCreator =
  | { readonly kind: 'account'; readonly accountId: number }
  | { readonly kind: 'bot'; readonly botId: number };

/** The user ID of a poll's creator, an account's or a bot's. */
export function getPollCreatorId(creator: PollCreator): number {
  return creator.kind === 'account' ? creator.accountId : creator.botId;
}

/** A poll to create, whose question and options Telegram has normalized. */
export interface NewPoll {
  readonly creator: PollCreator;
  /** The question, whose only entities are custom emoji, as TDLib's `create_poll` keeps them. */
  readonly question: FormattedText;
  /** The options' texts in the order clients show them, at least one and at most 12. */
  readonly optionTexts: readonly FormattedText[];
  /** Whether the poll hides who voted for what: then no bot learns any voter's identity. */
  readonly isAnonymous: boolean;
  readonly allowsMultipleAnswers: boolean;
  /** Whether a voter may change or retract its answer, which TDLib calls revoting. */
  readonly allowsRevoting: boolean;
  readonly type: PollType;
  /** Whether the poll is created closed, as a bot's preview of a poll is. */
  readonly isClosed: boolean;
  /** When the poll closes by itself; omitted for a poll that stays open until it is stopped. */
  readonly closingTime?: PollClosingTime;
}

/** Text of a poll as its sender specified it, before Telegram's normalization. */
export interface SpecifiedPollText {
  readonly text: string;
  /** Formatting the sender specified; omitted for none. */
  readonly entities?: readonly TextEntity[];
}

/** A poll's type as its sender specified it: a quiz's explanation is not yet normalized. */
export type SpecifiedPollType =
  | { readonly kind: 'regular' }
  | {
    readonly kind: 'quiz';
    /** The positions of the correct options, as the sender listed them. */
    readonly correctOptionPositions: readonly number[];
    /** Empty for no explanation. */
    readonly explanation: SpecifiedPollText;
  };

/** A poll as its creator specified it, before Telegram's normalization. */
export type SpecifiedPoll = Omit<NewPoll, 'question' | 'optionTexts' | 'type'> & {
  readonly question: SpecifiedPollText;
  readonly options: readonly SpecifiedPollText[];
  readonly type: SpecifiedPollType;
};

/**
 * A poll as an account specifies it in its client, which sends it open and without a closing
 * time: TDLib creates a user's poll open whatever it asks, and the emulator does not let accounts
 * set closing times.
 */
export type SpecifiedAccountPoll = Omit<SpecifiedPoll, 'creator' | 'isClosed' | 'closingTime'>;

/**
 * A poll and its votes. Only accounts vote; the poll keeps each voter's answer, from which its
 * counts follow, so the counts always agree with the answers.
 */
export interface Poll {
  readonly id: PollId;
  readonly creator: PollCreator;
  readonly question: FormattedText;
  readonly options: readonly PollOption[];
  readonly isAnonymous: boolean;
  readonly allowsMultipleAnswers: boolean;
  readonly allowsRevoting: boolean;
  readonly type: PollType;
  /**
   * Whether the poll no longer accepts answers: it was created closed, its owner stopped it, or
   * its closing time arrived.
   */
  readonly isClosed: boolean;
  /** As `NewPoll` describes it; kept after the poll closes. */
  readonly closingTime?: PollClosingTime;
  /**
   * Each voter's chosen options, by the voting account's ID, as option positions in increasing
   * order. A voter who never answered, or who retracted its answer, has no entry.
   */
  readonly answersByVoterId: ReadonlyMap<number, readonly number[]>;
}

/** How many accounts voted for each option of a poll, and how many voted at all. */
interface PollVoterCounts {
  /** The voters of each option, in the order of the poll's options. */
  readonly optionVoterCounts: readonly number[];
  /** The accounts that chose any option, each counted once. */
  readonly totalVoterCount: number;
}

/** Counts a poll's voters from the answers it keeps. */
export function countPollVoters(poll: Poll): PollVoterCounts {
  const optionVoterCounts = poll.options.map(() => 0);
  for (const chosenOptionPositions of poll.answersByVoterId.values()) {
    for (const optionPosition of chosenOptionPositions) {
      optionVoterCounts[optionPosition]++;
    }
  }
  return { optionVoterCounts, totalVoterCount: poll.answersByVoterId.size };
}

/**
 * Returns the option at zero-based `optionPosition` in `poll`.
 *
 * @throws {Error} when `optionPosition` is not a valid index into `poll.options`.
 */
export function requirePollOption(poll: Poll, optionPosition: number): PollOption {
  const option = Number.isInteger(optionPosition) && optionPosition >= 0
    ? poll.options[optionPosition]
    : undefined;
  if (option === undefined) {
    throw new Error(
      `Expected option position ${optionPosition} to exist on poll ${poll.id} (${poll.options.length} options)`,
    );
  }
  return option;
}

/**
 * The options a voter chose in a poll, as option positions in increasing order; none for a voter
 * without an answer.
 */
export function getVoterAnswer(poll: Poll, voterId: number): readonly number[] {
  return poll.answersByVoterId.get(voterId) ?? [];
}

/**
 * How an observer meets a poll: by its user ID, and through the message that shows the poll to it,
 * if any. A `poll` update, or a reply to a message of another chat, shows the poll without its
 * message.
 */
export interface PollObservation {
  readonly observerId: number;
  /** The message showing the poll to the observer; omitted when it sees the poll otherwise. */
  readonly pollMessage?: ChatMessage;
}

/**
 * Whether an observer sees which options of a quiz are correct, and its explanation: once the quiz
 * is closed, as its creator, as an account that answered it, as Telegram's servers give them to
 * TDLib, or as a bot through the message that sent the quiz, not a forward, to its private chat,
 * as the Bot API documents for `correct_option_ids`. An account that retracts its answer to a quiz
 * that allows revoting no longer sees them: TDLib's `get_poll_object` hides them for a retraction,
 * and its `on_get_poll` accepts servers clearing them only for such a quiz. A regular poll has
 * neither.
 */
export function showsQuizSolution(
  poll: Poll,
  { observerId, pollMessage }: PollObservation,
): boolean {
  return poll.type.kind === 'quiz' &&
    (poll.isClosed || getPollCreatorId(poll.creator) === observerId ||
      poll.answersByVoterId.has(observerId) ||
      (pollMessage !== undefined && isSentToBotPrivateChat(pollMessage, observerId)));
}

/**
 * Whether a message was sent, not forwarded, to a private chat of the given bot: its chat with an
 * account, or with another bot.
 */
function isSentToBotPrivateChat(message: ChatMessage, botId: number): boolean {
  if (message.forwardInfo !== undefined) {
    return false;
  }
  switch (message.kind) {
    case 'private_message':
      return message.chat.conversation.botId === botId;
    case 'bot_to_bot_private_message': {
      const { lowerBotId, higherBotId } = message.chat.conversation;
      return lowerBotId === botId || higherBotId === botId;
    }
    case 'supergroup_message':
      return false;
  }
}

/**
 * Why an account cannot give an answer to a poll: the poll is closed; the answer chooses several
 * options of a poll that allows one; it retracts, or changes, an answer of a poll that allows
 * neither; or it names an option the poll lacks.
 */
export type PollAnswerFailureReason =
  | 'poll_closed'
  | 'multiple_answers_not_allowed'
  | 'answer_retraction_not_allowed'
  | 'poll_option_not_found'
  | 'answer_change_not_allowed';

/**
 * Orders the option positions an answer chooses and drops repeated ones, as TDLib's
 * `set_poll_answer` does before it checks the answer.
 */
export function toChosenOptionPositions(optionPositions: readonly number[]): readonly number[] {
  return [...new Set(optionPositions)].sort((first, second) => first - second);
}

/**
 * Checks a voter's new answer to a poll, given as `toChosenOptionPositions` returns it, in the
 * order of TDLib's `set_poll_answer`: the poll must be open; a poll that allows one answer accepts
 * at most one option; a poll that disallows revoting accepts no retraction, even from a voter who
 * has not answered; every option must exist; and such a poll accepts no answer from a voter who has
 * answered. An empty answer retracts the voter's answer. Returns `undefined` for an answer the poll
 * accepts.
 */
export function checkPollAnswer(
  poll: Poll,
  voterId: number,
  chosenOptionPositions: readonly number[],
): PollAnswerFailureReason | undefined {
  if (poll.isClosed) {
    return 'poll_closed';
  }
  if (!poll.allowsMultipleAnswers && chosenOptionPositions.length > 1) {
    return 'multiple_answers_not_allowed';
  }
  if (!poll.allowsRevoting && chosenOptionPositions.length === 0) {
    return 'answer_retraction_not_allowed';
  }
  if (
    chosenOptionPositions.some((optionPosition) =>
      !Number.isInteger(optionPosition) || optionPosition < 0 ||
      optionPosition >= poll.options.length
    )
  ) {
    return 'poll_option_not_found';
  }
  if (!poll.allowsRevoting && poll.answersByVoterId.has(voterId)) {
    return 'answer_change_not_allowed';
  }
  return undefined;
}
