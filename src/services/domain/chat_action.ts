import type { ChatMembership } from '../../types/chat_membership.ts';
import type { VirtualAccount } from '../../types/virtual_account.ts';
import type { VirtualBot } from '../../types/virtual_bot.ts';
import type {
  ChatAction,
  ChatActionChatKey,
  PrivateConversationKey,
  SharedChat,
  VisibleChatAction,
} from '../../types/virtual_chat.ts';

/** Why an account cannot see the chat actions of a private chat with a bot. */
type PrivateChatActionsLookupFailureReason = 'account_not_found' | 'bot_not_found';

/** Why an account cannot see the chat actions of a supergroup. */
type SupergroupChatActionsLookupFailureReason =
  | 'account_not_found'
  | 'chat_not_found'
  | 'not_a_member';

type GetPrivateChatActionsResult =
  | { readonly found: true; readonly chatActions: readonly VisibleChatAction[] }
  | { readonly found: false; readonly reason: PrivateChatActionsLookupFailureReason };

type GetSupergroupChatActionsResult =
  | { readonly found: true; readonly chatActions: readonly VisibleChatAction[] }
  | { readonly found: false; readonly reason: SupergroupChatActionsLookupFailureReason };

export type GetChatActionsResult = GetPrivateChatActionsResult | GetSupergroupChatActionsResult;

type ExpirePrivateChatActionResult =
  | { readonly expired: true }
  | {
    readonly expired: false;
    readonly reason: PrivateChatActionsLookupFailureReason | 'chat_action_not_found';
  };

type ExpireSupergroupChatActionResult =
  | { readonly expired: true }
  | {
    readonly expired: false;
    readonly reason:
      | SupergroupChatActionsLookupFailureReason
      | 'bot_not_found'
      | 'chat_action_not_found';
  };

export type ExpireChatActionResult =
  | ExpirePrivateChatActionResult
  | ExpireSupergroupChatActionResult;

/** Identifies a supergroup as one of its members sees it. */
interface SupergroupChatActionsKey {
  readonly accountId: number;
  readonly chatId: number;
}

/** Identifies the chat action one bot shows in a supergroup, as one of its members sees it. */
interface SupergroupBotChatActionKey extends SupergroupChatActionsKey {
  readonly botId: number;
}

interface AccountLookup {
  getById(accountId: number): VirtualAccount | undefined;
}

interface BotLookup {
  getById(botId: number): VirtualBot | undefined;
}

interface SupergroupMembershipLookup {
  getSharedChat(chatId: number): SharedChat | undefined;
  getChatMembership(chatId: number, identityId: number): ChatMembership | undefined;
}

interface ChatActionStore {
  showAction(chat: ChatActionChatKey, shownAction: VisibleChatAction): void;
  removeAction(chat: ChatActionChatKey, botId: number): boolean;
  getActions(chat: ChatActionChatKey): readonly VisibleChatAction[];
}

interface ChatActionServiceDependencies {
  readonly accounts: AccountLookup;
  readonly bots: BotLookup;
  readonly sharedChats: SupergroupMembershipLookup;
  readonly chatActions: ChatActionStore;
}

type ChatActionChatLookup<FailureReason extends string> =
  | { readonly found: true; readonly chat: ChatActionChatKey }
  | { readonly found: false; readonly reason: FailureReason };

/**
 * Keeps the chat actions, such as typing, that bots show in their chats, as accounts' clients see
 * them through TDLib's `DialogActionManager`. A bot's action shows until it cancels it, until the
 * bot sends a message to the chat, which ends any action of a bot, or until a test expires it.
 *
 * Telegram's clients also stop showing an action 5.5 seconds after the bot last sent it. The
 * emulator never ends one as time passes, so what a test reads does not depend on how long it
 * took: the test expires the action at the point in its scenario it chooses.
 *
 * Callers check that the bot may send the action to the chat before recording it.
 */
export class ChatActionService {
  readonly #accounts: AccountLookup;
  readonly #bots: BotLookup;
  readonly #sharedChats: SupergroupMembershipLookup;
  readonly #chatActions: ChatActionStore;

  constructor({ accounts, bots, sharedChats, chatActions }: ChatActionServiceDependencies) {
    this.#accounts = accounts;
    this.#bots = bots;
    this.#sharedChats = sharedChats;
    this.#chatActions = chatActions;
  }

  /** Records a chat action a bot sent to a chat; `cancel` stops showing the bot's action. */
  recordBotChatAction(
    { botId, chat, action }: {
      readonly botId: number;
      readonly chat: ChatActionChatKey;
      readonly action: ChatAction;
    },
  ): void {
    if (action === 'cancel') {
      this.#chatActions.removeAction(chat, botId);
      return;
    }
    this.#chatActions.showAction(chat, { botId, action });
  }

  /** Ends the chat action of a bot that sent a message to the chat. */
  endBotChatAction({ botId, chat }: { readonly botId: number; readonly chat: ChatActionChatKey }) {
    this.#chatActions.removeAction(chat, botId);
  }

  /** Returns the chat action an account's client shows in its private chat with a bot. */
  getPrivateChatActions(key: PrivateConversationKey): GetPrivateChatActionsResult {
    return this.#getChatActions(this.#findPrivateChat(key));
  }

  /**
   * Returns the chat actions a member's client shows in a supergroup, in the order the bots last
   * sent them.
   */
  getSupergroupChatActions(key: SupergroupChatActionsKey): GetSupergroupChatActionsResult {
    return this.#getChatActions(this.#findSupergroupChat(key));
  }

  /**
   * Stops showing the chat action an account's client shows in its private chat with a bot, as
   * Telegram's clients do once the action times out. The bot is not told, and its next action
   * shows again.
   */
  expirePrivateChatAction(key: PrivateConversationKey): ExpirePrivateChatActionResult {
    return this.#expireChatAction(this.#findPrivateChat(key), key.botId);
  }

  /**
   * Stops showing one bot's chat action in a supergroup, for every member, as their clients do once
   * the action times out. The account only needs to be a member. Other bots' actions stay; the bot
   * is not told, and its next action shows again.
   */
  expireSupergroupChatAction(
    { accountId, chatId, botId }: SupergroupBotChatActionKey,
  ): ExpireSupergroupChatActionResult {
    const lookup = this.#findSupergroupChat({ accountId, chatId });
    if (lookup.found && this.#bots.getById(botId) === undefined) {
      return { expired: false, reason: 'bot_not_found' };
    }
    return this.#expireChatAction(lookup, botId);
  }

  #getChatActions<FailureReason extends string>(
    lookup: ChatActionChatLookup<FailureReason>,
  ):
    | { readonly found: true; readonly chatActions: readonly VisibleChatAction[] }
    | { readonly found: false; readonly reason: FailureReason } {
    return lookup.found
      ? { found: true, chatActions: this.#chatActions.getActions(lookup.chat) }
      : lookup;
  }

  #expireChatAction<FailureReason extends string>(
    lookup: ChatActionChatLookup<FailureReason>,
    botId: number,
  ):
    | { readonly expired: true }
    | { readonly expired: false; readonly reason: FailureReason | 'chat_action_not_found' } {
    if (!lookup.found) {
      return { expired: false, reason: lookup.reason };
    }
    return this.#chatActions.removeAction(lookup.chat, botId)
      ? { expired: true }
      : { expired: false, reason: 'chat_action_not_found' };
  }

  #findPrivateChat(
    conversation: PrivateConversationKey,
  ): ChatActionChatLookup<PrivateChatActionsLookupFailureReason> {
    if (this.#accounts.getById(conversation.accountId) === undefined) {
      return { found: false, reason: 'account_not_found' };
    }
    if (this.#bots.getById(conversation.botId) === undefined) {
      return { found: false, reason: 'bot_not_found' };
    }
    return { found: true, chat: { type: 'private', conversation } };
  }

  #findSupergroupChat(
    { accountId, chatId }: SupergroupChatActionsKey,
  ): ChatActionChatLookup<SupergroupChatActionsLookupFailureReason> {
    if (this.#accounts.getById(accountId) === undefined) {
      return { found: false, reason: 'account_not_found' };
    }
    if (this.#sharedChats.getSharedChat(chatId)?.kind !== 'supergroup') {
      return { found: false, reason: 'chat_not_found' };
    }
    if (this.#sharedChats.getChatMembership(chatId, accountId) === undefined) {
      return { found: false, reason: 'not_a_member' };
    }
    return { found: true, chat: { type: 'supergroup', chatId } };
  }
}
