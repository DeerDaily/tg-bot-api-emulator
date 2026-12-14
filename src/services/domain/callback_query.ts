import { getLinkBotStart } from '../../text_entities/telegram_link.ts';
import { toAsciiLowerCase } from '../../types/http_url.ts';
import type {
  CallbackQuery,
  CallbackQueryAnswer,
  CallbackQueryId,
} from '../../types/callback_query.ts';
import type { ChatDomainEvent } from '../../types/chat_domain_event.ts';
import type { VirtualBot } from '../../types/virtual_bot.ts';
import type { AccountChatAddress } from '../../types/virtual_chat.ts';
import { listRichMessageButtons, type RichMessageButtonAction } from '../../types/rich_message.ts';
import {
  type CanonicalMessageId,
  type ChatMessage,
  getInlineKeyboardOwnerId,
  type InlineMessageId,
} from '../../types/virtual_message.ts';
import type {
  AccountChatMessageLookupFailureReason,
  AccountChatMessageReader,
} from './account_chat_message.ts';

interface PressCallbackButtonInput {
  readonly fromAccountId: number;
  /** The chat of the message carrying the button, as the pressing account addresses it. */
  readonly chat: AccountChatAddress;
  /** The ID of the message carrying the button, as the chat numbers it for its bots. */
  readonly messageId: number;
  readonly callbackData: string;
  /**
   * Creates the query already expired: the bot still receives it but cannot answer it, as when a
   * bot that was offline catches up on queries whose answer deadline has passed.
   */
  readonly expired: boolean;
}

type PressCallbackButtonFailureReason =
  | AccountChatMessageLookupFailureReason
  | 'callback_button_not_found';

type PressCallbackButtonResult =
  | { readonly pressed: true; readonly callbackQuery: CallbackQuery }
  | { readonly pressed: false; readonly reason: PressCallbackButtonFailureReason };

interface BotCallbackQueryAnswerInput {
  readonly fromBotId: number;
  readonly callbackQueryId: CallbackQueryId;
  /** Empty text shows no notification, as omitted text does. */
  readonly text?: string;
  readonly showAlert: boolean;
  readonly cacheTimeSeconds: number;
  /** A link for the user's client to open; empty or omitted for none. */
  readonly url?: string;
}

type BotCallbackQueryAnswerResult =
  | { readonly answered: true; readonly callbackQuery: CallbackQuery }
  | {
    readonly answered: false;
    readonly reason: 'callback_query_not_answerable' | 'url_invalid';
  };

/** Identifies a callback query by the account that created it. */
interface AccountCallbackQueryKey {
  readonly accountId: number;
  readonly callbackQueryId: CallbackQueryId;
}

interface BotLookup {
  getById(botId: number): VirtualBot | undefined;
}

interface CallbackQueryStore {
  addCallbackQuery(input: {
    readonly accountId: number;
    readonly botId: number;
    readonly messageId: CanonicalMessageId;
    readonly inlineMessageId?: InlineMessageId;
    readonly chatInstance: string;
    readonly callbackData: string;
    readonly expired: boolean;
  }): CallbackQuery;
  getCallbackQuery(callbackQueryId: CallbackQueryId): CallbackQuery | undefined;
  recordAnswer(callbackQueryId: CallbackQueryId, answer: CallbackQueryAnswer): CallbackQuery;
}

/** The session's transactions: each command of the service runs in one, and emits its event into it. */
interface CallbackQueryTransactions {
  /** Runs a command in the transaction of the command executing, or in one of its own. */
  withinTransaction<Result>(command: () => Result): Result;
  emit(event: ChatDomainEvent): void;
}

interface CallbackQueryServiceDependencies {
  readonly accountChatMessages: AccountChatMessageReader;
  /** Finds the username of an answering bot, whose start links an answer's URL may open. */
  readonly bots: BotLookup;
  readonly callbackQueries: CallbackQueryStore;
  /** Runs each command that changes the session as one transaction, which receives its event. */
  readonly transactions: CallbackQueryTransactions;
}

/**
 * Carries out callback queries: an account presses a callback button on a bot's message, or on a
 * message sent through a bot's inline mode, and the bot answers once with an optional notification
 * for the account. A press can create the query already expired; the emulator does not otherwise
 * expire queries by time.
 *
 * A press and an answer each run as one transaction: the query a press creates and the update it
 * becomes, or the answer a bot records, are published together with whatever else the command
 * that runs them commits, or, should any step fail, not at all.
 */
export class CallbackQueryService {
  readonly #accountChatMessages: AccountChatMessageReader;
  readonly #bots: BotLookup;
  readonly #callbackQueries: CallbackQueryStore;
  readonly #transactions: CallbackQueryTransactions;

  constructor(
    { accountChatMessages, bots, callbackQueries, transactions }: CallbackQueryServiceDependencies,
  ) {
    this.#accountChatMessages = accountChatMessages;
    this.#bots = bots;
    this.#callbackQueries = callbackQueries;
    this.#transactions = transactions;
  }

  /**
   * Presses the callback button with the given data, in the inline keyboard or the rich message of
   * a message of the account's private chat with a bot or of a supergroup the account is a member
   * of, and publishes the resulting callback query for the bot whose buttons the message carries. As on Telegram, the inline bot of a
   * message sent through it knows the message only by its inline message identifier.
   */
  pressCallbackButton(input: PressCallbackButtonInput): PressCallbackButtonResult {
    return this.#transactions.withinTransaction(() => {
      const lookup = this.#accountChatMessages.findMessage({
        accountId: input.fromAccountId,
        chat: input.chat,
        messageId: input.messageId,
      });
      if (!lookup.found) {
        return { pressed: false, reason: lookup.reason };
      }
      const { message } = lookup;
      const botId = getInlineKeyboardOwnerId(message);
      if (botId === undefined || !hasCallbackButton(message, input.callbackData)) {
        return { pressed: false, reason: 'callback_button_not_found' };
      }

      const callbackQuery = this.#callbackQueries.addCallbackQuery({
        accountId: input.fromAccountId,
        botId,
        messageId: message.id,
        inlineMessageId: message.viaBot?.inlineMessageId,
        chatInstance: lookup.chat.chatInstance,
        callbackData: input.callbackData,
        expired: input.expired,
      });
      this.#transactions.emit({ type: 'callback_query_created', callbackQuery, message });
      return { pressed: true, callbackQuery };
    });
  }

  /**
   * Records the bot's answer to a callback query it received. As on Telegram, a query that does
   * not exist, belongs to another bot, is already answered, or has expired cannot be answered.
   *
   * The Bot API documents two kinds of URL for an answer: a game's URL, for a button that opens a
   * game, and a link like `t.me/<bot_username>?start=<parameter>`. The emulator has no game
   * buttons, so it accepts only links that start the answering bot, which Telegram's servers
   * check beyond the open-source code; other URLs are rejected, as Telegram rejects URLs it does
   * not allow.
   */
  answerCallbackQuery(input: BotCallbackQueryAnswerInput): BotCallbackQueryAnswerResult {
    return this.#transactions.withinTransaction(() => {
      const callbackQuery = this.#callbackQueries.getCallbackQuery(input.callbackQueryId);
      if (
        callbackQuery === undefined ||
        callbackQuery.botId !== input.fromBotId ||
        callbackQuery.state.status !== 'awaiting_answer'
      ) {
        return { answered: false, reason: 'callback_query_not_answerable' };
      }
      const url = input.url === undefined || input.url.length === 0 ? undefined : input.url;
      if (url !== undefined && !this.#isStartLinkOfBot(url, input.fromBotId)) {
        return { answered: false, reason: 'url_invalid' };
      }

      return {
        answered: true,
        callbackQuery: this.#callbackQueries.recordAnswer(callbackQuery.id, {
          ...(input.text === undefined || input.text.length === 0 ? {} : { text: input.text }),
          showAlert: input.showAlert,
          cacheTimeSeconds: input.cacheTimeSeconds,
          ...(url === undefined ? {} : { url }),
        }),
      };
    });
  }

  /** Whether a link starts the bot with a parameter; usernames match regardless of case. */
  #isStartLinkOfBot(url: string, botId: number): boolean {
    const startLink = getLinkBotStart(url);
    const botUsername = this.#bots.getById(botId)?.profile.username;
    return startLink !== undefined && botUsername !== undefined &&
      toAsciiLowerCase(startLink.username) === toAsciiLowerCase(botUsername);
  }

  /** Returns a callback query the account created, or `undefined` for any other query. */
  getAccountCallbackQuery(
    { accountId, callbackQueryId }: AccountCallbackQueryKey,
  ): CallbackQuery | undefined {
    const callbackQuery = this.#callbackQueries.getCallbackQuery(callbackQueryId);
    return callbackQuery?.accountId === accountId ? callbackQuery : undefined;
  }
}

/** Whether a message has a callback button with the data, in its inline keyboard or rich message. */
function hasCallbackButton(message: ChatMessage, callbackData: string): boolean {
  const isPressedButton = (action: RichMessageButtonAction) =>
    action.kind === 'callback' && action.callbackData === callbackData;
  return (message.inlineKeyboard?.some((row) => row.some(isPressedButton)) ?? false) ||
    (message.content.kind === 'rich_message' &&
      listRichMessageButtons(message.content).some(({ action }) => isPressedButton(action)));
}
