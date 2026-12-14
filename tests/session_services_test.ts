import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import type { BotApiWebhookInfo } from '../src/types/bot_api.ts';
import type { EmulationSession } from '../src/session/emulation_session.ts';
import { createTestSession } from './support/emulation_api.ts';
import {
  createPrivateConversationFixture,
  createSupergroupFixture,
} from './support/http_fixtures.ts';
import { ControlledScheduler, createRetryScheduler } from './support/scheduler.ts';
import { TEST_UNIX_TIME_SECONDS } from './support/fixed_wall_clock.ts';
import { buildSessionServices } from './support/session_services.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';
import {
  waitForAbort,
  waitUntil,
  WEBHOOK_URL,
  webhookRequest,
} from './support/webhook_delivery.ts';

Deno.test('a session built for a test dates messages by a fixed clock unless given its own', async () => {
  using fixedClockSession = buildSessionServices();
  using ownClockSession = buildSessionServices({
    wallClock: { currentUnixTimeSeconds: () => 1_234_567_890 },
  });

  assertEquals(
    [await readFirstMessageDate(fixedClockSession), await readFirstMessageDate(ownClockSession)],
    [TEST_UNIX_TIME_SECONDS, 1_234_567_890],
    "Expected each message to be dated by its session's clock",
  );
});

Deno.test('disposing of a session built for a test ends it, answering its held long poll', async () => {
  const scheduler = new ControlledScheduler();
  let endedSession: EmulationSession;
  let heldPoll: Promise<unknown>;
  {
    using session = buildSessionServices({ scheduler });
    const bot = createVirtualBot(session.virtualUsers, {
      first_name: 'Test Bot',
      username: 'test_bot',
    });
    heldPoll = session.botUpdateConsumers.getUpdates(bot.profile.id, {
      limit: 100,
      timeoutSeconds: 30,
    });
    endedSession = session;
  }

  assertEquals(
    [
      await heldPoll,
      endedSession.lifetime.admitsCommits,
      endedSession.transactions.execute(() => 'committed'),
      scheduler.deadlines.map((deadline) => deadline.lifetime.aborted),
    ],
    [
      { retrieved: false, reason: 'session_ended' },
      false,
      { executed: false, reason: 'session_ended' },
      [true],
    ],
    "Expected the session's long poll answered, its commit gate closed and its deadline released",
  );
});

Deno.test('disposing of an HTTP fixture disposes of the emulator it created', async () => {
  const createFixtures = {
    createTestSession,
    createPrivateConversationFixture,
    createSupergroupFixture,
  };
  for (const [name, createFixture] of Object.entries(createFixtures)) {
    let createSession: () => Promise<Response>;
    {
      await using fixture = await createFixture();
      createSession = () => fixture.api.request('/sessions', { method: 'POST' });
      assertEquals(
        (await createSession()).status,
        201,
        `Expected the emulator of ${name} to answer while the fixture is in use`,
      );
    }

    await assertRejects(
      createSession,
      TypeError,
      'disposed of',
      `Expected the emulator of ${name} to refuse requests once the fixture is disposed of`,
    );
  }
});

Deno.test('a session built for a test reaches no webhook over the network unless given a transport', async () => {
  const receivedUrls: string[] = [];
  // A failed delivery is not sent again, so the unreachable webhook is tried once.
  using unreachableSession = buildSessionServices({
    scheduler: createRetryScheduler((_delaySeconds, signal) => waitForAbort(signal)),
  });
  using ownTransportSession = buildSessionServices({
    webhookTransport: (request) => {
      receivedUrls.push(request.url);
      return Promise.resolve(new Response(null));
    },
  });
  const readUnreachableInfo = sendUpdateToWebhook(unreachableSession);
  const readOwnTransportInfo = sendUpdateToWebhook(ownTransportSession);
  await waitUntil(() =>
    readUnreachableInfo().last_error_message !== undefined &&
    readOwnTransportInfo().pending_update_count === 0
  );

  assertEquals(
    [
      readUnreachableInfo().last_error_message,
      readUnreachableInfo().pending_update_count,
      receivedUrls,
    ],
    ["Can't connect to the webhook", 1, [WEBHOOK_URL]],
    "Expected the default transport to fail as an unreachable webhook, and the test's to be used",
  );
});

Deno.test('bot settings services reject an unknown bot ID', () => {
  using session = buildSessionServices();
  const unknownBotId = 999_999;

  assertEquals(
    [
      session.botDescriptions.setBotDescription({
        botId: unknownBotId,
        kind: 'description',
        languageCode: '',
        text: 'Hello',
      }),
      session.botDefaultAdministratorRights.setDefaultAdministratorRights({
        botId: unknownBotId,
        kind: 'group',
        requestedRights: [],
      }),
      session.botDefaultAdministratorRights.getDefaultAdministratorRights({
        botId: unknownBotId,
        kind: 'group',
      }),
    ],
    [
      { set: false, reason: 'bot_not_found' },
      { set: false, reason: 'bot_not_found' },
      { found: false, reason: 'bot_not_found' },
    ],
  );
});

Deno.test('BotMessageViewService rejects undated edited views and unnumbered messages', () => {
  using session = buildSessionServices();
  const adaId = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' }).profile.id;
  const botId = createVirtualBot(session.virtualUsers, {
    first_name: 'Test Bot',
    username: 'test_bot',
  }).profile.id;
  const sent = session.messageSending.sendAccountPrivateChatMessage({
    fromAccountId: adaId,
    chat: { type: 'private', peerId: botId },
    content: { kind: 'text', text: 'Hello' },
  });
  if (!sent.sent) throw new Error(`Expected message to be sent, got ${sent.reason}`);

  assertThrows(
    () => session.botMessageViews.viewEditedMessageForBot(sent.message, botId),
    Error,
    'shows no edit date',
  );
  assertThrows(
    () =>
      session.botMessageViews.viewPrivateMessageForBot({
        ...sent.message,
        id: 'missing-from-box',
      }),
    Error,
    'is not numbered in the message box of',
  );
});

Deno.test('supergroup bot messages ignore synthetic viaBot and cross-supergroup reply targets', async () => {
  using session = buildSessionServices();
  const ownerId = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' }).profile.id;
  const senderBotId = createVirtualBot(session.virtualUsers, {
    first_name: 'Sender Bot',
    username: 'sender_bot',
    enables_bot_to_bot_communication: true,
  }).profile.id;
  const inlineBotId = createVirtualBot(session.virtualUsers, {
    first_name: 'Inline Bot',
    username: 'inline_bot',
    supports_inline_queries: true,
  }).profile.id;
  const team = session.sharedChatAdministration.createSupergroup({
    creatorAccountId: ownerId,
    title: 'Team',
  });
  const otherTeam = session.sharedChatAdministration.createSupergroup({
    creatorAccountId: ownerId,
    title: 'Other Team',
  });
  if (!team.created || !otherTeam.created) throw new Error('Expected supergroups to be created');
  for (const chatId of [team.supergroup.id, otherTeam.supergroup.id]) {
    for (const botId of [senderBotId, inlineBotId]) {
      session.sharedChatAdministration.addChatMember({
        chatId,
        actorAccountId: ownerId,
        memberId: botId,
      });
    }
  }
  const readMessageTextsFor = async (botId: number) => {
    const polled = await session.botUpdateConsumers.getUpdates(botId, {
      limit: 100,
      timeoutSeconds: 0,
    });
    if (!polled.retrieved) throw new Error('Expected updates to be readable');
    const last = polled.updates.at(-1);
    if (last !== undefined) {
      await session.botUpdateConsumers.getUpdates(botId, {
        offset: last.update_id + 1,
        limit: 100,
        timeoutSeconds: 0,
      });
    }
    return polled.updates.flatMap((update) =>
      'message' in update && 'text' in update.message ? [update.message.text] : []
    );
  };
  await readMessageTextsFor(inlineBotId);
  await readMessageTextsFor(senderBotId);

  const elsewhere = session.messageSending.sendChatMessage({
    fromBotId: inlineBotId,
    chat: { type: 'supergroup', chatId: otherTeam.supergroup.id },
    content: { kind: 'text', text: 'Elsewhere' },
  });
  const baseTeamMessage = session.messageSending.sendChatMessage({
    fromBotId: senderBotId,
    chat: { type: 'supergroup', chatId: team.supergroup.id },
    content: { kind: 'text', text: 'Base' },
  });
  if (
    !elsewhere.sent || elsewhere.message.kind !== 'supergroup_message' ||
    !baseTeamMessage.sent || baseTeamMessage.message.kind !== 'supergroup_message'
  ) {
    throw new Error('Expected supergroup bot messages to be sent');
  }

  // Synthetic bot message carrying viaBot or replying to another supergroup must not reach inlineBot.
  session.transactions.emit({
    type: 'message_created',
    message: {
      ...baseTeamMessage.message,
      viaBot: { botId: inlineBotId, inlineMessageId: '1' },
    },
  });
  session.transactions.emit({
    type: 'message_created',
    message: {
      ...baseTeamMessage.message,
      replyToMessageId: elsewhere.message.id,
    },
  });
  assertEquals(await readMessageTextsFor(inlineBotId), []);

  // A reply in the same supergroup does reach inlineBot.
  const elsewhereMessageId = session.botMessageViews.viewSupergroupMessage(
    elsewhere.message,
    senderBotId,
  ).message_id;
  const sameGroupReply = session.messageSending.sendChatMessage({
    fromBotId: senderBotId,
    chat: { type: 'supergroup', chatId: otherTeam.supergroup.id },
    content: { kind: 'text', text: 'Reply in same supergroup' },
    replyTo: { messageId: elsewhereMessageId, allowSendingWithoutReply: false },
  });
  if (!sameGroupReply.sent) throw new Error('Expected same-group reply to be sent');
  assertEquals(await readMessageTextsFor(inlineBotId), ['Reply in same supergroup']);

  // An account message that both replies to senderBot and carries viaBot inlineBot reaches only senderBot.
  const accountReply = session.messageSending.sendAccountSupergroupMessage({
    fromAccountId: ownerId,
    chat: { type: 'supergroup', chatId: team.supergroup.id },
    content: { kind: 'text', text: 'Through inline to sender' },
    replyToMessageId: session.botMessageViews.viewSupergroupMessage(
      baseTeamMessage.message,
      ownerId,
    ).message_id,
  });
  if (!accountReply.sent) throw new Error('Expected account reply to be sent');
  await readMessageTextsFor(senderBotId);
  await readMessageTextsFor(inlineBotId);
  session.transactions.emit({
    type: 'message_created',
    message: {
      ...accountReply.message,
      viaBot: { botId: inlineBotId, inlineMessageId: '2' },
    },
  });
  assertEquals(await readMessageTextsFor(senderBotId), ['Through inline to sender']);
  assertEquals(await readMessageTextsFor(inlineBotId), []);
});

/**
 * Sets a bot's webhook in `session` and has Ada write to the bot, and answers with a reader of the
 * bot's `getWebhookInfo`.
 */
function sendUpdateToWebhook(session: EmulationSession): () => BotApiWebhookInfo {
  const adaId = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' }).profile.id;
  const bot = createVirtualBot(session.virtualUsers, {
    first_name: 'Test Bot',
    username: 'test_bot',
  }).profile;
  session.botUpdateConsumers.setWebhook(bot.id, webhookRequest());
  session.messageSending.sendAccountPrivateChatMessage({
    fromAccountId: adaId,
    chat: { type: 'private', peerId: bot.id },
    content: { kind: 'text', text: 'Hello' },
  });
  return () => session.botUpdateConsumers.getWebhookInfo(bot.id);
}

/** Ada writes to a bot in `session`, and the date of that message as the bot receives it. */
async function readFirstMessageDate(session: EmulationSession): Promise<number | undefined> {
  const adaId = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' }).profile.id;
  const bot = createVirtualBot(session.virtualUsers, {
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  session.messageSending.sendAccountPrivateChatMessage({
    fromAccountId: adaId,
    chat: { type: 'private', peerId: bot.profile.id },
    content: { kind: 'text', text: 'Hello' },
  });
  const result = await session.botUpdateConsumers.getUpdates(bot.profile.id, {
    limit: 100,
    timeoutSeconds: 0,
  });
  const [update] = result.retrieved ? result.updates : [];
  return update !== undefined && 'message' in update ? update.message.date : undefined;
}
