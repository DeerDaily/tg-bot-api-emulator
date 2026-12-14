import { assertEquals } from '@std/assert';

import { assertEqualsInFieldOrder } from '../support/field_order_assertion.ts';
import { isBadRequestResponse } from '../support/http_response_guards.ts';
import { callBotApi } from '../support/bot_api_requests.ts';
import {
  createAccount,
  createBot,
  createPrivateConversationFixture,
  createSupergroupFixture,
} from '../support/http_fixtures.ts';
import { jsonRequest } from '../support/emulation_api.ts';

Deno.test('setMyCommands, getMyCommands, and deleteMyCommands follow Telegram checks', async () => {
  await using fixture = await createPrivateConversationFixture();
  const { api, sessionPath, botApiPath, createdBot, createdAccount, sendText } = fixture;
  const accountId = createdAccount.account.id;
  const expectBadRequest = async (
    methodName: string,
    parameters: Record<string, unknown>,
    expectedDescription: string,
  ) => {
    const { status, body } = await callBotApi(api, `${botApiPath}/${methodName}`, parameters);
    if (status !== 400 || !isBadRequestResponse(body) || body.description !== expectedDescription) {
      throw new Error(
        `Expected ${methodName} ${
          JSON.stringify(parameters)
        } to fail with ${expectedDescription}, received ${status} ${JSON.stringify(body)}`,
      );
    }
  };
  const getCommands = async (parameters: Record<string, unknown>) => {
    const { status, body } = await callBotApi(api, `${botApiPath}/getMyCommands`, parameters);
    if (status !== 200 || typeof body !== 'object' || body === null || !('result' in body)) {
      throw new Error(
        `Expected getMyCommands to succeed, received ${status} ${JSON.stringify(body)}`,
      );
    }
    return body.result;
  };

  const setResponse = await api.request(`${botApiPath}/setMyCommands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      commands: JSON.stringify([
        { command: ' /start\t', description: '  Start\tover  ' },
        { command: 'help', description: 'Show help', is_ephemeral: true },
      ]),
      language_code: 'en',
    }),
  });
  const setBody: unknown = await setResponse.json();
  if (setResponse.status !== 200) {
    throw new Error(`Expected setMyCommands to succeed, received ${JSON.stringify(setBody)}`);
  }
  assertEqualsInFieldOrder(
    setBody,
    { ok: true, result: true },
    'Expected setMyCommands to succeed',
  );
  const englishCommands = [
    { command: 'start', description: 'Start over' },
    { command: 'help', description: 'Show help', is_ephemeral: true },
  ];
  assertEqualsInFieldOrder(
    await getCommands({ language_code: 'en' }),
    englishCommands,
    'Expected getMyCommands to return exactly the list of its scope and language',
  );
  assertEquals(
    await getCommands({}),
    [],
    'Expected getMyCommands to return exactly the list of its scope and language',
  );

  // Seed a default list and verify every refusal leaves it unchanged.
  const keptCommands = [{ command: 'start', description: 'Go' }];
  assertEquals(
    (await callBotApi(api, `${botApiPath}/setMyCommands`, { commands: keptCommands })).status,
    200,
  );
  const commandRefusals: ReadonlyArray<readonly [unknown, string]> = [
    [[{ command: '\ud800', description: '' }], 'Bad Request: command must be encoded in UTF-8'],
    [
      [{ command: 'ok', description: '\ud800' }],
      'Bad Request: command description must be encoded in UTF-8',
    ],
    [[{ command: ' / ', description: 'Slash only' }], 'Bad Request: command must be non-empty'],
    [
      [{ command: 'c'.repeat(33), description: 'Go' }],
      'Bad Request: command length must not exceed 32',
    ],
    [
      [{ command: 'start', description: ' ' }],
      'Bad Request: command description must be non-empty',
    ],
    [
      [{ command: 'ok', description: 'd'.repeat(257) }],
      'Bad Request: command description length must not exceed 256',
    ],
    // Each command passes TDLib checks before the server checks count and characters.
    [
      [{ command: 'Start', description: 'Go' }, { command: '', description: 'Go' }],
      'Bad Request: command must be non-empty',
    ],
    [
      Array.from(
        { length: 101 },
        (_, index) => ({ command: `Command${index}`, description: 'Go' }),
      ),
      'Bad Request: BOT_COMMANDS_TOO_MUCH',
    ],
    [[{ command: 'start-over', description: 'Go' }], 'Bad Request: BOT_COMMAND_INVALID'],
    [[{ command: 'Start', description: 'Go' }], 'Bad Request: BOT_COMMAND_INVALID'],
  ];
  for (const [commands, expectedDescription] of commandRefusals) {
    await expectBadRequest('setMyCommands', { commands }, expectedDescription);
    assertEquals(
      await getCommands({}),
      keptCommands,
      `Expected refused setMyCommands (${expectedDescription}) to leave existing commands intact`,
    );
  }
  const maxBoundaryCommands = [{ command: 'c'.repeat(32), description: 'd'.repeat(256) }];
  assertEquals(
    (await callBotApi(api, `${botApiPath}/setMyCommands`, { commands: maxBoundaryCommands }))
      .status,
    200,
  );
  assertEquals(await getCommands({}), maxBoundaryCommands);
  assertEquals((await callBotApi(api, `${botApiPath}/deleteMyCommands`, {})).status, 200);
  assertEquals(await getCommands({}), []);

  // Scopes and languages are checked before commands, and getMyCommands rejects the same scopes.
  const emptyCommand = [{ command: '', description: '' }];
  const scopeAndLanguageCases: ReadonlyArray<
    readonly [Record<string, unknown>, string, boolean]
  > = [
    [
      { scope: { type: 'chat', chat_id: accountId }, language_code: 'english' },
      'Bad Request: chat not found',
      true,
    ],
    [{ scope: { type: 'chat', chat_id: -100 } }, 'Bad Request: chat not found', true],
    [{ language_code: 'english' }, 'Bad Request: invalid language code specified', true],
    [{ language_code: 'EN' }, 'Bad Request: invalid language code specified', true],
    [
      { scope: { type: 'all_group_chats' }, language_code: 'eng' },
      'Bad Request: invalid language code specified',
      true,
    ],
    [
      { scope: { type: 'all_private_chats' }, language_code: 'en' },
      'Bad Request: command must be non-empty',
      false,
    ],
  ];
  for (const [target, expectedDescription, getFailsToo] of scopeAndLanguageCases) {
    await expectBadRequest(
      'setMyCommands',
      { ...target, commands: emptyCommand },
      expectedDescription,
    );
    if (getFailsToo) {
      await expectBadRequest('getMyCommands', target, expectedDescription);
    }
  }
  await expectBadRequest(
    'deleteMyCommands',
    { scope: { type: 'everyone' } },
    "Bad Request: can't parse BotCommandScope: Unsupported type specified",
  );
  await expectBadRequest(
    'getMyCommands',
    { scope: [] },
    "Bad Request: can't parse BotCommandScope: BotCommandScope must be an Object",
  );
  await expectBadRequest(
    'getMyCommands',
    { scope: { type: 'chat_member', chat_id: accountId, user_id: 0 } },
    "Bad Request: can't parse BotCommandScope: Invalid user_id specified",
  );
  await expectBadRequest(
    'setMyCommands',
    { commands: [{ command: 'start' }] },
    'Bad Request: invalid setMyCommands parameters: commands[0].description',
  );
  // The official server reads commands before the scope, each refused as JSON it cannot parse.
  await expectBadRequest(
    'setMyCommands',
    { commands: 'not JSON', scope: 'not JSON' },
    "Bad Request: can't parse commands JSON object",
  );
  await expectBadRequest(
    'deleteMyCommands',
    { scope: '{"type": "default"' },
    "Bad Request: can't parse BotCommandScope JSON object",
  );

  // Each scope and language keeps its own list without fallback, and empty lists delete one slot.
  await callBotApi(api, `${botApiPath}/setMyCommands`, {
    commands: [{ command: 'private', description: 'Private' }],
    scope: { type: 'all_private_chats' },
  });
  assertEquals(
    [
      await getCommands({ scope: { type: 'all_private_chats' } }),
      await getCommands({ scope: { type: 'all_private_chats' }, language_code: 'en' }),
    ],
    [[{ command: 'private', description: 'Private' }], []],
  );
  assertEquals(
    (await callBotApi(api, `${botApiPath}/setMyCommands`, {
      commands: [],
      scope: { type: 'all_private_chats' },
    })).status,
    200,
  );
  assertEquals(await getCommands({ scope: { type: 'all_private_chats' } }), []);
  assertEquals(await getCommands({ language_code: 'en' }), englishCommands);

  await sendText('Hi');
  await expectBadRequest(
    'getMyCommands',
    { scope: { type: 'chat_administrators', chat_id: accountId } },
    "Bad Request: can't use specified scope in private chats",
  );
  await expectBadRequest(
    'setMyCommands',
    {
      scope: { type: 'chat_member', chat_id: accountId, user_id: accountId },
      commands: emptyCommand,
    },
    "Bad Request: can't use specified scope in private chats",
  );
  const chatScope = { type: 'chat', chat_id: accountId };
  const chatSetResult = await callBotApi(api, `${botApiPath}/setMyCommands`, {
    commands: [{ command: 'order', description: 'Order again' }],
    scope: chatScope,
  });
  if (chatSetResult.status !== 200) {
    throw new Error(
      `Expected chat commands to be set, received ${JSON.stringify(chatSetResult.body)}`,
    );
  }
  const commandsPath =
    `${sessionPath}/accounts/${accountId}/conversations/private/${createdBot.bot.id}/commands`;
  const chatCommandsBody: unknown = await (await api.request(commandsPath)).json();
  assertEqualsInFieldOrder(chatCommandsBody, {
    commands: [{ command: 'order', description: 'Order again', is_ephemeral: false }],
  }, "Expected the account to see its chat's commands");

  const deleteResult = await callBotApi(api, `${botApiPath}/deleteMyCommands`, {
    scope: chatScope,
  });
  const fallbackBody: unknown = await (await api.request(commandsPath)).json();
  if (deleteResult.status !== 200) {
    throw new Error(
      `Expected the chat's commands to be deleted, received ${JSON.stringify(fallbackBody)}`,
    );
  }
  assertEqualsInFieldOrder(
    fallbackBody,
    { commands: [] },
    "Expected the chat's commands to be deleted",
  );
  assertEquals(
    await getCommands({ scope: chatScope }),
    [],
    "Expected the chat's commands to be deleted",
  );
  const unknownBotResponse = await api.request(
    `${sessionPath}/accounts/${accountId}/conversations/private/999/commands`,
  );
  if (unknownBotResponse.status !== 404) {
    throw new Error(
      `Expected an unknown bot to be reported, received ${unknownBotResponse.status}`,
    );
  }
});

Deno.test('bots set and read their descriptions and short descriptions by language', async () => {
  await using fixture = await createPrivateConversationFixture();
  const { api, botApiPath } = fixture;
  const callBot = async (methodName: string, parameters: Record<string, unknown>) =>
    await callBotApi(api, `${botApiPath}/${methodName}`, parameters);
  const expectResult = async (
    methodName: string,
    parameters: Record<string, unknown>,
    expectedResult: unknown,
  ) => {
    const { status, body } = await callBot(methodName, parameters);
    if (status !== 200) {
      throw new Error(
        `Expected ${methodName} ${JSON.stringify(parameters)} to return ${
          JSON.stringify(expectedResult)
        }, received ${status} ${JSON.stringify(body)}`,
      );
    }
    assertEqualsInFieldOrder(
      body,
      { ok: true, result: expectedResult },
      `Expected ${methodName} ${JSON.stringify(parameters)} to return ${
        JSON.stringify(expectedResult)
      }`,
    );
  };

  await expectResult('getMyDescription', {}, { description: '' });
  await expectResult('setMyDescription', { description: ' Line\tone\r\nLine\u2028two ' }, true);
  await expectResult('setMyShortDescription', {
    short_description: 'Bestellt Pizza',
    language_code: 'de',
  }, true);
  await expectResult('getMyDescription', {}, { description: ' Line one\nLinetwo ' });
  await expectResult('getMyDescription', { language_code: 'de' }, { description: '' });
  await expectResult('getMyShortDescription', { language_code: 'de' }, {
    short_description: 'Bestellt Pizza',
  });
  await expectResult('getMyShortDescription', {}, { short_description: '' });

  // A missing text removes the text for the language, as an empty one does.
  await expectResult('setMyDescription', {}, true);
  await expectResult('getMyDescription', {}, { description: '' });

  // Refusals leave stored descriptions intact and check text encoding before language.
  await expectResult('setMyDescription', { description: 'Kept', language_code: 'de' }, true);
  const failures = [
    [
      'setMyDescription',
      { description: 'Hi', language_code: 'en-US' },
      'Bad Request: invalid language code specified',
    ],
    [
      'setMyDescription',
      { description: 'Hi', language_code: 'eng' },
      'Bad Request: invalid language code specified',
    ],
    [
      'getMyShortDescription',
      { language_code: 'EN' },
      'Bad Request: invalid language code specified',
    ],
    [
      'setMyShortDescription',
      { short_description: '\ud800', language_code: 'EN' },
      'Bad Request: strings must be encoded in UTF-8',
    ],
    [
      'setMyDescription',
      { description: 'Hi', short_description: 'Hi' },
      'Bad Request: invalid setMyDescription parameters: short_description',
    ],
  ] as const;
  for (const [methodName, parameters, expectedDescription] of failures) {
    const { status, body } = await callBot(methodName, parameters);
    if (status !== 400 || !isBadRequestResponse(body) || body.description !== expectedDescription) {
      throw new Error(
        `Expected ${methodName} ${
          JSON.stringify(parameters)
        } to fail with ${expectedDescription}, received ${status} ${JSON.stringify(body)}`,
      );
    }
    await expectResult('getMyDescription', { language_code: 'de' }, { description: 'Kept' });
  }
});

Deno.test('bots set and read the administrator rights they ask for by default', async () => {
  await using fixture = await createPrivateConversationFixture();
  const { api, botApiPath } = fixture;
  const callBot = async (methodName: string, parameters: Record<string, unknown>) =>
    await callBotApi(api, `${botApiPath}/${methodName}`, parameters);
  const noGroupRights = {
    can_manage_chat: false,
    can_change_info: false,
    can_delete_messages: false,
    can_invite_users: false,
    can_restrict_members: false,
    can_pin_messages: false,
    can_manage_topics: false,
    can_promote_members: false,
    can_manage_video_chats: false,
    can_post_stories: false,
    can_edit_stories: false,
    can_delete_stories: false,
    can_manage_tags: false,
    can_send_welcome_messages: false,
    is_anonymous: false,
  };
  const noChannelRights = {
    can_manage_chat: false,
    can_change_info: false,
    can_post_messages: false,
    can_edit_messages: false,
    can_delete_messages: false,
    can_invite_users: false,
    can_restrict_members: false,
    can_promote_members: false,
    can_manage_video_chats: false,
    can_post_stories: false,
    can_edit_stories: false,
    can_delete_stories: false,
    can_manage_direct_messages: false,
    can_send_welcome_messages: false,
    is_anonymous: false,
  };
  const expectResult = async (
    methodName: string,
    parameters: Record<string, unknown>,
    expectedResult: unknown,
  ) => {
    const { status, body } = await callBot(methodName, parameters);
    if (status !== 200) {
      throw new Error(
        `Expected ${methodName} ${JSON.stringify(parameters)} to return ${
          JSON.stringify(expectedResult)
        }, received ${status} ${JSON.stringify(body)}`,
      );
    }
    assertEqualsInFieldOrder(
      body,
      { ok: true, result: expectedResult },
      `Expected ${methodName} ${JSON.stringify(parameters)} to return ${
        JSON.stringify(expectedResult)
      }`,
    );
  };

  await expectResult('getMyDefaultAdministratorRights', {}, noGroupRights);
  await expectResult('setMyDefaultAdministratorRights', {
    rights: { can_delete_messages: true, can_post_messages: true, is_anonymous: true },
  }, true);
  await expectResult('setMyDefaultAdministratorRights', {
    rights: { can_post_messages: true, is_anonymous: true },
    for_channels: true,
  }, true);
  await expectResult('getMyDefaultAdministratorRights', {}, {
    ...noGroupRights,
    can_manage_chat: true,
    can_delete_messages: true,
    is_anonymous: true,
  });
  await expectResult('getMyDefaultAdministratorRights', { for_channels: true }, {
    ...noChannelRights,
    can_manage_chat: true,
    can_post_messages: true,
  });

  // Missing rights remove the group defaults and leave the channel defaults.
  await expectResult('setMyDefaultAdministratorRights', {}, true);
  await expectResult('getMyDefaultAdministratorRights', { for_channels: false }, noGroupRights);
  await expectResult('getMyDefaultAdministratorRights', { for_channels: true }, {
    ...noChannelRights,
    can_manage_chat: true,
    can_post_messages: true,
  });

  // TDLib drops channel-only rights for groups, group-only and anonymity for channels, and adds can_manage_chat.
  const normalizationCases: ReadonlyArray<
    readonly [boolean, Record<string, boolean>, Record<string, boolean>]
  > = [
    [false, { can_post_messages: true, can_manage_direct_messages: true }, noGroupRights],
    [false, { is_anonymous: true }, {
      ...noGroupRights,
      is_anonymous: true,
      can_manage_chat: true,
    }],
    [
      false,
      { can_pin_messages: true, can_manage_tags: true },
      { ...noGroupRights, can_pin_messages: true, can_manage_tags: true, can_manage_chat: true },
    ],
    [
      true,
      {
        can_pin_messages: true,
        can_manage_topics: true,
        can_manage_tags: true,
        is_anonymous: true,
      },
      noChannelRights,
    ],
    [
      true,
      { can_post_messages: true, can_restrict_members: true },
      {
        ...noChannelRights,
        can_post_messages: true,
        can_restrict_members: true,
        can_manage_chat: true,
      },
    ],
  ];
  for (const [forChannels, rights, expected] of normalizationCases) {
    await expectResult('setMyDefaultAdministratorRights', {
      rights,
      for_channels: forChannels,
    }, true);
    await expectResult('getMyDefaultAdministratorRights', { for_channels: forChannels }, expected);
  }

  const failures = [
    [{ rights: 'not json' }, "Bad Request: can't parse ChatAdministratorRights JSON object"],
    [
      { rights: [] },
      "Bad Request: can't parse ChatAdministratorRights: ChatAdministratorRights must be an Object",
    ],
    [
      { rights: { can_manage_chat: true, can_invite_users: 'true' } },
      'Bad Request: can\'t parse ChatAdministratorRights: Field "can_invite_users" must be of type Boolean',
    ],
    [
      { rights: { can_fly: true } },
      'Bad Request: invalid setMyDefaultAdministratorRights parameters',
    ],
  ] as const;
  for (const [parameters, expectedDescription] of failures) {
    const { status, body } = await callBot('setMyDefaultAdministratorRights', parameters);
    if (status !== 400 || !isBadRequestResponse(body) || body.description !== expectedDescription) {
      throw new Error(
        `Expected ${
          JSON.stringify(parameters)
        } to fail with ${expectedDescription}, received ${status} ${JSON.stringify(body)}`,
      );
    }
  }
});

Deno.test('bots choose the menu button accounts see in their private chats', async () => {
  await using fixture = await createPrivateConversationFixture();
  const { api, sessionPath, botApiPath, createdBot, createdAccount } = fixture;
  const accountId = createdAccount.account.id;
  const callBot = async (methodName: string, parameters: Record<string, unknown>) =>
    await callBotApi(api, `${botApiPath}/${methodName}`, parameters);
  const expectResult = async (
    methodName: string,
    parameters: Record<string, unknown>,
    expectedResult: unknown,
  ) => {
    const { status, body } = await callBot(methodName, parameters);
    if (status !== 200) {
      throw new Error(
        `Expected ${methodName} ${JSON.stringify(parameters)} to return ${
          JSON.stringify(expectedResult)
        }, received ${status} ${JSON.stringify(body)}`,
      );
    }
    assertEqualsInFieldOrder(
      body,
      { ok: true, result: expectedResult },
      `Expected ${methodName} ${JSON.stringify(parameters)} to return ${
        JSON.stringify(expectedResult)
      }`,
    );
  };
  const accountMenuButton = async () => {
    const response = await api.request(
      `${sessionPath}/accounts/${accountId}/conversations/private/${createdBot.bot.id}/menu-button`,
    );
    return await response.json();
  };
  const shopButton = {
    type: 'web_app',
    text: 'Open shop',
    web_app: { url: 'https://shop.example/' },
  };
  const otherAccount = await createAccount(api, sessionPath, 'Grace');

  await expectResult('getChatMenuButton', {}, { type: 'default' });
  await expectResult('setChatMenuButton', { menu_button: { type: 'commands' } }, true);
  await expectResult('setChatMenuButton', {
    chat_id: accountId,
    menu_button: {
      type: 'web_app',
      text: 'Open\tshop\r',
      web_app: { url: 'HTTPS://Shop.Example' },
    },
  }, true);
  await expectResult('getChatMenuButton', {}, { type: 'commands' });
  await expectResult('getChatMenuButton', { chat_id: accountId }, shopButton);
  await expectResult('getChatMenuButton', { chat_id: otherAccount.id }, { type: 'commands' });
  assertEqualsInFieldOrder(
    await accountMenuButton(),
    { menu_button: shopButton },
    'Expected the account to see the menu button chosen for its chat',
  );

  // A missing button is the default one, which removes the chat's own choice.
  await expectResult('setChatMenuButton', { chat_id: accountId }, true);
  await expectResult('getChatMenuButton', { chat_id: accountId }, { type: 'commands' });
  assertEqualsInFieldOrder(
    await accountMenuButton(),
    { menu_button: { type: 'commands' } },
    'Expected the account to see the menu button for all chats',
  );

  const failures = [
    [
      'setChatMenuButton',
      { menu_button: 'not json' },
      "Bad Request: can't parse menu button JSON object",
    ],
    [
      'setChatMenuButton',
      { menu_button: [] },
      "Bad Request: can't parse menu button: MenuButton must be an Object",
    ],
    [
      'setChatMenuButton',
      { menu_button: {} },
      'Bad Request: can\'t parse menu button: Can\'t find field "type"',
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'mini_app' } },
      "Bad Request: can't parse menu button: MenuButton has unsupported type",
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'web_app', web_app: { url: 'https://shop.example' } } },
      'Bad Request: can\'t parse menu button: Can\'t find field "text"',
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'web_app', text: 'Shop' } },
      'Bad Request: can\'t parse menu button: Can\'t find field "web_app"',
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'web_app', text: 'Shop', web_app: {} } },
      'Bad Request: can\'t parse menu button: Can\'t find field "url"',
    ],
    ['setChatMenuButton', {
      menu_button: { type: 'web_app', text: 'Shop', web_app: 'https://shop.example' },
    }, 'Bad Request: can\'t parse menu button: Field "web_app" must be of type Object'],
    ['setChatMenuButton', {
      menu_button: { type: 'web_app', text: '', web_app: { url: 'https://shop.example' } },
    }, 'Bad Request: menu button text must be non-empty'],
    ['setChatMenuButton', {
      menu_button: { type: 'web_app', text: '\ud800', web_app: { url: 'x' } },
    }, 'Bad Request: menu button text must be encoded in UTF-8'],
    ['setChatMenuButton', {
      menu_button: { type: 'web_app', text: 'Shop', web_app: { url: '\ud800' } },
    }, 'Bad Request: menu button URL must be encoded in UTF-8'],
    [
      'setChatMenuButton',
      { menu_button: { type: 'web_app', text: 'Shop', web_app: { url: 'http://shop.example' } } },
      "Bad Request: menu button Web App URL 'http://shop.example' is invalid: Only HTTPS links are allowed",
    ],
    [
      'setChatMenuButton',
      {
        menu_button: {
          type: 'web_app',
          text: 'Shop',
          web_app: { url: 'tg://resolve?domain=shop' },
        },
      },
      "Bad Request: menu button Web App URL 'tg://resolve?domain=shop' is invalid: Only HTTPS links are allowed",
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'web_app', text: 'Shop', web_app: { url: 'https://localhost' } } },
      "Bad Request: menu button Web App URL 'https://localhost' is invalid: Wrong HTTP URL",
    ],
    [
      'setChatMenuButton',
      { menu_button: { type: 'commands', text: 'Menu' } },
      'Bad Request: invalid setChatMenuButton parameters',
    ],
    // The button is read before the chat.
    [
      'setChatMenuButton',
      { chat_id: -1, menu_button: { type: 'mini_app' } },
      "Bad Request: can't parse menu button: MenuButton has unsupported type",
    ],
    ['setChatMenuButton', { chat_id: -1 }, 'Bad Request: invalid chat_id specified'],
    [
      'setChatMenuButton',
      {
        chat_id: createdBot.bot.id,
        menu_button: { type: 'web_app', text: '', web_app: { url: 'x' } },
      },
      'Bad Request: user not found',
    ],
    ['getChatMenuButton', { chat_id: createdBot.bot.id }, 'Bad Request: user not found'],
    ['getChatMenuButton', { chat_id: accountId + 100 }, 'Bad Request: user not found'],
    [
      'getChatMenuButton',
      { chat_id: 'Ada' },
      'Bad Request: invalid getChatMenuButton parameters: chat_id',
    ],
  ] as const;
  for (const [methodName, parameters, expectedDescription] of failures) {
    const { status, body } = await callBot(methodName, parameters);
    if (status !== 400 || !isBadRequestResponse(body) || body.description !== expectedDescription) {
      throw new Error(
        `Expected ${methodName} ${
          JSON.stringify(parameters)
        } to fail with ${expectedDescription}, received ${status} ${JSON.stringify(body)}`,
      );
    }
    await expectResult('getChatMenuButton', {}, { type: 'commands' });
  }

  // TDLib reads a Web App button without text whose URL is "default" as the default button.
  await expectResult('setChatMenuButton', {
    menu_button: { type: 'web_app', text: '', web_app: { url: 'default' } },
  }, true);
  await expectResult('getChatMenuButton', {}, { type: 'default' });
});

Deno.test('bots set supergroup command scopes that members see in their menus', async () => {
  await using fixture = await createSupergroupFixture();
  const { api, sessionPath, owner, member, bot, readerBot, supergroup, supergroupPath } = fixture;
  const setCommands = (botApiPath: string, command: string, scope: Record<string, unknown>) =>
    callBotApi(api, `${botApiPath}/setMyCommands`, {
      commands: [{ command, description: command }],
      scope,
    });

  for (
    const [command, scope] of [
      ['everyone', { type: 'chat', chat_id: supergroup.id }],
      ['moderate', { type: 'chat_administrators', chat_id: supergroup.id }],
      ['mine', { type: 'chat_member', chat_id: supergroup.id, user_id: member.id }],
    ] as const
  ) {
    const { status, body } = await setCommands(bot.botApiPath, command, scope);
    if (status !== 200) {
      throw new Error(
        `Expected ${scope.type} commands to be set, received ${JSON.stringify(body)}`,
      );
    }
  }
  const menuOf = async (accountId: number) => {
    const response = await api.request(`${supergroupPath(accountId)}/commands`);
    const body: unknown = response.status === 200 ? await response.json() : undefined;
    return { status: response.status, body };
  };
  const expectedMenu = (command: string) => ({
    bot_commands: [{
      bot_id: bot.bot.id,
      commands: [{ command, description: command, is_ephemeral: false }],
    }],
  });
  const ownerMenu = await menuOf(owner.id);
  const memberMenu = await menuOf(member.id);
  assertEqualsInFieldOrder(
    ownerMenu.body,
    expectedMenu('moderate'),
    'Expected each member to see its own menu',
  );
  assertEqualsInFieldOrder(
    memberMenu.body,
    expectedMenu('mine'),
    'Expected each member to see its own menu',
  );

  const leaveResult = await callBotApi(api, `${readerBot.botApiPath}/leaveChat`, {
    chat_id: supergroup.id,
  });
  const leftBotResult = await setCommands(readerBot.botApiPath, 'read', {
    type: 'chat',
    chat_id: supergroup.id,
  });
  if (
    leaveResult.status !== 200 ||
    leftBotResult.status !== 403
  ) {
    throw new Error(
      `Expected a bot that left to be turned away, received ${JSON.stringify(leftBotResult)}`,
    );
  }
  assertEqualsInFieldOrder(leftBotResult.body, {
    ok: false,
    error_code: 403,
    description: 'Forbidden: bot is not a member of the supergroup chat',
  }, 'Expected a bot that left to be turned away');

  const stranger = await createAccount(api, sessionPath, 'Linus');
  if ((await menuOf(stranger.id)).status !== 403) {
    throw new Error('Expected a non-member to be forbidden from the supergroup menu');
  }
  const missingChat = await api.request(
    `${sessionPath}/accounts/${stranger.id}/conversations/supergroup/-1000000000999/commands`,
  );
  assertEquals(missingChat.status, 404);
});

Deno.test('private and supergroup command menus resolve scope and language fallbacks in Telegram order', async () => {
  await using fixture = await createSupergroupFixture();
  const { api, sessionPath, owner, bot, supergroup, supergroupPath } = fixture;
  const germanAccount = await createAccount(api, sessionPath, 'Emmy', { language_code: 'de-DE' });
  const adminAccount = await createAccount(api, sessionPath, 'Linus');
  const bannedBot = await createBot(api, sessionPath, 'banned_bot');
  const strangeBot = await createBot(api, sessionPath, 'strange_bot');
  for (const accountId of [owner.id, germanAccount.id]) {
    const started = await api.request(
      `${sessionPath}/accounts/${accountId}/messages`,
      jsonRequest('POST', { to: { type: 'private', botId: bot.bot.id }, text: '/start' }),
    );
    assertEquals(started.status, 201);
  }
  for (const memberId of [germanAccount.id, adminAccount.id, bannedBot.bot.id]) {
    assertEquals(
      (await api.request(`${supergroupPath(owner.id)}/members/${memberId}`, { method: 'PUT' }))
        .status,
      204,
    );
  }
  assertEquals(
    (await api.request(
      `${supergroupPath(owner.id)}/administrators/${adminAccount.id}`,
      jsonRequest('PUT', { can_manage_chat: true }),
    )).status,
    204,
  );
  // A restricted member is still a regular member for command scope lookup.
  assertEquals(
    (await api.request(
      `${supergroupPath(owner.id)}/restrictions/${germanAccount.id}`,
      jsonRequest('PUT', { permissions: { can_send_messages: true } }),
    )).status,
    204,
  );
  assertEquals(
    (await api.request(
      `${supergroupPath(owner.id)}/members/${bannedBot.bot.id}`,
      { method: 'DELETE' },
    )).status,
    204,
  );

  const set = async (
    scope: Record<string, unknown>,
    languageCode: string,
    command: string,
    botApiPath = bot.botApiPath,
  ) =>
    await callBotApi(api, `${botApiPath}/setMyCommands`, {
      commands: [{ command, description: command }],
      scope,
      ...(languageCode === '' ? {} : { language_code: languageCode }),
    });
  const privateSeen = async (accountId: number) => {
    const res = await api.request(
      `${sessionPath}/accounts/${accountId}/conversations/private/${bot.bot.id}/commands`,
    );
    assertEquals(res.status, 200);
    return ((await res.json()) as { commands: Array<{ command: string }> }).commands.map(
      ({ command }) => command,
    ).join();
  };
  const groupSeen = async (accountId: number) => {
    const res = await api.request(`${supergroupPath(accountId)}/commands`);
    assertEquals(res.status, 200);
    return ((await res.json()) as {
      bot_commands: Array<{ bot_id: number; commands: Array<{ command: string }> }>;
    }).bot_commands.map(({ bot_id, commands }) =>
      `${bot_id === bot.bot.id ? 'bot' : bot_id}:${commands.map(({ command }) => command)}`
    ).join();
  };

  assertEquals([await privateSeen(owner.id), await privateSeen(germanAccount.id)], ['', '']);
  assertEquals(
    [
      await groupSeen(owner.id),
      await groupSeen(germanAccount.id),
      await groupSeen(adminAccount.id),
    ],
    ['', '', ''],
  );

  assertEquals((await set({ type: 'all_private_chats' }, '', 'private')).status, 200);
  assertEquals((await set({ type: 'default' }, '', 'default')).status, 200);
  assertEquals((await set({ type: 'default' }, 'de', 'default_de')).status, 200);
  assertEquals(
    [await privateSeen(owner.id), await privateSeen(germanAccount.id)],
    ['private', 'private'],
  );
  // Private-only commands must never leak into supergroups before default scopes.
  assertEquals(
    [
      await groupSeen(owner.id),
      await groupSeen(germanAccount.id),
      await groupSeen(adminAccount.id),
    ],
    ['bot:default', 'bot:default_de', 'bot:default'],
  );
  // Delete all_private_chats to verify private default + language preference cleanly, then restore.
  assertEquals(
    (await callBotApi(api, `${bot.botApiPath}/deleteMyCommands`, {
      scope: { type: 'all_private_chats' },
    })).status,
    200,
  );
  assertEquals(
    [await privateSeen(owner.id), await privateSeen(germanAccount.id)],
    ['default', 'default_de'],
  );

  assertEquals((await set({ type: 'all_group_chats' }, '', 'groups')).status, 200);
  assertEquals((await set({ type: 'all_chat_administrators' }, '', 'admins')).status, 200);
  assertEquals((await set({ type: 'all_private_chats' }, '', 'private')).status, 200);
  assertEquals(
    [await privateSeen(owner.id), await privateSeen(germanAccount.id)],
    ['private', 'private'],
  );
  assertEquals(
    [
      await groupSeen(owner.id),
      await groupSeen(germanAccount.id),
      await groupSeen(adminAccount.id),
    ],
    ['bot:admins', 'bot:groups', 'bot:admins'],
  );

  assertEquals((await set({ type: 'chat', chat_id: germanAccount.id }, '', 'chat')).status, 200);
  assertEquals(
    [await privateSeen(owner.id), await privateSeen(germanAccount.id)],
    ['private', 'chat'],
  );
  assertEquals((await set({ type: 'chat', chat_id: supergroup.id }, '', 'group_chat')).status, 200);
  assertEquals(
    [
      await groupSeen(owner.id),
      await groupSeen(germanAccount.id),
      await groupSeen(adminAccount.id),
    ],
    ['bot:group_chat', 'bot:group_chat', 'bot:group_chat'],
  );
  assertEquals(
    (await set({ type: 'chat_administrators', chat_id: supergroup.id }, '', 'chat_admins')).status,
    200,
  );
  assertEquals(
    (await set(
      { type: 'chat_member', chat_id: supergroup.id, user_id: germanAccount.id },
      '',
      'just_you',
    )).status,
    200,
  );
  assertEquals(
    [
      await groupSeen(owner.id),
      await groupSeen(germanAccount.id),
      await groupSeen(adminAccount.id),
    ],
    ['bot:chat_admins', 'bot:just_you', 'bot:chat_admins'],
  );

  // A banned bot gets 403 bot was kicked, and a bot that never joined gets 400 chat not found.
  const kicked = await set(
    { type: 'chat_administrators', chat_id: supergroup.id },
    '',
    'start',
    bannedBot.botApiPath,
  );
  const strangerScope = await set(
    { type: 'chat_member', chat_id: supergroup.id, user_id: owner.id },
    '',
    'start',
    strangeBot.botApiPath,
  );
  assertEquals(
    [
      [kicked.status, (kicked.body as { description?: string }).description],
      [strangerScope.status, (strangerScope.body as { description?: string }).description],
    ],
    [
      [403, 'Forbidden: bot was kicked from the supergroup chat'],
      [400, 'Bad Request: chat not found'],
    ],
  );
});

Deno.test('empty commands and scope are read as no commands and the default scope', async () => {
  await using fixture = await createPrivateConversationFixture();
  const { api, botApiPath } = fixture;
  const call = async (methodName: string, parameters: Record<string, string>) => {
    const { status, body } = await callBotApi(api, `${botApiPath}/${methodName}`, parameters);
    return [status, body];
  };
  const commands = [{ command: 'start', description: 'Start over' }];

  assertEquals(
    [
      await call('setMyCommands', { commands: JSON.stringify(commands) }),
      await call('getMyCommands', { scope: '' }),
      await call('setMyCommands', { commands: '', scope: '' }),
      await call('getMyCommands', {}),
    ],
    [
      [200, { ok: true, result: true }],
      [200, { ok: true, result: commands }],
      [200, { ok: true, result: true }],
      [200, { ok: true, result: [] }],
    ],
    'Expected empty text to be read as the official server reads it, not as JSON',
  );
});
