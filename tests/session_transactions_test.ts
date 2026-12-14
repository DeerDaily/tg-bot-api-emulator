import { assertEquals } from '@std/assert';

import { BotUpdateRepository } from '../src/repositories/bot_update/bot_update.ts';
import { SessionLifetime } from '../src/services/session_lifetime/session_lifetime.ts';
import { SessionTransactions } from '../src/transactions/session/session_transactions.ts';
import { SessionChangeJournal } from '../src/transactions/staging/change_staging.ts';
import type { BotApiSupergroupMessage } from '../src/types/bot_api.ts';
import {
  createBotApiCommandSession,
  FAILED_VIEW_MESSAGE,
} from './support/bot_api_command_session.ts';
import { gifImage } from './support/media_samples.ts';
import { createVirtualBot } from './support/virtual_users.ts';

Deno.test('a command whose projection fails after one recipient commits nothing it staged', async () => {
  using fixture = await createSupergroupTransactionFixture({ privacyMode: false });
  const { session, chatId, alpha, beta } = fixture;
  const stateBefore = fixture.readState();
  const viewedByAlpha: BotApiSupergroupMessage[] = [];
  const restoreViews = fixture.failSupergroupViewsFor(beta.id, {
    onView: (viewerId, view) => {
      if (viewerId === alpha.id) viewedByAlpha.push(view);
    },
  });

  const commandError = captureError(() =>
    session.transactions.execute(() => {
      session.messageSending.sendChatMessage({
        fromBotId: alpha.id,
        chat: { type: 'supergroup', chatId },
        content: { kind: 'text', text: 'Morning, team' },
      });
      session.botActivity.recordBotApiCall({
        botId: alpha.id,
        method: 'sendMessage',
        requestedMethod: 'sendMessage',
        via: 'http',
        parameters: { chat_id: String(chatId), text: 'Morning, team' },
        uploadedFiles: [],
        answer: { ok: true, result: { message_id: 1 } },
        chatId,
      });
      // Alpha's update and its file ID for the photo are staged before Beta's view fails.
      fixture.sendAccountPhoto('Notes');
    })
  );
  restoreViews();
  const [alphaView] = viewedByAlpha;
  const stagedPhoto = alphaView !== undefined && 'photo' in alphaView
    ? alphaView.photo.at(-1)
    : undefined;

  assertEquals(
    {
      error: commandError,
      state: fixture.readState(),
      stagedPhotoViewed: stagedPhoto !== undefined,
      stagedPhotoFile: stagedPhoto !== undefined &&
        session.mediaFiles.findObserverFile(alpha.id, stagedPhoto.file_id) !== undefined,
    },
    {
      error: FAILED_VIEW_MESSAGE,
      state: stateBefore,
      stagedPhotoViewed: true,
      stagedPhotoFile: false,
    },
    'Expected the failed command to leave every repository as it was',
  );

  // The next command numbers its messages and updates as though the failed one never ran.
  session.transactions.execute(() => fixture.sendAccountPhoto('Notes'));
  const alphaUpdates = await fixture.callMethodExpectingResult(alpha, 'getUpdates', {}) as Array<
    { update_id: number; message?: { message_id: number } }
  >;
  assertEquals(
    {
      messageIds: alphaUpdates.map((update) => update.message?.message_id),
      alphaUpdateIds: alphaUpdates.map((update) => update.update_id),
    },
    {
      messageIds: [stateBefore.messageCount + 1],
      alphaUpdateIds: [fixture.nextAlphaUpdateId],
    },
    'Expected the failed command to have used up no message or update ID',
  );
});

Deno.test('an album whose second member fails to project commits none of its members', async () => {
  using fixture = await createSupergroupTransactionFixture({ privacyMode: false });
  const stateBefore = fixture.readState();
  const restoreViews = fixture.failSupergroupViewsFor(fixture.alpha.id, { failingViewNumber: 2 });

  const commandError = captureError(() =>
    fixture.session.transactions.execute(() => fixture.sendAccountAlbum(['First', 'Second']))
  );
  restoreViews();

  assertEquals(
    { error: commandError, state: fixture.readState() },
    { error: FAILED_VIEW_MESSAGE, state: stateBefore },
    "Expected the album's first member to be reverted with the second",
  );
});

Deno.test('consumers learn of a command only once it is published, and a failing one undoes nothing', async () => {
  const notificationFailures: string[] = [];
  const journal = new SessionChangeJournal({
    reportNotificationFailure: (error) => {
      notificationFailures.push(error instanceof Error ? error.message : String(error));
    },
  });
  const botUpdates = new BotUpdateRepository(journal);
  const transactions = new SessionTransactions({
    journal,
    lifetime: new SessionLifetime(new AbortController().signal),
    projector: { project: () => {} },
  });
  const notifications: string[] = [];
  const longPoll = botUpdates.waitForUpdate(10, {
    awaitedUpdateId: botUpdates.getNextUpdateId(10),
  });

  transactions.execute(() => {
    journal.notifyAfterPublication(() => {
      notifications.push('failing consumer');
      throw new Error('The consumer failed');
    });
    botUpdates.enqueueMessageUpdate(10, {
      message_id: 1,
      from: { id: 1, is_bot: false, first_name: 'Ada' },
      chat: { id: 1, type: 'private', first_name: 'Ada' },
      date: 1_700_000_000,
      text: 'Notes',
    });
    journal.notifyAfterPublication(() => notifications.push('later consumer'));
    notifications.push(`command ended with ${notifications.length} notifications`);
  });

  assertEquals(
    {
      notifications,
      failures: notificationFailures,
      alphaUpdates: botUpdates.readPendingUpdates(10).length,
      longPoll: await longPoll,
    },
    {
      notifications: [
        'command ended with 0 notifications',
        'failing consumer',
        'later consumer',
      ],
      failures: ['The consumer failed'],
      alphaUpdates: 1,
      longPoll: 'notified',
    },
    'Expected consumers to run after publication, and the failing one to undo or stop nothing',
  );
});

Deno.test('a command after its session ended does not run, and commands do not nest', async () => {
  using fixture = await createSupergroupTransactionFixture({ privacyMode: false });
  const { session } = fixture;
  const stateBefore = fixture.readState();

  const nestingError = captureError(() =>
    session.transactions.execute(() => {
      fixture.sendAccountPhoto('Outer');
      session.transactions.execute(() => fixture.sendAccountPhoto('Inner'));
    })
  );
  const joinedChangeError = captureError(() =>
    session.transactions.execute(() => {
      session.transactions.withinTransaction(() => fixture.sendAccountPhoto('Joined'));
      throw new Error('The command failed after its change');
    })
  );
  const stateAfterFailures = fixture.readState();
  session.end();
  let ranAfterEnd = false;
  const execution = session.transactions.execute(() => {
    ranAfterEnd = true;
  });

  assertEquals(
    { nestingError, joinedChangeError, stateAfterFailures, execution, ranAfterEnd },
    {
      nestingError: 'A transaction is already open; transactions do not nest',
      joinedChangeError: 'The command failed after its change',
      stateAfterFailures: stateBefore,
      execution: { executed: false, reason: 'session_ended' },
      ranAfterEnd: false,
    },
    'Expected nested and joined changes to abort with their command, and an ended session to refuse',
  );
});

Deno.test('each event of a command is projected against staged state and drops aborted bot routing', async () => {
  using fixture = await createSupergroupTransactionFixture({ privacyMode: true });
  const { session, adaId, chatId, alpha, beta } = fixture;

  const abortedSendError = captureError(() =>
    session.transactions.execute(() => {
      session.messageSending.sendChatMessage({
        fromBotId: alpha.id,
        chat: { type: 'supergroup', chatId },
        content: { kind: 'text', text: 'Aborted reply' },
      });
      throw new Error('The send aborted before publication');
    })
  );

  session.transactions.execute(() => {
    // Alpha's aborted send must not claim last-bot routing, so /help still reaches every bot.
    session.messageSending.sendAccountSupergroupMessage({
      fromAccountId: adaId,
      chat: { type: 'supergroup', chatId },
      content: { kind: 'text', text: '/help' },
    });
    session.messageSending.sendChatMessage({
      fromBotId: alpha.id,
      chat: { type: 'supergroup', chatId },
      content: { kind: 'text', text: 'I am listening' },
    });
    // Alpha now wrote last, so only it receives the next such command.
    session.messageSending.sendAccountSupergroupMessage({
      fromAccountId: adaId,
      chat: { type: 'supergroup', chatId },
      content: { kind: 'text', text: '/start' },
    });
  });

  const texts = async (bot: typeof alpha) =>
    (await fixture.callMethodExpectingResult(bot, 'getUpdates', {}) as Array<
      { message?: { text?: string } }
    >).map((update) => update.message?.text);
  assertEquals(
    { abortedSendError, alpha: await texts(alpha), beta: await texts(beta) },
    {
      abortedSendError: 'The send aborted before publication',
      alpha: ['/help', '/start'],
      beta: ['/help'],
    },
    'Expected aborted bot routing to roll back and committed routing to steer the later command',
  );
});

async function createSupergroupTransactionFixture(
  { privacyMode }: { readonly privacyMode: boolean },
) {
  using disposalOnFailure = new DisposableStack();
  const harness = disposalOnFailure.use(createBotApiCommandSession('session-transactions'));
  const { session } = harness;
  const adaId = harness.createAccount('Ada');
  const createGroupBot = (username: string) =>
    createVirtualBot(session.virtualUsers, {
      first_name: username,
      username,
      can_read_all_group_messages: !privacyMode,
    }).profile;
  const alpha = createGroupBot('alpha_bot');
  const beta = createGroupBot('beta_bot');
  const creation = session.sharedChatAdministration.createSupergroup({
    title: 'Team',
    creatorAccountId: adaId,
  });
  if (!creation.created) {
    throw new Error(`Expected supergroup to be created: ${creation.reason}`);
  }
  const chatId = creation.supergroup.id;
  for (const bot of [alpha, beta]) {
    session.sharedChatAdministration.addChatMember({
      actorAccountId: adaId,
      chatId,
      memberId: bot.id,
    });
  }
  let nextAlphaUpdateId = 1;
  for (const bot of [alpha, beta]) {
    const pending = await harness.callMethodExpectingResult(bot, 'getUpdates', {}) as Array<
      { update_id: number }
    >;
    const last = pending.at(-1);
    if (last !== undefined) {
      await harness.callMethodExpectingResult(bot, 'getUpdates', {
        offset: String(last.update_id + 1),
      });
      if (bot.id === alpha.id) nextAlphaUpdateId = last.update_id + 1;
    }
  }

  const disposal = disposalOnFailure.move();
  return {
    ...harness,
    adaId,
    chatId,
    alpha,
    beta,
    nextAlphaUpdateId,
    sendAccountPhoto: (caption: string) =>
      session.messageSending.sendAccountSupergroupMessage({
        fromAccountId: adaId,
        chat: { type: 'supergroup', chatId },
        content: {
          kind: 'media',
          upload: {
            type: 'photo',
            content: gifImage(4, 3),
            width: 4,
            height: 3,
            imageFormat: 'gif',
          },
          caption,
        },
      }),
    sendAccountAlbum: (captions: readonly string[]) =>
      session.messageSending.sendAccountSupergroupAlbum({
        fromAccountId: adaId,
        chat: { type: 'supergroup', chatId },
        contents: captions.map((caption) => ({
          kind: 'media',
          upload: {
            type: 'photo',
            content: gifImage(4, 3),
            width: 4,
            height: 3,
            imageFormat: 'gif',
          },
          caption,
        })),
      }),
    readState: () => {
      const history = session.supergroupMessaging.getMessageHistory({ accountId: adaId, chatId });
      return {
        messageCount: history.found ? history.messages.length : -1,
        pendingUpdates: harness.countPendingUpdates([alpha, beta]),
        activityHead: session.botActivity.getHeadPosition(),
      };
    },
    [Symbol.dispose]: () => disposal.dispose(),
  };
}

Deno.test('a command paused after prepare commits nothing if the session ends before commit', async () => {
  using fixture = await createSupergroupTransactionFixture({ privacyMode: false });
  const paused = await fixture.prepareAndPauseCommand(fixture.alpha, 'sendMessage', {
    chat_id: String(fixture.chatId),
    text: 'Prepared before end',
  });
  const stateBefore = fixture.readState();

  fixture.session.end();
  const outcome = await paused.commit();

  assertEquals(outcome, { answered: false, reason: 'session_ended' });
  assertEquals(fixture.readState(), stateBefore);
});

Deno.test('a delayed webhook reply body commits on a live session and commits nothing on an ended one', async () => {
  using live = await createSupergroupTransactionFixture({ privacyMode: false });
  const liveBefore = live.readState();
  const liveReply = live.holdWebhookReply(live.alpha, {
    method: 'sendMessage',
    chat_id: String(live.chatId),
    text: 'Live webhook reply',
  });
  await liveReply.release();
  assertEquals(live.readState().messageCount, liveBefore.messageCount + 1);
  assertEquals(live.readState().activityHead, liveBefore.activityHead + 1);

  using ended = await createSupergroupTransactionFixture({ privacyMode: false });
  const endedBefore = ended.readState();
  const endedReply = ended.holdWebhookReply(ended.alpha, {
    method: 'sendMessage',
    chat_id: String(ended.chatId),
    text: 'Ended webhook reply',
  });
  ended.session.end();
  await endedReply.release();
  assertEquals(ended.readState(), endedBefore);
});

function captureError(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'no error';
}
