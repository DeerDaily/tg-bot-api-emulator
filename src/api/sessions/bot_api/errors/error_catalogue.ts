import {
  MAX_POLL_OPEN_PERIOD_SECONDS,
  MAX_POLL_OPTION_COUNT,
  MAX_QUIZ_EXPLANATION_LENGTH,
  MIN_POLL_OPEN_PERIOD_SECONDS,
} from '../../../../protocol/message_limits.ts';
import {
  MAX_BOT_COMMAND_DESCRIPTION_LENGTH,
  MAX_BOT_COMMAND_LENGTH,
} from '../../../../types/bot_command.ts';
import type { PermissionGovernedContent } from '../../../../types/chat_permissions.ts';
import {
  MAX_POLL_OPTION_TEXT_LENGTH,
  MAX_POLL_QUESTION_LENGTH,
  MAX_QUIZ_EXPLANATION_LINE_FEEDS,
} from '../../../../types/poll.ts';
import type { ReplyKeyboardButtonRequest } from '../../../../types/reply_interface.ts';
import { MAX_PHOTO_UPLOAD_BYTES, type StoredFile } from '../../../../types/stored_file.ts';
import type { BotUploadTooBigFailure } from '../../../../types/upload_profile.ts';
import {
  type InvoiceText,
  MAX_INVOICE_DESCRIPTION_LENGTH,
  MAX_INVOICE_PAYLOAD_BYTES,
  MAX_INVOICE_TITLE_LENGTH,
  TELEGRAM_STARS_CURRENCY,
} from '../../../../types/invoice.ts';
import type { BotCommandScopeError } from '../bot_command_parameters.ts';
import type { ChatAdministratorRightsError } from '../chat_administrator_rights_parameter.ts';
import type { FormattedTextError } from '../formatted_text_reading.ts';
import type { InlineQueryResultError } from '../inline_query_answer_parameters.ts';
import type { InputMediaError } from '../input_media_parameter.ts';
import type { LabeledPriceError, UnsupportedInvoiceOption } from '../invoice_parameters.ts';
import type { PollOptionError } from '../input_poll_option_parameter.ts';
import type { MenuButtonError } from '../menu_button_parameter.ts';
import type { MessageEntityError } from '../message_entities_parameter.ts';
import type { ReactionTypeError } from '../reaction_type_parameter.ts';
import type {
  ButtonFailure,
  InlineKeyboardButtonParsingError,
  LinkButton,
} from '../reply_markup_reading.ts';
import type { JsonObjectFieldError } from '../request_parameters.ts';
import type {
  RichBlockParsingError,
  RichBlockParsingProblem,
  RichMessageParsingError,
} from '../rich_message_parameter.ts';
import { type BotApiErrorTemplate, fixedBotApiError } from './error_template.ts';

/** TDLib's names of file types in its errors about a file of the wrong type. */
const TDLIB_FILE_TYPE_NAMES = {
  photo: 'Photo',
  document: 'Document',
  video: 'Video',
  voice: 'VoiceNote',
  audio: 'Audio',
  sticker: 'Sticker',
  thumbnail: 'Thumbnail',
} as const satisfies Record<StoredFile['type'], string>;

/**
 * TDLib's `can_send_message_content` errors, as the official Bot API server reports them, for each
 * kind of content a member lacks the permission to send.
 */
const SEND_PERMISSION_MISSING_DESCRIPTIONS = {
  text: 'Bad Request: not enough rights to send text messages to the chat',
  photo: 'Bad Request: not enough rights to send photos to the chat',
  document: 'Bad Request: not enough rights to send documents to the chat',
  video: 'Bad Request: not enough rights to send videos to the chat',
  voice: 'Bad Request: not enough rights to send voice notes to the chat',
  audio: 'Bad Request: not enough rights to send music to the chat',
  sticker: 'Bad Request: not enough rights to send stickers to the chat',
  poll: 'Bad Request: not enough rights to send polls to the chat',
  rich_message: 'Bad Request: not enough rights to send the rich message to the chat',
  contact: 'Bad Request: not enough rights to send contacts to the chat',
  location: 'Bad Request: not enough rights to send locations to the chat',
} as const satisfies Record<PermissionGovernedContent['kind'], string>;

/**
 * A file of an album's message that Telegram's servers refuse once the album is sent: content
 * they cannot process as a photo, a file larger than a local Bot API server lets bots upload, or
 * a file named by URL whose content they cannot download or that is of the wrong type.
 */
type AlbumMemberUploadRefusal =
  | {
    readonly reason:
      | 'image_invalid'
      | 'photo_dimensions_invalid'
      | 'web_content_unavailable'
      | 'web_content_type_invalid';
  }
  | (BotUploadTooBigFailure & { readonly uploadProfile: 'local' });

/** The files that send methods send from a parameter of their own name. */
type SentFileKind = 'photo' | 'document' | 'video' | 'voice' | 'audio' | 'sticker';

/**
 * TDLib's messages for the invoice texts that `process_input_message_invoice` cleans, and for the
 * price labels that `get_labeled_price_parts` cleans, when they are not well-formed Unicode.
 */
const INVOICE_TEXT_ENCODING_ERRORS = {
  title: 'Bad Request: invoice title must be encoded in UTF-8',
  description: 'Bad Request: invoice description must be encoded in UTF-8',
  start_parameter: 'Bad Request: invoice bot start parameter must be encoded in UTF-8',
  price_label: 'Bad Request: price part label must be encoded in UTF-8',
} as const satisfies Record<InvoiceText, string>;

/** What the emulator does not support of `sendInvoice`, as its refusals describe it. */
const UNSUPPORTED_INVOICE_OPTION_DESCRIPTIONS = {
  currency:
    `Bad Request: only invoices in Telegram Stars are supported; currency must be ${TELEGRAM_STARS_CURRENCY}`,
  payment_provider:
    'Bad Request: payment providers are not supported; invoices in Telegram Stars take an empty ' +
    'provider_token',
  provider_data: 'Bad Request: payment provider data is not supported',
  product_photo: 'Bad Request: invoice product photos are not supported',
  tips: 'Bad Request: tips are not supported for payments in Telegram Stars',
  reply_markup:
    'Bad Request: invoice keyboards are not supported; send the invoice without reply_markup to ' +
    'show its Pay button',
} as const satisfies Record<UnsupportedInvoiceOption, string>;

/** The official server's `get_date_time_formatting_type`, for a format it cannot read. */
const DATE_TIME_FORMAT_INVALID = 'Invalid date-time format specified';

/**
 * The errors of TDLib's `KeyboardButton::get_keyboard_button`, which allows a reply keyboard
 * button with a request only in a private chat, for each request.
 */
const REQUEST_OUTSIDE_PRIVATE_CHAT_ERRORS = {
  contact: 'Phone number can be requested in private chats only',
  location: 'Location can be requested in private chats only',
  poll: 'Poll can be requested in private chats only',
  web_app: 'Web App buttons can be used in private chats only',
  users: 'Users can be requested in private chats only',
  chat: 'Chats can be requested in private chats only',
} as const satisfies Record<ReplyKeyboardButtonRequest['kind'], string>;

/** How TDLib names a button that opens a link in its error about the link. */
const LINK_BUTTON_NAMES = {
  inline_url: 'Inline keyboard button',
  inline_login: 'Inline keyboard button login',
  inline_web_app: 'Inline keyboard button Web App',
  keyboard_web_app: 'Keyboard button Web App',
} as const satisfies Record<LinkButton, string>;

/**
 * How the official server's `get_array_generic` prefixes a fault of a button it cannot parse in a
 * row of an inline keyboard.
 */
const INLINE_KEYBOARD_BUTTON_PARSING_PREFIX = "Can't parse InlineKeyboardButton: ";

/** TDLib's errors for a link to a user on a button that needs an HTTPS link. */
const USER_LINK_NOT_ALLOWED_ERRORS = {
  inline_login: "Link to a user can't be used in login URL buttons",
  inline_web_app: "Link to a user can't be used in Web App URL buttons",
  keyboard_web_app: "Link to a user can't be used in Web App URL buttons",
} as const satisfies Record<Exclude<LinkButton, 'inline_url'>, string>;

/**
 * The errors with which the Bot API answers a refused call, as templates over each failure's
 * details. Presenters map an operation's domain failures to these entries; tests compare the
 * answers with literal descriptions, never with this catalogue.
 */
export const BOT_API_ERRORS = {
  // What a call names, which the official server reads before anything else of the call.
  chatIdEmpty: fixedBotApiError(
    400,
    'Bad Request: chat_id is empty',
  ),
  userIdInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid user_id specified',
  ),
  /**
   * A list of messages that a call names by `message_ids`, as the official server's
   * `get_message_ids` reads it: given, of at most 100 messages, each with a positive identifier.
   */
  messageIdentifiersNotSpecified: fixedBotApiError(
    400,
    'Bad Request: message identifiers are not specified',
  ),
  tooManyMessageIdentifiers: fixedBotApiError(
    400,
    'Bad Request: too many message identifiers specified',
  ),
  messageIdentifierInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid message identifier specified',
  ),
  /**
   * A parameter that the official server reads with `get_required_string_arg`, such as a forward's
   * `from_chat_id` or a contact's `phone_number`, given as no text or not at all.
   */
  requiredParameterMissing: {
    status: () => 400,
    description: ({ parameterName }: { readonly parameterName: string }) =>
      `Bad Request: parameter "${parameterName}" is required`,
  },
  /** A forward or copy of several messages that names none, after `get_message_ids` read them. */
  repeatedMessageIdentifiersEmpty: fixedBotApiError(
    400,
    'Bad Request: message identifiers are not specified',
  ),
  /** A `chat_id` that must name a user, as a menu button's does, read by `get_user_id`. */
  userChatIdInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid chat_id specified',
  ),

  // Chats the bot cannot address.
  chatNotFound: fixedBotApiError(
    400,
    'Bad Request: chat not found',
  ),
  botNotSupergroupMember: fixedBotApiError(
    403,
    'Forbidden: bot is not a member of the supergroup chat',
  ),
  botKickedFromSupergroup: fixedBotApiError(
    403,
    'Forbidden: bot was kicked from the supergroup chat',
  ),
  botBlocked: fixedBotApiError(
    403,
    'Forbidden: bot was blocked by the user',
  ),
  /**
   * A message of a bot to itself, which Telegram's servers refuse with `USER_IS_BOT`; TDLib words
   * it for a bot's private chat, and the official server prefixes it. Telegram answered a bot's
   * text to itself, by ID and by username, so on 2026-11-11.
   */
  botCannotMessageItself: fixedBotApiError(
    403,
    "Forbidden: the bot can't send messages to the bot",
  ),
  /**
   * A private message between bots of which either has not turned on Bot-to-Bot Communication
   * Mode, as Telegram documents the error; TDLib passes it on unchanged, and the official server
   * prefixes it. Telegram answered every send between a pair of bots with this error when the
   * sender, the recipient or both had the mode off.
   */
  botToBotCommunicationDisabled: fixedBotApiError(
    400,
    'Bad Request: USER_BOT_TO_BOT_DISABLED',
  ),

  /** A file a send method sends that its call names neither by parameter nor by upload. */
  inputFileMissing: {
    status: () => 400,
    description: ({ fileKind }: { readonly fileKind: SentFileKind }) =>
      `Bad Request: there is no ${fileKind} in the request`,
  },
  /** A sticker that `sendSticker` uploads or names by URL, which the emulator does not support. */
  stickerSourceUnsupported: fixedBotApiError(
    400,
    'Bad Request: stickers can be sent only by a file_id the bot knows; uploads and URLs are not ' +
      'supported',
  ),
  /** A static location's coordinates, which the official server's `get_location` requires. */
  latitudeEmpty: fixedBotApiError(
    400,
    'Bad Request: latitude is empty',
  ),
  longitudeEmpty: fixedBotApiError(
    400,
    'Bad Request: longitude is empty',
  ),

  // Text, captions and buttons of message content.
  messageTextEmpty: fixedBotApiError(
    400,
    'Bad Request: message text is empty',
  ),
  /** A TDLib error about text, such as its entities, which varies with the text. */
  textInvalid: {
    status: () => 400,
    description: ({ textError }: { readonly textError: string }) =>
      badRequestDescription(textError),
  },
  messageTextTooLong: fixedBotApiError(
    400,
    'Bad Request: message is too long',
  ),
  captionTooLong: fixedBotApiError(
    400,
    'Bad Request: message caption is too long',
  ),
  buttonDataInvalid: fixedBotApiError(
    400,
    'Bad Request: BUTTON_DATA_INVALID',
  ),
  /** A button Telegram's servers do not allow in the chat, such as a Web App in a supergroup. */
  buttonTypeInvalid: fixedBotApiError(
    400,
    'Bad Request: BUTTON_TYPE_INVALID',
  ),
  sendPermissionMissing: {
    status: () => 400,
    description: ({ contentKind }: { readonly contentKind: PermissionGovernedContent['kind'] }) =>
      SEND_PERMISSION_MISSING_DESCRIPTIONS[contentKind],
  },

  // Replies and effects of a sent message.
  replyMessageNotFound: fixedBotApiError(
    400,
    'Bad Request: message to be replied not found',
  ),
  quoteTextInvalid: fixedBotApiError(
    400,
    'Bad Request: QUOTE_TEXT_INVALID',
  ),
  messageEffectNotAllowedInChat: fixedBotApiError(
    400,
    "Bad Request: can't use message effects in the chat",
  ),

  // Files a message sends.
  fileEmpty: fixedBotApiError(400, 'Bad Request: file must be non-empty'),
  imageInvalid: fixedBotApiError(
    400,
    'Bad Request: IMAGE_PROCESS_FAILED',
  ),
  photoDimensionsInvalid: fixedBotApiError(
    400,
    'Bad Request: PHOTO_INVALID_DIMENSIONS',
  ),
  photoTooBig: {
    status: () => 400,
    description: ({ fileSizeBytes }: { readonly fileSizeBytes: number }) =>
      `Bad Request: file of size ${fileSizeBytes} bytes is too big for a photo; ` +
      `the maximum size is ${MAX_PHOTO_UPLOAD_BYTES} bytes`,
  },
  /**
   * A file larger than the session's Bot API server lets a bot upload. Telegram's own server
   * answers `413 Request Entity Too Large` without reading the request; a local server's limit is
   * enforced after the upload, with an error that is not in the source either.
   */
  botUploadTooBig: {
    status: ({ uploadProfile }: BotUploadTooBigFailure) => uploadProfile === 'cloud' ? 413 : 400,
    description: ({ uploadProfile, fileSizeBytes, maxFileSizeBytes }: BotUploadTooBigFailure) =>
      uploadProfile === 'cloud'
        ? 'Request Entity Too Large'
        : `Bad Request: file of size ${fileSizeBytes} bytes is too big; ` +
          `the maximum size is ${maxFileSizeBytes} bytes`,
  },
  fileIdNotSpecified: fixedBotApiError(
    400,
    'Bad Request: file_id not specified',
  ),
  fileIdInvalid: fixedBotApiError(
    400,
    'Bad Request: wrong file identifier/HTTP URL specified',
  ),
  fileTypeMismatch: {
    status: () => 400,
    description: ({ expectedFileType, actualFileType }: {
      readonly expectedFileType: StoredFile['type'];
      readonly actualFileType: StoredFile['type'];
    }) =>
      `Bad Request: can't use file of type ${TDLIB_FILE_TYPE_NAMES[actualFileType]} as ${
        TDLIB_FILE_TYPE_NAMES[expectedFileType]
      }`,
  },

  // Polls a message sends.
  pollTypeUnsupported: fixedBotApiError(
    400,
    'Bad Request: unsupported poll type specified',
  ),
  /** The Bot API documents that a poll takes `open_period` or `close_date`, not both. */
  pollClosingTimesConflict: fixedBotApiError(
    400,
    "Bad Request: open_period and close_date can't be used together",
  ),
  pollQuestionTooLong: fixedBotApiError(
    400,
    `Bad Request: poll question length must not exceed ${MAX_POLL_QUESTION_LENGTH}`,
  ),
  pollOptionsMissing: fixedBotApiError(
    400,
    'Bad Request: poll must have at least one answer option',
  ),
  pollHasTooManyOptions: fixedBotApiError(
    400,
    `Bad Request: poll can't have more than ${MAX_POLL_OPTION_COUNT} options`,
  ),
  pollOptionTooLong: fixedBotApiError(
    400,
    `Bad Request: poll options length must not exceed ${MAX_POLL_OPTION_TEXT_LENGTH}`,
  ),
  quizCorrectOptionsMissing: fixedBotApiError(
    400,
    'Bad Request: correct quiz option list must be non-empty',
  ),
  quizCorrectOptionsNotIncreasing: fixedBotApiError(
    400,
    'Bad Request: correct quiz option list must be increasing',
  ),
  quizCorrectOptionNotFound: fixedBotApiError(
    400,
    'Bad Request: wrong quiz correct_option_id',
  ),
  quizExplanationTooLong: fixedBotApiError(
    400,
    `Bad Request: quiz explanation must have at most ${MAX_QUIZ_EXPLANATION_LENGTH} characters`,
  ),
  quizExplanationHasTooManyLineFeeds: fixedBotApiError(
    400,
    `Bad Request: quiz explanation must have at most ${MAX_QUIZ_EXPLANATION_LINE_FEEDS} line feeds`,
  ),
  pollOpenPeriodInvalid: fixedBotApiError(
    400,
    `Bad Request: open_period must be from ${MIN_POLL_OPEN_PERIOD_SECONDS} to ${MAX_POLL_OPEN_PERIOD_SECONDS} seconds`,
  ),
  pollCloseDateInvalid: fixedBotApiError(
    400,
    `Bad Request: close_date must be from ${MIN_POLL_OPEN_PERIOD_SECONDS} to ${MAX_POLL_OPEN_PERIOD_SECONDS} seconds in the future`,
  ),

  // Albums.
  albumEmpty: fixedBotApiError(
    400,
    'Bad Request: there are no messages to send',
  ),
  albumTooLarge: fixedBotApiError(
    400,
    'Bad Request: too many messages to send as an album',
  ),
  albumCaptionPlacementMixed: fixedBotApiError(
    400,
    'Bad Request: parameter show_caption_above_media must be the same for all messages',
  ),
  albumDocumentsMixed: fixedBotApiError(
    400,
    "Bad Request: document can't be mixed with other media types",
  ),
  albumAudioMixed: fixedBotApiError(
    400,
    "Bad Request: audio can't be mixed with other media types",
  ),
  /**
   * An album whose message Telegram's servers refused once the album was sent. The official
   * server's `on_message_send_failed` wraps their error with the message's position; the
   * provenance is that of the wrapped error, which varies with the refusal.
   */
  albumMemberUploadRefused: {
    status: () => 400,
    description: ({ memberPosition, refusal }: {
      readonly memberPosition: number;
      readonly refusal: AlbumMemberUploadRefusal;
    }) => describeAlbumMessageNotSent(memberPosition, describeAlbumMemberUploadRefusal(refusal)),
  },

  // Drafts and chat actions.
  chatActionInvalid: fixedBotApiError(
    400,
    'Bad Request: wrong parameter action in request',
  ),
  draftChatNotPrivate: fixedBotApiError(
    400,
    'Bad Request: TEXTDRAFT_PEER_INVALID',
  ),
  draftIdInvalid: fixedBotApiError(
    400,
    'Bad Request: RANDOM_ID_INVALID',
  ),
  /** Telegram's servers, not TDLib, check a draft's length, with the wording of a message's. */
  draftTextTooLong: fixedBotApiError(
    400,
    'Bad Request: message is too long',
  ),

  // Invoices in Telegram Stars, as the official server reads `sendInvoice` and TDLib and the Bot
  // API's documented limits check the invoice.
  invoicePayloadEncodingInvalid: fixedBotApiError(
    400,
    'Bad Request: the payload must be encoded in UTF-8',
  ),
  pricesJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse prices JSON object",
  ),
  pricesNotArray: fixedBotApiError(
    400,
    'Bad Request: expected an Array of LabeledPrice',
  ),
  /** A price that the official server's `get_labeled_price_part` cannot read. */
  labeledPriceInvalid: messageErrorTemplate(
    "Can't parse LabeledPrice: ",
    describeLabeledPriceError,
  ),
  maxTipAmountNotNumber: fixedBotApiError(
    400,
    'Bad Request: can\'t parse "max_tip_amount" as Number',
  ),
  /** A negative maximum tip, or one beyond TDLib's `check_currency_amount` range. */
  maxTipAmountInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid max_tip_amount of the currency specified',
  ),
  suggestedTipAmountsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse suggested_tip_amounts JSON object",
  ),
  suggestedTipAmountsNotArray: fixedBotApiError(
    400,
    'Bad Request: expected an Array of suggested tip amount',
  ),
  /** An option of `sendInvoice` that the emulator does not support, though Telegram does. */
  invoiceOptionUnsupported: {
    status: () => 400,
    description: ({ option }: { readonly option: UnsupportedInvoiceOption }) =>
      UNSUPPORTED_INVOICE_OPTION_DESCRIPTIONS[option],
  },
  /** An invoice to a chat other than a private chat with an account. */
  invoiceChatNotPrivate: fixedBotApiError(
    400,
    'Bad Request: invoices outside private chats are not supported',
  ),
  invoiceTextEncodingInvalid: {
    status: () => 400,
    description: ({ text }: { readonly text: InvoiceText }) => INVOICE_TEXT_ENCODING_ERRORS[text],
  },
  invoicePricesEmpty: fixedBotApiError(
    400,
    'Bad Request: there must be at least one price part',
  ),
  /** A price beyond TDLib's `check_currency_amount` range, either way of zero. */
  invoicePriceAmountTooBig: fixedBotApiError(
    400,
    'Bad Request: too big amount of the currency specified',
  ),
  invoiceTotalNotPositive: fixedBotApiError(
    400,
    'Bad Request: total price must be positive',
  ),
  invoiceTotalTooBig: fixedBotApiError(
    400,
    'Bad Request: total price is too big',
  ),
  starsInvoicePriceCountInvalid: fixedBotApiError(
    400,
    'Bad Request: invoices in Telegram Stars must have exactly one price',
  ),
  invoiceTitleLengthInvalid: fixedBotApiError(
    400,
    `Bad Request: invoice title must have 1-${MAX_INVOICE_TITLE_LENGTH} characters`,
  ),
  invoiceDescriptionLengthInvalid: fixedBotApiError(
    400,
    `Bad Request: invoice description must have 1-${MAX_INVOICE_DESCRIPTION_LENGTH} characters`,
  ),
  invoicePayloadLengthInvalid: fixedBotApiError(
    400,
    `Bad Request: invoice payload must have 1-${MAX_INVOICE_PAYLOAD_BYTES} bytes`,
  ),
  /** Any edit of an invoice, of which Telegram lets its bot replace the inline keyboard. */
  invoiceEditingUnsupported: fixedBotApiError(
    400,
    'Bad Request: editing invoice messages is not supported',
  ),
  /** A forward of an invoice, which Telegram forwards with a Pay button or a deep link. */
  invoiceForwardingUnsupported: fixedBotApiError(
    400,
    'Bad Request: forwarding invoice messages is not supported',
  ),
  /**
   * An answer to a pre-checkout query that does not exist, was sent to another bot, or is no
   * longer pending: already answered, abandoned or expired.
   */
  preCheckoutQueryNotAnswerable: fixedBotApiError(
    400,
    'Bad Request: query is too old and response timeout expired or query ID is invalid',
  ),

  // Edits of sent messages.
  messageIdentifierNotSpecified: fixedBotApiError(
    400,
    'Bad Request: message identifier is not specified',
  ),
  messageToEditNotFound: fixedBotApiError(
    400,
    'Bad Request: message to edit not found',
  ),
  /** An unknown, deleted, or other bot's inline message. */
  inlineMessageIdInvalid: fixedBotApiError(
    400,
    'Bad Request: MESSAGE_ID_INVALID',
  ),
  messageNotEditable: fixedBotApiError(
    400,
    "Bad Request: message can't be edited",
  ),
  messageHasNoText: fixedBotApiError(
    400,
    'Bad Request: there is no text in the message to edit',
  ),
  messageHasNoCaption: fixedBotApiError(
    400,
    'Bad Request: there is no caption in the message to edit',
  ),
  /** A voice note, a poll, a contact, or a location, which `can_edit_message_media` refuses. */
  messageMediaNotEditable: fixedBotApiError(
    400,
    "Bad Request: message media can't be edited",
  ),
  albumMediaTypeUnchangeable: fixedBotApiError(
    400,
    "Bad Request: can't change media type in the album",
  ),
  messageNotModified: fixedBotApiError(
    400,
    'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message',
  ),
  /** New content of an inline message that uploads a file, which an inline message cannot take. */
  inlineMessageContentInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid message content specified',
  ),

  // Stopped polls.
  messageWithPollToStopNotFound: fixedBotApiError(
    400,
    'Bad Request: message with poll to stop not found',
  ),
  messageHasNoPoll: fixedBotApiError(
    400,
    'Bad Request: message is not a poll',
  ),
  pollNotStoppable: fixedBotApiError(
    400,
    "Bad Request: poll can't be stopped",
  ),
  pollAlreadyClosed: fixedBotApiError(
    400,
    'Bad Request: poll has already been closed',
  ),

  // Forwards and copies of messages.
  messageToForwardNotFound: fixedBotApiError(
    400,
    'Bad Request: message to forward not found',
  ),
  messageToCopyNotFound: fixedBotApiError(
    400,
    'Bad Request: message to copy not found',
  ),
  messageNotForwardable: fixedBotApiError(
    400,
    "Bad Request: the message can't be forwarded",
  ),
  messageNotCopyable: fixedBotApiError(
    400,
    "Bad Request: the message can't be copied",
  ),
  /** TDLib words this alike for forwards and copies of several messages, which both forward. */
  noMessagesToForward: fixedBotApiError(
    400,
    'Bad Request: there are no messages to forward',
  ),
  repeatedMessageIdsNotIncreasing: fixedBotApiError(
    400,
    'Bad Request: message identifiers must be in a strictly increasing order',
  ),
  /** Every message of a forward or copy of several messages was skipped. */
  messagesNotForwardable: fixedBotApiError(
    400,
    "Bad Request: messages can't be forwarded",
  ),
  /** A message effect on a forward or copy of more than one message. */
  messageEffectNotAllowedInMethod: fixedBotApiError(
    400,
    "Bad Request: can't use message effects in the method",
  ),

  // Deleted messages.
  messageToDeleteNotFound: fixedBotApiError(
    400,
    'Bad Request: message to delete not found',
  ),
  /** The official server's wording of Telegram's `MESSAGE_DELETE_FORBIDDEN`. */
  messageNotDeletable: fixedBotApiError(
    400,
    "Bad Request: message can't be deleted",
  ),

  // Pinned messages.
  messageToPinNotFound: fixedBotApiError(
    400,
    'Bad Request: message to pin not found',
  ),
  /**
   * A message to unpin that the chat does not have, or, for an unpin without a target, no pinned
   * message, which the official server's `TdOnGetChatPinnedMessageToUnpinCallback` words alike.
   */
  messageToUnpinNotFound: fixedBotApiError(
    400,
    'Bad Request: message to unpin not found',
  ),
  notEnoughRightsToManagePinnedMessages: fixedBotApiError(
    400,
    'Bad Request: not enough rights to manage pinned messages in the chat',
  ),
  serviceMessageNotPinnable: fixedBotApiError(
    400,
    "Bad Request: service messages can't be pinned",
  ),
  /** Telegram's servers refuse a pin or an unpin that changes nothing. */
  pinnedMessagesNotModified: fixedBotApiError(
    400,
    'Bad Request: CHAT_NOT_MODIFIED',
  ),

  // Reactions to messages.
  messageToReactNotFound: fixedBotApiError(
    400,
    'Bad Request: message to react not found',
  ),
  /** A reaction the message does not allow, such as a custom emoji, or a message without any. */
  reactionInvalid: fixedBotApiError(
    400,
    'Bad Request: REACTION_INVALID',
  ),
  /** More reactions than a user may choose, or than a message may show. */
  reactionsTooMany: fixedBotApiError(
    400,
    'Bad Request: REACTIONS_TOO_MANY',
  ),
  /** A member whom the supergroup does not let react. */
  reactionNotPermitted: fixedBotApiError(
    403,
    'Forbidden: CHAT_WRITE_FORBIDDEN',
  ),
  privateChatReactionsUnsupported: fixedBotApiError(
    400,
    'Bad Request: reactions in private chats are not supported',
  ),

  // Text that is not well-formed Unicode, which TDLib rejects before any other check.
  stringsNotUtf8: fixedBotApiError(
    400,
    'Bad Request: strings must be encoded in UTF-8',
  ),

  // Titles, descriptions and default permissions of chats.
  chatTitleEmpty: fixedBotApiError(
    400,
    'Bad Request: title must be non-empty',
  ),
  privateChatTitleUnchangeable: fixedBotApiError(
    400,
    "Bad Request: can't change private chat title",
  ),
  notEnoughRightsToChangeChatTitle: fixedBotApiError(
    400,
    'Bad Request: not enough rights to change chat title',
  ),
  privateChatDescriptionUnchangeable: fixedBotApiError(
    400,
    "Bad Request: can't change private chat description",
  ),
  notEnoughRightsToSetChatDescription: fixedBotApiError(
    400,
    'Bad Request: not enough rights to set chat description',
  ),
  /** The official server's wording of Telegram's `CHAT_ABOUT_NOT_MODIFIED`. */
  chatDescriptionNotModified: fixedBotApiError(
    400,
    'Bad Request: chat description is not modified',
  ),
  privateChatPermissionsUnchangeable: fixedBotApiError(
    400,
    "Bad Request: can't change private chat permissions",
  ),
  notEnoughRightsToChangeChatPermissions: fixedBotApiError(
    400,
    'Bad Request: not enough rights to change chat permissions',
  ),

  // Chat members, as the bot reads, moderates or promotes them, or leaves their chat.
  memberNotFound: fixedBotApiError(
    400,
    'Bad Request: member not found',
  ),
  privateChatHasNoAdministrators: fixedBotApiError(
    400,
    'Bad Request: there are no administrators in the private chat',
  ),
  privateChatNotLeavable: fixedBotApiError(
    400,
    "Bad Request: can't leave private chats",
  ),
  privateChatMembersNotBannable: fixedBotApiError(
    400,
    "Bad Request: can't ban members in private chats",
  ),
  /** A promotion or an unban in a private chat, which the official server refuses so. */
  methodUnavailableInPrivateChats: fixedBotApiError(
    400,
    'Bad Request: method is available only in supergroup and channel chats',
  ),
  /** A restriction in a private chat, which the official server refuses so. */
  methodUnavailableOutsideSupergroups: fixedBotApiError(
    400,
    'Bad Request: method is available only in supergroups',
  ),
  /** A custom title in a private chat, which the official server refuses so. */
  methodUnavailableOutsideGroups: fixedBotApiError(
    400,
    'Bad Request: method is available only in groups and supergroups',
  ),
  cannotRestrictSelf: fixedBotApiError(
    400,
    "Bad Request: can't restrict self",
  ),
  cannotUnrestrictSelf: fixedBotApiError(
    400,
    "Bad Request: can't unrestrict self",
  ),
  chatOwnerNotRemovable: fixedBotApiError(
    400,
    "Bad Request: can't remove chat owner",
  ),
  notEnoughRightsToRestrictMembers: fixedBotApiError(
    400,
    'Bad Request: not enough rights to restrict/unrestrict chat member',
  ),
  /** The official server's wording of Telegram's `USER_ADMIN_INVALID`. */
  memberIsAdministrator: fixedBotApiError(
    400,
    'Bad Request: user is an administrator of the chat',
  ),
  /** A change of an administrator's standing that needs `can_promote_members`. */
  notEnoughRightsToPromoteMembers: fixedBotApiError(
    400,
    'Bad Request: not enough rights',
  ),
  cannotPromoteSelf: fixedBotApiError(
    400,
    "Bad Request: can't promote self",
  ),
  /** A promotion of a user who is not a member, which Telegram's servers would have to add. */
  memberNotInChat: fixedBotApiError(
    400,
    'Bad Request: USER_NOT_MUTUAL_CONTACT',
  ),
  memberKicked: fixedBotApiError(
    400,
    'Bad Request: USER_KICKED',
  ),
  /** A right granted that the promoting administrator does not hold. */
  rightsNotHeld: fixedBotApiError(
    400,
    'Bad Request: RIGHT_FORBIDDEN',
  ),
  botsCannotAddMembers: fixedBotApiError(
    400,
    "Bad Request: bots can't add new chat members",
  ),
  ownerCustomTitleNotEditable: fixedBotApiError(
    400,
    'Bad Request: only the owner can edit their custom title',
  ),
  memberIsNotAdministrator: fixedBotApiError(
    400,
    'Bad Request: user is not an administrator',
  ),
  customTitleNotEditable: fixedBotApiError(
    400,
    'Bad Request: not enough rights to change custom title of the user',
  ),
  /** The official server renames Telegram's `RANK_INVALID` for a custom title. */
  customTitleInvalid: fixedBotApiError(
    400,
    'Bad Request: CUSTOM_TITLE_INVALID',
  ),
  /** The official server renames Telegram's `RANK_EMOJI_NOT_ALLOWED` for a custom title. */
  customTitleEmojiNotAllowed: fixedBotApiError(
    400,
    'Bad Request: CUSTOM_TITLE_EMOJI_NOT_ALLOWED',
  ),

  // Invite links.
  privateChatHasNoInviteLinks: fixedBotApiError(
    400,
    "Bad Request: can't invite members to a private chat",
  ),
  notEnoughRightsToManageInviteLinks: fixedBotApiError(
    400,
    'Bad Request: not enough rights to manage chat invite link',
  ),
  inviteLinkMemberLimitWithJoinRequest: fixedBotApiError(
    400,
    "Bad Request: member limit can't be specified for links requiring administrator approval",
  ),
  inviteLinkEmpty: fixedBotApiError(
    400,
    'Bad Request: invite link must be non-empty',
  ),
  inviteLinkExpiryDateInvalid: fixedBotApiError(
    400,
    'Bad Request: EXPIRE_DATE_INVALID',
  ),
  inviteLinkMemberLimitInvalid: fixedBotApiError(
    400,
    'Bad Request: USAGE_LIMIT_INVALID',
  ),
  /** A link that no longer works, which the emulator also answers for a link unknown to the chat. */
  inviteLinkUnavailable: fixedBotApiError(
    400,
    'Bad Request: INVITE_HASH_EXPIRED',
  ),
  /** A link another administrator created, which only the chat's owner could manage. */
  inviteLinkOfAnotherAdministrator: fixedBotApiError(
    400,
    'Bad Request: CHAT_ADMIN_REQUIRED',
  ),
  /**
   * A change to a primary link, which Telegram's servers refuse as a change to a permanent link.
   * The emulator answers it for every edit of a primary link, which the Bot API documents
   * `editChatInviteLink` not to edit.
   */
  primaryInviteLinkNotEditable: fixedBotApiError(
    400,
    'Bad Request: CHAT_INVITE_PERMANENT',
  ),

  // Join requests.
  privateChatHasNoJoinRequests: fixedBotApiError(
    400,
    "Bad Request: the chat can't have join requests",
  ),
  notEnoughRightsToManageJoinRequests: fixedBotApiError(
    400,
    'Bad Request: not enough rights to manage chat join requests',
  ),
  joinRequesterAlreadyMember: fixedBotApiError(
    400,
    'Bad Request: USER_ALREADY_PARTICIPANT',
  ),
  joinRequestMissing: fixedBotApiError(
    400,
    'Bad Request: HIDE_REQUESTER_MISSING',
  ),

  // Command lists of the bot.
  botCommandScopeNotAllowedInPrivateChats: fixedBotApiError(
    400,
    "Bad Request: can't use specified scope in private chats",
  ),
  /** A language code other than empty or two lowercase letters, for any of the bot's settings. */
  languageCodeInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid language code specified',
  ),
  botCommandNotUtf8: fixedBotApiError(
    400,
    'Bad Request: command must be encoded in UTF-8',
  ),
  botCommandDescriptionNotUtf8: fixedBotApiError(
    400,
    'Bad Request: command description must be encoded in UTF-8',
  ),
  botCommandEmpty: fixedBotApiError(
    400,
    'Bad Request: command must be non-empty',
  ),
  botCommandTooLong: fixedBotApiError(
    400,
    `Bad Request: command length must not exceed ${MAX_BOT_COMMAND_LENGTH}`,
  ),
  botCommandDescriptionEmpty: fixedBotApiError(
    400,
    'Bad Request: command description must be non-empty',
  ),
  botCommandDescriptionTooLong: fixedBotApiError(
    400,
    `Bad Request: command description length must not exceed ${MAX_BOT_COMMAND_DESCRIPTION_LENGTH}`,
  ),
  tooManyBotCommands: fixedBotApiError(
    400,
    'Bad Request: BOT_COMMANDS_TOO_MUCH',
  ),
  /** A command with characters other than lowercase English letters, digits and underscores. */
  botCommandInvalid: fixedBotApiError(
    400,
    'Bad Request: BOT_COMMAND_INVALID',
  ),

  // Menu buttons of the bot.
  /** A user the bot cannot address, as the official server's `check_user` refuses one. */
  userNotFound: fixedBotApiError(
    400,
    'Bad Request: user not found',
  ),
  menuButtonTextEmpty: fixedBotApiError(
    400,
    'Bad Request: menu button text must be non-empty',
  ),
  menuButtonTextNotUtf8: fixedBotApiError(
    400,
    'Bad Request: menu button text must be encoded in UTF-8',
  ),
  menuButtonUrlNotUtf8: fixedBotApiError(
    400,
    'Bad Request: menu button URL must be encoded in UTF-8',
  ),
  /** A Web App URL TDLib's `check_link` refuses, with its description of the URL. */
  menuButtonWebAppUrlInvalid: {
    status: () => 400,
    description: ({ urlError }: { readonly urlError: string }) =>
      `Bad Request: menu button Web App ${urlError}`,
  },

  // Answers to callback queries.
  /** An unknown, expired or already answered query; the server rewords `QUERY_ID_INVALID`. */
  queryIdInvalid: fixedBotApiError(
    400,
    'Bad Request: query is too old and response timeout expired or query ID is invalid',
  ),
  /** A callback query answer's link that Telegram's servers refuse. */
  callbackQueryAnswerUrlInvalid: fixedBotApiError(
    400,
    'Bad Request: URL_INVALID',
  ),

  // Answers to inline queries.
  inlineQueryStartParameterEmpty: fixedBotApiError(
    400,
    "Bad Request: can't use empty start_parameter",
  ),
  inlineQueryStartParameterTooLong: fixedBotApiError(
    400,
    'Bad Request: too long start_parameter specified',
  ),
  inlineQueryStartParameterInvalid: fixedBotApiError(
    400,
    'Bad Request: unallowed characters in start_parameter are used',
  ),
  tooManyInlineQueryResults: fixedBotApiError(
    400,
    'Bad Request: too many inline query results specified',
  ),
  inlineQueryNextOffsetInvalid: fixedBotApiError(
    400,
    'Bad Request: NEXT_OFFSET_INVALID',
  ),
  inlineQueryResultIdEmpty: fixedBotApiError(
    400,
    'Bad Request: RESULT_ID_EMPTY',
  ),
  inlineQueryResultIdInvalid: fixedBotApiError(
    400,
    'Bad Request: RESULT_ID_INVALID',
  ),
  inlineQueryResultIdDuplicate: fixedBotApiError(
    400,
    'Bad Request: RESULT_ID_DUPLICATE',
  ),
  inlineQueryArticleTitleEmpty: fixedBotApiError(
    400,
    'Bad Request: ARTICLE_TITLE_EMPTY',
  ),
  inlineQueryDocumentTitleEmpty: fixedBotApiError(
    400,
    'Bad Request: FILE_TITLE_EMPTY',
  ),
  inlineQueryVideoTitleEmpty: fixedBotApiError(
    400,
    'Bad Request: VIDEO_TITLE_EMPTY',
  ),
  inlineQueryWebDocumentUrlInvalid: fixedBotApiError(
    400,
    'Bad Request: WEBDOCUMENT_URL_INVALID',
  ),
  inlineQueryPhotoThumbnailUrlEmpty: fixedBotApiError(
    400,
    'Bad Request: PHOTO_THUMB_URL_EMPTY',
  ),
  /** Text an inline result sends that is longer than a message, as Telegram's servers check it. */
  inlineQueryMessageTooLong: fixedBotApiError(
    400,
    'Bad Request: MESSAGE_TOO_LONG',
  ),
  inlineQueryCaptionTooLong: fixedBotApiError(
    400,
    'Bad Request: MEDIA_CAPTION_TOO_LONG',
  ),
  /** A `file_id` of an inline result that names no file the bot knows. */
  inlineQueryFileIdInvalid: fixedBotApiError(
    400,
    "Bad Request: wrong remote file identifier specified: can't unserialize it",
  ),
  /** Content of an inline result that uploads a file, which an inline message cannot take. */
  inlineQueryResultContentInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid inline message content specified',
  ),
  inlineQueryContactPhoneNumberEmpty: fixedBotApiError(
    400,
    'Bad Request: field "phone_number" must contain a valid phone number',
  ),
  inlineQueryContactFirstNameEmpty: fixedBotApiError(
    400,
    'Bad Request: field "first_name" must be non-empty',
  ),
  /** A result that the official server's `get_inline_query_result` cannot read. */
  inlineQueryResultInvalid: messageErrorTemplate(
    "Can't parse InlineQueryResult: ",
    describeInlineQueryResultError,
  ),
  /** A document result whose file, named by URL, is neither a PDF nor a ZIP file. */
  inlineQueryDocumentMimeTypeInvalid: fixedBotApiError(
    400,
    'Bad Request: unallowed document MIME type',
  ),
  /** A video result whose file, named by URL, is neither an MP4 file nor a web page. */
  inlineQueryVideoMimeTypeInvalid: fixedBotApiError(
    400,
    'Bad Request: unallowed video MIME type',
  ),
  inlineQueryEmbeddedVideoPlayerContentMissing: fixedBotApiError(
    400,
    'Bad Request: inline query results with an embedded video player must specify ' +
      'input_message_content',
  ),
  inlineQueryResultTypeUnsupported: {
    status: () => 400,
    description: ({ resultType }: { readonly resultType: string }) =>
      `Bad Request: inline query results of type "${resultType}" are not supported`,
  },
  inlineQueryVenueOrInvoiceContentUnsupported: fixedBotApiError(
    400,
    'Bad Request: inline query results sending a venue or invoice are not supported',
  ),

  // Files the bot downloads.
  /** A `file_id` of no file the bot knows, as the official server's `TdOnGetFileCallback` words it. */
  getFileIdInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid file_id',
  ),
  /** A file larger than Telegram's own server lets bots download. */
  downloadedFileTooBig: fixedBotApiError(
    400,
    'Bad Request: file is too big',
  ),

  // Update delivery by polling or a webhook.
  /** A long poll that a newer `getUpdates` call ended. */
  updatesPollTerminatedByOtherPoll: fixedBotApiError(
    409,
    'Conflict: terminated by other getUpdates request; make sure that only one bot instance is running',
  ),
  /** A long poll that a `setWebhook` call ended. */
  updatesPollTerminatedByWebhook: fixedBotApiError(
    409,
    'Conflict: terminated by setWebhook request',
  ),
  updatesPollWhileWebhookActive: fixedBotApiError(
    409,
    "Conflict: can't use getUpdates method while webhook is active; use deleteWebhook to delete the webhook first",
  ),
  webhookUrlInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid webhook URL specified',
  ),
  webhookSecretTokenTooLong: fixedBotApiError(
    400,
    'Bad Request: secret token is too long',
  ),
  webhookSecretTokenInvalid: fixedBotApiError(
    400,
    'Bad Request: secret token contains illegal characters',
  ),

  // Request bodies, which the emulator decodes before any method reads its parameters.
  requestBodyMultipartInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid multipart/form-data body',
  ),
  /** A body of a media type other than the three that the emulator decodes. */
  requestBodyContentTypeUnsupported: {
    status: () => 400,
    description: ({ jsonMediaType, urlEncodedFormMediaType, multipartFormMediaType }: {
      readonly jsonMediaType: string;
      readonly urlEncodedFormMediaType: string;
      readonly multipartFormMediaType: string;
    }) =>
      `Bad Request: unsupported Content-Type; use ${jsonMediaType}, ${urlEncodedFormMediaType}, ` +
      `or ${multipartFormMediaType}`,
  },
  requestBodyJsonInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid JSON body',
  ),
  requestBodyNotJsonObject: fixedBotApiError(
    400,
    'Bad Request: JSON object expected',
  ),
  /** A JSON body's member nested deeper than TDLib's `json_decode` reads, as `HttpReader` reads it. */
  requestBodyJsonTooDeep: fixedBotApiError(
    400,
    "Bad Request: can't parse parameter value: Too big object depth",
  ),

  // JSON-typed parameters that the official server cannot read as JSON.
  replyMarkupJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse reply keyboard markup JSON object",
  ),
  replyParametersJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse reply parameters JSON object",
  ),
  linkPreviewOptionsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse link preview options JSON object",
  ),
  /** `get_message_ids` names the parameter it reads, which is `message_ids` for every method. */
  messageIdentifiersJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse message_ids JSON object",
  ),
  botCommandsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse commands JSON object",
  ),
  botCommandScopeJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse BotCommandScope JSON object",
  ),
  menuButtonJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse menu button JSON object",
  ),
  chatPermissionsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse permissions JSON object",
  ),
  chatAdministratorRightsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse ChatAdministratorRights JSON object",
  ),
  reactionTypesJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse reaction types JSON object",
  ),
  /** The `media` of `editMessageMedia`. */
  inputMediaJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse input media JSON object",
  ),
  /** The `media` of `sendMediaGroup`. */
  mediaGroupJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse media JSON object",
  ),
  pollOptionsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse options JSON object",
  ),
  correctOptionIdsJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse correct option identifiers JSON object",
  ),
  inlineQueryResultsButtonJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse inline query results button JSON object",
  ),

  // Objects and arrays that a parameter holds as JSON, which the official server cannot read.
  chatPermissionsNotObject: fixedBotApiError(
    400,
    'Bad Request: object expected as permissions',
  ),
  /** A permission that is not a boolean, which `get_chat_permissions` reports with its name. */
  chatPermissionsFieldInvalid: {
    status: () => 400,
    description: ({ fieldName }: { readonly fieldName: string }) =>
      `Bad Request: can't parse chat permissions: Field "${fieldName}" must be of type Boolean`,
  },
  chatAdministratorRightsInvalid: messageErrorTemplate(
    "Can't parse ChatAdministratorRights: ",
    describeChatAdministratorRightsError,
  ),
  menuButtonInvalid: messageErrorTemplate("Can't parse menu button: ", describeMenuButtonError),
  botCommandScopeInvalid: messageErrorTemplate(
    "Can't parse BotCommandScope: ",
    describeBotCommandScopeError,
  ),
  reactionTypesNotArray: fixedBotApiError(
    400,
    'Bad Request: expected an Array of ReactionType',
  ),
  reactionTypeInvalid: messageErrorTemplate(
    "Can't parse ReactionType: ",
    describeReactionTypeError,
  ),
  /** An emoji that TDLib reads as no reaction, which `set_message_reactions` refuses. */
  reactionEmojiEmpty: fixedBotApiError(
    400,
    'Bad Request: invalid reaction type specified',
  ),
  mediaGroupNotArray: fixedBotApiError(
    400,
    'Bad Request: expected an Array of InputMedia',
  ),
  /** New media or an album's media that the official server's `get_input_media` cannot read. */
  inputMediaInvalid: messageErrorTemplate("Can't parse InputMedia: ", describeInputMediaError),
  inputMediaTypeUnsupported: {
    status: () => 400,
    description: ({ mediaType }: { readonly mediaType: string }) =>
      `Bad Request: InputMedia of type "${mediaType}" is not supported`,
  },
  pollOptionsNotArray: fixedBotApiError(
    400,
    'Bad Request: expected an Array of InputPollOption',
  ),
  pollOptionInvalid: messageErrorTemplate("Can't parse InputPollOption: ", describePollOptionError),
  pollOptionMediaUnsupported: fixedBotApiError(
    400,
    'Bad Request: media of poll options is not supported',
  ),
  correctOptionIdsNotArray: fixedBotApiError(
    400,
    'Bad Request: expected an Array of correct option identifiers',
  ),
  correctOptionIdNotNumber: fixedBotApiError(
    400,
    'Bad Request: correct option identifier must be of type Number',
  ),
  correctOptionIdInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid correct option identifier specified',
  ),

  // Formatted text and buttons, as the official server and TDLib read them.
  /** Text with its parse mode or entities that `get_formatted_text` cannot read. */
  formattedTextInvalid: messageErrorTemplate('', describeFormattedTextError),
  /**
   * A button of an inline keyboard that the official server cannot parse, which the array of
   * buttons that `get_array_generic` reads around it prefixes. Inside an inline query result,
   * `inlineQueryResultInvalid` prefixes it again.
   */
  inlineKeyboardButtonUnparsable: messageErrorTemplate(
    INLINE_KEYBOARD_BUTTON_PARSING_PREFIX,
    describeInlineKeyboardButtonParsingError,
  ),
  /** A parsed button of a keyboard or a rich message that Telegram cannot read. */
  buttonInvalid: messageErrorTemplate('', describeButtonFailure),
  /** Coordinates that name no point on Earth, for a location a message or an inline result sends. */
  locationInvalid: fixedBotApiError(400, 'Bad Request: invalid location specified'),

  // Rich messages, as the official server's `get_input_rich_message` reads them and TDLib's
  // `RichMessage::get_rich_message` checks their blocks. Only `richMessageUnparsable` describes a
  // fault that the server finds while it reads a rich message object, which an array around the
  // message, such as the results of `answerInlineQuery`, prefixes, as each array of blocks around
  // the fault does. TDLib checks the blocks once the server has read them, and Telegram's servers
  // after TDLib, so the other entries, like the emulator's own refusals, have no prefix.
  /** A `rich_message` given as no text. */
  richMessageEmpty: fixedBotApiError(
    400,
    'Bad Request: rich message must be non-empty',
  ),
  richMessageJsonInvalid: fixedBotApiError(
    400,
    "Bad Request: can't parse rich message JSON object",
  ),
  richMessageNotObject: fixedBotApiError(
    400,
    'Bad Request: object expected as rich message',
  ),
  /**
   * A fault that the official server finds while it reads a rich message object. A fault of its
   * blocks is the problem as the server words it, prefixed with `Can't parse <class name>: ` for
   * each array of blocks, list items, table cells or buttons that `get_array_generic` and
   * `get_array` read around it, outermost first.
   */
  richMessageUnparsable: messageErrorTemplate('', describeRichMessageParsingError),
  richMessageMarkupUnsupported: fixedBotApiError(
    400,
    'Bad Request: rich messages written in HTML or Markdown are not supported',
  ),
  richMediaBlockUnsupported: fixedBotApiError(
    400,
    'Bad Request: rich message blocks with an animation or an audio file are not supported',
  ),
  /** A `thinking` block outside a draft, which the Bot API documents and Telegram's servers check. */
  richThinkingBlockNotAllowed: fixedBotApiError(
    400,
    'Bad Request: RICH_MESSAGE_BLOCK_UNSUPPORTED',
  ),
  richHeadingSizeInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid section heading size specified',
  ),
  richListItemTypeInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid list item type specified',
  ),
  richListEmpty: fixedBotApiError(
    400,
    'Bad Request: list must be non-empty',
  ),
  richListMixed: fixedBotApiError(
    400,
    'Bad Request: list must be either ordered or unordered',
  ),
  richTableCellColumnSpanInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid table cell colspan specified',
  ),
  richTableCellRowSpanInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid table cell rowspan specified',
  ),
  /** A map's coordinates that name no point on Earth, as TDLib's `get_web_page_blocks` checks. */
  richMapLocationInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid location specified',
  ),
  richMapPropertiesInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid map properties specified',
  ),
  richButtonRowEmpty: fixedBotApiError(
    400,
    'Bad Request: button row must be non-empty',
  ),
  /** A row of more than 8 buttons, which the Bot API documents and Telegram's servers check. */
  richButtonRowTooLong: fixedBotApiError(
    400,
    'Bad Request: RICH_MESSAGE_BUTTONS_TOO_MANY',
  ),
  richLinkButtonStyleNotAllowed: fixedBotApiError(
    400,
    'Bad Request: only callback buttons can have the link style',
  ),
  richButtonTextFormattingNotAllowed: fixedBotApiError(
    400,
    'Bad Request: button text can have only custom emoji and dates',
  ),
  /** A date and time that is not positive, as TDLib's `FormattedDate::get_formatted_date` checks. */
  richTextDateInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid date specified',
  ),
  richTextCustomEmojiIdInvalid: fixedBotApiError(
    400,
    'Bad Request: invalid custom emoji identifier specified',
  ),

  // Files a request names by URL, which Telegram downloads.
  /** A URL that TDLib cannot read, with its description of the URL. */
  fileUrlInvalid: {
    status: () => 400,
    description: ({ urlError }: { readonly urlError: string }) =>
      `Bad Request: invalid file HTTP URL specified: ${urlError}`,
  },
  /** The official server's wording of Telegram's `WEBPAGE_CURL_FAILED`. */
  webContentUnavailable: fixedBotApiError(
    400,
    'Bad Request: failed to get HTTP URL content',
  ),
  /** The official server's wording of Telegram's `WEBPAGE_MEDIA_EMPTY`. */
  webContentTypeInvalid: fixedBotApiError(
    400,
    'Bad Request: wrong type of the web page content',
  ),

  // Options the emulator does not support.
  webhookIpAddressUnsupported: fixedBotApiError(
    400,
    'Bad Request: webhook IP addresses are not supported',
  ),
  webhookCertificateUnsupported: fixedBotApiError(
    400,
    'Bad Request: custom webhook certificates are not supported',
  ),
  anonymousAdministratorsUnsupported: fixedBotApiError(
    400,
    'Bad Request: anonymous administrators are not supported',
  ),

  // Parameters the emulator cannot read.
  /**
   * Parameters that do not fit a method's schema. Telegram ignores or coerces most of them; the
   * emulator rejects them, naming the first offending parameter's path when it knows it.
   */
  invalidMethodParameters: {
    status: () => 400,
    description: ({ methodName, parameterPath }: {
      readonly methodName: string;
      readonly parameterPath?: string;
    }) =>
      `Bad Request: invalid ${methodName} parameters${
        parameterPath === undefined ? '' : `: ${parameterPath}`
      }`,
  },
} as const satisfies Readonly<Record<string, BotApiErrorTemplate<never>>>;

/**
 * Words a TDLib error message as the Bot API server's `fail_query_with_error` does for a bad
 * request: prefixed, with its first letter lowercased unless it begins an error code or acronym.
 */
function badRequestDescription(tdlibErrorMessage: string): string {
  const secondCharacter = tdlibErrorMessage[1] ?? '';
  const keepsCase = secondCharacter === '_' || /[A-Z]/.test(secondCharacter);
  const message = keepsCase
    ? tdlibErrorMessage
    : tdlibErrorMessage.charAt(0).toLowerCase() + tdlibErrorMessage.slice(1);
  return `Bad Request: ${message}`;
}

/**
 * Telegram's description of an album whose message Telegram's servers refused once the album was
 * sent, as the official Bot API server's `on_message_send_failed` writes it: the first such
 * message's position in the album, counted from 1, and the error Telegram's servers gave, which,
 * unlike the error of a single message, the server does not reword.
 */
function describeAlbumMessageNotSent(memberPosition: number, telegramError: string): string {
  return `Bad Request: failed to send message #${memberPosition} with the error message "${telegramError}"`;
}

/** The error Telegram's servers give for an album member's upload they refuse. */
function describeAlbumMemberUploadRefusal(refusal: AlbumMemberUploadRefusal): string {
  switch (refusal.reason) {
    case 'image_invalid':
      return 'IMAGE_PROCESS_FAILED';
    case 'photo_dimensions_invalid':
      return 'PHOTO_INVALID_DIMENSIONS';
    case 'web_content_unavailable':
      return 'WEBPAGE_CURL_FAILED';
    case 'web_content_type_invalid':
      return 'WEBPAGE_MEDIA_EMPTY';
    case 'bot_upload_too_big':
      return `File of size ${refusal.fileSizeBytes} bytes is too big; ` +
        `the maximum size is ${refusal.maxFileSizeBytes} bytes`;
    default: {
      const unhandledRefusal: never = refusal;
      throw new Error(`Unhandled refused upload: ${JSON.stringify(unhandledRefusal)}`);
    }
  }
}

/**
 * An error that the official server describes by the message of a problem it found, after a
 * `prefix` that names the object it was reading, if any, worded as its `fail_query_with_error`
 * words a bad request: its first letter lowercased.
 */
function messageErrorTemplate<Problem>(
  prefix: string,
  describeProblem: (problem: Problem) => string,
): BotApiErrorTemplate<Problem> {
  return {
    status: () => 400,
    description: (problem) => badRequestDescription(`${prefix}${describeProblem(problem)}`),
  };
}

function describeLabeledPriceError(error: LabeledPriceError): string {
  switch (error.reason) {
    case 'price_not_object':
      return 'LabeledPrice must be an Object';
    case 'field_missing':
      return `Can't find field "${error.fieldName}"`;
    case 'label_empty':
      return 'LabeledPrice label must be non-empty';
    case 'amount_not_integer':
      return 'Field "amount" must be a valid Number';
    default: {
      const unhandledError: never = error;
      throw new Error(`Unhandled price error: ${JSON.stringify(unhandledError)}`);
    }
  }
}

function describeJsonObjectFieldError(error: JsonObjectFieldError): string {
  switch (error.reason) {
    case 'field_missing':
      return `Can't find field "${error.fieldName}"`;
    case 'field_type_invalid':
      return `Field "${error.fieldName}" must be of type ${error.expectedType}`;
    default: {
      const unhandledError: never = error;
      throw new Error(`Unhandled JSON field error: ${JSON.stringify(unhandledError)}`);
    }
  }
}

function describeFormattedTextError(error: FormattedTextError): string {
  switch (error.reason) {
    case 'text_too_long':
      return 'Text is too long';
    case 'parse_mode_unsupported':
      return 'Unsupported parse_mode';
    case 'text_encoding_invalid':
      return 'Text must be encoded in UTF-8';
    case 'markup_invalid':
      return `Can't parse entities: ${error.markupError}`;
    case 'entity_unparsable':
      return `Can't parse MessageEntity: ${describeMessageEntityError(error.entityError)}`;
    default: {
      const unhandledError: never = error;
      throw new Error(`Unhandled formatted text error: ${JSON.stringify(unhandledError)}`);
    }
  }
}

function describeMessageEntityError({ reason }: MessageEntityError): string {
  switch (reason) {
    case 'type_missing':
      return 'Type is not specified';
    case 'type_unsupported':
      return 'Unsupported type specified';
    case 'date_time_format_invalid':
      return DATE_TIME_FORMAT_INVALID;
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled entity error: ${unhandledReason}`);
    }
  }
}

function describeInlineKeyboardButtonParsingError(
  { reason }: InlineKeyboardButtonParsingError,
): string {
  switch (reason) {
    case 'login_bot_username_invalid':
      return 'LoginUrl bot username is invalid';
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled inline keyboard button parsing error: ${unhandledReason}`);
    }
  }
}

function describeButtonFailure(failure: ButtonFailure): string {
  switch (failure.reason) {
    case 'request_outside_private_chat':
      return REQUEST_OUTSIDE_PRIVATE_CHAT_ERRORS[failure.requestKind];
    case 'login_bot_not_found':
      return `bot "${failure.botUsername}" not found`;
    case 'inline_query_chat_types_empty':
      return 'At least one chat type must be allowed';
    case 'button_url_invalid': {
      return `${LINK_BUTTON_NAMES[failure.button]} ${failure.linkError}`;
    }
    case 'user_link_not_allowed':
      return USER_LINK_NOT_ALLOWED_ERRORS[failure.button];
    default: {
      const unhandledFailure: never = failure;
      throw new Error(`Unhandled button failure: ${JSON.stringify(unhandledFailure)}`);
    }
  }
}

function describeMenuButtonError(error: MenuButtonError): string {
  switch (error.reason) {
    case 'menu_button_not_object':
      return 'MenuButton must be an Object';
    case 'menu_button_type_unsupported':
      return 'MenuButton has unsupported type';
    default:
      return describeJsonObjectFieldError(error);
  }
}

function describeBotCommandScopeError({ reason }: BotCommandScopeError): string {
  switch (reason) {
    case 'scope_not_object':
      return 'BotCommandScope must be an Object';
    case 'scope_type_unsupported':
      return 'Unsupported type specified';
    case 'scope_user_id_invalid':
      return 'Invalid user_id specified';
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled command scope error: ${unhandledReason}`);
    }
  }
}

function describeChatAdministratorRightsError(
  error: ChatAdministratorRightsError,
): string {
  return error.reason === 'rights_not_object'
    ? 'ChatAdministratorRights must be an Object'
    : describeJsonObjectFieldError(error);
}

function describeReactionTypeError(error: ReactionTypeError): string {
  switch (error.reason) {
    case 'reaction_type_not_object':
      return 'expected an Object';
    case 'reaction_type_invalid':
      return 'invalid reaction type specified';
    default:
      return describeJsonObjectFieldError(error);
  }
}

function describeInputMediaError(error: InputMediaError): string {
  switch (error.reason) {
    case 'media_not_object':
      return 'expected an Object';
    case 'media_file_not_found':
      return 'media not found';
    case 'animation_in_album':
      return `type "animation" can't be used in sendMediaGroup`;
    case 'media_type_not_allowed':
      return `type "${error.mediaType}" is not allowed`;
    case 'media_type_unsupported':
      return `type "${error.mediaType}" is unsupported`;
    case 'caption_invalid':
      return describeFormattedTextError(error.textError);
    default:
      return describeJsonObjectFieldError(error);
  }
}

function describePollOptionError(error: PollOptionError): string {
  switch (error.reason) {
    case 'option_not_object':
      return 'Expected InputPollOption to be an Object';
    case 'option_text_invalid':
      return describeFormattedTextError(error.textError);
    default:
      return describeJsonObjectFieldError(error);
  }
}

function describeInlineQueryResultError(error: InlineQueryResultError): string {
  switch (error.reason) {
    case 'result_type_unsupported':
      return `type "${error.resultType}" is unsupported for the inline query result`;
    case 'input_message_content_missing':
      return 'Input message content is not specified';
    case 'result_text_invalid':
      return describeFormattedTextError(error.textError);
    case 'rich_message_unparsable':
      return describeRichMessageParsingError(error.parsingError);
    case 'field_type_invalid':
      return describeJsonObjectFieldError(error);
    case 'keyboard_button_unparsable': {
      return `${INLINE_KEYBOARD_BUTTON_PARSING_PREFIX}${
        describeInlineKeyboardButtonParsingError(error.buttonError)
      }`;
    }
    default: {
      const unhandledError: never = error;
      throw new Error(`Unhandled inline query result error: ${JSON.stringify(unhandledError)}`);
    }
  }
}

function describeRichMessageParsingError(error: RichMessageParsingError): string {
  switch (error.reason) {
    case 'source_missing':
      return 'Rich message must be non-empty';
    case 'blocks_not_array':
      return 'Expected an Array of InputRichBlock';
    case 'block_unparsable':
      return describeRichBlockParsingError(error.blockError);
    default: {
      const unhandledError: never = error;
      throw new Error(`Unhandled rich message parsing error: ${JSON.stringify(unhandledError)}`);
    }
  }
}

function describeRichBlockParsingError(
  { enclosingArrays, problem }: RichBlockParsingError,
): string {
  const prefixes = enclosingArrays.map((array) => `Can't parse ${array}: `).join('');
  return `${prefixes}${describeRichBlockParsingProblem(problem)}`;
}

function describeRichBlockParsingProblem(problem: RichBlockParsingProblem): string {
  switch (problem.reason) {
    case 'block_not_object':
      return 'Object expected as InputRichMessageBlock';
    case 'block_type_unsupported':
      return `type "${problem.blockType}" is unsupported`;
    case 'block_media_type_unexpected':
      return `Unexpected media type "${problem.mediaType}" for block "${problem.blockType}"`;
    case 'block_media_not_found':
      return 'media not found';
    case 'list_item_not_object':
      return 'Object expected as InputRichBlockListItem';
    case 'caption_not_object':
      return 'RichBlockCaption must be an object';
    case 'table_cell_not_object':
      return 'RichBlockTableCell must be an object';
    case 'table_cell_alignment_invalid':
      return 'Invalid horizontal alignment specified';
    case 'table_cell_vertical_alignment_invalid':
      return 'Invalid vertical alignment specified';
    case 'button_row_alignment_invalid':
      return 'Invalid horizontal alignment specified';
    case 'button_not_object':
      return 'InlineButton must be an Object';
    case 'button_style_invalid':
      return 'Invalid button style specified';
    case 'login_bot_username_not_allowed':
      return 'Bot username must be empty for login_url buttons in rich messages';
    case 'text_invalid':
      return 'Invalid rich text specified';
    case 'text_type_unsupported':
      return 'Unsupported rich text type';
    case 'text_date_time_format_invalid':
      return DATE_TIME_FORMAT_INVALID;
    default: {
      const unhandledProblem: never = problem;
      throw new Error(`Unhandled rich block problem: ${JSON.stringify(unhandledProblem)}`);
    }
  }
}
