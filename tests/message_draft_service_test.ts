import { assertEquals } from '@std/assert';
import { buildSessionServices } from './support/session_services.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

Deno.test('MessageDraftService reports unknown accounts and bots', () => {
  using session = buildSessionServices();
  const accountId = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' }).profile.id;
  const botId = createVirtualBot(session.virtualUsers, {
    first_name: 'Bot',
    username: 'test_bot',
  }).profile.id;
  const unknownAccount = { accountId: 999, botId };
  const unknownBot = { accountId, botId: 999 };
  const { messageDrafts } = session;

  assertEquals(
    [
      messageDrafts.getPrivateMessageDraft(unknownAccount),
      messageDrafts.getPrivateMessageDraft(unknownBot),
      messageDrafts.expirePrivateMessageDraft(unknownAccount),
      messageDrafts.expirePrivateMessageDraft(unknownBot),
      messageDrafts.stopPrivateMessageDraft(unknownAccount),
      messageDrafts.stopPrivateMessageDraft(unknownBot),
    ],
    [
      { found: false, reason: 'account_not_found' },
      { found: false, reason: 'bot_not_found' },
      { expired: false, reason: 'account_not_found' },
      { expired: false, reason: 'bot_not_found' },
      { stopped: false, reason: 'account_not_found' },
      { stopped: false, reason: 'bot_not_found' },
    ],
    'Expected unknown participants to be reported',
  );
});
