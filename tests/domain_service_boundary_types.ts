/**
 * Compile-time boundary invariants for domain services that serve multiple chat types or actors.
 *
 * Rather than mirroring every permitted failure reason, these checks forbid cross-chat-type
 * failure leakage and pin narrow success message types so accidental widening fails `deno task
 * check` without registering empty runtime tests.
 */
import type { AccountChatMessageReader } from '../src/services/domain/account_chat_message.ts';
import type { ChatActionService } from '../src/services/domain/chat_action.ts';
import type { MediaFileService } from '../src/services/domain/media_file.ts';
import type {
  BotDeletionResult,
  BotPrivateChatDeletionTypes,
  BotSupergroupDeletionTypes,
  MessageDeletionService,
} from '../src/services/domain/message_deletion.ts';
import type {
  BotCaptionEditResult,
  BotKeyboardEditResult,
  BotMediaEditResult,
  BotPollStopResult,
  BotPrivateChatEditTypes,
  BotSupergroupEditTypes,
  BotTextEditResult,
  MessageEditingService,
} from '../src/services/domain/message_editing.ts';
import type {
  AccountPrivateChatPinningTypes,
  AccountSupergroupPinningTypes,
  BotPrivateChatPinningTypes,
  BotSupergroupPinningTypes,
  ChatMessagesUnpinResult,
  MessagePinningService,
  MessagePinResult,
  MessageUnpinResult,
} from '../src/services/domain/message_pinning.ts';
import type {
  BotAlbumSendResult,
  BotMessageSendResult,
  BotPrivateChatSendingTypes,
  BotSelfChatSendingTypes,
  BotSupergroupSendingTypes,
  BotToBotPrivateChatSendingTypes,
  MessageSendingService,
} from '../src/services/domain/message_sending.ts';
import type { PollService } from '../src/services/domain/poll.ts';
import type { ReplyInterfaceService } from '../src/services/domain/reply_interface.ts';
import type {
  SharedChatFailureReason,
  SharedUsersFailureReason,
} from '../src/services/domain/requested_peer_sharing.ts';
import type { SharedChatAdministrationService } from '../src/services/domain/shared_chat_administration.ts';
import type { PrivateConversation, Supergroup } from '../src/types/virtual_chat.ts';
import type {
  BotToBotPrivateMessage,
  PrivateMessage,
  SupergroupMessage,
} from '../src/types/virtual_message.ts';
import type { ExpectTrue, IsExactly } from './support/type_conformance.ts';

/**
 * Evaluates to `false` if `Actual` is `never`, widens to `string`, or admits any literal in
 * `Forbidden` (using `Extract<Forbidden, Actual>` so a wide `string` cannot slip through).
 */
type Excludes<Actual, Forbidden> = [Actual] extends [never] ? false
  : [string] extends [Actual] ? false
  : [Extract<Forbidden, Actual>] extends [never] ? true
  : false;
type ReasonOf<Result> = Result extends { readonly reason: infer Reason } ? Reason : never;
type MethodResult<Service, Method extends keyof Service> = Service[Method] extends
  (...args: never[]) => infer Result ? Result : never;
type MethodReason<Service, Method extends keyof Service> = ReasonOf<MethodResult<Service, Method>>;
type SentMessageOf<Result> = Result extends { readonly sent: true; readonly message: infer Message }
  ? Message
  : Result extends { readonly sent: true; readonly messages: readonly (infer Message)[] } ? Message
  : never;
type EditedMessageOf<Result> = Result extends
  { readonly edited: true; readonly message: infer Message } ? Message : never;

type SupergroupOnlyAccessReason = 'chat_not_found' | 'bot_not_a_member' | 'bot_kicked';
type PrivateOnlyBotAccessReason = 'account_not_found' | 'conversation_not_started' | 'bot_blocked';

type _MessageSendingBoundaries = [
  // Cross-chat failure partitions.
  ExpectTrue<
    Excludes<
      ReasonOf<BotMessageSendResult<BotPrivateChatSendingTypes>>,
      | SupergroupOnlyAccessReason
      | 'message_effect_not_allowed_in_chat'
      | 'send_permission_missing'
      | 'button_type_invalid'
      | 'inline_bots_not_permitted'
    >
  >,
  ExpectTrue<
    Excludes<
      ReasonOf<BotMessageSendResult<BotSupergroupSendingTypes>>,
      | PrivateOnlyBotAccessReason
      | 'peer_bot_unknown'
      | 'bot_to_bot_communication_disabled'
      | 'bot_addresses_itself'
    >
  >,
  ExpectTrue<
    Excludes<
      ReasonOf<BotMessageSendResult<BotToBotPrivateChatSendingTypes>>,
      SupergroupOnlyAccessReason | 'bot_blocked' | 'bot_addresses_itself'
    >
  >,
  ExpectTrue<
    Excludes<
      ReasonOf<BotMessageSendResult<BotSelfChatSendingTypes>>,
      | SupergroupOnlyAccessReason
      | 'bot_blocked'
      | 'peer_bot_unknown'
      | 'bot_to_bot_communication_disabled'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessageSendingService, 'sendAccountPrivateChatMessage'>,
      'chat_not_found' | 'not_a_member' | 'send_permission_missing' | 'inline_bots_not_permitted'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessageSendingService, 'sendAccountSupergroupForward'>,
      'bot_blocked' | 'inline_bots_not_permitted'
    >
  >,
  // Narrow success message shapes.
  ExpectTrue<
    IsExactly<SentMessageOf<BotMessageSendResult<BotPrivateChatSendingTypes>>, PrivateMessage>
  >,
  ExpectTrue<
    IsExactly<SentMessageOf<BotAlbumSendResult<BotSupergroupSendingTypes>>, SupergroupMessage>
  >,
  ExpectTrue<
    IsExactly<
      SentMessageOf<MethodResult<MessageSendingService, 'sendChatMessage'>>,
      PrivateMessage | BotToBotPrivateMessage | SupergroupMessage
    >
  >,
  ExpectTrue<
    IsExactly<
      SentMessageOf<MethodResult<MessageSendingService, 'sendAccountPrivateChatForward'>>,
      PrivateMessage
    >
  >,
  ExpectTrue<
    IsExactly<
      SentMessageOf<MethodResult<MessageSendingService, 'sendAccountSupergroupInlineResult'>>,
      SupergroupMessage
    >
  >,
];

type PrivateEditReasons = ReasonOf<
  | BotKeyboardEditResult<BotPrivateChatEditTypes>
  | BotTextEditResult<BotPrivateChatEditTypes>
  | BotCaptionEditResult<BotPrivateChatEditTypes>
  | BotMediaEditResult<BotPrivateChatEditTypes>
  | BotPollStopResult<BotPrivateChatEditTypes>
>;
type SupergroupEditReasons = ReasonOf<
  | BotKeyboardEditResult<BotSupergroupEditTypes>
  | BotTextEditResult<BotSupergroupEditTypes>
  | BotCaptionEditResult<BotSupergroupEditTypes>
  | BotMediaEditResult<BotSupergroupEditTypes>
  | BotPollStopResult<BotSupergroupEditTypes>
>;
type InlineEditReasons = MethodReason<
  MessageEditingService,
  | 'editInlineMessageKeyboard'
  | 'editInlineMessageText'
  | 'editInlineMessageCaption'
  | 'editInlineMessageMedia'
>;

type _MessageEditingBoundaries = [
  ExpectTrue<
    Excludes<
      PrivateEditReasons,
      SupergroupOnlyAccessReason | 'send_permission_missing' | 'button_type_invalid'
    >
  >,
  ExpectTrue<
    Excludes<SupergroupEditReasons, PrivateOnlyBotAccessReason | 'invoice_editing_unsupported'>
  >,
  ExpectTrue<
    Excludes<
      InlineEditReasons,
      SupergroupOnlyAccessReason | PrivateOnlyBotAccessReason | 'send_permission_missing'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessageEditingService, 'editAccountPrivateChatMessage'>,
      'chat_not_found' | 'not_a_member'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessageEditingService, 'editAccountSupergroupMessage'>,
      'bot_not_found'
    >
  >,
  ExpectTrue<
    IsExactly<EditedMessageOf<BotTextEditResult<BotPrivateChatEditTypes>>, PrivateMessage>
  >,
  ExpectTrue<
    IsExactly<EditedMessageOf<BotTextEditResult<BotSupergroupEditTypes>>, SupergroupMessage>
  >,
  ExpectTrue<
    IsExactly<
      EditedMessageOf<MethodResult<MessageEditingService, 'editChatMessageText'>>,
      PrivateMessage | SupergroupMessage
    >
  >,
  ExpectTrue<
    IsExactly<
      EditedMessageOf<MethodResult<MessageEditingService, 'editAccountPrivateChatMessage'>>,
      PrivateMessage
    >
  >,
  ExpectTrue<
    IsExactly<
      EditedMessageOf<MethodResult<MessageEditingService, 'editAccountSupergroupMessage'>>,
      SupergroupMessage
    >
  >,
];

type _MessageDeletionBoundaries = [
  ExpectTrue<
    Excludes<
      ReasonOf<BotDeletionResult<BotPrivateChatDeletionTypes>>,
      SupergroupOnlyAccessReason | 'message_not_deletable'
    >
  >,
  ExpectTrue<
    Excludes<
      ReasonOf<BotDeletionResult<BotSupergroupDeletionTypes>>,
      PrivateOnlyBotAccessReason
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessageDeletionService, 'deleteAccountPrivateChatMessage'>,
      'chat_not_found' | 'not_a_member' | 'message_not_deletable'
    >
  >,
];

type _MessagePinningBoundaries = [
  ExpectTrue<
    Excludes<
      ReasonOf<
        | MessagePinResult<BotPrivateChatPinningTypes, never>
        | MessageUnpinResult<BotPrivateChatPinningTypes, never>
        | ChatMessagesUnpinResult<BotPrivateChatPinningTypes, never>
        | MessagePinResult<AccountPrivateChatPinningTypes, never>
      >,
      'not_enough_rights' | 'bot_not_a_member' | 'bot_kicked' | 'not_a_member'
    >
  >,
  ExpectTrue<
    Excludes<
      ReasonOf<
        | MessagePinResult<BotSupergroupPinningTypes, never>
        | ChatMessagesUnpinResult<BotSupergroupPinningTypes, never>
        | MessagePinResult<AccountSupergroupPinningTypes, never>
      >,
      PrivateOnlyBotAccessReason
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessagePinningService, 'pinMessageByBot' | 'unpinAllMessagesByBot'>,
      'pinner_not_found' | 'not_a_member'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<
        MessagePinningService,
        'pinPrivateMessageByAccount' | 'unpinPrivateMessageByAccount'
      >,
      | 'bot_not_found'
      | 'bot_not_a_member'
      | 'bot_kicked'
      | 'conversation_not_started'
      | 'not_a_member'
      | 'not_enough_rights'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<
        MessagePinningService,
        'pinSupergroupMessageByAccount' | 'unpinSupergroupMessageByAccount'
      >,
      | 'bot_not_found'
      | 'bot_not_a_member'
      | 'bot_kicked'
      | 'conversation_not_started'
      | 'bot_blocked'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessagePinningService, 'getPrivatePinnedMessages'>,
      'bot_blocked' | 'not_enough_rights' | 'not_a_member'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessagePinningService, 'getSupergroupPinnedMessages'>,
      'bot_blocked' | 'not_enough_rights'
    >
  >,
];

type _ReplyInterfaceBoundaries = [
  ExpectTrue<
    Excludes<
      MethodReason<
        ReplyInterfaceService,
        'getPrivateChatReplyInterface' | 'pressPrivateChatReplyKeyboardButton'
      >,
      'chat_not_found' | 'not_a_member' | 'send_permission_missing'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<
        ReplyInterfaceService,
        'getSupergroupReplyInterface' | 'pressSupergroupReplyKeyboardButton'
      >,
      | 'bot_not_found'
      | 'bot_blocked'
      | 'requested_poll_type_mismatch'
      | SharedUsersFailureReason
      | SharedChatFailureReason
    >
  >,
];

/**
 * Concrete call-expression type checks for narrowed account/bot domain boundaries.
 * Never invoked at runtime; checked by `deno task check`.
 */
function _checkNarrowedAccountDomainCalls(
  accountChatMessages: AccountChatMessageReader,
  chatActions: ChatActionService,
  messagePinning: MessagePinningService,
  polls: PollService,
  mediaFiles: MediaFileService,
  sharedChatAdministration: SharedChatAdministrationService,
): void {
  // AccountChatMessageReader pairs message kind and chat kind in every lookup.
  const privateLookup = accountChatMessages.findPrivateMessage({
    accountId: 1,
    botId: 2,
    messageId: 3,
  });
  const supergroupLookup = accountChatMessages.findSupergroupMessage({
    accountId: 1,
    chatId: -100,
    messageId: 3,
  });
  type _AccountMessageLookupChecks = [
    ExpectTrue<
      IsExactly<
        Extract<typeof privateLookup, { readonly found: true }>['message'],
        PrivateMessage
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<typeof privateLookup, { readonly found: true }>['chat'],
        PrivateConversation
      >
    >,
    ExpectTrue<
      IsExactly<
        ReasonOf<typeof privateLookup>,
        'account_not_found' | 'bot_not_found' | 'message_not_found'
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof privateLookup>, 'chat_not_found' | 'not_a_member'>>,
    ExpectTrue<
      IsExactly<
        Extract<typeof supergroupLookup, { readonly found: true }>['message'],
        SupergroupMessage
      >
    >,
    ExpectTrue<
      IsExactly<Extract<typeof supergroupLookup, { readonly found: true }>['chat'], Supergroup>
    >,
    ExpectTrue<
      IsExactly<
        ReasonOf<typeof supergroupLookup>,
        'account_not_found' | 'chat_not_found' | 'not_a_member' | 'message_not_found'
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof supergroupLookup>, 'bot_not_found'>>,
  ];

  // ChatActionService keeps supergroup membership reasons out of private results.
  const privateActions = chatActions.getPrivateChatActions({ accountId: 1, botId: 2 });
  const privateExpiry = chatActions.expirePrivateChatAction({ accountId: 1, botId: 2 });
  const supergroupActions = chatActions.getSupergroupChatActions({ accountId: 1, chatId: -100 });
  type _ChatActionChecks = [
    ExpectTrue<IsExactly<ReasonOf<typeof privateActions>, 'account_not_found' | 'bot_not_found'>>,
    ExpectTrue<
      IsExactly<
        ReasonOf<typeof privateExpiry>,
        'account_not_found' | 'bot_not_found' | 'chat_action_not_found'
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof privateActions>, 'chat_not_found' | 'not_a_member'>>,
    ExpectTrue<Excludes<ReasonOf<typeof privateExpiry>, 'chat_not_found' | 'not_a_member'>>,
    ExpectTrue<
      IsExactly<
        ReasonOf<typeof supergroupActions>,
        'account_not_found' | 'chat_not_found' | 'not_a_member'
      >
    >,
  ];

  // MessagePinningService keeps private pins typed as PrivateMessage and excludes 403 reasons.
  const privatePins = messagePinning.getPrivatePinnedMessages({
    accountId: 1,
    chat: { type: 'private', peerId: 2 },
  });
  const supergroupPins = messagePinning.getSupergroupPinnedMessages({
    accountId: 1,
    chat: { type: 'supergroup', chatId: -100 },
  });
  const privatePin = messagePinning.pinPrivateMessageByAccount({
    fromAccountId: 1,
    chat: { type: 'private', peerId: 2 },
    messageId: 3,
    isSilent: false,
  });
  const supergroupPin = messagePinning.pinSupergroupMessageByAccount({
    fromAccountId: 1,
    chat: { type: 'supergroup', chatId: -100 },
    messageId: 3,
    isSilent: false,
  });
  type _PinningCallChecks = [
    ExpectTrue<
      IsExactly<
        Extract<typeof privatePins, { readonly found: true }>['messages'],
        readonly PrivateMessage[]
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<typeof supergroupPins, { readonly found: true }>['messages'],
        readonly SupergroupMessage[]
      >
    >,
    ExpectTrue<IsExactly<ReasonOf<typeof privatePins>, 'pinner_not_found' | 'chat_not_found'>>,
    ExpectTrue<
      IsExactly<
        ReasonOf<typeof supergroupPins>,
        'pinner_not_found' | 'chat_not_found' | 'not_a_member'
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof privatePin>, 'not_a_member' | 'not_enough_rights'>>,
    ExpectTrue<Excludes<ReasonOf<typeof supergroupPin>, 'bot_blocked'>>,
  ];

  // PollService pairs message type and failure reasons per chat kind.
  const privatePollAnswer = polls.getPrivateAccountPollAnswer({
    accountId: 1,
    botId: 2,
    messageId: 3,
  });
  const supergroupPollAnswer = polls.getSupergroupAccountPollAnswer({
    accountId: 1,
    chatId: -100,
    messageId: 3,
  });
  const privatePollVote = polls.setPrivateAccountPollAnswer({
    accountId: 1,
    botId: 2,
    messageId: 3,
    optionPositions: [0],
  });
  const privatePollStop = polls.stopPrivateAccountPoll({
    accountId: 1,
    botId: 2,
    messageId: 3,
  });
  const supergroupPollStop = polls.stopSupergroupAccountPoll({
    accountId: 1,
    chatId: -100,
    messageId: 3,
  });
  type _PollCallChecks = [
    ExpectTrue<
      IsExactly<
        Extract<typeof privatePollAnswer, { readonly found: true }>['message'],
        PrivateMessage
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<typeof supergroupPollAnswer, { readonly found: true }>['message'],
        SupergroupMessage
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof privatePollVote>, 'chat_not_found' | 'not_a_member'>>,
    ExpectTrue<Excludes<ReasonOf<typeof privatePollStop>, 'chat_not_found' | 'not_a_member'>>,
    ExpectTrue<
      IsExactly<
        Extract<ReasonOf<typeof privatePollStop>, 'poll_not_stoppable'>,
        'poll_not_stoppable'
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<typeof supergroupPollStop, { readonly stopped: true }>['message'],
        SupergroupMessage
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof supergroupPollStop>, 'bot_not_found'>>,
  ];

  // MediaFileService account upload helpers exclude bot_upload_too_big.
  const bytes = new Uint8Array([1]);
  const accountDoc = mediaFiles.prepareAccountDocumentUpload({ content: bytes, fileName: 'a.txt' });
  const accountVideo = mediaFiles.prepareAccountVideoUpload({
    content: bytes,
    attributes: { durationSeconds: 1, width: 1, height: 1 },
  });
  const accountVoice = mediaFiles.prepareAccountVoiceUpload({ content: bytes, durationSeconds: 1 });
  const accountAudio = mediaFiles.prepareAccountAudioUpload({
    content: bytes,
    attributes: { durationSeconds: 1 },
  });
  type _AccountUploadChecks = [
    ExpectTrue<IsExactly<ReasonOf<typeof accountDoc>, 'file_empty'>>,
    ExpectTrue<IsExactly<ReasonOf<typeof accountVideo>, 'file_empty'>>,
    ExpectTrue<IsExactly<ReasonOf<typeof accountVoice>, 'file_empty'>>,
    ExpectTrue<IsExactly<ReasonOf<typeof accountAudio>, 'file_empty'>>,
    ExpectTrue<
      Excludes<
        | ReasonOf<typeof accountDoc>
        | ReasonOf<typeof accountVideo>
        | ReasonOf<typeof accountVoice>
        | ReasonOf<typeof accountAudio>,
        'bot_upload_too_big'
      >
    >,
  ];

  // SharedChatAdministrationService splits owner from administrators and separates account vs bot actors.
  const accountAdmins = sharedChatAdministration.getAdministratorsForAccount({
    observerAccountId: 1,
    chatId: -100,
  });
  const botAdmins = sharedChatAdministration.getChatAdministrators({
    observerBotId: 2,
    chatId: -100,
  });
  const accountTitle = sharedChatAdministration.changeSupergroupTitleAsAccount({
    actorAccountId: 1,
    chatId: -100,
    title: 'Team',
  });
  const botTitle = sharedChatAdministration.changeSupergroupTitleAsBot({
    actorBotId: 2,
    chatId: -100,
    title: 'Team',
  });
  const accountPerms = sharedChatAdministration.changeDefaultPermissionsAsAccount({
    actorAccountId: 1,
    chatId: -100,
    permissions: new Set(),
  });
  const botPerms = sharedChatAdministration.changeDefaultPermissionsAsBot({
    actorBotId: 2,
    chatId: -100,
    permissions: new Set(),
  });
  type _SharedChatAdminChecks = [
    ExpectTrue<
      IsExactly<
        Extract<typeof accountAdmins, { readonly found: true }>['owner']['status']['status'],
        'owner'
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<
          typeof accountAdmins,
          { readonly found: true }
        >['administrators'][number]['status']['status'],
        'administrator'
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<typeof botAdmins, { readonly found: true }>['owner']['status']['status'],
        'owner'
      >
    >,
    ExpectTrue<
      IsExactly<
        Extract<
          typeof botAdmins,
          { readonly found: true }
        >['administrators'][number]['status']['status'],
        'administrator'
      >
    >,
    ExpectTrue<Excludes<ReasonOf<typeof accountTitle>, 'bot_not_a_member' | 'bot_kicked'>>,
    ExpectTrue<Excludes<ReasonOf<typeof accountPerms>, 'bot_not_a_member' | 'bot_kicked'>>,
    ExpectTrue<Excludes<ReasonOf<typeof botTitle>, 'not_a_member'>>,
    ExpectTrue<Excludes<ReasonOf<typeof botPerms>, 'not_a_member'>>,
    ExpectTrue<IsExactly<Extract<ReasonOf<typeof botTitle>, 'actor_not_found'>, 'actor_not_found'>>,
    ExpectTrue<IsExactly<Extract<ReasonOf<typeof botPerms>, 'bot_kicked'>, 'bot_kicked'>>,
  ];
  void [
    null as unknown as _AccountMessageLookupChecks,
    null as unknown as _ChatActionChecks,
    null as unknown as _PinningCallChecks,
    null as unknown as _PollCallChecks,
    null as unknown as _AccountUploadChecks,
    null as unknown as _SharedChatAdminChecks,
  ];
}
void _checkNarrowedAccountDomainCalls;
