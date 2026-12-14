import type { z } from 'zod';

import type {
  accountProfileSchema,
  createAccountContract,
} from '../../src/api/contracts/accounts.ts';
import type {
  botApiCallEntrySchema,
  updateConfirmedEntrySchema,
  updateDeliveredEntrySchema,
  webhookAttemptFailedEntrySchema,
} from '../../src/api/contracts/bot_activity.ts';
import type {
  botProfileSchema,
  createBotContract,
  messageSenderBotSchema,
} from '../../src/api/contracts/bots.ts';
import type {
  messageEntitySchema,
  PLAIN_MESSAGE_ENTITY_TYPES,
} from '../../src/api/contracts/message_entities.ts';
import type { pollSchema } from '../../src/api/contracts/polls.ts';
import type {
  QUEUEABLE_SERVER_ERROR_CODES,
  WEBHOOK_SCHEDULINGS,
} from '../../src/protocol/bot_control.ts';
import type {
  CHAT_PERMISSIONS,
  SUPERGROUP_ADMINISTRATOR_RIGHTS,
} from '../../src/protocol/supergroup_rights.ts';
import type {
  getSupergroupAdministratorsContract,
} from '../../src/api/contracts/supergroup_administration.ts';
import type {
  CONTROL_REQUEST_ISSUE_CODES,
  CONTROL_REQUEST_ISSUE_SOURCES,
} from '../../src/api/contracts/control_errors.ts';
import type {
  ControlOperationRequest,
  ControlOperationResult,
} from '../../src/api/contracts/operation_contract.ts';
import type {
  queueRateLimitResponsesContract,
  queueServerErrorResponsesContract,
} from '../../src/api/contracts/queued_bot_api_answers.ts';
import type {
  getInlineQueryContract,
  sendInlineQueryContract,
} from '../../src/api/contracts/inline_queries.ts';
import type {
  getCallbackQueryContract,
  pressCallbackButtonContract,
} from '../../src/api/contracts/callback_queries.ts';
import type {
  getCheckoutAttemptContract,
  submitCheckoutContract,
} from '../../src/api/contracts/checkouts.ts';
import type {
  getPrivateMessageDraftContract,
  stopPrivateMessageDraftContract,
} from '../../src/api/contracts/message_drafts.ts';
import type { createSessionContract } from '../../src/api/contracts/sessions.ts';
import type {
  createSupergroupContract,
  getSupergroupInviteLinksContract,
  getSupergroupJoinRequestsContract,
  joinChatByInviteLinkContract,
} from '../../src/api/contracts/supergroups.ts';
import type {
  getWebhookDeliveryContract,
  setWebhookDeliveryContract,
  webhookAttemptFailureSchema,
  webhookAttemptSchema,
} from '../../src/api/contracts/webhook_attempts.ts';
import type { registerWebResourceContract } from '../../src/api/contracts/web_resources.ts';
import type { chatActionsResponseSchema } from '../../src/api/contracts/chat_actions.ts';
import type { ExclusiveAlternatives } from '../../src/api/contracts/exclusive_alternatives.ts';
import type {
  ChatSharedContent,
  ExternalReplyInfo,
  InaccessibleMessage,
  MembershipChangeContent,
  MessageContent,
  MessageOrigin,
  MessageOriginHiddenUser,
  MessageOriginUser,
  PinContent,
  PinnedPrivateMessage,
  PinnedSupergroupMessage,
  PrivateChat,
  PrivateMessage,
  PrivateMessageContent,
  PrivateWrittenContent,
  RepliedPinContent,
  RepliedPrivateMessage,
  RepliedPrivateMessageContent,
  RepliedSupergroupMessage,
  SharedUser,
  SuccessfulPaymentContent,
  SupergroupChat,
  SupergroupMessage,
  SupergroupMessageContent,
  TextQuote,
  TitleChangeContent,
  UsersSharedContent,
  WebAppDataContent,
} from '../../src/api/contracts/chat_messages.ts';
import type { Invoice, SuccessfulPayment } from '../../src/api/contracts/invoices.ts';
import type {
  getPrivateChatBotCommandsContract,
  getPrivateChatMenuButtonContract,
  getSupergroupBotCommandsContract,
  notificationsResponseSchema,
  replyInterfaceResponseSchema,
} from '../../src/api/contracts/conversation_reads.ts';
import type {
  CallbackInlineKeyboardButton,
  CopyTextInlineKeyboardButton,
  DisabledInlineKeyboardButton,
  InlineKeyboardButton,
  InlineKeyboardMarkup,
  KeyboardButtonFace,
  ReplyKeyboardButton,
  ReplyKeyboardButtonRequest,
  RequiredChatAdministratorRights,
  SwitchInlineQueryChosenChatInlineKeyboardButton,
  SwitchInlineQueryCurrentChatInlineKeyboardButton,
  SwitchInlineQueryInlineKeyboardButton,
  UrlInlineKeyboardButton,
  WebAppInlineKeyboardButton,
} from '../../src/api/contracts/keyboard_buttons.ts';
import type {
  Audio,
  Contact,
  Document,
  Location,
  PhotoSize,
  Sticker,
  Video,
  Voice,
} from '../../src/api/contracts/message_media.ts';
import type {
  getSupergroupMessageReactionsContract,
  setSupergroupAccountMessageReactionContract,
} from '../../src/api/contracts/message_reactions.ts';
import type { getAccountPollAnswerContract } from '../../src/api/contracts/poll_answers.ts';
import type { ReadonlySnapshot } from '../../src/api/contracts/readonly_snapshot.ts';
import type {
  HorizontalAlignment,
  RichBlock,
  RichBlockCaption,
  RichBlockListItem,
  RichBlockTableCell,
  RichMessage,
  RichMessageButton,
  RichText,
  RichTextObject,
} from '../../src/api/contracts/rich_messages.ts';
import type { ControlRefusalReason } from './control_refusal_reasons.ts';

export type {
  Audio,
  CallbackInlineKeyboardButton,
  ChatSharedContent,
  Contact,
  CopyTextInlineKeyboardButton,
  DisabledInlineKeyboardButton,
  Document,
  ExternalReplyInfo,
  HorizontalAlignment,
  InaccessibleMessage,
  InlineKeyboardButton,
  InlineKeyboardMarkup,
  Invoice,
  KeyboardButtonFace,
  Location,
  MembershipChangeContent,
  MessageContent,
  MessageOrigin,
  MessageOriginHiddenUser,
  MessageOriginUser,
  PhotoSize,
  PinContent,
  PinnedPrivateMessage,
  PinnedSupergroupMessage,
  PrivateChat,
  PrivateMessage,
  PrivateMessageContent,
  PrivateWrittenContent,
  RepliedPinContent,
  RepliedPrivateMessage,
  RepliedPrivateMessageContent,
  RepliedSupergroupMessage,
  ReplyKeyboardButton,
  ReplyKeyboardButtonRequest,
  RequiredChatAdministratorRights,
  RichBlock,
  RichBlockCaption,
  RichBlockListItem,
  RichBlockTableCell,
  RichMessage,
  RichMessageButton,
  RichText,
  RichTextObject,
  SharedUser,
  Sticker,
  SuccessfulPayment,
  SuccessfulPaymentContent,
  SupergroupChat,
  SupergroupMessage,
  SupergroupMessageContent,
  SwitchInlineQueryChosenChatInlineKeyboardButton,
  SwitchInlineQueryCurrentChatInlineKeyboardButton,
  SwitchInlineQueryInlineKeyboardButton,
  TextQuote,
  TitleChangeContent,
  UrlInlineKeyboardButton,
  UsersSharedContent,
  Video,
  Voice,
  WebAppDataContent,
  WebAppInlineKeyboardButton,
};

/** The server-assigned identity, Bot API location, and settings of an emulation session. */
export type EmulationSession = ReadonlySnapshot<
  ControlOperationResult<typeof createSessionContract>
>;

/**
 * The deployment of the official Bot API server whose upload limits a session's bots meet:
 * `cloud` for the server Telegram hosts at `api.telegram.org`, `local` for a self-hosted server
 * started with `--local`. The profile changes only upload limits; every other behavior stays that
 * of the cloud server.
 */
export type UploadProfile = EmulationSession['uploadProfile'];

/** Settings of a new session, which stay fixed for its lifetime. */
export type CreateSessionInput = Readonly<
  NonNullable<ControlOperationRequest<typeof createSessionContract>['body']>
>;

/** A bot's profile and the settings its owner would choose with BotFather, each off by default. */
export type CreateVirtualBotInput = Readonly<
  ControlOperationRequest<typeof createBotContract>['body']
>;

/** A bot's profile, as `getMe` returns it. */
export type VirtualBotProfile = ReadonlySnapshot<z.output<typeof botProfileSchema>>;

/** A created bot: the token that authenticates its Bot API calls, and its profile. */
export type CreatedVirtualBot = ReadonlySnapshot<ControlOperationResult<typeof createBotContract>>;

/**
 * `429 Too Many Requests` answers queued for a bot's next Bot API calls, which receive them
 * instead of running.
 */
export type RateLimitResponses = ReadonlySnapshot<
  ControlOperationResult<typeof queueRateLimitResponsesContract>
>;

/**
 * The HTTP status of a queued server error answer: `500 Internal Server Error` or
 * `503 Service Unavailable`.
 */
export type ServerErrorCode = typeof QUEUEABLE_SERVER_ERROR_CODES[number];

/**
 * Server error answers queued for a bot's next Bot API calls, which receive them instead of
 * running. They are emulator fault injection, not a reproduction of when Telegram fails calls.
 */
export type ServerErrorResponses = ReadonlySnapshot<
  ControlOperationResult<typeof queueServerErrorResponsesContract>
>;

/**
 * What a URL of the session's emulated web serves. Telegram downloads the files bots send by URL;
 * the emulator downloads them from these resources and never from the network.
 */
export type RegisterWebResourceInput =
  & Readonly<
    Omit<ControlOperationRequest<typeof registerWebResourceContract>['body'], 'content_base64'>
  >
  & {
    /** The response body. Defaults to none. */
    readonly content?: Uint8Array;
  };

/** A registered web resource, without the content the test supplied. */
export type WebResource = ReadonlySnapshot<
  ControlOperationResult<typeof registerWebResourceContract>
>;

/** The bot whose next calls receive the answers, and the answers to queue. */
export type QueueRateLimitResponsesInput =
  & { readonly bot_id: number }
  & Readonly<ControlOperationRequest<typeof queueRateLimitResponsesContract>['body']>;

/** The bot whose next calls receive the answers, and the answers to queue. */
export type QueueServerErrorResponsesInput =
  & { readonly bot_id: number }
  & Readonly<ControlOperationRequest<typeof queueServerErrorResponsesContract>['body']>;

/**
 * Who ends a bot's webhook delivery attempts and retry waits: the emulator by its own timing
 * (`automatic`, the default), or only the test, by expiring attempts and releasing retries
 * (`manual`). These are emulator controls; they do not reproduce Telegram's timing.
 */
export type WebhookScheduling = typeof WEBHOOK_SCHEDULINGS[number];

/** How a bot's webhook updates are delivered. */
export type WebhookDelivery = ReadonlySnapshot<
  ControlOperationResult<typeof getWebhookDeliveryContract>
>;

/** The bot whose webhook delivery to set, and how its updates are delivered from now on. */
export type SetWebhookDeliveryInput =
  & { readonly bot_id: number }
  & Readonly<ControlOperationRequest<typeof setWebhookDeliveryContract>['body']>;

/**
 * Why an attempt to deliver an update to a webhook failed. `error_message` is the description
 * `getWebhookInfo` reports as `last_error_message`; Telegram describes no `response_interrupted`.
 */
export type WebhookAttemptFailure = ReadonlySnapshot<z.output<typeof webhookAttemptFailureSchema>>;

/** One request that delivers an update to a bot's webhook, and its outcome. */
export type WebhookAttempt = ReadonlySnapshot<z.output<typeof webhookAttemptSchema>>;

/** The wait that a failed attempt schedules before its update is sent again. */
export type WebhookRetry = Extract<WebhookAttempt, { readonly status: 'failed' }>['retry'];

/** Names one attempt of one bot, which a control applies to. */
export interface WebhookAttemptControlInput {
  readonly botId: number;
  readonly attemptId: number;
}

/**
 * An account's profile, privacy settings, and phone number. Each name must also be text that
 * Telegram's cleanup of the account's own contact leaves unchanged.
 */
export type CreateVirtualAccountInput = Readonly<
  ControlOperationRequest<typeof createAccountContract>['body']
>;

/** An account's profile, as bots see the account as a user. */
export type VirtualAccountProfile = ReadonlySnapshot<z.output<typeof accountProfileSchema>>;

export interface PrivateMessageTarget {
  readonly type: 'private';
  readonly botId: number;
}

/** A supergroup the account is a member of. */
export interface SupergroupMessageTarget {
  readonly type: 'supergroup';
  readonly chatId: number;
}

/** A chat an account writes to: its private chat with a bot, or a supergroup. */
export type MessageTarget = PrivateMessageTarget | SupergroupMessageTarget;

/** The messages a chat holds: private messages for a private chat, or supergroup messages. */
export type MessageIn<Target extends MessageTarget> = Target extends SupergroupMessageTarget
  ? SupergroupMessage
  : PrivateMessage;

export interface AccountSendMessageInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  readonly text: string;
  /** Formatting of the text; entity types Telegram detects by itself are ignored. */
  readonly entities?: readonly MessageEntityInput[];
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

/**
 * A contact the account writes. Its Telegram user stays unknown, as the emulator never looks users
 * up by phone number; `shareOwnContact` shares the account's own contact with its user.
 */
export interface AccountSendContactInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  readonly contact: {
    /** Nonempty, in any form; Telegram never reads it. */
    readonly phone_number: string;
    /** From 1 to 64 characters. */
    readonly first_name: string;
    /** At most 64 characters; omitted or empty for none. */
    readonly last_name?: string;
    /** At most 2048 bytes in UTF-8, which Telegram never parses; omitted or empty for none. */
    readonly vcard?: string;
  };
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

/** A static location the account shares; live locations are not supported. */
export interface AccountSendLocationInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  readonly location: LocationInput;
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

/** An option of a poll an account creates: its text, of which only custom emoji stay formatted. */
export interface AccountPollOptionInput {
  /** From 1 to 100 characters once trimmed. */
  readonly text: string;
  readonly text_entities?: readonly MessageEntityInput[];
}

/** The question, options, and settings of any poll an account creates. */
interface AccountPollSettingsInput {
  /** From 1 to 255 characters once trimmed; only custom emoji stay formatted. */
  readonly question: string;
  readonly question_entities?: readonly MessageEntityInput[];
  /** From 1 to 12 options, in the order clients show them. */
  readonly options: readonly AccountPollOptionInput[];
  /** Hides who voted for what; `true` when omitted. */
  readonly is_anonymous?: boolean;
  /** Lets a voter choose several options; `false` when omitted. */
  readonly allows_multiple_answers?: boolean;
  /**
   * Lets a voter change or retract its answer; when omitted, `true` for a regular poll and
   * `false` for a quiz.
   */
  readonly allows_revoting?: boolean;
}

/**
 * A poll an account creates, which it sends open and without a closing time: a regular poll, or a
 * quiz with its correct options and an optional explanation.
 */
export type AccountPollInput =
  | (AccountPollSettingsInput & { readonly type?: 'regular' })
  | (AccountPollSettingsInput & {
    readonly type: 'quiz';
    /** The positions of the correct options, counted from 0, in increasing order; at least one. */
    readonly correct_option_ids: readonly number[];
    /** At most 200 characters and 2 line feeds; omitted for none. */
    readonly explanation?: string;
    readonly explanation_entities?: readonly MessageEntityInput[];
  });

export interface AccountSendPollInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  readonly poll: AccountPollInput;
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

export interface AccountShareOwnContactInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

export interface AccountSendPhotoInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /** A JPEG, PNG, GIF, WebP, or BMP image of at most 10 × 1024 × 1024 bytes. */
  readonly photo: Uint8Array;
  /** Omitted or empty for no caption. */
  readonly caption?: string;
  /** Formatting of the caption; entity types Telegram detects by itself are ignored. */
  readonly caption_entities?: readonly MessageEntityInput[];
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

export interface AccountSendDocumentInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  readonly document: Uint8Array;
  /** The file name, whose extension decides the document's MIME type. */
  readonly file_name: string;
  /** Omitted or empty for no caption. */
  readonly caption?: string;
  /** Formatting of the caption; entity types Telegram detects by itself are ignored. */
  readonly caption_entities?: readonly MessageEntityInput[];
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

export interface AccountSendVideoInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /** The video's content, which the emulator neither inspects nor transcodes. */
  readonly video: Uint8Array;
  /**
   * The file name, whose extension decides the video's MIME type when it names a `video/` type;
   * otherwise, and without a name, the video is `video/mp4`.
   */
  readonly file_name?: string;
  /** In seconds, from 0, the default. */
  readonly duration?: number;
  /** In pixels, from 0, the default. */
  readonly width?: number;
  /** In pixels, from 0, the default. */
  readonly height?: number;
  /** Omitted or empty for no caption. */
  readonly caption?: string;
  /** Formatting of the caption; entity types Telegram detects by itself are ignored. */
  readonly caption_entities?: readonly MessageEntityInput[];
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

export interface AccountSendVoiceInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /** The recording, which the emulator neither inspects nor transcodes. */
  readonly voice: Uint8Array;
  /** In seconds, from 0, the default. */
  readonly duration?: number;
  /**
   * The voice note's MIME type: `audio/ogg`, the default, `audio/mpeg` for MP3, or `audio/mp4` for
   * M4A, the formats Telegram's clients play as voice notes. The bot downloads the file under the
   * extension of its type.
   */
  readonly mime_type?: 'audio/ogg' | 'audio/mpeg' | 'audio/mp4';
  /** Omitted or empty for no caption. */
  readonly caption?: string;
  /** Formatting of the caption; entity types Telegram detects by itself are ignored. */
  readonly caption_entities?: readonly MessageEntityInput[];
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

/**
 * A regular static sticker an account sends, which a test defines as a fixture. It has no
 * caption.
 */
export interface AccountSendStickerInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /**
   * A WebP image, whose dimensions the emulator reads from its header. An animated WebP image is
   * sent as a regular static sticker of its canvas. Any dimensions and size are accepted:
   * Telegram's sticker-set rules, such as a 512-pixel side, do not apply.
   */
  readonly sticker: Uint8Array;
  /** The emoji the sticker is associated with; omitted for none. */
  readonly emoji?: string;
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

export interface AccountSendAudioInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /**
   * The audio file's content, such as a music track, which the emulator neither inspects nor
   * transcodes, and from which it reads no tags.
   */
  readonly audio: Uint8Array;
  /**
   * The file name, whose extension decides the audio file's MIME type when it names an `audio/`
   * type; otherwise, and without a name, the audio file is `audio/mpeg`.
   */
  readonly file_name?: string;
  /** In seconds, from 0, the default. */
  readonly duration?: number;
  /** Omitted or empty for none. */
  readonly performer?: string;
  /** Omitted or empty for none. */
  readonly title?: string;
  /** Omitted or empty for no caption. */
  readonly caption?: string;
  /** Formatting of the caption; entity types Telegram detects by itself are ignored. */
  readonly caption_entities?: readonly MessageEntityInput[];
  /** The ID of the chat's message to reply to, as message history shows it. */
  readonly reply_to_message_id?: number;
}

/** The fields that name the file of each kind of media of an album an account sends. */
interface AccountMediaGroupFileFields {
  readonly photo: {
    /** As `AccountSendPhotoInput` describes it. */
    readonly photo: Uint8Array;
  };
  readonly document: {
    readonly document: Uint8Array;
    /** The file name, whose extension decides the document's MIME type. */
    readonly file_name: string;
  };
  readonly video: Pick<
    AccountSendVideoInput,
    'video' | 'file_name' | 'duration' | 'width' | 'height'
  >;
  readonly audio: Pick<
    AccountSendAudioInput,
    'audio' | 'file_name' | 'duration' | 'performer' | 'title'
  >;
}

/**
 * A photo, video, document, or audio file of an album an account sends, with an optional caption.
 */
export type AccountMediaGroupItem =
  & ExclusiveAlternatives<AccountMediaGroupFileFields>
  & {
    /** Omitted or empty for no caption. */
    readonly caption?: string;
    /** Formatting of the caption; entity types Telegram detects by itself are ignored. */
    readonly caption_entities?: readonly MessageEntityInput[];
  };

export interface AccountSendMediaGroupInput<Target extends MessageTarget = MessageTarget> {
  readonly to: Target;
  /**
   * The album's photos and videos, documents, or audio files, in the order the chat shows them: at
   * most 10, documents only among documents, and audio files only among audio files. A single item is sent as a message outside any album.
   */
  readonly media: readonly AccountMediaGroupItem[];
  /** The ID of the chat's message that every message of the album replies to. */
  readonly reply_to_message_id?: number;
}

export interface AccountForwardMessageInput<Target extends MessageTarget = MessageTarget> {
  /** The chat of the message to forward. */
  readonly from: MessageTarget;
  /** The ID of the message to forward, as message history shows it. */
  readonly message_id: number;
  readonly to: Target;
}

/** A supergroup's title, public username, and description. */
export type CreateSupergroupInput = Readonly<
  ControlOperationRequest<typeof createSupergroupContract>['body']
>;

/** A supergroup as its creator sees it once created. */
export type Supergroup = ReadonlySnapshot<
  ControlOperationResult<typeof createSupergroupContract>['supergroup']
>;

export interface AddChatMemberInput {
  readonly chat: SupergroupMessageTarget;
  /** The account or bot to add. */
  readonly userId: number;
}

export interface RemoveChatMemberInput {
  readonly chat: SupergroupMessageTarget;
  /** The account or bot to remove. */
  readonly userId: number;
}

export interface LeaveChatInput {
  readonly chat: SupergroupMessageTarget;
}

export interface JoinChatInput {
  /** A public supergroup, which has a username, addressed by its chat ID. */
  readonly chat: SupergroupMessageTarget;
}

export interface JoinChatByInviteLinkInput {
  /**
   * The whole link, as the bot that created it received it from `createChatInviteLink`,
   * `exportChatInviteLink` or `getChat`.
   */
  readonly inviteLink: string;
}

/** What an account's use of an invite link did. */
export type ChatJoin = ReadonlySnapshot<
  ControlOperationResult<typeof joinChatByInviteLinkContract>
>;

export interface AccountChatJoinRequestsInput {
  readonly chat: SupergroupMessageTarget;
}

/** A pending request to join a supergroup, which an administrator account approves or declines. */
export interface AccountChatJoinRequestDecisionInput {
  readonly chat: SupergroupMessageTarget;
  /** The account whose pending request is decided. */
  readonly userId: number;
}

/** A pending request to join a supergroup, as its owner inspects it. */
export type ChatJoinRequest = ReadonlySnapshot<
  ControlOperationResult<typeof getSupergroupJoinRequestsContract>['join_requests'][number]
>;

/**
 * The temporary permission to write to a join request's user that the Bot API documents for
 * `user_chat_id`, which `session.expireJoinRequesterContact` ends.
 */
export type JoinRequesterContact = ReadonlySnapshot<ChatJoinRequest['requester_contact']>;

export interface ExpireJoinRequesterContactInput {
  /** The supergroup's chat ID. */
  readonly chatId: number;
  /** The account whose pending request's contact window ends. */
  readonly userId: number;
}

export interface AccountChatInviteLinksInput {
  readonly chat: SupergroupMessageTarget;
}

/** An invite link of a supergroup, as its owner inspects it. */
export type SupergroupInviteLink = ReadonlySnapshot<
  ControlOperationResult<typeof getSupergroupInviteLinksContract>['invite_links'][number]
>;

export interface ExpireChatInviteLinkInput {
  /** The supergroup's chat ID. */
  readonly chatId: number;
  /** The whole link, as `createChatInviteLink` returned it. */
  readonly inviteLink: string;
}

/**
 * A supergroup administrator right, by the Bot API's name. Any right includes `can_manage_chat`,
 * as on Telegram.
 */
export type SupergroupAdministratorRight = typeof SUPERGROUP_ADMINISTRATOR_RIGHTS[number];

export interface PromoteChatMemberInput {
  readonly chat: SupergroupMessageTarget;
  /** The member, account or bot, to promote. */
  readonly userId: number;
  /** The rights the administrator holds from now on; a right set to `true` is held. */
  readonly rights: Readonly<Partial<Record<SupergroupAdministratorRight, boolean>>>;
}

export interface AccountChatAdministratorsInput {
  readonly chat: SupergroupMessageTarget;
}

/** The owner or an administrator of a supergroup, as a member account inspects it. */
export type SupergroupAdministrator = ReadonlySnapshot<
  ControlOperationResult<typeof getSupergroupAdministratorsContract>['administrators'][number]
>;

export interface DemoteChatMemberInput {
  readonly chat: SupergroupMessageTarget;
  /** The administrator, account or bot, to demote. */
  readonly userId: number;
}

/**
 * A permission a supergroup grants its members, by the Bot API's `ChatPermissions` name.
 * `can_send_media_messages`, which the Bot API derives from the media permissions, is none.
 */
export type ChatPermission = typeof CHAT_PERMISSIONS[number];

export interface RestrictChatMemberInput {
  readonly chat: SupergroupMessageTarget;
  /** The account or bot to restrict, whether it is a member or not. */
  readonly userId: number;
  /**
   * The permissions the user keeps; a permission set to `true` is kept, and, unlike in the Bot
   * API, none implies another. Keeping every permission lifts the restriction.
   */
  readonly permissions: Readonly<Partial<Record<ChatPermission, boolean>>>;
  /**
   * When the restriction ends, as a Unix time in seconds; omitted, or less than 30 seconds or more
   * than 366 days away, for one that lasts until it is lifted. The emulator never lifts it as time
   * passes: `session.expireChatMemberRestriction` makes its end arrive.
   */
  readonly untilDate?: number;
}

export interface LiftChatMemberRestrictionInput {
  readonly chat: SupergroupMessageTarget;
  /** The restricted account or bot. */
  readonly userId: number;
}

export interface SetChatPermissionsInput {
  readonly chat: SupergroupMessageTarget;
  /**
   * What members may do by default; a permission set to `true` is granted, and, unlike in the Bot
   * API, none implies another.
   */
  readonly permissions: Readonly<Partial<Record<ChatPermission, boolean>>>;
}

export interface ExpireChatMemberRestrictionInput {
  /** The supergroup's chat ID. */
  readonly chatId: number;
  /** The account or bot whose temporary restriction ends. */
  readonly userId: number;
}

export interface SetContentProtectionInput {
  readonly chat: SupergroupMessageTarget;
  readonly hasProtectedContent: boolean;
}

export interface ChangeSupergroupTitleInput {
  readonly chat: SupergroupMessageTarget;
  /** The new title, which Telegram cleans; one that cleans to nothing is refused. */
  readonly title: string;
}

export interface ChangeSupergroupDescriptionInput {
  readonly chat: SupergroupMessageTarget;
  /** The new description, which Telegram cleans; empty removes it. */
  readonly description: string;
}

export interface SetCustomTitleInput {
  readonly chat: SupergroupMessageTarget;
  /** The owner itself or an administrator, account or bot. */
  readonly userId: number;
  /** At most 16 characters without emoji; empty removes the title. */
  readonly customTitle: string;
}

export interface AccountEditMessageInput<Target extends MessageTarget = MessageTarget> {
  readonly chat: Target;
  /** The ID of the account's message to edit, as message history shows it. */
  readonly message_id: number;
  /** The new text, which must differ from the message's current text. */
  readonly text: string;
  /** Formatting of the new text; entity types Telegram detects by itself are ignored. */
  readonly entities?: readonly MessageEntityInput[];
}

export interface AccountDeleteMessageInput {
  readonly chat: MessageTarget;
  /** The ID of the message to delete, as message history shows it. */
  readonly message_id: number;
}

export interface AccountEditMessageCaptionInput<Target extends MessageTarget = MessageTarget> {
  readonly chat: Target;
  /** The ID of the account's captioned media to edit, as message history shows it. */
  readonly message_id: number;
  /** The new caption, which must differ from the current one; empty removes the caption. */
  readonly caption: string;
  /** Formatting of the new caption; entity types Telegram detects by itself are ignored. */
  readonly caption_entities?: readonly MessageEntityInput[];
}

export interface BotBlockInput {
  readonly botId: number;
}

export interface AccountMessageHistoryInput<Target extends MessageTarget = MessageTarget> {
  readonly chat: Target;
}

export interface AccountPinMessageInput {
  readonly chat: MessageTarget;
  /** The ID of the message to pin or unpin, as message history shows it. */
  readonly message_id: number;
}

export interface AccountPinnedMessagesInput<Target extends MessageTarget = MessageTarget> {
  readonly chat: Target;
}

/** The callback button to press, on a bot message of a chat of the account. */
export type PressCallbackButtonInput = ReadonlySnapshot<
  ControlOperationRequest<typeof pressCallbackButtonContract>['body']
>;

/** A message showing a poll, in a chat of the account. */
export interface AccountPollMessageInput<Target extends MessageTarget = MessageTarget> {
  readonly chat: Target;
  /** The ID of the message showing the poll, as message history shows it. */
  readonly message_id: number;
}

export interface AnswerPollInput<Target extends MessageTarget = MessageTarget>
  extends AccountPollMessageInput<Target> {
  /**
   * The chosen options' positions, counted from 0, as `option_ids` of the Bot API's `PollAnswer`
   * numbers them; at least one, and a repeated position counts once.
   */
  readonly option_ids: readonly number[];
}

/** The options an account chose in a poll; both lists are empty while it has no answer. */
export type PollAnswer = ReadonlySnapshot<
  ControlOperationResult<typeof getAccountPollAnswerContract>['poll_answer']
>;

/** An account's answer to a poll, with the message showing the poll as the chat's history does. */
export interface AccountPollAnswer<Target extends MessageTarget = MessageTarget> {
  readonly poll_answer: PollAnswer;
  readonly message: MessageIn<Target>;
}

/**
 * An ordinary emoji reaction, as the Bot API's `ReactionTypeEmoji` writes it. The emoji must be one
 * the Bot API lists for it, written exactly as listed: for example `❤` without the variation
 * selector U+FE0F.
 */
export type ReactionTypeEmoji = ReadonlySnapshot<
  ControlOperationRequest<typeof setSupergroupAccountMessageReactionContract>['body']['reaction'][
    number
  ]
>;

/** A message of a supergroup this account is a member of. */
export interface AccountReactionMessageInput {
  readonly chat: SupergroupMessageTarget;
  /** The ID of the message, as message history shows it. */
  readonly message_id: number;
}

export interface SetMessageReactionInput extends AccountReactionMessageInput {
  /** The reactions to choose, which replace this account's earlier ones; exactly one. */
  readonly reaction: readonly ReactionTypeEmoji[];
}

/** The reactions one member, an account or a bot, chose for a message. */
export type UserReaction = ReadonlySnapshot<
  ControlOperationResult<typeof getSupergroupMessageReactionsContract>['reactions'][number]
>;

/**
 * The reactions to a supergroup message, with the message that holds them. The message type is
 * the contract's, readonly already.
 */
export interface MessageReactions {
  /**
   * The message that holds the reactions, as message history shows it: for a message of an album,
   * the album's first message that is not deleted.
   */
  readonly message: SupergroupMessage;
  /** One entry per reacting member, in the order they last changed their reactions. */
  readonly reactions: readonly UserReaction[];
}

export interface PressButtonInput {
  readonly chat: MessageTarget;
  /** The ID of the message carrying the button, as message history shows it. */
  readonly message_id: number;
  /** Selects exactly one button of the message, which must be a callback button. */
  readonly button: ButtonSelector;
  /** As for `pressCallbackButton`, creates the query already expired. */
  readonly expired?: boolean;
}

/** The parts of a message that show buttons: its rich message and its inline keyboard. */
export interface MessageWithButtons {
  readonly rich_message?: RichMessage;
  readonly reply_markup?: InlineKeyboardMarkup;
}

/**
 * A button of a message as the account's client shows it: a button of the rich message, in a row
 * or in text, or of the inline keyboard below it.
 */
export interface MessageButton {
  /** The button's text as plain text, with custom emoji shown by their alternative text. */
  readonly label: string;
  readonly button: InlineKeyboardButton | RichMessageButton;
  /** Where the button is in the message, such as `reply_markup.inline_keyboard[0][1]`. */
  readonly path: string;
  /** The parts of the message that enclose the button, outermost first. */
  readonly containers: readonly ButtonContainer[];
}

/** A block of a rich message that encloses a button. */
export interface RichBlockButtonContainer {
  readonly kind: 'block';
  readonly block: RichBlock;
  /** The block list that holds the block, which gives its neighbors. */
  readonly siblingBlocks: readonly RichBlock[];
  /** The block's index in `siblingBlocks`. */
  readonly index: number;
  /** Everything the block shows as plain text, including button labels. */
  readonly text: string;
  readonly path: string;
}

/** A list item, table row, or inline keyboard row that encloses a button. */
export interface ButtonRowContainer {
  readonly kind: 'list_item' | 'table_row' | 'inline_keyboard_row';
  /** Everything the item or row shows as plain text, including button labels. */
  readonly text: string;
  readonly path: string;
}

export type ButtonContainer = RichBlockButtonContainer | ButtonRowContainer;

/**
 * Selects a button by its label, optionally within a part of the message. `within` names the
 * innermost parts whose text contains the string or matches the pattern, so that `within: 'Potion'`
 * selects the table row that mentions Potion rather than the whole table.
 */
export interface ButtonLabelSelector {
  /** The whole label, or a pattern the label matches. */
  readonly label: string | RegExp;
  readonly within?: string | RegExp;
}

/** A label selector, or a predicate that inspects each button's label, path, and containers. */
export type ButtonSelector = ButtonLabelSelector | ((button: MessageButton) => boolean);

/** Offsets and lengths count UTF-16 code units. */
interface MessageEntitySpan {
  readonly offset: number;
  readonly length: number;
}

/**
 * Entity types that carry nothing beyond their span. Telegram detects mentions, hashtags,
 * cashtags, bot commands, URLs, email addresses and bank card numbers in text by itself.
 */
export type PlainMessageEntityType = typeof PLAIN_MESSAGE_ENTITY_TYPES[number];

/** An entity Telegram detected in a message's text, or formatting its sender applied. */
export type MessageEntity = ReadonlySnapshot<z.output<typeof messageEntitySchema>>;

/**
 * Formatting an account applies to its text or caption, as bots specify it; a text mention names
 * its user by ID alone. Entities of received messages can be sent back as they are.
 */
export type MessageEntityInput =
  | Exclude<MessageEntity, { readonly type: 'text_mention' }>
  | (MessageEntitySpan & { readonly type: 'text_mention'; readonly user: { readonly id: number } });

/** A bot as a message sender, without the capabilities that only getMe reports. */
export type MessageSenderBot = ReadonlySnapshot<z.output<typeof messageSenderBotSchema>>;

/** A regular poll or a quiz a bot or an account sent, with its votes as they are now. */
export type Poll = ReadonlySnapshot<z.output<typeof pollSchema>>;

/** An answer option of a poll, with how many accounts chose it. */
export type PollOption = Poll['options'][number];

/** What the account's client shows in place of its usual input in a chat with a bot. */
export type ReplyInterface = NonNullable<
  ReadonlySnapshot<z.output<typeof replyInterfaceResponseSchema>['reply_interface']>
>;

/** A custom keyboard the account's client shows in place of its letter keyboard. */
export type ReplyKeyboardInterface = Extract<ReplyInterface, { readonly type: 'keyboard' }>;

/** A reply interface to a bot message, which the account's client shows as if replying to it. */
export type ForceReplyInterface = Extract<ReplyInterface, { readonly type: 'force_reply' }>;

export interface PressReplyKeyboardButtonInput<Target extends MessageTarget = MessageTarget> {
  readonly chat: Target;
  /**
   * The text of the button to press, which a text button sends to the chat. Of the buttons with
   * this text, the press selects those that take its answer, or, without an answer, a text or
   * `request_contact` button; buttons left that request different things make the press fail.
   */
  readonly text: string;
  /**
   * The location the account's client reports, which a `request_location` button shares and no
   * other button takes.
   */
  readonly location?: LocationInput;
  /**
   * The IDs of the session's accounts and bots the account chooses, which a `request_users`
   * button shares and no other button takes: at most the request's `max_quantity`, each once, and
   * each of the kind the request requires.
   */
  readonly shared_user_ids?: readonly number[];
  /**
   * The ID of a supergroup the account is a member of and chooses, which a `request_chat` button
   * shares and no other button takes. It must meet the request's criteria; the bot must already be
   * a member and hold the rights the request requires of it, which the press does not grant.
   */
  readonly shared_chat_id?: number;
  /**
   * The poll the account creates, which a `request_poll` button sends and no other button takes.
   * It must be of the type the button requests, if any.
   */
  readonly poll?: AccountPollInput;
  /**
   * The data the Web App of a `web_app` button sends, as `Telegram.WebApp.sendData` sends it,
   * which such a button requires and no other button takes: 1 to 4096 bytes in UTF-8, kept as
   * given. The press stands for opening the Web App and sending the data at once.
   */
  readonly web_app_data?: string;
}

export interface AccountReplyInterfaceInput {
  readonly chat: MessageTarget;
}

/** A bot command as an account's client lists it. */
export type BotCommand = ReadonlySnapshot<
  ControlOperationResult<typeof getPrivateChatBotCommandsContract>['commands'][number]
>;

/**
 * The button an account's client shows next to the message field of a private chat with a bot:
 * the bot's commands, a Web App, or `default` when the bot chose no specific button.
 */
export type MenuButton = ReadonlySnapshot<
  ControlOperationResult<typeof getPrivateChatMenuButtonContract>['menu_button']
>;

/** The notification an account's client shows for another participant's message. */
export type Notification = ReadonlySnapshot<
  z.output<typeof notificationsResponseSchema>['notifications'][number]
>;

/** What a bot shows it is doing in a chat, by the Bot API's lowercase action name. */
export type ChatAction = ReadonlySnapshot<
  z.output<typeof chatActionsResponseSchema>['chat_actions'][number]
>;

/** The draft of a message a bot is generating, as the account's client shows it. */
export type MessageDraft = NonNullable<
  ReadonlySnapshot<ControlOperationResult<typeof getPrivateMessageDraftContract>['message_draft']>
>;

/** The commands one bot of a supergroup suggests to an account. */
export type SupergroupBotCommands = ReadonlySnapshot<
  ControlOperationResult<typeof getSupergroupBotCommandsContract>['bot_commands'][number]
>;

/** A callback button press by an account, with the bot's answer once it has answered. */
export type CallbackQuery = ReadonlySnapshot<
  ControlOperationResult<typeof getCallbackQueryContract>['callback_query']
>;

/** Whether the bot can still answer a callback query, and if not, why. */
export type CallbackQueryStatus = CallbackQuery['status'];

/** The bot's answer to a callback query. */
export type CallbackQueryAnswer = NonNullable<CallbackQuery['answer']>;

/** The invoice to check out, by its message in the account's private chat with the bot. */
export type SubmitCheckoutInput = ReadonlySnapshot<
  ControlOperationRequest<typeof submitCheckoutContract>['body']
>;

/**
 * An account's checkout of an invoice a bot sent, with the invoice as the account confirmed it and
 * the bot's answer once given.
 */
export type CheckoutAttempt = ReadonlySnapshot<
  ControlOperationResult<typeof getCheckoutAttemptContract>['checkout_attempt']
>;

/**
 * Where a checkout attempt is in its life: `pending` until the bot answers, then `approved` or
 * `refused`; `completed` once paid, or `abandoned` or `expired` once ended by a control.
 */
export type CheckoutAttemptStatus = CheckoutAttempt['status'];

/**
 * The payment of a completed checkout attempt: the ID of its `successful_payment` receipt in the
 * private chat, and the charge's identifiers, which the emulator makes up in a format of its own.
 */
export type CheckoutPayment = CheckoutAttemptIn<'completed'>['payment'];

/** A checkout attempt in the given status, as an operation that leaves it so returns it. */
export type CheckoutAttemptIn<Status extends CheckoutAttemptStatus> =
  & CheckoutAttempt
  & { readonly status: Status };

/** An inline query an account types in a chat, for the inline bot whose username precedes it. */
export type SendInlineQueryInput = ReadonlySnapshot<
  ControlOperationRequest<typeof sendInlineQueryContract>['body']
>;

/** A point on Earth an account shares. */
export interface LocationInput {
  /** From -90 to 90 degrees. */
  readonly latitude: number;
  /** From -180 to 180 degrees. */
  readonly longitude: number;
  /** The radius of uncertainty, from 0 to 1500 meters; omitted or 0 when unknown. */
  readonly horizontal_accuracy?: number;
}

/** An inline query an account sent, with the bot's answer once it has answered. */
export type InlineQuery = ReadonlySnapshot<
  ControlOperationResult<typeof getInlineQueryContract>['inline_query']
>;

/** Whether the bot has answered an inline query. */
export type InlineQueryStatus = InlineQuery['status'];

/** The bot's answer to an inline query. */
export type InlineQueryAnswer = NonNullable<InlineQuery['answer']>;

/** A result of an answer as the account's client lists it. */
export type InlineQueryResultListing = InlineQueryAnswer['results'][number];

/** The button the account's client shows above the results. */
export type InlineQueryResultsButton = NonNullable<InlineQueryAnswer['button']>;

export interface ChooseInlineQueryResultInput {
  readonly inline_query_id: string;
  /** The identifier of a result of the bot's answer. */
  readonly result_id: string;
}

/**
 * A virtual Telegram account's client. Each action resolves to its result, which its description
 * says it returns, with the action's receipt; an action without a result resolves to its receipt.
 * Reads resolve to what they read.
 */
export interface VirtualAccountClient extends VirtualAccountProfile {
  /**
   * Sends a message as this virtual Telegram account, to a bot or to a supergroup this account is
   * a member of. In a supergroup, bots in privacy mode receive only commands, replies to their
   * messages, and mentions of them.
   */
  sendMessage<Target extends MessageTarget>(
    input: AccountSendMessageInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends a photo, with an optional caption, as this account, as `sendMessage` sends text. The
   * photo is a test fixture: the emulator reads the image's dimensions and rejects content that is
   * not an image, but applies none of Telegram's photo upload limits.
   */
  sendPhoto<Target extends MessageTarget>(
    input: AccountSendPhotoInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /** Sends a file as a document, with an optional caption, as `sendMessage` sends text. */
  sendDocument<Target extends MessageTarget>(
    input: AccountSendDocumentInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends a video, with an optional caption, as `sendMessage` sends text. Its duration and
   * dimensions are those the input defines; the emulator never reads the content.
   */
  sendVideo<Target extends MessageTarget>(
    input: AccountSendVideoInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends a voice note, with an optional caption, as `sendMessage` sends text. Its duration is
   * the one the input defines; the emulator never reads the content.
   */
  sendVoice<Target extends MessageTarget>(
    input: AccountSendVoiceInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends an audio file, such as a music track, with an optional caption, as `sendMessage` sends
   * text. Its duration, performer and title are those the input defines; the emulator never reads
   * the content or its tags.
   */
  sendAudio<Target extends MessageTarget>(
    input: AccountSendAudioInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends a regular static sticker, as `sendMessage` sends text, which bots receive with a
   * `file_id` of their own and can resend with `sendSticker`. Fails with `file_empty` for empty
   * content, and with `sticker_invalid` for content that is not a WebP image whose dimensions the
   * emulator reads.
   */
  sendSticker<Target extends MessageTarget>(
    input: AccountSendStickerInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends a contact the account writes, as `sendMessage` sends text. Telegram cleans its texts,
   * as it cleans names, and shows no user for it.
   */
  sendContact<Target extends MessageTarget>(
    input: AccountSendContactInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Shares the account's own contact, as `sendMessage` sends text: its phone number and profile
   * name, with the account as the contact's user. Fails for an account created without a phone
   * number.
   */
  shareOwnContact<Target extends MessageTarget>(
    input: AccountShareOwnContactInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Shares a static location, as `sendMessage` sends text. Telegram keeps its accuracy in whole
   * meters, rounded up.
   */
  sendLocation<Target extends MessageTarget>(
    input: AccountSendLocationInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Creates a poll that this account owns, as `sendMessage` sends text; a supergroup needs the
   * `can_send_polls` permission. Its question and options are checked as Telegram checks them.
   * Bots see the message, but receive no `poll` or `poll_answer` updates about the poll, which
   * only a bot's own polls send it.
   */
  sendPoll<Target extends MessageTarget>(
    input: AccountSendPollInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Sends photos and videos, documents, or audio files, as an album, as `sendPhoto`, `sendVideo`,
   * `sendDocument` and `sendAudio` send one, and returns the album's messages in order, which share a
   * `media_group_id`. The chat's bots receive each message as a separate update, in the album's
   * order.
   */
  sendMediaGroup<Target extends MessageTarget>(
    input: AccountSendMediaGroupInput<Target>,
  ): Promise<ActionOutcome<readonly MessageIn<Target>[]>>;
  /**
   * Forwards a message of one of this account's chats to a chat it can write to, as the account's
   * message, which shows who first sent it. The chat's bots receive it as `sendMessage` describes.
   * Messages protected from forwarding and service messages cannot be forwarded.
   */
  forwardMessage<Target extends MessageTarget>(
    input: AccountForwardMessageInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Edits the text of a message this account sent, which sends the chat's bots an
   * `edited_message` update as they received the message. Returns the edited message.
   */
  editMessage<Target extends MessageTarget>(
    input: AccountEditMessageInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Edits the caption of a photo, document, video, voice note, or audio file this account sent, as
   * `editMessage` edits text.
   */
  editMessageCaption<Target extends MessageTarget>(
    input: AccountEditMessageCaptionInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Deletes a message for every participant of the chat, as Telegram's clients do; the chat's
   * bots receive no update for it. In a private chat, the account deletes either participant's
   * messages. In a supergroup, it deletes its own messages, and any message as the owner or as an
   * administrator with the `can_delete_messages` right.
   */
  deleteMessage(input: AccountDeleteMessageInput): Promise<ActionReceipt>;
  /** Creates a supergroup that this account owns. */
  createSupergroup(input: CreateSupergroupInput): Promise<ActionOutcome<Supergroup>>;
  /**
   * Adds an account or a bot to a supergroup this account owns, which a `new_chat_members`
   * service message records. An added bot first receives a `my_chat_member` update. Adding a
   * removed member lifts its ban; adding a member again has no effect.
   */
  addChatMember(input: AddChatMemberInput): Promise<ActionReceipt>;
  /**
   * Removes an account or a bot from a supergroup this account owns, which bans it until it is
   * added again, and which a `left_chat_member` service message records. A removed bot receives a
   * `my_chat_member` update showing it as `kicked` and the service message, and its later
   * requests there fail with `403 Forbidden: bot was kicked from the supergroup chat`. Removing a
   * non-member has no effect.
   */
  removeChatMember(input: RemoveChatMemberInput): Promise<ActionReceipt>;
  /**
   * Leaves a supergroup, which a `left_chat_member` service message records. The owner cannot
   * leave. Leaving a supergroup this account is not a member of has no effect.
   */
  leaveChat(input: LeaveChatInput): Promise<ActionReceipt>;
  /**
   * Joins a public supergroup by itself, addressed by its chat ID, as Telegram's clients join one
   * they find by its username, which a `new_chat_members` service message from this account
   * records.
   * Administrator bots receive a `chat_member` update. A private supergroup, or one that banned
   * this account, refuses it; joining a supergroup this account is a member of has no effect.
   */
  joinChat(input: JoinChatInput): Promise<ActionReceipt>;
  /**
   * Joins the supergroup an invite link leads to, which a `new_chat_members` service message from
   * this account records. Administrator bots receive a `chat_member` update with the link, whole
   * only for the bot that created it. The link must not have expired, and its member limit must
   * leave a place; this account must be neither a member nor banned. A link that creates join
   * requests sends this account's request instead, which administrator bots with
   * `can_invite_users` receive as a `chat_join_request` update; this account stays outside until
   * one of them approves the request, and using such a link again while it is pending fails.
   */
  joinChatByInviteLink(input: JoinChatByInviteLinkInput): Promise<ActionOutcome<ChatJoin>>;
  /**
   * Returns the invite links of a supergroup this account owns, in the order bots created them,
   * with how many members joined through each and still are.
   */
  getChatInviteLinks(input: AccountChatInviteLinksInput): Promise<readonly SupergroupInviteLink[]>;
  /**
   * Returns the pending requests to join a supergroup this account owns, in the order they were
   * sent. A request ends when an administrator bot or account approves or declines it, or when its
   * account joins another way or is banned.
   */
  getChatJoinRequests(input: AccountChatJoinRequestsInput): Promise<readonly ChatJoinRequest[]>;
  /**
   * Approves a pending request to join a supergroup, whichever bot created the link it was sent
   * through. This account must own the supergroup, or be an administrator holding
   * `can_invite_users` when it decides. The requester joins, restricted if it was, through the
   * request's link, which a `new_chat_members` service message from the requester records;
   * administrator bots receive the change from this account as a `chat_member` update with the
   * link. The request ends, and with it the bots' permission to write to the requester under it.
   * A request is decided once: deciding it again, or after a bot or another account did, fails
   * with an `EmulationClientError` whose `status` is `409` once the requester is a member, or
   * `404` once it has no pending request.
   */
  approveChatJoinRequest(input: AccountChatJoinRequestDecisionInput): Promise<ActionReceipt>;
  /**
   * Declines a pending request to join a supergroup, as `approveChatJoinRequest` decides it: the
   * requester stays outside, which no update reports, and may request again.
   */
  declineChatJoinRequest(input: AccountChatJoinRequestDecisionInput): Promise<ActionReceipt>;
  /**
   * Promotes a member of a supergroup to administrator with the given rights, which must include
   * at least one, or replaces an administrator's rights. This account must own the supergroup, or
   * be an administrator with `can_promote_members` that holds every right it grants; it changes
   * only administrators it may edit, as `can_be_edited` shows, and becomes their promoter. A
   * promoted bot receives a `my_chat_member` update from this account showing it as
   * `administrator`, receives every message of the supergroup, and uses its rights:
   * `can_delete_messages` lets it delete any message there, and `can_restrict_members` lets it
   * ban, unban, and restrict members. A refused promotion changes nothing.
   */
  promoteChatMember(input: PromoteChatMemberInput): Promise<ActionReceipt>;
  /**
   * Returns the owner, then the administrators in the order they joined, of a supergroup this
   * account is a member of, with who promoted each administrator and whether this account may edit
   * it, as bots see `can_be_edited`.
   */
  getChatAdministrators(
    input: AccountChatAdministratorsInput,
  ): Promise<readonly SupergroupAdministrator[]>;
  /**
   * Demotes an administrator of a supergroup to a member: one this account may edit, as
   * `can_be_edited` shows. A demoted bot receives a `my_chat_member` update from this account
   * showing it as `member`. Demoting a member that is no administrator has no effect.
   */
  demoteChatMember(input: DemoteChatMemberInput): Promise<ActionReceipt>;
  /**
   * Restricts what an account or a bot may do in a supergroup, member or not, as
   * `restrictChatMember` does for an administrator bot. This account must own the supergroup or
   * hold `can_restrict_members`, and restricts only administrators it promoted, directly or
   * indirectly; keeping an administrator every permission demotes it, which needs
   * `can_promote_members` instead. A restricted member that leaves stays restricted, and joins
   * again with its restriction; a restricted administrator loses its rights. Administrator bots
   * receive the change from this account as a `chat_member` update, and a restricted bot as
   * `my_chat_member`. Its sends that its permissions, or the supergroup's default permissions,
   * withhold fail with Telegram's errors, such as `Bad Request: not enough rights to send photos
   * to the chat`.
   */
  restrictChatMember(input: RestrictChatMemberInput): Promise<ActionReceipt>;
  /**
   * Lifts the restriction of a user of a supergroup, which leaves a member a plain member; this
   * account must own the supergroup or hold `can_restrict_members`. Lifting no restriction has no
   * effect.
   */
  liftChatMemberRestriction(input: LiftChatMemberRestrictionInput): Promise<ActionReceipt>;
  /**
   * Changes what the members of a supergroup may do by default, as `setChatPermissions` does for
   * an administrator bot; this account must own the supergroup or hold `can_restrict_members`.
   * Members, bots included, are then refused what the defaults withhold, while the owner and
   * administrators are exempt. Bots see the defaults as `permissions` in `getChat`.
   */
  setChatPermissions(input: SetChatPermissionsInput): Promise<ActionReceipt>;
  /**
   * Sets this account's own custom title in a supergroup it owns, or an administrator's, which
   * bots see as `custom_title` in its chat member. An administrator keeps its title when its
   * rights change, and loses it when demoted.
   */
  setCustomTitle(input: SetCustomTitleInput): Promise<ActionReceipt>;
  /**
   * Protects all content of a supergroup this account owns from forwarding and saving, as
   * Telegram's "Restrict saving content" setting does, or lifts that protection with
   * `hasProtectedContent: false`. Every message of the supergroup then shows
   * `has_protected_content`, and only bots can copy them.
   */
  setContentProtection(input: SetContentProtectionInput): Promise<ActionReceipt>;
  /**
   * Changes the title of a supergroup this account is a member of, which Telegram cleans. Bots of
   * the supergroup receive a service message with `new_chat_title`; a title the supergroup has
   * changes nothing.
   */
  changeSupergroupTitle(input: ChangeSupergroupTitleInput): Promise<ActionReceipt>;
  /**
   * Changes the description of a supergroup this account is a member of, which Telegram cleans;
   * no service message records it. Telegram refuses the description the supergroup has.
   */
  changeSupergroupDescription(input: ChangeSupergroupDescriptionInput): Promise<ActionReceipt>;
  /**
   * Blocks a bot, which Telegram calls stopping it. The bot receives a `my_chat_member` update
   * showing it as `kicked`, its messages to this account fail with `403 Forbidden: bot was
   * blocked by the user`, and this account cannot write to it until it unblocks the bot. Blocking
   * a blocked bot has no effect.
   */
  blockBot(input: BotBlockInput): Promise<ActionReceipt>;
  /**
   * Unblocks a bot, which receives a `my_chat_member` update showing it as a `member` again.
   * Unblocking a bot that is not blocked has no effect.
   */
  unblockBot(input: BotBlockInput): Promise<ActionReceipt>;
  /**
   * Returns the messages of a private conversation or of a supergroup this account is a member
   * of, whoever wrote them, oldest first.
   */
  getMessages<Target extends MessageTarget>(
    input: AccountMessageHistoryInput<Target>,
  ): Promise<readonly MessageIn<Target>[]>;
  /**
   * Pins a message of this account's private chat with a bot, or of a supergroup it is a member
   * of; a chat pins any number of messages, and `getChat` shows a bot the newest one. Either
   * participant of a private chat pins any of its messages; in a supergroup, this account needs
   * the `can_pin_messages` permission, which the owner holds, an administrator holds with that
   * right, and the default permissions grant other members unless withheld, except in a public
   * supergroup, which ignores them for pins. Service messages cannot be pinned, and pinning a
   * pinned message fails, as Telegram refuses it. The pin is recorded as this account's service
   * message with `pinned_message`, which the chat's bots receive.
   */
  pinMessage(input: AccountPinMessageInput): Promise<ActionReceipt>;
  /**
   * Unpins a pinned message, with the permission `pinMessage` needs; no service message records
   * it. Unpinning a message that is not pinned fails, as Telegram refuses it.
   */
  unpinMessage(input: AccountPinMessageInput): Promise<ActionReceipt>;
  /**
   * Returns the pinned messages of a private conversation or of a supergroup this account is a
   * member of, newest first by sending date. Deleting a message unpins it.
   */
  getPinnedMessages<Target extends MessageTarget>(
    input: AccountPinnedMessagesInput<Target>,
  ): Promise<readonly MessageIn<Target>[]>;
  /**
   * Returns the chat actions, such as typing, that this account's client shows in its private
   * chat with a bot or in a supergroup it is a member of, in the order the bots last sent them. A
   * bot's action shows until the bot cancels it or sends a message to the chat, and never expires
   * as time passes: see `expireChatAction`.
   */
  getChatActions(input: AccountChatActionsInput): Promise<readonly ChatAction[]>;
  /**
   * Stops showing a bot's chat action in this account's private chat with the bot, or one bot's
   * action in a supergroup this account is a member of, as Telegram's clients do 5.5 seconds after
   * the bot last sent it. In a supergroup the action ends for every member, as the timeout ends it
   * on every member's client, and other bots' actions stay. The bot is not told, and its next
   * action shows again. Fails when the bot shows no action.
   */
  expireChatAction(input: ExpireChatActionInput): Promise<ActionReceipt>;
  /**
   * Returns the draft of a message the bot is generating, which this account's client shows in
   * its private chat with the bot, or `null` for none. A `sendMessageDraft` with the shown draft's
   * ID changes it and one with another ID replaces it; any message from the bot removes it. Drafts
   * are never part of the chat's messages, and never expire as time passes: see
   * `expireMessageDraft`.
   */
  getMessageDraft(input: AccountMessageDraftInput): Promise<MessageDraft | null>;
  /**
   * Removes the draft this account's client shows in its private chat with a bot, as Telegram's
   * clients remove one 30 seconds after the bot's last write, or a stopped draft kept with
   * `keep_on_stop` after a short time. The bot is not told, and a later write shows a draft again.
   * With `draft_id`, fails unless the client shows that draft; fails when it shows none.
   */
  expireMessageDraft(input: ShownMessageDraftInput): Promise<ActionReceipt>;
  /**
   * Presses the Stop button of the draft this account's client shows in its private chat with a
   * bot, which sends the bot a `stopped_message_generation` update naming the draft. The draft
   * disappears, unless the bot kept it with `keep_on_stop`, which shows it without a Stop button
   * until it expires or the bot sends a message. Stopping the generation is the bot's: a later
   * write shows a draft again. With `draft_id`, fails unless the client shows that draft; fails
   * when it shows none, shows no Stop button, or was already stopped.
   */
  stopMessageDraft(input: ShownMessageDraftInput): Promise<ActionReceipt>;
  /**
   * Returns the notifications this account's client shows for the messages other participants
   * sent to its private chat with a bot or to a supergroup it is a member of, oldest first. A
   * notification is silent when a bot sent its message with `disable_notification`.
   */
  getNotifications(input: AccountNotificationsInput): Promise<readonly Notification[]>;
  /**
   * Presses a callback button on a bot's message, in a private chat or a supergroup, which sends
   * the bot a callback query. The bot answers asynchronously; read the answer with
   * `getCallbackQuery`.
   */
  pressCallbackButton(input: PressCallbackButtonInput): Promise<ActionOutcome<CallbackQuery>>;
  /**
   * Presses the callback button a selector picks on a message as the account's history shows it
   * now, as `pressCallbackButton` presses it by its callback data. Throws a `ButtonSelectionError`
   * listing the candidates unless exactly one button matches and it is a callback button.
   */
  pressButton(input: PressButtonInput): Promise<ActionOutcome<CallbackQuery>>;
  /** Returns a callback query this account created, with the bot's answer once given. */
  getCallbackQuery(callbackQueryId: string): Promise<CallbackQuery>;
  /**
   * Confirms the checkout of an invoice a bot sent to this account's private chat, as the final
   * confirmation of the payment form does, which starts a pending attempt and sends the bot a
   * `pre_checkout_query` update. The payment's details all come from the invoice. The bot answers
   * asynchronously; read the answer with `getCheckoutAttempt`. Fails once the invoice is paid,
   * while it has a pending or approved attempt, and while this account blocks the bot.
   */
  submitCheckout(input: SubmitCheckoutInput): Promise<ActionOutcome<CheckoutAttemptIn<'pending'>>>;
  /**
   * Returns a checkout attempt this account made, with the bot's answer once given: its approval,
   * or its refusal with the bot's `error_message`; and, once completed, its `payment`.
   */
  getCheckoutAttempt(checkoutAttemptId: string): Promise<CheckoutAttempt>;
  /**
   * Completes an approved checkout attempt of this account, as paying its invoice does: the
   * invoice is paid for good, and the bot receives this account's `successful_payment` service
   * message in a `message` update. Fails for an attempt that is not approved, once the invoice
   * message is deleted, and while this account blocks the bot; the attempt then stays approved.
   */
  completeCheckoutAttempt(
    checkoutAttemptId: string,
  ): Promise<ActionOutcome<CheckoutAttemptIn<'completed'>>>;
  /**
   * Abandons a pending or approved checkout attempt of this account, as closing the payment form
   * does. The bot is not told, and its later answer fails. The invoice can then be checked out
   * again, with a new pre-checkout query.
   */
  abandonCheckoutAttempt(
    checkoutAttemptId: string,
  ): Promise<ActionOutcome<CheckoutAttemptIn<'abandoned'>>>;
  /**
   * Expires a pending checkout attempt of this account, as the passing of the bot's time to answer
   * would; the emulator expires no checkout by time. The bot is not told, and its later answer
   * fails. The invoice can then be checked out again, with a new pre-checkout query.
   */
  expireCheckoutAttempt(
    checkoutAttemptId: string,
  ): Promise<ActionOutcome<CheckoutAttemptIn<'expired'>>>;
  /**
   * Votes in the poll a message of a private chat or a supergroup shows, choosing options by
   * position, or changes this account's answer, as the poll allows. Choosing the options already
   * chosen changes nothing. A forward shows the same poll as the message it repeats, so a vote
   * through either counts once.
   */
  answerPoll<Target extends MessageTarget>(
    input: AnswerPollInput<Target>,
  ): Promise<ActionOutcome<AccountPollAnswer<Target>>>;
  /** Returns this account's answer to the poll a message shows, with the message. */
  getPollAnswer<Target extends MessageTarget>(
    input: AccountPollMessageInput<Target>,
  ): Promise<AccountPollAnswer<Target>>;
  /**
   * Retracts this account's answer to the poll a message shows, which only a poll that allows
   * revoting accepts. Retracting without an answer changes nothing.
   */
  retractPollAnswer(input: AccountPollMessageInput): Promise<ActionReceipt>;
  /**
   * Stops the poll this account sent in a message, which then keeps its votes and accepts no more
   * answers, and returns the message. Fails for a poll another account or bot sent, for a forward
   * of the poll, and for a poll that is already closed.
   */
  stopPoll<Target extends MessageTarget>(
    input: AccountPollMessageInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
  /**
   * Reacts to a content message of a supergroup, or changes this account's reaction, with one
   * ordinary emoji. The supergroup's administrator bots whose `allowed_updates` include
   * `message_reaction` receive a `message_reaction` update with the old and new reactions.
   * Choosing the reaction already chosen changes nothing. A message of an album takes the reaction
   * on the album's first message that is not deleted.
   */
  setMessageReaction(input: SetMessageReactionInput): Promise<ActionOutcome<MessageReactions>>;
  /** Returns the reactions to a supergroup message, the bots' included. */
  getMessageReactions(input: AccountReactionMessageInput): Promise<MessageReactions>;
  /**
   * Removes this account's reaction to a supergroup message, which the administrator bots that
   * subscribe to `message_reaction` observe as for a change. Removing without a reaction changes
   * nothing.
   */
  removeMessageReaction(input: AccountReactionMessageInput): Promise<ActionReceipt>;
  /**
   * Types an inline query for a bot with inline mode turned on, in a chat this account can write
   * to, which sends the bot an `inline_query` update. The bot answers asynchronously; read the
   * answer with `getInlineQuery`.
   */
  sendInlineQuery(input: SendInlineQueryInput): Promise<ActionOutcome<InlineQuery>>;
  /** Returns an inline query this account sent, with the bot's answer once given. */
  getInlineQuery(inlineQueryId: string): Promise<InlineQuery>;
  /**
   * Sends a result of the bot's answer to the chat where the query was typed, as this account's
   * message with `via_bot`. The chat's bots receive it as any message of this account, and a bot
   * with inline feedback receives a `chosen_inline_result` update. Presses of the message's
   * callback buttons reach the inline bot, which edits the message by its `inline_message_id`.
   * Media the result names by URL and sends without `input_message_content` is downloaded from the
   * session's web resources each time it is sent. Sending fails with status 502 when no resource
   * serves the media, and with status 422 when the resource serves media that is not of the
   * result's kind.
   */
  chooseInlineQueryResult(
    input: ChooseInlineQueryResultInput,
  ): Promise<ActionOutcome<PrivateMessage | SupergroupMessage>>;
  /**
   * Returns the commands this account's client suggests in its private chat with a bot: the
   * bot's list for the chat, for all private chats, or by default, in the account's language if
   * the bot has one.
   */
  getBotCommands(input: AccountBotCommandsInput): Promise<readonly BotCommand[]>;
  /**
   * Returns the menu button this account's client shows in its private chat with a bot: the
   * bot's button for this account, or else for all its private chats.
   */
  getMenuButton(input: AccountMenuButtonInput): Promise<MenuButton>;
  /**
   * Returns the commands this account's client suggests in a supergroup it is a member of, for
   * each bot of the supergroup that has any: the bot's list for the account as a member, for the
   * supergroup's administrators, for the supergroup, for all groups' administrators, for all
   * groups, or by default, where administrator lists apply only to administrators, in the
   * account's language if the bot has one.
   */
  getSupergroupBotCommands(
    input: AccountSupergroupBotCommandsInput,
  ): Promise<readonly SupergroupBotCommands[]>;
  /**
   * Returns the reply keyboard or forced reply this account's client shows in its private chat
   * with a bot or in a supergroup it is a member of, or `null` when it shows its usual input. In a
   * supergroup, a bot's selective markup reaches only the members its message mentions and the
   * sender of the message it replies to.
   */
  getReplyInterface(input: AccountReplyInterfaceInput): Promise<ReplyInterface | null>;
  /**
   * Presses a button of the reply keyboard the chat shows, which sends the button's text as this
   * account's message; in a supergroup, the message replies to the keyboard's message, as
   * Telegram's clients send it. A `request_contact` button, which only private chats show, shares
   * the account's own contact instead, in reply to the keyboard's message, and fails for an
   * account created without a phone number; a `request_location` button likewise shares the
   * location the input reports, which it requires and no other button takes. A `request_users` or
   * `request_chat` button shares the `shared_user_ids` or `shared_chat_id` the input chooses,
   * which it requires and no other button takes, as a `users_shared` or `chat_shared` service
   * message that replies to nothing. A `request_poll` button sends the `poll` the input creates,
   * which it requires and no other button takes, as `sendPoll` sends one, without a reply; the
   * poll must be of the type the button requests, if any. A `web_app` button sends the
   * `web_app_data` the input gives, which it requires and no other button takes, as a
   * `web_app_data` service message with the button's text that replies to nothing. Fails when the
   * chat shows no keyboard with such a button, for a choice the request's criteria refuse, or for
   * data a Web App cannot send.
   */
  pressReplyKeyboardButton<Target extends MessageTarget>(
    input: PressReplyKeyboardButtonInput<Target>,
  ): Promise<ActionOutcome<MessageIn<Target>>>;
}

export interface AccountChatActionsInput {
  readonly chat: MessageTarget;
}

/** The chat action a test expires: the bot's in a private chat, or one bot's in a supergroup. */
export type ExpireChatActionInput =
  | { readonly chat: PrivateMessageTarget; readonly botId?: never }
  | { readonly chat: SupergroupMessageTarget; readonly botId: number };

export interface AccountNotificationsInput {
  readonly chat: MessageTarget;
}

export interface AccountMessageDraftInput {
  readonly chat: PrivateMessageTarget;
}

/** The draft an action applies to: the one a private chat shows. */
export type ShownMessageDraftInput =
  & { readonly chat: PrivateMessageTarget }
  & Readonly<NonNullable<ControlOperationRequest<typeof stopPrivateMessageDraftContract>['body']>>;

export interface AccountBotCommandsInput {
  readonly chat: PrivateMessageTarget;
}

export interface AccountMenuButtonInput {
  readonly chat: PrivateMessageTarget;
}

export interface AccountSupergroupBotCommandsInput {
  readonly chat: SupergroupMessageTarget;
}

export interface CreatedVirtualAccount {
  readonly account: VirtualAccountClient;
}

export type BotActivityKind = BotActivityEntry['kind'];

/**
 * A bot's call of a Bot API method, whether it ran, failed, or is not implemented. `getUpdates`
 * calls are not recorded; the updates they deliver and confirm are.
 */
export type BotApiCallEntry = ReadonlySnapshot<z.output<typeof botApiCallEntrySchema>>;

/** A file a call uploaded, described without its content. */
export type UploadedFileDescription = ReadonlySnapshot<BotApiCallEntry['uploaded_files'][number]>;

/** The Bot API answer a bot received to a call. */
export type BotApiCallAnswer = ReadonlySnapshot<BotApiCallEntry['answer']>;

/**
 * An update handed to a bot, in a `getUpdates` answer or in a request to its webhook; an update
 * handed over again is recorded each time.
 */
export type UpdateDeliveredEntry = ReadonlySnapshot<z.output<typeof updateDeliveredEntrySchema>>;

/** A Bot API update, such as grammY's `Update` describes. */
export type BotApiUpdate = ReadonlySnapshot<UpdateDeliveredEntry['update']>;

/**
 * An update the bot confirmed: by a `getUpdates` offset beyond it, or by its webhook's successful
 * answer to it, after any method the answer names has run.
 */
export type UpdateConfirmedEntry = ReadonlySnapshot<z.output<typeof updateConfirmedEntrySchema>>;

/**
 * A failed attempt to deliver an update to a webhook, which leaves the update pending until the
 * attempt's retry is released.
 */
export type WebhookAttemptFailedEntry = ReadonlySnapshot<
  z.output<typeof webhookAttemptFailedEntrySchema>
>;

/**
 * An entry of a session's bot activity log. Entries are positioned in the order the emulator
 * decided each outcome, which agrees with every order a bot enforces.
 */
export type BotActivityEntry =
  | BotApiCallEntry
  | UpdateDeliveredEntry
  | UpdateConfirmedEntry
  | WebhookAttemptFailedEntry;

/** A position in the bot activity log, or an entry, which stands at its position. */
export type BotActivityPosition = number | { readonly position: number };

/**
 * The observation watermark a successful control action answers with: the session the action
 * acted in, and the position of that session's bot activity log where the action executed, before
 * it changed anything. A wait `after` a receipt never misses an entry the action caused. The
 * receipt is only a lower bound: activity the action did not cause, such as another bot's calls,
 * may follow it too.
 */
export interface ActionReceipt {
  readonly sessionId: string;
  /** The head of the session's log before the action; 0 for a session it created. */
  readonly activityPosition: number;
}

/** What an action that answers with a value resolves to: the value, and the action's receipt. */
export interface ActionOutcome<Result> {
  readonly result: Result;
  readonly receipt: ActionReceipt;
}

/**
 * Which entries to look for, which the server applies; an entry must satisfy every criterion
 * given. Criteria that only calls have, `method`, `ok` and `parameters`, match no update entry, and
 * criteria that only updates have, `user_id` and `update_id`, match no call.
 */
export interface BotActivityCriteria {
  readonly bot_id?: number;
  readonly kind?: BotActivityKind;
  /** A method name, compared without regard to case; an older name finds its calls too. */
  readonly method?: string;
  readonly chat_id?: number;
  readonly user_id?: number;
  /**
   * The ID of the update delivered, confirmed, or failed to be delivered. Each bot numbers its
   * updates independently, so an ID names one update only together with `bot_id`.
   */
  readonly update_id?: number;
  /** Whether the call's answer was successful. */
  readonly ok?: boolean;
  /**
   * Parameter text the call must have sent, by parameter name, compared exactly. An empty map
   * still matches only calls. Text that happens to be JSON is compared as text; use
   * `parameters_json` to compare JSON by its structure.
   */
  readonly parameters?: Readonly<Record<string, string>>;
  /**
   * Patterns, by parameter name, that the JSON the call sent in each parameter must match, such
   * as `{ reply_parameters: { message_id } }`. A parameter whose text is not JSON matches no
   * pattern. Within a pattern:
   *
   * - a string, number or boolean matches the same value of the same type, so `5` matches neither
   *   `'5'` nor `true`. The emulator compares numbers by the exact decimal value their JSON text
   *   spells, and the client writes a number as `JSON.stringify` does, the shortest spelling that
   *   reads back as the same JavaScript number, so `0.1` is sent as `0.1` and matches `0.10`. An
   *   integer beyond `Number.MAX_SAFE_INTEGER` cannot be written exactly from JavaScript, so match
   *   such a parameter by its text in `parameters`;
   * - `null` matches only `null`, not a missing member;
   * - an object matches an object that has every member the pattern names, with a matching value,
   *   whatever other members it has and in whatever order, so no pattern requires a member to be
   *   missing;
   * - an array matches an array of the same length whose elements match the pattern's, in order.
   *
   * An empty map still matches only calls. A read refuses with a `TypeError` patterns that JSON
   * cannot carry unchanged, such as a `Date`, `NaN`, or an object with a `toJSON` method or a
   * getter.
   */
  readonly parameters_json?: Readonly<Record<string, JsonStructure>>;
}

/** A value JSON text can hold. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [member: string]: JsonValue };

/** A JSON object or array: the values a Bot API parameter holds as JSON text. */
export type JsonStructure = readonly JsonValue[] | { readonly [member: string]: JsonValue };

/** Criteria, and a predicate the client checks on the entries that satisfy them. */
export interface BotActivityFilter<Entry extends BotActivityEntry = BotActivityEntry>
  extends BotActivityCriteria {
  readonly where?: (entry: Entry) => boolean;
}

/**
 * A filter whose `where` predicate receives only the entries its criteria can match, such as a
 * `BotApiCallEntry` for criteria that name a `method`.
 *
 * The criteria are spelled as a mapped type so that TypeScript infers them from an object literal
 * whose `where` predicate leaves its parameter untyped; it infers nothing from a plain intersection
 * with such a literal. It infers them from one filter only, so a union of different filters needs
 * a declared type, such as `BotActivityCriteria`.
 */
export type BotActivityFilterFor<Criteria extends BotActivityCriteria> =
  & { readonly [Name in keyof Criteria]: Criteria[Name] }
  & BotActivityFilter<BotActivityEntryMatching<NoInfer<Criteria>>>;

/** The entries criteria can match, judged from the criteria they give. */
export type BotActivityEntryMatching<Criteria extends BotActivityCriteria> = Criteria extends
  { readonly kind: infer Kind extends BotActivityKind } ? Extract<BotActivityEntry, { kind: Kind }>
  : Criteria extends
    | { readonly method: string }
    | { readonly ok: boolean }
    | { readonly parameters: Readonly<Record<string, string>> }
    | { readonly parameters_json: Readonly<Record<string, JsonStructure>> } ? BotApiCallEntry
  : Criteria extends { readonly user_id: number } | { readonly update_id: number }
    ? UpdateDeliveredEntry | UpdateConfirmedEntry | WebhookAttemptFailedEntry
  : BotActivityEntry;

export interface BotActivityLogOptions {
  /** How long `waitFor` and `next` wait for a matching entry by default. Defaults to 5000. */
  readonly timeoutMs?: number;
}

export interface WaitForBotActivityOptions {
  /**
   * Only entries after this position match. A receipt stands for its position, and must be of the
   * log's session.
   */
  readonly after: BotActivityPosition | ActionReceipt;
  /** How long to wait for a matching entry; defaults to the log's timeout. */
  readonly timeoutMs?: number;
  /**
   * Cancels the wait when it aborts: its pending read is abandoned, and the wait rejects with the
   * signal's reason, as `fetch` does.
   */
  readonly signal?: AbortSignal;
}

export interface BotActivityRange {
  /**
   * Only entries after this position are checked. A receipt stands for its position, and must be
   * of the log's session.
   */
  readonly after: BotActivityPosition | ActionReceipt;
  /** Only entries before this position are checked; it must already be recorded. */
  readonly before: BotActivityPosition;
}

/**
 * A view of a session's bot activity log, whose base filter applies to every read in addition to
 * the filter each read gives.
 *
 * Positions are values, so any number of waits can start from the same position: waiting for B
 * after A and for C after A asserts that both follow A, whichever of them comes first.
 */
export interface BotActivityLog {
  /** The position of the latest entry; 0 while the log is empty. */
  position(): Promise<number>;
  /**
   * Returns the first matching entry after `after`, waiting for one to be recorded, and fails
   * with `BotActivityTimeoutError` when none is recorded in time.
   *
   * The wait's deadline is `timeoutMs` after the call. A read that holds for an entry is abandoned
   * if the emulator has not answered it, body included, by the deadline, and an answer received
   * later never counts. Reads of entries already recorded, those after a page that filled the read
   * limit up to the head it reported and the single read of a wait of 0 ms, may take one more
   * second. No read counts that settles after its cutoff: the deadline for a holding read, that
   * second later for the others. With a transport that does not block the event loop, a wait
   * therefore settles within `timeoutMs` plus that second, and sooner when `signal` aborts; a
   * transport that blocks the event loop delays the wait until it yields.
   */
  waitFor<const Criteria extends BotActivityCriteria>(
    filter: BotActivityFilterFor<Criteria>,
    options: WaitForBotActivityOptions,
  ): Promise<BotActivityEntryMatching<Criteria>>;
  /**
   * Checks that no entry between the positions matches, without waiting, and fails with
   * `UnexpectedBotActivityError` listing the entries that do.
   */
  assertNone<const Criteria extends BotActivityCriteria>(
    filter: BotActivityFilterFor<Criteria>,
    range: BotActivityRange,
  ): Promise<void>;
  /**
   * A cursor that starts after `after` and moves past each entry it finds. A receipt stands for
   * its position, and must be of the log's session.
   */
  cursor(options: { readonly after: BotActivityPosition | ActionReceipt }): BotActivityCursor;
}

/** A position that moves forward past each entry it finds; other cursors are unaffected. */
export interface BotActivityCursor {
  /** The position the next search starts after. */
  readonly position: number;
  /**
   * Waits for the first matching entry after the cursor, as `waitFor` does, and moves the cursor
   * to it. A wait that fails or is cancelled leaves the cursor where it was.
   */
  next<const Criteria extends BotActivityCriteria>(
    filter: BotActivityFilterFor<Criteria>,
    options?: Omit<WaitForBotActivityOptions, 'after'>,
  ): Promise<BotActivityEntryMatching<Criteria>>;
}

export type HttpMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

/** The part of a control request an input issue is in. */
export type ControlRequestIssueSource = typeof CONTROL_REQUEST_ISSUE_SOURCES[number];

/**
 * What is wrong with one input value of a control request: a body or JSON query parameter that is
 * not JSON (`invalid_json`), a value that is missing or of the wrong type (`invalid_type`), outside
 * its bounds (`too_small`, `too_big`), not of the required form (`invalid_format`), or not allowed
 * (`invalid_value`), a field or query parameter the operation does not take (`unknown_field`), a
 * repeated query parameter or a member a JSON query parameter's object names twice
 * (`duplicate_field`), or a value that matches none of the forms it may take
 * (`no_matching_variant`).
 */
export type ControlRequestIssueCode = typeof CONTROL_REQUEST_ISSUE_CODES[number];

/**
 * One problem with a control request's input: the part of the request it is in, the field names
 * and list indexes that lead to it from that part's root (a path or query parameter's name,
 * followed by the members and indexes within a query parameter that holds JSON), its stable code,
 * and an explanation for a person, which never repeats an input value.
 */
export interface ControlRequestIssue {
  readonly source: ControlRequestIssueSource;
  readonly path: readonly (string | number)[];
  readonly code: ControlRequestIssueCode;
  readonly message: string;
}

/** The body of a control request whose input breaks the operation's contract: its issues. */
export interface ControlValidationErrorBody {
  readonly reason: 'invalid_request';
  readonly issues: readonly [ControlRequestIssue, ...ControlRequestIssue[]];
}

/**
 * The body of any other refusal of a control request: only its stable `reason`, such as
 * `bot_blocked` or `session_not_found`.
 */
export interface ControlRefusalBody {
  readonly reason: ControlRefusalReason;
  readonly issues?: never;
}

/**
 * The JSON body with which the emulator refuses a control request, told apart by its `reason`:
 * only an `invalid_request` body has `issues`.
 */
export type ControlErrorBody = ControlValidationErrorBody | ControlRefusalBody;

export interface RequestDetails {
  readonly method: HttpMethod;
  readonly url: string;
}
