import { assertEquals, assertThrows } from '@std/assert';
import { AccountRepository } from '../src/repositories/account/account.ts';
import { BlockedUserRepository } from '../src/repositories/blocked_user/blocked_user.ts';
import { BotRepository } from '../src/repositories/bot/bot.ts';
import { MessageRepository } from '../src/repositories/message/message.ts';
import { MessageBoxRepository } from '../src/repositories/message_box/message_box.ts';
import { PrivateConversationRepository } from '../src/repositories/private_conversation/private_conversation.ts';
import { SharedChatRepository } from '../src/repositories/shared_chat/shared_chat.ts';
import { TelegramIdentityRepository } from '../src/repositories/telegram_identity/telegram_identity.ts';
import { MessageCommitter } from '../src/services/domain/message_commit.ts';
import { PrivateChatPolicy } from '../src/services/domain/private_chat_policy.ts';
import { PrivateMessagingService } from '../src/services/domain/private_messaging.ts';
import { SupergroupChatPolicy } from '../src/services/domain/supergroup_chat_policy.ts';
import { SupergroupMessagingService } from '../src/services/domain/supergroup_messaging.ts';
import { VirtualUserService } from '../src/services/domain/virtual_user.ts';
import { SessionChangeJournal } from '../src/transactions/staging/change_staging.ts';
import { ALL_CHAT_PERMISSIONS } from '../src/types/chat_permissions.ts';
import {
  botToBotPrivateChatMessagePolicy,
  privateChatMessagePolicy,
  supergroupMessagePolicy,
} from '../src/types/chat_policy.ts';
import {
  type BotToBotPrivateChatKey,
  getBotToBotConversationKey,
  type PrivateChatKey,
  type PrivateConversationRole,
  type Supergroup,
  type SupergroupChatKey,
} from '../src/types/virtual_chat.ts';
import {
  type BotToBotPrivateMessage,
  type ChatMessage,
  type PrivateMessage,
  type SupergroupMessage,
} from '../src/types/virtual_message.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

Deno.test('private chats number messages in one box per participant, across its private chats', () => {
  const { messageBoxes, ada, grace, bot, otherBot, sendAccountText, sendBotText } =
    createChatPolicyFixture();
  const adaChat = privateChatKey(ada, bot);
  const adaOtherChat = privateChatKey(ada, otherBot);
  const graceChat = privateChatKey(grace, bot);
  const observedId = (chat: PrivateChatKey, role: PrivateConversationRole, message: ChatMessage) =>
    messageBoxes.getMessageId(
      privateChatMessagePolicy.getObserverBoxOwnerId(chat, role),
      message.id,
    );

  // Ada and Grace started their chats in the fixture; these messages interleave the three chats.
  const adaToBot = sendAccountText(ada, bot, 'Ada to the bot');
  const graceToBot = sendAccountText(grace, bot, 'Grace to the bot');
  const adaToOtherBot = sendAccountText(ada, otherBot, 'Ada to the other bot');
  const botToAda = sendBotText(bot, ada, 'The bot to Ada');
  const otherBotToAda = sendBotText(otherBot, ada, 'The other bot to Ada');
  const botToGrace = sendBotText(bot, grace, 'The bot to Grace');

  assertEquals(privateChatMessagePolicy.getNumberingBoxOwnerIds(adaChat), [ada, bot]);
  assertEquals(
    [
      observedId(adaChat, 'account', adaToBot),
      observedId(adaOtherChat, 'account', adaToOtherBot),
      observedId(adaChat, 'account', botToAda),
      observedId(adaOtherChat, 'account', otherBotToAda),
    ],
    [1, 2, 3, 4],
  );
  assertEquals(
    [
      observedId(adaChat, 'bot', adaToBot),
      observedId(graceChat, 'bot', graceToBot),
      observedId(adaChat, 'bot', botToAda),
      observedId(graceChat, 'bot', botToGrace),
    ],
    [1, 2, 3, 4],
  );
  assertEquals(
    [
      observedId(adaOtherChat, 'bot', adaToOtherBot),
      observedId(adaOtherChat, 'bot', otherBotToAda),
    ],
    [1, 2],
  );
  assertEquals(
    [observedId(graceChat, 'account', graceToBot), observedId(graceChat, 'account', botToGrace)],
    [1, 2],
  );
});

Deno.test('a private chat finds its messages by bot box ID, but not by the IDs of other chats', () => {
  const { messages, privateChats, messageBoxes, ada, grace, bot, sendAccountText } =
    createChatPolicyFixture();
  const adaChat = privateChatKey(ada, bot);
  const graceChat = privateChatKey(grace, bot);
  const adaMessage = sendAccountText(ada, bot, 'Ada to the bot');
  const graceMessage = sendAccountText(grace, bot, 'Grace to the bot');
  const botBoxId = (message: ChatMessage) => requireMessageId(messageBoxes, bot, message);

  assertEquals(
    [
      privateChats.findMessageByChatMessageId(adaChat, botBoxId(adaMessage))?.id,
      privateChats.findMessageByChatMessageId(graceChat, botBoxId(graceMessage))?.id,
      privateChats.findMessageByChatMessageId(graceChat, botBoxId(adaMessage)),
      privateChats.findMessageByChatMessageId(adaChat, botBoxId(graceMessage)),
    ],
    [adaMessage.id, graceMessage.id, undefined, undefined],
  );

  messages.deleteMessage(adaMessage.id);
  const laterMessage = sendAccountText(ada, bot, 'Ada again');
  assertEquals(
    [
      privateChats.findMessageByChatMessageId(adaChat, botBoxId(adaMessage)),
      botBoxId(laterMessage) > botBoxId(graceMessage),
    ],
    [undefined, true],
  );
});

Deno.test('a private chat address identifies an existing peer without deciding access', () => {
  const { privateChats, blockedUsers, ada, grace, hopper, bot, sendBotText } =
    createChatPolicyFixture();
  const identifyForBot = (accountId: number) =>
    privateChats.identifyChatForBot(bot, { type: 'private', peerId: accountId });

  assertEquals(
    [
      describeIdentification(
        privateChats.identifyChatForAccount(ada, { type: 'private', peerId: 999 }),
      ),
      describeIdentification(identifyForBot(999)),
    ],
    ['bot_not_found', 'account_not_found'],
  );

  // Hopper never wrote to the bot, but a pending join request lets the bot contact him.
  const hopperIdentification = identifyForBot(hopper);
  if (!hopperIdentification.identified) {
    throw new Error(`Expected Hopper's chat to be identified, received a refusal`);
  }
  const hopperChat = hopperIdentification.key;
  const accessBeforeContact = describeAccess(privateChats, hopperChat);
  sendBotText(bot, hopper, 'Press the button to join');
  blockedUsers.block(ada, bot);
  assertEquals(
    [
      hopperChat,
      accessBeforeContact,
      true,
      describeAccess(privateChats, hopperChat),
      describeAccess(privateChats, privateChatKey(ada, bot)),
      describeAccess(privateChats, privateChatKey(grace, bot)),
    ],
    [
      privateChatKey(hopper, bot),
      { exists: false, started: false, blocked: false, contactable: true },
      true,
      { exists: true, started: false, blocked: false, contactable: true },
      { exists: true, started: true, blocked: true, contactable: false },
      { exists: true, started: true, blocked: false, contactable: false },
    ],
  );
});

Deno.test('private chat updates reach the bot except for its own content messages', () => {
  const { ada, bot, sendAccountText, sendBotText, messageCommitter } = createChatPolicyFixture();
  const accountMessage = sendAccountText(ada, bot, 'Hello');
  const botMessage = sendBotText(bot, ada, 'Hi');
  const recordPin = (sender: PrivateConversationRole) =>
    messageCommitter.recordPrivateChatServiceMessage({
      conversation: { accountId: ada, botId: bot },
      sender,
      content: { kind: 'message_pinned', pinnedMessageId: botMessage.id },
      isSilent: true,
    });

  assertEquals(
    [accountMessage, botMessage, recordPin('bot'), recordPin('account')].map((message) =>
      privateChatMessagePolicy.selectMessageRecipientBotIds(message)
    ),
    [[bot], [], [bot], [bot]],
  );
});

Deno.test('a bot-to-bot private chat is keyed by its bots in either order, and never by one bot alone', () => {
  assertEquals(
    [getBotToBotConversationKey(7, 3), getBotToBotConversationKey(3, 7)],
    [{ lowerBotId: 3, higherBotId: 7 }, { lowerBotId: 3, higherBotId: 7 }],
  );
  assertThrows(() => getBotToBotConversationKey(3, 3), Error, 'no private conversation');
});

Deno.test("a bot-to-bot private chat numbers messages in both bots' boxes and updates only the other bot", () => {
  const chat: BotToBotPrivateChatKey = {
    type: 'bot_to_bot_private',
    conversation: getBotToBotConversationKey(7, 3),
  };
  const messageFrom = (botId: number): BotToBotPrivateMessage => ({
    kind: 'bot_to_bot_private_message',
    id: `message from ${botId}`,
    chat,
    sender: { botId },
    sentAtUnixSeconds: 1_700_000_000,
    content: { kind: 'text', text: 'ping', entities: [] },
    isContentProtected: false,
    isSilent: false,
    isPinned: false,
  });

  assertEquals(botToBotPrivateChatMessagePolicy.getNumberingBoxOwnerIds(chat), [3, 7]);
  assertEquals(
    [3, 7].map((botId) => botToBotPrivateChatMessagePolicy.getObserverBoxOwnerId(chat, botId)),
    [3, 7],
  );
  assertThrows(
    () => botToBotPrivateChatMessagePolicy.getObserverBoxOwnerId(chat, 5),
    Error,
    'no participant',
  );
  assertEquals(
    [3, 7].map((botId) =>
      botToBotPrivateChatMessagePolicy.selectMessageRecipientBotIds(messageFrom(botId))
    ),
    [[7], [3]],
  );
});

Deno.test('a supergroup numbers its messages in one box of its own, which every member observes', () => {
  const { sharedChats, messageBoxes, ada, bot, sendAccountText, sendSupergroupText } =
    createChatPolicyFixture();
  const team = registerSupergroup(sharedChats, ada, TEAM);
  const club = registerSupergroup(sharedChats, ada, CLUB);
  sharedChats.addChatMember(TEAM.id, bot);
  const teamChat: SupergroupChatKey = { type: 'supergroup', chatId: team.id };
  const clubChat: SupergroupChatKey = { type: 'supergroup', chatId: club.id };

  const teamFirst = sendSupergroupText(ada, team, 'First in the team');
  const privateMessage = sendAccountText(ada, bot, 'Between the groups');
  const clubFirst = sendSupergroupText(ada, club, 'First in the club');
  const teamSecond = sendSupergroupText(ada, team, 'Second in the team');
  const observedId = (chat: SupergroupChatKey, message: ChatMessage) =>
    messageBoxes.getMessageId(
      supergroupMessagePolicy.getObserverBoxOwnerId(chat, 'member'),
      message.id,
    );

  assertEquals(
    [
      supergroupMessagePolicy.getNumberingBoxOwnerIds(teamChat),
      observedId(teamChat, teamFirst),
      observedId(teamChat, teamSecond),
      observedId(clubChat, clubFirst),
      messageBoxes.getMessageId(bot, teamFirst.id),
      requireMessageId(messageBoxes, bot, privateMessage),
    ],
    [[team.id], 1, 2, 1, undefined, 1],
  );
});

Deno.test('a supergroup finds its messages by its own IDs and rejects IDs it never numbered', () => {
  const { supergroups, sharedChats, ada, sendSupergroupText } = createChatPolicyFixture();
  const team = registerSupergroup(sharedChats, ada, TEAM);
  const club = registerSupergroup(sharedChats, ada, CLUB);
  const teamFirst = sendSupergroupText(ada, team, 'First in the team');
  const teamSecond = sendSupergroupText(ada, team, 'Second in the team');
  const clubFirst = sendSupergroupText(ada, club, 'First in the club');
  const find = (supergroup: Supergroup, messageId: number) =>
    supergroups.findMessageByChatMessageId(
      { type: 'supergroup', chatId: supergroup.id },
      messageId,
    )?.id;

  assertEquals(
    [find(team, 1), find(club, 1), find(team, 2), find(club, 2)],
    [teamFirst.id, clubFirst.id, teamSecond.id, undefined],
  );
});

Deno.test('a supergroup address identifies an existing supergroup; membership decides access', () => {
  const { supergroups, sharedChats, ada, grace, bot, otherBot } = createChatPolicyFixture();
  registerSupergroup(sharedChats, ada, TEAM);
  const identify = (chatId: number) =>
    supergroups.identifyChatForBot(bot, { type: 'supergroup', chatId });
  const identification = identify(TEAM.id);
  if (!identification.identified) {
    throw new Error(`Expected the team to be identified, received ${identification.reason}`);
  }
  const { supergroup } = identification;
  const neverJoined = supergroups.resolveBotMembership(bot, supergroup);
  sharedChats.addChatMember(TEAM.id, bot);
  const joined = supergroups.resolveBotMembership(bot, supergroup);
  sharedChats.removeChatMember(TEAM.id, bot, { status: 'left' });
  const left = supergroups.resolveBotMembership(bot, supergroup);
  sharedChats.addChatMember(TEAM.id, otherBot);
  sharedChats.removeChatMember(TEAM.id, otherBot, { status: 'kicked' });

  assertEquals(
    [
      identification.key,
      describeIdentification(identify(-1_000_000_009_999)),
      describeIdentification(
        supergroups.identifyChatForAccount(ada, { type: 'supergroup', chatId: -1 }),
      ),
      describeMembership(supergroups.resolveAccountMembership(ada, supergroup)),
      describeMembership(supergroups.resolveAccountMembership(grace, supergroup)),
      describeMembership(neverJoined),
      describeMembership(joined),
      describeMembership(left),
      describeMembership(supergroups.resolveBotMembership(otherBot, supergroup)),
    ],
    [
      { type: 'supergroup', chatId: TEAM.id },
      'chat_not_found',
      'chat_not_found',
      'member',
      'not_a_member',
      'chat_not_found',
      'member',
      'bot_not_a_member',
      'bot_kicked',
    ],
  );
});

Deno.test('supergroup service messages reach every member, their author and a departed member', () => {
  const { sharedChats, ada, grace, bot, otherBot, messageCommitter } = createChatPolicyFixture();
  registerSupergroup(sharedChats, ada, TEAM);
  for (const memberId of [grace, bot, otherBot]) {
    sharedChats.addChatMember(TEAM.id, memberId);
  }
  const recipients = (message: SupergroupMessage) =>
    supergroupMessagePolicy.selectServiceMessageRecipientIds(
      message,
      sharedChats.getChatMemberIds(TEAM.id),
    );

  const titleChange = messageCommitter.recordSupergroupServiceMessage({
    chatId: TEAM.id,
    sender: { kind: 'bot', botId: bot },
    content: { kind: 'title_changed', title: 'Renamed' },
    changedAtUnixSeconds: NOW,
    isSilent: false,
  });
  const titleChangeRecipients = recipients(titleChange);
  sharedChats.removeChatMember(TEAM.id, otherBot, { status: 'kicked' });
  const removal = messageCommitter.recordSupergroupServiceMessage({
    chatId: TEAM.id,
    sender: { kind: 'bot', botId: bot },
    content: { kind: 'member_left', memberId: otherBot },
    changedAtUnixSeconds: NOW,
    isSilent: false,
  });

  assertEquals(
    [titleChangeRecipients, sharedChats.getChatMemberIds(TEAM.id), recipients(removal)],
    [[ada, grace, bot, otherBot], [ada, grace, bot], [ada, grace, bot, otherBot]],
  );
});

const NOW = 1_700_000_000;

const TEAM = {
  kind: 'supergroup',
  id: -1_000_000_000_001,
  title: 'Team',
  chatInstance: '-42',
  hasProtectedContent: false,
  defaultPermissions: ALL_CHAT_PERMISSIONS,
} as const satisfies Supergroup;

const CLUB = {
  ...TEAM,
  id: -1_000_000_000_002,
  title: 'Club',
  chatInstance: '-43',
} as const satisfies Supergroup;

/**
 * Ada and Grace started private chats with a bot, and Ada with another bot; Hopper has a pending
 * join request, which lets the bot contact him, and no chat. No supergroup exists yet.
 */
function createChatPolicyFixture() {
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
    currentUnixTimeSeconds: () => NOW,
  });
  const ada = createVirtualAccount(virtualUsers, { first_name: 'Ada' }).profile.id;
  const grace = createVirtualAccount(virtualUsers, { first_name: 'Grace' }).profile.id;
  const hopper = createVirtualAccount(virtualUsers, { first_name: 'Hopper' }).profile.id;
  joinRequesterIds.add(hopper);
  const bot =
    createVirtualBot(virtualUsers, { first_name: 'test_bot', username: 'test_bot' }).profile.id;
  const otherBot =
    createVirtualBot(virtualUsers, { first_name: 'other_bot', username: 'other_bot' }).profile.id;

  for (const [accountId, botId] of [[ada, bot], [grace, bot], [ada, otherBot]]) {
    privateConversations.startPrivateConversation({ accountId, botId });
  }

  return {
    messages,
    messageBoxes,
    sharedChats,
    blockedUsers,
    privateChats,
    supergroups,
    messageCommitter,
    ada,
    grace,
    hopper,
    bot,
    otherBot,
    sendAccountText: (accountId: number, botId: number, text: string): PrivateMessage => {
      privateConversations.startPrivateConversation({ accountId, botId });
      return messageCommitter.commitPrivateMessage({
        chat: { type: 'private', conversation: { accountId, botId } },
        sender: 'account',
        sentAtUnixSeconds: NOW,
        content: { kind: 'text', text, entities: [] },
      });
    },
    sendBotText: (botId: number, accountId: number, text: string): PrivateMessage => {
      privateConversations.openPrivateConversation({ accountId, botId });
      return messageCommitter.commitPrivateMessage({
        chat: { type: 'private', conversation: { accountId, botId } },
        sender: 'bot',
        sentAtUnixSeconds: NOW,
        content: { kind: 'text', text, entities: [] },
      });
    },
    sendSupergroupText: (
      accountId: number,
      supergroup: Supergroup,
      text: string,
    ): SupergroupMessage =>
      messageCommitter.commitSupergroupMessage({
        chat: { type: 'supergroup', chatId: supergroup.id },
        sender: { kind: 'account', accountId },
        sentAtUnixSeconds: NOW,
        content: { kind: 'text', text, entities: [] },
      }, undefined),
  };
}

function privateChatKey(accountId: number, botId: number): PrivateChatKey {
  return { type: 'private', conversation: { accountId, botId } };
}

function registerSupergroup(
  sharedChats: SharedChatRepository,
  ownerId: number,
  supergroup: Supergroup,
): Supergroup {
  const registration = sharedChats.registerSupergroup(supergroup, ownerId);
  if (!registration.registered) {
    throw new Error(`Expected supergroup ${supergroup.id} to be registered`);
  }
  return supergroup;
}

function requireMessageId(
  messageBoxes: MessageBoxRepository,
  boxOwnerId: number,
  message: ChatMessage,
): number {
  const messageId = messageBoxes.getMessageId(boxOwnerId, message.id);
  if (messageId === undefined) {
    throw new Error(`Expected message ${message.id} in the message box of ${boxOwnerId}`);
  }
  return messageId;
}

function describeIdentification(
  identification: { readonly identified: true } | {
    readonly identified: false;
    readonly reason: string;
  },
): string {
  return identification.identified ? 'identified' : identification.reason;
}

function describeMembership(
  resolution: { readonly member: true } | { readonly member: false; readonly reason: string },
): string {
  return resolution.member ? 'member' : resolution.reason;
}

function describeAccess(privateChats: PrivateChatPolicy, chat: PrivateChatKey) {
  return {
    exists: privateChats.findConversation(chat) !== undefined,
    started: privateChats.isConversationStarted(chat),
    blocked: privateChats.isBotBlocked(chat),
    contactable: privateChats.mayBotContactJoinRequester(chat),
  };
}
