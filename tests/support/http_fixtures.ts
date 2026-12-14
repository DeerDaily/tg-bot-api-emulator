/**
 * Builders of the sessions, bots, accounts and supergroups that HTTP tests start from. Each one
 * sets up its state through the control API of a fresh in-process emulation API, so that every
 * test exercises the same routes a client would. A fixture that creates an emulator owns it:
 * disposing of the fixture, as `await using` does, disposes of the emulator.
 */
import {
  getPrivateMessageHistoryContract,
  getSupergroupMessageHistoryContract,
} from '../../src/api/contracts/account_messages.ts';
import type {
  CreateVirtualAccountInput,
  CreateVirtualBotInput,
  MessageIn,
  MessageTarget,
  RegisterWebResourceInput,
  VirtualAccountClient,
  VirtualAccountProfile,
} from '../../clients/typescript/mod.ts';
import { createUpdateReader, withoutUpdateIds } from './bot_api_requests.ts';
import {
  createTestInProcessEmulator,
  createTestSession,
  type EmulationApi,
  jsonRequest,
  type SessionSettings,
  type TestEmulatorOptions,
} from './emulation_api.ts';
import {
  isCreatedAccountResponse,
  isCreatedBotResponse,
  isSentMessageResponse,
} from './http_response_guards.ts';

/**
 * Creates a session holding a bot and an account that can message it, on an emulator built with
 * `emulatorOptions`.
 */
export async function createPrivateConversationFixture(
  sessionSettings?: SessionSettings,
  emulatorOptions?: TestEmulatorOptions,
) {
  await using disposalOnFailure = new AsyncDisposableStack();
  const { api, sessionPath } = disposalOnFailure.use(
    await createTestSession(sessionSettings, emulatorOptions),
  );
  const { botApiPath, ...createdBot } = await createBot(api, sessionPath, 'test_bot');
  const createdAccount = { account: await createAccount(api, sessionPath, 'Ada') };

  const sendText = async (text: string) => {
    const response = await api.request(
      `${sessionPath}/accounts/${createdAccount.account.id}/messages`,
      jsonRequest('POST', { to: { type: 'private', botId: createdBot.bot.id }, text }),
    );
    if (response.status !== 201) {
      throw new Error(`Expected "${text}" to be accepted, received ${response.status}`);
    }
  };

  const emulatorDisposal = disposalOnFailure.move();
  return {
    api,
    sessionPath,
    botApiPath,
    createdBot,
    createdAccount,
    sendText,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}

/**
 * Creates a session with a supergroup that its owner, Ada, created, and to which Ada added Grace,
 * a bot in privacy mode, and a bot that reads all group messages, on an emulator built with
 * `emulatorOptions`.
 */
export async function createSupergroupFixture(emulatorOptions?: TestEmulatorOptions) {
  await using disposalOnFailure = new AsyncDisposableStack();
  const { api, sessionPath } = disposalOnFailure.use(
    await createTestSession(undefined, emulatorOptions),
  );
  const owner = await createAccount(api, sessionPath, 'Ada');
  const member = await createAccount(api, sessionPath, 'Grace');
  const bot = await createBot(api, sessionPath, 'test_bot');
  const readerBot = await createBot(api, sessionPath, 'reader_bot', {
    can_read_all_group_messages: true,
  });

  const createResponse = await api.request(
    `${sessionPath}/accounts/${owner.id}/supergroups`,
    jsonRequest('POST', { title: 'Team' }),
  );
  if (createResponse.status !== 201) {
    throw new Error(`Expected the supergroup to be created, received ${createResponse.status}`);
  }
  const { supergroup } = await createResponse.json() as {
    supergroup: { id: number; type: string; title: string };
  };
  const supergroupPath = (accountId: number) =>
    `${sessionPath}/accounts/${accountId}/conversations/supergroup/${supergroup.id}`;
  for (const userId of [member.id, bot.bot.id, readerBot.bot.id]) {
    const response = await api.request(`${supergroupPath(owner.id)}/members/${userId}`, {
      method: 'PUT',
    });
    if (response.status !== 204) {
      throw new Error(`Expected member ${userId} to be added, received ${response.status}`);
    }
  }

  const sendSupergroupText = async (accountId: number, text: string, replyToMessageId?: number) => {
    const response = await api.request(
      `${sessionPath}/accounts/${accountId}/messages`,
      jsonRequest('POST', {
        to: { type: 'supergroup', chatId: supergroup.id },
        text,
        ...(replyToMessageId === undefined ? {} : { reply_to_message_id: replyToMessageId }),
      }),
    );
    const body: unknown = await response.json();
    if (response.status !== 201 || !isSentMessageResponse(body)) {
      throw new Error(`Expected "${text}" to be accepted, received ${response.status}`);
    }
    return body.message;
  };

  const emulatorDisposal = disposalOnFailure.move();
  return {
    api,
    sessionPath,
    owner,
    member,
    bot,
    readerBot,
    supergroup,
    supergroupPath,
    sendSupergroupText,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}

/**
 * Creates the account `firstName` through `POST accounts` with the rest of its `profile`, returning
 * its user profile.
 */
export async function createAccount(
  api: EmulationApi,
  sessionPath: string,
  firstName: string,
  profile: {
    last_name?: string;
    username?: string;
    language_code?: string;
    phone_number?: string;
    has_private_forwards?: boolean;
  } = {},
) {
  const response = await api.request(
    `${sessionPath}/accounts`,
    jsonRequest('POST', { first_name: firstName, ...profile }),
  );
  const body: unknown = await response.json();
  if (!isCreatedAccountResponse(body)) {
    throw new Error(`Expected account ${firstName} to be created, received ${response.status}`);
  }
  return body.account;
}

/**
 * Creates the bot `username` through `POST bots` with the given settings, named `Test Bot` unless
 * they give its `first_name`, returning its profile and token with the path of its Bot API.
 */
export async function createBot(
  api: EmulationApi,
  sessionPath: string,
  username: string,
  settings: {
    first_name?: string;
    can_read_all_group_messages?: boolean;
    supports_inline_queries?: boolean;
    receives_chosen_inline_results?: boolean;
    requests_inline_location?: boolean;
  } = {},
) {
  const response = await api.request(
    `${sessionPath}/bots`,
    jsonRequest('POST', { first_name: 'Test Bot', username, ...settings }),
  );
  const body: unknown = await response.json();
  if (!isCreatedBotResponse(body)) {
    throw new Error(`Expected bot ${username} to be created, received ${response.status}`);
  }
  return { ...body, botApiPath: `${sessionPath}/bot-api/bot${body.token}` };
}

/** Options for `createChatApiFixture`, backed by the typed in-process `TelegramEmulationClient`. */
interface ChatApiFixtureOptions {
  readonly bot: CreateVirtualBotInput;
  readonly otherBot?: CreateVirtualBotInput & {
    readonly addToSupergroup?: boolean;
    readonly startPrivateChat?: boolean;
  };
  readonly ada?: Omit<CreateVirtualAccountInput, 'first_name'>;
  readonly includeGrace?: boolean;
  readonly includeLinus?: boolean;
  readonly supergroupTitle?: string;
  readonly addBotToSupergroup?: boolean;
  readonly webResources?: readonly RegisterWebResourceInput[];
  readonly drainUpdates?: boolean;
}

/**
 * Creates an in-process session through the typed `TelegramEmulationClient` where Ada has started
 * a private chat with `bot` and owns a supergroup with optional members, second bot, and web
 * resources. Every setup call is checked by the client so a broken setup step fails immediately.
 */
export async function createChatApiFixture(options: ChatApiFixtureOptions) {
  await using disposalOnFailure = new AsyncDisposableStack();
  const api = disposalOnFailure.use(createTestInProcessEmulator());
  const { result: session } = await api.client.createSession();
  const sessionPath = `/sessions/${session.id}`;
  const accountsById = new Map<number, VirtualAccountClient>();

  const makeAccount = async (input: CreateVirtualAccountInput) => {
    const { result: { account } } = await session.createAccount(input);
    accountsById.set(account.id, account);
    return account;
  };
  const makeBot = async (input: CreateVirtualBotInput) => {
    const { result: { bot, token } } = await session.createBot(input);
    return { ...bot, token, botApiPath: `${sessionPath}/bot-api/bot${token}` };
  };

  const adaClient = await makeAccount({ first_name: 'Ada', ...options.ada });
  const graceClient = options.includeGrace === false
    ? undefined
    : await makeAccount({ first_name: 'Grace' });
  const linusClient = options.includeLinus ? await makeAccount({ first_name: 'Linus' }) : undefined;

  const bot = await makeBot(options.bot);
  let otherBot: Awaited<ReturnType<typeof makeBot>> | undefined;
  let addOtherBotToSupergroup = false;
  let startOtherBotPrivateChat = false;
  if (options.otherBot !== undefined) {
    const {
      addToSupergroup = false,
      startPrivateChat = false,
      ...otherBotInput
    } = options.otherBot;
    addOtherBotToSupergroup = addToSupergroup;
    startOtherBotPrivateChat = startPrivateChat;
    otherBot = await makeBot(otherBotInput);
  }
  const privateChat = { type: 'private', botId: bot.id } as const;
  const otherPrivateChat = otherBot === undefined
    ? undefined
    : { type: 'private', botId: otherBot.id } as const;

  const { result: startMessage } = await adaClient.sendMessage({ to: privateChat, text: '/start' });
  if (otherPrivateChat !== undefined && startOtherBotPrivateChat) {
    await adaClient.sendMessage({ to: otherPrivateChat, text: '/start' });
  }

  const { result: supergroup } = await adaClient.createSupergroup({
    title: options.supergroupTitle ?? 'Team',
  });
  const supergroupChat = { type: 'supergroup', chatId: supergroup.id } as const;
  const supergroupMemberIds = [
    ...(graceClient === undefined ? [] : [graceClient.id]),
    ...(options.addBotToSupergroup === false ? [] : [bot.id]),
    ...(otherBot !== undefined && addOtherBotToSupergroup ? [otherBot.id] : []),
  ];
  for (const userId of supergroupMemberIds) {
    await adaClient.addChatMember({ chat: supergroupChat, userId });
  }

  const registerWebResource = async (
    url: string,
    contentType: string,
    content: Uint8Array,
  ) => {
    await session.registerWebResource({ url, content_type: contentType, content });
  };
  for (const resource of options.webResources ?? []) {
    await session.registerWebResource(resource);
  }

  const readBotUpdates = createUpdateReader(api);
  const readUpdates = async () => withoutUpdateIds(await readBotUpdates(bot.botApiPath));
  const readOtherBotUpdates = async () => {
    if (otherBot === undefined) throw new Error('Fixture has no second bot');
    return withoutUpdateIds(await readBotUpdates(otherBot.botApiPath));
  };
  if (options.drainUpdates !== false) {
    await readUpdates();
    if (otherBot !== undefined) await readOtherBotUpdates();
  }

  const accountProfileOf = (account: VirtualAccountClient): VirtualAccountProfile => ({
    first_name: account.first_name,
    ...(account.last_name === undefined ? {} : { last_name: account.last_name }),
    ...(account.username === undefined ? {} : { username: account.username }),
    ...(account.language_code === undefined ? {} : { language_code: account.language_code }),
    id: account.id,
    is_bot: account.is_bot,
  });

  const accountPath = (accountId: number) => `${sessionPath}/accounts/${accountId}`;
  const supergroupPath = (accountId: number) =>
    `${accountPath(accountId)}/conversations/supergroup/${supergroup.id}`;
  const getHistory = async <Target extends MessageTarget>(
    accountId: number,
    chat: Target,
  ): Promise<readonly MessageIn<Target>[]> => {
    if (!accountsById.has(accountId)) {
      throw new Error(`Unknown fixture account ${accountId}`);
    }
    const path = chat.type === 'private'
      ? `${accountPath(accountId)}/conversations/private/${chat.botId}/messages`
      : `${supergroupPath(accountId)}/messages`;
    const response = await api.request(path);
    const text = await response.text();
    if (response.status !== 200) {
      throw new Error(`Expected GET ${path} to answer 200, received ${response.status}: ${text}`);
    }
    const raw = JSON.parse(text) as { messages: readonly MessageIn<Target>[] };
    // Validate against the contract schema without losing the server's raw wire JSON key order.
    const schema = chat.type === 'private'
      ? getPrivateMessageHistoryContract.success.body.schema
      : getSupergroupMessageHistoryContract.success.body.schema;
    schema.parse(raw);
    return raw.messages;
  };

  const emulatorDisposal = disposalOnFailure.move();
  return {
    api,
    session,
    sessionPath,
    ada: accountProfileOf(adaClient),
    adaClient,
    grace: graceClient === undefined ? undefined : accountProfileOf(graceClient),
    linus: linusClient === undefined ? undefined : accountProfileOf(linusClient),
    bot,
    otherBot,
    privateChat,
    otherPrivateChat,
    supergroup,
    supergroupChat,
    startMessage,
    accountPath,
    supergroupPath,
    registerWebResource,
    getHistory,
    readBotUpdates,
    readUpdates,
    readOtherBotUpdates,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}
