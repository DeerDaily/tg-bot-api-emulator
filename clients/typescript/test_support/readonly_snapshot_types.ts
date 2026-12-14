/**
 * Check-only type assertions proving the client's response types, inferred from the control
 * contracts, are readonly all the way down: neither a nested field nor a list of a snapshot can be
 * changed through its type. Each mutation below must fail to type-check; `deno task check` reports
 * an `@ts-expect-error` that has no error.
 *
 * Indexed elements are narrowed before mutation assertions so `noUncheckedIndexedAccess` cannot
 * mask a regression in readonly protection. Never executed at runtime.
 */
import type {
  BotApiCallEntry,
  CallbackQuery,
  ChatAction,
  ChatJoinRequest,
  EmulationSession,
  InlineQuery,
  MenuButton,
  MessageDraft,
  Notification,
  Poll,
  PollAnswer,
  RateLimitResponses,
  ReplyInterface,
  SupergroupBotCommands,
  SupergroupInviteLink,
  UpdateDeliveredEntry,
  UserReaction,
  WebhookAttempt,
  WebhookAttemptFailedEntry,
  WebhookRetry,
} from '../mod.ts';

function mutateSnapshots(
  session: EmulationSession,
  joinRequest: ChatJoinRequest,
  inviteLink: SupergroupInviteLink,
  call: BotApiCallEntry,
  delivery: UpdateDeliveredEntry,
  failure: WebhookAttemptFailedEntry,
  poll: Poll,
  rateLimits: RateLimitResponses,
  attempt: WebhookAttempt,
  retry: WebhookRetry,
  inlineQuery: InlineQuery,
  callbackQuery: CallbackQuery,
  draft: MessageDraft,
  chatAction: ChatAction,
  notification: Notification,
  menuButton: MenuButton,
  replyInterface: ReplyInterface,
  pollAnswer: PollAnswer,
  userReaction: UserReaction,
  botCommands: SupergroupBotCommands,
): void {
  // @ts-expect-error A snapshot's own field is readonly.
  session.uploadProfile = 'local';
  // @ts-expect-error A nested object's field is readonly.
  joinRequest.requester_contact.status = 'expired';
  // @ts-expect-error A nested list cannot grow.
  joinRequest.requester_contact.bot_ids.push(1);
  // @ts-expect-error A nested list's elements are readonly.
  joinRequest.requester_contact.bot_ids[0] = 1;
  // @ts-expect-error A snapshot's own field is readonly.
  inviteLink.is_revoked = true;
  // @ts-expect-error A list of objects cannot grow.
  call.uploaded_files.push({ field_name: 'document', file_name: 'a.txt', size_bytes: 1 });
  const firstUploadedFile = call.uploaded_files[0];
  if (firstUploadedFile !== undefined) {
    // @ts-expect-error An object in a list is readonly.
    firstUploadedFile.size_bytes = 0;
  }
  // @ts-expect-error A record's members are readonly.
  call.parameters.text = 'Changed';
  // @ts-expect-error A nested union's fields are readonly.
  call.answer.ok = true;
  // @ts-expect-error An open Telegram object's fields are readonly.
  delivery.update.update_id = 0;
  // @ts-expect-error A nested union's fields are readonly.
  failure.failure.reason = 'timed_out';
  const firstPollOption = poll.options[0];
  const firstPollEntity = firstPollOption?.text_entities?.[0];
  if (firstPollOption !== undefined && firstPollEntity !== undefined) {
    // @ts-expect-error A list in a list of objects cannot grow.
    firstPollOption.text_entities?.push(firstPollEntity);
  }
  // @ts-expect-error A snapshot's own field is readonly.
  rateLimits.remaining_count = 0;
  // @ts-expect-error A union's own field is readonly.
  attempt.scheduling = 'manual';
  // @ts-expect-error A nested object's field is readonly.
  retry.status = 'released';
  // @ts-expect-error A nested union's fields are readonly.
  inlineQuery.chat.type = 'private';
  // @ts-expect-error A snapshot's own field is readonly.
  callbackQuery.status = 'expired';
  const firstDraftEntity = draft.entities?.[0];
  if (firstDraftEntity !== undefined) {
    // @ts-expect-error A list of a snapshot cannot grow.
    draft.entities?.push(firstDraftEntity);
  }
  // @ts-expect-error A snapshot's own field is readonly.
  chatAction.action = 'typing';
  // @ts-expect-error A snapshot's own field is readonly.
  notification.is_silent = true;
  // @ts-expect-error A union's own field is readonly.
  menuButton.type = 'default';
  // @ts-expect-error A union's own field is readonly.
  replyInterface.message_id = 1;
  // @ts-expect-error A list of a snapshot cannot grow.
  pollAnswer.option_ids.push(0);
  const firstReaction = userReaction.reaction[0];
  if (firstReaction !== undefined) {
    // @ts-expect-error A nested list cannot grow.
    userReaction.reaction.push(firstReaction);
  }
  const firstCommand = botCommands.commands[0];
  if (firstCommand !== undefined) {
    // @ts-expect-error An object in a list is readonly.
    firstCommand.is_ephemeral = true;
  }
}

void mutateSnapshots;
