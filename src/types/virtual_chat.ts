import type { ChatPermissions } from './chat_permissions.ts';
import { isUserId } from './telegram_identity.ts';

/**
 * Identifies a private conversation by its participants, each named by its role, the account and
 * the bot, so the key is the same whichever participant addresses the conversation.
 */
export interface PrivateConversationKey {
  readonly accountId: number;
  readonly botId: number;
}

/**
 * Identifies a private conversation between two bots by its participants. Neither bot has a role
 * of its own, so the key names them in the order of their IDs, and is the same whichever bot
 * addresses the conversation. `getBotToBotConversationKey` builds it.
 */
interface BotToBotConversationKey {
  readonly lowerBotId: number;
  readonly higherBotId: number;
}

/**
 * The key of the private conversation between a bot and another bot. A bot has no private
 * conversation with itself.
 *
 * @throws {Error} when both IDs name the same bot.
 */
export function getBotToBotConversationKey(
  botId: number,
  peerBotId: number,
): BotToBotConversationKey {
  if (botId === peerBotId) {
    throw new Error(`Bot ${botId} has no private conversation with itself`);
  }
  return botId < peerBotId
    ? { lowerBotId: botId, higherBotId: peerBotId }
    : { lowerBotId: peerBotId, higherBotId: botId };
}

/** The other bot of a bot-to-bot conversation, as one of its bots sees it. */
export function getBotToBotConversationPeerId(
  { lowerBotId, higherBotId }: BotToBotConversationKey,
  botId: number,
): number {
  if (botId === lowerBotId) {
    return higherBotId;
  }
  if (botId === higherBotId) {
    return lowerBotId;
  }
  throw new Error(`Bot ${botId} is no participant of conversation ${lowerBotId}:${higherBotId}`);
}

/**
 * A chat as an actor addresses it, relative to that actor: its private chat with a peer, a bot for
 * an account and an account for a bot, or a supergroup. The chat type's identity policy resolves
 * it to the `ChatKey` of the chat it names, without deciding what the actor may do there.
 */
export type ChatAddress =
  | { readonly type: 'private'; readonly peerId: number }
  | { readonly type: 'supergroup'; readonly chatId: number };

export type PrivateChatAddress = Extract<ChatAddress, { readonly type: 'private' }>;
export type SupergroupChatAddress = Extract<ChatAddress, { readonly type: 'supergroup' }>;

/**
 * A chat as an account addresses it through the control API: its private chat with a bot, by the
 * bot's ID, or a supergroup. It names the same chat as the account's `ChatAddress`, whose private
 * peer is always a bot.
 */
export type AccountChatAddress = AccountPrivateChatAddress | SupergroupChatAddress;

/** An account's private chat with a bot, as the account addresses it, by the bot's ID. */
interface AccountPrivateChatAddress {
  readonly type: 'private';
  readonly botId: number;
}

/**
 * The chat a bot addresses by a Bot API `chat_id`: a user's ID names the bot's private chat with
 * that user, and any other ID a supergroup. It is where the Bot API decides a chat reference's chat
 * type, once per reference; what the bot may do there, and whether the chat exists, each operation
 * decides from the address it is given.
 */
export function getBotApiChatAddress(chatId: number): ChatAddress {
  return isUserId(chatId) ? { type: 'private', peerId: chatId } : { type: 'supergroup', chatId };
}

/**
 * A chat as the emulator identifies it, the same for every participant: a private conversation of
 * an account and a bot by its participants' roles, a private conversation of two bots by its
 * bots, or a supergroup by its ID. The Bot API shows both kinds of conversation as private chats.
 */
export type ChatKey =
  | { readonly type: 'private'; readonly conversation: PrivateConversationKey }
  | { readonly type: 'bot_to_bot_private'; readonly conversation: BotToBotConversationKey }
  | { readonly type: 'supergroup'; readonly chatId: number };

export type PrivateChatKey = Extract<ChatKey, { readonly type: 'private' }>;
export type BotToBotPrivateChatKey = Extract<ChatKey, { readonly type: 'bot_to_bot_private' }>;
export type SupergroupChatKey = Extract<ChatKey, { readonly type: 'supergroup' }>;

/** The type of a chat as the emulator keys it, which selects the chat type's rules and messages. */
export type ChatType = ChatKey['type'];

/**
 * The key of a chat of the given type. Code generic over chat types takes a chat by this type, so
 * the type of the chat it is given selects the type of what it returns.
 */
export type ChatKeyOfType<Type extends ChatType> = ChatKey & { readonly type: Type };

/**
 * An authenticated account or bot that acts in a chat: the principal whose access an operation
 * checks. It is not the sender a message shows, which the message's own attribution records.
 */
export type ChatActor =
  | { readonly kind: 'account'; readonly accountId: number }
  | { readonly kind: 'bot'; readonly botId: number };

/**
 * The chat in which a bot's chat action shows, which the bot's address names, identified without
 * checking that it exists: its private conversation with the account, or the supergroup. Only an
 * account's client shows chat actions, so the peer of a private address is taken as an account.
 */
export function getBotChatActionChatKey(botId: number, address: ChatAddress): ChatActionChatKey {
  return address.type === 'private'
    ? { type: 'private', conversation: { accountId: address.peerId, botId } }
    : { type: 'supergroup', chatId: address.chatId };
}

/**
 * What a bot shows it is doing in a chat, such as typing, by the Bot API names. `cancel` stops
 * showing an action.
 */
export type ChatAction =
  | 'cancel'
  | 'typing'
  | 'record_video'
  | 'upload_video'
  | 'record_voice'
  | 'upload_voice'
  | 'upload_photo'
  | 'upload_document'
  | 'choose_sticker'
  | 'find_location'
  | 'record_video_note'
  | 'upload_video_note';

/**
 * A chat in which accounts' clients show the chat actions of bots: a bot's private chat with an
 * account, or a supergroup. A bot-to-bot conversation has no account to show them to.
 */
export type ChatActionChatKey = PrivateChatKey | SupergroupChatKey;

/** A chat action a bot shows, which `cancel` is not. */
export type ShownChatActionType = Exclude<ChatAction, 'cancel'>;

/** A chat action an account's client shows: which bot shows it, and what the bot is doing. */
export interface VisibleChatAction {
  readonly botId: number;
  readonly action: ShownChatActionType;
}

/** Which participant of a private conversation, identified relative to its key. */
export type PrivateConversationRole = 'account' | 'bot';

export interface PrivateConversation extends PrivateConversationKey {
  readonly kind: 'private';
  /**
   * Telegram's `chat_instance`: an opaque signed 64-bit decimal that identifies the chat in
   * callback queries from its messages.
   */
  readonly chatInstance: string;
}

export interface Supergroup {
  readonly kind: 'supergroup';
  readonly id: number;
  readonly title: string;
  /**
   * The public username that makes the supergroup public, by which bots can address it as
   * `@username`; omitted for a private supergroup. It is unique among the session's usernames,
   * compared without case.
   */
  readonly username?: string;
  readonly description?: string;
  /** Telegram's `chat_instance` of the supergroup, as `PrivateConversation` describes it. */
  readonly chatInstance: string;
  /**
   * Whether the owner protects all of the supergroup's messages from forwarding and saving, as
   * Telegram's "Restrict saving content" setting does, whoever sent them and whenever.
   */
  readonly hasProtectedContent: boolean;
  /**
   * What members may do unless a restriction of their own withholds more: the permissions that
   * Telegram's `default_banned_rights` of a supergroup does not ban. Administrators are exempt.
   */
  readonly defaultPermissions: ChatPermissions;
}

export type SharedChat = Supergroup;

/** Creates a `chat_instance`: Telegram's chat instances look like random signed 64-bit integers. */
export function createChatInstance(): string {
  return crypto.getRandomValues(new BigInt64Array(1))[0].toString();
}
