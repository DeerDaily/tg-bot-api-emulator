/**
 * Pinning messages, written once for every chat type: bots and accounts pin and unpin messages of
 * their chats, and accounts read which messages a chat pins. The pinning mechanics are shared;
 * what differs per pinner and chat type is how the pinner reaches the chat, which its chat type's
 * policy decides, whether it holds the right to pin there, and how its pin is recorded.
 *
 * @module
 */
import {
  type ChatMembership,
  getEffectiveChatPermissions,
  holdsSupergroupAdministratorRight,
  type SupergroupBotAccessFailureReason,
} from '../../types/chat_membership.ts';
import {
  type ChatMessageLookup,
  type PrivateChatAccessPredicates,
  type PrivateChatIdentityPolicy,
  reachSupergroupAsMember,
  type SupergroupAccessPredicates,
  type SupergroupIdentityPolicy,
} from '../../types/chat_policy.ts';
import type { TransactionalRunner } from '../../transactions/session/session_transactions.ts';
import type { VirtualAccount } from '../../types/virtual_account.ts';
import type { VirtualBot } from '../../types/virtual_bot.ts';
import type {
  ChatActor,
  ChatAddress,
  ChatKey,
  ChatKeyOfType,
  ChatType,
  PrivateChatAddress,
  PrivateChatKey,
  PrivateConversationKey,
  PrivateConversationRole,
  Supergroup,
  SupergroupChatAddress,
  SupergroupChatKey,
} from '../../types/virtual_chat.ts';
import {
  type CanonicalMessageId,
  type ChatMessage,
  type ChatMessageOfType,
  isContentMessage,
  type MessagePinnedContent,
  type PrivateMessage,
  type SupergroupMessage,
  type SupergroupMessageSender,
} from '../../types/virtual_message.ts';

/** A bot's pin of a message of one of its chats. */
interface BotMessagePin {
  readonly fromBotId: number;
  /** The chat as the bot addresses it. */
  readonly chat: ChatAddress;
  /**
   * The message's chat message ID: in a private chat, its ID in the bot's message box; in a
   * supergroup, the supergroup's ID.
   */
  readonly messageId: number;
  /**
   * Whether the pin's service message notifies a supergroup's members without sound, as the Bot
   * API's `disable_notification` asks. A private chat's pins always notify without sound.
   */
  readonly isSilent: boolean;
}

/** A bot's unpin of a message of one of its chats. */
interface BotMessageUnpin {
  readonly fromBotId: number;
  readonly chat: ChatAddress;
  /**
   * The message's chat message ID, as `BotMessagePin` describes it; omitted to unpin the newest
   * pinned message, as the Bot API's `unpinChatMessage` does without a `message_id`.
   */
  readonly messageId?: number;
}

/** A bot's unpin of every pinned message of one of its chats. */
interface BotChatMessagesUnpin {
  readonly fromBotId: number;
  readonly chat: ChatAddress;
}

/** An account's pin of a message of its private chat with a bot. */
interface AccountPrivateMessagePin {
  readonly fromAccountId: number;
  readonly chat: PrivateChatAddress;
  /** The message's ID in the bot's message box. */
  readonly messageId: number;
  /** As for `BotMessagePin`. */
  readonly isSilent: boolean;
}

/** An account's pin of a message of a supergroup. */
interface AccountSupergroupMessagePin {
  readonly fromAccountId: number;
  readonly chat: SupergroupChatAddress;
  /** The message's ID in the supergroup. */
  readonly messageId: number;
  /** As for `BotMessagePin`. */
  readonly isSilent: boolean;
}

/** An account's unpin of a message of its private chat with a bot. */
interface AccountPrivateMessageUnpin {
  readonly fromAccountId: number;
  readonly chat: PrivateChatAddress;
  /** As for `BotMessageUnpin`, by the ID `AccountPrivateMessagePin` describes. */
  readonly messageId?: number;
}

/** An account's unpin of a message of a supergroup. */
interface AccountSupergroupMessageUnpin {
  readonly fromAccountId: number;
  readonly chat: SupergroupChatAddress;
  /** As for `BotMessageUnpin`, by the ID `AccountSupergroupMessagePin` describes. */
  readonly messageId?: number;
}

interface GetPrivatePinnedMessagesInput {
  readonly accountId: number;
  readonly chat: PrivateChatAddress;
}

interface GetSupergroupPinnedMessagesInput {
  readonly accountId: number;
  readonly chat: SupergroupChatAddress;
}

/**
 * The types by which one pinner's pins in a chat of one type differ from the others, which the
 * pinning operations report precisely: how the chat is addressed, what reaching it finds, and why
 * the chat is not reached or its pins may not be changed.
 */
interface PinningTargetingTypes {
  readonly address: ChatAddress;
  /** The chat reached to change its pins, with what deciding about them needs to know. */
  readonly reached: { readonly key: ChatKey };
  /** Why the pinner does not reach the chat to change its pins. */
  readonly accessFailureReason: string;
  /** Why the pinner, having reached the chat, may not change its pins. */
  readonly rightFailureReason: string;
}

/**
 * How one pinner reaches a chat of one type to change its pins, whether it may, and how its pin
 * is recorded. Every change reaches the chat first, then finds the message, then checks the right
 * to pin, as TDLib's `pin_dialog_message` orders them.
 */
interface PinningTargeting<Types extends PinningTargetingTypes> {
  /** Reaches the chat to change its pins, checking the pinner's access in the chat's order. */
  reachChatToChangePins(
    pinnerId: number,
    chat: Types['address'],
  ):
    | ({ readonly reached: true } & Types['reached'])
    | { readonly reached: false; readonly reason: Types['accessFailureReason'] };
  /** Finds a message of the reached chat by its chat message ID. */
  findMessage(reached: Types['reached'], messageId: number): ChatMessage | undefined;
  /** Why the pinner may not change the reached chat's pins; `undefined` when it may. */
  findRightRefusal(reached: Types['reached']): Types['rightFailureReason'] | undefined;
  /** Records the pin as the pinner's service message of the chat. */
  recordPin(
    reached: Types['reached'],
    pinnerId: number,
    pinnedMessageId: CanonicalMessageId,
    isSilent: boolean,
  ): void;
}

/** A supergroup a pinner reached as a member, with whether it may pin there. */
interface ReachedSupergroupForPins {
  readonly key: SupergroupChatKey;
  /** Whether the pinner holds the `can_pin_messages` permission there. */
  readonly canPinMessages: boolean;
}

/**
 * A bot reaches its private chat once the account exists and has started the chat, and may then
 * change its pins unless the account blocks the bot: a join request's contact grant lets the bot
 * write there, but not pin. Either participant pins any of the chat's messages.
 */
export interface BotPrivateChatPinningTypes {
  readonly address: PrivateChatAddress;
  readonly reached: { readonly key: PrivateChatKey };
  readonly accessFailureReason: 'account_not_found' | 'conversation_not_started' | 'bot_blocked';
  readonly rightFailureReason: never;
}

/**
 * A bot reaches a supergroup as a member, as the official Bot API server's `check_chat` requires,
 * and changes its pins with the `can_pin_messages` permission.
 */
export interface BotSupergroupPinningTypes {
  readonly address: SupergroupChatAddress;
  readonly reached: ReachedSupergroupForPins;
  readonly accessFailureReason: SupergroupBotAccessFailureReason;
  readonly rightFailureReason: 'not_enough_rights';
}

/**
 * An account reaches its private chat with an existing bot, started or not, and changes its pins
 * unless it blocks the bot: as for their messages, neither participant then writes there. It
 * reads the chat's pins either way.
 */
export interface AccountPrivateChatPinningTypes {
  readonly address: PrivateChatAddress;
  readonly reached: { readonly key: PrivateChatKey };
  /** `chat_not_found`: no such bot exists. */
  readonly accessFailureReason: 'chat_not_found' | 'bot_blocked';
  readonly rightFailureReason: never;
}

/**
 * An account reaches a supergroup as a member, to read its pins or to change them with the
 * `can_pin_messages` permission.
 */
export interface AccountSupergroupPinningTypes {
  readonly address: SupergroupChatAddress;
  readonly reached: ReachedSupergroupForPins;
  readonly accessFailureReason: 'chat_not_found' | 'not_a_member';
  readonly rightFailureReason: 'not_enough_rights';
}

/** Why a pin or an unpin of a message changed nothing, in the order Telegram checks. */
type PinChangeFailureReason<Types extends PinningTargetingTypes, PinnerFailureReason> =
  | PinnerFailureReason
  | Types['accessFailureReason']
  /** No such message is in the chat; for an unpin without a target, no message is pinned. */
  | 'message_not_found'
  | Types['rightFailureReason']
  /** The message records a change of its chat, which TDLib's `can_pin_message` refuses. */
  | 'service_message_not_pinnable';

export type MessagePinResult<Types extends PinningTargetingTypes, PinnerFailureReason> =
  | { readonly pinned: true }
  | {
    readonly pinned: false;
    /** `message_already_pinned`: Telegram's servers refuse a pin that changes nothing. */
    readonly reason:
      | PinChangeFailureReason<Types, PinnerFailureReason>
      | 'message_already_pinned';
  };

export type MessageUnpinResult<Types extends PinningTargetingTypes, PinnerFailureReason> =
  | { readonly unpinned: true }
  | {
    readonly unpinned: false;
    /** `message_not_pinned`: Telegram's servers refuse an unpin that changes nothing. */
    readonly reason: PinChangeFailureReason<Types, PinnerFailureReason> | 'message_not_pinned';
  };

export type ChatMessagesUnpinResult<Types extends PinningTargetingTypes, PinnerFailureReason> =
  /** The chat pins nothing now, including when it pinned nothing before. */
  | { readonly unpinned: true }
  | {
    readonly unpinned: false;
    /** As for a single unpin, except that no message is looked up. */
    readonly reason:
      | PinnerFailureReason
      | Types['accessFailureReason']
      | Types['rightFailureReason'];
  };

/** The pinning types of a bot's chats, of either type. */
type BotPinningTypes = BotPrivateChatPinningTypes | BotSupergroupPinningTypes;

/** The failure of a bot whose identity no longer exists. */
type BotNotFoundReason = 'bot_not_found';

/** The failure of an account whose identity does not exist. */
type PinnerNotFoundReason = 'pinner_not_found';

type BotMessagePinResult = MessagePinResult<BotPinningTypes, BotNotFoundReason>;
type BotMessageUnpinResult = MessageUnpinResult<BotPinningTypes, BotNotFoundReason>;
type BotChatMessagesUnpinResult = ChatMessagesUnpinResult<
  BotPinningTypes,
  BotNotFoundReason
>;
type AccountPrivateMessagePinResult = MessagePinResult<
  AccountPrivateChatPinningTypes,
  PinnerNotFoundReason
>;
type AccountSupergroupMessagePinResult = MessagePinResult<
  AccountSupergroupPinningTypes,
  PinnerNotFoundReason
>;
type AccountPrivateMessageUnpinResult = MessageUnpinResult<
  AccountPrivateChatPinningTypes,
  PinnerNotFoundReason
>;
type AccountSupergroupMessageUnpinResult = MessageUnpinResult<
  AccountSupergroupPinningTypes,
  PinnerNotFoundReason
>;

type GetPrivatePinnedMessagesResult =
  | {
    readonly found: true;
    /** The private chat's pinned messages, newest first. */
    readonly messages: readonly PrivateMessage[];
  }
  | {
    readonly found: false;
    /** Blocking the bot keeps no account from reading its private chat's pins. */
    readonly reason: PinnerNotFoundReason | 'chat_not_found';
  };

type GetSupergroupPinnedMessagesResult =
  | {
    readonly found: true;
    /** The supergroup's pinned messages, newest first. */
    readonly messages: readonly SupergroupMessage[];
  }
  | {
    readonly found: false;
    readonly reason: PinnerNotFoundReason | 'chat_not_found' | 'not_a_member';
  };

interface AccountLookup {
  getById(accountId: number): VirtualAccount | undefined;
}

interface BotLookup {
  getById(botId: number): VirtualBot | undefined;
}

/** Records the service messages of pins, in a chat of either type. */
interface PinServiceMessageRecording {
  recordPrivateChatServiceMessage(input: {
    readonly conversation: PrivateConversationKey;
    readonly sender: PrivateConversationRole;
    readonly content: MessagePinnedContent;
    readonly isSilent: boolean;
  }): PrivateMessage;
  recordSupergroupServiceMessage(input: {
    readonly chatId: number;
    readonly sender: SupergroupMessageSender;
    readonly content: MessagePinnedContent;
    readonly changedAtUnixSeconds: number;
    readonly isSilent: boolean;
  }): SupergroupMessage;
}

interface PinnedMessageStore {
  getChatMessages<Type extends ChatType>(
    chat: ChatKeyOfType<Type>,
  ): readonly ChatMessageOfType<Type>[];
  setMessagePinned(messageId: CanonicalMessageId, isPinned: boolean): ChatMessage;
}

/** The private chat policy's rules that pinning asks for. */
type PrivateChatPinningPolicy =
  & PrivateChatIdentityPolicy
  & Pick<PrivateChatAccessPredicates, 'isConversationStarted' | 'isBotBlocked'>
  & ChatMessageLookup<PrivateChatKey, PrivateMessage>;

/** The supergroup policy's rules that pinning asks for. */
type SupergroupPinningPolicy =
  & SupergroupIdentityPolicy
  & SupergroupAccessPredicates
  & ChatMessageLookup<SupergroupChatKey, SupergroupMessage>;

/** The session's transactions, in which each change of a chat's pins runs. */
type MessagePinningTransactions = TransactionalRunner;

interface MessagePinningServiceDependencies {
  readonly accounts: AccountLookup;
  readonly bots: BotLookup;
  readonly privateChats: PrivateChatPinningPolicy;
  readonly supergroups: SupergroupPinningPolicy;
  readonly serviceMessages: PinServiceMessageRecording;
  readonly messages: PinnedMessageStore;
  /** Runs each pin, unpin and unpin of all as one transaction. */
  readonly transactions: MessagePinningTransactions;
  readonly currentUnixTimeSeconds: () => number;
}

/**
 * Pins and unpins messages of private chats and supergroups, for accounts and bots alike, and
 * reads which messages a chat pins.
 *
 * As on Telegram, a chat pins any number of its messages, each marked as pinned, so the pinned
 * messages are those of the chat's current history that carry the mark; deleting a message
 * unpins it. Either participant of a private chat pins and unpins any of its messages; in a
 * supergroup, the pinner needs the `can_pin_messages` permission, as `canPinSupergroupMessages`
 * decides it. Service messages are never pinned. Each pin is recorded as a service message of the
 * pinner, which the chat's bots receive; an unpin records nothing, as Telegram has no service
 * message for it.
 *
 * Each pinner has its own entry points, which select the chat type's targeting by the address and
 * report exactly the failures that pinner can meet, in Telegram's order.
 *
 * Each change of a chat's pins runs as one transaction, checks included: a pin and its service
 * message, with the updates it becomes, are published together, or not at all, and an unpin of
 * every message unpins all of them or none.
 */
export class MessagePinningService {
  readonly #accounts: AccountLookup;
  readonly #bots: BotLookup;
  readonly #messages: PinnedMessageStore;
  readonly #transactions: MessagePinningTransactions;
  readonly #botPrivateChatTargeting: PinningTargeting<BotPrivateChatPinningTypes>;
  readonly #botSupergroupTargeting: PinningTargeting<BotSupergroupPinningTypes>;
  readonly #accountPrivateChatTargeting: PinningTargeting<AccountPrivateChatPinningTypes>;
  readonly #accountSupergroupTargeting: PinningTargeting<AccountSupergroupPinningTypes>;
  readonly #privateChats: PrivateChatPinningPolicy;
  readonly #supergroups: SupergroupPinningPolicy;

  constructor(
    {
      accounts,
      bots,
      privateChats,
      supergroups,
      serviceMessages,
      messages,
      transactions,
      currentUnixTimeSeconds,
    }: MessagePinningServiceDependencies,
  ) {
    this.#accounts = accounts;
    this.#bots = bots;
    this.#messages = messages;
    this.#transactions = transactions;
    this.#privateChats = privateChats;
    this.#supergroups = supergroups;
    this.#botPrivateChatTargeting = {
      ...createPrivateChatPinning(privateChats, serviceMessages, 'bot'),
      reachChatToChangePins: (botId, chat) => {
        const identification = privateChats.identifyChatForBot(botId, chat);
        if (!identification.identified) {
          return { reached: false, reason: identification.reason };
        }
        const { key } = identification;
        if (!privateChats.isConversationStarted(key)) {
          return { reached: false, reason: 'conversation_not_started' };
        }
        return privateChats.isBotBlocked(key)
          ? { reached: false, reason: 'bot_blocked' }
          : { reached: true, key };
      },
    };
    this.#botSupergroupTargeting = {
      ...createSupergroupPinning(
        supergroups,
        serviceMessages,
        currentUnixTimeSeconds,
        (botId) => ({ kind: 'bot', botId }),
      ),
      reachChatToChangePins: (botId, chat) => {
        const identification = supergroups.identifyChatForBot(botId, chat);
        if (!identification.identified) {
          return { reached: false, reason: identification.reason };
        }
        const membership = supergroups.resolveBotMembership(botId, identification.supergroup);
        return membership.member
          ? {
            reached: true,
            key: identification.key,
            canPinMessages: canPinSupergroupMessages(
              identification.supergroup,
              membership.membership,
              { isBot: true },
            ),
          }
          : { reached: false, reason: membership.reason };
      },
    };
    this.#accountPrivateChatTargeting = {
      ...createPrivateChatPinning(privateChats, serviceMessages, 'account'),
      reachChatToChangePins: (accountId, chat) => {
        const identification = privateChats.identifyChatForAccount(accountId, chat);
        if (!identification.identified) {
          return { reached: false, reason: 'chat_not_found' };
        }
        return privateChats.isBotBlocked(identification.key)
          ? { reached: false, reason: 'bot_blocked' }
          : { reached: true, key: identification.key };
      },
    };
    this.#accountSupergroupTargeting = {
      ...createSupergroupPinning(
        supergroups,
        serviceMessages,
        currentUnixTimeSeconds,
        (accountId) => ({ kind: 'account', accountId }),
      ),
      reachChatToChangePins: (accountId, chat) => {
        const reach = reachSupergroupAsMember(supergroups, accountId, chat);
        return reach.reached
          ? {
            reached: true,
            key: reach.key,
            canPinMessages: canPinSupergroupMessages(reach.supergroup, reach.membership, {
              isBot: false,
            }),
          }
          : reach;
      },
    };
  }

  /**
   * Adds a message of a bot's chat to the chat's pinned messages, as `#pinMessage` checks it. The
   * bot receives the pin's service message, as the official server's `need_skip_update_message`
   * keeps a bot's own pins.
   */
  pinMessageByBot({ fromBotId, chat, ...pin }: BotMessagePin): BotMessagePinResult {
    if (this.#bots.getById(fromBotId) === undefined) {
      return { pinned: false, reason: 'bot_not_found' };
    }
    return chat.type === 'private'
      ? this.#pinMessage(this.#botPrivateChatTargeting, { pinnerId: fromBotId, chat, ...pin })
      : this.#pinMessage(this.#botSupergroupTargeting, { pinnerId: fromBotId, chat, ...pin });
  }

  /** Adds a message of an account's private chat with a bot to its pinned messages. */
  pinPrivateMessageByAccount(
    { fromAccountId, chat, ...pin }: AccountPrivateMessagePin,
  ): AccountPrivateMessagePinResult {
    if (this.#accounts.getById(fromAccountId) === undefined) {
      return { pinned: false, reason: 'pinner_not_found' };
    }
    return this.#pinMessage(this.#accountPrivateChatTargeting, {
      pinnerId: fromAccountId,
      chat,
      ...pin,
    });
  }

  /** Adds a message of a supergroup to its pinned messages, as an account. */
  pinSupergroupMessageByAccount(
    { fromAccountId, chat, ...pin }: AccountSupergroupMessagePin,
  ): AccountSupergroupMessagePinResult {
    if (this.#accounts.getById(fromAccountId) === undefined) {
      return { pinned: false, reason: 'pinner_not_found' };
    }
    return this.#pinMessage(this.#accountSupergroupTargeting, {
      pinnerId: fromAccountId,
      chat,
      ...pin,
    });
  }

  /** Removes a message of a bot's chat from its pinned messages, as `#unpinMessage` checks it. */
  unpinMessageByBot({ fromBotId, chat, messageId }: BotMessageUnpin): BotMessageUnpinResult {
    if (this.#bots.getById(fromBotId) === undefined) {
      return { unpinned: false, reason: 'bot_not_found' };
    }
    return chat.type === 'private'
      ? this.#unpinMessage(this.#botPrivateChatTargeting, fromBotId, chat, messageId)
      : this.#unpinMessage(this.#botSupergroupTargeting, fromBotId, chat, messageId);
  }

  /** Removes a message of an account's private chat with a bot from its pinned messages. */
  unpinPrivateMessageByAccount(
    { fromAccountId, chat, messageId }: AccountPrivateMessageUnpin,
  ): AccountPrivateMessageUnpinResult {
    if (this.#accounts.getById(fromAccountId) === undefined) {
      return { unpinned: false, reason: 'pinner_not_found' };
    }
    return this.#unpinMessage(this.#accountPrivateChatTargeting, fromAccountId, chat, messageId);
  }

  /** Removes a message of a supergroup from its pinned messages, as an account. */
  unpinSupergroupMessageByAccount(
    { fromAccountId, chat, messageId }: AccountSupergroupMessageUnpin,
  ): AccountSupergroupMessageUnpinResult {
    if (this.#accounts.getById(fromAccountId) === undefined) {
      return { unpinned: false, reason: 'pinner_not_found' };
    }
    return this.#unpinMessage(this.#accountSupergroupTargeting, fromAccountId, chat, messageId);
  }

  /** Removes every message of a bot's chat from its pinned messages, as `#unpinAllMessages` does. */
  unpinAllMessagesByBot({ fromBotId, chat }: BotChatMessagesUnpin): BotChatMessagesUnpinResult {
    if (this.#bots.getById(fromBotId) === undefined) {
      return { unpinned: false, reason: 'bot_not_found' };
    }
    return chat.type === 'private'
      ? this.#unpinAllMessages(this.#botPrivateChatTargeting, fromBotId, chat)
      : this.#unpinAllMessages(this.#botSupergroupTargeting, fromBotId, chat);
  }

  /**
   * Returns the pinned messages of an account's private chat with a bot, newest first. An account
   * that blocks the bot still reads its private chat's pins.
   */
  getPrivatePinnedMessages(
    { accountId, chat }: GetPrivatePinnedMessagesInput,
  ): GetPrivatePinnedMessagesResult {
    if (this.#accounts.getById(accountId) === undefined) {
      return { found: false, reason: 'pinner_not_found' };
    }
    const identification = this.#privateChats.identifyChatForAccount(accountId, chat);
    if (!identification.identified) {
      return { found: false, reason: 'chat_not_found' };
    }
    return { found: true, messages: this.#listPinnedMessages(identification.key) };
  }

  /**
   * Returns the pinned messages of a supergroup an account is a member of, newest first, as
   * Telegram's search for pinned messages lists them.
   */
  getSupergroupPinnedMessages(
    { accountId, chat }: GetSupergroupPinnedMessagesInput,
  ): GetSupergroupPinnedMessagesResult {
    if (this.#accounts.getById(accountId) === undefined) {
      return { found: false, reason: 'pinner_not_found' };
    }
    const reach = reachSupergroupAsMember(this.#supergroups, accountId, chat);
    return reach.reached
      ? { found: true, messages: this.#listPinnedMessages(reach.key) }
      : { found: false, reason: reach.reason };
  }

  /**
   * Returns a chat's newest pinned message, which the Bot API's `getChat` shows as the most recent
   * pinned message by sending date, as TDLib's `last_pinned_message_id` is the greatest pinned
   * message ID; `undefined` when the chat pins none. The caller checks the reader's access.
   */
  findNewestPinnedMessage<Type extends ChatType>(
    chat: ChatKeyOfType<Type>,
  ): ChatMessageOfType<Type> | undefined {
    return this.#listPinnedMessages(chat)[0];
  }

  /**
   * Pins a message, as TDLib's `pin_dialog_message` checks it: the pinner must reach the chat and
   * find the message there, then hold the right to pin, and the message must not be a service
   * message. Telegram's servers refuse to pin a pinned message. The pin is recorded as the
   * pinner's service message, which in a private chat notifies without sound, as the Bot API
   * documents notifications there to be always disabled.
   */
  #pinMessage<Types extends PinningTargetingTypes>(
    targeting: PinningTargeting<Types>,
    { pinnerId, chat, messageId, isSilent }: {
      readonly pinnerId: number;
      readonly chat: Types['address'];
      readonly messageId: number;
      readonly isSilent: boolean;
    },
  ): MessagePinResult<Types, never> {
    return this.#transactions.withinTransaction(() => {
      const reach = targeting.reachChatToChangePins(pinnerId, chat);
      if (!reach.reached) {
        return { pinned: false, reason: reach.reason };
      }
      const message = targeting.findMessage(reach, messageId);
      if (message === undefined) {
        return { pinned: false, reason: 'message_not_found' };
      }
      const refusal = findPinChangeRefusal(targeting, reach, message);
      if (refusal !== undefined) {
        return { pinned: false, reason: refusal };
      }
      if (message.isPinned) {
        return { pinned: false, reason: 'message_already_pinned' };
      }
      const pinnedMessage = this.#messages.setMessagePinned(message.id, true);
      targeting.recordPin(reach, pinnerId, pinnedMessage.id, isSilent);
      return { pinned: true };
    });
  }

  /**
   * Unpins a message, as TDLib's `pin_dialog_message` checks an unpin: as for a pin, so a service
   * message is refused even though it is never pinned. Without a target, the newest pinned
   * message is unpinned, as the official Bot API server finds it with `getChatPinnedMessage`.
   * Telegram's servers refuse to unpin a message that is not pinned.
   */
  #unpinMessage<Types extends PinningTargetingTypes>(
    targeting: PinningTargeting<Types>,
    pinnerId: number,
    chat: Types['address'],
    messageId: number | undefined,
  ): MessageUnpinResult<Types, never> {
    return this.#transactions.withinTransaction(() => {
      const reach = targeting.reachChatToChangePins(pinnerId, chat);
      if (!reach.reached) {
        return { unpinned: false, reason: reach.reason };
      }
      const message = messageId === undefined
        ? this.#listPinnedMessages(reach.key)[0]
        : targeting.findMessage(reach, messageId);
      if (message === undefined) {
        return { unpinned: false, reason: 'message_not_found' };
      }
      const refusal = findPinChangeRefusal(targeting, reach, message);
      if (refusal !== undefined) {
        return { unpinned: false, reason: refusal };
      }
      if (!message.isPinned) {
        return { unpinned: false, reason: 'message_not_pinned' };
      }
      this.#messages.setMessagePinned(message.id, false);
      return { unpinned: true };
    });
  }

  /**
   * Unpins every message of a chat, whoever wrote or pinned it, as TDLib's
   * `unpin_all_dialog_messages` checks it: the pinner must reach the chat and hold the right to
   * pin, both checked before any pin changes, whether the chat pins messages or none. A chat that
   * pins nothing is left as it is and the call succeeds, an emulator policy: Telegram's answer
   * there is not established, and a bot that resets a chat's pins need not know whether any are
   * left. As for a single unpin, no service message records it.
   */
  #unpinAllMessages<Types extends PinningTargetingTypes>(
    targeting: PinningTargeting<Types>,
    pinnerId: number,
    chat: Types['address'],
  ): ChatMessagesUnpinResult<Types, never> {
    return this.#transactions.withinTransaction(() => {
      const reach = targeting.reachChatToChangePins(pinnerId, chat);
      if (!reach.reached) {
        return { unpinned: false, reason: reach.reason };
      }
      const refusal = targeting.findRightRefusal(reach);
      if (refusal !== undefined) {
        return { unpinned: false, reason: refusal };
      }
      for (const message of this.#listPinnedMessages(reach.key)) {
        this.#messages.setMessagePinned(message.id, false);
      }
      return { unpinned: true };
    });
  }

  /** A chat's pinned messages, newest first: its history lists messages oldest first. */
  #listPinnedMessages<Type extends ChatType>(
    chat: ChatKeyOfType<Type>,
  ): readonly ChatMessageOfType<Type>[] {
    return this.#messages.getChatMessages(chat).filter((message) => message.isPinned).reverse();
  }
}

/**
 * How a private chat's messages are found and its pins recorded, for a pinner in the given role.
 * Either participant may change the chat's pins, and every pin notifies without sound.
 */
function createPrivateChatPinning(
  privateChats: PrivateChatPinningPolicy,
  serviceMessages: PinServiceMessageRecording,
  pinnerRole: PrivateConversationRole,
): Pick<
  PinningTargeting<BotPrivateChatPinningTypes | AccountPrivateChatPinningTypes>,
  'findMessage' | 'findRightRefusal' | 'recordPin'
> {
  return {
    findMessage: ({ key }, messageId) => privateChats.findMessageByChatMessageId(key, messageId),
    findRightRefusal: () => undefined,
    recordPin: ({ key }, _pinnerId, pinnedMessageId) => {
      serviceMessages.recordPrivateChatServiceMessage({
        conversation: key.conversation,
        sender: pinnerRole,
        content: { kind: 'message_pinned', pinnedMessageId },
        isSilent: true,
      });
    },
  };
}

/**
 * How a supergroup's messages are found and its pins recorded, for a pinner of one kind, whose ID
 * `toPinner` makes the actor that authors the pin. A member changes the supergroup's pins with the
 * `can_pin_messages` permission, and its pin notifies the members without sound when it asks.
 */
function createSupergroupPinning(
  supergroups: SupergroupPinningPolicy,
  serviceMessages: PinServiceMessageRecording,
  currentUnixTimeSeconds: () => number,
  toPinner: (pinnerId: number) => ChatActor,
): Pick<
  PinningTargeting<BotSupergroupPinningTypes | AccountSupergroupPinningTypes>,
  'findMessage' | 'findRightRefusal' | 'recordPin'
> {
  return {
    findMessage: ({ key }, messageId) => supergroups.findMessageByChatMessageId(key, messageId),
    findRightRefusal: ({ canPinMessages }) => canPinMessages ? undefined : 'not_enough_rights',
    recordPin: ({ key }, pinnerId, pinnedMessageId, isSilent) => {
      serviceMessages.recordSupergroupServiceMessage({
        chatId: key.chatId,
        sender: toPinner(pinnerId),
        content: { kind: 'message_pinned', pinnedMessageId },
        changedAtUnixSeconds: currentUnixTimeSeconds(),
        isSilent,
      });
    },
  };
}

/**
 * Whether a member may pin and unpin a supergroup's messages: as `getEffectiveChatPermissions`
 * decides `can_pin_messages`, except that, as the Bot API documents for that permission, a public
 * supergroup ignores its default permissions, so only the owner and administrators with the right
 * pin there.
 */
function canPinSupergroupMessages(
  supergroup: Supergroup,
  membership: ChatMembership,
  { isBot }: { readonly isBot: boolean },
): boolean {
  if (supergroup.username !== undefined) {
    return holdsSupergroupAdministratorRight(membership, 'can_pin_messages');
  }
  return getEffectiveChatPermissions(membership, {
    defaultPermissions: supergroup.defaultPermissions,
    isBot,
  }).has('can_pin_messages');
}

/**
 * Why a pinner that found a message may not pin or unpin it, in the order of TDLib's
 * `can_pin_message`: the right to pin comes first, then the message must not be a service message.
 */
function findPinChangeRefusal<Types extends PinningTargetingTypes>(
  targeting: PinningTargeting<Types>,
  reached: Types['reached'],
  message: ChatMessage,
): Types['rightFailureReason'] | 'service_message_not_pinnable' | undefined {
  return targeting.findRightRefusal(reached) ??
    (isContentMessage(message) ? undefined : 'service_message_not_pinnable');
}
