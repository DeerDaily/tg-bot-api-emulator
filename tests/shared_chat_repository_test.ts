import { createTestChangeJournal } from './support/unprojected_transactions.ts';
import { CHAT_PERMISSIONS } from '../src/protocol/supergroup_rights.ts';
import { assertEquals } from '@std/assert';
import {
  type ChatMemberAdditionFailureReason,
  type ChatMemberAdditionResult,
  SharedChatRepository,
} from '../src/repositories/shared_chat/shared_chat.ts';
import { ALL_CHAT_PERMISSIONS } from '../src/types/chat_permissions.ts';
import type { Supergroup } from '../src/types/virtual_chat.ts';

function supergroupFixture(id = -1_000_000_000_001, title = 'Test'): Supergroup {
  return {
    kind: 'supergroup',
    id,
    title,
    chatInstance: '-42',
    hasProtectedContent: false,
    defaultPermissions: ALL_CHAT_PERMISSIONS,
  };
}

Deno.test('SharedChatRepository registers a supergroup with its required owner', () => {
  const sharedChats = new SharedChatRepository(createTestChangeJournal());
  const supergroup = supergroupFixture();

  const result = sharedChats.registerSupergroup(supergroup, 1);
  if (!result.registered) {
    throw new Error(`Expected registration to succeed, received ${result.reason}`);
  }
  if (
    sharedChats.getSharedChat(supergroup.id) !== supergroup ||
    sharedChats.getChatMembership(supergroup.id, 1)?.status !== 'owner'
  ) {
    throw new Error('Expected the supergroup and its owner to be stored together');
  }
});

Deno.test('SharedChatRepository preserves an existing shared chat when its ID is registered again', () => {
  const sharedChats = new SharedChatRepository(createTestChangeJournal());
  const original = supergroupFixture(-1_000_000_000_001, 'Original');
  const replacement = supergroupFixture(-1_000_000_000_001, 'Replacement');

  const originalResult = sharedChats.registerSupergroup(original, 1);
  if (!originalResult.registered) {
    throw new Error('Expected original supergroup registration to succeed');
  }

  const replacementResult = sharedChats.registerSupergroup(replacement, 2);
  if (replacementResult.registered || replacementResult.reason !== 'chat_id_taken') {
    throw new Error('Expected duplicate chat ID registration to be rejected');
  }
  if (
    sharedChats.getSharedChat(original.id) !== original ||
    sharedChats.getChatMembership(original.id, 1)?.status !== 'owner' ||
    sharedChats.getChatMembership(original.id, 2) !== undefined
  ) {
    throw new Error('Expected duplicate registration not to overwrite existing chat state');
  }
});

Deno.test('SharedChatRepository adds a member once to an existing shared chat', () => {
  const sharedChats = new SharedChatRepository(createTestChangeJournal());
  const chat = supergroupFixture();
  const registration = sharedChats.registerSupergroup(chat, 1);
  if (!registration.registered) {
    throw new Error('Expected supergroup registration to succeed');
  }

  const addition = sharedChats.addChatMember(chat.id, 2);
  if (!addition.added) {
    throw new Error(`Expected member addition to succeed, received ${addition.reason}`);
  }

  const missingChat = sharedChats.addChatMember(-1_000_000_000_002, 3);
  assertMemberAdditionFailure(missingChat, 'chat_not_found');
  const duplicateMember = sharedChats.addChatMember(chat.id, 2);
  assertMemberAdditionFailure(duplicateMember, 'member_already_present');
  if (
    sharedChats.getChatMembership(chat.id, 1)?.status !== 'owner' ||
    sharedChats.getChatMembership(chat.id, 2)?.status !== 'member' ||
    sharedChats.getChatMembership(chat.id, 3) !== undefined
  ) {
    throw new Error('Expected the added member, and rejected additions to change nothing');
  }
});

Deno.test('SharedChatRepository refuses to store a restriction that keeps every permission', () => {
  const sharedChats = new SharedChatRepository(createTestChangeJournal());
  const chat = supergroupFixture();
  sharedChats.registerSupergroup(chat, 1);
  sharedChats.addChatMember(chat.id, 2);
  const restrictions = [
    () =>
      sharedChats.updateChatMemberStatus(chat.id, 2, {
        status: 'restricted',
        isMember: true,
        permissions: ALL_CHAT_PERMISSIONS,
      }),
    () =>
      sharedChats.removeChatMember(chat.id, 2, {
        status: 'restricted',
        isMember: false,
        permissions: ALL_CHAT_PERMISSIONS,
      }),
    () =>
      sharedChats.updateFormerMemberStatus(chat.id, 3, {
        status: 'restricted',
        isMember: false,
        permissions: new Set(CHAT_PERMISSIONS),
      }),
    () =>
      sharedChats.addChatMember(chat.id, 3, {
        status: 'restricted',
        isMember: true,
        permissions: ALL_CHAT_PERMISSIONS,
      }),
  ];
  for (const restrict of restrictions) {
    let refused = false;
    try {
      restrict();
    } catch {
      refused = true;
    }
    if (!refused) {
      throw new Error('Expected a restriction keeping every permission to be refused');
    }
  }
  if (
    sharedChats.getChatMembership(chat.id, 2)?.status !== 'member' ||
    sharedChats.getChatMembership(chat.id, 3) !== undefined ||
    sharedChats.getFormerMemberStatus(chat.id, 3) !== undefined
  ) {
    throw new Error('Expected refused restrictions to change nothing');
  }
});

function assertMemberAdditionFailure(
  result: ChatMemberAdditionResult,
  expectedReason: ChatMemberAdditionFailureReason,
): void {
  if (result.added || result.reason !== expectedReason) {
    throw new Error(`Expected member addition to fail with ${expectedReason}`);
  }
}

Deno.test('SharedChatRepository keeps pending join requests only for users that may still join', () => {
  const sharedChats = new SharedChatRepository(createTestChangeJournal());
  const chatId = -1_000_000_000_001;
  sharedChats.registerSupergroup({
    kind: 'supergroup',
    id: chatId,
    title: 'Test',
    chatInstance: '-42',
    hasProtectedContent: false,
    defaultPermissions: ALL_CHAT_PERMISSIONS,
  }, 1);
  const inviteLinkUrl = 'https://t.me/+AAAAAAAAAAAAAAAA';
  const request = (userId: number) => ({
    chatId,
    userId,
    inviteLinkUrl,
    requestedAtUnixSeconds: 1_700_000_000,
    recipientBotIds: [],
    requesterContact: { status: 'open' } as const,
  });
  for (const userId of [2, 3, 4]) {
    sharedChats.addJoinRequest(request(userId));
  }

  const refusals = [1, 2].map((userId) => {
    try {
      sharedChats.addJoinRequest(request(userId));
      return 'stored';
    } catch {
      return 'refused';
    }
  });
  // User 2 joins, user 3 is banned, and user 4 is restricted, which still lets it join.
  sharedChats.addChatMember(chatId, 2);
  sharedChats.updateFormerMemberStatus(chatId, 3, { status: 'kicked' });
  sharedChats.updateFormerMemberStatus(chatId, 4, {
    status: 'restricted',
    isMember: false,
    permissions: new Set(['can_send_messages']),
  });

  const remaining = sharedChats.listJoinRequests(chatId).map(({ userId }) => userId);
  assertEquals(
    [
      refusals,
      remaining,
      sharedChats.countJoinRequestsByInviteLink(chatId, inviteLinkUrl),
    ],
    [['refused', 'refused'], [4], 1],
    "Expected a member and a duplicate refused, and only the restricted user's request kept",
  );
});
