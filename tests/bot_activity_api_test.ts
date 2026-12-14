import { assertEquals } from '@std/assert';
import { Bot } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.48.0/src/bot.ts';
import { webhookCallback } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.48.0/src/convenience/webhook.ts';
import { callBotApi } from './support/bot_api_requests.ts';
import {
  createSession,
  createTestInProcessEmulator,
  type EmulationApi,
  requestJson,
  TEST_PUBLIC_ORIGIN,
} from './support/emulation_api.ts';
import { createAccount, createBot } from './support/http_fixtures.ts';
import { expectSettlementWithin } from './support/settlement.ts';

interface BotActivityReadBody {
  readonly entries: ReadonlyArray<Record<string, unknown>>;
  readonly head_position: number;
}

Deno.test('GET bot-activity records calls with their answers, apart from getUpdates', async () => {
  await using fixture = await createFixture();
  const { api, activityPath, botApiPath, bot, account, sendText } = fixture;
  await sendText('/start');
  await callBotApi(api, `${botApiPath}/getUpdates`, {});
  await callBotApi(api, `${botApiPath}/SENDMESSAGE`, { chat_id: account.id, text: 'Hello' });
  await callBotApi(api, `${botApiPath}/sendMessage`, { chat_id: account.id, text: '' });
  await callBotApi(api, `${botApiPath}/notAMethod`, { chat_id: account.id });
  await api.request(`${botApiPath}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{',
  });
  const upload = new FormData();
  upload.append('chat_id', String(account.id));
  upload.append('document', new File(['report'], 'report.txt'));
  await api.request(`${botApiPath}/sendDocument`, { method: 'POST', body: upload });

  const { entries } = await readActivity(api, `${activityPath}?kind=bot_api_call`);
  const summary = entries.map((entry) => [
    entry.bot_id,
    entry.method,
    entry.requested_method,
    entry.via,
    entry.parameters,
    entry.uploaded_files,
    entry.chat_id,
    (entry.answer as { ok: boolean; error_code?: number }).error_code ?? 200,
  ]);
  assertEquals(summary, [
    [
      bot.id,
      'sendMessage',
      'SENDMESSAGE',
      'http',
      {
        chat_id: String(account.id),
        text: 'Hello',
      },
      [],
      account.id,
      200,
    ],
    [
      bot.id,
      'sendMessage',
      'sendMessage',
      'http',
      {
        chat_id: String(account.id),
        text: '',
      },
      [],
      account.id,
      400,
    ],
    [
      bot.id,
      'notAMethod',
      'notAMethod',
      'http',
      {
        chat_id: String(account.id),
      },
      [],
      account.id,
      404,
    ],
    [bot.id, 'sendMessage', 'sendMessage', 'http', {}, [], undefined, 400],
    [
      bot.id,
      'sendDocument',
      'sendDocument',
      'http',
      { chat_id: String(account.id) },
      [{
        field_name: 'document',
        file_name: 'report.txt',
        size_bytes: 6,
      }],
      account.id,
      200,
    ],
  ], 'Expected every call but getUpdates to be recorded with its answer');

  const reply = entries[0].answer as { ok: boolean; result: { text: string } };
  if (!reply.ok || reply.result.text !== 'Hello') {
    throw new Error('Expected a call to be recorded with the result the bot received');
  }
});

Deno.test('Bot API paths without a method name return 404 without poisoning bot-activity reads', async () => {
  await using emulator = createTestInProcessEmulator();
  const { result: session } = await emulator.client.createSession();
  const { result: { token } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const botApiPath = `/sessions/${session.id}/bot-api/bot${token}`;
  const invalidTokenPath = `/sessions/${session.id}/bot-api/bot999:invalid`;

  const getMeResponse = await emulator.request(`${botApiPath}/getMe`);
  assertEquals(getMeResponse.status, 200);
  await getMeResponse.body?.cancel();

  const emptyGetResponse = await emulator.request(`${botApiPath}/`);
  assertEquals(emptyGetResponse.status, 404);
  assertEquals(await emptyGetResponse.json(), {
    ok: false,
    error_code: 404,
    description: 'Not Found: method not found',
  });

  const emptyPostResponse = await emulator.request(`${botApiPath}/`, { method: 'POST' });
  assertEquals(emptyPostResponse.status, 404);
  assertEquals(await emptyPostResponse.json(), {
    ok: false,
    error_code: 404,
    description: 'Not Found: method not found',
  });

  // Invalid tokens are still rejected before method dispatch on trailing-slash paths.
  const unauthorizedResponse = await emulator.request(`${invalidTokenPath}/`);
  assertEquals(unauthorizedResponse.status, 401);
  assertEquals(await unauthorizedResponse.json(), {
    ok: false,
    error_code: 401,
    description: 'Unauthorized',
  });

  const unknownMethodResponse = await emulator.request(`${botApiPath}/unknownMethod`, {
    method: 'POST',
  });
  assertEquals(unknownMethodResponse.status, 404);
  await unknownMethodResponse.body?.cancel();

  const rawActivity = await readActivity(emulator, `/sessions/${session.id}/bot-activity`);
  assertEquals(
    [
      rawActivity.head_position,
      rawActivity.entries.map((entry) => [
        entry.position,
        entry.method,
        entry.requested_method,
      ]),
    ],
    [
      2,
      [
        [1, 'getMe', 'getMe'],
        [2, 'unknownMethod', 'unknownMethod'],
      ],
    ],
    'Expected empty method paths to be skipped while keeping named unknown methods recorded',
  );

  const activity = session.botActivity();
  const firstEntry = await activity.waitFor({}, { after: 0, timeoutMs: 0 });
  const secondEntry = await activity.waitFor({}, { after: firstEntry, timeoutMs: 0 });
  assertEquals(
    [
      firstEntry.position,
      firstEntry.kind === 'bot_api_call' ? firstEntry.method : undefined,
      secondEntry.position,
      secondEntry.kind === 'bot_api_call' ? secondEntry.method : undefined,
      secondEntry.kind === 'bot_api_call' ? secondEntry.requested_method : undefined,
    ],
    [1, 'getMe', 2, 'unknownMethod', 'unknownMethod'],
    'Expected unfiltered typed bot-activity reads to decode every recorded entry cleanly',
  );
});

Deno.test('GET bot-activity records deliveries and confirmations of polled updates', async () => {
  await using fixture = await createFixture();
  const { api, activityPath, botApiPath, bot, account, sendText } = fixture;
  await sendText('/start');
  const { body } = await callBotApi(api, `${botApiPath}/getUpdates`, {});
  const updateId = (body as { result: Array<{ update_id: number }> }).result[0].update_id;
  await callBotApi(api, `${botApiPath}/getUpdates`, { offset: updateId + 1 });

  const { entries } = await readActivity(api, activityPath);
  assertEquals(
    entries.map(({ position, kind, bot_id, via, chat_id, user_id }) => [
      position,
      kind,
      bot_id,
      via,
      chat_id,
      user_id,
    ]),
    [
      [1, 'update_delivered', bot.id, 'polling', account.id, account.id],
      [2, 'update_confirmed', bot.id, 'polling', account.id, account.id],
    ],
    'Expected the polled update to be delivered, then confirmed',
  );
  const delivered = entries[0].update as { update_id: number; message: { text: string } };
  if (
    delivered.update_id !== updateId || delivered.message.text !== '/start' ||
    entries[1].update_id !== updateId
  ) {
    throw new Error('Expected the entries to carry the update and its ID');
  }
});

Deno.test('GET bot-activity filters entries by query parameters', async () => {
  await using fixture = await createFixture();
  const { api, activityPath, botApiPath, account, sendText } = fixture;
  await sendText('/start');
  await callBotApi(api, `${botApiPath}/getUpdates`, {});
  await callBotApi(api, `${botApiPath}/sendMessage`, { chat_id: account.id, text: 'One' });
  await callBotApi(api, `${botApiPath}/sendMessage`, { chat_id: account.id, text: 'Two' });
  await callBotApi(api, `${botApiPath}/sendMessage`, { chat_id: 1, text: 'Nobody' });

  const cases = [
    { query: 'method=SendMessage', expected: [2, 3, 4] },
    { query: 'method=sendMessage&parameters[text]=Two', expected: [3] },
    { query: `chat_id=${account.id}`, expected: [1, 2, 3] },
    { query: `user_id=${account.id}`, expected: [1] },
    { query: 'update_id=1', expected: [1] },
    { query: 'update_id=2', expected: [] },
    { query: 'ok=false', expected: [4] },
    { query: 'kind=update_delivered', expected: [1] },
    { query: 'after=1&before=4', expected: [2, 3] },
    { query: 'after=1&limit=1', expected: [2] },
    { query: `bot_id=${account.id}`, expected: [] },
  ];
  for (const { query, expected } of cases) {
    const { entries, head_position } = await readActivity(api, `${activityPath}?${query}`);
    assertEquals(
      entries.map(({ position }) => position),
      expected,
      `Expected ${query} to find ${JSON.stringify(expected)}`,
    );
    if (head_position !== 4) {
      throw new Error(`Expected ${query} to report head position 4`);
    }
  }
});

Deno.test('GET bot-activity filters by a parameter whose name has a line break', async () => {
  await using fixture = await createFixture();
  const { api, activityPath, botApiPath, account } = fixture;
  await callBotApi(api, `${botApiPath}/sendMessage`, {
    chat_id: account.id,
    text: 'One',
    'x\ny': 'match',
  });
  await callBotApi(api, `${botApiPath}/sendMessage`, {
    chat_id: account.id,
    text: 'Two',
    'x\ny': 'other',
  });

  const { entries } = await readActivity(api, `${activityPath}?parameters[x%0Ay]=match`);
  assertEquals(
    entries.map(({ position }) => position),
    [1],
    'Expected a percent-encoded line break to name the recorded parameter',
  );
});

Deno.test('GET bot-activity finds calls of a method by an older name of it', async () => {
  await using fixture = await createFixture();
  const { api, activityPath, botApiPath } = fixture;
  await callBotApi(api, `${botApiPath}/getChatMembersCount`, { chat_id: 1 });

  const { entries } = await readActivity(api, `${activityPath}?method=getChatMemberCount`);
  const legacyEntries = await readActivity(api, `${activityPath}?method=getChatMembersCount`);
  if (
    entries.length !== 1 || legacyEntries.entries.length !== 1 ||
    entries[0].method !== 'getChatMemberCount' ||
    entries[0].requested_method !== 'getChatMembersCount'
  ) {
    throw new Error('Expected a call by an older name to be found by either name');
  }
});

Deno.test('GET bot-activity rejects malformed queries and positions beyond the head', async () => {
  await using fixture = await createFixture();
  const { api, activityPath } = fixture;
  const cases = [
    'unknown=1',
    'after=0&after=1',
    'parameters[text]=a&parameters[text]=b',
    'parameters[]=a',
    'parameters[x%0Ay]=a&parameters[x%0Ay]=b',
    'parameters=a',
    'parameters[text=a',
    'parameterstext]=a',
    'parameters[text]x=a',
    'after=-1',
    'after=1',
    'before=2',
    'after=0&before=0',
    'before=1&wait_ms=0',
    'before=1&wait_ms=0&limit=0',
    'before=1&wait_ms=10',
    'wait_ms=600001',
    'limit=1001',
    'ok=yes',
    'update_id=first',
    'kind=update',
    'method=',
  ];
  for (const query of cases) {
    const response = await api.request(`${activityPath}?${query}`);
    if (response.status !== 400) {
      throw new Error(`Expected ${query} to be rejected, received ${response.status}`);
    }
  }
  const boundedZeroWait = await api.request(`${activityPath}?before=1&wait_ms=0`);
  assertEquals(
    [boundedZeroWait.status, await boundedZeroWait.json()],
    [
      400,
      {
        reason: 'invalid_request',
        issues: [{
          source: 'query',
          path: ['wait_ms'],
          code: 'invalid_value',
          message: 'A read of a range that ends does not wait',
        }],
      },
    ],
  );
  const badBoundsAndWait = await api.request(`${activityPath}?after=0&before=0&wait_ms=0`);
  assertEquals(
    [
      badBoundsAndWait.status,
      (await badBoundsAndWait.json()).issues.map((
        { source, path, code }: { source: string; path: (string | number)[]; code: string },
      ) => [source, path, code]),
    ],
    [
      400,
      [
        ['query', ['before'], 'too_small'],
      ],
    ],
  );
  const invertedBoundsAndWait = await api.request(`${activityPath}?after=1&before=1&wait_ms=0`);
  assertEquals(
    [
      invertedBoundsAndWait.status,
      (await invertedBoundsAndWait.json()).issues.map((
        { source, path, code }: { source: string; path: (string | number)[]; code: string },
      ) => [source, path, code]),
    ],
    [
      400,
      [
        ['query', ['before'], 'invalid_value'],
        ['query', ['wait_ms'], 'invalid_value'],
      ],
    ],
  );
  const emptyRange = await api.request(`${activityPath}?after=0&before=1`);
  if (emptyRange.status !== 200) {
    throw new Error('Expected a range ending just after the head to be read');
  }
  const unboundedZeroWait = await api.request(`${activityPath}?after=0&wait_ms=0`);
  if (unboundedZeroWait.status !== 200) {
    throw new Error('Expected an unbounded read with wait_ms=0 to succeed');
  }
  const omittedWait = await api.request(`${activityPath}?after=0`);
  if (omittedWait.status !== 200) {
    throw new Error('Expected an unbounded read without wait_ms to succeed');
  }
});

Deno.test('GET bot-activity holds a read until a matching entry is recorded', async () => {
  await using fixture = await createFixture();
  const { api, activityPath, botApiPath, account, sendText } = fixture;
  const heldRead = readActivity(api, `${activityPath}?method=sendMessage&wait_ms=10000`);

  await sendText('/start');
  await callBotApi(api, `${botApiPath}/sendMessage`, { chat_id: account.id, text: 'Hello' });

  const { entries } = await expectSettlementWithin(
    heldRead,
    1_000,
    'Expected the held read to be answered once the call was recorded',
  );
  if (entries.length !== 1 || entries[0].method !== 'sendMessage') {
    throw new Error('Expected the held read to find the call');
  }
});

Deno.test('DELETE /sessions/:sessionId answers held bot activity reads', async () => {
  await using fixture = await createFixture();
  const { api, sessionPath, activityPath } = fixture;
  const heldRead = readActivity(api, `${activityPath}?wait_ms=600000`);

  await api.request(sessionPath, { method: 'DELETE' });
  const { entries } = await expectSettlementWithin(
    heldRead,
    1_000,
    'Expected ending the session to answer the held read at once',
  );
  if (entries.length !== 0) {
    throw new Error('Expected the held read to find nothing');
  }
});

Deno.test('GET bot-activity records a webhook reply after the confirmation of its update', async () => {
  await using emulator = createTestInProcessEmulator();
  await using fixture = await createFixture(
    emulator,
  );
  const { api, sessionPath, activityPath, createdBot, account, sendText } = fixture;
  const grammyBot = new Bot(createdBot.token, {
    client: {
      apiRoot: `${TEST_PUBLIC_ORIGIN}${sessionPath}/bot-api`,
      fetch: emulator.fetch,
      canUseWebhookReply: (method) => method === 'sendMessage',
    },
  });
  grammyBot.command('start', (context) => context.reply('Hello through the webhook reply!'));
  const handleWebhookRequest = webhookCallback(grammyBot, 'std/http');
  const webhookServer = Deno.serve(
    { hostname: '127.0.0.1', port: 0, onListen: () => {} },
    (request) => handleWebhookRequest(request),
  );

  try {
    await grammyBot.init();
    await grammyBot.api.setWebhook(`http://127.0.0.1:${webhookServer.addr.port}/webhook`);
    const { head_position: start } = await readActivity(api, `${activityPath}?limit=0`);
    await sendText('/start');
    // The complete answer confirms the update; the method it names runs afterwards.
    await expectSettlementWithin(
      readActivity(api, `${activityPath}?after=${start}&kind=bot_api_call&wait_ms=5000`),
      5_000,
      "Expected the webhook answer's method to run",
    );

    const { entries } = await readActivity(api, `${activityPath}?after=${start}`);
    assertEquals(
      entries.map(({ kind, via, method, chat_id }) => [kind, via, method, chat_id]),
      [
        ['update_delivered', 'webhook', undefined, account.id],
        ['update_confirmed', 'webhook', undefined, account.id],
        ['bot_api_call', 'webhook_reply', 'sendMessage', account.id],
      ],
      'Expected the reply to be recorded after the confirmation it does not hold up',
    );
  } finally {
    await api.request(sessionPath, { method: 'DELETE' });
    await webhookServer.shutdown();
  }
});

/**
 * Creates a session holding a bot and an account that can message it, on `sharedApi` or else on an
 * emulator of its own, which disposing of the fixture disposes of.
 */
async function createFixture(sharedApi?: EmulationApi) {
  await using disposalOnFailure = new AsyncDisposableStack();
  const api = sharedApi ?? disposalOnFailure.use(createTestInProcessEmulator());
  const sessionPath = await createSession(api);
  const { botApiPath, ...createdBot } = await createBot(api, sessionPath, 'test_bot');
  const account = await createAccount(api, sessionPath, 'Ada');

  const sendText = async (text: string) => {
    const { status } = await requestJson(
      api,
      'POST',
      `${sessionPath}/accounts/${account.id}/messages`,
      {
        to: { type: 'private', botId: createdBot.bot.id },
        text,
      },
    );
    if (status !== 201) {
      throw new Error(`Expected "${text}" to be sent, received ${status}`);
    }
  };

  const emulatorDisposal = disposalOnFailure.move();
  return {
    api,
    sessionPath,
    activityPath: `${sessionPath}/bot-activity`,
    botApiPath,
    createdBot,
    bot: createdBot.bot,
    account,
    sendText,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}

async function readActivity(api: EmulationApi, path: string): Promise<BotActivityReadBody> {
  const response = await api.request(path);
  if (response.status !== 200) {
    throw new Error(`Expected GET ${path} to succeed, received ${response.status}`);
  }
  return await response.json() as BotActivityReadBody;
}
