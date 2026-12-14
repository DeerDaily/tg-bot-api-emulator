import { assertEquals } from '@std/assert';
import { BotRepository } from '../src/repositories/bot/bot.ts';
import type { VirtualBot } from '../src/types/virtual_bot.ts';
import { createTestChangeJournal } from './support/unprojected_transactions.ts';

Deno.test('BotRepository refuses duplicate IDs or tokens without overwriting stored bots', () => {
  const bots = new BotRepository(createTestChangeJournal());
  const original = createBot(1, '1:original-token', 'original_bot');
  const duplicateId = createBot(1, '1:other-token', 'duplicate_id_bot');
  const duplicateToken = createBot(2, '1:original-token', 'duplicate_token_bot');

  assertEquals(bots.add(original), true);
  assertEquals(bots.add(duplicateId), false);
  assertEquals(bots.add(duplicateToken), false);
  assertEquals(bots.getById(1), original);
  assertEquals(bots.getByToken('1:original-token'), original);
  assertEquals(bots.getById(2), undefined);
  assertEquals(bots.getByToken('1:other-token'), undefined);
});

function createBot(id: number, token: string, username: string): VirtualBot {
  return {
    token,
    profile: {
      id,
      is_bot: true,
      first_name: 'Test Bot',
      username,
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
      can_connect_to_business: false,
      has_main_web_app: false,
      has_topics_enabled: false,
      allows_users_to_create_topics: false,
      can_manage_bots: false,
      supports_join_request_queries: false,
    },
    receivesChosenInlineResults: false,
    requestsInlineLocation: false,
    enablesBotToBotCommunication: false,
  };
}
