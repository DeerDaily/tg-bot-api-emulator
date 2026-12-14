import { presentMessageEditingFailure } from '../src/api/sessions/bot_api/errors/message_editing_failure_presenter.ts';
import { presentMessageSendingFailure } from '../src/api/sessions/bot_api/errors/message_sending_failure_presenter.ts';
import type {
  ChatMessageCaptionEditResult,
  ChatMessageKeyboardEditResult,
  ChatMessageMediaEditResult,
  ChatMessageTextEditResult,
  InlineMessageCaptionEditResult,
  InlineMessageKeyboardEditResult,
  InlineMessageMediaEditResult,
  InlineMessageTextEditResult,
  PollStopResult,
} from '../src/api/sessions/bot_api/message_edits.ts';
import type {
  SendChatActionResult,
  SendMediaGroupResult,
  SendMessageDraftResult,
} from '../src/api/sessions/bot_api/message_sends.ts';
import {
  BOT_BLOCKED,
  type CasesByReason,
  CHAT_ACCESS_CASES as BASE_CHAT_ACCESS_CASES,
  CHAT_NOT_FOUND,
  expectPresentations,
} from './support/bot_api_error_presentation.ts';

type SendFailure = Extract<SendMediaGroupResult, { readonly sent: false }>;
type ChatActionFailure = Extract<SendChatActionResult, { readonly sent: false }>;
type DraftFailure = Extract<SendMessageDraftResult, { readonly sent: false }>;
type Failure<Result> = Extract<Result, { readonly edited: false }>;
type ChatMessageEditFailure =
  | Failure<ChatMessageTextEditResult>
  | Failure<ChatMessageCaptionEditResult>
  | Failure<ChatMessageMediaEditResult>
  | Failure<ChatMessageKeyboardEditResult>;
type InlineMessageEditFailure =
  | Failure<InlineMessageTextEditResult>
  | Failure<InlineMessageCaptionEditResult>
  | Failure<InlineMessageMediaEditResult>
  | Failure<InlineMessageKeyboardEditResult>;
type PollStopFailure = Extract<PollStopResult, { readonly stopped: false }>;

/** The chat access failures shared by every operation of both families. */
const CHAT_ACCESS_CASES = {
  ...BASE_CHAT_ACCESS_CASES,
  peer_bot_unknown: [[{ reason: 'peer_bot_unknown' }, ...CHAT_NOT_FOUND]],
} as const;

/** The failures about a message's text, buttons and files, shared by sending and editing. */
const MESSAGE_CONTENT_CASES = {
  message_text_empty: [[
    { reason: 'message_text_empty' },
    400,
    'Bad Request: message text is empty',
  ]],
  text_invalid: [
    [
      {
        reason: 'text_invalid',
        textError: "Can't find end of the entity starting at byte offset 0",
      },
      400,
      "Bad Request: can't find end of the entity starting at byte offset 0",
    ],
    [
      { reason: 'text_invalid', textError: 'ENTITY_BOUNDS_INVALID' },
      400,
      'Bad Request: ENTITY_BOUNDS_INVALID',
    ],
  ],
  message_text_too_long: [
    [{ reason: 'message_text_too_long' }, 400, 'Bad Request: message is too long'],
  ],
  caption_too_long: [
    [{ reason: 'caption_too_long' }, 400, 'Bad Request: message caption is too long'],
  ],
  callback_data_invalid: [
    [{ reason: 'callback_data_invalid' }, 400, 'Bad Request: BUTTON_DATA_INVALID'],
  ],
  button_type_invalid: [
    [{ reason: 'button_type_invalid' }, 400, 'Bad Request: BUTTON_TYPE_INVALID'],
  ],
  send_permission_missing: [
    [
      { reason: 'send_permission_missing', contentKind: 'text' },
      400,
      'Bad Request: not enough rights to send text messages to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'photo' },
      400,
      'Bad Request: not enough rights to send photos to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'document' },
      400,
      'Bad Request: not enough rights to send documents to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'video' },
      400,
      'Bad Request: not enough rights to send videos to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'voice' },
      400,
      'Bad Request: not enough rights to send voice notes to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'audio' },
      400,
      'Bad Request: not enough rights to send music to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'poll' },
      400,
      'Bad Request: not enough rights to send polls to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'rich_message' },
      400,
      'Bad Request: not enough rights to send the rich message to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'contact' },
      400,
      'Bad Request: not enough rights to send contacts to the chat',
    ],
    [
      { reason: 'send_permission_missing', contentKind: 'location' },
      400,
      'Bad Request: not enough rights to send locations to the chat',
    ],
  ],
  file_empty: [[{ reason: 'file_empty' }, 400, 'Bad Request: file must be non-empty']],
  image_invalid: [[{ reason: 'image_invalid' }, 400, 'Bad Request: IMAGE_PROCESS_FAILED']],
  photo_dimensions_invalid: [
    [{ reason: 'photo_dimensions_invalid' }, 400, 'Bad Request: PHOTO_INVALID_DIMENSIONS'],
  ],
  file_id_invalid: [
    [{ reason: 'file_id_invalid' }, 400, 'Bad Request: wrong file identifier/HTTP URL specified'],
  ],
  photo_too_big: [
    [
      { reason: 'photo_too_big', fileSizeBytes: 10485761 },
      400,
      'Bad Request: file of size 10485761 bytes is too big for a photo; ' +
      'the maximum size is 10485760 bytes',
    ],
  ],
  bot_upload_too_big: [
    [
      {
        reason: 'bot_upload_too_big',
        uploadProfile: 'cloud',
        fileSizeBytes: 52428801,
        maxFileSizeBytes: 52428800,
      },
      413,
      'Request Entity Too Large',
    ],
    [
      {
        reason: 'bot_upload_too_big',
        uploadProfile: 'local',
        fileSizeBytes: 2097152001,
        maxFileSizeBytes: 2097152000,
      },
      400,
      'Bad Request: file of size 2097152001 bytes is too big; the maximum size is 2097152000 bytes',
    ],
  ],
  file_type_mismatch: [
    [
      { reason: 'file_type_mismatch', expectedFileType: 'photo', actualFileType: 'document' },
      400,
      "Bad Request: can't use file of type Document as Photo",
    ],
    [
      { reason: 'file_type_mismatch', expectedFileType: 'voice', actualFileType: 'audio' },
      400,
      "Bad Request: can't use file of type Audio as VoiceNote",
    ],
  ],
} as const;

const MESSAGE_SEND_CASES: CasesByReason<SendFailure, 'sent'> = {
  ...CHAT_ACCESS_CASES,
  ...MESSAGE_CONTENT_CASES,
  bot_blocked: [[{ reason: 'bot_blocked' }, ...BOT_BLOCKED]],
  bot_addresses_itself: [
    [{ reason: 'bot_addresses_itself' }, 403, "Forbidden: the bot can't send messages to the bot"],
  ],
  bot_to_bot_communication_disabled: [
    [{ reason: 'bot_to_bot_communication_disabled' }, 400, 'Bad Request: USER_BOT_TO_BOT_DISABLED'],
  ],
  reply_message_not_found: [
    [{ reason: 'reply_message_not_found' }, 400, 'Bad Request: message to be replied not found'],
  ],
  quote_invalid: [[{ reason: 'quote_invalid' }, 400, 'Bad Request: QUOTE_TEXT_INVALID']],
  message_effect_not_allowed_in_chat: [
    [
      { reason: 'message_effect_not_allowed_in_chat' },
      400,
      "Bad Request: can't use message effects in the chat",
    ],
  ],
  poll_question_too_long: [
    [
      { reason: 'poll_question_too_long' },
      400,
      'Bad Request: poll question length must not exceed 300',
    ],
  ],
  poll_options_missing: [
    [
      { reason: 'poll_options_missing' },
      400,
      'Bad Request: poll must have at least one answer option',
    ],
  ],
  poll_has_too_many_options: [
    [
      { reason: 'poll_has_too_many_options' },
      400,
      "Bad Request: poll can't have more than 12 options",
    ],
  ],
  poll_option_too_long: [
    [
      { reason: 'poll_option_too_long' },
      400,
      'Bad Request: poll options length must not exceed 100',
    ],
  ],
  quiz_correct_options_missing: [
    [
      { reason: 'quiz_correct_options_missing' },
      400,
      'Bad Request: correct quiz option list must be non-empty',
    ],
  ],
  quiz_correct_options_not_increasing: [
    [
      { reason: 'quiz_correct_options_not_increasing' },
      400,
      'Bad Request: correct quiz option list must be increasing',
    ],
  ],
  quiz_correct_option_not_found: [
    [{ reason: 'quiz_correct_option_not_found' }, 400, 'Bad Request: wrong quiz correct_option_id'],
  ],
  quiz_explanation_too_long: [
    [
      { reason: 'quiz_explanation_too_long' },
      400,
      'Bad Request: quiz explanation must have at most 200 characters',
    ],
  ],
  quiz_explanation_has_too_many_line_feeds: [
    [
      { reason: 'quiz_explanation_has_too_many_line_feeds' },
      400,
      'Bad Request: quiz explanation must have at most 2 line feeds',
    ],
  ],
  poll_open_period_invalid: [
    [
      { reason: 'poll_open_period_invalid' },
      400,
      'Bad Request: open_period must be from 5 to 2628000 seconds',
    ],
  ],
  poll_close_date_invalid: [
    [
      { reason: 'poll_close_date_invalid' },
      400,
      'Bad Request: close_date must be from 5 to 2628000 seconds in the future',
    ],
  ],
  album_empty: [[{ reason: 'album_empty' }, 400, 'Bad Request: there are no messages to send']],
  album_too_large: [
    [{ reason: 'album_too_large' }, 400, 'Bad Request: too many messages to send as an album'],
  ],
  album_caption_placement_mixed: [
    [
      { reason: 'album_caption_placement_mixed' },
      400,
      'Bad Request: parameter show_caption_above_media must be the same for all messages',
    ],
  ],
  album_documents_mixed: [
    [
      { reason: 'album_documents_mixed' },
      400,
      "Bad Request: document can't be mixed with other media types",
    ],
  ],
  album_audio_mixed: [
    [
      { reason: 'album_audio_mixed' },
      400,
      "Bad Request: audio can't be mixed with other media types",
    ],
  ],
  media_group_member_not_sent: [
    [
      {
        reason: 'media_group_member_not_sent',
        memberPosition: 2,
        failure: { reason: 'image_invalid' },
      },
      400,
      'Bad Request: failed to send message #2 with the error message "IMAGE_PROCESS_FAILED"',
    ],
    [
      {
        reason: 'media_group_member_not_sent',
        memberPosition: 1,
        failure: { reason: 'photo_dimensions_invalid' },
      },
      400,
      'Bad Request: failed to send message #1 with the error message "PHOTO_INVALID_DIMENSIONS"',
    ],
    [
      {
        reason: 'media_group_member_not_sent',
        memberPosition: 3,
        failure: {
          reason: 'bot_upload_too_big',
          uploadProfile: 'local',
          fileSizeBytes: 2097152001,
          maxFileSizeBytes: 2097152000,
        },
      },
      400,
      'Bad Request: failed to send message #3 with the error message ' +
      '"File of size 2097152001 bytes is too big; the maximum size is 2097152000 bytes"',
    ],
  ],
};

const CHAT_ACTION_CASES: CasesByReason<ChatActionFailure, 'sent'> = {
  ...CHAT_ACCESS_CASES,
  bot_blocked: [[{ reason: 'bot_blocked' }, ...BOT_BLOCKED]],
};

const MESSAGE_DRAFT_CASES: CasesByReason<DraftFailure, 'sent'> = {
  ...CHAT_ACCESS_CASES,
  bot_blocked: [[{ reason: 'bot_blocked' }, ...BOT_BLOCKED]],
  text_invalid: MESSAGE_CONTENT_CASES.text_invalid,
  message_text_too_long: [
    [{ reason: 'message_text_too_long' }, 400, 'Bad Request: message is too long'],
  ],
  draft_chat_not_private: [
    [{ reason: 'draft_chat_not_private' }, 400, 'Bad Request: TEXTDRAFT_PEER_INVALID'],
  ],
  draft_id_missing: [[{ reason: 'draft_id_missing' }, 400, 'Bad Request: RANDOM_ID_INVALID']],
};

/** The failures about the edited message, shared by edits addressed either way. */
const EDITED_MESSAGE_CASES = {
  message_has_no_text: [
    [
      { reason: 'message_has_no_text' },
      400,
      'Bad Request: there is no text in the message to edit',
    ],
  ],
  message_has_no_caption: [
    [
      { reason: 'message_has_no_caption' },
      400,
      'Bad Request: there is no caption in the message to edit',
    ],
  ],
  message_media_not_editable: [
    [{ reason: 'message_media_not_editable' }, 400, "Bad Request: message media can't be edited"],
  ],
  message_not_modified: [
    [
      { reason: 'message_not_modified' },
      400,
      'Bad Request: message is not modified: specified new message content and reply markup are ' +
      'exactly the same as a current content and reply markup of the message',
    ],
  ],
} as const;

const CHAT_MESSAGE_EDIT_CASES: CasesByReason<ChatMessageEditFailure, 'edited'> = {
  ...CHAT_ACCESS_CASES,
  ...MESSAGE_CONTENT_CASES,
  ...EDITED_MESSAGE_CASES,
  message_not_found: [[
    { reason: 'message_not_found' },
    400,
    'Bad Request: message to edit not found',
  ]],
  message_not_editable: [
    [{ reason: 'message_not_editable' }, 400, "Bad Request: message can't be edited"],
  ],
  invoice_editing_unsupported: [
    [
      { reason: 'invoice_editing_unsupported' },
      400,
      'Bad Request: editing invoice messages is not supported',
    ],
  ],
  album_media_kind_changed: [
    [
      { reason: 'album_media_kind_changed' },
      400,
      "Bad Request: can't change media type in the album",
    ],
  ],
};

const INLINE_MESSAGE_EDIT_CASES: CasesByReason<InlineMessageEditFailure, 'edited'> = {
  ...MESSAGE_CONTENT_CASES,
  ...EDITED_MESSAGE_CASES,
  message_not_found: [[{ reason: 'message_not_found' }, 400, 'Bad Request: MESSAGE_ID_INVALID']],
  inline_message_upload_unsupported: [
    [
      { reason: 'inline_message_upload_unsupported' },
      400,
      'Bad Request: invalid message content specified',
    ],
  ],
};

const POLL_STOP_CASES: CasesByReason<PollStopFailure, 'stopped'> = {
  ...CHAT_ACCESS_CASES,
  callback_data_invalid: MESSAGE_CONTENT_CASES.callback_data_invalid,
  button_type_invalid: MESSAGE_CONTENT_CASES.button_type_invalid,
  message_not_found: [
    [{ reason: 'message_not_found' }, 400, 'Bad Request: message with poll to stop not found'],
  ],
  message_has_no_poll: [[
    { reason: 'message_has_no_poll' },
    400,
    'Bad Request: message is not a poll',
  ]],
  poll_not_stoppable: [[
    { reason: 'poll_not_stoppable' },
    400,
    "Bad Request: poll can't be stopped",
  ]],
  poll_already_closed: [
    [{ reason: 'poll_already_closed' }, 400, 'Bad Request: poll has already been closed'],
  ],
};

Deno.test('the message sending family answers every failure as Telegram does', () => {
  expectPresentations(
    MESSAGE_SEND_CASES,
    (failure) => presentMessageSendingFailure('message_send', { sent: false, ...failure }),
    'message_send',
  );
  expectPresentations(
    CHAT_ACTION_CASES,
    (failure) => presentMessageSendingFailure('chat_action', { sent: false, ...failure }),
    'chat_action',
  );
  expectPresentations(
    MESSAGE_DRAFT_CASES,
    (failure) => presentMessageSendingFailure('message_draft', { sent: false, ...failure }),
    'message_draft',
  );
});

Deno.test('the message editing family answers every failure as Telegram does', () => {
  expectPresentations(
    CHAT_MESSAGE_EDIT_CASES,
    (failure) => presentMessageEditingFailure('chat_message_edit', { edited: false, ...failure }),
    'chat_message_edit',
  );
  expectPresentations(
    INLINE_MESSAGE_EDIT_CASES,
    (failure) => presentMessageEditingFailure('inline_message_edit', { edited: false, ...failure }),
    'inline_message_edit',
  );
  expectPresentations(
    POLL_STOP_CASES,
    (failure) => presentMessageEditingFailure('poll_stop', { stopped: false, ...failure }),
    'poll_stop',
  );
});
