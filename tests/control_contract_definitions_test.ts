/**
 * Checks that the control contracts enforce Telegram's literal wire boundaries, code-point limits,
 * invite link hash grammar, and distinct entity/action vocabularies.
 */
import { assertEquals } from '@std/assert';
import { editAccountMessageContract } from '../src/api/contracts/account_messages.ts';
import { SHOWN_CHAT_ACTIONS } from '../src/api/contracts/chat_actions.ts';
import { PLAIN_MESSAGE_ENTITY_TYPES } from '../src/api/contracts/message_entities.ts';
import {
  getSupergroupAdministratorsContract,
  setSupergroupCustomTitleContract,
} from '../src/api/contracts/supergroup_administration.ts';
import { expireChatInviteLinkContract } from '../src/api/contracts/supergroups.ts';
import { supergroupChatIdSchema, telegramUserIdSchema } from '../src/api/contracts/wire_fields.ts';
import { createInviteLinkHash } from '../src/types/chat_invite_link.ts';
import type { ShownChatActionType } from '../src/types/virtual_chat.ts';
import type { PlainTextEntityType } from '../src/types/virtual_message.ts';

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
    refused.map((text) => inviteLinkHashSchema.safeParse(text).success),
    refused.map(() => false),
    'Expected invalid lengths, non-base64url characters, newlines, and astral text refused',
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

/** Whether two unions have exactly the same members. */
type HaveSameMembers<Left, Right> = [Exclude<Left, Right>, Exclude<Right, Left>] extends
  [never, never] ? true : false;

Deno.test('The contracts name each plain entity type and shown chat action once', () => {
  const _sameEntityTypes: HaveSameMembers<
    typeof PLAIN_MESSAGE_ENTITY_TYPES[number],
    PlainTextEntityType
  > = true;
  const _sameChatActions: HaveSameMembers<
    typeof SHOWN_CHAT_ACTIONS[number],
    ShownChatActionType
  > = true;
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
