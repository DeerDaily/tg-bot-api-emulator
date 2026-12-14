import { assertEquals } from '@std/assert';
import type { VirtualUserService } from '../src/services/domain/virtual_user.ts';
import { buildSessionServices } from './support/session_services.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

Deno.test('BotBlockingService delivers my_chat_member updates only when a block state changes', async () => {
  let currentUnixTimeSeconds = 1_700_000_000;
  using session = buildSessionServices({
    wallClock: { currentUnixTimeSeconds: () => currentUnixTimeSeconds },
  });
  const account = createAccount(session.virtualUsers);
  const bot = createBot(session.virtualUsers);
  const key = { accountId: account.profile.id, botId: bot.profile.id };

  const results = [session.botBlocking.blockBot(key), session.botBlocking.blockBot(key)];
  currentUnixTimeSeconds += 9;
  results.push(session.botBlocking.unblockBot(key), session.botBlocking.unblockBot(key));

  assertEquals(
    results.map((result) => result.applied),
    [true, true, true, true],
    'Expected all four block/unblock calls to succeed idempotently',
  );

  const poll = await session.botUpdateConsumers.getUpdates(bot.profile.id, {
    limit: 100,
    timeoutSeconds: 0,
  });
  if (!poll.retrieved) {
    throw new Error(`Expected bot updates to be retrieved, received ${poll.reason}`);
  }
  const expectedBotUser = {
    id: bot.profile.id,
    is_bot: true as const,
    first_name: bot.profile.first_name,
    username: bot.profile.username,
  };
  assertEquals(
    poll.updates.map((update) => ('my_chat_member' in update ? update.my_chat_member : undefined)),
    [
      {
        chat: {
          id: account.profile.id,
          type: 'private',
          first_name: account.profile.first_name,
        },
        from: account.profile,
        date: 1_700_000_000,
        old_chat_member: { user: expectedBotUser, status: 'member' },
        new_chat_member: { user: expectedBotUser, status: 'kicked', until_date: 0 },
      },
      {
        chat: {
          id: account.profile.id,
          type: 'private',
          first_name: account.profile.first_name,
        },
        from: account.profile,
        date: 1_700_000_009,
        old_chat_member: { user: expectedBotUser, status: 'kicked', until_date: 0 },
        new_chat_member: { user: expectedBotUser, status: 'member' },
      },
    ],
    'Expected one my_chat_member update per actual state transition, dated 9 seconds apart',
  );
});

Deno.test('BotBlockingService refuses unknown accounts and non-bot targets without delivering updates', async () => {
  using session = buildSessionServices();
  const account = createAccount(session.virtualUsers);
  const otherAccount = createAccount(session.virtualUsers);
  const bot = createBot(session.virtualUsers);

  const cases = [
    [session.botBlocking.blockBot({ accountId: 999, botId: bot.profile.id }), 'account_not_found'],
    [
      session.botBlocking.unblockBot({ accountId: account.profile.id, botId: 999 }),
      'bot_not_found',
    ],
    [
      session.botBlocking.blockBot({
        accountId: account.profile.id,
        botId: otherAccount.profile.id,
      }),
      'bot_not_found',
    ],
  ] as const;

  for (const [result, expectedReason] of cases) {
    assertEquals(result, { applied: false, reason: expectedReason });
  }

  const poll = await session.botUpdateConsumers.getUpdates(bot.profile.id, {
    limit: 100,
    timeoutSeconds: 0,
  });
  if (!poll.retrieved) {
    throw new Error(`Expected bot updates to be retrieved, received ${poll.reason}`);
  }
  assertEquals(poll.updates, [], 'Expected rejected changes to emit no bot updates');
});

function createAccount(virtualUsers: VirtualUserService) {
  return createVirtualAccount(virtualUsers, { first_name: 'Ada' });
}

function createBot(virtualUsers: VirtualUserService) {
  return createVirtualBot(virtualUsers, { first_name: 'Test Bot', username: 'test_bot' });
}
