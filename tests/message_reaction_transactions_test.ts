import { assertEquals, assertRejects, assertThrows } from '@std/assert';

import {
  createSupergroupCommandFixture,
  FAILED_RECORDING_MESSAGE,
  FAILED_VIEW_MESSAGE,
} from './support/bot_api_command_session.ts';

const THUMBS_UP = JSON.stringify([{ type: 'emoji', emoji: '👍' }]);

Deno.test("an account's reaction whose projection fails commits nothing", async () => {
  using fixture = await createReactionFixture();
  const { session } = fixture;
  const stateBefore = fixture.readState();
  const views = session.botMessageViews;
  const viewMessageReactionChange = views.viewMessageReactionChangeForBot.bind(views);
  views.viewMessageReactionChangeForBot = () => {
    throw new Error(FAILED_VIEW_MESSAGE);
  };
  const react = () =>
    session.messageReactions.setAccountMessageReaction({
      accountId: fixture.adaId,
      chatId: fixture.chatId,
      messageId: fixture.alphaMessageId,
      emojis: ['👍'],
    });

  assertThrows(react, Error, FAILED_VIEW_MESSAGE);
  views.viewMessageReactionChangeForBot = viewMessageReactionChange;
  const stateAfterFailure = fixture.readState();
  assertEquals(react().set, true);

  assertEquals(stateAfterFailure, stateBefore);
  // Each administrator bot that subscribes receives the reaction once it is committed.
  assertEquals(
    fixture.readState().pendingUpdates,
    stateBefore.pendingUpdates.map((count) => count + 1),
  );
});

Deno.test("a bot's reaction whose record fails commits nothing", async () => {
  using fixture = await createReactionFixture();
  const stateBefore = fixture.readState();
  const restoreRecording = fixture.failCallRecording();

  await assertRejects(
    () =>
      fixture.callMethod(fixture.alpha, 'setMessageReaction', {
        chat_id: String(fixture.chatId),
        message_id: String(fixture.adaMessageId),
        reaction: THUMBS_UP,
      }),
    Error,
    FAILED_RECORDING_MESSAGE,
  );
  restoreRecording();

  assertEquals(fixture.readState(), stateBefore);
});

Deno.test('a reaction prepared before its message was deleted is not committed', async () => {
  using fixture = await createReactionFixture();
  const paused = await fixture.prepareAndPauseCommand(fixture.alpha, 'setMessageReaction', {
    chat_id: String(fixture.chatId),
    message_id: String(fixture.adaMessageId),
    reaction: THUMBS_UP,
  });

  // Ada deletes her message after prepare returned a command.
  const deletion = fixture.session.messageDeletion.deleteAccountSupergroupMessage({
    fromAccountId: fixture.adaId,
    chat: { type: 'supergroup', chatId: fixture.chatId },
    messageId: fixture.adaMessageId,
  });
  assertEquals(deletion, { deleted: true });
  const stateBeforeCommit = fixture.readState();
  await paused.commit();

  assertEquals(fixture.readState(), {
    ...stateBeforeCommit,
    activityHead: stateBeforeCommit.activityHead + 1,
  });
  assertEquals(await fixture.lastRecordedAnswer(), {
    ok: false,
    error_code: 400,
    description: 'Bad Request: message to react not found',
  });
});

/**
 * A supergroup of Ada's with Alpha and Beta as administrator bots that observe reactions, where
 * Ada and Alpha have each written one message.
 */
async function createReactionFixture() {
  const harness = createSupergroupCommandFixture('message-reaction-transactions', {
    alphaRights: ['can_pin_messages'],
    betaRights: ['can_pin_messages'],
    sendInitialMessages: true,
  });
  const { session, adaId, alpha, beta, chatId, adaMessageId, alphaMessageId } = harness;
  for (const bot of [alpha, beta]) {
    await harness.callMethodExpectingResult(bot, 'getUpdates', {
      allowed_updates: JSON.stringify(['message', 'message_reaction']),
    });
  }
  const readReactions = (messageId: number) => {
    const reactions = session.messageReactions.getAccountMessageReactions({
      accountId: adaId,
      chatId,
      messageId,
    });
    return reactions.found ? reactions.reactions : reactions.reason;
  };

  return {
    ...harness,
    /** The supergroup's reactions and the bots' updates, through reads that record nothing. */
    readState: () => ({
      reactions: [readReactions(adaMessageId), readReactions(alphaMessageId)],
      pendingUpdates: harness.countPendingUpdates([alpha, beta]),
      activityHead: session.botActivity.getHeadPosition(),
    }),
  };
}
