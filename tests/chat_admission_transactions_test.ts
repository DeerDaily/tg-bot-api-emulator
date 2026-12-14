import { assertEquals } from '@std/assert';
import type { BotApiUpdateType } from '../src/types/bot_api.ts';
import {
  grantSupergroupAdministratorRights,
  type SupergroupAdministratorRight,
} from '../src/types/chat_membership.ts';
import type { VirtualBotProfile } from '../src/types/virtual_bot.ts';
import {
  createBotApiCommandSession,
  FAILED_VIEW_MESSAGE,
} from './support/bot_api_command_session.ts';
import { assertEqualsInFieldOrder } from './support/field_order_assertion.ts';

const SUBSCRIBED_UPDATE_TYPES: ReadonlySet<BotApiUpdateType> = new Set([
  'message',
  'chat_member',
  'chat_join_request',
]);

Deno.test('an approval whose projection fails after one administrator bot commits nothing', async () => {
  using fixture = await createSessionFixture();
  const stateBefore = fixture.readState();
  const approve = () =>
    fixture.session.transactions.execute(() =>
      fixture.session.chatAdmission.approveJoinRequestAsBot({
        deciderBotId: fixture.alpha.id,
        chatId: fixture.chatId,
        userId: fixture.graceId,
      })
    );

  // Alpha's `chat_member` update is staged before Beta's fails.
  const restoreViews = fixture.failChatMemberViewsFor(fixture.beta.id);
  const failedApproval = captureError(approve);
  restoreViews();
  const stateAfterFailure = fixture.readState();
  const approval = approve();
  const alphaUpdates = await fixture.callMethodExpectingResult(
    fixture.alpha,
    'getUpdates',
    {},
  ) as Array<{ update_id: number; chat_member?: unknown; message?: { message_id: number } }>;

  assertEquals(
    {
      failedApproval,
      stateAfterFailure,
      approval,
      alphaUpdateKinds: alphaUpdates.map((update) => ({
        chatMember: 'chat_member' in update,
        serviceMessageId: update.message?.message_id ?? null,
      })),
    },
    {
      failedApproval: FAILED_VIEW_MESSAGE,
      stateAfterFailure: stateBefore,
      approval: { executed: true, result: { decided: true } },
      alphaUpdateKinds: [
        { chatMember: true, serviceMessageId: null },
        { chatMember: false, serviceMessageId: (stateBefore.messageCount as number) + 1 },
      ],
    },
    'Expected the failed approval to leave the request pending and use up no ID',
  );
});

Deno.test('an account approval outside any command commits nothing when a projection fails', async () => {
  using fixture = await createSessionFixture();
  const stateBefore = fixture.readState();

  const restoreViews = fixture.failChatMemberViewsFor(fixture.beta.id);
  const failedApproval = captureError(() =>
    fixture.session.chatAdmission.decideJoinRequestAsAccount({
      deciderAccountId: fixture.adaId,
      chatId: fixture.chatId,
      userId: fixture.graceId,
      decision: 'approve',
    })
  );
  restoreViews();

  assertEquals(
    { failedApproval, state: fixture.readState() },
    { failedApproval: FAILED_VIEW_MESSAGE, state: stateBefore },
    'Expected the approval to run as a transaction of its own and to be reverted whole',
  );
});

Deno.test('approveChatJoinRequest records nothing when its projection fails', async () => {
  using fixture = await createSessionFixture();
  const stateBefore = fixture.readState();
  const restoreViews = fixture.failChatMemberViewsFor(fixture.beta.id);

  const failedCall = await fixture
    .callMethod(fixture.alpha, 'approveChatJoinRequest', fixture.approvalParameters())
    .then(() => 'no error', (error: Error) => error.message);
  restoreViews();

  assertEquals(
    { failedCall, state: fixture.readState() },
    { failedCall: FAILED_VIEW_MESSAGE, state: stateBefore },
    'Expected neither the join, its updates nor the call to be committed or recorded',
  );
});

Deno.test('a decision prepared before the bot lost its right is not committed', async () => {
  using fixture = await createSessionFixture();
  const reply = fixture.holdWebhookReply(
    fixture.alpha,
    fixture.approvalParameters('approveChatJoinRequest'),
  );

  // Ada takes Alpha's right to invite users while its reply is still being read.
  fixture.promote(fixture.alpha, ['can_delete_messages']);
  const stateBeforeRelease = fixture.readState();
  await reply.release();

  assertEqualsInFieldOrder(
    { state: fixture.readState(), answer: await fixture.lastRecordedAnswer() },
    {
      state: { ...stateBeforeRelease, activityHead: stateBeforeRelease.activityHead + 1 },
      answer: {
        ok: false,
        error_code: 400,
        description: 'Bad Request: not enough rights to manage chat join requests',
      },
    },
    'Expected the decision to be refused against the rights at its execution',
  );
});

Deno.test('a decision prepared before the request was decided is not committed again', async () => {
  using fixture = await createSessionFixture();
  const reply = fixture.holdWebhookReply(
    fixture.alpha,
    fixture.approvalParameters('approveChatJoinRequest'),
  );

  // Ada approves the request herself while Alpha's reply is still being read.
  fixture.session.chatAdmission.decideJoinRequestAsAccount({
    deciderAccountId: fixture.adaId,
    chatId: fixture.chatId,
    userId: fixture.graceId,
    decision: 'approve',
  });
  const stateBeforeRelease = fixture.readState();
  await reply.release();

  assertEqualsInFieldOrder(
    { state: fixture.readState(), answer: await fixture.lastRecordedAnswer() },
    {
      state: { ...stateBeforeRelease, activityHead: stateBeforeRelease.activityHead + 1 },
      answer: { ok: false, error_code: 400, description: 'Bad Request: USER_ALREADY_PARTICIPANT' },
    },
    'Expected one join only, and the late decision to be refused',
  );
});

Deno.test('a decision prepared before its session ended changes and records nothing', async () => {
  using fixture = await createSessionFixture();
  const reply = fixture.holdWebhookReply(
    fixture.alpha,
    fixture.approvalParameters('approveChatJoinRequest'),
  );
  const stateBefore = fixture.readState();

  fixture.session.end();
  await reply.release();

  assertEquals(
    fixture.readState(),
    stateBefore,
    'Expected the reply to commit nothing into the ended session',
  );
});

/**
 * A session composed as the server composes it, with Alpha and Beta as administrators that may
 * invite users and observe members' changes, and Grace's pending request to join through Alpha's
 * link.
 */
async function createSessionFixture() {
  using disposalOnFailure = new DisposableStack();
  const harness = disposalOnFailure.use(createBotApiCommandSession('chat-admission-transactions'));
  const { session } = harness;
  const adaId = harness.createAccount('Ada');
  const graceId = harness.createAccount('Grace');
  const alpha = harness.createBot('alpha_bot');
  const beta = harness.createBot('beta_bot');
  const supergroup = session.sharedChatAdministration.createSupergroup({
    title: 'Team',
    creatorAccountId: adaId,
  });
  if (!supergroup.created) {
    throw new Error(`Expected the supergroup to be created: ${supergroup.reason}`);
  }
  const chatId = supergroup.supergroup.id;

  const promote = (bot: VirtualBotProfile, rights: readonly SupergroupAdministratorRight[]) => {
    const promotion = session.sharedChatAdministration.promoteChatMember({
      actorAccountId: adaId,
      chatId,
      memberId: bot.id,
      rights: grantSupergroupAdministratorRights(rights),
    });
    if (!promotion.promoted) {
      throw new Error(`Expected ${bot.username} to be promoted: ${promotion.reason}`);
    }
  };

  for (const bot of [alpha, beta]) {
    session.sharedChatAdministration.addChatMember({
      actorAccountId: adaId,
      chatId,
      memberId: bot.id,
    });
    promote(bot, ['can_invite_users']);
    await harness.callMethodExpectingResult(bot, 'getUpdates', {
      allowed_updates: JSON.stringify([...SUBSCRIBED_UPDATE_TYPES]),
    });
  }
  const link = await harness.callMethodExpectingResult(alpha, 'createChatInviteLink', {
    chat_id: String(chatId),
    creates_join_request: 'true',
  });
  if (typeof link !== 'object' || link === null || !('invite_link' in link)) {
    throw new Error(`Expected an invite link, received ${JSON.stringify(link)}`);
  }
  const request = session.chatAdmission.joinChatByInviteLink({
    accountId: graceId,
    inviteLinkUrl: String(link.invite_link),
  });
  if (!request.used) {
    throw new Error(`Expected Grace's request to be sent: ${request.reason}`);
  }
  for (const bot of [alpha, beta]) {
    const pending = await harness.callMethodExpectingResult(bot, 'getUpdates', {}) as Array<
      { update_id: number }
    >;
    const last = pending.at(-1);
    if (last !== undefined) {
      await harness.callMethodExpectingResult(bot, 'getUpdates', {
        offset: String(last.update_id + 1),
      });
    }
  }

  const sessionDisposal = disposalOnFailure.move();
  return {
    ...harness,
    adaId,
    graceId,
    alpha,
    beta,
    chatId,
    promote,
    approvalParameters: (method?: string) => ({
      ...(method === undefined ? {} : { method }),
      chat_id: String(chatId),
      user_id: String(graceId),
    }),
    /** The session as its readers see it, through reads that record nothing. */
    readState: () => {
      const status = session.sharedChatAdministration.getChatMemberStatus({
        observerBotId: alpha.id,
        chatId,
        userId: graceId,
      });
      const requests = session.chatAdmission.getJoinRequestsForAccount({
        accountId: adaId,
        chatId,
      });
      const history = session.supergroupMessaging.getMessageHistory({ accountId: adaId, chatId });
      return {
        graceStatus: status.found ? status.status.status : status.reason,
        pendingRequests: requests.found ? requests.requests.length : requests.reason,
        messageCount: history.found ? history.messages.length : history.reason,
        pendingUpdates: harness.countPendingUpdates([alpha, beta]),
        activityHead: session.botActivity.getHeadPosition(),
      };
    },
    [Symbol.dispose]: () => sessionDisposal.dispose(),
  };
}

function captureError(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return 'no error';
}
