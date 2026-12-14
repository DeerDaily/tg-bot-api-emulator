/**
 * Check-only compile-time checks that the message model admits only the chat, sender, and content
 * combinations each chat type permits, keeps chat-only senders distinct from authenticated actors,
 * and narrows `MessageRepository` reads to each chat type's own messages.
 *
 * Verified by `deno task check`; never executed at runtime.
 */
import type { MessageRepository } from '../src/repositories/message/message.ts';
import type { ChatActor, PrivateChatKey, SupergroupChatKey } from '../src/types/virtual_chat.ts';
import type {
  NewPrivateMessage,
  NewSupergroupMessage,
  PrivateMessage,
  SupergroupMessage,
  SupergroupMessageSender,
} from '../src/types/virtual_message.ts';

const PRIVATE_CHAT: PrivateChatKey = { type: 'private', conversation: { accountId: 1, botId: 2 } };
const SUPERGROUP: SupergroupChatKey = { type: 'supergroup', chatId: -1_000_000_000_001 };
const SENT_AT_UNIX_SECONDS = 1_700_000_000;
const TEXT = { kind: 'text', text: 'Hello', entities: [] } as const;

/** Fields that only one chat type's messages have, which the other's type lacks. */
interface ChatTypeSpecificFields {
  // @ts-expect-error Only supergroup messages take reactions.
  readonly privateReactions: PrivateMessage['reactions'];
  // @ts-expect-error Only private messages carry a message effect.
  readonly supergroupEffect: SupergroupMessage['messageEffectId'];
}

/**
 * A sender that a chat type may add, such as a chat posting as itself, which is attribution and
 * not an authenticated actor.
 */
type ChatSenderCandidate = SupergroupMessageSender | {
  readonly kind: 'chat';
  readonly chatId: number;
};

function _checkMessageModelTypes(
  messages: MessageRepository,
  chatSender: ChatSenderCandidate,
): void {
  const _validPrivateText: NewPrivateMessage = {
    chat: PRIVATE_CHAT,
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: TEXT,
    messageEffectId: '5104841245755180586',
  };
  const _validPrivateWebApp: NewPrivateMessage = {
    chat: PRIVATE_CHAT,
    sender: 'account',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: { kind: 'web_app_data', buttonText: 'Open', data: '{}' },
  };
  const _validSupergroupTitle: NewSupergroupMessage = {
    chat: SUPERGROUP,
    sender: { kind: 'bot', botId: 2 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: { kind: 'title_changed', title: 'Team' },
  };

  const _invalidPrivateChat: NewPrivateMessage = {
    // @ts-expect-error A private message belongs to a private chat.
    chat: SUPERGROUP,
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: TEXT,
  };
  const _invalidPrivateSender: NewPrivateMessage = {
    chat: PRIVATE_CHAT,
    // @ts-expect-error A private message names its sender by its role in the conversation.
    sender: { kind: 'bot', botId: 2 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: TEXT,
  };
  const _invalidPrivateContent: NewPrivateMessage = {
    chat: PRIVATE_CHAT,
    sender: 'account',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    // @ts-expect-error Only supergroups record title changes.
    content: { kind: 'title_changed', title: 'Team' },
  };
  const _invalidSupergroupSender: NewSupergroupMessage = {
    chat: SUPERGROUP,
    // @ts-expect-error A supergroup message names its sender as a member, not by a private role.
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: TEXT,
  };
  const _invalidSupergroupContent: NewSupergroupMessage = {
    chat: SUPERGROUP,
    sender: { kind: 'account', accountId: 1 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    // @ts-expect-error Only private chats record data a Web App sent their bot.
    content: { kind: 'web_app_data', buttonText: 'Open', data: '{}' },
  };
  const _invalidSupergroupEffect: NewSupergroupMessage = {
    chat: SUPERGROUP,
    sender: { kind: 'bot', botId: 2 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: TEXT,
    // @ts-expect-error Telegram allows message effects only in private chats.
    messageEffectId: '5104841245755180586',
  };

  // Authenticated actors can be shown as supergroup senders, but chat senders are not actors.
  const actor: ChatActor = { kind: 'bot', botId: 2 };
  const _actorAsSender: SupergroupMessageSender = actor;
  // @ts-expect-error A chat that posts as itself is no principal whose access an operation checks.
  const _chatSenderAsActor: ChatActor = chatSender;
  const _specificFields: Partial<ChatTypeSpecificFields> = {};

  // Repository lookups and history infer each chat type's own message variant.
  const privateMessage: PrivateMessage = messages.addMessage(_validPrivateText);
  const supergroupMessage: SupergroupMessage = messages.addMessage(_validSupergroupTitle);
  const _foundPrivate: PrivateMessage | undefined = messages.findChatMessage(
    PRIVATE_CHAT,
    privateMessage.id,
  );
  const _privateHistory: readonly PrivateMessage[] = messages.getChatMessages(PRIVATE_CHAT);
  const _supergroupHistory: readonly SupergroupMessage[] = messages.getChatMessages(SUPERGROUP);
  // @ts-expect-error A private chat's lookup finds no supergroup message.
  const _misfoundMessage: SupergroupMessage | undefined = messages.findChatMessage(
    PRIVATE_CHAT,
    supergroupMessage.id,
  );
  messages.addMessage({
    chat: SUPERGROUP,
    // @ts-expect-error The repository stores a message only with its chat type's sender.
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: TEXT,
  });

  void [
    _validPrivateWebApp,
    _invalidPrivateChat,
    _invalidPrivateSender,
    _invalidPrivateContent,
    _invalidSupergroupSender,
    _invalidSupergroupContent,
    _invalidSupergroupEffect,
    _actorAsSender,
    _chatSenderAsActor,
    _specificFields,
    _foundPrivate,
    _privateHistory,
    _supergroupHistory,
    _misfoundMessage,
  ];
}

void _checkMessageModelTypes;
