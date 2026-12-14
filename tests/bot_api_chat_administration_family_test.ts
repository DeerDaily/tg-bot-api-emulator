import { assertEquals, assertRejects } from '@std/assert';
import { createBotApiCommandSession } from './support/bot_api_command_session.ts';
import { assertEqualsInFieldOrder } from './support/field_order_assertion.ts';
import { createVirtualAccount } from './support/virtual_users.ts';

// The chat administration methods, called through the method catalogue as a bot calls them, for
// what their HTTP tests do not reach: views of a supergroup's restrictions and an unknown bot.

Deno.test('the chat administration methods show restricted members and default permissions', async () => {
  using harness = createBotApiCommandSession('chat-administration-restrictions');
  const { sharedChatAdministration } = harness.session;
  const ownerId = harness.createAccount('Owner');
  const member = createVirtualAccount(harness.session.virtualUsers, { first_name: 'Ada' }).profile;
  const memberId = member.id;
  const bot = harness.createBot('test_bot');
  const chatId = createSupergroup(harness, ownerId);
  for (const addedMemberId of [memberId, bot.id]) {
    sharedChatAdministration.addChatMember({
      actorAccountId: ownerId,
      chatId,
      memberId: addedMemberId,
    });
  }
  const restriction = sharedChatAdministration.restrictChatMemberAsAccount({
    actorAccountId: ownerId,
    chatId,
    memberId,
    permissions: new Set(['can_send_messages', 'can_send_voice_notes']),
    requestedRestrictionEndUnixSeconds: 1_700_003_600,
  });
  if (!restriction.changed) {
    throw new Error(`Expected member ${memberId} to be restricted: ${restriction.reason}`);
  }
  const permissionChange = sharedChatAdministration.changeDefaultPermissionsAsAccount({
    actorAccountId: ownerId,
    chatId,
    permissions: new Set(['can_send_messages', 'can_send_polls', 'can_invite_users']),
  });
  if (!permissionChange.changed) {
    throw new Error(`Expected the default permissions to change: ${permissionChange.reason}`);
  }

  const chatMember = await harness.callMethodExpectingResult(bot, 'getChatMember', {
    chat_id: String(chatId),
    user_id: String(memberId),
  });
  const chat = await harness.callMethodExpectingResult(bot, 'getChat', { chat_id: String(chatId) });
  const permissionsOf = (granted: readonly string[]) =>
    Object.fromEntries(
      [
        'can_send_messages',
        'can_send_media_messages',
        'can_send_audios',
        'can_send_documents',
        'can_send_photos',
        'can_send_videos',
        'can_send_video_notes',
        'can_send_voice_notes',
        'can_send_polls',
        'can_send_other_messages',
        'can_add_web_page_previews',
        'can_react_to_messages',
        'can_edit_tag',
        'can_change_info',
        'can_invite_users',
        'can_pin_messages',
        'can_manage_topics',
      ].map((permission) => [permission, granted.includes(permission)]),
    );
  assertEqualsInFieldOrder(
    [
      chatMember,
      typeof chat === 'object' && chat !== null && 'permissions' in chat ? chat.permissions : chat,
    ],
    [
      {
        user: member,
        status: 'restricted',
        until_date: 1_700_003_600,
        ...permissionsOf(['can_send_messages', 'can_send_media_messages', 'can_send_voice_notes']),
        is_member: true,
      },
      permissionsOf(['can_send_messages', 'can_send_polls', 'can_invite_users']),
    ],
    'Expected the restriction and default permissions',
  );
});

Deno.test('the chat information methods refuse to change a supergroup for a bot that does not exist', async () => {
  using harness = createBotApiCommandSession('chat-information-missing-bot');
  const ownerId = harness.createAccount('Owner');
  const bot = harness.createBot('test_bot');
  const chatId = createSupergroup(harness, ownerId);
  // An authenticated bot always exists, so a bot that does not is an internal error, not a reason.
  const missingBot = { ...bot, id: bot.id + 1 };
  const expectedMessage = `Authenticated bot ${missingBot.id} does not exist`;

  const changes = [
    ['setChatTitle', { chat_id: String(chatId), title: 'Renamed' }],
    ['setChatDescription', { chat_id: String(chatId), description: 'About' }],
    ['setChatPermissions', { chat_id: String(chatId), permissions: '{}' }],
  ] as const;
  for (const [method, parameters] of changes) {
    await assertRejects(
      () => harness.callMethod(missingBot, method, parameters),
      Error,
      expectedMessage,
      `Expected ${method} to throw ${expectedMessage}`,
    );
  }
});

Deno.test('getChatAdministrators keeps the owner first, retains the observing bot, and gates other bots on return_bots', async () => {
  using harness = createBotApiCommandSession('chat-administrators-owner-and-bot-filter');
  const { sharedChatAdministration } = harness.session;
  const ownerId = harness.createAccount('Owner');
  const humanAdminId = harness.createAccount('Human Admin');
  const observerBot = harness.createBot('observer_bot');
  const otherBot = harness.createBot('other_bot');
  const chatId = createSupergroup(harness, ownerId);

  for (const memberId of [humanAdminId, observerBot.id, otherBot.id]) {
    sharedChatAdministration.addChatMember({ actorAccountId: ownerId, chatId, memberId });
    const promotion = sharedChatAdministration.promoteChatMember({
      actorAccountId: ownerId,
      chatId,
      memberId,
      rights: new Set(['can_manage_chat']),
    });
    if (!promotion.promoted) {
      throw new Error(`Expected promotion of ${memberId} to succeed: ${promotion.reason}`);
    }
  }

  const defaultResult = await harness.callMethodExpectingResult(
    observerBot,
    'getChatAdministrators',
    { chat_id: String(chatId) },
  );
  const withOtherBotsResult = await harness.callMethodExpectingResult(
    observerBot,
    'getChatAdministrators',
    { chat_id: String(chatId), return_bots: 'true' },
  );
  const extractSummary = (value: unknown) => {
    if (!Array.isArray(value)) {
      throw new Error(`Expected array of administrators, received ${JSON.stringify(value)}`);
    }
    return value.map((member: { user: { id: number }; status: string }) => [
      member.user.id,
      member.status,
    ]);
  };
  assertEquals(
    extractSummary(defaultResult),
    [
      [ownerId, 'creator'],
      [humanAdminId, 'administrator'],
      [observerBot.id, 'administrator'],
    ],
    'Expected owner first, human admin and observing bot included, and other bot excluded by default',
  );
  assertEquals(
    extractSummary(withOtherBotsResult),
    [
      [ownerId, 'creator'],
      [humanAdminId, 'administrator'],
      [observerBot.id, 'administrator'],
      [otherBot.id, 'administrator'],
    ],
    'Expected return_bots: true to include other bot administrators after the owner',
  );
});

Deno.test('bot supergroup info changes distinguish actor_not_found, chat_not_found, bot_not_a_member, and bot_kicked', () => {
  using harness = createBotApiCommandSession('bot-supergroup-change-failure-reasons');
  const { sharedChatAdministration } = harness.session;
  const ownerId = harness.createAccount('Owner');
  const neverJoinedBot = harness.createBot('never_joined_bot');
  const leftBot = harness.createBot('left_bot');
  const kickedBot = harness.createBot('kicked_bot');
  const chatId = createSupergroup(harness, ownerId);

  for (const bot of [leftBot, kickedBot]) {
    sharedChatAdministration.addChatMember({
      actorAccountId: ownerId,
      chatId,
      memberId: bot.id,
    });
  }
  const leaving = sharedChatAdministration.leaveChat({ memberId: leftBot.id, chatId });
  if (!leaving.left) {
    throw new Error(`Expected leftBot to leave: ${leaving.reason}`);
  }
  const removal = sharedChatAdministration.removeChatMember({
    actorAccountId: ownerId,
    chatId,
    memberId: kickedBot.id,
  });
  if (!removal.removed) {
    throw new Error(`Expected kicked bot removal to succeed: ${removal.reason}`);
  }

  const missingBotId = kickedBot.id + 100;
  assertEquals(
    [
      sharedChatAdministration.changeSupergroupTitleAsBot({
        actorBotId: missingBotId,
        chatId,
        title: 'Renamed',
      }),
      sharedChatAdministration.changeSupergroupTitleAsBot({
        actorBotId: neverJoinedBot.id,
        chatId,
        title: 'Renamed',
      }),
      sharedChatAdministration.changeSupergroupTitleAsBot({
        actorBotId: leftBot.id,
        chatId,
        title: 'Renamed',
      }),
      sharedChatAdministration.changeSupergroupTitleAsBot({
        actorBotId: kickedBot.id,
        chatId,
        title: 'Renamed',
      }),
      sharedChatAdministration.changeSupergroupDescriptionAsBot({
        actorBotId: leftBot.id,
        chatId,
        description: 'About',
      }),
      sharedChatAdministration.changeDefaultPermissionsAsBot({
        actorBotId: kickedBot.id,
        chatId,
        permissions: new Set(),
      }),
    ],
    [
      { changed: false, reason: 'actor_not_found' },
      { changed: false, reason: 'chat_not_found' },
      { changed: false, reason: 'bot_not_a_member' },
      { changed: false, reason: 'bot_kicked' },
      { changed: false, reason: 'bot_not_a_member' },
      { changed: false, reason: 'bot_kicked' },
    ],
  );
});

/** Creates a supergroup that the account owns, and returns its ID. */
function createSupergroup(
  harness: ReturnType<typeof createBotApiCommandSession>,
  ownerId: number,
): number {
  const creation = harness.session.sharedChatAdministration.createSupergroup({
    title: 'Team',
    creatorAccountId: ownerId,
  });
  if (!creation.created) {
    throw new Error(`Expected the supergroup to be created, received ${creation.reason}`);
  }
  return creation.supergroup.id;
}
