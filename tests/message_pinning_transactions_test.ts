import { assertEquals, assertRejects, assertThrows } from '@std/assert';

import {
  createSupergroupCommandFixture,
  FAILED_RECORDING_MESSAGE,
  FAILED_VIEW_MESSAGE,
} from './support/bot_api_command_session.ts';

Deno.test("an account's pin whose service message fails to project pins nothing", () => {
  using fixture = createPinningFixture();
  const { session, adaId, chatId, beta } = fixture;
  const stateBefore = fixture.readState();
  // As a control route does, the pin opens no transaction of its own.
  const pin = () =>
    session.messagePinning.pinSupergroupMessageByAccount({
      fromAccountId: adaId,
      chat: { type: 'supergroup', chatId },
      messageId: fixture.adaMessageId,
      isSilent: false,
    });

  // The pin and Alpha's update for its service message are staged before Beta's view fails.
  const restoreViews = fixture.failSupergroupViewsFor(beta.id);
  assertThrows(pin, Error, FAILED_VIEW_MESSAGE);
  restoreViews();
  const stateAfterFailure = fixture.readState();

  assertEquals(stateAfterFailure, stateBefore);
  assertEquals(pin(), { pinned: true });
  assertEquals(fixture.readState().pinnedMessageCount, 1);
});

Deno.test("a bot's pin whose record fails pins nothing", async () => {
  using fixture = createPinningFixture();
  const stateBefore = fixture.readState();
  const pin = () =>
    fixture.callMethod(fixture.alpha, 'pinChatMessage', {
      chat_id: String(fixture.chatId),
      message_id: String(fixture.adaMessageId),
    });

  // The pin, its service message and its updates are staged before the record fails.
  const restoreRecording = fixture.failCallRecording();
  await assertRejects(pin, Error, FAILED_RECORDING_MESSAGE);
  restoreRecording();
  const stateAfterFailure = fixture.readState();
  await fixture.callMethodExpectingResult(fixture.alpha, 'pinChatMessage', {
    chat_id: String(fixture.chatId),
    message_id: String(fixture.adaMessageId),
  });

  assertEquals(stateAfterFailure, stateBefore);
  assertEquals(fixture.readState().pinnedMessageCount, 1);
});

Deno.test('an unpin of every message whose record fails unpins none of them', async () => {
  using fixture = createPinningFixture();
  const { alpha, chatId } = fixture;
  for (const messageId of [fixture.adaMessageId, fixture.alphaMessageId]) {
    await fixture.callMethodExpectingResult(alpha, 'pinChatMessage', {
      chat_id: String(chatId),
      message_id: String(messageId),
    });
  }
  const stateBefore = fixture.readState();

  const restoreRecording = fixture.failCallRecording();
  await assertRejects(
    () => fixture.callMethod(alpha, 'unpinAllChatMessages', { chat_id: String(chatId) }),
    Error,
    FAILED_RECORDING_MESSAGE,
  );
  restoreRecording();

  assertEquals(stateBefore.pinnedMessageCount, 2);
  assertEquals(fixture.readState(), stateBefore);
});

Deno.test('a pin prepared before its bot lost the right to pin is not committed', async () => {
  using fixture = createPinningFixture();
  const paused = await fixture.prepareAndPauseCommand(fixture.alpha, 'pinChatMessage', {
    chat_id: String(fixture.chatId),
    message_id: String(fixture.adaMessageId),
  });

  // Ada takes Alpha's right to pin messages after prepare returned a command.
  fixture.promoteAlpha(['can_delete_messages']);
  const stateBeforeCommit = fixture.readState();
  await paused.commit();

  assertEquals(fixture.readState(), {
    ...stateBeforeCommit,
    activityHead: stateBeforeCommit.activityHead + 1,
  });
  assertEquals(await fixture.lastRecordedAnswer(), {
    ok: false,
    error_code: 400,
    description: 'Bad Request: not enough rights to manage pinned messages in the chat',
  });
});

/**
 * A supergroup of Ada's with Alpha and Beta, bots that read every message, where Alpha may pin
 * messages, and where Ada and Alpha have each written one message.
 */
function createPinningFixture() {
  const harness = createSupergroupCommandFixture('message-pinning-transactions', {
    alphaRights: ['can_pin_messages'],
    sendInitialMessages: true,
  });
  const { session, adaId, alpha, beta, chatId } = harness;

  return {
    ...harness,
    /** The supergroup's messages and pins as Ada sees them, and the bots' updates and calls. */
    readState: () => {
      const history = session.supergroupMessaging.getMessageHistory({ accountId: adaId, chatId });
      const pins = session.messagePinning.getSupergroupPinnedMessages({
        accountId: adaId,
        chat: { type: 'supergroup', chatId },
      });
      return {
        messageCount: history.found ? history.messages.length : history.reason,
        pinnedMessageCount: pins.found ? pins.messages.length : pins.reason,
        pendingUpdates: harness.countPendingUpdates([alpha, beta]),
        activityHead: session.botActivity.getHeadPosition(),
      };
    },
  };
}
