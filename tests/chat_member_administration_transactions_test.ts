import { assertEquals, assertNotEquals, assertRejects, assertThrows } from '@std/assert';

import {
  createSupergroupCommandFixture,
  FAILED_RECORDING_MESSAGE,
  FAILED_VIEW_MESSAGE,
} from './support/bot_api_command_session.ts';

Deno.test("a bot's ban whose projection fails after one bot commits nothing", async () => {
  using fixture = await createAdministrationFixture();
  const stateBefore = fixture.readState();
  // Alpha's `chat_member` update is staged before Beta's view fails.
  const restoreViews = fixture.failChatMemberViewsFor(fixture.beta.id);

  await assertRejects(
    () =>
      fixture.callMethod(fixture.alpha, 'banChatMember', {
        chat_id: String(fixture.chatId),
        user_id: String(fixture.graceId),
      }),
    Error,
    FAILED_VIEW_MESSAGE,
  );
  restoreViews();

  assertEquals(fixture.readState(), stateBefore);
});

Deno.test("an owner's removal outside any command commits nothing when a projection fails", async () => {
  using fixture = await createAdministrationFixture();
  const stateBefore = fixture.readState();
  const restoreViews = fixture.failChatMemberViewsFor(fixture.beta.id);

  assertThrows(
    () =>
      fixture.session.sharedChatAdministration.removeChatMember({
        actorAccountId: fixture.adaId,
        chatId: fixture.chatId,
        memberId: fixture.graceId,
      }),
    Error,
    FAILED_VIEW_MESSAGE,
  );
  restoreViews();

  assertEquals(fixture.readState(), stateBefore);
});

Deno.test('a promotion, restriction or chat change whose record fails commits nothing', async () => {
  using fixture = await createAdministrationFixture();
  const changes = [
    ['promoteChatMember', { user_id: String(fixture.graceId), can_change_info: 'true' }],
    ['restrictChatMember', {
      user_id: String(fixture.graceId),
      permissions: JSON.stringify({ can_send_messages: false }),
    }],
    ['setChatTitle', { title: 'Renamed' }],
    ['setChatDescription', { description: 'Renamed' }],
    ['setChatPermissions', { permissions: JSON.stringify({ can_send_messages: false }) }],
  ] as const;

  for (const [methodName, changeParameters] of changes) {
    const parameters = { chat_id: String(fixture.chatId), ...changeParameters };
    const stateBefore = fixture.readState();
    const restoreRecording = fixture.failCallRecording();
    await assertRejects(
      () => fixture.callMethod(fixture.alpha, methodName, parameters),
      Error,
      FAILED_RECORDING_MESSAGE,
    );
    restoreRecording();
    assertEquals(fixture.readState(), stateBefore, `${methodName} left a change behind`);

    // The same call changes Grace's standing or the supergroup once its record succeeds; its own
    // record would differ either way, so only the change itself is compared.
    await fixture.callMethodExpectingResult(fixture.alpha, methodName, parameters);
    const stateAfter = fixture.readState();
    assertNotEquals(
      { graceStatus: stateAfter.graceStatus, supergroup: stateAfter.supergroup },
      { graceStatus: stateBefore.graceStatus, supergroup: stateBefore.supergroup },
      `${methodName} changed nothing`,
    );
  }
});

Deno.test('a ban prepared before the bot lost its right is not committed', async () => {
  using fixture = await createAdministrationFixture();
  const paused = await fixture.prepareAndPauseCommand(fixture.alpha, 'banChatMember', {
    chat_id: String(fixture.chatId),
    user_id: String(fixture.graceId),
  });

  // Ada takes Alpha's right to restrict members after prepare returned a command.
  fixture.promote(fixture.alpha, ['can_pin_messages']);
  const stateBeforeCommit = fixture.readState();
  await paused.commit();

  assertEquals(fixture.readState(), {
    ...stateBeforeCommit,
    activityHead: stateBeforeCommit.activityHead + 1,
  });
  assertEquals(await fixture.lastRecordedAnswer(), {
    ok: false,
    error_code: 400,
    description: 'Bad Request: not enough rights to restrict/unrestrict chat member',
  });
});

/**
 * A supergroup of Ada's with Grace as a member and Alpha and Beta as administrator bots that
 * observe members' changes; Alpha may restrict and promote members and change the chat's info.
 */
async function createAdministrationFixture() {
  const harness = createSupergroupCommandFixture('chat-member-administration-transactions', {
    alphaRights: ['can_restrict_members', 'can_promote_members', 'can_change_info'],
    betaRights: ['can_invite_users'],
  });
  const { session, adaId, alpha, beta, chatId } = harness;
  const graceId = harness.createAccount('Grace');
  session.sharedChatAdministration.addChatMember({
    actorAccountId: adaId,
    chatId,
    memberId: graceId,
  });
  for (const bot of [alpha, beta]) {
    await harness.callMethodExpectingResult(bot, 'getUpdates', {
      allowed_updates: JSON.stringify(['message', 'chat_member']),
    });
  }

  return {
    ...harness,
    graceId,
    /** The supergroup as its readers see it, through reads that record nothing. */
    readState: () => {
      const graceStatus = session.sharedChatAdministration.getChatMemberStatus({
        observerBotId: alpha.id,
        chatId,
        userId: graceId,
      });
      const supergroup = session.sharedChatAdministration.getReadableSupergroup({
        observerBotId: alpha.id,
        chatId,
      });
      const history = session.supergroupMessaging.getMessageHistory({ accountId: adaId, chatId });
      return {
        graceStatus: graceStatus.found ? graceStatus.status : graceStatus.reason,
        supergroup: supergroup.found
          ? {
            title: supergroup.supergroup.title,
            description: supergroup.supergroup.description,
            defaultPermissions: [...supergroup.supergroup.defaultPermissions],
          }
          : supergroup.reason,
        messageCount: history.found ? history.messages.length : history.reason,
        pendingUpdates: harness.countPendingUpdates([alpha, beta]),
        activityHead: session.botActivity.getHeadPosition(),
      };
    },
  };
}
