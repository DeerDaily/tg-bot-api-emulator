import type { ChangeStaging } from '../../transactions/staging/change_staging.ts';
import { TransactionalMap } from '../../transactions/staging/transactional_collections.ts';
import type { ChatActionChatKey, VisibleChatAction } from '../../types/virtual_chat.ts';

/** Stores the chat actions bots show in each chat, one per bot, in the order the bots sent them. */
export class ChatActionRepository {
  readonly #actionsByChatKey: TransactionalMap<string, readonly VisibleChatAction[]>;

  /** `staging` decides how the repository's writes take part in its session's transactions. */
  constructor(staging: ChangeStaging) {
    this.#actionsByChatKey = new TransactionalMap(staging);
  }

  /** Replaces the bot's action in the chat with a newly sent one, which becomes the latest. */
  showAction(chat: ChatActionChatKey, shownAction: VisibleChatAction): void {
    const chatKey = serializeChatKey(chat);
    this.#actionsByChatKey.set(chatKey, [
      ...this.#withoutBotAction(chatKey, shownAction.botId),
      { ...shownAction },
    ]);
  }

  /** Removes the bot's action from the chat. Returns whether the chat showed one. */
  removeAction(chat: ChatActionChatKey, botId: number): boolean {
    const chatKey = serializeChatKey(chat);
    const actions = this.#actionsByChatKey.get(chatKey) ?? [];
    const remainingActions = this.#withoutBotAction(chatKey, botId);
    if (remainingActions.length === 0) {
      this.#actionsByChatKey.delete(chatKey);
    } else {
      this.#actionsByChatKey.set(chatKey, remainingActions);
    }
    return remainingActions.length < actions.length;
  }

  /** Returns the chat's actions, oldest first. */
  getActions(chat: ChatActionChatKey): readonly VisibleChatAction[] {
    return this.#actionsByChatKey.get(serializeChatKey(chat)) ?? [];
  }

  #withoutBotAction(chatKey: string, botId: number): readonly VisibleChatAction[] {
    return (this.#actionsByChatKey.get(chatKey) ?? []).filter((action) => action.botId !== botId);
  }
}

function serializeChatKey(chat: ChatActionChatKey): string {
  switch (chat.type) {
    case 'private':
      return `private:${chat.conversation.accountId}:${chat.conversation.botId}`;
    case 'supergroup':
      return `supergroup:${chat.chatId}`;
    default: {
      const unhandledChat: never = chat;
      throw new Error(`Unhandled chat action chat: ${JSON.stringify(unhandledChat)}`);
    }
  }
}
