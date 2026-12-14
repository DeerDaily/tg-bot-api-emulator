import { assertEquals } from '@std/assert';
import type { SupergroupAdministratorRight } from '../src/types/chat_membership.ts';
import { ALL_CHAT_PERMISSIONS, type ChatPermission } from '../src/types/chat_permissions.ts';
import type { EmulationSession } from '../src/session/emulation_session.ts';
import type { ChatActor, ChatAddress } from '../src/types/virtual_chat.ts';
import type { ChatMessage } from '../src/types/virtual_message.ts';
import { buildSessionServices } from './support/session_services.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

/**
 * Creates a session where Ada owns a supergroup with Grace, a pinning bot that is an administrator
 * with `can_pin_messages`, a member bot, and a bot Ada removed, and where Ada has started a
 * private chat with the pinning bot. Disposing of it ends the session.
 */
function createPinningFixture() {
  const session = buildSessionServices({ id: 'pinning' });
  const [ada, grace, outsider] = ['Ada', 'Grace', 'Linus'].map((first_name) =>
    createVirtualAccount(session.virtualUsers, { first_name }).profile.id
  );
  const [pinningBot, memberBot, removedBot] = ['pinning_bot', 'member_bot', 'removed_bot'].map(
    (username) =>
      createVirtualBot(session.virtualUsers, { first_name: 'Test Bot', username }).profile.id,
  );

  const creation = session.sharedChatAdministration.createSupergroup({
    title: 'Team',
    creatorAccountId: ada,
  });
  if (!creation.created) {
    throw new Error(`Supergroup was not created: ${creation.reason}`);
  }
  const chatId = creation.supergroup.id;
  for (const memberId of [grace, pinningBot, memberBot, removedBot]) {
    assertEquals(
      session.sharedChatAdministration.addChatMember({ actorAccountId: ada, chatId, memberId })
        .added,
      true,
      `member ${memberId} is added`,
    );
  }
  promote(session, { ownerId: ada, chatId, memberId: pinningBot, rights: ['can_pin_messages'] });
  session.sharedChatAdministration.removeChatMember({
    actorAccountId: ada,
    chatId,
    memberId: removedBot,
  });

  const sendToSupergroup = (accountId: number, text: string) => {
    const result = session.messageSending.sendAccountSupergroupMessage({
      fromAccountId: accountId,
      chat: { type: 'supergroup', chatId },
      content: { kind: 'text', text },
    });
    if (!result.sent) {
      throw new Error(`Supergroup message was not sent: ${result.reason}`);
    }
    return messageIdIn(session, chatId, result.message);
  };
  const sendToPinningBot = (text: string) => {
    const result = session.messageSending.sendAccountPrivateChatMessage({
      fromAccountId: ada,
      chat: { type: 'private', peerId: pinningBot },
      content: { kind: 'text', text },
    });
    if (!result.sent) {
      throw new Error(`Private message was not sent: ${result.reason}`);
    }
    return messageIdIn(session, pinningBot, result.message);
  };

  return {
    session,
    ada,
    grace,
    outsider,
    pinningBot,
    memberBot,
    removedBot,
    chatId,
    sendToSupergroup,
    sendToPinningBot,
    [Symbol.dispose]: () => session[Symbol.dispose](),
  };
}

function promote(
  session: EmulationSession,
  { ownerId, chatId, memberId, rights }: {
    readonly ownerId: number;
    readonly chatId: number;
    readonly memberId: number;
    readonly rights: readonly SupergroupAdministratorRight[];
  },
): void {
  const result = session.sharedChatAdministration.promoteChatMember({
    actorAccountId: ownerId,
    chatId,
    memberId,
    rights: new Set(rights),
  });
  assertEquals(result.promoted, true, `member ${memberId} is promoted`);
}

/** The ID by which an owner of a message box, a bot or a supergroup, numbers a message. */
function messageIdIn(session: EmulationSession, ownerId: number, message: ChatMessage): number {
  return session.botMessageViews.viewMessageForBot(message, ownerId).message_id;
}

function pinnedTexts(session: EmulationSession, accountId: number, chat: PinningChat): string[] {
  const result = session.messagePinning.getPinnedMessages({ accountId, chat });
  if (!result.found) {
    throw new Error(`Pinned messages were not found: ${result.reason}`);
  }
  return result.messages.map((message) =>
    message.content.kind === 'text' ? message.content.text : ''
  );
}

type PinningChat = ChatAddress;
type MessagePinner = ChatActor;

/** Pins a message as the pinner, through the entry point of its kind. */
function pinAs(
  session: EmulationSession,
  { pinner, ...pin }: {
    readonly pinner: MessagePinner;
    readonly chat: PinningChat;
    readonly messageId: number;
    readonly isSilent: boolean;
  },
) {
  return pinner.kind === 'bot'
    ? session.messagePinning.pinMessageByBot({ fromBotId: pinner.botId, ...pin })
    : session.messagePinning.pinMessageByAccount({ fromAccountId: pinner.accountId, ...pin });
}

/** Unpins a message as the pinner, through the entry point of its kind. */
function unpinAs(
  session: EmulationSession,
  { pinner, ...unpin }: {
    readonly pinner: MessagePinner;
    readonly chat: PinningChat;
    readonly messageId?: number;
  },
) {
  return pinner.kind === 'bot'
    ? session.messagePinning.unpinMessageByBot({ fromBotId: pinner.botId, ...unpin })
    : session.messagePinning.unpinMessageByAccount({ fromAccountId: pinner.accountId, ...unpin });
}

Deno.test('a repeated pin or an unpin of an unpinned message is refused without effect', () => {
  using fixture = createPinningFixture();
  const { session, ada, pinningBot, sendToPinningBot } = fixture;
  const messageId = sendToPinningBot('hello');
  const pinner = { kind: 'bot', botId: pinningBot } as const;
  const chat: PinningChat = { type: 'private', peerId: ada };

  assertEquals(
    unpinAs(session, { pinner, chat, messageId }),
    { unpinned: false, reason: 'message_not_pinned' },
    'an unpinned message cannot be unpinned',
  );
  assertEquals(
    unpinAs(session, { pinner, chat }),
    { unpinned: false, reason: 'message_not_found' },
    'without a pinned message, an unpin without a target finds none',
  );
  pinAs(session, { isSilent: false, pinner, chat, messageId });
  assertEquals(
    pinAs(session, { isSilent: false, pinner, chat, messageId }),
    { pinned: false, reason: 'message_already_pinned' },
    'a pinned message cannot be pinned again',
  );
  assertEquals(
    pinnedTexts(session, ada, { type: 'private', peerId: pinningBot }),
    ['hello'],
    'the message stays pinned once',
  );
});

Deno.test('a bot reaches only private chats an account started and supergroups it is in', () => {
  using fixture = createPinningFixture();
  const {
    session,
    ada,
    grace,
    outsider,
    pinningBot,
    removedBot,
    chatId,
    sendToSupergroup,
    sendToPinningBot,
  } = fixture;
  sendToPinningBot('hi');
  const messageId = sendToSupergroup(grace, 'hello');

  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: pinningBot },
      chat: { type: 'private', peerId: grace },
      messageId: 1,
    }),
    { pinned: false, reason: 'conversation_not_started' },
    'a private chat the account never started is unknown',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: pinningBot },
      chat: { type: 'private', peerId: 999_999 },
      messageId: 1,
    }),
    { pinned: false, reason: 'account_not_found' },
    'a private chat with no account is unknown',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'account', accountId: ada },
      chat: { type: 'private', peerId: 999_999 },
      messageId: 1,
    }),
    { pinned: false, reason: 'chat_not_found' },
    'an account has no private chat with a bot that does not exist',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: removedBot },
      chat: { type: 'supergroup', chatId },
      messageId,
    }),
    { pinned: false, reason: 'bot_kicked' },
    'a removed bot is turned away',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'account', accountId: outsider },
      chat: { type: 'supergroup', chatId },
      messageId,
    }),
    { pinned: false, reason: 'not_a_member' },
    'an account that is no member is refused',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: pinningBot },
      chat: { type: 'supergroup', chatId },
      messageId: messageId + 100,
    }),
    { pinned: false, reason: 'message_not_found' },
    'an unknown message is not found',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: pinningBot },
      chat: { type: 'private', peerId: ada },
      messageId,
    }),
    { pinned: false, reason: 'message_not_found' },
    "a supergroup message's ID finds nothing in a private chat",
  );
});

Deno.test('supergroup pins need can_pin_messages, which bots get only as an administrator right', () => {
  using fixture = createPinningFixture();
  const { session, ada, grace, pinningBot, memberBot, chatId, sendToSupergroup } = fixture;
  const messageId = sendToSupergroup(ada, 'rules');
  const chat: PinningChat = { type: 'supergroup', chatId };
  const pin = (pinner: MessagePinner) =>
    pinAs(session, { isSilent: false, pinner, chat, messageId });
  const unpin = (pinner: MessagePinner) => unpinAs(session, { pinner, chat, messageId });

  assertEquals(
    pin({ kind: 'bot', botId: memberBot }),
    { pinned: false, reason: 'not_enough_rights' },
    'default permissions grant a bot no pin right',
  );
  assertEquals(pin({ kind: 'account', accountId: grace }).pinned, true, 'defaults let members pin');
  assertEquals(
    unpin({ kind: 'bot', botId: pinningBot }).unpinned,
    true,
    'the right lets a bot unpin',
  );

  const withholdsPins = new Set<ChatPermission>(
    [...ALL_CHAT_PERMISSIONS].filter((permission) => permission !== 'can_pin_messages'),
  );
  session.sharedChatAdministration.changeDefaultPermissions({
    actor: { kind: 'account', accountId: ada },
    chatId,
    permissions: withholdsPins,
  });
  assertEquals(
    pin({ kind: 'account', accountId: grace }),
    { pinned: false, reason: 'not_enough_rights' },
    'defaults that withhold pins refuse members',
  );
  assertEquals(pin({ kind: 'account', accountId: ada }).pinned, true, 'the owner always pins');
  assertEquals(
    unpin({ kind: 'account', accountId: grace }),
    { unpinned: false, reason: 'not_enough_rights' },
    'unpinning needs the same permission',
  );
});

Deno.test('a public supergroup ignores its default permissions for pins', () => {
  using fixture = createPinningFixture();
  const { session, ada, grace, memberBot, chatId: privateChatId, sendToSupergroup } = fixture;
  const creation = session.sharedChatAdministration.createSupergroup({
    title: 'Public',
    username: 'public_team',
    creatorAccountId: ada,
  });
  if (!creation.created) {
    throw new Error(`Supergroup was not created: ${creation.reason}`);
  }
  const chatId = creation.supergroup.id;
  for (const memberId of [grace, memberBot]) {
    session.sharedChatAdministration.addChatMember({ actorAccountId: ada, chatId, memberId });
  }
  const sent = session.messageSending.sendAccountSupergroupMessage({
    fromAccountId: ada,
    chat: { type: 'supergroup', chatId },
    content: { kind: 'text', text: 'public rules' },
  });
  if (!sent.sent) {
    throw new Error(`Message was not sent: ${sent.reason}`);
  }
  const messageId = messageIdIn(session, chatId, sent.message);
  const chat: PinningChat = { type: 'supergroup', chatId };
  const pin = (accountId: number) =>
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'account', accountId },
      chat,
      messageId,
    });

  assertEquals(
    pin(grace),
    { pinned: false, reason: 'not_enough_rights' },
    'a member gets no pin right from the defaults, which grant every permission',
  );
  promote(session, { ownerId: ada, chatId, memberId: grace, rights: ['can_delete_messages'] });
  assertEquals(
    pin(grace),
    { pinned: false, reason: 'not_enough_rights' },
    'nor does an administrator without the right',
  );
  promote(session, { ownerId: ada, chatId, memberId: grace, rights: ['can_pin_messages'] });
  assertEquals(pin(grace).pinned, true, 'the right lets the administrator pin');
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'account', accountId: grace },
      chat: { type: 'supergroup', chatId: privateChatId },
      messageId: sendToSupergroup(grace, 'private rules'),
    }).pinned,
    true,
    'a private supergroup applies its defaults',
  );
});

Deno.test('a service message cannot be pinned or unpinned, after the right to pin is checked', () => {
  using fixture = createPinningFixture();
  const { session, ada, memberBot, pinningBot, chatId } = fixture;
  const serviceMessage = session.supergroupMessaging.getMessageHistory({ accountId: ada, chatId });
  if (!serviceMessage.found) {
    throw new Error('Expected the supergroup history');
  }
  const joinMessageId = messageIdIn(session, chatId, serviceMessage.messages[0]);
  const chat: PinningChat = { type: 'supergroup', chatId };

  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: memberBot },
      chat,
      messageId: joinMessageId,
    }),
    { pinned: false, reason: 'not_enough_rights' },
    'the right to pin is checked first',
  );
  assertEquals(
    pinAs(session, {
      isSilent: false,
      pinner: { kind: 'bot', botId: pinningBot },
      chat,
      messageId: joinMessageId,
    }),
    { pinned: false, reason: 'service_message_not_pinnable' },
    'a service message is refused',
  );
  assertEquals(
    unpinAs(session, {
      pinner: { kind: 'bot', botId: pinningBot },
      chat,
      messageId: joinMessageId,
    }),
    { unpinned: false, reason: 'service_message_not_pinnable' },
    'an unpin of a service message is refused too',
  );
});

Deno.test('findNewestPinnedMessage returns the pinned message sent last', () => {
  using fixture = createPinningFixture();
  const { session, ada, grace, pinningBot, chatId, sendToSupergroup } = fixture;
  const olderId = sendToSupergroup(ada, 'older');
  const newerId = sendToSupergroup(grace, 'newer');
  const pinner = { kind: 'bot', botId: pinningBot } as const;
  const chat: PinningChat = { type: 'supergroup', chatId };
  const newestText = () => {
    const message = session.messagePinning.findNewestPinnedMessage({ type: 'supergroup', chatId });
    return message?.content.kind === 'text' ? message.content.text : message;
  };

  assertEquals(newestText(), undefined, 'a chat without pins has none');
  pinAs(session, { isSilent: false, pinner, chat, messageId: newerId });
  pinAs(session, { isSilent: false, pinner, chat, messageId: olderId });
  assertEquals(newestText(), 'newer', 'pinning an older message keeps the newest');
  unpinAs(session, { pinner, chat, messageId: newerId });
  assertEquals(newestText(), 'older', 'unpinning the newest shows the next');
});
