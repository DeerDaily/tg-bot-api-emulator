/**
 * Checks that the control contracts enforce Telegram's literal wire boundaries, code-point limits,
 * invite link hash grammar, and distinct entity/action vocabularies.
 */
import { assertEquals, assertThrows } from '@std/assert';
import { z } from 'zod';
import { editAccountMessageContract } from '../src/api/contracts/account_messages.ts';
import { readBotActivityContract } from '../src/api/contracts/bot_activity.ts';
import {
  type ControlOperationContract,
  defineControlOperation,
} from '../src/api/contracts/operation_contract.ts';
import {
  createPathParameterReader,
  createQueryReader,
} from '../src/api/control_parameter_reading.ts';
import { expirePollContract } from '../src/api/contracts/polls.ts';
import {
  getSupergroupAdministratorsContract,
  setSupergroupCustomTitleContract,
} from '../src/api/contracts/supergroup_administration.ts';
import {
  expireChatInviteLinkContract,
  getSupergroupInviteLinksContract,
} from '../src/api/contracts/supergroups.ts';
import { listWebhookAttemptsContract } from '../src/api/contracts/webhook_attempts.ts';
import { supergroupChatIdSchema, telegramUserIdSchema } from '../src/api/contracts/wire_fields.ts';
import { SHOWN_CHAT_ACTIONS } from '../src/protocol/chat_actions.ts';
import { INVITE_LINK_PREFIX } from '../src/protocol/chat_invite_link.ts';
import { PLAIN_MESSAGE_ENTITY_TYPES } from '../src/protocol/message_entities.ts';
import { createInviteLinkHash } from '../src/types/chat_invite_link.ts';

Deno.test('The contracts accept exactly Telegram user IDs (1..2^40 - 1)', () => {
  assertEquals(
    [1, 0xff_ffff_ffff].map((id) => telegramUserIdSchema.safeParse(id).success),
    [true, true],
    'Expected the bounds of the user ID range accepted',
  );
  assertEquals(
    [0, 0x100_0000_0000].map((id) => telegramUserIdSchema.safeParse(id).success),
    [false, false],
    'Expected IDs just outside the user ID range refused',
  );
});

Deno.test('The contracts accept exactly Telegram supergroup chat IDs', () => {
  assertEquals(
    [-1_997_852_516_352, -1_000_000_000_001].map((id) =>
      supergroupChatIdSchema.safeParse(id).success
    ),
    [true, true],
    'Expected the bounds of the supergroup ID range accepted',
  );
  assertEquals(
    [-1_997_852_516_353, -1_000_000_000_000].map((id) =>
      supergroupChatIdSchema.safeParse(id).success
    ),
    [false, false],
    'Expected IDs just outside the supergroup ID range refused',
  );
});

Deno.test('The invite link hash contract accepts 16-character base64url hashes and generated hashes', () => {
  const inviteLinkHashSchema = expireChatInviteLinkContract.params.shape.inviteLinkHash;
  const inviteLinkUrlSchema =
    getSupergroupInviteLinksContract.success.body.schema.shape.invite_links.element.shape
      .invite_link;
  const accepted = [
    ...Array.from({ length: 20 }, () => createInviteLinkHash()),
    'ABCDEFGHIJKLMNOP',
    'QRSTUVWXYZabcdef',
    'ghijklmnopqrstuv',
    'wxyz0123456789-_',
  ];
  const refused = [
    '',
    'A'.repeat(15),
    'A'.repeat(17),
    'AAAAAAAAAAAAAAA+',
    'AAAAAAAAAAAAAAA/',
    'AAAAAAAAAAAAAAA=',
    'AAAAAAAAAAAAAAA.',
    'AAAAAAAAAAAAAAA ',
    'AAAAAAAAAAAAAAA\u00e9',
    `${'A'.repeat(15)}\n`,
    // Eight astral characters, which are 16 UTF-16 code units long.
    '😀'.repeat(8),
  ];

  assertEquals(
    accepted.map((hash) => inviteLinkHashSchema.safeParse(hash).success),
    accepted.map(() => true),
    'Expected valid 16-character base64url hashes accepted',
  );
  assertEquals(
    accepted.map((hash) => inviteLinkUrlSchema.safeParse(`${INVITE_LINK_PREFIX}${hash}`).success),
    accepted.map(() => true),
    'Expected valid invite link URLs with generated and punctuated hashes accepted',
  );
  assertEquals(
    refused.map((text) => inviteLinkHashSchema.safeParse(text).success),
    refused.map(() => false),
    'Expected invalid lengths, non-base64url characters, newlines, and astral text refused',
  );
  assertEquals(
    refused.map((text) => inviteLinkUrlSchema.safeParse(`${INVITE_LINK_PREFIX}${text}`).success),
    refused.map(() => false),
    'Expected invalid invite link URLs refused',
  );
});

Deno.test('The contracts enforce the 16-code-point custom title limit', () => {
  const administrators = getSupergroupAdministratorsContract.success.body.schema;
  const showsOwnerTitled = (customTitle: string) =>
    administrators.safeParse({
      administrators: [{ user_id: 1, status: 'owner', custom_title: customTitle }],
    }).success;

  assertEquals(
    [showsOwnerTitled('😀'.repeat(16)), showsOwnerTitled('😀'.repeat(17))],
    [true, false],
    'Expected the 16-character limit counted by code point',
  );
  assertEquals(
    setSupergroupCustomTitleContract.body.schema.safeParse({ custom_title: '' }).success,
    true,
    'Expected an empty title, which removes it, accepted',
  );
});

Deno.test('The protocol vocabularies name each plain entity type and shown chat action once', () => {
  assertEquals(
    [
      new Set(PLAIN_MESSAGE_ENTITY_TYPES).size,
      new Set(SHOWN_CHAT_ACTIONS).size,
    ],
    [PLAIN_MESSAGE_ENTITY_TYPES.length, SHOWN_CHAT_ACTIONS.length],
    'Expected each entity type and chat action named once',
  );
});

Deno.test('The contracts enforce the 4096-code-point message text limit and refuse empty text', () => {
  const editRequest = editAccountMessageContract.body.schema;
  const takesText = (text: string) => editRequest.safeParse({ text }).success;

  assertEquals(
    [takesText('😀'.repeat(4_096)), takesText('😀'.repeat(4_097)), takesText('')],
    [true, false, false],
    'Expected the 4096-character limit counted by code point, and empty text refused',
  );
});

Deno.test('The contracts enforce webhook attempt status/failure/retry coupling', () => {
  const schema = listWebhookAttemptsContract.success.body.schema;
  const base = { id: 1, update_id: 1, scheduling: 'manual', status: 'in_flight' };
  const failure = { reason: 'timed_out', error_message: 'Read timeout expired' };
  const retry = { delay_seconds: 1, status: 'waiting' };

  const valid = [base, { ...base, status: 'failed', failure, retry }];
  const invalid = [
    { ...base, failure, retry },
    { ...base, status: 'accepted', retry },
    { ...base, status: 'failed' },
    { ...base, status: 'failed', failure },
    { ...base, status: 'failed', retry },
  ];

  assertEquals(
    [
      valid.map((attempt) => schema.safeParse({ webhook_attempts: [attempt] }).success),
      invalid.map((attempt) => schema.safeParse({ webhook_attempts: [attempt] }).success),
    ],
    [valid.map(() => true), invalid.map(() => false)],
    'Expected failure and retry fields to appear only on failed attempts',
  );
});

Deno.test('The contracts enforce poll entity exclusivity, option count, and explanation limits', () => {
  const schema = expirePollContract.success.body.schema;
  const option = { persistent_id: '0', text: 'Pizza', voter_count: 0 };
  const poll = {
    id: '1',
    question: 'Lunch?',
    options: [option],
    total_voter_count: 0,
    is_closed: true,
    is_anonymous: true,
    allows_multiple_answers: false,
    allows_revoting: true,
    members_only: false,
    type: 'regular',
  };
  const customEmoji = {
    type: 'custom_emoji',
    offset: 0,
    length: 2,
    custom_emoji_id: '5368324170671202286',
  };
  const quiz = {
    ...poll,
    question_entities: [customEmoji],
    options: [{ ...option, text_entities: [customEmoji] }],
    type: 'quiz',
    correct_option_id: 0,
    correct_option_ids: [0],
    explanation: '😀'.repeat(200),
    explanation_entities: [
      { type: 'bold', offset: 0, length: 2 },
      { type: 'text_link', offset: 2, length: 2, url: 'https://t.me/' },
    ],
  };
  const invalid = [
    { ...poll, id: '01' },
    { ...poll, question_entities: [{ type: 'bold', offset: 0, length: 5 }] },
    {
      ...poll,
      options: [{ ...option, text_entities: [{ ...customEmoji, custom_emoji_id: 'x' }] }],
    },
    {
      ...poll,
      options: Array.from({ length: 13 }, (_, index) => ({ ...option, persistent_id: `${index}` })),
    },
    { ...poll, open_period: 4, close_date: 1_700_000_000 },
    { ...quiz, explanation: 'a'.repeat(201), explanation_entities: [] },
    { ...quiz, explanation_entities: [{ type: 'text_link', offset: 0, length: 3 }] },
    {
      ...quiz,
      explanation_entities: [{ type: 'bold', offset: 0, length: 3, url: 'https://t.me' }],
    },
  ];

  assertEquals(
    [
      [poll, quiz].map((candidate) => schema.safeParse({ poll: candidate }).success),
      invalid.map((candidate) => schema.safeParse({ poll: candidate }).success),
    ],
    [[true, true], invalid.map(() => false)],
    'Expected poll entity exclusivity, option count, and explanation code-point limits enforced',
  );
});

Deno.test('The bot-activity contract couples webhook_attempt_id to webhook transport on update entries', () => {
  const pageSchema = readBotActivityContract.success.body.schema;
  const accepts = (entry: unknown) =>
    pageSchema.safeParse({ entries: [entry], head_position: 1 }).success;

  const deliveredBase = {
    position: 1,
    kind: 'update_delivered',
    bot_id: 1,
    update: { update_id: 1 },
  };
  const confirmedBase = { position: 1, kind: 'update_confirmed', bot_id: 1, update_id: 1 };

  const valid = [
    { ...deliveredBase, via: 'polling' },
    { ...deliveredBase, via: 'webhook', webhook_attempt_id: 1 },
    { ...confirmedBase, via: 'polling' },
    { ...confirmedBase, via: 'webhook', webhook_attempt_id: 2 },
  ];
  const invalid = [
    { ...deliveredBase, via: 'webhook' },
    { ...deliveredBase, via: 'polling', webhook_attempt_id: 1 },
    { ...deliveredBase, via: 'webhook', webhook_attempt_id: 0 },
    { ...deliveredBase, via: 'webhook', webhook_attempt_id: -1 },
    { ...deliveredBase, via: 'webhook', webhook_attempt_id: 1.5 },
    { ...deliveredBase, via: 'http' },
    { ...confirmedBase, via: 'webhook' },
    { ...confirmedBase, via: 'polling', webhook_attempt_id: 1 },
    { ...confirmedBase, via: 'webhook', webhook_attempt_id: 0 },
    { ...confirmedBase, via: 'webhook', webhook_attempt_id: -1 },
    { ...confirmedBase, via: 'webhook', webhook_attempt_id: 1.5 },
    { ...confirmedBase, via: 'http' },
  ];

  assertEquals(
    [valid.map(accepts), invalid.map(accepts)],
    [valid.map(() => true), invalid.map(() => false)],
    'Expected polling entries to forbid webhook_attempt_id and webhook entries to require a positive integer',
  );
});

Deno.test('defineControlOperation rejects duplicate or mismatched path placeholders and unknown querySerialization keys', () => {
  const validReordered = defineControlOperation({
    operationId: 'reorderedParams',
    method: 'GET',
    path: '/sessions/{sessionId}/items/{itemId}',
    params: z.strictObject({ itemId: z.string(), sessionId: z.string() }),
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });
  assertEquals(validReordered.operationId, 'reorderedParams');

  const validNoPlaceholders = defineControlOperation({
    operationId: 'noPlaceholders',
    method: 'GET',
    path: '/health',
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });
  assertEquals(validNoPlaceholders.operationId, 'noPlaceholders');

  assertThrows(
    () =>
      defineControlOperation({
        operationId: 'duplicatePlaceholderWithExtraParam',
        method: 'GET',
        path: '/items/{id}/{id}',
        params: z.strictObject({ id: z.string(), other: z.string() }),
        success: { status: 204, body: { kind: 'empty' } },
        refusals: {},
      }),
    Error,
    'repeats a placeholder',
  );
  assertThrows(
    () =>
      defineControlOperation({
        operationId: 'duplicatePlaceholderWithSingleParam',
        method: 'GET',
        path: '/items/{id}/{id}',
        params: z.strictObject({ id: z.string() }),
        success: { status: 204, body: { kind: 'empty' } },
        refusals: {},
      }),
    Error,
    'repeats a placeholder',
  );
  assertThrows(
    () =>
      defineControlOperation({
        operationId: 'missingPlaceholderParam',
        method: 'GET',
        path: '/items/{id}/{childId}',
        params: z.strictObject({ id: z.string() }),
        success: { status: 204, body: { kind: 'empty' } },
        refusals: {},
      }),
    Error,
    'must name exactly the placeholders',
  );
  assertThrows(
    () =>
      defineControlOperation({
        operationId: 'extraPlaceholderParam',
        method: 'GET',
        path: '/items/{id}',
        params: z.strictObject({ id: z.string(), extra: z.string() }),
        success: { status: 204, body: { kind: 'empty' } },
        refusals: {},
      }),
    Error,
    'must name exactly the placeholders',
  );

  const widenedUnknownSerialization: ControlOperationContract = {
    operationId: 'widenedBadQuerySerialization',
    method: 'GET',
    path: '/items',
    query: z.strictObject({ known: z.string() }),
    querySerialization: { unknownKey: 'json' },
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  };
  assertThrows(
    () => defineControlOperation(widenedUnknownSerialization),
    Error,
    'serializes unknownKey, which is no query parameter',
  );
});

Deno.test('Path and query parameter readers ignore Object.prototype keys and explicit undefined serialization overrides', () => {
  const paramsSchema = z.strictObject({ constructor: z.int() });
  const querySchema = z.strictObject({ toString: z.boolean(), n: z.int() });
  const contract = defineControlOperation({
    operationId: 'readPrototypeNamedParameters',
    method: 'GET',
    path: '/{constructor}',
    params: paramsSchema,
    query: querySchema,
    querySerialization: { n: undefined },
    success: { status: 204, body: { kind: 'empty' } },
    refusals: {},
  });

  const readPath = createPathParameterReader(contract, paramsSchema);
  assertEquals(readPath({ constructor: '42' }), { valid: true, value: { constructor: 42 } });

  const readQuery = createQueryReader(contract, querySchema);
  assertEquals(readQuery(new URLSearchParams('toString=true&n=123')), {
    valid: true,
    value: { toString: true, n: 123 },
  });
});
