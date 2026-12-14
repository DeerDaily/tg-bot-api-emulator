import {
  expirePrivateChatActionContract,
  expireSupergroupChatActionContract,
  getPrivateChatActionsContract,
  getSupergroupChatActionsContract,
} from '../../contracts/chat_actions.ts';
import type { VisibleChatAction } from '../../../types/virtual_chat.ts';
import type { SessionControlRegistrar } from '../../control_operation_route.ts';
import { refusePrivateChatRequest, refuseSupergroupRequest } from './chat_access_refusals.ts';

/**
 * Routes through which an account reads the chat actions, such as typing, that bots show in its
 * private chat with a bot or in a supergroup, and through which a test expires one, as Telegram's
 * clients stop showing an action 5.5 seconds after the bot last sent it.
 */
export function registerChatActionRoutes(registrar: SessionControlRegistrar): void {
  registrar.registerRead(
    getPrivateChatActionsContract,
    ({ params: { accountId, botId } }, session) => {
      const result = session.chatActions.getPrivateChatActions({
        accountId,
        botId,
      });
      if (result.found) {
        return {
          status: 200,
          body: { chat_actions: result.chatActions.map(presentChatActionForAccount) },
        };
      }
      return refusePrivateChatRequest(result.reason, 'its chat actions');
    },
  );

  registrar.registerAction(
    expirePrivateChatActionContract,
    ({ params: { accountId, botId } }, session) => {
      const result = session.chatActions.expirePrivateChatAction({
        accountId,
        botId,
      });
      if (result.expired) {
        return { status: 204 };
      }
      return refusePrivateChatRequest(result.reason, 'a chat action expiry');
    },
  );

  // A supergroup the account is not a member of is forbidden; an unknown account, bot or chat, or
  // a bot that shows no action, is not found.
  registrar.registerRead(
    getSupergroupChatActionsContract,
    ({ params: { accountId, chatId } }, session) => {
      const result = session.chatActions.getSupergroupChatActions({
        accountId,
        chatId,
      });
      if (result.found) {
        return {
          status: 200,
          body: { chat_actions: result.chatActions.map(presentChatActionForAccount) },
        };
      }
      return refuseSupergroupRequest(result.reason);
    },
  );

  registrar.registerAction(
    expireSupergroupChatActionContract,
    ({ params: { accountId, chatId, botId } }, session) => {
      const result = session.chatActions.expireSupergroupChatAction({
        accountId,
        chatId,
        botId,
      });
      if (result.expired) {
        return { status: 204 };
      }
      return refuseSupergroupRequest(result.reason);
    },
  );
}

/** Shows a chat action as the account's client shows it: the bot and what it is doing. */
function presentChatActionForAccount({ botId, action }: VisibleChatAction) {
  return { bot_id: botId, action };
}
