import { assertEquals, assertThrows } from '@std/assert';

import { fixedBotApiError } from '../src/api/sessions/bot_api/errors/error_template.ts';
import {
  botApiError,
  type BotApiMethodAnswer,
  botApiResult,
  botApiRetryAfterError,
} from '../src/api/sessions/bot_api/method_call.ts';
import { createTestSession, requestJson } from './support/emulation_api.ts';
import { assertEqualsInFieldOrder } from './support/field_order_assertion.ts';
import { createBot } from './support/http_fixtures.ts';

/**
 * Compile-only checks for the 3-way `BotApiMethodAnswer` union and its factories.
 * Never invoked at runtime; checked by `deno task check`.
 */
function _assertBotApiMethodAnswerTypeBounds(): void {
  // Ordinary errors forbid 2xx, 3xx, and 429.
  // @ts-expect-error 200 is a success status, not an error code
  botApiError(200, 'OK');
  // @ts-expect-error 302 is a redirect status, not an error code
  botApiError(302, 'Found');
  // @ts-expect-error 429 must be constructed via botApiRetryAfterError with retry_after
  botApiError(429, 'Too Many Requests');
  // @ts-expect-error 200 is rejected on fixed error templates
  fixedBotApiError(200, 'OK');
  // @ts-expect-error 429 is reserved for botApiRetryAfterError
  fixedBotApiError(429, 'Too Many Requests');

  // Results forbid undefined.
  // @ts-expect-error undefined is not a valid BotApiResultValue
  botApiResult(undefined);

  // Structural answer union enforces the 429 / parameters coupling.
  const _missingRetryAfter: BotApiMethodAnswer = {
    // @ts-expect-error 429 answers require parameters.retry_after
    body: { ok: false, error_code: 429, description: 'Too Many Requests' },
  };
  const _uncheckedRetryAfter: BotApiMethodAnswer = {
    body: {
      ok: false,
      error_code: 429,
      description: 'Rate limit',
      // @ts-expect-error 429 retry_after must be validated via botApiRetryAfterError
      parameters: { retry_after: 0 },
    },
  };
  const _strayRetryAfter: BotApiMethodAnswer = {
    body: {
      ok: false,
      error_code: 400,
      description: 'Bad Request',
      // @ts-expect-error non-429 errors forbid parameters
      parameters: { retry_after: 5 },
    },
  };
  const _undefinedResult: BotApiMethodAnswer = {
    // @ts-expect-error result cannot be undefined
    body: { ok: true, result: undefined },
  };
  void [_missingRetryAfter, _uncheckedRetryAfter, _strayRetryAfter, _undefinedResult];
}
void _assertBotApiMethodAnswerTypeBounds;

Deno.test('botApiResult accepts defined JSON-like values and rejects leaked undefined', () => {
  assertEquals(
    [
      botApiResult(false),
      botApiResult(0),
      botApiResult(''),
      botApiResult(null),
      botApiResult({ id: 1 }, 'Webhook was set'),
    ],
    [
      { body: { ok: true, result: false } },
      { body: { ok: true, result: 0 } },
      { body: { ok: true, result: '' } },
      { body: { ok: true, result: null } },
      { body: { ok: true, result: { id: 1 }, description: 'Webhook was set' } },
    ],
  );

  // Guard runtime calls where undefined leaks past TypeScript.
  const leakedUndefined = undefined as unknown as boolean;
  assertThrows(
    () => botApiResult(leakedUndefined),
    TypeError,
    'Bot API result must not be undefined',
  );
});

Deno.test('botApiRetryAfterError validates positive safe integer retry_after values', () => {
  assertEquals<unknown>(botApiRetryAfterError(12), {
    body: {
      ok: false,
      error_code: 429,
      description: 'Too Many Requests: retry after 12',
      parameters: { retry_after: 12 },
    },
  });

  for (
    const invalidDelay of [0, -1, -100, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]
  ) {
    assertThrows(
      () => botApiRetryAfterError(invalidDelay),
      RangeError,
      'retry_after must be a positive safe integer',
      `Expected retry_after=${invalidDelay} to be rejected`,
    );
  }
});

Deno.test('HTTP Bot API transport derives status and Retry-After header from answer body', async () => {
  await using testSession = await createTestSession();
  const { api, sessionPath } = testSession;
  const { bot, botApiPath } = await createBot(api, sessionPath, 'rate_limit_bot');

  await requestJson(api, 'POST', `${sessionPath}/bots/${bot.id}/rate-limit-responses`, {
    method: 'getMe',
    retry_after: 9,
  });
  await requestJson(api, 'POST', `${sessionPath}/bots/${bot.id}/server-error-responses`, {
    method: 'getMe',
    error_code: 503,
  });
  await requestJson(api, 'POST', `${sessionPath}/bots/${bot.id}/server-error-responses`, {
    method: 'getMe',
    error_code: 500,
  });

  const rateLimited = await api.request(`${botApiPath}/getMe`, { method: 'POST' });
  const unavailable = await api.request(`${botApiPath}/getMe`, { method: 'POST' });
  const serverError = await api.request(`${botApiPath}/getMe`, { method: 'POST' });

  assertEqualsInFieldOrder(
    [
      [rateLimited.status, rateLimited.headers.get('Retry-After'), await rateLimited.json()],
      [unavailable.status, unavailable.headers.get('Retry-After'), await unavailable.json()],
      [serverError.status, serverError.headers.get('Retry-After'), await serverError.json()],
    ],
    [
      [
        429,
        '9',
        {
          ok: false,
          error_code: 429,
          description: 'Too Many Requests: retry after 9',
          parameters: { retry_after: 9 },
        },
      ],
      [
        503,
        null,
        { ok: false, error_code: 503, description: 'Service Unavailable' },
      ],
      [
        500,
        null,
        { ok: false, error_code: 500, description: 'Internal Server Error' },
      ],
    ],
    'Expected 429 to include Retry-After and parameters, and 500/503 to omit Retry-After',
  );

  const activity = await requestJson<{
    readonly entries: readonly { readonly kind: string; readonly answer?: unknown }[];
  }>(api, 'GET', `${sessionPath}/bot-activity?kind=bot_api_call`);
  assertEquals(
    activity.body.entries.map((entry) => entry.answer),
    [
      {
        ok: false,
        error_code: 429,
        description: 'Too Many Requests: retry after 9',
        parameters: { retry_after: 9 },
      },
      { ok: false, error_code: 503, description: 'Service Unavailable' },
      { ok: false, error_code: 500, description: 'Internal Server Error' },
    ],
    'Expected recorded activity answers to match the wire responses',
  );
});
