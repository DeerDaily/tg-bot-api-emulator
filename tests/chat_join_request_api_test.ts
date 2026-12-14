import { assertEquals } from '@std/assert';
import { Bot } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.48.0/src/bot.ts';
import { webhookCallback } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.48.0/src/convenience/webhook.ts';
import { GrammyError } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.48.0/src/core/error.ts';
import { createUpdateReader, withoutUpdateIds } from './support/bot_api_requests.ts';
import {
  createSession,
  createTestSession,
  jsonRequest,
  requestJson,
  TEST_PUBLIC_ORIGIN,
  type TestInProcessEmulator,
} from './support/emulation_api.ts';
import { createAccount, createBot } from './support/http_fixtures.ts';

interface BotApiResponse {
  readonly ok: boolean;
  readonly result?: unknown;
  readonly description?: string;
}

interface FixtureBot {
  readonly token: string;
  readonly bot: { readonly id: number; readonly username: string };
  readonly botApiPath: string;
}

interface FixtureAccount {
  readonly id: number;
  readonly first_name: string;
}

/** A link as `createChatInviteLink` returns it. */
interface CreatedInviteLink {
  readonly invite_link: string;
  readonly [field: string]: unknown;
}

/** The update types every fixture bot reads. */
const READ_UPDATE_TYPES = ['message', 'chat_member', 'chat_join_request'];

/**
 * Creates a session where Ada owns the supergroup Team with four bots: the inviter, an
 * administrator with `can_invite_users` and `can_restrict_members`; the co-inviter, an
 * administrator with `can_invite_users`; the observer, an administrator without it; and a plain
 * member. Grace, Hopper and Linus are accounts outside the supergroup. The inviter has created a
 * link that creates join requests.
 */
async function createJoinRequestFixture() {
  await using disposalOnFailure = new AsyncDisposableStack();
  const { api, sessionPath } = disposalOnFailure.use(await createTestSession());
  const ada = await createAccount(api, sessionPath, 'Ada');
  const grace = await createAccount(api, sessionPath, 'Grace');
  const hopper = await createAccount(api, sessionPath, 'Hopper');
  const linus = await createAccount(api, sessionPath, 'Linus');
  const inviterBot = await createBot(api, sessionPath, 'inviter_bot');
  const coInviterBot = await createBot(api, sessionPath, 'co_inviter_bot');
  const observerBot = await createBot(api, sessionPath, 'observer_bot');
  const memberBot = await createBot(api, sessionPath, 'member_bot');

  const { body: { supergroup } } = await requestJson<{ supergroup: { id: number } }>(
    api,
    'POST',
    `${sessionPath}/accounts/${ada.id}/supergroups`,
    { title: 'Team' },
  );
  const supergroupPath = (accountId: number) =>
    `${sessionPath}/accounts/${accountId}/conversations/supergroup/${supergroup.id}`;
  const asOwner = (path: string, init: RequestInit) =>
    expectStatus(api.request(`${supergroupPath(ada.id)}/${path}`, init), 204, path);
  for (const bot of [inviterBot, coInviterBot, observerBot, memberBot]) {
    await asOwner(`members/${bot.bot.id}`, { method: 'PUT' });
  }
  await asOwner(
    `administrators/${inviterBot.bot.id}`,
    jsonRequest('PUT', { can_invite_users: true, can_restrict_members: true }),
  );
  await asOwner(
    `administrators/${coInviterBot.bot.id}`,
    jsonRequest('PUT', { can_invite_users: true }),
  );
  await asOwner(
    `administrators/${observerBot.bot.id}`,
    jsonRequest('PUT', { can_delete_messages: true }),
  );

  const readBotUpdates = createUpdateReader(api);
  /** Reads a bot's updates of `allowedUpdates` since it last read them. */
  const readUpdates = async (bot: FixtureBot, allowedUpdates = READ_UPDATE_TYPES) =>
    withoutUpdateIds(await readBotUpdates(bot.botApiPath, allowedUpdates));
  for (const bot of [inviterBot, coInviterBot, observerBot, memberBot]) {
    await readUpdates(bot);
  }
  const callBot = async (bot: FixtureBot, method: string, parameters: object) =>
    await requestJson<BotApiResponse>(api, 'POST', `${bot.botApiPath}/${method}`, parameters);
  const createLink = async (parameters: object) => {
    const { status, body } = await callBot(inviterBot, 'createChatInviteLink', {
      chat_id: supergroup.id,
      ...parameters,
    });
    if (status !== 200) {
      throw new Error(`Expected the link to be created: ${body.description}`);
    }
    return body.result as CreatedInviteLink;
  };
  const requestLink = await createLink({ name: 'Applicants', creates_join_request: true });
  const useLink = (account: FixtureAccount, inviteLink: string) =>
    requestJson<{ chat_id: number; outcome: string }>(
      api,
      'POST',
      `${sessionPath}/accounts/${account.id}/chat-joins`,
      { invite_link: inviteLink },
    );
  const getJoinRequests = async () =>
    (await requestJson<{ join_requests: Array<{ user_id: number; invite_link: string }> }>(
      api,
      'GET',
      `${supergroupPath(ada.id)}/join-requests`,
    )).body.join_requests.map(({ user_id, invite_link }) => [user_id, invite_link]);
  const getPendingCounts = async () =>
    (await requestJson<{ invite_links: Array<{ pending_join_request_count: number }> }>(
      api,
      'GET',
      `${supergroupPath(ada.id)}/invite-links`,
    )).body.invite_links.map(({ pending_join_request_count }) => pending_join_request_count);
  /** Each pending request as `[user, contact status, bots that may contact the user]`. */
  const getRequesterContacts = async () =>
    (await requestJson<
      {
        join_requests: Array<
          { user_id: number; requester_contact: { status: string; bot_ids: number[] } }
        >;
      }
    >(api, 'GET', `${supergroupPath(ada.id)}/join-requests`)).body.join_requests.map((
      { user_id, requester_contact },
    ) => [user_id, requester_contact.status, requester_contact.bot_ids]);
  const getMemberStatus = async (userId: number) =>
    ((await callBot(inviterBot, 'getChatMember', { chat_id: supergroup.id, user_id: userId }))
      .body.result as { status: string }).status;

  const emulatorDisposal = disposalOnFailure.move();
  return {
    api,
    sessionPath,
    ada,
    grace,
    hopper,
    linus,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    supergroupPath,
    asOwner,
    readUpdates,
    callBot,
    createLink,
    requestLink,
    useLink,
    getJoinRequests,
    getPendingCounts,
    getRequesterContacts,
    getMemberStatus,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}

/** Describes join requests briefly, as `request user via link (pending count)`. */
function describeJoinRequests(updates: ReadonlyArray<Record<string, unknown>>): string[] {
  return updates.map((update) => {
    const request = update.chat_join_request as
      | {
        from: { id: number };
        invite_link: { invite_link: string; pending_join_request_count?: number };
      }
      | undefined;
    return request === undefined
      ? JSON.stringify(update)
      : `request ${request.from.id} via ${request.invite_link.invite_link} (${request.invite_link.pending_join_request_count})`;
  });
}

/** The link as an administrator other than its creator sees it, with half its hash hidden. */
function hiddenInviteLink(inviteLink: string): string {
  return `https://t.me/+${inviteLink.slice('https://t.me/+'.length).slice(0, 8)}...`;
}

async function expectStatus(
  response: Response | Promise<Response>,
  expectedStatus: number,
  message: string,
): Promise<void> {
  const { status } = await response;
  if (status !== expectedStatus) {
    throw new Error(`${message}: expected ${expectedStatus}, received ${status}`);
  }
}

/** Compares JSON values by content: object keys in any order, array items in order. */

Deno.test('a request link leaves the account outside and sends its request to eligible bots', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    ada,
    grace,
    hopper,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    supergroupPath,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getJoinRequests,
    getPendingCounts,
    getMemberStatus,
  } = fixture;
  // The co-inviter's subscription leaves join requests out.
  await readUpdates(coInviterBot, ['message']);
  const memberCount = async () =>
    (await callBot(inviterBot, 'getChatMemberCount', { chat_id: supergroup.id })).body.result;
  const memberCountBefore = await memberCount();

  const graceRequest = await useLink(grace, requestLink.invite_link);
  const inviterUpdates = await readUpdates(inviterBot);
  const hopperRequest = await useLink(hopper, requestLink.invite_link);

  assertEquals(
    [graceRequest, hopperRequest.body],
    [
      { status: 200, body: { chat_id: supergroup.id, outcome: 'join_request_sent' } },
      { chat_id: supergroup.id, outcome: 'join_request_sent' },
    ],
    'Expected each account to send a request',
  );
  assertEquals(
    [
      await getMemberStatus(grace.id),
      await memberCount(),
      (await api.request(`${supergroupPath(grace.id)}/messages`)).status,
    ],
    ['left', memberCountBefore, 403],
    'Expected Grace to stay outside the supergroup',
  );
  const request = inviterUpdates[0]?.chat_join_request as Record<string, unknown>;
  const { body: { join_requests: [storedRequest] } } = await requestJson<
    { join_requests: Array<{ user_id: number; date: number }> }
  >(api, 'GET', `${supergroupPath(ada.id)}/join-requests`);
  assertEquals(
    Object.keys(request),
    ['chat', 'from', 'user_chat_id', 'date', 'invite_link'],
    "Expected the fields in the official server's order",
  );
  assertEquals(
    typeof storedRequest?.date === 'number' && storedRequest.date > 1_700_000_000,
    true,
    'Expected the request to be dated when it was sent',
  );
  assertEquals(
    request,
    {
      chat: { id: supergroup.id, title: 'Team', type: 'supergroup' },
      from: { id: grace.id, is_bot: false, first_name: 'Grace' },
      user_chat_id: grace.id,
      date: storedRequest?.date,
      invite_link: { ...requestLink, pending_join_request_count: 1 },
    },
    "Expected the creator to receive Grace's request with the whole link",
  );
  assertEquals(
    describeJoinRequests(await readUpdates(inviterBot)),
    [`request ${hopper.id} via ${requestLink.invite_link} (2)`],
    'Expected the count to include every pending request',
  );
  assertEquals(
    [
      await readUpdates(observerBot),
      await readUpdates(memberBot),
      await readUpdates(coInviterBot, ['message']),
    ],
    [[], [], []],
    'Expected bots without the right, or without the subscription, to receive nothing',
  );
  assertEquals(
    [await getJoinRequests(), await getPendingCounts()],
    [[[grace.id, requestLink.invite_link], [hopper.id, requestLink.invite_link]], [2]],
    'Expected the owner to see both pending requests',
  );
});

Deno.test('another administrator with the right receives requests with the link hidden', async () => {
  await using fixture = await createJoinRequestFixture();
  const { grace, coInviterBot, readUpdates, requestLink, useLink } = fixture;

  await useLink(grace, requestLink.invite_link);

  assertEquals(
    describeJoinRequests(await readUpdates(coInviterBot)),
    [`request ${grace.id} via ${hiddenInviteLink(requestLink.invite_link)} (1)`],
    'Expected the co-inviter to see the link with half its hash hidden',
  );
});

Deno.test('a request link has an explicit outcome for each standing and repeated use', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    hopper,
    linus,
    inviterBot,
    supergroup,
    asOwner,
    readUpdates,
    createLink,
    requestLink,
    useLink,
    getJoinRequests,
  } = fixture;
  const otherRequestLink = await createLink({
    creates_join_request: true,
    expire_date: 2 ** 31 - 1,
  });
  // Hopper is a member, and Linus is banned.
  await asOwner(`members/${hopper.id}`, { method: 'PUT' });
  await asOwner(`members/${linus.id}`, { method: 'PUT' });
  await asOwner(`members/${linus.id}`, { method: 'DELETE' });
  await useLink(grace, requestLink.invite_link);
  await readUpdates(inviterBot);
  const requestsBefore = await getJoinRequests();

  assertEquals(
    [
      (await useLink(grace, requestLink.invite_link)).status,
      (await useLink(grace, otherRequestLink.invite_link)).status,
      (await useLink(hopper, requestLink.invite_link)).status,
      (await useLink(linus, requestLink.invite_link)).status,
    ],
    [409, 409, 409, 403],
    'Expected a pending request, a member and a banned user to be refused',
  );
  assertEquals(
    [await getJoinRequests(), await readUpdates(inviterBot)],
    [requestsBefore, []],
    'Expected the refusals to change nothing and send no update',
  );

  // An expired request link is refused before the pending request is looked at.
  await expectStatus(
    api.request(
      `${sessionPath}/supergroups/${supergroup.id}/invite-links/${
        otherRequestLink.invite_link.slice('https://t.me/+'.length)
      }/expiry`,
      { method: 'POST' },
    ),
    200,
    'Expected the other link to expire',
  );
  assertEquals(
    [(await useLink(grace, otherRequestLink.invite_link)).status, await getJoinRequests()],
    [410, requestsBefore],
    'Expected an expired link to send no request',
  );
});

Deno.test('a pending request ends when its account joins another way or is banned', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    grace,
    hopper,
    linus,
    inviterBot,
    supergroup,
    asOwner,
    callBot,
    readUpdates,
    requestLink,
    useLink,
    getJoinRequests,
    getPendingCounts,
  } = fixture;
  for (const account of [grace, hopper, linus]) {
    await useLink(account, requestLink.invite_link);
  }
  await readUpdates(inviterBot);

  // The owner adds Grace, the inviter bans Hopper, and the owner restricts Linus.
  await asOwner(`members/${grace.id}`, { method: 'PUT' });
  await callBot(inviterBot, 'banChatMember', { chat_id: supergroup.id, user_id: hopper.id });
  await asOwner(
    `restrictions/${linus.id}`,
    jsonRequest('PUT', { permissions: { can_send_messages: true } }),
  );

  assertEquals(
    [await getJoinRequests(), await getPendingCounts()],
    [[[linus.id, requestLink.invite_link]], [1]],
    "Expected only Linus's request to remain, as a restriction still lets him join",
  );
  assertEquals(
    (await useLink(hopper, requestLink.invite_link)).status,
    403,
    'Expected banned Hopper to send no new request',
  );
});

Deno.test('a bot that received a request prompts its requester, who answers before the decision', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    inviterBot,
    coInviterBot,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getRequesterContacts,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  const [update] = await readUpdates(inviterBot, [...READ_UPDATE_TYPES, 'callback_query']);
  await readUpdates(coInviterBot);
  const userChatId = (update?.chat_join_request as { user_chat_id: number }).user_chat_id;
  const contactsBefore = await getRequesterContacts();

  const prompt = await callBot(inviterBot, 'sendMessage', {
    chat_id: userChatId,
    text: 'Press the button to join',
    reply_markup: { inline_keyboard: [[{ text: 'I am human', callback_data: 'human' }]] },
  });
  const competingPrompt = await callBot(coInviterBot, 'sendMessage', {
    chat_id: userChatId,
    text: 'Welcome!',
  });

  const promptMessageId = (prompt.body.result as { message_id: number }).message_id;
  assertEquals(
    [
      contactsBefore,
      [prompt.status, (prompt.body.result as { chat: { id: number } }).chat.id],
      [competingPrompt.status, competingPrompt.body.description],
      await getRequesterContacts(),
      await readUpdates(coInviterBot),
    ],
    [
      [[grace.id, 'open', [inviterBot.bot.id, coInviterBot.bot.id]]],
      [200, grace.id],
      [400, 'Bad Request: chat not found'],
      [[grace.id, 'claimed', [inviterBot.bot.id]]],
      [],
    ],
    'Expected the first bot to write to claim the contact, refusing the other administrator',
  );

  // Grace sees the prompt, presses its button, and answers in the chat.
  const privatePath =
    `${sessionPath}/accounts/${grace.id}/conversations/private/${inviterBot.bot.id}`;
  const history = await requestJson<{ messages: Array<{ message_id: number; text?: string }> }>(
    api,
    'GET',
    `${privatePath}/messages`,
  );
  const press = await requestJson<{ callback_query: { callback_data: string } }>(
    api,
    'POST',
    `${sessionPath}/accounts/${grace.id}/callback-queries`,
    {
      chat: { type: 'private', botId: inviterBot.bot.id },
      message_id: promptMessageId,
      callback_data: 'human',
    },
  );
  const answer = await requestJson<{ message: { text: string } }>(
    api,
    'POST',
    `${sessionPath}/accounts/${grace.id}/messages`,
    { to: { type: 'private', botId: inviterBot.bot.id }, text: 'Done' },
  );
  const updates = await readUpdates(inviterBot, [...READ_UPDATE_TYPES, 'callback_query']);

  assertEquals(
    [
      history.body.messages.map(({ message_id, text }) => [message_id, text]),
      press.status,
      answer.status,
      updates.map((received) =>
        received.callback_query === undefined
          ? (received.message as { text: string }).text
          : (received.callback_query as { data: string }).data
      ),
    ],
    [[[promptMessageId, 'Press the button to join']], 201, 201, ['human', 'Done']],
    'Expected Grace to see the prompt, and the bot to receive her press and answer',
  );

  // The decision ends the grant, but Grace's answer started the chat, which stays open.
  await callBot(inviterBot, 'approveChatJoinRequest', {
    chat_id: (update?.chat_join_request as { chat: { id: number } }).chat.id,
    user_id: grace.id,
  });
  const welcome = await callBot(inviterBot, 'sendMessage', { chat_id: grace.id, text: 'Welcome' });
  const competingWelcome = await callBot(coInviterBot, 'sendMessage', {
    chat_id: grace.id,
    text: 'Welcome',
  });

  assertEquals(
    [welcome.status, [competingWelcome.status, competingWelcome.body.description]],
    [200, [400, 'Bad Request: chat not found']],
    "Expected Grace's answer, not the prompt, to let the bot keep writing after the decision",
  );
});

Deno.test('the prompt alone gives no lasting access, which a decision or an expiry ends', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    hopper,
    linus,
    inviterBot,
    coInviterBot,
    supergroup,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getRequesterContacts,
    getJoinRequests,
  } = fixture;
  for (const account of [grace, hopper, linus]) {
    await useLink(account, requestLink.invite_link);
  }
  await readUpdates(inviterBot);
  const prompt = (account: FixtureAccount) =>
    callBot(inviterBot, 'sendMessage', { chat_id: account.id, text: 'Solve 2 + 2' });
  const contactExpiryPath = (chatId: number | string, userId: number | string) =>
    `${sessionPath}/supergroups/${chatId}/join-requests/${userId}/requester-contact/expiry`;
  const gracePrompt = await prompt(grace);
  await prompt(hopper);

  await callBot(inviterBot, 'approveChatJoinRequest', {
    chat_id: supergroup.id,
    user_id: grace.id,
  });
  await callBot(coInviterBot, 'declineChatJoinRequest', {
    chat_id: supergroup.id,
    user_id: hopper.id,
  });
  const expiry = await requestJson<{ join_request: Record<string, unknown> }>(
    api,
    'POST',
    contactExpiryPath(supergroup.id, linus.id),
  );
  const graceMessageId = (gracePrompt.body.result as { message_id: number }).message_id;
  const describe = async (response: Promise<{ status: number; body: BotApiResponse }>) => {
    const { status, body } = await response;
    return status === 200 ? status : `${status} ${body.description}`;
  };

  assertEquals(
    [
      expiry.status,
      expiry.body.join_request,
      await getRequesterContacts(),
      await getJoinRequests(),
      await describe(prompt(grace)),
      await describe(prompt(hopper)),
      await describe(prompt(linus)),
      await describe(callBot(inviterBot, 'getChat', { chat_id: grace.id })),
      await describe(callBot(inviterBot, 'editMessageText', {
        chat_id: grace.id,
        message_id: graceMessageId,
        text: 'Solved',
      })),
      (await readUpdates(inviterBot)).filter(({ message }) =>
        (message as { chat: { type: string } } | undefined)?.chat.type === 'private'
      ),
    ],
    [
      200,
      {
        user_id: linus.id,
        invite_link: requestLink.invite_link,
        date: expiry.body.join_request.date,
        requester_contact: { status: 'expired', bot_ids: [] },
      },
      [[linus.id, 'expired', []]],
      [[linus.id, requestLink.invite_link]],
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
      [],
    ],
    "Expected the decisions and the expiry to end the grants, leaving Linus's request pending",
  );

  // Ending a window again, or one of no pending request, is refused without a change.
  assertEquals(
    await Promise.all(
      [
        contactExpiryPath(supergroup.id, linus.id),
        contactExpiryPath(supergroup.id, grace.id),
        contactExpiryPath(-1_009_999_999_999, linus.id),
        contactExpiryPath(supergroup.id, 'linus'),
        contactExpiryPath('team', linus.id),
      ].map(async (path) => (await api.request(path, { method: 'POST' })).status),
    ),
    [409, 404, 404, 400, 400],
    'Expected repeated, unknown and malformed expiries to be refused',
  );
});

Deno.test('a requester contact excludes unrelated bots, blocked bots and other sessions', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    asOwner,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getRequesterContacts,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  // The member bot gains the right only after the request, which it never received.
  await asOwner(
    `administrators/${memberBot.bot.id}`,
    jsonRequest('PUT', { can_invite_users: true }),
  );
  await requestJson(
    api,
    'PUT',
    `${sessionPath}/accounts/${grace.id}/blocked-bots/${coInviterBot.bot.id}`,
  );
  await using otherSession = await createJoinRequestFixture();
  await readUpdates(inviterBot);
  const describeSend = async (bot: FixtureBot, chatId: number, call = callBot) => {
    const { status, body } = await call(bot, 'sendMessage', { chat_id: chatId, text: 'Hello' });
    return `${status} ${body.description ?? ''}`.trim();
  };

  assertEquals(
    [
      await describeSend(observerBot, grace.id),
      await describeSend(memberBot, grace.id),
      await describeSend(coInviterBot, grace.id),
      await describeSend(otherSession.inviterBot, otherSession.grace.id, otherSession.callBot),
      await getRequesterContacts(),
      (await requestJson<{ messages: unknown[] }>(
        api,
        'GET',
        `${sessionPath}/accounts/${grace.id}/conversations/private/${coInviterBot.bot.id}/messages`,
      )).body.messages,
      await readUpdates(inviterBot),
    ],
    [
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
      '403 Forbidden: bot was blocked by the user',
      '400 Bad Request: chat not found',
      [[grace.id, 'open', [inviterBot.bot.id, coInviterBot.bot.id]]],
      [],
      [],
    ],
    'Expected refusals that store nothing, leave the contact open, and leak into no other session',
  );
});

Deno.test('competing and repeated contacts keep each grant to its bot and request', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    inviterBot,
    coInviterBot,
    supergroup,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getRequesterContacts,
  } = fixture;
  // Grace started the co-inviter before requesting, so it writes to her as before.
  await requestJson(api, 'POST', `${sessionPath}/accounts/${grace.id}/messages`, {
    to: { type: 'private', botId: coInviterBot.bot.id },
    text: '/start',
  });
  await useLink(grace, requestLink.invite_link);
  const repeatedRequest = await useLink(grace, requestLink.invite_link);
  await readUpdates(inviterBot);
  const ordinaryMessage = await callBot(coInviterBot, 'sendMessage', {
    chat_id: grace.id,
    text: 'Hello again',
  });
  const contactsAfterOrdinaryMessage = await getRequesterContacts();

  const prompt = await callBot(inviterBot, 'sendMessage', { chat_id: grace.id, text: 'Prove it' });
  const contactsAfterPrompt = await getRequesterContacts();
  await callBot(coInviterBot, 'declineChatJoinRequest', {
    chat_id: supergroup.id,
    user_id: grace.id,
  });
  const afterDecline = await Promise.all(
    [inviterBot, coInviterBot].map(async (bot) =>
      (await callBot(bot, 'sendMessage', { chat_id: grace.id, text: 'Still there?' })).status
    ),
  );
  await useLink(grace, requestLink.invite_link);

  assertEquals(
    [
      repeatedRequest.status,
      ordinaryMessage.status,
      contactsAfterOrdinaryMessage,
      prompt.status,
      contactsAfterPrompt,
      afterDecline,
      await getRequesterContacts(),
    ],
    [
      409,
      200,
      [[grace.id, 'open', [inviterBot.bot.id, coInviterBot.bot.id]]],
      200,
      [[grace.id, 'claimed', [inviterBot.bot.id]]],
      [400, 200],
      [[grace.id, 'open', [inviterBot.bot.id, coInviterBot.bot.id]]],
    ],
    'Expected the started chat to stay ordinary and a new request to open a fresh contact',
  );
});

Deno.test('simultaneous prompts of two bots let exactly one claim the contact', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    hopper,
    inviterBot,
    coInviterBot,
    callBot,
    requestLink,
    useLink,
    getRequesterContacts,
  } = fixture;
  await useLink(hopper, requestLink.invite_link);

  const prompts = await Promise.all(
    [inviterBot, coInviterBot].map(async (bot) => ({
      bot,
      response: await callBot(bot, 'sendMessage', { chat_id: hopper.id, text: 'Prove it' }),
    })),
  );
  const [claimant] = prompts.filter(({ response }) => response.status === 200);
  const historyLengths = await Promise.all(
    [inviterBot, coInviterBot].map(async (bot) =>
      (await requestJson<{ messages: unknown[] }>(
        api,
        'GET',
        `${sessionPath}/accounts/${hopper.id}/conversations/private/${bot.bot.id}/messages`,
      )).body.messages.length
    ),
  );

  assertEquals(
    [
      prompts.map(({ response }) => response.status).sort(),
      await getRequesterContacts(),
      historyLengths.reduce((total, length) => total + length, 0),
    ],
    [[200, 400], [[hopper.id, 'claimed', [claimant?.bot.bot.id]]], 1],
    'Expected one prompt to be stored and claim the contact, and the other to be refused',
  );
});

Deno.test("a link's expiry leaves its pending requests and their contacts in place", async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    inviterBot,
    supergroup,
    readUpdates,
    callBot,
    createLink,
    useLink,
    getRequesterContacts,
  } = fixture;
  const expiringLink = await createLink({
    creates_join_request: true,
    expire_date: Math.floor(Date.now() / 1_000) + 3_600,
  });
  await useLink(grace, expiringLink.invite_link);
  await readUpdates(inviterBot);

  await expectStatus(
    api.request(
      `${sessionPath}/supergroups/${supergroup.id}/invite-links/${
        expiringLink.invite_link.slice('https://t.me/+'.length)
      }/expiry`,
      { method: 'POST' },
    ),
    200,
    'Expected the link to expire',
  );
  const prompt = await callBot(inviterBot, 'sendMessage', { chat_id: grace.id, text: 'Hi' });

  assertEquals(
    [prompt.status, await getRequesterContacts()],
    [200, [[grace.id, 'claimed', [inviterBot.bot.id]]]],
    "Expected the link's expiry to cancel neither Grace's request nor the bots' contact",
  );
});

Deno.test('a grammY bot receives a join request through its webhook, as the log shows', async () => {
  await using fixture = await createJoinRequestFixture();
  const { api, sessionPath, grace, inviterBot, supergroup, requestLink, useLink } = fixture;
  const grammyBot = new Bot(inviterBot.token, {
    client: {
      apiRoot: `${TEST_PUBLIC_ORIGIN}${sessionPath}/bot-api`,
      fetch: api.fetch,
    },
  });
  const requestObserved = Promise.withResolvers<Record<string, unknown>>();
  grammyBot.on('chat_join_request', (context) => {
    requestObserved.resolve(context.chatJoinRequest as unknown as Record<string, unknown>);
  });
  const handleWebhookRequest = webhookCallback(grammyBot, 'std/http');
  const webhookServer = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen: () => {} },
    (request) => handleWebhookRequest(request),
  );
  try {
    await grammyBot.api.setWebhook(`http://127.0.0.1:${webhookServer.addr.port}/webhook`, {
      allowed_updates: ['chat_join_request'],
    });
    await useLink(grace, requestLink.invite_link);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const observed = await Promise.race([
      requestObserved.promise,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('Expected the bot to receive the join request')),
          5_000,
        );
      }),
    ]).finally(() => clearTimeout(timeoutId));
    const activity = await requestJson<{ entries: Array<Record<string, unknown>> }>(
      api,
      'GET',
      `${sessionPath}/bot-activity?kind=update_delivered&bot_id=${inviterBot.bot.id}`,
    );

    assertEquals(
      [
        (observed.chat as { id: number }).id,
        (observed.from as { id: number }).id,
        observed.user_chat_id,
        (observed.invite_link as { invite_link: string }).invite_link,
      ],
      [supergroup.id, grace.id, grace.id, requestLink.invite_link],
      'Expected the webhook to carry the requester, chat and link',
    );
    assertEquals(
      activity.body.entries
        .filter(({ update }) => 'chat_join_request' in (update as object))
        .map(({ via, chat_id, user_id }) => [via, chat_id, user_id]),
      [['webhook', supergroup.id, grace.id]],
      'Expected the activity log to record the delivery in the chat, from Grace',
    );
  } finally {
    await api.request(sessionPath, { method: 'DELETE' });
    await webhookServer.shutdown();
  }
});

/** Describes membership updates and service messages briefly, as `kind user by actor: change`. */
function describeMembershipUpdates(updates: ReadonlyArray<Record<string, unknown>>): string[] {
  return updates.map((update) => {
    const chatMember = update.chat_member as
      | {
        from: { id: number };
        old_chat_member: { user: { id: number }; status: string };
        new_chat_member: { status: string };
        invite_link?: { invite_link: string };
      }
      | undefined;
    if (chatMember !== undefined) {
      return `chat_member ${chatMember.old_chat_member.user.id} by ${chatMember.from.id}: ${chatMember.old_chat_member.status} -> ${chatMember.new_chat_member.status} via ${chatMember.invite_link?.invite_link}`;
    }
    const message = update.message as
      | { from: { id: number }; new_chat_members?: Array<{ id: number }> }
      | undefined;
    if (message?.new_chat_members !== undefined) {
      return `joined ${
        message.new_chat_members.map(({ id }) => id).join(',')
      } by ${message.from.id}`;
    }
    return JSON.stringify(update);
  });
}

Deno.test('a bot approves a request, which lets the account in through the link', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    grace,
    hopper,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    supergroupPath,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getJoinRequests,
    getPendingCounts,
    getMemberStatus,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  await useLink(hopper, requestLink.invite_link);
  for (const bot of [inviterBot, coInviterBot, observerBot, memberBot]) {
    await readUpdates(bot);
  }
  const memberCount = async () =>
    (await callBot(inviterBot, 'getChatMemberCount', { chat_id: supergroup.id })).body.result;
  const memberCountBefore = await memberCount() as number;

  // The co-inviter, which did not create the link, approves Grace's request.
  const approval = await callBot(coInviterBot, 'approveChatJoinRequest', {
    chat_id: supergroup.id,
    user_id: grace.id,
  });

  assertEquals(
    [approval.status, approval.body.result],
    [200, true],
    'Expected an administrator with can_invite_users to approve a request it did not receive first',
  );
  assertEquals(
    [
      await getMemberStatus(grace.id),
      await memberCount(),
      await getJoinRequests(),
      await getPendingCounts(),
    ],
    ['member', memberCountBefore + 1, [[hopper.id, requestLink.invite_link]], [1]],
    "Expected Grace to join and her request to disappear, leaving Hopper's",
  );
  const inviterUpdates = await readUpdates(inviterBot);
  assertEquals(
    describeMembershipUpdates(inviterUpdates),
    [
      `chat_member ${grace.id} by ${coInviterBot.bot.id}: left -> member via ${requestLink.invite_link}`,
      `joined ${grace.id} by ${grace.id}`,
    ],
    "Expected the approval from the co-inviter, with the link, and Grace's own service message",
  );
  assertEquals(
    (inviterUpdates[0]?.chat_member as { invite_link: unknown }).invite_link,
    { ...requestLink, pending_join_request_count: 1 },
    'Expected the creator to see the whole link with the request still pending',
  );
  assertEquals(
    [
      describeMembershipUpdates(await readUpdates(observerBot)),
      describeMembershipUpdates(await readUpdates(memberBot)),
    ],
    [
      [
        `chat_member ${grace.id} by ${coInviterBot.bot.id}: left -> member via ${
          hiddenInviteLink(requestLink.invite_link)
        }`,
        `joined ${grace.id} by ${grace.id}`,
      ],
      [`joined ${grace.id} by ${grace.id}`],
    ],
    'Expected other administrators to see the hidden link, and other bots only the service message',
  );
  const { body: { messages } } = await requestJson<
    { messages: Array<{ from: { id: number }; new_chat_members?: Array<{ id: number }> }> }
  >(api, 'GET', `${supergroupPath(grace.id)}/messages`);
  assertEquals(
    [messages.at(-1)?.from.id, messages.at(-1)?.new_chat_members?.map(({ id }) => id)],
    [grace.id, [grace.id]],
    "Expected Grace's history to end with her joining",
  );
});

Deno.test('a bot declines a request, which leaves the account outside without an update', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    grace,
    inviterBot,
    observerBot,
    memberBot,
    supergroup,
    supergroupPath,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getJoinRequests,
    getPendingCounts,
    getMemberStatus,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  for (const bot of [inviterBot, observerBot, memberBot]) {
    await readUpdates(bot);
  }

  const decline = await callBot(inviterBot, 'declineChatJoinRequest', {
    chat_id: supergroup.id,
    user_id: grace.id,
  });

  assertEquals(
    [
      [decline.status, decline.body.result],
      await getMemberStatus(grace.id),
      await getJoinRequests(),
      await getPendingCounts(),
      (await api.request(`${supergroupPath(grace.id)}/messages`)).status,
      await readUpdates(inviterBot),
      await readUpdates(observerBot),
      await readUpdates(memberBot),
    ],
    [[200, true], 'left', [], [0], 403, [], [], []],
    'Expected the request to disappear, Grace to stay outside, and no bot to hear of it',
  );
  assertEquals(
    [
      (await useLink(grace, requestLink.invite_link)).body.outcome,
      await getJoinRequests(),
    ],
    ['join_request_sent', [[grace.id, requestLink.invite_link]]],
    'Expected Grace to be able to request again',
  );
});

Deno.test('deciding a request has an explicit outcome for each standing, right and chat', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    hopper,
    linus,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getJoinRequests,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  await useLink(hopper, requestLink.invite_link);
  // Linus starts a private chat with the inviter, which has no join requests.
  await expectStatus(
    api.request(
      `${sessionPath}/accounts/${linus.id}/messages`,
      jsonRequest('POST', { to: { type: 'private', botId: inviterBot.bot.id }, text: 'hi' }),
    ),
    201,
    'Expected Linus to write to the inviter',
  );
  const decide = async (
    bot: FixtureBot,
    method: 'approveChatJoinRequest' | 'declineChatJoinRequest',
    parameters: object,
  ) => {
    const { status, body } = await callBot(bot, method, parameters);
    return [status, body.ok ? body.result : body.description];
  };
  const inChat = (userId: number) => ({ chat_id: supergroup.id, user_id: userId });
  const requestsBefore = await getJoinRequests();
  await readUpdates(inviterBot);
  await readUpdates(coInviterBot);

  const refusals = [
    await decide(inviterBot, 'approveChatJoinRequest', { chat_id: supergroup.id }),
    await decide(inviterBot, 'approveChatJoinRequest', { user_id: grace.id }),
    await decide(inviterBot, 'approveChatJoinRequest', { ...inChat(grace.id), extra: 1 }),
    await decide(inviterBot, 'approveChatJoinRequest', {
      chat_id: -1_009_999_999_999,
      user_id: grace.id,
    }),
    await decide(inviterBot, 'declineChatJoinRequest', { chat_id: linus.id, user_id: grace.id }),
    await decide(observerBot, 'approveChatJoinRequest', inChat(grace.id)),
    await decide(memberBot, 'declineChatJoinRequest', inChat(grace.id)),
    await decide(inviterBot, 'approveChatJoinRequest', inChat(linus.id)),
    await decide(inviterBot, 'declineChatJoinRequest', inChat(999_999_999)),
    await decide(inviterBot, 'approveChatJoinRequest', inChat(inviterBot.bot.id)),
  ];

  assertEquals(
    refusals,
    [
      [400, 'Bad Request: invalid user_id specified'],
      [400, 'Bad Request: chat_id is empty'],
      [400, 'Bad Request: invalid approveChatJoinRequest parameters: extra'],
      [400, 'Bad Request: chat not found'],
      [400, "Bad Request: the chat can't have join requests"],
      [400, 'Bad Request: not enough rights to manage chat join requests'],
      [400, 'Bad Request: not enough rights to manage chat join requests'],
      [400, 'Bad Request: HIDE_REQUESTER_MISSING'],
      [400, 'Bad Request: HIDE_REQUESTER_MISSING'],
      [400, 'Bad Request: USER_ALREADY_PARTICIPANT'],
    ],
    'Expected each refusal in the order Telegram checks',
  );
  assertEquals(
    [await getJoinRequests(), await readUpdates(inviterBot), await readUpdates(coInviterBot)],
    [requestsBefore, [], []],
    'Expected the refusals to change nothing and send no update',
  );

  // Decisions consume requests, so repeating one, or deciding the other way, is refused.
  const decisions = [
    await decide(inviterBot, 'approveChatJoinRequest', inChat(grace.id)),
    await decide(coInviterBot, 'approveChatJoinRequest', inChat(grace.id)),
    await decide(inviterBot, 'declineChatJoinRequest', inChat(grace.id)),
    await decide(inviterBot, 'declineChatJoinRequest', inChat(hopper.id)),
    await decide(inviterBot, 'declineChatJoinRequest', inChat(hopper.id)),
    await decide(coInviterBot, 'approveChatJoinRequest', inChat(hopper.id)),
  ];
  assertEquals(
    decisions,
    [
      [200, true],
      [400, 'Bad Request: USER_ALREADY_PARTICIPANT'],
      [400, 'Bad Request: USER_ALREADY_PARTICIPANT'],
      [200, true],
      [400, 'Bad Request: HIDE_REQUESTER_MISSING'],
      [400, 'Bad Request: HIDE_REQUESTER_MISSING'],
    ],
    'Expected each request to be decided once',
  );

  await callBot(inviterBot, 'leaveChat', { chat_id: supergroup.id });
  assertEquals(
    await decide(inviterBot, 'approveChatJoinRequest', inChat(hopper.id)),
    [403, 'Forbidden: bot is not a member of the supergroup chat'],
    'Expected a bot that left to be turned away',
  );
});

Deno.test('simultaneous approvals add the member once, as the activity log shows', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    grace,
    inviterBot,
    coInviterBot,
    observerBot,
    supergroup,
    readUpdates,
    callBot,
    requestLink,
    useLink,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  await readUpdates(observerBot);
  const memberCount = async () =>
    (await callBot(inviterBot, 'getChatMemberCount', { chat_id: supergroup.id })).body.result;
  const memberCountBefore = await memberCount() as number;
  const approve = (bot: FixtureBot) =>
    callBot(bot, 'approveChatJoinRequest', { chat_id: supergroup.id, user_id: grace.id });

  const approvals = await Promise.all([approve(inviterBot), approve(coInviterBot)]);
  const activity = await requestJson<{ entries: Array<Record<string, unknown>> }>(
    api,
    'GET',
    `${sessionPath}/bot-activity?method=approveChatJoinRequest`,
  );

  assertEquals(
    approvals.map(({ status, body }) => [status, body.ok ? body.result : body.description])
      .sort(),
    [[200, true], [400, 'Bad Request: USER_ALREADY_PARTICIPANT']].sort(),
    'Expected one approval to succeed and the other to find Grace a member',
  );
  assertEquals(
    [await memberCount(), describeMembershipUpdates(await readUpdates(observerBot)).length],
    [memberCountBefore + 1, 2],
    'Expected Grace to join once, with one membership update and one service message',
  );
  assertEquals(
    activity.body.entries.map(({ bot_id, answer }) => [bot_id, (answer as { ok: boolean }).ok])
      .sort(),
    [[inviterBot.bot.id, true], [coInviterBot.bot.id, false]].sort(),
    'Expected the activity log to record the success and the failure',
  );
});

Deno.test('an approved account joins with its restriction, and counts for its link while it stays', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    ada,
    grace,
    inviterBot,
    supergroup,
    supergroupPath,
    asOwner,
    callBot,
    requestLink,
    useLink,
  } = fixture;
  await useLink(grace, requestLink.invite_link);
  await asOwner(
    `restrictions/${grace.id}`,
    jsonRequest('PUT', { permissions: { can_send_messages: true } }),
  );
  const linkMemberCount = async () =>
    (await requestJson<{ invite_links: Array<{ member_count: number }> }>(
      api,
      'GET',
      `${supergroupPath(ada.id)}/invite-links`,
    )).body.invite_links[0].member_count;

  await callBot(inviterBot, 'approveChatJoinRequest', {
    chat_id: supergroup.id,
    user_id: grace.id,
  });
  const member = (await callBot(inviterBot, 'getChatMember', {
    chat_id: supergroup.id,
    user_id: grace.id,
  })).body.result as { status: string; is_member: boolean };
  const countWhileMember = await linkMemberCount();
  await expectStatus(
    api.request(`${supergroupPath(grace.id)}/members/${grace.id}`, { method: 'DELETE' }),
    204,
    'Expected Grace to leave',
  );

  assertEquals(
    [member.status, member.is_member, countWhileMember, await linkMemberCount()],
    ['restricted', true, 1, 0],
    'Expected Grace to join restricted, through the link, until she leaves',
  );
});

Deno.test('a grammY bot approves join requests through its webhook', async () => {
  await using fixture = await createJoinRequestFixture();
  const { api, sessionPath, grace, inviterBot, supergroup, requestLink, useLink, getMemberStatus } =
    fixture;
  const grammyBot = new Bot(inviterBot.token, {
    client: {
      apiRoot: `${TEST_PUBLIC_ORIGIN}${sessionPath}/bot-api`,
      fetch: api.fetch,
    },
  });
  const memberObserved = Promise.withResolvers<Record<string, unknown>>();
  grammyBot.on('chat_join_request', async (context) => {
    await context.approveChatJoinRequest(context.chatJoinRequest.from.id);
  });
  grammyBot.on('chat_member', (context) => {
    memberObserved.resolve(context.chatMember as unknown as Record<string, unknown>);
  });
  const handleWebhookRequest = webhookCallback(grammyBot, 'std/http');
  const webhookServer = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen: () => {} },
    (request) => handleWebhookRequest(request),
  );
  try {
    await grammyBot.api.setWebhook(`http://127.0.0.1:${webhookServer.addr.port}/webhook`, {
      allowed_updates: ['chat_join_request', 'chat_member'],
    });
    await useLink(grace, requestLink.invite_link);
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    const observed = await Promise.race([
      memberObserved.promise,
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error('Expected the bot to observe the approved member')),
          5_000,
        );
      }),
    ]).finally(() => clearTimeout(timeoutId));

    assertEquals(
      [
        (observed.from as { id: number }).id,
        (observed.new_chat_member as { user: { id: number }; status: string }).user.id,
        (observed.invite_link as { invite_link: string }).invite_link,
        await getMemberStatus(grace.id),
        (observed.chat as { id: number }).id,
      ],
      [inviterBot.bot.id, grace.id, requestLink.invite_link, 'member', supergroup.id],
      'Expected the bot to approve Grace and receive her joining from itself',
    );
  } finally {
    await api.request(sessionPath, { method: 'DELETE' });
    await webhookServer.shutdown();
  }
});

/**
 * Extends the join request fixture for decisions by accounts: Kay, an administrator account
 * holding `can_invite_users`; Ned, an administrator account without it; and Pat, a plain member.
 * Grace and Hopper have pending requests, and every bot read its updates.
 */
async function createAccountDecisionFixture() {
  await using disposalOnFailure = new AsyncDisposableStack();
  const fixture = disposalOnFailure.use(await createJoinRequestFixture());
  const {
    api,
    sessionPath,
    grace,
    hopper,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    asOwner,
    readUpdates,
    requestLink,
    useLink,
  } = fixture;
  const createMember = async (firstName: string) => {
    const account = await createAccount(api, sessionPath, firstName);
    await asOwner(`members/${account.id}`, { method: 'PUT' });
    return account;
  };
  const kay = await createMember('Kay');
  await asOwner(`administrators/${kay.id}`, jsonRequest('PUT', { can_invite_users: true }));
  const ned = await createMember('Ned');
  await asOwner(`administrators/${ned.id}`, jsonRequest('PUT', { can_delete_messages: true }));
  const pat = await createMember('Pat');
  await useLink(grace, requestLink.invite_link);
  await useLink(hopper, requestLink.invite_link);
  for (const bot of [inviterBot, coInviterBot, observerBot, memberBot]) {
    await readUpdates(bot);
  }
  const decisionPath = (
    account: { readonly id: number | string },
    userId: number | string,
    chatId: number | string = supergroup.id,
  ) =>
    `${sessionPath}/accounts/${account.id}/conversations/supergroup/${chatId}/join-requests/${userId}/decision`;
  /** Decides a request as an account, answering the response status. */
  const decideAsAccount = async (
    account: { readonly id: number | string },
    userId: number | string,
    decision: 'approve' | 'decline',
    chatId: number | string = supergroup.id,
  ) =>
    (await api.request(
      decisionPath(account, userId, chatId),
      jsonRequest('POST', { decision }),
    )).status;

  const emulatorDisposal = disposalOnFailure.move();
  return {
    ...fixture,
    kay,
    ned,
    pat,
    decisionPath,
    decideAsAccount,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}

/** Describes a Bot API call's outcome as its result, or as its status and error. */
async function describeBotCall(
  call: Promise<{ status: number; body: BotApiResponse }>,
): Promise<unknown> {
  const { status, body } = await call;
  return body.ok ? body.result : `${status} ${body.description}`;
}

Deno.test('an administrator account approves a request, which bots receive from the account', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    api,
    ada,
    kay,
    grace,
    hopper,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    supergroupPath,
    readUpdates,
    callBot,
    requestLink,
    getJoinRequests,
    getRequesterContacts,
    getMemberStatus,
    decideAsAccount,
  } = fixture;
  // The inviter prompts Grace, claiming her contact before Kay decides.
  const prompt = await callBot(inviterBot, 'sendMessage', { chat_id: grace.id, text: 'Hi?' });
  const memberCount = async () =>
    (await callBot(inviterBot, 'getChatMemberCount', { chat_id: supergroup.id })).body.result;
  const memberCountBefore = await memberCount() as number;

  // Kay, who administers with the right but did not create the link, approves Grace.
  const approval = await decideAsAccount(kay, grace.id, 'approve');

  assertEquals(
    [prompt.status, approval],
    [200, 204],
    'Expected the inviter to prompt Grace, and Kay to approve her',
  );
  const linkUsage = await requestJson<
    { invite_links: Array<{ member_count: number; pending_join_request_count: number }> }
  >(api, 'GET', `${supergroupPath(ada.id)}/invite-links`);
  assertEquals(
    [
      await getMemberStatus(grace.id),
      await memberCount(),
      await getJoinRequests(),
      await getRequesterContacts(),
      linkUsage.body.invite_links.map(({ member_count, pending_join_request_count }) => [
        member_count,
        pending_join_request_count,
      ]),
    ],
    [
      'member',
      memberCountBefore + 1,
      [[hopper.id, requestLink.invite_link]],
      [[hopper.id, 'open', [inviterBot.bot.id, coInviterBot.bot.id]]],
      [[1, 1]],
    ],
    "Expected Grace to join through the link once, leaving Hopper's request and contact",
  );
  const inviterUpdates = await readUpdates(inviterBot);
  const hiddenLinkUpdates = [
    `chat_member ${grace.id} by ${kay.id}: left -> member via ${
      hiddenInviteLink(requestLink.invite_link)
    }`,
    `joined ${grace.id} by ${grace.id}`,
  ];
  assertEquals(
    [
      describeMembershipUpdates(inviterUpdates),
      describeMembershipUpdates(await readUpdates(coInviterBot)),
      describeMembershipUpdates(await readUpdates(observerBot)),
      describeMembershipUpdates(await readUpdates(memberBot)),
    ],
    [
      [
        `chat_member ${grace.id} by ${kay.id}: left -> member via ${requestLink.invite_link}`,
        `joined ${grace.id} by ${grace.id}`,
      ],
      hiddenLinkUpdates,
      hiddenLinkUpdates,
      [`joined ${grace.id} by ${grace.id}`],
    ],
    "Expected administrators to receive the change from Kay, and every bot Grace's own join",
  );
  const creatorView = inviterUpdates[0]?.chat_member as Record<string, unknown> | undefined;
  assertEquals(
    [creatorView?.from, creatorView?.invite_link],
    [
      { id: kay.id, is_bot: false, first_name: 'Kay' },
      { ...requestLink, pending_join_request_count: 1 },
    ],
    'Expected the creator to see Kay as the actor, with the whole link',
  );
  const { body: { messages } } = await requestJson<
    { messages: Array<{ from: { id: number }; new_chat_members?: Array<{ id: number }> }> }
  >(api, 'GET', `${supergroupPath(grace.id)}/messages`);
  assertEquals(
    [messages.at(-1)?.from.id, messages.at(-1)?.new_chat_members?.map(({ id }) => id)],
    [grace.id, [grace.id]],
    "Expected Grace's history to end with her own join",
  );

  // The approval ended the inviter's grant, and later decisions find Grace a member.
  assertEquals(
    [
      await describeBotCall(callBot(inviterBot, 'sendMessage', { chat_id: grace.id, text: 'Hi' })),
      await decideAsAccount(kay, grace.id, 'approve'),
      await decideAsAccount(ada, grace.id, 'decline'),
      await describeBotCall(
        callBot(inviterBot, 'approveChatJoinRequest', {
          chat_id: supergroup.id,
          user_id: grace.id,
        }),
      ),
      await memberCount(),
    ],
    [
      '400 Bad Request: chat not found',
      409,
      409,
      '400 Bad Request: USER_ALREADY_PARTICIPANT',
      memberCountBefore + 1,
    ],
    'Expected the grant to end, and stale decisions to be refused without another join',
  );
});

Deno.test('the owner declines a request, which leaves the account outside without an update', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    ada,
    kay,
    grace,
    hopper,
    inviterBot,
    coInviterBot,
    observerBot,
    memberBot,
    supergroup,
    readUpdates,
    callBot,
    requestLink,
    useLink,
    getJoinRequests,
    getRequesterContacts,
    getMemberStatus,
    decideAsAccount,
  } = fixture;
  await callBot(inviterBot, 'sendMessage', { chat_id: hopper.id, text: 'Hi?' });

  const decline = await decideAsAccount(ada, hopper.id, 'decline');

  assertEquals(
    [
      decline,
      await getMemberStatus(hopper.id),
      await getJoinRequests(),
      await getRequesterContacts(),
      await readUpdates(inviterBot),
      await readUpdates(coInviterBot),
      await readUpdates(observerBot),
      await readUpdates(memberBot),
      await describeBotCall(callBot(inviterBot, 'sendMessage', { chat_id: hopper.id, text: 'Hi' })),
    ],
    [
      204,
      'left',
      [[grace.id, requestLink.invite_link]],
      [[grace.id, 'open', [inviterBot.bot.id, coInviterBot.bot.id]]],
      [],
      [],
      [],
      [],
      '400 Bad Request: chat not found',
    ],
    "Expected Hopper's request and contact to end, without a membership change or an update",
  );
  assertEquals(
    [
      await decideAsAccount(kay, hopper.id, 'decline'),
      await decideAsAccount(kay, hopper.id, 'approve'),
      await describeBotCall(
        callBot(coInviterBot, 'approveChatJoinRequest', {
          chat_id: supergroup.id,
          user_id: hopper.id,
        }),
      ),
      await getMemberStatus(hopper.id),
    ],
    [404, 404, '400 Bad Request: HIDE_REQUESTER_MISSING', 'left'],
    'Expected later decisions to find no request',
  );
  assertEquals(
    [(await useLink(hopper, requestLink.invite_link)).body.outcome, await getJoinRequests()],
    [
      'join_request_sent',
      [[grace.id, requestLink.invite_link], [hopper.id, requestLink.invite_link]],
    ],
    'Expected Hopper to be able to request again',
  );
});

Deno.test('deciding as an account has an explicit status for each actor, right, target and chat', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    api,
    sessionPath,
    ada,
    kay,
    ned,
    pat,
    grace,
    linus,
    inviterBot,
    coInviterBot,
    supergroup,
    asOwner,
    readUpdates,
    getJoinRequests,
    getRequesterContacts,
    decisionPath,
    decideAsAccount,
  } = fixture;
  const { body: { supergroup: otherSupergroup } } = await requestJson<
    { supergroup: { id: number } }
  >(api, 'POST', `${sessionPath}/accounts/${ada.id}/supergroups`, { title: 'Other team' });
  const requestsBefore = await getJoinRequests();
  const contactsBefore = await getRequesterContacts();
  const decide = async (path: string, body: string) =>
    (await api.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    })).status;
  const approval = JSON.stringify({ decision: 'approve' });

  const malformed = [
    await decide(decisionPath(kay, 'grace'), approval),
    await decide(decisionPath(kay, grace.id, 'team'), approval),
    await decide(decisionPath({ id: 'kay' }, grace.id), approval),
    await decide(decisionPath(kay, grace.id), '{}'),
    await decide(decisionPath(kay, grace.id), JSON.stringify({ decision: 'approved' })),
    await decide(
      decisionPath(kay, grace.id),
      JSON.stringify({ decision: 'approve', reason: 'spam' }),
    ),
    await decide(decisionPath(kay, grace.id), '{"decision":'),
  ];
  const refusals = [
    await decideAsAccount({ id: 999_999_999 }, grace.id, 'approve'),
    await decideAsAccount(inviterBot.bot, grace.id, 'approve'),
    await decideAsAccount(ada, grace.id, 'approve', -1_009_999_999_999),
    await decideAsAccount(ada, grace.id, 'decline', otherSupergroup.id),
    await decideAsAccount(kay, grace.id, 'approve', otherSupergroup.id),
    await decideAsAccount(linus, grace.id, 'approve'),
    await decideAsAccount(pat, grace.id, 'decline'),
    await decideAsAccount(ned, grace.id, 'approve'),
    await decideAsAccount(grace, grace.id, 'approve'),
    await decideAsAccount(kay, linus.id, 'approve'),
    await decideAsAccount(kay, 999_999_999, 'decline'),
    await decideAsAccount(kay, pat.id, 'approve'),
    await decideAsAccount(kay, inviterBot.bot.id, 'decline'),
  ];
  const updatesAfterRefusals = [await readUpdates(inviterBot), await readUpdates(coInviterBot)];
  // Rights count when Kay decides: she loses `can_invite_users`, then her administration.
  await asOwner(`administrators/${kay.id}`, jsonRequest('PUT', { can_delete_messages: true }));
  const afterLosingRight = await decideAsAccount(kay, grace.id, 'approve');
  await asOwner(`administrators/${kay.id}`, { method: 'DELETE' });
  const afterDemotion = await decideAsAccount(kay, grace.id, 'decline');
  // Another session has its own accounts and supergroups, under the same IDs.
  const otherSessionPath = await createSession(api);
  const otherOwner = await createAccount(api, otherSessionPath, 'Ada');
  const { body: { supergroup: otherSessionSupergroup } } = await requestJson<
    { supergroup: { id: number } }
  >(api, 'POST', `${otherSessionPath}/accounts/${otherOwner.id}/supergroups`, { title: 'Team' });
  const otherSessionDecision = await decide(
    `${otherSessionPath}/accounts/${otherOwner.id}/conversations/supergroup/${otherSessionSupergroup.id}/join-requests/${grace.id}/decision`,
    approval,
  );

  assertEquals(
    [
      malformed,
      refusals,
      updatesAfterRefusals,
      afterLosingRight,
      afterDemotion,
      [otherOwner.id, otherSessionSupergroup.id, otherSessionDecision],
    ],
    [
      [400, 400, 400, 400, 400, 400, 400],
      [404, 404, 404, 404, 403, 403, 403, 403, 403, 404, 404, 409, 409],
      [[], []],
      403,
      403,
      [ada.id, supergroup.id, 404],
    ],
    'Expected each refusal in the order TDLib and then Telegram check them, without an update',
  );
  assertEquals(
    [await getJoinRequests(), await getRequesterContacts()],
    [requestsBefore, contactsBefore],
    'Expected the refusals to keep both requests with their contacts',
  );
});

Deno.test('competing account and bot decisions let one win, admitting the requester once', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    api,
    sessionPath,
    ada,
    kay,
    grace,
    hopper,
    inviterBot,
    coInviterBot,
    observerBot,
    supergroup,
    readUpdates,
    callBot,
    getJoinRequests,
    getMemberStatus,
    decideAsAccount,
  } = fixture;
  const memberCount = async () =>
    (await callBot(inviterBot, 'getChatMemberCount', { chat_id: supergroup.id })).body.result;
  const memberCountBefore = await memberCount() as number;
  const decideAsBot = (
    bot: FixtureBot,
    method: 'approveChatJoinRequest' | 'declineChatJoinRequest',
    userId: number,
  ) => describeBotCall(callBot(bot, method, { chat_id: supergroup.id, user_id: userId }));
  const succeeded = (outcome: unknown) => outcome === 204 || outcome === true;

  // Two accounts and a bot approve Grace at the same time.
  const graceDecisions = await Promise.all([
    decideAsAccount(kay, grace.id, 'approve'),
    decideAsBot(inviterBot, 'approveChatJoinRequest', grace.id),
    decideAsAccount(ada, grace.id, 'approve'),
  ]);
  // The owner declines Hopper while a bot approves him.
  const hopperDecisions = await Promise.all([
    decideAsAccount(ada, hopper.id, 'decline'),
    decideAsBot(coInviterBot, 'approveChatJoinRequest', hopper.id),
  ]);
  const hopperApproved = succeeded(hopperDecisions[1]);
  const activity = await requestJson<{ entries: Array<Record<string, unknown>> }>(
    api,
    'GET',
    `${sessionPath}/bot-activity?method=approveChatJoinRequest`,
  );

  assertEquals(
    [graceDecisions.filter(succeeded).length, hopperDecisions.filter(succeeded).length],
    [1, 1],
    `Expected one decision of each request to succeed, received ${
      JSON.stringify([graceDecisions, hopperDecisions])
    }`,
  );
  const graceLosers = graceDecisions.filter((outcome) => !succeeded(outcome));
  assertEquals(
    [graceLosers, hopperDecisions.filter((outcome) => !succeeded(outcome))],
    [
      graceLosers.map((outcome) =>
        typeof outcome === 'number' ? 409 : '400 Bad Request: USER_ALREADY_PARTICIPANT'
      ),
      [hopperApproved ? 409 : '400 Bad Request: HIDE_REQUESTER_MISSING'],
    ],
    'Expected each losing decision to find the request decided',
  );
  assertEquals(
    [
      await getMemberStatus(grace.id),
      await getMemberStatus(hopper.id),
      await memberCount(),
      await getJoinRequests(),
      describeMembershipUpdates(await readUpdates(observerBot)).map((update) =>
        update.split(' by ')[0]
      ),
      activity.body.entries.length,
    ],
    [
      'member',
      hopperApproved ? 'member' : 'left',
      memberCountBefore + (hopperApproved ? 2 : 1),
      [],
      [
        `chat_member ${grace.id}`,
        `joined ${grace.id}`,
        ...(hopperApproved ? [`chat_member ${hopper.id}`, `joined ${hopper.id}`] : []),
      ],
      2,
    ],
    'Expected each approved account to join once, with one update and one service message',
  );
});

Deno.test("an account's approval keeps the requester's restriction and the revoked link", async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    api,
    ada,
    kay,
    grace,
    inviterBot,
    supergroup,
    supergroupPath,
    asOwner,
    readUpdates,
    callBot,
    requestLink,
    decideAsAccount,
  } = fixture;
  await asOwner(
    `restrictions/${grace.id}`,
    jsonRequest('PUT', { permissions: { can_send_messages: true } }),
  );
  const revocation = await callBot(inviterBot, 'revokeChatInviteLink', {
    chat_id: supergroup.id,
    invite_link: requestLink.invite_link,
  });
  await readUpdates(inviterBot);

  const approval = await decideAsAccount(kay, grace.id, 'approve');
  const member = (await callBot(inviterBot, 'getChatMember', {
    chat_id: supergroup.id,
    user_id: grace.id,
  })).body.result as { status: string; is_member: boolean };
  const [chatMemberUpdate] = await readUpdates(inviterBot);
  const linkUsage = await requestJson<
    { invite_links: Array<{ member_count: number; is_revoked: boolean }> }
  >(api, 'GET', `${supergroupPath(ada.id)}/invite-links`);

  assertEquals(
    [
      revocation.status,
      approval,
      [member.status, member.is_member],
      (chatMemberUpdate?.chat_member as { invite_link?: { is_revoked: boolean } } | undefined)
        ?.invite_link?.is_revoked,
      linkUsage.body.invite_links.map(({ member_count, is_revoked }) => [member_count, is_revoked]),
    ],
    [200, 204, ['restricted', true], true, [[1, true]]],
    'Expected Grace to join restricted through the revoked link, which counts her',
  );
});

Deno.test('a requester that started a chat with a bot keeps it after an account decides', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    api,
    sessionPath,
    ada,
    kay,
    grace,
    hopper,
    linus,
    inviterBot,
    coInviterBot,
    callBot,
    requestLink,
    useLink,
    decideAsAccount,
  } = fixture;
  // Linus starts a chat with the inviter, then requests to join.
  await expectStatus(
    api.request(
      `${sessionPath}/accounts/${linus.id}/messages`,
      jsonRequest('POST', { to: { type: 'private', botId: inviterBot.bot.id }, text: '/start' }),
    ),
    201,
    'Expected Linus to start a chat with the inviter',
  );
  await useLink(linus, requestLink.invite_link);
  const send = async (bot: FixtureBot, chatId: number) => {
    const outcome = await describeBotCall(
      callBot(bot, 'sendMessage', { chat_id: chatId, text: 'Welcome' }),
    );
    return typeof outcome === 'string' ? outcome : 'sent';
  };

  const decisions = [
    await decideAsAccount(kay, linus.id, 'approve'),
    await decideAsAccount(ada, grace.id, 'decline'),
    await decideAsAccount(kay, hopper.id, 'approve'),
  ];

  assertEquals(
    [
      decisions,
      await send(inviterBot, linus.id),
      await send(coInviterBot, linus.id),
      await send(inviterBot, grace.id),
      await send(inviterBot, hopper.id),
    ],
    [
      [204, 204, 204],
      'sent',
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
      '400 Bad Request: chat not found',
    ],
    'Expected only the chat Linus started to stay open after the decisions',
  );
});

/** What the gatekeeper bot's own approval and its welcome to the requester answered. */
interface GatekeeperApprovalOutcome {
  /** `ok`, or the error the approval failed with. */
  readonly approval: string;
  /** `ok`, or the error the welcome message failed with. */
  readonly welcome: string;
}

/**
 * Serves the inviter as a grammY bot through its webhook: it prompts each requester with an
 * `I am` button, and once the requester presses it, approves the request and welcomes the
 * requester, catching the errors of both calls. Each promise settles with the first such event,
 * which lets tests wait for what the bot observed instead of sleeping.
 */
async function serveGatekeeperBot(
  { api, sessionPath, inviterBot }: {
    readonly api: TestInProcessEmulator;
    readonly sessionPath: string;
    readonly inviterBot: FixtureBot;
  },
) {
  const grammyBot = new Bot(inviterBot.token, {
    client: {
      apiRoot: `${TEST_PUBLIC_ORIGIN}${sessionPath}/bot-api`,
      fetch: api.fetch,
    },
  });
  const requestChatIds = new Map<number, number>();
  const promptSent = Promise.withResolvers<number>();
  const memberObserved = Promise.withResolvers<Record<string, unknown>>();
  const approvalAttempted = Promise.withResolvers<GatekeeperApprovalOutcome>();
  const describeCall = async (call: () => Promise<unknown>) => {
    try {
      await call();
      return 'ok';
    } catch (error) {
      return error instanceof GrammyError ? error.description : String(error);
    }
  };
  grammyBot.on('chat_join_request', async (context) => {
    requestChatIds.set(context.from.id, context.chat.id);
    const prompt = await context.api.sendMessage(
      context.chatJoinRequest.user_chat_id,
      'Are you human?',
      { reply_markup: { inline_keyboard: [[{ text: 'I am', callback_data: 'human' }]] } },
    );
    promptSent.resolve(prompt.message_id);
  });
  grammyBot.on('chat_member', (context) => {
    memberObserved.resolve(context.chatMember as unknown as Record<string, unknown>);
  });
  grammyBot.callbackQuery('human', async (context) => {
    const chatId = requestChatIds.get(context.from.id);
    const approval = chatId === undefined
      ? 'no request'
      : await describeCall(() => context.api.approveChatJoinRequest(chatId, context.from.id));
    const welcome = await describeCall(() => context.api.sendMessage(context.from.id, 'Welcome!'));
    await context.answerCallbackQuery();
    approvalAttempted.resolve({ approval, welcome });
  });
  const handleWebhookRequest = webhookCallback(grammyBot, 'std/http');
  const webhookServer = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen: () => {} },
    (request) => handleWebhookRequest(request),
  );
  // Updates the fixture caused before the bot listened are not the bot's to handle.
  await grammyBot.api.setWebhook(`http://127.0.0.1:${webhookServer.addr.port}/webhook`, {
    allowed_updates: ['chat_join_request', 'chat_member', 'callback_query'],
    drop_pending_updates: true,
  });
  /** Presses the prompt's button as the requester, answering the response status. */
  const pressPromptButton = async (requester: FixtureAccount, promptMessageId: number) =>
    (await requestJson(api, 'POST', `${sessionPath}/accounts/${requester.id}/callback-queries`, {
      chat: { type: 'private', botId: inviterBot.bot.id },
      message_id: promptMessageId,
      callback_data: 'human',
    })).status;

  return {
    promptSent: () => withinFiveSeconds(promptSent.promise, 'the prompt'),
    memberObserved: () => withinFiveSeconds(memberObserved.promise, 'a membership change'),
    approvalAttempted: () => withinFiveSeconds(approvalAttempted.promise, "the bot's approval"),
    pressPromptButton,
    /** Ends the session, which stops its deliveries, then the webhook server. */
    stop: async () => {
      await api.request(sessionPath, { method: 'DELETE' });
      await webhookServer.shutdown();
    },
  };
}

Deno.test('a grammY bot finds its approval stale once an administrator account decided', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    kay,
    grace,
    supergroup,
    requestLink,
    useLink,
    getMemberStatus,
    getRequesterContacts,
    decideAsAccount,
  } = fixture;
  // Grace's fixture request came before the bot listened, so she requests again once it does.
  await decideAsAccount(kay, grace.id, 'decline');
  const gatekeeper = await serveGatekeeperBot(fixture);
  try {
    await useLink(grace, requestLink.invite_link);
    const promptMessageId = await gatekeeper.promptSent();

    // Kay approves Grace while the bot waits for her answer, which comes afterwards.
    const approval = await decideAsAccount(kay, grace.id, 'approve');
    const observed = await gatekeeper.memberObserved();
    const press = await gatekeeper.pressPromptButton(grace, promptMessageId);
    const outcome = await gatekeeper.approvalAttempted();

    assertEquals(
      [
        approval,
        (observed.chat as { id: number }).id,
        (observed.from as { id: number }).id,
        (observed.new_chat_member as { user: { id: number }; status: string }).status,
        (observed.invite_link as { invite_link: string }).invite_link,
        press,
        outcome,
        await getMemberStatus(grace.id),
        (await getRequesterContacts()).filter(([userId]) => userId === grace.id),
      ],
      [
        204,
        supergroup.id,
        kay.id,
        'member',
        requestLink.invite_link,
        201,
        {
          approval: 'Bad Request: USER_ALREADY_PARTICIPANT',
          welcome: 'Bad Request: chat not found',
        },
        'member',
        [],
      ],
      "Expected the bot to see Kay's approval, then find its own stale and its grant ended",
    );
  } finally {
    await gatekeeper.stop();
  }
});

Deno.test('a grammY bot keeps the chat a requester started after the owner declines', async () => {
  await using fixture = await createAccountDecisionFixture();
  const {
    api,
    sessionPath,
    ada,
    grace,
    inviterBot,
    requestLink,
    useLink,
    getMemberStatus,
    getJoinRequests,
    decideAsAccount,
  } = fixture;
  // Grace starts a chat with the bot, then requests again once the bot listens.
  await decideAsAccount(ada, grace.id, 'decline');
  await expectStatus(
    api.request(
      `${sessionPath}/accounts/${grace.id}/messages`,
      jsonRequest('POST', { to: { type: 'private', botId: inviterBot.bot.id }, text: '/start' }),
    ),
    201,
    'Expected Grace to start a chat with the bot',
  );
  const gatekeeper = await serveGatekeeperBot(fixture);
  try {
    await useLink(grace, requestLink.invite_link);
    const promptMessageId = await gatekeeper.promptSent();

    // Ada declines Grace while the bot waits for her answer, which comes afterwards.
    const decline = await decideAsAccount(ada, grace.id, 'decline');
    const press = await gatekeeper.pressPromptButton(grace, promptMessageId);
    const outcome = await gatekeeper.approvalAttempted();

    assertEquals(
      [
        decline,
        press,
        outcome,
        await getMemberStatus(grace.id),
        (await getJoinRequests()).filter(([userId]) => userId === grace.id),
      ],
      [204, 201, { approval: 'Bad Request: HIDE_REQUESTER_MISSING', welcome: 'ok' }, 'left', []],
      'Expected the bot to find the request declined, and still write to the chat Grace started',
    );
  } finally {
    await gatekeeper.stop();
  }
});

Deno.test('one bot prompt to a requester claims every pending requester contact that bot may claim across supergroups', async () => {
  await using fixture = await createJoinRequestFixture();
  const {
    api,
    sessionPath,
    ada,
    grace,
    inviterBot,
    coInviterBot,
    supergroup,
    callBot,
    requestLink,
    useLink,
    getRequesterContacts,
  } = fixture;

  // Create a second supergroup where both inviterBot and coInviterBot can approve join requests.
  const { body: { supergroup: secondGroup } } = await requestJson<{ supergroup: { id: number } }>(
    api,
    'POST',
    `${sessionPath}/accounts/${ada.id}/supergroups`,
    { title: 'Second Team' },
  );
  const secondGroupPath =
    `${sessionPath}/accounts/${ada.id}/conversations/supergroup/${secondGroup.id}`;
  for (const bot of [inviterBot, coInviterBot]) {
    await expectStatus(
      api.request(`${secondGroupPath}/members/${bot.bot.id}`, { method: 'PUT' }),
      204,
      'Expected bot added to second supergroup',
    );
    await expectStatus(
      api.request(
        `${secondGroupPath}/administrators/${bot.bot.id}`,
        jsonRequest('PUT', { can_invite_users: true }),
      ),
      204,
      'Expected bot promoted in second supergroup',
    );
  }
  const secondLink = (await callBot(inviterBot, 'createChatInviteLink', {
    chat_id: secondGroup.id,
    creates_join_request: true,
  })).body.result as CreatedInviteLink;

  // Grace requests to join both supergroups, giving both bots open contact grants on both.
  await useLink(grace, requestLink.invite_link);
  await useLink(grace, secondLink.invite_link);

  // One message from inviterBot claims BOTH pending contacts; coInviterBot can no longer write.
  const prompt = await callBot(inviterBot, 'sendMessage', {
    chat_id: grace.id,
    text: 'Please verify',
  });
  const secondBotAttempt = await callBot(coInviterBot, 'sendMessage', {
    chat_id: grace.id,
    text: 'Too late',
  });
  const secondGroupContacts = (await requestJson<{
    join_requests: Array<
      { user_id: number; requester_contact: { status: string; bot_ids: number[] } }
    >;
  }>(api, 'GET', `${secondGroupPath}/join-requests`)).body.join_requests.map((
    { user_id, requester_contact },
  ) => [user_id, requester_contact.status, requester_contact.bot_ids]);

  assertEquals(
    [
      prompt.status,
      secondBotAttempt.status,
      await getRequesterContacts(),
      secondGroupContacts,
    ],
    [
      200,
      400,
      [[grace.id, 'claimed', [inviterBot.bot.id]]],
      [[grace.id, 'claimed', [inviterBot.bot.id]]],
    ],
    `Expected one prompt in ${supergroup.id}/${secondGroup.id} to claim both open contacts`,
  );
});

/** Waits for `promise`, failing the test when it takes longer than five seconds. */
async function withinFiveSeconds<Value>(promise: Promise<Value>, awaited: string): Promise<Value> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  return await Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timeoutId = setTimeout(
        () => reject(new Error(`Expected ${awaited} within five seconds`)),
        5_000,
      );
    }),
  ]).finally(() => clearTimeout(timeoutId));
}
