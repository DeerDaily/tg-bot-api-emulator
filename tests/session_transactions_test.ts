import { assertEquals, assertThrows } from '@std/assert';

import { createEmulationApi } from '../src/api/mod.ts';
import { BotUpdateRepository } from '../src/repositories/bot_update/bot_update.ts';
import type { RecordedBotApiCall } from '../src/services/bot_activity/bot_activity.ts';
import { SessionLifetime } from '../src/services/session_lifetime/session_lifetime.ts';
import { SessionTransactions } from '../src/transactions/session/session_transactions.ts';
import { SessionChangeJournal } from '../src/transactions/staging/change_staging.ts';
import type { BotApiSupergroupMessage } from '../src/types/bot_api.ts';
import {
  createBotApiCommandSession,
  FAILED_VIEW_MESSAGE,
} from './support/bot_api_command_session.ts';
import { botApiResult, photoSizeOf } from './support/bot_api_requests.ts';
import { gifImage } from './support/media_samples.ts';
import { buildSessionServices } from './support/session_services.ts';
import { createVirtualAccount, createVirtualBot } from './support/virtual_users.ts';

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

Deno.test('aborting bot creation reverts identity, ID lookup, and token lookup so retry succeeds cleanly', () => {
  using session = buildSessionServices();
  let abortedToken = '';

  assertThrows(
    () =>
      session.transactions.execute(() => {
        const created = session.virtualUsers.createBot({
          first_name: 'Probe Bot',
          username: 'probe_bot',
        });
        if (!created.created) {
          throw new Error(`Unexpected setup failure: ${created.reason}`);
        }
        abortedToken = created.bot.token;
        throw new Error('Injected bot creation abort');
      }),
    Error,
    'Injected bot creation abort',
  );

  assertEquals(session.virtualUsers.findBotByToken(abortedToken), undefined);
  assertEquals(session.webhookAttempts.getScheduling(1), {
    found: false,
    reason: 'bot_not_found',
  });

  const retried = session.virtualUsers.createBot({
    first_name: 'Probe Bot',
    username: 'probe_bot',
  });
  assertEquals(retried.created, true);
  if (!retried.created) {
    throw new Error(`Expected retry to succeed, received ${retried.reason}`);
  }
  assertEquals(retried.bot.profile.id, 1);
  assertEquals(session.virtualUsers.findBotByToken(abortedToken), undefined);
  assertEquals(session.virtualUsers.findBotByToken(retried.bot.token), retried.bot.profile);
});

Deno.test('aborting account creation reverts identity and account storage so retry succeeds with ID 1', () => {
  using session = buildSessionServices();

  assertThrows(
    () =>
      session.transactions.execute(() => {
        const created = session.virtualUsers.createAccount({
          first_name: 'Ada',
          username: 'ada_user',
        });
        if (!created.created) {
          throw new Error(`Unexpected setup failure: ${created.reason}`);
        }
        throw new Error('Injected account creation abort');
      }),
    Error,
    'Injected account creation abort',
  );

  assertEquals(
    session.privateMessaging.getPrivateMessageHistory({ accountId: 1, botId: 2 }),
    { found: false, reason: 'account_not_found' },
  );

  const retried = session.virtualUsers.createAccount({
    first_name: 'Ada',
    username: 'ada_user',
  });
  assertEquals(retried.created, true);
  if (!retried.created) {
    throw new Error(`Expected retry to succeed, received ${retried.reason}`);
  }
  assertEquals(retried.account.profile.id, 1);
});

Deno.test('aborting repeated web resource overwrites restores the original resource bytes', async () => {
  using session = buildSessionServices();
  const url = 'https://files.example/report.txt';
  const encoder = new TextEncoder();
  const initial = session.webResources.registerWebResource({
    url,
    status: 200,
    contentType: 'text/plain',
    content: encoder.encode('before'),
  });
  assertEquals(initial.registered, true);

  assertThrows(
    () =>
      session.transactions.execute(() => {
        const firstOverwrite = session.webResources.registerWebResource({
          url,
          status: 200,
          contentType: 'text/plain',
          content: encoder.encode('middle'),
        });
        const secondOverwrite = session.webResources.registerWebResource({
          url,
          status: 200,
          contentType: 'text/plain',
          content: encoder.encode('after'),
        });
        assertEquals([firstOverwrite.registered, secondOverwrite.registered], [true, true]);
        throw new Error('Injected web resource overwrite abort');
      }),
    Error,
    'Injected web resource overwrite abort',
  );

  const response = await session.webResources.fetchWebResource(new Request(url));
  assertEquals(await response.text(), 'before');
});

Deno.test('a getFile call whose activity recording fails publishes no download path and keeps numbering on retry', async () => {
  using session = buildSessionServices({ id: 'get-file-rollback' });
  const caughtErrors: unknown[] = [];
  const api = createEmulationApi({
    sessionLifecycle: {
      createSession: () => {
        throw new Error('The test creates no session through the API');
      },
      endSession: () => false,
      getSessionById: (sessionId) => sessionId === session.id ? session : undefined,
    },
    publicOrigin: 'http://emulator.test',
  });
  api.onError((error, context) => {
    caughtErrors.push(error);
    return context.text('Injected test failure', 500);
  });
  const ada = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' });
  const alpha = createVirtualBot(session.virtualUsers, {
    first_name: 'Alpha',
    username: 'alpha_bot',
  });
  const started = session.messageSending.sendAccountPrivateChatMessage({
    fromAccountId: ada.profile.id,
    chat: { type: 'private', peerId: alpha.profile.id },
    content: { kind: 'text', text: '/start' },
  });
  assertEquals(started.sent, true);

  const gifBytes = gifImage(1, 1);
  const botApiRoot = `/sessions/${session.id}/bot-api`;
  const formData = new FormData();
  formData.append('chat_id', String(ada.profile.id));
  formData.append(
    'photo',
    new File([new Uint8Array(gifBytes)], 'sample.gif', { type: 'image/gif' }),
  );
  const uploadResponse = await api.request(`${botApiRoot}/bot${alpha.token}/sendPhoto`, {
    method: 'POST',
    body: formData,
  });
  assertEquals(uploadResponse.status, 200);
  const fileId = photoSizeOf(botApiResult(await uploadResponse.json()))?.file_id;
  if (typeof fileId !== 'string' || fileId.length === 0) {
    throw new Error(`Expected sendPhoto to return a non-empty photo file_id, received ${fileId}`);
  }
  const activityHeadBefore = session.botActivity.getHeadPosition();

  const injectedError = new Error('Injected getFile recording failure');
  const interceptedCalls: RecordedBotApiCall[] = [];
  const recordBotApiCall = session.botActivity.recordBotApiCall.bind(session.botActivity);
  session.botActivity.recordBotApiCall = (call) => {
    interceptedCalls.push(call);
    // Append to the staged log first so the unchanged head proves activity rollback too.
    recordBotApiCall(call);
    throw injectedError;
  };
  try {
    const failedGetFile = await api.request(
      `${botApiRoot}/bot${alpha.token}/getFile?file_id=${encodeURIComponent(fileId)}`,
    );
    assertEquals(failedGetFile.status, 500);
    await failedGetFile.body?.cancel();
  } finally {
    session.botActivity.recordBotApiCall = recordBotApiCall;
  }

  assertEquals(caughtErrors.length, 1);
  if (caughtErrors[0] !== injectedError) {
    throw new Error('Expected the 500 response to come from the injected recording error');
  }
  assertEquals(interceptedCalls.length, 1);
  const interceptedResult = botApiResult(interceptedCalls[0].answer);
  assertEquals(
    [
      interceptedCalls[0].method,
      interceptedCalls[0].parameters.file_id,
      interceptedResult?.file_id,
      interceptedResult?.file_path,
    ],
    ['getFile', fileId, fileId, 'photos/file_0.gif'],
    'Expected the aborted call to have prepared photos/file_0.gif for this file_id before failing',
  );

  const downloadPath = `${botApiRoot}/file/bot${alpha.token}/photos/file_0.gif`;
  const abortedDownload = await api.request(downloadPath);
  assertEquals(abortedDownload.status, 404);
  await abortedDownload.body?.cancel();
  assertEquals(
    session.botActivity.getHeadPosition(),
    activityHeadBefore,
    'Expected aborted getFile to roll back its staged activity entry',
  );

  const retriedGetFile = await api.request(
    `${botApiRoot}/bot${alpha.token}/getFile?file_id=${encodeURIComponent(fileId)}`,
  );
  assertEquals(retriedGetFile.status, 200);
  const retriedResult = botApiResult(await retriedGetFile.json());
  assertEquals(
    [retriedResult?.file_id, retriedResult?.file_path, session.botActivity.getHeadPosition()],
    [fileId, 'photos/file_0.gif', activityHeadBefore + 1],
    'Expected retried getFile to reuse photos/file_0.gif and record one activity entry',
  );

  const committedDownload = await api.request(downloadPath);
  assertEquals(committedDownload.status, 200);
  assertEquals(new Uint8Array(await committedDownload.arrayBuffer()), gifBytes);
});

Deno.test('SessionTransactions enforces synchronous callbacks at compile time and runtime across execute and withinTransaction', () => {
  using session = buildSessionServices({ id: 'sync-tx' });

  const _compileChecks = (condition: boolean, unknownValue: unknown) => {
    // @ts-expect-error async execute callback is forbidden.
    session.transactions.execute(async () => await Promise.resolve(1));
    // @ts-expect-error execute callback returning a Promise is forbidden.
    session.transactions.execute(() => Promise.resolve(1));
    // @ts-expect-error execute callback returning a union containing a Promise is forbidden.
    session.transactions.execute(() => condition ? 1 : Promise.resolve(1));
    // @ts-expect-error execute callback returning unknown is forbidden.
    session.transactions.execute(() => unknownValue);

    // @ts-expect-error async withinTransaction callback is forbidden.
    session.transactions.withinTransaction(async () => await Promise.resolve(1));
    // @ts-expect-error withinTransaction callback returning a Promise is forbidden.
    session.transactions.withinTransaction(() => Promise.resolve(1));
    // @ts-expect-error withinTransaction callback returning a union containing a Promise is forbidden.
    session.transactions.withinTransaction(() => condition ? 1 : Promise.resolve(1));
    // @ts-expect-error withinTransaction callback returning unknown is forbidden.
    session.transactions.withinTransaction(() => unknownValue);
  };
  void _compileChecks;

  const createAsyncOutcomes = (): readonly [label: string, produce: () => unknown][] => [
    ['rejected Promise', () => Promise.reject(new Error('rejected inside sync tx'))],
    [
      'shadowed-catch rejected Promise',
      () => Object.assign(Promise.reject(new Error('shadowed catch')), { catch: undefined }),
    ],
    [
      'proxied Promise throwing on catch',
      () =>
        new Proxy(Promise.resolve(1), {
          get(target, property, receiver) {
            if (property === 'catch') {
              throw new Error('proxy catch access failed');
            }
            const value = Reflect.get(target, property, receiver);
            return typeof value === 'function' ? value.bind(target) : value;
          },
        }),
    ],
    ['object thenable', () => ({ then: () => {} })],
    ['function thenable', () => Object.assign(() => {}, { then: () => {} })],
  ];

  // Top-level execute and standalone withinTransaction roll back staged writes and drop effects.
  for (const mode of ['execute', 'withinTransaction'] as const) {
    for (const [label, produce] of createAsyncOutcomes()) {
      const headBefore = session.botActivity.getHeadPosition();
      let postPublishRan = false;
      const widenedCallback: () => void = () => {
        session.botActivity.recordBotApiCall({
          botId: 1,
          method: 'getMe',
          requestedMethod: 'getMe',
          via: 'http',
          parameters: {},
          uploadedFiles: [],
          answer: { ok: true, result: true },
        });
        session.transactions.runAfterPublication(() => {
          postPublishRan = true;
        });
        return produce();
      };

      assertThrows(
        () =>
          mode === 'execute'
            ? session.transactions.execute(widenedCallback)
            : session.transactions.withinTransaction(widenedCallback),
        TypeError,
        'SessionTransactions commands must be synchronous',
        `Expected ${mode} to reject ${label}`,
      );
      assertEquals(postPublishRan, false, `Expected ${mode} (${label}) to drop effects`);
      assertEquals(
        session.botActivity.getHeadPosition(),
        headBefore,
        `Expected ${mode} (${label}) to roll back staged writes`,
      );
    }
  }

  // Joined withinTransaction rejects async outcomes, even if the outer command catches the TypeError.
  for (const catchInner of [false, true]) {
    for (const [label, produce] of createAsyncOutcomes()) {
      const headBefore = session.botActivity.getHeadPosition();
      let postPublishRan = false;
      let innerErrorCaught = false;
      const widenedInner: () => void = () => {
        session.botActivity.recordBotApiCall({
          botId: 1,
          method: 'getMe',
          requestedMethod: 'getMe',
          via: 'http',
          parameters: {},
          uploadedFiles: [],
          answer: { ok: true, result: true },
        });
        session.transactions.runAfterPublication(() => {
          postPublishRan = true;
        });
        return produce();
      };

      assertThrows(
        () =>
          session.transactions.execute(() => {
            session.botActivity.recordBotApiCall({
              botId: 1,
              method: 'getMe',
              requestedMethod: 'getMe',
              via: 'http',
              parameters: {},
              uploadedFiles: [],
              answer: { ok: true, result: true },
            });
            session.transactions.runAfterPublication(() => {
              postPublishRan = true;
            });
            if (catchInner) {
              try {
                session.transactions.withinTransaction(widenedInner);
              } catch (error) {
                innerErrorCaught = error instanceof TypeError;
              }
            } else {
              session.transactions.withinTransaction(widenedInner);
            }
          }),
        TypeError,
        'SessionTransactions commands must be synchronous',
        `Expected joined withinTransaction (${label}, catchInner=${catchInner}) to abort outer execute`,
      );
      assertEquals(innerErrorCaught, catchInner);
      assertEquals(postPublishRan, false);
      assertEquals(session.botActivity.getHeadPosition(), headBefore);
    }
  }

  // The journal remains healthy and accepts subsequent synchronous commands cleanly.
  const committed = session.transactions.execute(() => {
    session.botActivity.recordBotApiCall({
      botId: 1,
      method: 'getMe',
      requestedMethod: 'getMe',
      via: 'http',
      parameters: {},
      uploadedFiles: [],
      answer: { ok: true, result: true },
    });
    return 'committed';
  });
  assertEquals(committed, { executed: true, result: 'committed' });
  assertEquals(session.botActivity.getHeadPosition(), 1);
});

Deno.test('chooseInlineQueryResult rolls back staged message and bot update when HTTP view formatting throws', async () => {
  using session = buildSessionServices({ id: 'inline-view-rollback' });
  const caughtErrors: unknown[] = [];
  const api = createEmulationApi({
    sessionLifecycle: {
      createSession: () => {
        throw new Error('The test creates no session through the API');
      },
      endSession: () => false,
      getSessionById: (sessionId) => sessionId === session.id ? session : undefined,
    },
    publicOrigin: 'http://emulator.test',
  });
  api.onError((error, context) => {
    caughtErrors.push(error);
    return context.text('Injected inline view failure', 500);
  });

  const ada = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' });
  const inlineBot = createVirtualBot(session.virtualUsers, {
    first_name: 'Inline Bot',
    username: 'inline_bot',
    supports_inline_queries: true,
    receives_chosen_inline_results: true,
  });
  const sentQuery = session.inlineQueries.sendInlineQuery({
    fromAccountId: ada.profile.id,
    botId: inlineBot.profile.id,
    chat: { type: 'private', botId: inlineBot.profile.id },
    query: 'hello',
    offset: '',
  });
  if (!sentQuery.sent) {
    throw new Error(`Expected inline query sent, got ${sentQuery.reason}`);
  }
  const answered = session.inlineQueries.answerInlineQuery({
    fromBotId: inlineBot.profile.id,
    inlineQueryId: sentQuery.inlineQuery.id,
    results: [{
      kind: 'article',
      id: 'res-1',
      title: 'Greeting',
      description: '',
      url: '',
      messageContent: { kind: 'text', text: 'Hello from inline' },
    }],
    cacheTimeSeconds: 0,
    isPersonal: false,
    nextOffset: '',
  });
  if (!answered.answered) {
    throw new Error(`Expected inline query answered, got ${answered.reason}`);
  }
  const readInlineBotUpdates = async (offset?: number) => {
    const query = offset === undefined ? '' : `?offset=${offset}`;
    const response = await api.request(
      `/sessions/${session.id}/bot-api/bot${inlineBot.token}/getUpdates${query}`,
    );
    assertEquals(response.status, 200);
    return (await response.json()).result as Array<{ readonly update_id: number }>;
  };
  // Clear the inline_query update so only chosen_inline_result / message updates would appear next.
  const initialUpdates = await readInlineBotUpdates();
  const lastInitial = initialUpdates.at(-1);
  if (lastInitial !== undefined) {
    await readInlineBotUpdates(lastInitial.update_id + 1);
  }
  assertEquals(
    session.botUpdateConsumers.getWebhookInfo(inlineBot.profile.id).pending_update_count,
    0,
  );

  const injectedError = new Error('Injected inline view error');
  const originalCommit = session.inlineQueries.commitInlineQueryResultChoice.bind(
    session.inlineQueries,
  );
  const originalView = session.botMessageViews.viewPrivateMessageForBot.bind(
    session.botMessageViews,
  );
  let afterServiceCommit = false;
  let viewCallCount = 0;
  // Let domain commit and event projection run to completion, then fail at the HTTP response view.
  session.inlineQueries.commitInlineQueryResultChoice = (prepared) => {
    const result = originalCommit(prepared);
    afterServiceCommit = true;
    return result;
  };
  session.botMessageViews.viewPrivateMessageForBot = (message) => {
    viewCallCount += 1;
    if (afterServiceCommit) {
      throw injectedError;
    }
    return originalView(message);
  };
  try {
    const failedResponse = await api.request(
      `/sessions/${session.id}/accounts/${ada.profile.id}/inline-queries/${sentQuery.inlineQuery.id}/chosen-results`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result_id: 'res-1' }),
      },
    );
    await failedResponse.body?.cancel();
    assertEquals(failedResponse.status, 500);
  } finally {
    session.inlineQueries.commitInlineQueryResultChoice = originalCommit;
    session.botMessageViews.viewPrivateMessageForBot = originalView;
  }

  assertEquals(afterServiceCommit, true, 'Expected commitInlineQueryResultChoice to finish first');
  assertEquals(
    viewCallCount >= 2,
    true,
    `Expected projection view before HTTP view failure, got ${viewCallCount} view call(s)`,
  );
  assertEquals(caughtErrors, [injectedError]);
  const historyAfterFailure = session.privateMessaging.getPrivateMessageHistory({
    accountId: ada.profile.id,
    botId: inlineBot.profile.id,
  });
  assertEquals(historyAfterFailure, { found: true, messages: [] });
  assertEquals(await readInlineBotUpdates(), []);
});

Deno.test('chooseInlineQueryResult aborts web download and answers 404 session_not_found when session ends during prepare', async () => {
  using session = buildSessionServices({ id: 'inline-download-end-race' });
  const api = createEmulationApi({
    sessionLifecycle: {
      createSession: () => {
        throw new Error('The test creates no session through the API');
      },
      endSession: () => false,
      getSessionById: (sessionId) => sessionId === session.id ? session : undefined,
    },
    publicOrigin: 'http://emulator.test',
  });

  const ada = createVirtualAccount(session.virtualUsers, { first_name: 'Ada' });
  const inlineBot = createVirtualBot(session.virtualUsers, {
    first_name: 'Inline Bot',
    username: 'inline_bot',
    supports_inline_queries: true,
    receives_chosen_inline_results: true,
  });
  const sentQuery = session.inlineQueries.sendInlineQuery({
    fromAccountId: ada.profile.id,
    botId: inlineBot.profile.id,
    chat: { type: 'private', botId: inlineBot.profile.id },
    query: 'doc',
    offset: '',
  });
  if (!sentQuery.sent) {
    throw new Error(`Expected inline query sent, got ${sentQuery.reason}`);
  }
  const documentUrl = 'https://files.example/guide.pdf';
  const answered = session.inlineQueries.answerInlineQuery({
    fromBotId: inlineBot.profile.id,
    inlineQueryId: sentQuery.inlineQuery.id,
    results: [{
      kind: 'document',
      id: 'doc-1',
      document: { source: 'web', url: documentUrl },
      thumbnailUrl: '',
      title: 'Guide',
      description: '',
      messageContent: { kind: 'web_document', url: documentUrl, caption: '' },
    }],
    cacheTimeSeconds: 0,
    isPersonal: false,
    nextOffset: '',
  });
  if (!answered.answered) {
    throw new Error(`Expected inline query answered, got ${answered.reason}`);
  }
  const readInlineBotUpdates = async (offset?: number) => {
    const query = offset === undefined ? '' : `?offset=${offset}`;
    const response = await api.request(
      `/sessions/${session.id}/bot-api/bot${inlineBot.token}/getUpdates${query}`,
    );
    assertEquals(response.status, 200);
    return (await response.json()).result as Array<{ readonly update_id: number }>;
  };
  const initialUpdates = await readInlineBotUpdates();
  const lastInitial = initialUpdates.at(-1);
  if (lastInitial !== undefined) {
    await readInlineBotUpdates(lastInitial.update_id + 1);
  }
  assertEquals(
    session.botUpdateConsumers.getWebhookInfo(inlineBot.profile.id).pending_update_count,
    0,
  );

  const downloadStarted = Promise.withResolvers<AbortSignal | undefined>();
  const finishDownload = Promise.withResolvers<
    { readonly downloaded: false; readonly reason: 'web_content_unavailable' }
  >();
  const originalDownload = session.mediaFiles.downloadInlineResultWebFile.bind(session.mediaFiles);
  session.mediaFiles.downloadInlineResultWebFile = (request) => {
    downloadStarted.resolve(request.signal);
    return finishDownload.promise;
  };
  try {
    const responsePromise = api.request(
      `/sessions/${session.id}/accounts/${ada.profile.id}/inline-queries/${sentQuery.inlineQuery.id}/chosen-results`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ result_id: 'doc-1' }),
      },
    );
    const downloadSignal = await downloadStarted.promise;
    assertEquals(downloadSignal?.aborted, false, 'Expected bound download signal initially live');

    session.end();
    assertEquals(
      downloadSignal?.aborted,
      true,
      'Expected session.end() to abort the bound signal passed into inline web download',
    );

    finishDownload.resolve({ downloaded: false, reason: 'web_content_unavailable' });
    const response = await responsePromise;
    assertEquals(response.status, 404);
    assertEquals(await response.json(), { reason: 'session_not_found' });
    assertEquals(
      [
        response.headers.get('Action-Receipt-Session-Id'),
        response.headers.get('Action-Receipt-Activity-Position'),
      ],
      [null, null],
    );
  } finally {
    session.mediaFiles.downloadInlineResultWebFile = originalDownload;
  }

  const historyAfterEnd = session.privateMessaging.getPrivateMessageHistory({
    accountId: ada.profile.id,
    botId: inlineBot.profile.id,
  });
  assertEquals(historyAfterEnd, { found: true, messages: [] });
  assertEquals(
    session.botUpdateConsumers.getWebhookInfo(inlineBot.profile.id).pending_update_count,
    0,
  );
});

function captureError(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'no error';
}
