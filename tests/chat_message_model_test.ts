import { assertEquals } from '@std/assert';
import { MessageRepository } from '../src/repositories/message/message.ts';
import type { PrivateChatKey, SupergroupChatKey } from '../src/types/virtual_chat.ts';
import { createTestChangeJournal } from './support/unprojected_transactions.ts';

const PRIVATE_CHAT: PrivateChatKey = { type: 'private', conversation: { accountId: 1, botId: 2 } };
const SUPERGROUP: SupergroupChatKey = { type: 'supergroup', chatId: -1_000_000_000_001 };
const SENT_AT_UNIX_SECONDS = 1_700_000_000;

Deno.test("MessageRepository isolates each chat type's stored messages by chat and canonical ID", () => {
  const messages = new MessageRepository(createTestChangeJournal());
  const privateMessage = messages.addMessage({
    chat: PRIVATE_CHAT,
    sender: 'bot',
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS,
    content: { kind: 'text', text: 'Private hello', entities: [] },
  });
  const supergroupMessage = messages.addMessage({
    chat: SUPERGROUP,
    sender: { kind: 'bot', botId: 2 },
    sentAtUnixSeconds: SENT_AT_UNIX_SECONDS + 1,
    content: { kind: 'text', text: 'Supergroup hello', entities: [] },
  });

  assertEquals(
    messages.findChatMessage(PRIVATE_CHAT, privateMessage.id),
    privateMessage,
    'Expected private chat lookup to return the stored private message value',
  );
  assertEquals(
    messages.findChatMessage(SUPERGROUP, supergroupMessage.id),
    supergroupMessage,
    'Expected supergroup lookup to return the stored supergroup message value',
  );
  assertEquals(
    messages.getChatMessages(PRIVATE_CHAT),
    [privateMessage],
    'Expected private chat history to contain only its private message',
  );
  assertEquals(
    messages.getChatMessages(SUPERGROUP),
    [supergroupMessage],
    'Expected supergroup history to contain only its supergroup message',
  );
  assertEquals(
    messages.findChatMessage(PRIVATE_CHAT, supergroupMessage.id),
    undefined,
    'Expected private chat lookup not to find a supergroup message',
  );
  assertEquals(
    messages.findChatMessage(SUPERGROUP, privateMessage.id),
    undefined,
    'Expected supergroup lookup not to find a private message',
  );
});
