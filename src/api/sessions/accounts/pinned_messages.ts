import {
  getPrivatePinnedMessagesContract,
  getSupergroupPinnedMessagesContract,
  pinPrivateMessageContract,
  pinSupergroupMessageContract,
  unpinPrivateMessageContract,
  unpinSupergroupMessageContract,
} from '../../contracts/pinned_messages.ts';
import type { EmulationSession } from '../../../session/emulation_session.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { refuseSupergroupRequest } from './chat_access_refusals.ts';

/**
 * Routes through which an account reads the pinned messages of its private chat with a bot or of a
 * supergroup, and pins and unpins their messages.
 */
export function registerPinnedMessageRoutes(registrar: SessionControlRegistrar): void {
  // The account reads the messages its private chat with the bot pins, newest first.
  registrar.registerRead(
    getPrivatePinnedMessagesContract,
    ({ params: { accountId, botId } }, { messagePinning, botMessageViews }) => {
      const result = messagePinning.getPrivatePinnedMessages({
        accountId,
        chat: { type: 'private', peerId: botId },
      });
      if (result.found) {
        return {
          status: 200,
          body: {
            messages: result.messages.map((message) =>
              botMessageViews.viewPrivateMessageForBot(message)
            ),
          },
        };
      }
      return { status: 404, body: { reason: result.reason } };
    },
  );

  // Either participant of a private chat pins and unpins any of its messages.
  registrar.registerAction(
    pinPrivateMessageContract,
    ({ params: { accountId, botId, messageId } }, session) => {
      // Accounts pin as Telegram's clients do by default.
      const result = session.messagePinning.pinPrivateMessageByAccount({
        fromAccountId: accountId,
        chat: { type: 'private', peerId: botId },
        messageId,
        isSilent: false,
      });
      return result.pinned ? { status: 204 } : refusePrivatePin(result.reason);
    },
  );
  registrar.registerAction(
    unpinPrivateMessageContract,
    ({ params: { accountId, botId, messageId } }, session) => {
      const result = session.messagePinning.unpinPrivateMessageByAccount({
        fromAccountId: accountId,
        chat: { type: 'private', peerId: botId },
        messageId,
      });
      return result.unpinned ? { status: 204 } : refusePrivateUnpin(result.reason);
    },
  );

  // A member reads the messages the supergroup pins, newest first.
  registrar.registerRead(
    getSupergroupPinnedMessagesContract,
    ({ params: { accountId, chatId } }, { messagePinning, botMessageViews }) => {
      const result = messagePinning.getSupergroupPinnedMessages({
        accountId,
        chat: { type: 'supergroup', chatId },
      });
      if (!result.found) {
        return refuseSupergroupRequest(result.reason);
      }
      return {
        status: 200,
        body: {
          messages: result.messages.map((message) =>
            botMessageViews.viewSupergroupMessage(message, accountId)
          ),
        },
      };
    },
  );

  // A member with the `can_pin_messages` permission pins and unpins the supergroup's messages.
  registrar.registerAction(
    pinSupergroupMessageContract,
    ({ params: { accountId, chatId, messageId } }, session) => {
      // Accounts pin as Telegram's clients do by default, notifying the members of a supergroup.
      const result = session.messagePinning.pinSupergroupMessageByAccount({
        fromAccountId: accountId,
        chat: { type: 'supergroup', chatId },
        messageId,
        isSilent: false,
      });
      return result.pinned ? { status: 204 } : refuseSupergroupPin(result.reason);
    },
  );
  registrar.registerAction(
    unpinSupergroupMessageContract,
    ({ params: { accountId, chatId, messageId } }, session) => {
      const result = session.messagePinning.unpinSupergroupMessageByAccount({
        fromAccountId: accountId,
        chat: { type: 'supergroup', chatId },
        messageId,
      });
      return result.unpinned ? { status: 204 } : refuseSupergroupUnpin(result.reason);
    },
  );
}

type MessagePinning = EmulationSession['messagePinning'];

type PrivatePinFailureReason = Extract<
  ReturnType<MessagePinning['pinPrivateMessageByAccount']>,
  { readonly pinned: false }
>['reason'];

type SupergroupPinFailureReason = Extract<
  ReturnType<MessagePinning['pinSupergroupMessageByAccount']>,
  { readonly pinned: false }
>['reason'];

type PrivateUnpinFailureReason = Extract<
  ReturnType<MessagePinning['unpinPrivateMessageByAccount']>,
  { readonly unpinned: false }
>['reason'];

type SupergroupUnpinFailureReason = Extract<
  ReturnType<MessagePinning['unpinSupergroupMessageByAccount']>,
  { readonly unpinned: false }
>['reason'];

/**
 * A missing account, chat, or message is not found; a service message cannot be pinned; and
 * pinning a pinned message or a blocked bot conflicts with the chat's state.
 */
function refusePrivatePin(reason: PrivatePinFailureReason) {
  switch (reason) {
    case 'pinner_not_found':
    case 'chat_not_found':
    case 'message_not_found':
      return { status: 404, body: { reason } } as const;
    case 'service_message_not_pinnable':
      return { status: 400, body: { reason } } as const;
    case 'message_already_pinned':
    case 'bot_blocked':
      return { status: 409, body: { reason } } as const;
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled private pin failure: ${unhandledReason}`);
    }
  }
}

/**
 * Refuses a supergroup pin: non-members and members lacking the pin right are forbidden; common
 * missing/invalid/already-pinned reasons map as for private chats.
 */
function refuseSupergroupPin(reason: SupergroupPinFailureReason) {
  switch (reason) {
    case 'not_a_member':
    case 'not_enough_rights':
      return { status: 403, body: { reason } } as const;
    default:
      return refusePrivatePin(reason);
  }
}

/** Refuses a private unpin as `refusePrivatePin` refuses a pin; unpinning an unpinned message conflicts. */
function refusePrivateUnpin(reason: PrivateUnpinFailureReason) {
  switch (reason) {
    case 'pinner_not_found':
    case 'chat_not_found':
    case 'message_not_found':
      return { status: 404, body: { reason } } as const;
    case 'service_message_not_pinnable':
      return { status: 400, body: { reason } } as const;
    case 'message_not_pinned':
    case 'bot_blocked':
      return { status: 409, body: { reason } } as const;
    default: {
      const unhandledReason: never = reason;
      throw new Error(`Unhandled private unpin failure: ${unhandledReason}`);
    }
  }
}

/** Refuses a supergroup unpin as `refuseSupergroupPin` refuses a pin. */
function refuseSupergroupUnpin(reason: SupergroupUnpinFailureReason) {
  switch (reason) {
    case 'not_a_member':
    case 'not_enough_rights':
      return { status: 403, body: { reason } } as const;
    default:
      return refusePrivateUnpin(reason);
  }
}
