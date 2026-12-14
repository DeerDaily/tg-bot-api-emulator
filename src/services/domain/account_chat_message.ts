import {
  type ChatMessageLookup,
  type PrivateChatAccessPredicates,
  type PrivateChatIdentityPolicy,
  reachSupergroupAsMember,
  type SupergroupAccessPredicates,
  type SupergroupIdentityPolicy,
} from '../../types/chat_policy.ts';
import type { VirtualAccount } from '../../types/virtual_account.ts';
import type {
  AccountChatAddress,
  PrivateChatKey,
  PrivateConversation,
  Supergroup,
  SupergroupChatKey,
} from '../../types/virtual_chat.ts';
import type { PrivateMessage, SupergroupMessage } from '../../types/virtual_message.ts';

/** A message of an account's private chat with a bot, as the account addresses it. */
export interface AccountPrivateChatMessageKey {
  readonly accountId: number;
  readonly botId: number;
  /** The ID of the message in the bot's message box. */
  readonly messageId: number;
}

/** A message of a supergroup, as an account addresses it. */
export interface AccountSupergroupMessageKey {
  readonly accountId: number;
  readonly chatId: number;
  /** The ID of the message in the supergroup. */
  readonly messageId: number;
}

/** A message as an account addresses it. */
export interface AccountChatMessageKey {
  readonly accountId: number;
  /**
   * The account's private chat with a bot, where the bot's message box numbers messages, or a
   * supergroup, which numbers its own messages.
   */
  readonly chat: AccountChatAddress;
  /** The ID of the message, as the chat numbers it for its bots. */
  readonly messageId: number;
}

/**
 * Why an account cannot reach a message of its private chat with a bot: the account or bot does
 * not exist, or the chat has no such message for the account.
 */
export type AccountPrivateChatMessageLookupFailureReason =
  | 'account_not_found'
  | 'bot_not_found'
  | 'message_not_found';

/**
 * Why an account cannot reach a message of a supergroup: the account or supergroup does not exist,
 * the account is no member of it, or the supergroup has no such message.
 */
export type AccountSupergroupMessageLookupFailureReason =
  | 'account_not_found'
  | 'chat_not_found'
  | 'not_a_member'
  | 'message_not_found';

/**
 * Why an account cannot reach a message: the account or the bot of a private chat does not exist,
 * the supergroup does not exist or the account is no member of it, or the chat has no such message
 * for the account, as a private chat with a bot that never wrote to the account has none.
 */
export type AccountChatMessageLookupFailureReason =
  | AccountPrivateChatMessageLookupFailureReason
  | AccountSupergroupMessageLookupFailureReason;

/** A private message an account reached, with the private conversation that holds it. */
export type AccountPrivateChatMessageLookupResult =
  | {
    readonly found: true;
    readonly message: PrivateMessage;
    readonly chat: PrivateConversation;
  }
  | { readonly found: false; readonly reason: AccountPrivateChatMessageLookupFailureReason };

/** A supergroup message an account reached, with the supergroup that holds it. */
export type AccountSupergroupMessageLookupResult =
  | {
    readonly found: true;
    readonly message: SupergroupMessage;
    readonly chat: Supergroup;
  }
  | { readonly found: false; readonly reason: AccountSupergroupMessageLookupFailureReason };

/** A message an account reached, with the private conversation or supergroup that holds it. */
export type AccountChatMessageLookupResult =
  | AccountPrivateChatMessageLookupResult
  | AccountSupergroupMessageLookupResult;

/** Mixed-address lookup of a message as an account reads it, for features shared across chats. */
export interface AccountChatMessageLookup {
  findMessage(key: AccountChatMessageKey): AccountChatMessageLookupResult;
}

/**
 * Reads messages as an account reads them: a message of its private chat with a bot, or of a
 * supergroup it is a member of. The features that act on a message, such as pressing its buttons,
 * voting in its poll or forwarding it, apply their own rules to what the reader finds.
 */
export interface AccountChatMessageReader extends AccountChatMessageLookup {
  findPrivateMessage(key: AccountPrivateChatMessageKey): AccountPrivateChatMessageLookupResult;
  findSupergroupMessage(key: AccountSupergroupMessageKey): AccountSupergroupMessageLookupResult;
}

interface AccountLookup {
  getById(accountId: number): VirtualAccount | undefined;
}

type PrivateChatReading =
  & Pick<PrivateChatIdentityPolicy, 'identifyChatForAccount'>
  & Pick<PrivateChatAccessPredicates, 'findConversation'>
  & ChatMessageLookup<PrivateChatKey, PrivateMessage>;

type SupergroupReading =
  & Pick<SupergroupIdentityPolicy, 'identifyChatForAccount'>
  & Pick<SupergroupAccessPredicates, 'resolveAccountMembership'>
  & ChatMessageLookup<SupergroupChatKey, SupergroupMessage>;

/** What an account's message lookup asks: whether the account exists, and each chat type. */
interface AccountChatMessageReaderDependencies {
  readonly accounts: AccountLookup;
  readonly privateChats: PrivateChatReading;
  readonly supergroups: SupergroupReading;
}

/**
 * Creates the reader of a session's messages for its accounts. The account must exist. In a
 * private chat, the bot must exist, and the account finds messages once the conversation exists:
 * once the account started it, or once the bot wrote to it under a join request's contact grant,
 * which opens the conversation without starting it. In a supergroup, the account must be a current
 * member.
 */
export function createAccountChatMessageReader(
  dependencies: AccountChatMessageReaderDependencies,
): AccountChatMessageReader {
  const findPrivateMessage = (
    { accountId, botId, messageId }: AccountPrivateChatMessageKey,
  ): AccountPrivateChatMessageLookupResult => {
    if (dependencies.accounts.getById(accountId) === undefined) {
      return { found: false, reason: 'account_not_found' };
    }
    return findPrivateChatMessage(dependencies.privateChats, accountId, botId, messageId);
  };
  const findSupergroupMessage = (
    { accountId, chatId, messageId }: AccountSupergroupMessageKey,
  ): AccountSupergroupMessageLookupResult => {
    if (dependencies.accounts.getById(accountId) === undefined) {
      return { found: false, reason: 'account_not_found' };
    }
    return findSupergroupChatMessage(dependencies.supergroups, accountId, chatId, messageId);
  };

  return {
    findPrivateMessage,
    findSupergroupMessage,
    findMessage: ({ accountId, chat, messageId }) =>
      chat.type === 'private'
        ? findPrivateMessage({ accountId, botId: chat.botId, messageId })
        : findSupergroupMessage({ accountId, chatId: chat.chatId, messageId }),
  };
}

function findPrivateChatMessage(
  privateChats: PrivateChatReading,
  accountId: number,
  botId: number,
  botMessageId: number,
): AccountPrivateChatMessageLookupResult {
  const identification = privateChats.identifyChatForAccount(accountId, {
    type: 'private',
    peerId: botId,
  });
  if (!identification.identified) {
    return { found: false, reason: identification.reason };
  }
  const conversation = privateChats.findConversation(identification.key);
  const message = conversation === undefined
    ? undefined
    : privateChats.findMessageByChatMessageId(identification.key, botMessageId);
  if (conversation === undefined || message === undefined) {
    return { found: false, reason: 'message_not_found' };
  }
  return { found: true, message, chat: conversation };
}

function findSupergroupChatMessage(
  supergroups: SupergroupReading,
  accountId: number,
  chatId: number,
  messageId: number,
): AccountSupergroupMessageLookupResult {
  const reach = reachSupergroupAsMember(supergroups, accountId, { type: 'supergroup', chatId });
  if (!reach.reached) {
    return { found: false, reason: reach.reason };
  }
  const message = supergroups.findMessageByChatMessageId(reach.key, messageId);
  if (message === undefined) {
    return { found: false, reason: 'message_not_found' };
  }
  return { found: true, message, chat: reach.supergroup };
}
