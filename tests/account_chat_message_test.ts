import { assertEquals } from '@std/assert';
import { AccountRepository } from '../src/repositories/account/account.ts';
import { BlockedUserRepository } from '../src/repositories/blocked_user/blocked_user.ts';
import { BotRepository } from '../src/repositories/bot/bot.ts';
import { MessageRepository } from '../src/repositories/message/message.ts';
import { MessageBoxRepository } from '../src/repositories/message_box/message_box.ts';
import { PrivateConversationRepository } from '../src/repositories/private_conversation/private_conversation.ts';
import { SharedChatRepository } from '../src/repositories/shared_chat/shared_chat.ts';
import { TelegramIdentityRepository } from '../src/repositories/telegram_identity/telegram_identity.ts';
import {
  type AccountChatMessageLookupResult,
  createAccountChatMessageReader,
} from '../src/services/domain/account_chat_message.ts';
import { MessageCommitter } from '../src/services/domain/message_commit.ts';
import { PrivateChatPolicy } from '../src/services/domain/private_chat_policy.ts';
import { PrivateMessagingService } from '../src/services/domain/private_messaging.ts';
import { SupergroupChatPolicy } from '../src/services/domain/supergroup_chat_policy.ts';
import { SupergroupMessagingService } from '../src/services/domain/supergroup_messaging.ts';
import { VirtualUserService } from '../src/services/domain/virtual_user.ts';
import { SessionChangeJournal } from '../src/transactions/staging/change_staging.ts';
import { ALL_CHAT_PERMISSIONS } from '../src/types/chat_permissions.ts';
import type { AccountChatAddress } from '../src/types/virtual_chat.ts';
import type { ChatMessage } from '../src/types/virtual_message.ts';
import { TEST_UNIX_TIME_SECONDS } from './support/fixed_wall_clock.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

Deno.test('the account chat-message reader finds private chat messages by their ID in the bot message box', () => {
  const { reader, ada, stranger, bot, adaConversation, adaMessages } = createReaderFixture();
  const privateChat: AccountChatAddress = { type: 'private', botId: bot.profile.id };
  const find = (accountId: number, chat: AccountChatAddress, messageId: number) =>
    reader.findMessage({ accountId, chat, messageId });

  assertEquals(
    [
      find(999, privateChat, adaMessages.botReply.id),
      find(ada.profile.id, { type: 'private', botId: 999 }, adaMessages.botReply.id),
      find(stranger.profile.id, privateChat, adaMessages.botReply.id),
      find(ada.profile.id, privateChat, 99),
    ].map(describeLookup),
    ['account_not_found', 'bot_not_found', 'message_not_found', 'message_not_found'],
  );

  const result = find(ada.profile.id, privateChat, adaMessages.botReply.id);
  if (
    !result.found || result.message !== adaMessages.botReply.message ||
    result.chat !== adaConversation
  ) {
    throw new Error('Expected the message with the conversation that holds it');
  }
});

Deno.test('findPrivateMessage and findSupergroupMessage return chat-specific messages and failures', () => {
  const {
    reader,
    ada,
    grace,
    stranger,
    bot,
    adaMessages,
    gracePrompt,
    supergroup,
    supergroupMessage,
  } = createReaderFixture();

  const privateFound = reader.findPrivateMessage({
    accountId: ada.profile.id,
    botId: bot.profile.id,
    messageId: adaMessages.botReply.id,
  });
  const grantFound = reader.findPrivateMessage({
    accountId: grace.profile.id,
    botId: bot.profile.id,
    messageId: gracePrompt.id,
  });
  const supergroupFound = reader.findSupergroupMessage({
    accountId: ada.profile.id,
    chatId: supergroup.id,
    messageId: supergroupMessage.id,
  });

  if (!privateFound.found || privateFound.message.kind !== 'private_message') {
    throw new Error('Expected a private message from findPrivateMessage');
  }
  if (!grantFound.found || grantFound.message.id !== gracePrompt.message.id) {
    throw new Error('Expected join-request contact grant message from findPrivateMessage');
  }
  if (!supergroupFound.found || supergroupFound.message.kind !== 'supergroup_message') {
    throw new Error('Expected a supergroup message from findSupergroupMessage');
  }
  assertEquals(
    [
      reader.findPrivateMessage({ accountId: 999, botId: bot.profile.id, messageId: 1 }),
      reader.findPrivateMessage({ accountId: ada.profile.id, botId: 999, messageId: 1 }),
      reader.findSupergroupMessage({ accountId: 999, chatId: supergroup.id, messageId: 1 }),
      reader.findSupergroupMessage({ accountId: ada.profile.id, chatId: -999, messageId: 1 }),
      reader.findSupergroupMessage({
        accountId: stranger.profile.id,
        chatId: supergroup.id,
        messageId: supergroupMessage.id,
      }),
    ].map(describeLookup),
    ['account_not_found', 'bot_not_found', 'account_not_found', 'chat_not_found', 'not_a_member'],
  );
});

Deno.test('the account chat-message reader finds messages in a conversation a join request opened', () => {
  const { reader, privateConversations, grace, bot, adaMessages, gracePrompt } =
    createReaderFixture();
  const privateChat: AccountChatAddress = { type: 'private', botId: bot.profile.id };
  const graceConversation = { accountId: grace.profile.id, botId: bot.profile.id };

  const result = reader.findMessage({
    accountId: grace.profile.id,
    chat: privateChat,
    messageId: gracePrompt.id,
  });
  if (
    privateConversations.isPrivateConversationStarted(graceConversation) ||
    !result.found || result.message !== gracePrompt.message ||
    result.chat !== privateConversations.getPrivateConversation(graceConversation)
  ) {
    throw new Error("Expected the bot's prompt in Grace's opened, unstarted conversation");
  }
  // The bot's message box numbers the messages of all its private chats, so Ada's IDs name no
  // message of Grace's.
  assertEquals(
    [describeLookup(reader.findMessage({
      accountId: grace.profile.id,
      chat: privateChat,
      messageId: adaMessages.botReply.id,
    }))],
    ['message_not_found'],
  );
});

Deno.test('the account chat-message reader finds supergroup messages only for current members', () => {
  const { reader, ada, stranger, bot, supergroup, adaMessages, supergroupMessage } =
    createReaderFixture();
  const supergroupChat: AccountChatAddress = { type: 'supergroup', chatId: supergroup.id };
  const find = (accountId: number, chat: AccountChatAddress, messageId: number) =>
    reader.findMessage({ accountId, chat, messageId });

  assertEquals(
    [
      find(999, supergroupChat, supergroupMessage.id),
      find(ada.profile.id, { type: 'supergroup', chatId: -1_000_000_009_999 }, 1),
      find(ada.profile.id, { type: 'supergroup', chatId: -1 }, 1),
      find(stranger.profile.id, supergroupChat, 99),
      find(ada.profile.id, supergroupChat, 99),
    ].map(describeLookup),
    ['account_not_found', 'chat_not_found', 'chat_not_found', 'not_a_member', 'message_not_found'],
  );

  // The supergroup numbers its own messages, apart from the bot's private chats.
  const privateResult = find(
    ada.profile.id,
    { type: 'private', botId: bot.profile.id },
    supergroupMessage.id,
  );
  const result = find(ada.profile.id, supergroupChat, supergroupMessage.id);
  if (
    supergroupMessage.id !== adaMessages.start.id ||
    !privateResult.found || privateResult.message !== adaMessages.start.message ||
    !result.found || result.message !== supergroupMessage.message || result.chat !== supergroup
  ) {
    throw new Error('Expected each chat to find its own message by the same ID');
  }
});

/**
 * Ada started a private chat with a bot, which answered her, and owns a supergroup with one
 * message. Grace has a pending join request whose contact grant let the bot prompt her, which
 * opens her conversation without starting it. Hopper has neither chat.
 */
function createReaderFixture() {
  /** The accounts whose pending join request lets the bot contact them. */
  const joinRequesterIds = new Set<number>();
  const journal = new SessionChangeJournal({ reportNotificationFailure: () => {} });
  const identities = new TelegramIdentityRepository(journal);
  const accounts = new AccountRepository(journal);
  const bots = new BotRepository(journal);
  const virtualUsers = new VirtualUserService({ identities, accounts, bots });
  const privateConversations = new PrivateConversationRepository(journal);
  const blockedUsers = new BlockedUserRepository(journal);
  const sharedChats = new SharedChatRepository(journal);
  const messages = new MessageRepository(journal);
  const messageBoxes = new MessageBoxRepository(journal);
  const privateMessaging = new PrivateMessagingService({
    accounts,
    bots,
    privateConversations,
    blockedUsers,
    messages,
    messageBoxes,
  });
  const supergroupMessaging = new SupergroupMessagingService({
    accounts,
    bots,
    sharedChats,
    messages,
    messageBoxes,
  });
  const privateChats = new PrivateChatPolicy({
    accounts,
    bots,
    privateConversations,
    blockedUsers,
    privateMessages: privateMessaging,
    joinRequesterContacts: {
      mayContactJoinRequester: (_botId, accountId) => joinRequesterIds.has(accountId),
    },
  });
  const supergroups = new SupergroupChatPolicy({
    sharedChats,
    supergroupMessages: supergroupMessaging,
  });
  const messageCommitter = new MessageCommitter({
    accounts,
    bots,
    messages,
    messageBoxes,
    privateReplyInterfaces: privateConversations,
    supergroupMembers: sharedChats,
    transactions: { withinTransaction: (run) => run(), emit: () => {} },
    messageDrafts: { clearBotDraft: () => {} },
    currentUnixTimeSeconds: () => TEST_UNIX_TIME_SECONDS,
  });
  const ada = createVirtualAccount(virtualUsers, { first_name: 'Ada' });
  const grace = createVirtualAccount(virtualUsers, { first_name: 'Grace' });
  joinRequesterIds.add(grace.profile.id);
  const stranger = createVirtualAccount(virtualUsers, { first_name: 'Hopper' });
  const bot = createVirtualBot(virtualUsers, { first_name: 'Test Bot', username: 'test_bot' });

  const adaConversationKey = { accountId: ada.profile.id, botId: bot.profile.id };
  const graceConversationKey = { accountId: grace.profile.id, botId: bot.profile.id };
  privateConversations.startPrivateConversation(adaConversationKey);
  privateConversations.openPrivateConversation(graceConversationKey);
  const adaStart = messageCommitter.commitPrivateMessage({
    chat: { type: 'private', conversation: adaConversationKey },
    sender: 'account',
    sentAtUnixSeconds: TEST_UNIX_TIME_SECONDS,
    content: { kind: 'text', text: '/start', entities: [] },
  });
  const adaBotReply = messageCommitter.commitPrivateMessage({
    chat: { type: 'private', conversation: adaConversationKey },
    sender: 'bot',
    sentAtUnixSeconds: TEST_UNIX_TIME_SECONDS,
    content: { kind: 'text', text: 'Hello', entities: [] },
  });
  const gracePrompt = messageCommitter.commitPrivateMessage({
    chat: { type: 'private', conversation: graceConversationKey },
    sender: 'bot',
    sentAtUnixSeconds: TEST_UNIX_TIME_SECONDS,
    content: { kind: 'text', text: 'Press the button to join', entities: [] },
  });
  const adaConversation = privateConversations.getPrivateConversation(adaConversationKey);

  const supergroup = {
    kind: 'supergroup',
    id: -1_000_000_000_001,
    title: 'Team',
    chatInstance: '-42',
    hasProtectedContent: false,
    defaultPermissions: ALL_CHAT_PERMISSIONS,
  } as const;
  const supergroupRegistration = sharedChats.registerSupergroup(supergroup, ada.profile.id);
  if (!supergroupRegistration.registered) {
    throw new Error('Expected the fixture supergroup to be registered');
  }
  const supergroupMessage = messageCommitter.commitSupergroupMessage({
    chat: { type: 'supergroup', chatId: supergroup.id },
    sender: { kind: 'account', accountId: ada.profile.id },
    sentAtUnixSeconds: TEST_UNIX_TIME_SECONDS,
    content: { kind: 'text', text: 'Welcome', entities: [] },
  }, undefined);

  /** A message with the ID that its chat's message box gave it: the bot's, or the supergroup's. */
  const numbered = (boxId: number, message: ChatMessage) => {
    const id = messageBoxes.getMessageId(boxId, message.id);
    if (id === undefined) {
      throw new Error(`Expected message ${message.id} in message box ${boxId}`);
    }
    return { id, message };
  };

  return {
    reader: createAccountChatMessageReader({ accounts, privateChats, supergroups }),
    privateConversations,
    ada,
    grace,
    stranger,
    bot,
    adaConversation,
    adaMessages: {
      start: numbered(bot.profile.id, adaStart),
      botReply: numbered(bot.profile.id, adaBotReply),
    },
    gracePrompt: numbered(bot.profile.id, gracePrompt),
    supergroup,
    supergroupMessage: numbered(supergroup.id, supergroupMessage),
  };
}

function describeLookup(result: AccountChatMessageLookupResult): string {
  return result.found ? 'found' : result.reason;
}
