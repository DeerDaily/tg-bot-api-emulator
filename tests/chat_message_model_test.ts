import { assertEquals } from '@std/assert';
import { MessageRepository } from '../src/repositories/message/message.ts';
import type { PrivateChatKey, SupergroupChatKey } from '../src/types/virtual_chat.ts';
import { createTestChangeJournal } from './support/unprojected_transactions.ts';

const PRIVATE_CHAT_A: PrivateChatKey = {
  type: 'private',
  conversation: { accountId: 1, botId: 2 },
};
const PRIVATE_CHAT_B: PrivateChatKey = {
  type: 'private',
  conversation: { accountId: 1, botId: 3 },
};
const SUPERGROUP_A: SupergroupChatKey = { type: 'supergroup', chatId: -1_000_000_000_001 };
const SUPERGROUP_B: SupergroupChatKey = { type: 'supergroup', chatId: -1_000_000_000_002 };
const SENT_AT_UNIX_SECONDS = 1_700_000_000;

Deno.test('MessageRepository isolates messages across both distinct chats of the same type and different chat types', () => {
  const messages = new MessageRepository(createTestChangeJournal());
  const privateMessageA = messages.addMessage({
    chat: PRIVATE_CHAT_A,
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: { kind: 'text', text: 'Private hello A', entities: [] },
  });
  const privateMessageB = messages.addMessage({
    chat: PRIVATE_CHAT_B,
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS + 1,
    content: { kind: 'text', text: 'Private hello B', entities: [] },
  });
  const supergroupMessageA = messages.addMessage({
    chat: SUPERGROUP_A,
    sender: { kind: 'bot', botId: 2 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS + 2,
    content: { kind: 'text', text: 'Supergroup hello A', entities: [] },
  });
  const supergroupMessageB = messages.addMessage({
    chat: SUPERGROUP_B,
    sender: { kind: 'bot', botId: 2 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS + 3,
    content: { kind: 'text', text: 'Supergroup hello B', entities: [] },
  });

  // Own lookups and histories return exact message values for each distinct chat.
  assertEquals(messages.findChatMessage(PRIVATE_CHAT_A, privateMessageA.id), privateMessageA);
  assertEquals(messages.findChatMessage(PRIVATE_CHAT_B, privateMessageB.id), privateMessageB);
  assertEquals(messages.findChatMessage(SUPERGROUP_A, supergroupMessageA.id), supergroupMessageA);
  assertEquals(messages.findChatMessage(SUPERGROUP_B, supergroupMessageB.id), supergroupMessageB);

  assertEquals(messages.getChatMessages(PRIVATE_CHAT_A), [privateMessageA]);
  assertEquals(messages.getChatMessages(PRIVATE_CHAT_B), [privateMessageB]);
  assertEquals(messages.getChatMessages(SUPERGROUP_A), [supergroupMessageA]);
  assertEquals(messages.getChatMessages(SUPERGROUP_B), [supergroupMessageB]);

  // Same-type cross-lookups fail (including private conversations sharing accountId: 1).
  assertEquals(messages.findChatMessage(PRIVATE_CHAT_A, privateMessageB.id), undefined);
  assertEquals(messages.findChatMessage(PRIVATE_CHAT_B, privateMessageA.id), undefined);
  assertEquals(messages.findChatMessage(SUPERGROUP_A, supergroupMessageB.id), undefined);
  assertEquals(messages.findChatMessage(SUPERGROUP_B, supergroupMessageA.id), undefined);

  // Cross-type lookups fail.
  assertEquals(messages.findChatMessage(PRIVATE_CHAT_A, supergroupMessageA.id), undefined);
  assertEquals(messages.findChatMessage(SUPERGROUP_A, privateMessageA.id), undefined);
});
