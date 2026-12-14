/**
 * Compile-time boundary invariants for domain services that serve multiple chat types or actors.
 *
 * Rather than mirroring every permitted failure reason, these checks forbid cross-chat-type
 * failure leakage and pin narrow success message types so accidental widening fails `deno task
 * check` without registering empty runtime tests.
 */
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
import type { ReplyInterfaceService } from '../src/services/domain/reply_interface.ts';
import type {
  SharedChatFailureReason,
  SharedUsersFailureReason,
} from '../src/services/domain/requested_peer_sharing.ts';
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
      MethodReason<MessagePinningService, 'unpinMessageByAccount'>,
      'bot_not_found' | 'bot_not_a_member' | 'bot_kicked' | 'conversation_not_started'
    >
  >,
  ExpectTrue<
    Excludes<
      MethodReason<MessagePinningService, 'getPinnedMessages'>,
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
