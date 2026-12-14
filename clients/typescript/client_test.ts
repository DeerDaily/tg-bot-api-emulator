import { assertEquals, assertRejects } from '@std/assert';
import { TEST_PUBLIC_ORIGIN } from '../../tests/support/emulation_api.ts';
import { assertEqualsInFieldOrder } from '../../tests/support/field_order_assertion.ts';
import { createTestInProcessEmulator } from '../../tests/support/emulation_api.ts';
import {
  type Audio,
  ButtonSelectionError,
  EmulationClientError,
  richMessageToPlainText,
  TelegramEmulationClient,
} from './mod.ts';
import {
  TEST_ACTION_RECEIPT,
  TEST_ACTION_RECEIPT_HEADERS,
  TEST_SESSION_CREATION_RECEIPT_HEADERS,
} from './test_support/action_receipt_headers.ts';

Deno.test('TypeScript client manages all currently implemented session resources', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;

  const { result: session } = await client.createSession();
  if (session.botApiRoot !== `${TEST_PUBLIC_ORIGIN}/sessions/${session.id}/bot-api`) {
    throw new Error('Expected the session client to expose its Bot API root');
  }
  if (session.uploadProfile !== 'cloud') {
    throw new Error('Expected a session created without settings to use the cloud upload profile');
  }
  const { result: localSession } = await client.createSession({ upload_profile: 'local' });
  if (localSession.uploadProfile !== 'local') {
    throw new Error('Expected the session client to expose the upload profile it chose');
  }
  await localSession.end();

  const { result: createdBot } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  if (createdBot.bot.first_name !== 'Test Bot' || createdBot.bot.username !== 'test_bot') {
    throw new Error('Expected the client to return the created bot');
  }

  const { result: createdAccount } = await session.createAccount({
    first_name: 'Ada',
    last_name: 'Lovelace',
    username: 'ada',
    language_code: 'en',
  });
  if (
    createdAccount.account.first_name !== 'Ada' ||
    createdAccount.account.last_name !== 'Lovelace'
  ) {
    throw new Error('Expected the client to return the created account');
  }

  const authenticatedBot = await session.getMe(createdBot.token);
  assertEqualsInFieldOrder(
    authenticatedBot,
    createdBot.bot,
    'Expected getMe to return the created bot profile',
  );

  const { result: sentMessage } = await createdAccount.account.sendMessage({
    to: { type: 'private', botId: createdBot.bot.id },
    text: 'Hello from the client',
  });
  if (
    sentMessage.from.id !== createdAccount.account.id ||
    sentMessage.chat.id !== createdAccount.account.id ||
    sentMessage.text !== 'Hello from the client'
  ) {
    throw new Error('Expected the account-bound client to send a private message');
  }
  const { result: sentCommand } = await createdAccount.account.sendMessage({
    to: { type: 'private', botId: createdBot.bot.id },
    text: '/start',
  });
  if (sentMessage.entities !== undefined) {
    throw new Error('Expected the client to return bot command entities only where present');
  }
  assertEqualsInFieldOrder(
    sentCommand.entities,
    [{ type: 'bot_command', offset: 0, length: 6 }],
    'Expected the client to return bot command entities only where present',
  );

  const replyResponse = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${createdBot.token}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: createdAccount.account.id,
        text: `<b>Hello</b> from the <a href="tg://user?id=${createdBot.bot.id}">bot</a>`,
        parse_mode: 'HTML',
        reply_parameters: { message_id: sentCommand.message_id },
        protect_content: true,
      }),
    },
  );
  if (replyResponse.status !== 200) {
    throw new Error(`Expected the bot reply to be accepted, received ${replyResponse.status}`);
  }

  const history = await createdAccount.account.getMessages({
    chat: { type: 'private', botId: createdBot.bot.id },
  });
  if (
    history.length !== 3 ||
    history[0].message_id !== sentMessage.message_id ||
    history[1].message_id !== sentCommand.message_id ||
    history[2].from.id !== createdBot.bot.id ||
    !history[2].from.is_bot ||
    history[2].text !== 'Hello from the bot'
  ) {
    throw new Error("Expected the account-bound client to retrieve both participants' messages");
  }
  const mentionedBot = {
    id: createdBot.bot.id,
    is_bot: true,
    first_name: 'Test Bot',
    username: 'test_bot',
  };
  assertEqualsInFieldOrder(history[2].entities, [
    { type: 'bold', offset: 0, length: 5 },
    { type: 'text_mention', offset: 15, length: 3, user: mentionedBot },
  ], 'Expected the client to return the formatting of a bot message');
  const { result: accountReply } = await createdAccount.account.sendMessage({
    to: { type: 'private', botId: createdBot.bot.id },
    text: 'Thanks',
    reply_to_message_id: history[2].message_id,
  });
  const { reply_to_message: _, ...repliedBotMessage } = history[2];
  if (
    history[2].reply_to_message?.message_id !== sentCommand.message_id ||
    history[2].has_protected_content !== true
  ) {
    throw new Error('Expected the client to send and return replies and protected messages');
  }
  assertEqualsInFieldOrder(
    accountReply.reply_to_message,
    repliedBotMessage,
    'Expected the client to send and return replies and protected messages',
  );

  const botApiPath = `/sessions/${session.id}/bot-api/bot${createdBot.token}`;
  const menuResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: createdAccount.account.id,
      text: 'Continue?',
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Yes', callback_data: 'yes', style: 'success' }],
          [
            { text: 'Copy', copy_text: { text: 'yes' } },
            { text: 'Ask', switch_inline_query_chosen_chat: { allow_group_chats: true } },
            { text: 'Later', disabled: {} },
          ],
        ],
      },
    }),
  });
  if (menuResponse.status !== 200) {
    throw new Error(`Expected the bot menu to be accepted, received ${menuResponse.status}`);
  }
  const menu = (await createdAccount.account.getMessages({
    chat: { type: 'private', botId: createdBot.bot.id },
  })).at(-1);
  if (menu === undefined) {
    throw new Error('Expected the client to return the inline keyboard of a bot message');
  }
  assertEqualsInFieldOrder(menu.reply_markup, {
    inline_keyboard: [
      [{ text: 'Yes', style: 'success', callback_data: 'yes' }],
      [
        { text: 'Copy', copy_text: { text: 'yes' } },
        {
          text: 'Ask',
          switch_inline_query_chosen_chat: {
            query: '',
            allow_user_chats: false,
            allow_bot_chats: false,
            allow_group_chats: true,
            allow_channel_chats: false,
          },
        },
        { text: 'Later', disabled: {} },
      ],
    ],
  }, 'Expected the client to return the inline keyboard of a bot message');

  const { result: callbackQuery } = await createdAccount.account.pressCallbackButton({
    chat: { type: 'private', botId: createdBot.bot.id },
    message_id: menu.message_id,
    callback_data: 'yes',
  });
  if (
    callbackQuery.callback_data !== 'yes' || callbackQuery.status !== 'awaiting_answer' ||
    callbackQuery.answer !== null
  ) {
    throw new Error('Expected the client to return the unanswered callback query');
  }
  const answerResponse = await emulator.request(`${botApiPath}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: callbackQuery.id, text: 'Saved' }),
  });
  if (answerResponse.status !== 200) {
    throw new Error(`Expected the answer to be accepted, received ${answerResponse.status}`);
  }
  const answeredCallbackQuery = await createdAccount.account.getCallbackQuery(callbackQuery.id);
  if (answeredCallbackQuery.status !== 'answered') {
    throw new Error("Expected the client to return the bot's answer");
  }
  assertEqualsInFieldOrder(
    answeredCallbackQuery.answer,
    { text: 'Saved', show_alert: false, cache_time: 0 },
    "Expected the client to return the bot's answer",
  );

  const { result: expiredOnCreation } = await createdAccount.account.pressCallbackButton({
    chat: { type: 'private', botId: createdBot.bot.id },
    message_id: menu.message_id,
    callback_data: 'yes',
    expired: true,
  });
  if (expiredOnCreation.status !== 'expired') {
    throw new Error('Expected the client to create an expired callback query');
  }

  const setCommandsResponse = await emulator.request(`${botApiPath}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ commands: [{ command: 'start', description: 'Start over' }] }),
  });
  if (setCommandsResponse.status !== 200) {
    throw new Error(`Expected the commands to be set, received ${setCommandsResponse.status}`);
  }
  const commands = await createdAccount.account.getBotCommands({
    chat: { type: 'private', botId: createdBot.bot.id },
  });
  assertEqualsInFieldOrder(
    commands,
    [{ command: 'start', description: 'Start over', is_ephemeral: false }],
    "Expected the client to return the bot's commands",
  );

  const setMenuButtonResponse = await emulator.request(`${botApiPath}/setChatMenuButton`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ menu_button: { type: 'commands' } }),
  });
  if (setMenuButtonResponse.status !== 200) {
    throw new Error(`Expected the menu button to be set, received ${setMenuButtonResponse.status}`);
  }
  const menuButton = await createdAccount.account.getMenuButton({
    chat: { type: 'private', botId: createdBot.bot.id },
  });
  assertEqualsInFieldOrder(
    menuButton,
    { type: 'commands' },
    "Expected the client to return the bot's menu button",
  );

  const chat = { type: 'private', botId: createdBot.bot.id } as const;
  if (await createdAccount.account.getReplyInterface({ chat }) !== null) {
    throw new Error('Expected no reply interface before the bot sends one');
  }
  const keyboardResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: createdAccount.account.id,
      text: 'Pick a color',
      reply_markup: {
        keyboard: [['Red', { text: 'Green', icon_custom_emoji_id: '5368324170671202286' }]],
        is_persistent: true,
      },
    }),
  });
  const keyboardMessageId = (await keyboardResponse.json()).result.message_id;
  const replyInterface = await createdAccount.account.getReplyInterface({ chat });
  const { result: pressedButtonMessage } = await createdAccount.account.pressReplyKeyboardButton({
    chat,
    text: 'Green',
  });
  if (
    pressedButtonMessage.text !== 'Green' ||
    pressedButtonMessage.from.id !== createdAccount.account.id
  ) {
    throw new Error('Expected the client to read and press the reply keyboard');
  }
  assertEqualsInFieldOrder(replyInterface, {
    type: 'keyboard',
    message_id: keyboardMessageId,
    keyboard: [[{ text: 'Red' }, {
      text: 'Green',
      icon_custom_emoji_id: '5368324170671202286',
    }]],
    is_persistent: true,
    resize_keyboard: false,
    one_time_keyboard: false,
  }, 'Expected the client to read and press the reply keyboard');

  const { result: editedMessage } = await createdAccount.account.editMessage({
    chat,
    message_id: pressedButtonMessage.message_id,
    text: 'Blue',
  });
  if (
    editedMessage.message_id !== pressedButtonMessage.message_id ||
    editedMessage.text !== 'Blue' || editedMessage.edit_date === undefined
  ) {
    throw new Error('Expected the client to edit an account message');
  }

  await createdAccount.account.blockBot({ botId: createdBot.bot.id });
  const blockedReplyResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: createdAccount.account.id, text: 'Hello?' }),
  });
  await createdAccount.account.unblockBot({ botId: createdBot.bot.id });
  const unblockedReplyResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: createdAccount.account.id, text: 'Hello again' }),
  });
  if (blockedReplyResponse.status !== 403 || unblockedReplyResponse.status !== 200) {
    throw new Error('Expected the client to block and unblock the bot');
  }

  await session.end();
});

Deno.test('TypeScript client runs supergroups with members, messages, and buttons', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
    can_read_all_group_messages: true,
  });
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: member } } = await session.createAccount({
    first_name: 'Grace',
    has_private_forwards: true,
  });

  const { result: supergroup } = await owner.createSupergroup({
    title: 'Team',
    username: 'our_team',
    description: 'Our team',
  });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: member.id });
  await owner.addChatMember({ chat, userId: bot.id });
  await owner.addChatMember({ chat, userId: bot.id });
  const { result: greeting } = await member.sendMessage({ to: chat, text: 'Hello team' });
  if (
    !bot.can_read_all_group_messages || supergroup.type !== 'supergroup' ||
    supergroup.title !== 'Team' || supergroup.username !== 'our_team' ||
    supergroup.description !== 'Our team' || greeting.chat.username !== 'our_team'
  ) {
    throw new Error('Expected the client to create a reading bot and a supergroup');
  }

  const botApiPath = `/sessions/${session.id}/bot-api/bot${token}`;
  const menuResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: supergroup.id,
      text: 'Continue?',
      reply_parameters: { message_id: greeting.message_id },
      reply_markup: {
        inline_keyboard: [
          [{ text: 'Yes', callback_data: 'yes', style: 'success' }],
          [
            { text: 'Copy', copy_text: { text: 'yes' } },
            { text: 'Ask', switch_inline_query_chosen_chat: { allow_group_chats: true } },
            { text: 'Later', disabled: {} },
          ],
        ],
      },
    }),
  });
  if (menuResponse.status !== 200) {
    throw new Error(`Expected the bot to write to the supergroup, received ${menuResponse.status}`);
  }
  const { result: edited } = await member.editMessage({
    chat,
    message_id: greeting.message_id,
    text: 'Hello everyone',
  });
  const history = await owner.getMessages({ chat });
  const menu = history[3];
  const { result: callbackQuery } = await owner.pressCallbackButton({
    chat,
    message_id: menu.message_id,
    callback_data: 'yes',
  });
  if (
    greeting.chat.title !== 'Team' ||
    edited.edit_date === undefined ||
    menu.reply_to_message?.text !== 'Hello everyone' ||
    callbackQuery.status !== 'awaiting_answer'
  ) {
    throw new Error('Expected the client to exchange messages and press buttons in the supergroup');
  }
  assertEquals(
    history.map(({ message_id, text, new_chat_members }) => [
      message_id,
      text ?? new_chat_members?.map(({ id }) => id),
    ]),
    [[1, [member.id]], [2, [bot.id]], [3, 'Hello everyone'], [4, 'Continue?']],
    'Expected the client to exchange messages and press buttons in the supergroup',
  );

  const chatActionResponse = await emulator.request(`${botApiPath}/sendChatAction`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: supergroup.id, action: 'typing' }),
  });
  const chatActions = await member.getChatActions({ chat });
  const notifications = await member.getNotifications({ chat });
  if (chatActionResponse.status !== 200) {
    throw new Error(`Expected the client to see the bot typing, received ${chatActions}`);
  }
  assertEqualsInFieldOrder(
    chatActions,
    [{ bot_id: bot.id, action: 'typing' }],
    'Expected the client to see the bot typing',
  );
  assertEqualsInFieldOrder(
    notifications.at(-1),
    { message_id: 4, is_silent: false },
    'Expected the client to see the bot typing',
  );

  const groupCommandsResponse = await emulator.request(`${botApiPath}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      commands: [{ command: 'poll', description: 'Start a poll' }],
      scope: { type: 'chat', chat_id: supergroup.id },
    }),
  });
  const groupCommands = await member.getSupergroupBotCommands({ chat });
  if (groupCommandsResponse.status !== 200) {
    throw new Error(
      `Expected the client to return the supergroup's commands, received ${
        JSON.stringify(groupCommands)
      }`,
    );
  }
  assertEqualsInFieldOrder(groupCommands, [{
    bot_id: bot.id,
    commands: [{ command: 'poll', description: 'Start a poll', is_ephemeral: false }],
  }], "Expected the client to return the supergroup's commands");

  const { result: forward } = await owner.forwardMessage({
    from: chat,
    message_id: greeting.message_id,
    to: { type: 'private', botId: bot.id },
  });
  if (
    forward.chat.id !== owner.id ||
    forward.text !== 'Hello everyone' ||
    forward.forward_sender_name !== 'Grace'
  ) {
    throw new Error(
      `Expected the client to forward a message, received ${JSON.stringify(forward)}`,
    );
  }
  assertEqualsInFieldOrder(forward.forward_origin, {
    type: 'hidden_user',
    sender_user_name: 'Grace',
    date: greeting.date,
  }, 'Expected the client to forward a message');

  const externalReplyResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: owner.id,
      text: 'Seen in the team',
      reply_parameters: { chat_id: supergroup.id, message_id: greeting.message_id },
    }),
  });
  const [externalReply] = (await owner.getMessages({ chat: { type: 'private', botId: bot.id } }))
    .slice(-1);
  if (
    externalReplyResponse.status !== 200 ||
    externalReply.external_reply?.chat?.id !== supergroup.id ||
    externalReply.external_reply.message_id !== greeting.message_id ||
    externalReply.quote?.text !== 'Hello everyone'
  ) {
    throw new Error(
      `Expected the client to read an external reply, received ${JSON.stringify(externalReply)}`,
    );
  }

  const privateChat = { type: 'private', botId: bot.id } as const;
  await owner.deleteMessage({ chat: privateChat, message_id: externalReply.message_id });
  const privateHistory = await owner.getMessages({ chat: privateChat });
  if (privateHistory.some(({ message_id }) => message_id === externalReply.message_id)) {
    throw new Error(
      `Expected the client to delete the bot's message, received ${JSON.stringify(privateHistory)}`,
    );
  }

  // Only an administrator with the right deletes another member's message.
  const deleteGreeting = () =>
    emulator.request(`${botApiPath}/deleteMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: supergroup.id, message_id: greeting.message_id }),
    });
  const deletionBeforePromotion = await deleteGreeting();
  await owner.promoteChatMember({ chat, userId: bot.id, rights: { can_delete_messages: true } });
  await owner.setCustomTitle({ chat, userId: bot.id, customTitle: 'Janitor' });
  const administrators = await owner.getChatAdministrators({ chat });
  const botAdministrator = administrators.find(({ user_id }) => user_id === bot.id);
  if (
    botAdministrator?.status !== 'administrator' ||
    botAdministrator.promoted_by_user_id !== owner.id || !botAdministrator.can_be_edited ||
    !botAdministrator.rights.can_delete_messages || botAdministrator.custom_title !== 'Janitor'
  ) {
    throw new Error(
      `Expected the owner to inspect the bot it promoted, received ${
        JSON.stringify(administrators)
      }`,
    );
  }
  await owner.setContentProtection({ chat, hasProtectedContent: true });
  const protectedGreeting = (await owner.getMessages({ chat }))
    .find(({ message_id }) => message_id === greeting.message_id);
  await owner.setContentProtection({ chat, hasProtectedContent: false });
  const titledMemberResponse = await emulator.request(`${botApiPath}/getChatMember`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: supergroup.id, user_id: bot.id }),
  });
  const { result: titledMember } = await titledMemberResponse.json() as {
    result: { custom_title?: string };
  };
  const deletionAfterPromotion = await deleteGreeting();
  await owner.demoteChatMember({ chat, userId: bot.id });
  await owner.demoteChatMember({ chat, userId: bot.id });
  if (
    deletionBeforePromotion.status !== 400 || deletionAfterPromotion.status !== 200 ||
    titledMember.custom_title !== 'Janitor' ||
    protectedGreeting?.has_protected_content !== true
  ) {
    throw new Error(
      `Expected the promoted bot to delete the greeting, received ${
        [deletionBeforePromotion.status, deletionAfterPromotion.status].join()
      }`,
    );
  }

  const keyboardResponse = await emulator.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: supergroup.id,
      text: 'Ready?',
      reply_markup: { keyboard: [['Yes']] },
    }),
  });
  const shownKeyboard = await member.getReplyInterface({ chat });
  const { result: keyboardPress } = await member.pressReplyKeyboardButton({ chat, text: 'Yes' });
  if (
    keyboardResponse.status !== 200 || shownKeyboard?.type !== 'keyboard' ||
    keyboardPress.chat.id !== supergroup.id ||
    keyboardPress.reply_to_message?.message_id !== shownKeyboard.message_id
  ) {
    throw new Error(
      `Expected the client to press the supergroup keyboard, received ${
        JSON.stringify({ shownKeyboard, keyboardPress })
      }`,
    );
  }

  await owner.removeChatMember({ chat, userId: bot.id });
  await owner.removeChatMember({ chat, userId: bot.id });
  await member.leaveChat({ chat });
  const departures = (await owner.getMessages({ chat })).slice(-2);
  assertEquals(departures.map(({ from, left_chat_member }) => [from.id, left_chat_member?.id]), [[
    owner.id,
    bot.id,
  ], [member.id, member.id]], 'Expected the client to remove the bot and leave');

  const { result: { account: stranger } } = await session.createAccount({ first_name: 'Linus' });
  try {
    await stranger.getMessages({ chat });
  } catch (error) {
    if (error instanceof EmulationClientError && error.status === 403) {
      await session.end();
      return;
    }
    throw error;
  }
  throw new Error('Expected a non-member to be refused the supergroup history');
});

Deno.test('TypeScript client restricts members and changes what members may do by default', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: member } } = await session.createAccount({ first_name: 'Grace' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: member.id });
  const sendText = async () => {
    try {
      await member.sendMessage({ to: chat, text: 'Hello' });
      return 'sent';
    } catch (error) {
      if (error instanceof EmulationClientError) {
        return error.status;
      }
      throw error;
    }
  };

  await owner.restrictChatMember({
    chat,
    userId: member.id,
    permissions: { can_send_photos: true },
  });
  const whileRestricted = await sendText();
  await owner.liftChatMemberRestriction({ chat, userId: member.id });
  await owner.liftChatMemberRestriction({ chat, userId: member.id });
  const afterLifting = await sendText();
  await owner.restrictChatMember({
    chat,
    userId: member.id,
    permissions: {},
    untilDate: Math.floor(Date.now() / 1_000) + 3_600,
  });
  const whileMuted = await sendText();
  const { result: statusAfterExpiry } = await session.expireChatMemberRestriction({
    chatId: supergroup.id,
    userId: member.id,
  });
  const afterExpiry = await sendText();
  await owner.setChatPermissions({ chat, permissions: { can_send_photos: true } });
  const underDefaults = await sendText();
  const outcomes = [
    whileRestricted,
    afterLifting,
    whileMuted,
    statusAfterExpiry,
    afterExpiry,
    underDefaults,
  ];
  assertEquals(
    outcomes,
    [403, 'sent', 403, 'member', 'sent', 403],
    'Expected permissions to decide what the member sends',
  );
  await session.end();
});

Deno.test('TypeScript client lets administrator accounts promote and restrict within their rights', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: grace } } = await session.createAccount({ first_name: 'Grace' });
  const { result: { account: hopper } } = await session.createAccount({ first_name: 'Hopper' });
  const { result: { account: linus } } = await session.createAccount({ first_name: 'Linus' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  for (const userId of [grace.id, hopper.id, linus.id]) {
    await owner.addChatMember({ chat, userId });
  }
  await owner.promoteChatMember({
    chat,
    userId: grace.id,
    rights: { can_promote_members: true, can_restrict_members: true },
  });
  const statusOf = async (attempt: () => Promise<unknown>) => {
    try {
      await attempt();
      return 204;
    } catch (error) {
      if (error instanceof EmulationClientError && error.status !== undefined) {
        return error.status;
      }
      throw error;
    }
  };

  const outcomes = [
    await statusOf(() =>
      grace.promoteChatMember({ chat, userId: hopper.id, rights: { can_restrict_members: true } })
    ),
    // Grace grants only rights she holds, and edits neither the owner nor herself.
    await statusOf(() =>
      grace.promoteChatMember({ chat, userId: hopper.id, rights: { can_pin_messages: true } })
    ),
    await statusOf(() => grace.demoteChatMember({ chat, userId: owner.id })),
    await statusOf(() => grace.demoteChatMember({ chat, userId: grace.id })),
    // Hopper, an administrator without the right to promote, edits nobody.
    await statusOf(() => hopper.demoteChatMember({ chat, userId: grace.id })),
    await statusOf(() =>
      grace.restrictChatMember({ chat, userId: linus.id, permissions: { can_send_photos: true } })
    ),
    // Hopper restricts only administrators he promoted, and Linus holds no right.
    await statusOf(() => hopper.restrictChatMember({ chat, userId: grace.id, permissions: {} })),
    await statusOf(() => linus.liftChatMemberRestriction({ chat, userId: linus.id })),
    await statusOf(() => grace.liftChatMemberRestriction({ chat, userId: linus.id })),
  ];
  const hopperAsGraceSees = (await grace.getChatAdministrators({ chat }))
    .find(({ user_id }) => user_id === hopper.id);
  const demotion = await statusOf(() => grace.demoteChatMember({ chat, userId: hopper.id }));
  const administratorIds = (await owner.getChatAdministrators({ chat })).map(({ user_id }) =>
    user_id
  );

  if (
    hopperAsGraceSees?.status !== 'administrator' ||
    hopperAsGraceSees.promoted_by_user_id !== grace.id ||
    !hopperAsGraceSees.can_be_edited ||
    demotion !== 204
  ) {
    throw new Error(
      `Expected Grace to administer within her rights, received ${
        JSON.stringify({ outcomes, hopperAsGraceSees, demotion, administratorIds })
      }`,
    );
  }
  assertEquals(
    outcomes,
    [204, 403, 409, 403, 403, 204, 403, 403, 204],
    'Expected Grace to administer within her rights',
  );
  assertEquals(
    administratorIds,
    [owner.id, grace.id],
    'Expected Grace to administer within her rights',
  );
  await session.end();
});

Deno.test('TypeScript client joins supergroups through invite links and by username', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot, token } } = await session.createBot({
    first_name: 'Inviter',
    username: 'inviter_bot',
  });
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: grace } } = await session.createAccount({ first_name: 'Grace' });
  const { result: { account: hopper } } = await session.createAccount({ first_name: 'Hopper' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const { result: commons } = await owner.createSupergroup({
    title: 'Commons',
    username: 'commons',
  });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: bot.id });
  await owner.promoteChatMember({ chat, userId: bot.id, rights: { can_invite_users: true } });
  const creation = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/createChatInviteLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: supergroup.id,
        expire_date: Math.floor(Date.now() / 1_000) + 3_600,
        member_limit: 2,
      }),
    },
  );
  const { result: { invite_link: inviteLink } } = await creation.json() as {
    result: { invite_link: string };
  };

  const { result: joining } = await grace.joinChatByInviteLink({ inviteLink });
  const { result: expiredLink } = await session.expireChatInviteLink({
    chatId: supergroup.id,
    inviteLink,
  });
  let refusal: unknown;
  try {
    await hopper.joinChatByInviteLink({ inviteLink });
  } catch (error) {
    refusal = error;
  }
  await hopper.joinChat({ chat: { type: 'supergroup', chatId: commons.id } });
  const links = await owner.getChatInviteLinks({ chat });
  const commonsMembers = (await owner.getMessages({
    chat: { type: 'supergroup', chatId: commons.id },
  })).flatMap(({ new_chat_members }) => new_chat_members?.map(({ id }) => id) ?? []);

  const outcomes = [
    joining,
    [expiredLink.member_count, expiredLink.is_expired],
    refusal instanceof EmulationClientError ? refusal.status : refusal,
    links.map(({ invite_link, member_limit, member_count }) => [
      invite_link === inviteLink,
      member_limit,
      member_count,
    ]),
    commonsMembers,
  ];
  const expected = [
    { chat_id: supergroup.id, outcome: 'joined' },
    [1, true],
    410,
    [[true, 2, 1]],
    [hopper.id],
  ];
  assertEqualsInFieldOrder(outcomes, expected, 'Expected the joins to follow the links');
  await session.end();
});

Deno.test('TypeScript client requests to join through a link and lists pending requests', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot, token } } = await session.createBot({
    first_name: 'Inviter',
    username: 'inviter_bot',
  });
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: grace } } = await session.createAccount({ first_name: 'Grace' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: bot.id });
  await owner.promoteChatMember({ chat, userId: bot.id, rights: { can_invite_users: true } });
  const creation = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/createChatInviteLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: supergroup.id, creates_join_request: true }),
    },
  );
  const { result: { invite_link: inviteLink } } = await creation.json() as {
    result: { invite_link: string };
  };

  const { result: request } = await grace.joinChatByInviteLink({ inviteLink });
  const pendingRequests = await owner.getChatJoinRequests({ chat });
  const [link] = await owner.getChatInviteLinks({ chat });

  const outcomes = [
    request.outcome,
    pendingRequests.map(({ user_id, invite_link }) => [user_id, invite_link === inviteLink]),
    link?.pending_join_request_count,
  ];
  assertEquals(
    outcomes,
    ['join_request_sent', [[grace.id, true]], 1],
    "Expected Grace's request to be pending",
  );
  await session.end();
});

Deno.test('TypeScript client approves and declines join requests as an administrator account', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot, token } } = await session.createBot({
    first_name: 'Inviter',
    username: 'inviter_bot',
  });
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: kay } } = await session.createAccount({ first_name: 'Kay' });
  const { result: { account: grace } } = await session.createAccount({ first_name: 'Grace' });
  const { result: { account: hopper } } = await session.createAccount({ first_name: 'Hopper' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: bot.id });
  await owner.promoteChatMember({ chat, userId: bot.id, rights: { can_invite_users: true } });
  await owner.addChatMember({ chat, userId: kay.id });
  await owner.promoteChatMember({ chat, userId: kay.id, rights: { can_invite_users: true } });
  const creation = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/createChatInviteLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: supergroup.id, creates_join_request: true }),
    },
  );
  const { result: { invite_link: inviteLink } } = await creation.json() as {
    result: { invite_link: string };
  };
  await grace.joinChatByInviteLink({ inviteLink });
  await hopper.joinChatByInviteLink({ inviteLink });
  const refusalStatus = async (decision: Promise<unknown>) => {
    try {
      await decision;
      return 'decided';
    } catch (error) {
      return error instanceof EmulationClientError ? error.status : error;
    }
  };

  await kay.approveChatJoinRequest({ chat, userId: grace.id });
  await owner.declineChatJoinRequest({ chat, userId: hopper.id });
  const outcomes = [
    (await owner.getChatAdministrators({ chat })).length,
    await owner.getChatJoinRequests({ chat }),
    (await grace.getMessages({ chat })).at(-1)?.new_chat_members?.map(({ id }) => id),
    await refusalStatus(owner.approveChatJoinRequest({ chat, userId: grace.id })),
    await refusalStatus(kay.declineChatJoinRequest({ chat, userId: hopper.id })),
    await refusalStatus(hopper.approveChatJoinRequest({ chat, userId: grace.id })),
  ];
  const expected = [3, [], [grace.id], 409, 404, 403];
  assertEquals(outcomes, expected, 'Expected each request to be decided once');
  await session.end();
});

Deno.test('TypeScript client follows an invite link through its edits and revocation', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot, token } } = await session.createBot({
    first_name: 'Inviter',
    username: 'inviter_bot',
  });
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: grace } } = await session.createAccount({ first_name: 'Grace' });
  const { result: { account: hopper } } = await session.createAccount({ first_name: 'Hopper' });
  const { result: { account: linus } } = await session.createAccount({ first_name: 'Linus' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: bot.id });
  await owner.promoteChatMember({ chat, userId: bot.id, rights: { can_invite_users: true } });
  const callBot = async (method: string, parameters: object) =>
    await (await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parameters),
    })).json() as { ok: boolean; result?: { invite_link: string; is_revoked: boolean } };
  const joinStatus = async (account: typeof grace, inviteLink: string) => {
    try {
      return (await account.joinChatByInviteLink({ inviteLink })).result.outcome;
    } catch (error) {
      return error instanceof EmulationClientError ? error.status : error;
    }
  };
  const created = await callBot('createChatInviteLink', {
    chat_id: supergroup.id,
    expire_date: Math.floor(Date.now() / 1_000) + 3_600,
  });
  const inviteLink = created.result?.invite_link ?? '';
  const describeLink = async () => {
    const link = (await owner.getChatInviteLinks({ chat }))
      .find(({ invite_link }) => invite_link === inviteLink);
    return [
      link?.expire_date === undefined,
      link?.creates_join_request,
      link?.pending_join_request_count,
      link?.is_expired,
      link?.is_revoked,
    ];
  };

  const graceJoin = await joinStatus(grace, inviteLink);
  await session.expireChatInviteLink({ chatId: supergroup.id, inviteLink });
  const whileExpired = [await joinStatus(hopper, inviteLink), await describeLink()];
  // An edit without an expiry date revives the link, which now creates join requests.
  const edit = await callBot('editChatInviteLink', {
    chat_id: supergroup.id,
    invite_link: inviteLink,
    creates_join_request: true,
  });
  const afterEdit = [await joinStatus(hopper, inviteLink), await describeLink()];
  const revocation = await callBot('revokeChatInviteLink', {
    chat_id: supergroup.id,
    invite_link: inviteLink,
  });
  let expiryOfRevokedLink: unknown;
  try {
    await session.expireChatInviteLink({ chatId: supergroup.id, inviteLink });
  } catch (error) {
    expiryOfRevokedLink = error instanceof EmulationClientError ? error.status : error;
  }
  const afterRevocation = [
    revocation.result?.is_revoked,
    await joinStatus(linus, inviteLink),
    await describeLink(),
    expiryOfRevokedLink,
    (await owner.getChatJoinRequests({ chat })).map(({ user_id }) => user_id),
  ];

  const outcomes = [graceJoin, whileExpired, edit.ok, afterEdit, afterRevocation];
  const expected = [
    'joined',
    [410, [false, false, 0, true, false]],
    true,
    ['join_request_sent', [true, true, 1, false, false]],
    [true, 410, [true, true, 1, false, true], 409, [hopper.id]],
  ];
  assertEquals(outcomes, expected, 'Expected the link to follow its lifecycle');
  await session.end();
});

Deno.test('TypeScript client shows and expires the contact of a pending join request', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot, token } } = await session.createBot({
    first_name: 'Gatekeeper',
    username: 'gatekeeper_bot',
  });
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: { account: grace } } = await session.createAccount({ first_name: 'Grace' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;
  await owner.addChatMember({ chat, userId: bot.id });
  await owner.promoteChatMember({ chat, userId: bot.id, rights: { can_invite_users: true } });
  const callBot = async (method: string, parameters: object) =>
    (await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parameters),
    })).status;
  const creation = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/createChatInviteLink`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: supergroup.id, creates_join_request: true }),
    },
  );
  const { result: { invite_link: inviteLink } } = await creation.json() as {
    result: { invite_link: string };
  };
  await grace.joinChatByInviteLink({ inviteLink });

  const promptStatus = await callBot('sendMessage', { chat_id: grace.id, text: 'Solve 2 + 2' });
  const [claimedRequest] = await owner.getChatJoinRequests({ chat });
  const prompts = await grace.getMessages({ chat: { type: 'private', botId: bot.id } });
  const { result: expiredRequest } = await session.expireJoinRequesterContact({
    chatId: supergroup.id,
    userId: grace.id,
  });
  const statusAfterExpiry = await callBot('sendMessage', { chat_id: grace.id, text: 'Hello?' });
  let repeatedExpiry: unknown;
  try {
    await session.expireJoinRequesterContact({ chatId: supergroup.id, userId: grace.id });
  } catch (error) {
    repeatedExpiry = error;
  }

  const outcomes = [
    promptStatus,
    claimedRequest?.requester_contact,
    prompts.map(({ text }) => text),
    expiredRequest.requester_contact,
    statusAfterExpiry,
    repeatedExpiry instanceof EmulationClientError ? repeatedExpiry.status : repeatedExpiry,
  ];
  const expected = [
    200,
    { status: 'claimed', bot_ids: [bot.id] },
    ['Solve 2 + 2'],
    { status: 'expired', bot_ids: [] },
    400,
    409,
  ];
  assertEqualsInFieldOrder(outcomes, expected, 'Expected the contact to end on expiry');
  await session.end();
});

Deno.test('TypeScript client changes a supergroup title and reads its service message', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { account: owner } } = await session.createAccount({ first_name: 'Ada' });
  const { result: supergroup } = await owner.createSupergroup({ title: 'Team' });
  const chat = { type: 'supergroup', chatId: supergroup.id } as const;

  await owner.changeSupergroupTitle({ chat, title: '  Team\n news ' });
  await owner.changeSupergroupDescription({ chat, description: 'News of the team' });
  const [titleChange] = (await owner.getMessages({ chat })).slice(-1);
  if (titleChange?.new_chat_title !== 'Team news' || titleChange.from.id !== owner.id) {
    throw new Error(`Expected the title change, received ${JSON.stringify(titleChange)}`);
  }
  let refusal: unknown;
  try {
    await owner.changeSupergroupDescription({ chat, description: 'News of the team' });
  } catch (error) {
    refusal = error;
  }
  if (!(refusal instanceof EmulationClientError) || refusal.status !== 409) {
    throw new Error(`Expected the unchanged description to be refused, received ${refusal}`);
  }
});

Deno.test('TypeScript client pins and unpins messages and reads the pinned ones', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const chat = { type: 'private', botId: bot.id } as const;
  const { result: first } = await account.sendMessage({ to: chat, text: 'first' });
  const { result: second } = await account.sendMessage({ to: chat, text: 'second' });

  await account.pinMessage({ chat, message_id: second.message_id });
  await account.pinMessage({ chat, message_id: first.message_id });
  await account.unpinMessage({ chat, message_id: second.message_id });
  await account.pinMessage({ chat, message_id: second.message_id });
  const pinnedTexts = (await account.getPinnedMessages({ chat })).map(({ text }) => text);
  assertEquals(pinnedTexts, ['second', 'first'], 'Expected the pinned messages newest first');
  const [pinServiceMessage] = (await account.getMessages({ chat })).slice(-1);
  const pinnedMessage = pinServiceMessage?.pinned_message;
  if (
    pinnedMessage === undefined || !('text' in pinnedMessage) || pinnedMessage.text !== 'second'
  ) {
    throw new Error(
      `Expected the pin's service message, received ${JSON.stringify(pinServiceMessage)}`,
    );
  }
  let refusal: unknown;
  try {
    await account.pinMessage({ chat, message_id: first.message_id });
  } catch (error) {
    refusal = error;
  }
  if (!(refusal instanceof EmulationClientError) || refusal.status !== 409) {
    throw new Error(`Expected a repeated pin to be refused, received ${refusal}`);
  }
  // A reply to the pin's service message shows the pin nested, and nothing once it is deleted,
  // which the client still reads, as it reads the service message's inaccessible pin.
  const { result: reply } = await account.sendMessage({
    to: chat,
    text: 'about that pin',
    reply_to_message_id: pinServiceMessage.message_id,
  });
  if (reply.reply_to_message?.pinned_message?.text !== 'second') {
    throw new Error(
      `Expected the reply to show the nested pin, received ${
        JSON.stringify(reply.reply_to_message)
      }`,
    );
  }
  await account.deleteMessage({ chat, message_id: second.message_id });
  const history = await account.getMessages({ chat });
  const replyAfterDeletion = history.find(({ message_id }) => message_id === reply.message_id);
  const serviceAfterDeletion = history.find(({ message_id }) =>
    message_id === pinServiceMessage.message_id
  );
  if (
    replyAfterDeletion?.reply_to_message === undefined ||
    replyAfterDeletion.reply_to_message.pinned_message !== undefined ||
    serviceAfterDeletion?.pinned_message?.date !== 0
  ) {
    throw new Error(
      `Expected the deleted pin to be left out or inaccessible, received ${
        JSON.stringify([replyAfterDeletion, serviceAfterDeletion])
      }`,
    );
  }
  await session.end();
});

Deno.test('TypeScript client sends, edits, and downloads photos and documents', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const to = { type: 'private', botId: bot.id } as const;
  const image = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 2, 0, 1, 0, 0, 0, 0]);

  const { result: formattedMessage } = await account.sendMessage({
    to,
    text: 'Hi me',
    entities: [
      { type: 'bold', offset: 0, length: 2 },
      { type: 'text_mention', offset: 3, length: 2, user: { id: account.id } },
    ],
  });
  const { result: editedFormattedMessage } = await account.editMessage({
    chat: to,
    message_id: formattedMessage.message_id,
    text: 'Hi you',
    entities: [{ type: 'italic', offset: 3, length: 3 }],
  });
  const [boldEntity, mentionEntity] = formattedMessage.entities ?? [];
  if (
    boldEntity?.type !== 'bold' ||
    mentionEntity?.type !== 'text_mention' ||
    mentionEntity.user.first_name !== account.first_name
  ) {
    throw new Error('Expected the client to send and edit formatted text');
  }
  assertEqualsInFieldOrder(
    editedFormattedMessage.entities,
    [{ type: 'italic', offset: 3, length: 3 }],
    'Expected the client to send and edit formatted text',
  );

  const { result: photo } = await account.sendPhoto({
    to,
    photo: image,
    caption: 'Receipt',
    caption_entities: [{ type: 'bold', offset: 0, length: 7 }],
  });
  const { result: document } = await account.sendDocument({
    to,
    document: new TextEncoder().encode('notes'),
    file_name: 'notes.txt',
    reply_to_message_id: photo.message_id,
  });
  const { result: editedDocument } = await account.editMessageCaption({
    chat: to,
    message_id: document.message_id,
    caption: 'My notes',
    caption_entities: [{ type: 'underline', offset: 3, length: 5 }],
  });
  const downloadedPhoto = await session.downloadFile(photo.photo?.[0].file_unique_id ?? '');
  if (
    photo.caption !== 'Receipt' || photo.caption_entities?.[0].type !== 'bold' ||
    photo.photo?.[0].width !== 2 || editedDocument.caption_entities?.[0].type !== 'underline' ||
    document.document?.mime_type !== 'text/plain' ||
    document.reply_to_message?.photo?.[0].height !== 1 ||
    editedDocument.caption !== 'My notes' || editedDocument.edit_date === undefined ||
    downloadedPhoto.toBase64() !== image.toBase64()
  ) {
    throw new Error('Expected the client to send, edit, and download media');
  }

  const botReply = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/sendDocument`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: account.id,
        document: document.document?.file_id,
        caption: 'Back to you',
      }),
    },
  );
  const history = await account.getMessages({ chat: to });
  if (
    botReply.status !== 200 ||
    history.at(-1)?.document?.file_unique_id !== document.document?.file_unique_id ||
    history.at(-1)?.caption !== 'Back to you'
  ) {
    throw new Error('Expected the bot to resend the document by its file ID');
  }

  try {
    await account.sendPhoto({ to, photo: new TextEncoder().encode('not an image') });
  } catch (error) {
    if (error instanceof EmulationClientError && error.status === 400) {
      await session.end();
      return;
    }
    throw error;
  }
  throw new Error('Expected content that is not an image to be refused as a photo');
});

Deno.test('TypeScript client sends videos and voice notes that bots receive and send back', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const to = { type: 'private', botId: bot.id } as const;
  const content = new TextEncoder().encode('clip');

  const { result: video } = await account.sendVideo({
    to,
    video: content,
    file_name: 'clip.webm',
    duration: 4,
    width: 640,
    height: 360,
    caption: 'Clip',
  });
  const { result: supergroup } = await account.createSupergroup({ title: 'Team' });
  const { result: unnamedVideo } = await account.sendVideo({
    to: { type: 'supergroup', chatId: supergroup.id },
    video: content,
  });
  const { result: editedVideo } = await account.editMessageCaption({
    chat: to,
    message_id: video.message_id,
    caption: 'My clip',
  });
  const downloaded = await session.downloadFile(video.video?.file_unique_id ?? '');
  if (
    video.caption !== 'Clip' ||
    unnamedVideo.chat.id !== supergroup.id ||
    unnamedVideo.video?.mime_type !== 'video/mp4' ||
    unnamedVideo.video.duration !== 0 ||
    editedVideo.caption !== 'My clip' ||
    downloaded.toBase64() !== content.toBase64()
  ) {
    throw new Error(`Expected the client to send videos, received ${JSON.stringify(video)}`);
  }
  if (video.video === undefined) {
    throw new Error('Expected the message to carry its video');
  }
  assertEqualsInFieldOrder(video.video, {
    duration: 4,
    width: 640,
    height: 360,
    file_name: 'clip.webm',
    mime_type: 'video/webm',
    file_id: video.video.file_id,
    file_unique_id: video.video.file_unique_id,
    file_size: content.length,
  }, 'Expected the client to send videos');

  const botReply = await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/sendVideo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: account.id,
      video: video.video?.file_id,
      caption: 'Back to you',
      has_spoiler: true,
      start_timestamp: 2,
    }),
  });
  const history = await account.getMessages({ chat: to });
  const reply = history.at(-1);
  if (
    botReply.status !== 200 || reply?.video?.file_unique_id !== video.video?.file_unique_id ||
    reply?.video?.start_timestamp !== 2 || reply.has_media_spoiler !== true
  ) {
    throw new Error(`Expected the bot to send the video back, received ${JSON.stringify(reply)}`);
  }

  const { result: voice } = await account.sendVoice({
    to,
    voice: new TextEncoder().encode('recording'),
    duration: 5,
    caption: 'Memo',
    reply_to_message_id: video.message_id,
  });
  if (
    voice.caption !== 'Memo' ||
    voice.reply_to_message?.message_id !== video.message_id
  ) {
    throw new Error(`Expected the client to send a voice note, received ${JSON.stringify(voice)}`);
  }
  if (voice.voice === undefined) {
    throw new Error('Expected the message to carry its voice note');
  }
  assertEqualsInFieldOrder(voice.voice, {
    duration: 5,
    mime_type: 'audio/ogg',
    file_id: voice.voice.file_id,
    file_unique_id: voice.voice.file_unique_id,
    file_size: 9,
  }, 'Expected the client to send a voice note');
  const { result: m4aVoice } = await account.sendVoice({
    to,
    voice: new TextEncoder().encode('m4a recording'),
    mime_type: 'audio/mp4',
  });
  assertEquals(
    m4aVoice.voice?.mime_type,
    'audio/mp4',
    'Expected the client to send a voice note of the MIME type it names',
  );
  const botVoiceReply = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/sendVoice`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: account.id, voice: voice.voice?.file_id, caption: 'Noted' }),
    },
  );
  const voiceReply = (await account.getMessages({ chat: to })).at(-1);
  if (
    botVoiceReply.status !== 200 ||
    voiceReply?.voice?.file_unique_id !== voice.voice?.file_unique_id ||
    voiceReply?.voice?.duration !== 5 || voiceReply.caption !== 'Noted'
  ) {
    throw new Error(
      `Expected the bot to send the voice note back, received ${JSON.stringify(voiceReply)}`,
    );
  }

  try {
    await account.sendVideo({ to, video: new Uint8Array() });
  } catch (error) {
    if (error instanceof EmulationClientError && error.status === 400) {
      await session.end();
      return;
    }
    throw error;
  }
  throw new Error('Expected an empty video to be refused');
});

Deno.test("TypeScript client sends audio files and albums, and reads the bot's audio and results", async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Music Bot',
    username: 'music_bot',
    supports_inline_queries: true,
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const to = { type: 'private', botId: bot.id } as const;
  const track = new TextEncoder().encode('ID3 track');

  const { result: sent } = await account.sendAudio({
    to,
    audio: track,
    file_name: 'engines.m4a',
    duration: 215,
    performer: 'Ada',
    title: 'Engines',
    caption: 'Listen',
  });
  const { result: album } = await account.sendMediaGroup({
    to,
    media: [
      { audio: track, title: 'One', caption: 'Side A' },
      { audio: track, file_name: 'two.mp3', performer: 'Grace' },
    ],
  });
  const sentAudio: Audio | undefined = sent.audio;
  const downloaded = await session.downloadFile(sentAudio?.file_unique_id ?? '');
  if (
    sent.caption !== 'Listen' ||
    new TextDecoder().decode(downloaded) !== 'ID3 track' ||
    album[1]?.media_group_id === undefined ||
    album[1].media_group_id !== album[0]?.media_group_id
  ) {
    throw new Error(`Expected the client to send audio files, received ${JSON.stringify(sent)}`);
  }
  if (sentAudio === undefined) {
    throw new Error('Expected the message to carry its audio file');
  }
  assertEqualsInFieldOrder(sentAudio, {
    duration: 215,
    file_name: 'engines.m4a',
    mime_type: 'audio/mp4',
    title: 'Engines',
    performer: 'Ada',
    file_id: sentAudio.file_id,
    file_unique_id: sentAudio.file_unique_id,
    file_size: track.length,
  }, 'Expected the client to send audio files');
  assertEquals(album.map((message) => [message.audio?.title, message.audio?.performer]), [[
    'One',
    undefined,
  ], [undefined, 'Grace']], 'Expected the client to send audio files');

  // The bot sends a track back with a cover, which the client reads as Telegram shows it.
  const form = new FormData();
  form.append('chat_id', String(account.id));
  form.append('audio', sent.audio?.file_id ?? '');
  form.append('caption', 'Thanks');
  const botAudio = await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/sendAudio`, {
    method: 'POST',
    body: form,
  });
  const coverForm = new FormData();
  coverForm.append('chat_id', String(account.id));
  coverForm.append('title', 'Cover');
  coverForm.append('audio', new File([track], 'cover.mp3'));
  coverForm.append('thumbnail', new File([gifHeader(32, 32)], 'cover.gif'));
  const botCover = await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/sendAudio`, {
    method: 'POST',
    body: coverForm,
  });
  const [reply, cover] = (await account.getMessages({ chat: to })).slice(-2);
  if (
    botAudio.status !== 200 || reply?.audio?.file_unique_id !== sent.audio?.file_unique_id ||
    reply.audio?.title !== 'Engines' || reply.caption !== 'Thanks' || botCover.status !== 200 ||
    cover?.audio?.thumbnail?.width !== 32 || cover.audio.title !== 'Cover'
  ) {
    throw new Error(`Expected the bot's audio files, received ${JSON.stringify([reply, cover])}`);
  }

  // An inline audio result lists its title and performer.
  const { result: inlineQuery } = await account.sendInlineQuery({
    bot_id: bot.id,
    chat: to,
    query: 'music',
  });
  await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/answerInlineQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      inline_query_id: inlineQuery.id,
      results: [{
        type: 'audio',
        id: 'again',
        audio_file_id: reply?.audio?.file_id,
        title: 'Again',
        performer: 'Ada',
      }],
    }),
  });
  const answeredQuery = await account.getInlineQuery(inlineQuery.id);
  const { result: chosen } = await account.chooseInlineQueryResult({
    inline_query_id: inlineQuery.id,
    result_id: 'again',
  });
  if (
    chosen.audio?.file_unique_id !== sent.audio?.file_unique_id ||
    chosen.audio?.title !== 'Engines'
  ) {
    throw new Error(`Expected the inline audio result, received ${JSON.stringify(chosen)}`);
  }
  assertEqualsInFieldOrder(answeredQuery.answer?.results, [{
    type: 'audio',
    id: 'again',
    title: 'Again',
    description: 'Ada',
  }], 'Expected the inline audio result');
  await session.end();
});

/** The header of a GIF image, which is all the emulator reads of a thumbnail. */
function gifHeader(width: number, height: number): Uint8Array<ArrayBuffer> {
  const image = new Uint8Array(13);
  image.set(new TextEncoder().encode('GIF89a'));
  const view = new DataView(image.buffer);
  view.setUint16(6, width, true);
  view.setUint16(8, height, true);
  return image;
}

Deno.test('TypeScript client sends albums to private chats and supergroups', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const image = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 2, 0, 1, 0, 0, 0, 0]);

  const { result: greeting } = await account.sendMessage({
    to: { type: 'private', botId: bot.id },
    text: 'Hi',
  });
  const { result: privateAlbum } = await account.sendMediaGroup({
    to: { type: 'private', botId: bot.id },
    media: [
      {
        photo: image,
        caption: 'Front',
        caption_entities: [{ type: 'bold', offset: 0, length: 5 }],
      },
      { photo: image },
    ],
    reply_to_message_id: greeting.message_id,
  });
  const [front, back] = privateAlbum;
  if (
    privateAlbum.length !== 2 ||
    front.media_group_id === undefined ||
    back.media_group_id !== front.media_group_id ||
    !('photo' in front) ||
    !('photo' in back) ||
    front.caption !== 'Front' ||
    back.caption !== undefined ||
    back.reply_to_message?.message_id !== greeting.message_id
  ) {
    throw new Error(`Expected the private album, received ${JSON.stringify(privateAlbum)}`);
  }
  assertEqualsInFieldOrder(
    front.caption_entities,
    [{ type: 'bold', offset: 0, length: 5 }],
    'Expected the private album',
  );

  const { result: supergroup } = await account.createSupergroup({ title: 'Team' });
  const { result: mixedAlbum } = await account.sendMediaGroup({
    to: { type: 'supergroup', chatId: supergroup.id },
    media: [
      { photo: image },
      { video: new TextEncoder().encode('clip'), file_name: 'clip.mp4', duration: 3 },
    ],
  });
  const [mixedPhoto, mixedVideo] = mixedAlbum;
  if (
    mixedAlbum.length !== 2 || !('photo' in mixedPhoto) ||
    mixedPhoto.media_group_id === undefined ||
    mixedVideo.media_group_id !== mixedPhoto.media_group_id || mixedVideo.video?.duration !== 3
  ) {
    throw new Error(`Expected a photo and video album, received ${JSON.stringify(mixedAlbum)}`);
  }
  const { result: supergroupAlbum } = await account.sendMediaGroup({
    to: { type: 'supergroup', chatId: supergroup.id },
    media: [
      { document: new TextEncoder().encode('plan'), file_name: 'plan.txt' },
      { document: new TextEncoder().encode('notes'), file_name: 'notes.txt', caption: 'Notes' },
    ],
  });
  const history = await account.getMessages({
    chat: { type: 'supergroup', chatId: supergroup.id },
  });
  const [plan, notes] = supergroupAlbum;
  if (
    supergroupAlbum.length !== 2 ||
    plan.chat.id !== supergroup.id ||
    plan.media_group_id === undefined ||
    notes.media_group_id !== plan.media_group_id ||
    plan.media_group_id === front.media_group_id ||
    plan.document?.file_name !== 'plan.txt' ||
    notes.document?.file_name !== 'notes.txt' ||
    plan.caption !== undefined ||
    notes.caption !== 'Notes'
  ) {
    throw new Error(`Expected the supergroup album, received ${JSON.stringify(supergroupAlbum)}`);
  }
  assertEqualsInFieldOrder(history.slice(-2), supergroupAlbum, 'Expected the supergroup album');
  await session.end();
});

Deno.test('TypeScript client reads video and voice note blocks of rich messages', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Clip Bot',
    username: 'clip_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const to = { type: 'private', botId: bot.id } as const;
  await account.sendMessage({ to, text: 'Hello' });

  const form = new FormData();
  form.append('chat_id', String(account.id));
  form.append(
    'rich_message',
    JSON.stringify({
      blocks: [{
        type: 'collage',
        blocks: [
          {
            type: 'video',
            video: { type: 'video', media: 'attach://clip', thumbnail: 'attach://still' },
            caption: { text: 'Launch', credit: 'Ada' },
          },
          {
            type: 'voice_note',
            voice_note: { type: 'voice_note', media: 'attach://memo', duration: 3 },
            caption: { text: 'Memo' },
          },
        ],
      }],
    }),
  );
  form.append('clip', new File([new Uint8Array([0, 0, 0, 24])], 'launch.mp4'));
  form.append('still', new File([gifHeader(32, 18)], 'still.gif'));
  form.append('memo', new File(['OggS'], 'memo.ogg'));
  const sendResponse = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/sendRichMessage`,
    { method: 'POST', body: form },
  );
  const { result: sentMessage } = await sendResponse.json() as {
    result: { rich_message: unknown };
  };
  const shownMessage = (await account.getMessages({ chat: to })).at(-1);
  const [videoBlock, voiceNoteBlock] = shownMessage?.rich_message?.blocks[0]?.type === 'collage'
    ? shownMessage.rich_message.blocks[0].blocks
    : [];
  if (
    shownMessage?.rich_message === undefined ||
    videoBlock?.type !== 'video' ||
    videoBlock.video.thumbnail?.width !== 32 ||
    voiceNoteBlock?.type !== 'voice_note' ||
    voiceNoteBlock.voice_note.duration !== 3 ||
    richMessageToPlainText(shownMessage.rich_message) !== 'Launch\nAda\nMemo'
  ) {
    throw new Error(`Expected the client to read the blocks, got ${JSON.stringify(shownMessage)}`);
  }
  assertEqualsInFieldOrder(
    shownMessage.rich_message,
    sentMessage.rich_message,
    'Expected the client to read the blocks',
  );
});

Deno.test('TypeScript client reads rich messages and presses their buttons', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const to = { type: 'private', botId: bot.id } as const;
  await account.sendMessage({ to, text: 'Hello' });

  const sendResponse = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/sendRichMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: account.id,
        rich_message: {
          blocks: [
            { type: 'heading', text: 'Trip to @berlin_guide', size: 1 },
            { type: 'map', location: { latitude: 52.52, longitude: 13.405 }, zoom: 12 },
            {
              type: 'details',
              summary: 'Schedule',
              blocks: [{
                type: 'table',
                cells: [[{ text: 'Day 1', is_header: true }], [{ text: 'Museum', rowspan: 2 }]],
                is_striped: true,
              }],
              is_open: true,
            },
            {
              type: 'blockquote',
              blocks: [{ type: 'list', items: [{ blocks: [{ type: 'divider' }] }] }],
              credit: { type: 'date_time', text: 'Today', unix_time: 1_700_000_000 },
            },
            {
              type: 'pullquote',
              text: { type: 'mathematical_expression', expression: 'e^{i\\pi}' },
            },
            {
              type: 'buttons',
              buttons: [
                { text: 'Book', style: 'success', callback_data: 'book' },
                {
                  text: ['Share ', {
                    type: 'custom_emoji',
                    custom_emoji_id: '5',
                    alternative_text: '✈',
                  }],
                  switch_inline_query: 'trip',
                },
              ],
            },
          ],
        },
      }),
    },
  );
  const { result: sentMessage } = await sendResponse.json() as {
    result: { message_id: number; rich_message: unknown };
  };
  const history = await account.getMessages({ chat: to });
  const shownMessage = history.at(-1);
  if (
    shownMessage?.rich_message === undefined ||
    shownMessage.rich_message.blocks[0]?.type !== 'heading'
  ) {
    throw new Error('Expected the client to read the rich message the bot sent');
  }
  assertEqualsInFieldOrder(
    shownMessage.rich_message,
    sentMessage.rich_message,
    'Expected the client to read the rich message the bot sent',
  );

  const { result: callbackQuery } = await account.pressCallbackButton({
    chat: to,
    message_id: sentMessage.message_id,
    callback_data: 'book',
  });
  if (callbackQuery.callback_data !== 'book' || callbackQuery.status !== 'awaiting_answer') {
    throw new Error('Expected the client to press the rich message button');
  }

  const { result: pressedByLabel } = await account.pressButton({
    chat: to,
    message_id: sentMessage.message_id,
    button: { label: 'Book', within: 'Share ✈' },
    expired: true,
  });
  if (pressedByLabel.callback_data !== 'book' || pressedByLabel.status !== 'expired') {
    throw new Error('Expected the client to press the button selected by its label');
  }

  for (
    const [messageId, label, expectedError] of [
      [sentMessage.message_id, 'Share ✈', /is not a callback button/],
      [sentMessage.message_id + 1, 'Book', /is not in the account's history/],
    ] as const
  ) {
    try {
      await account.pressButton({ chat: to, message_id: messageId, button: { label } });
      throw new Error(`Expected pressing ${label} on message ${messageId} to fail`);
    } catch (error) {
      if (!(error instanceof ButtonSelectionError) || !expectedError.test(error.message)) {
        throw error;
      }
    }
  }
  await session.end();
});

Deno.test('TypeScript client votes in polls of private chats and supergroups', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const privateChat = { type: 'private', botId: bot.id } as const;
  await account.sendMessage({ to: privateChat, text: 'Hello' });
  const { result: supergroup } = await account.createSupergroup({ title: 'Team' });
  const groupChat = { type: 'supergroup', chatId: supergroup.id } as const;
  await account.addChatMember({ chat: groupChat, userId: bot.id });
  const sendPoll = async (chatId: number, parameters: Record<string, unknown> = {}) => {
    const response = await emulator.request(
      `/sessions/${session.id}/bot-api/bot${token}/sendPoll`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, question: 'Lunch?', ...parameters }),
      },
    );
    return (await response.json() as { result: { message_id: number } }).result.message_id;
  };

  const privatePollId = await sendPoll(account.id, { options: ['Pizza', 'Pasta'] });
  const { result: vote } = await account.answerPoll({
    chat: privateChat,
    message_id: privatePollId,
    option_ids: [1],
  });
  const readAnswer = await account.getPollAnswer({ chat: privateChat, message_id: privatePollId });
  if (vote.message.poll?.options[1].voter_count !== 1) {
    throw new Error(`Expected the client to vote in the poll, received ${JSON.stringify(vote)}`);
  }
  assertEquals(
    vote.poll_answer.option_persistent_ids,
    ['1'],
    'Expected the client to vote in the poll',
  );
  assertEqualsInFieldOrder(readAnswer, vote, 'Expected the client to vote in the poll');
  await account.retractPollAnswer({ chat: privateChat, message_id: privatePollId });
  const retracted = await account.getPollAnswer({ chat: privateChat, message_id: privatePollId });
  if (
    retracted.poll_answer.option_ids.length !== 0 ||
    retracted.message.poll?.total_voter_count !== 0
  ) {
    throw new Error('Expected the client to retract the vote');
  }

  const groupPollId = await sendPoll(supergroup.id, {
    options: ['Pizza', 'Pasta'],
    allows_revoting: false,
  });
  const { result: groupVote } = await account.answerPoll({
    chat: groupChat,
    message_id: groupPollId,
    option_ids: [0],
  });
  if (groupVote.message.chat.id !== supergroup.id || groupVote.message.poll?.allows_revoting) {
    throw new Error('Expected the client to read the supergroup poll message');
  }
  try {
    await account.answerPoll({ chat: groupChat, message_id: groupPollId, option_ids: [1] });
    throw new Error('Expected a changed answer of a poll without revoting to fail');
  } catch (error) {
    if (!(error instanceof EmulationClientError) || error.status !== 409) {
      throw error;
    }
  }

  const quizMessageId = await sendPoll(account.id, {
    options: ['Pizza', 'Pasta'],
    type: 'quiz',
    correct_option_ids: [0],
    explanation: 'Round',
    open_period: 60,
  });
  const quizMessage = (await account.getMessages({ chat: privateChat })).find(({ message_id }) =>
    message_id === quizMessageId
  );
  const pollId = quizMessage?.poll?.id;
  if (pollId === undefined) {
    throw new Error('Expected the quiz message to show the poll');
  }
  const { result: expired } = await session.expirePoll(pollId);
  if (
    quizMessage?.poll?.open_period !== 60 || quizMessage.poll.correct_option_id !== 0 ||
    !expired.is_closed || expired.explanation !== 'Round' || expired.open_period !== undefined
  ) {
    throw new Error(`Expected the client to expire the quiz, received ${JSON.stringify(expired)}`);
  }
  await session.end();
});

Deno.test('TypeScript client sends inline queries and results through an inline bot', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Cats Bot',
    username: 'cats_bot',
    supports_inline_queries: true,
    receives_chosen_inline_results: true,
    requests_inline_location: true,
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const { result: supergroup } = await account.createSupergroup({ title: 'Team' });

  const { result: inlineQuery } = await account.sendInlineQuery({
    bot_id: bot.id,
    chat: { type: 'supergroup', chatId: supergroup.id },
    query: 'cats',
    location: { latitude: 51.5, longitude: -0.12, horizontal_accuracy: 20 },
  });
  const answerResponse = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/answerInlineQuery`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        inline_query_id: inlineQuery.id,
        results: [{
          type: 'article',
          id: 'fact',
          title: 'Cat fact',
          input_message_content: { message_text: 'Cats sleep a lot' },
        }],
        button: { text: 'Open', web_app: { url: 'https://grammy.dev' } },
      }),
    },
  );
  const answeredQuery = await account.getInlineQuery(inlineQuery.id);
  const { result: message } = await account.chooseInlineQueryResult({
    inline_query_id: inlineQuery.id,
    result_id: 'fact',
  });
  if (
    bot.supports_inline_queries !== true ||
    inlineQuery.status !== 'awaiting_answer' ||
    answerResponse.status !== 200 ||
    answeredQuery.answer?.results[0]?.title !== 'Cat fact' ||
    answeredQuery.answer.button === undefined ||
    !('web_app' in answeredQuery.answer.button) ||
    message.text !== 'Cats sleep a lot' ||
    message.via_bot?.username !== 'cats_bot' ||
    message.chat.type !== 'supergroup'
  ) {
    throw new Error('Expected the client to send an inline query and its chosen result');
  }
  assertEqualsInFieldOrder(
    inlineQuery.location,
    { latitude: 51.5, longitude: -0.12, horizontal_accuracy: 20 },
    'Expected the client to send an inline query and its chosen result',
  );
  await session.end();
});

Deno.test('TypeScript client queues rate limit answers for a bot', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: createdBot } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });

  const { result: queued } = await session.queueRateLimitResponses({
    bot_id: createdBot.bot.id,
    method: 'getme',
    retry_after: 2,
  });
  const limitedResponse = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${createdBot.token}/getMe`,
  );
  const remaining = await session.getRateLimitResponses(createdBot.bot.id);
  if (
    limitedResponse.status !== 429 ||
    remaining.length !== 0
  ) {
    throw new Error('Expected the queued answer to limit the next getMe call');
  }
  assertEqualsInFieldOrder(
    queued,
    { method: 'getMe', retry_after: 2, remaining_count: 1 },
    'Expected the queued answer to limit the next getMe call',
  );
  await session.end();
});

Deno.test('TypeScript client reports HTTP failures with request details', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  await session.end();

  try {
    await session.createAccount({ first_name: 'Ada' });
  } catch (error) {
    if (
      error instanceof EmulationClientError &&
      error.method === 'POST' &&
      error.status === 404 &&
      error.url.endsWith(`/sessions/${session.id}/accounts`)
    ) {
      return;
    }
    throw error;
  }

  throw new Error('Expected a request for an ended session to fail');
});

Deno.test('TypeScript client rejects successful action and read responses that violate their contract, keeping status and raw body', async () => {
  const malformedActionBody = '{\n  "id": 1,\n  "botApiRoot": false\n}';
  const actionClient = new TelegramEmulationClient('http://emulator.example:9000', {
    fetch: () =>
      Promise.resolve(
        new Response(malformedActionBody, {
          status: 201,
          headers: { ...TEST_ACTION_RECEIPT_HEADERS, 'Content-Type': 'application/json' },
        }),
      ),
  });
  const actionError = await assertRejects(
    () => actionClient.createSession(),
    EmulationClientError,
    'does not match its contract',
  );
  assertEquals(
    [actionError.status, actionError.responseBody],
    [201, malformedActionBody],
    'Expected malformed action response to preserve status and raw body',
  );

  const malformedReadBody = '{\n  "messages": [{ "message_id": 0 }]\n}';
  const readClient = new TelegramEmulationClient('http://emulator.example:9000', {
    fetch: (input) => {
      const { pathname } = new URL(input instanceof Request ? input.url : input);
      const sessionId = TEST_ACTION_RECEIPT.sessionId;
      if (pathname === '/sessions') {
        return Promise.resolve(
          Response.json(
            {
              id: sessionId,
              botApiRoot: 'http://emulator.example:9000/bot-api/',
              uploadProfile: 'cloud',
            },
            {
              status: 201,
              headers: {
                ...TEST_SESSION_CREATION_RECEIPT_HEADERS,
                Location: `/sessions/${sessionId}`,
              },
            },
          ),
        );
      }
      if (pathname === `/sessions/${sessionId}/accounts`) {
        return Promise.resolve(
          Response.json(
            { account: { id: 1, is_bot: false, first_name: 'Ada' } },
            {
              status: 201,
              headers: {
                ...TEST_ACTION_RECEIPT_HEADERS,
                Location: `/sessions/${sessionId}/accounts/1`,
              },
            },
          ),
        );
      }
      return Promise.resolve(
        new Response(malformedReadBody, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    },
  });
  const { result: session } = await readClient.createSession();
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  const readError = await assertRejects(
    () => account.getMessages({ chat: { type: 'private', botId: 2 } }),
    EmulationClientError,
    'does not match its contract',
  );
  assertEquals(
    [readError.status, readError.responseBody],
    [200, malformedReadBody],
    'Expected malformed read response to preserve status and raw body',
  );
});

Deno.test('TypeScript client shares contacts and locations and answers their requests', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({
    first_name: 'Ada',
    phone_number: '15550100',
  });
  const { result: { account: stranger } } = await session.createAccount({ first_name: 'Linus' });
  const to = { type: 'private', botId: bot.id } as const;

  const { result: written } = await account.sendContact({
    to,
    contact: { phone_number: '+1 555 0199', first_name: 'Grace', vcard: 'BEGIN:VCARD\nEND:VCARD' },
  });
  const { result: own } = await account.shareOwnContact({
    to,
    reply_to_message_id: written.message_id,
  });
  if (own.reply_to_message?.contact?.first_name !== 'Grace') {
    throw new Error(
      `Expected the client to send contacts, received ${JSON.stringify([written, own])}`,
    );
  }
  assertEqualsInFieldOrder(written.contact, {
    phone_number: '+1 555 0199',
    first_name: 'Grace',
    vcard: 'BEGIN:VCARD\nEND:VCARD',
  }, 'Expected the client to send contacts');
  assertEqualsInFieldOrder(own.contact, {
    phone_number: '15550100',
    first_name: 'Ada',
    user_id: account.id,
  }, 'Expected the client to send contacts');

  const keyboard = await emulator.request(
    `/sessions/${session.id}/bot-api/bot${token}/sendMessage`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: account.id,
        text: 'Your number?',
        reply_markup: { keyboard: [[{ text: 'Share', request_contact: true }]] },
      }),
    },
  );
  const keyboardMessageId =
    (await keyboard.json() as { result: { message_id: number } }).result.message_id;
  const replyInterface = await account.getReplyInterface({ chat: to });
  const { result: shared } = await account.pressReplyKeyboardButton({ chat: to, text: 'Share' });
  if (
    shared.contact?.user_id !== account.id ||
    shared.reply_to_message?.message_id !== keyboardMessageId
  ) {
    throw new Error(
      `Expected the press to share the own contact, received ${JSON.stringify(shared)}`,
    );
  }
  assertEqualsInFieldOrder(replyInterface?.type === 'keyboard' ? replyInterface.keyboard : null, [[{
    text: 'Share',
    request_contact: true,
  }]], 'Expected the press to share the own contact');
  const history = await account.getMessages({ chat: to });
  if (history.at(-1)?.contact?.phone_number !== '15550100') {
    throw new Error('Expected the history to end with the shared contact');
  }

  const { result: location } = await account.sendLocation({
    to,
    location: { latitude: 51.5007, longitude: -0.1246, horizontal_accuracy: 7.5 },
  });
  await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: account.id,
      text: 'Where are you?',
      reply_markup: { keyboard: [[{ text: 'Here', request_location: true }]] },
    }),
  });
  const { result: pressedLocation } = await account.pressReplyKeyboardButton({
    chat: to,
    text: 'Here',
    location: { latitude: 48.8584, longitude: 2.2945 },
  });
  assertEqualsInFieldOrder(
    location.location,
    { latitude: 51.5007, longitude: -0.1246, horizontal_accuracy: 8 },
    'Expected the client to share locations',
  );
  assertEqualsInFieldOrder(
    pressedLocation.location,
    { latitude: 48.8584, longitude: 2.2945 },
    'Expected the client to share locations',
  );

  const { result: supergroup } = await account.createSupergroup({ title: 'Team' });
  const groupChat = { type: 'supergroup', chatId: supergroup.id } as const;
  await account.addChatMember({ chat: groupChat, userId: bot.id });
  for (const repliedMessageId of [own.message_id, location.message_id]) {
    await emulator.request(`/sessions/${session.id}/bot-api/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: supergroup.id,
        text: 'Shared with me',
        reply_parameters: { chat_id: account.id, message_id: repliedMessageId },
      }),
    });
  }
  const externalReplies = (await account.getMessages({ chat: groupChat }))
    .slice(-2)
    .map(({ external_reply }) => [external_reply?.contact?.user_id, external_reply?.location]);
  assertEqualsInFieldOrder(
    externalReplies,
    [[account.id, undefined], [undefined, location.location]],
    'Expected replies to show the contact and location',
  );

  try {
    await stranger.shareOwnContact({ to });
  } catch (error) {
    if (error instanceof EmulationClientError && error.status === 409) {
      return;
    }
    throw error;
  }
  throw new Error('Expected an account without a phone number to have no contact to share');
});

Deno.test('TypeScript client registers web resources that bots send files from', async () => {
  await using emulator = createTestInProcessEmulator();
  const { client, fetch } = emulator;
  const { result: session } = await client.createSession();
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Files',
    username: 'files_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  await account.sendMessage({ to: { type: 'private', botId: bot.id }, text: '/start' });
  const content = new TextEncoder().encode('PK\u0003\u0004');

  const { result: resource } = await session.registerWebResource({
    url: 'https://FILES.example.com/Archive.zip',
    content_type: 'application/zip',
    content,
  });
  const { result: missingResource } = await session.registerWebResource({
    url: 'files.example.com/missing',
    status: 404,
  });
  assertEqualsInFieldOrder(resource, {
    url: 'https://files.example.com/Archive.zip',
    status: 200,
    content_type: 'application/zip',
    content_length: content.length,
  }, 'Expected the registered resource in canonical URL form');
  assertEqualsInFieldOrder(missingResource, {
    url: 'http://files.example.com/missing',
    status: 404,
    content_length: 0,
  }, 'Expected an empty 404 resource in canonical URL form');

  const response = await fetch(`${session.botApiRoot}/bot${token}/sendDocument`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: account.id, document: resource.url }),
  });
  const sent = await response.json();
  const document = sent.result?.document;
  if (response.status !== 200 || document?.file_name !== 'Archive.zip') {
    throw new Error(`Expected the document sent by URL, received ${JSON.stringify(sent)}`);
  }
  const downloaded = await session.downloadFile(document.file_unique_id);
  if (downloaded.toBase64() !== content.toBase64()) {
    throw new Error('Expected the document to keep the content its URL served');
  }
  await session.end();
});
