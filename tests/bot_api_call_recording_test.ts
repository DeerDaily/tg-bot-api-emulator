import { assertEquals } from '@std/assert';
import { z } from 'zod';
import { botApiCallEntrySchema } from '../src/api/contracts/bot_activity.ts';
import {
  createTestSession,
  type EmulationApi,
  requestJson,
  requestJsonWithSchema,
} from './support/emulation_api.ts';
import { createBot } from './support/http_fixtures.ts';

const botApiCallActivityPageSchema = z.strictObject({
  entries: z.array(botApiCallEntrySchema),
  head_position: z.int().min(0),
});

Deno.test('getUpdates calls are not recorded, whatever they are answered, while other Bot API methods are recorded', async () => {
  await using fixture = await createFixture();
  const { api, sessionPath, botApiPath, bot } = fixture;
  await requestJson(api, 'POST', `${sessionPath}/bots/${bot.id}/server-error-responses`, {
    method: 'GETUPDATES',
    error_code: 500,
  });

  const webhookUrl = 'https://bot.example/webhook';
  const statuses = [
    await postBotApi(api, `${botApiPath}/getUpdates`, '{}'),
    await postBotApi(api, `${botApiPath}/GETUPDATES`, '{}'),
    await postBotApi(api, `${botApiPath}/getUpdates`, '{'),
    await postBotApi(api, `${botApiPath}/getUpdates`, '{"limit":"many"}'),
    // Other Bot API methods and unknown near-misses are recorded over HTTP.
    await postBotApi(api, `${botApiPath}/getMe`, '{}'),
    await postBotApi(api, `${botApiPath}/getWebhookInfo`, '{}'),
    await postBotApi(api, `${botApiPath}/setWebhook`, JSON.stringify({ url: webhookUrl })),
    await postBotApi(api, `${botApiPath}/deleteWebhook`, '{}'),
    await postBotApi(api, `${botApiPath}/getUpdate`, '{}'),
  ];
  assertEquals(
    [statuses, await readRecordedCalls(api, sessionPath)],
    [
      [500, 200, 400, 400, 200, 200, 200, 200, 404],
      [
        ['getMe', 'getMe', 'http', {}, 200],
        ['getWebhookInfo', 'getWebhookInfo', 'http', {}, 200],
        ['setWebhook', 'setWebhook', 'http', { url: webhookUrl }, 200],
        ['deleteWebhook', 'deleteWebhook', 'http', {}, 200],
        ['getUpdate', 'getUpdate', 'http', {}, 404],
      ],
    ],
    'Expected every getUpdates call to be answered without recording, and all other calls recorded',
  );
});

Deno.test('Bot API HTTP admission answers and records rejected calls in its order', async () => {
  await using fixture = await createFixture();
  const { api, sessionPath, botApiPath } = fixture;
  const unknownTokenPath = `${sessionPath}/bot-api/bot0:unknown`;

  const answers = [
    // A path without a method segment is rejected before its token is checked.
    await postBotApiForAnswer(api, unknownTokenPath, '{}'),
    // An unknown token is rejected before the method is looked up or the request decoded.
    await postBotApiForAnswer(api, `${unknownTokenPath}/notAMethod`, '{'),
    await postBotApiForAnswer(api, `${unknownTokenPath}/sendMessage`, '{'),
    // An unknown method is rejected even when its request cannot be decoded.
    await postBotApiForAnswer(api, `${botApiPath}/notAMethod`, '{'),
    // An implemented method, under any name it is called by, rejects an undecodable request.
    await postBotApiForAnswer(api, `${botApiPath}/SendMessage`, '{'),
    await postBotApiForAnswer(api, `${botApiPath}/kickChatMember`, '{'),
  ];
  assertEquals(
    answers.map(({ status, error_code, description }) => [
      status,
      error_code,
      status === 400 ? undefined : description,
    ]),
    [
      [404, 404, 'Not Found'],
      [401, 401, 'Unauthorized'],
      [401, 401, 'Unauthorized'],
      [404, 404, 'Not Found: method not found'],
      [400, 400, undefined],
      [400, 400, undefined],
    ],
    'Expected each call to be rejected by the first check it fails',
  );
  assertEquals(
    await readRecordedCalls(api, sessionPath),
    [
      ['notAMethod', 'notAMethod', 'http', {}, 404],
      ['sendMessage', 'SendMessage', 'http', {}, 400],
      ['banChatMember', 'kickChatMember', 'http', {}, 400],
    ],
    "Expected only the authenticated bot's calls to be recorded, without parameters",
  );
});

/** Creates a session holding a bot. */
async function createFixture() {
  await using disposalOnFailure = new AsyncDisposableStack();
  const { api, sessionPath } = disposalOnFailure.use(await createTestSession());
  const { botApiPath, bot } = await createBot(api, sessionPath, 'test_bot');
  const emulatorDisposal = disposalOnFailure.move();
  return {
    api,
    sessionPath,
    botApiPath,
    bot,
    [Symbol.asyncDispose]: () => emulatorDisposal.disposeAsync(),
  };
}

async function postBotApi(api: EmulationApi, path: string, body: string): Promise<number> {
  return (await postBotApiForAnswer(api, path, body)).status;
}

async function postBotApiForAnswer(
  api: EmulationApi,
  path: string,
  body: string,
): Promise<{ status: number; error_code?: number; description?: string }> {
  const response = await api.request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body,
  });
  const answer = await response.json() as { error_code?: number; description?: string };
  return { status: response.status, ...answer };
}

/** Reads the session's recorded Bot API calls, each as its names, transport, parameters, status. */
async function readRecordedCalls(api: EmulationApi, sessionPath: string): Promise<unknown[]> {
  const { status, body } = await requestJsonWithSchema(
    api,
    'GET',
    `${sessionPath}/bot-activity?kind=bot_api_call`,
    botApiCallActivityPageSchema,
  );
  if (status !== 200) {
    throw new Error(`Expected the bot activity to be read, received ${status}`);
  }
  return body.entries.map(({ method, requested_method, via, parameters, answer }) => [
    method,
    requested_method,
    via,
    parameters,
    answer.ok ? 200 : answer.error_code,
  ]);
}
