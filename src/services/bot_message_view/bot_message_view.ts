import {
  projectBotPrivateChatFullInfo,
  projectPrivateChatFullInfo,
  projectSupergroupChatFullInfo,
} from '../../projections/bot_api_chat_full_info.ts';
import { projectChatInviteLink } from '../../projections/bot_api_chat_invite_link.ts';
import type { ObservedFile } from '../../projections/bot_api_file.ts';
import {
  type AdministratorEditability,
  type ExternalReplyProjectionContext,
  type ObservedBotToBotPrivateMessage,
  type ObservedPoll,
  type ObservedPrivateMessage,
  type ObservedSupergroupMessage,
  projectBotAsUser,
  projectBotBlockChangeForBot,
  projectBotMembershipChangeForBot,
  projectBotToBotPrivateMessage,
  projectCallbackQueryForBot,
  projectChatJoinRequest,
  projectChatMember,
  projectChatMemberChange,
  projectChosenInlineResultForBot,
  projectInlineQueryForBot,
  projectMessageGenerationStoppedForBot,
  projectMessageText,
  projectPinnedPrivateMessageForBot,
  projectPinnedSupergroupMessage,
  projectPoll,
  projectPollAnswerForBot,
  projectPreCheckoutQueryForBot,
  projectPrivateChat,
  projectPrivateMessageForBot,
  projectRepliedBotToBotPrivateMessage,
  projectRepliedPrivateMessageForBot,
  projectRepliedSupergroupMessage,
  projectSupergroupChat,
  projectSupergroupMessage,
  requireEditedMessageView,
} from '../../projections/bot_api_message.ts';
import { projectMessageReactionChange } from '../../projections/bot_api_message_reaction.ts';
import type {
  BotApiBotUser,
  BotApiCallbackQuery,
  BotApiChatFullInfo,
  BotApiChatInviteLink,
  BotApiChatJoinRequest,
  BotApiChatMember,
  BotApiChatMemberUpdated,
  BotApiChosenInlineResult,
  BotApiEditedMessage,
  BotApiInlineQuery,
  BotApiMessage,
  BotApiMessageGenerationStopped,
  BotApiMessageReactionUpdated,
  BotApiMessageText,
  BotApiMyChatMemberUpdated,
  BotApiPinnedPrivateMessage,
  BotApiPinnedSupergroupMessage,
  BotApiPreCheckoutQuery,
  BotApiPrivateMessage,
  BotApiRepliedPrivateMessage,
  BotApiRepliedSupergroupMessage,
  BotApiSupergroupMessage,
  BotApiUser,
} from '../../types/bot_api.ts';
import type { BotApiPoll, BotApiPollAnswer } from '../../types/bot_api_poll.ts';
import type { CallbackQuery } from '../../types/callback_query.ts';
import type { ChatInviteLink } from '../../types/chat_invite_link.ts';
import type { CheckoutAttempt } from '../../types/checkout.ts';
import {
  getStoredFileThumbnail,
  type StoredFile,
  type StoredFileId,
} from '../../types/stored_file.ts';
import type {
  BotBlockChangedEvent,
  ChatJoinRequestedEvent,
  ChatMemberStatusChangedEvent,
  InlineQueryResultChosenEvent,
  MessageGenerationStoppedEvent,
  MessageReactionChangedEvent,
  PollAnswerChangedEvent,
} from '../../types/chat_domain_event.ts';
import {
  canEditSupergroupAdministrator,
  type ChatMembership,
  type ChatMemberStatus,
} from '../../types/chat_membership.ts';
import {
  botToBotPrivateChatMessagePolicy,
  privateChatMessagePolicy,
  supergroupMessagePolicy,
} from '../../types/chat_policy.ts';
import type { InlineQuery } from '../../types/inline_query.ts';
import {
  getPollCreatorId,
  type Poll,
  type PollId,
  type PollObservation,
  showsQuizSolution,
} from '../../types/poll.ts';
import {
  getRichMessageMentionedUserIds,
  listRichMessageFiles,
  type RichMessage,
} from '../../types/rich_message.ts';
import type { VirtualAccount } from '../../types/virtual_account.ts';
import type { VirtualBot } from '../../types/virtual_bot.ts';
import {
  type ChatKeyOfType,
  type ChatType,
  getBotToBotConversationPeerId,
  type PrivateChatKey,
  type SharedChat,
  type Supergroup,
  type SupergroupChatKey,
} from '../../types/virtual_chat.ts';
import {
  type BotToBotPrivateMessage,
  type CanonicalMessageId,
  type ChatMessage,
  type ChatMessageOfType,
  type ExternalReply,
  type FormattedText,
  getContentText,
  isFileMessageContent,
  isPrivateContentMessage,
  isSupergroupContentMessage,
  type MessageForwardInfo,
  type MessagePinnedContent,
  type PrivateMessage,
  type SupergroupMessage,
  type SupergroupMessageSender,
} from '../../types/virtual_message.ts';

interface AccountLookup {
  getById(accountId: number): VirtualAccount | undefined;
}

interface BotLookup {
  getById(botId: number): VirtualBot | undefined;
}

interface MessageIdLookup {
  getMessageId(ownerId: number, canonicalMessageId: CanonicalMessageId): number | undefined;
}

interface MessageLookup {
  findChatMessage<Type extends ChatType>(
    chat: ChatKeyOfType<Type>,
    messageId: CanonicalMessageId,
  ): ChatMessageOfType<Type> | undefined;
}

interface SharedChatLookup {
  getSharedChat(chatId: number): SharedChat | undefined;
  getChatMembership(chatId: number, identityId: number): ChatMembership | undefined;
  countJoinRequestsByInviteLink(chatId: number, inviteLinkUrl: string): number;
}

interface PollLookup {
  getPoll(pollId: PollId): Poll | undefined;
}

interface ObserverFileIdentities {
  getFile(fileId: StoredFileId): StoredFile | undefined;
  getOrAssignObserverFileId(observerId: number, fileId: StoredFileId): string;
}

interface BotMessageViewServiceDependencies {
  readonly accounts: AccountLookup;
  readonly bots: BotLookup;
  readonly sharedChats: SharedChatLookup;
  readonly messageBoxes: MessageIdLookup;
  readonly messages: MessageLookup;
  readonly files: ObserverFileIdentities;
  readonly polls: PollLookup;
}

/**
 * Presents committed canonical messages and other formatted text, callback queries on messages,
 * inline queries and the results sent from their answers, chats, the standing of users in groups,
 * and changes of a bot's membership in its chats, as the Bot API shows them to an observing bot.
 *
 * It reads the participants' profiles, the chats, and the observer's message numbering; it never
 * creates messages or decides whether sending one is permitted. As on Telegram, each observer
 * knows a file by a `file_id` of its own, which a view assigns when the observer first sees it.
 */
export class BotMessageViewService {
  readonly #accounts: AccountLookup;
  readonly #bots: BotLookup;
  readonly #sharedChats: SharedChatLookup;
  readonly #messageBoxes: MessageIdLookup;
  readonly #messages: MessageLookup;
  readonly #files: ObserverFileIdentities;
  readonly #polls: PollLookup;

  constructor(
    { accounts, bots, sharedChats, messageBoxes, messages, files, polls }:
      BotMessageViewServiceDependencies,
  ) {
    this.#accounts = accounts;
    this.#bots = bots;
    this.#sharedChats = sharedChats;
    this.#messageBoxes = messageBoxes;
    this.#messages = messages;
    this.#files = files;
    this.#polls = polls;
  }

  /**
   * Returns normalized text that is not a message's, such as a message draft's, as a text
   * message shows it. Normalizing the text verified that the users it mentions exist.
   */
  viewMessageText(text: FormattedText): BotApiMessageText {
    return projectMessageText(
      text,
      this.#findUsersMentionedIn(getTextMentionedUserIds(text), 'formatted text'),
    );
  }

  /**
   * Returns a committed message of any chat as a bot of that chat sees it: in an account's private
   * chat, the bot of its conversation.
   */
  viewMessageForBot(message: ChatMessage, botId: number): BotApiMessage {
    switch (message.kind) {
      case 'private_message':
        return this.viewPrivateMessageForBot(message);
      case 'bot_to_bot_private_message':
        return this.viewBotToBotPrivateMessage(message, botId);
      case 'supergroup_message':
        return this.viewSupergroupMessage(message, botId);
      default: {
        const unhandledMessage: never = message;
        throw new Error(`Unhandled message: ${JSON.stringify(unhandledMessage)}`);
      }
    }
  }

  /**
   * Returns a committed message of any chat as an edit left it, as `viewMessageForBot` shows it
   * to a bot of that chat, with the edit's date.
   */
  viewEditedMessageForBot(message: ChatMessage, botId: number): BotApiEditedMessage {
    return requireEditedMessageView(this.viewMessageForBot(message, botId));
  }

  /**
   * Returns a private message as the bot of its conversation sees it, with the current state
   * of the message it replies to unless that message was deleted. The message must be committed:
   * its participants exist and it is numbered in the bot's message box.
   */
  viewPrivateMessageForBot(message: PrivateMessage): BotApiPrivateMessage {
    const repliedMessage = message.replyToMessageId === undefined
      ? undefined
      : this.#messages.findChatMessage(message.chat, message.replyToMessageId);
    const observed = this.#observePrivateMessage(message);
    return projectPrivateMessageForBot({
      ...observed,
      ...(repliedMessage === undefined
        ? {}
        : { repliedMessage: this.#viewRepliedPrivateMessage(repliedMessage) }),
      ...(message.content.kind === 'message_pinned'
        ? {
          pinnedMessage: this.#findPinnedPrivateMessage(message.chat, message.content) ?? {
            message_id: this.#requirePrivateBotMessageId(
              message.chat,
              message.content.pinnedMessageId,
            ),
            chat: projectPrivateChat(observed.account),
            date: 0,
          },
        }
        : {}),
    });
  }

  /**
   * Returns a bot-to-bot private message as one of the conversation's bots sees it, with the
   * current state of the message it replies to unless that message was deleted. The message must
   * be committed: both bots exist and it is numbered in the observer's message box.
   */
  viewBotToBotPrivateMessage(
    message: BotToBotPrivateMessage,
    observerBotId: number,
  ): BotApiPrivateMessage {
    const repliedMessage = message.replyToMessageId === undefined
      ? undefined
      : this.#messages.findChatMessage(message.chat, message.replyToMessageId);
    return projectBotToBotPrivateMessage({
      ...this.#observeBotToBotPrivateMessage(message, observerBotId),
      ...(repliedMessage === undefined ? {} : {
        repliedMessage: projectRepliedBotToBotPrivateMessage(
          this.#observeBotToBotPrivateMessage(repliedMessage, observerBotId),
        ),
      }),
    });
  }

  /**
   * Returns a supergroup message as a member, bot or account, sees it, with the current state of
   * the message it replies to unless that message was deleted. Members see the same message, apart
   * from the `file_id` of its file. The message must be committed: its supergroup and sender exist
   * and it is numbered in the supergroup's box.
   */
  viewSupergroupMessage(message: SupergroupMessage, observerId: number): BotApiSupergroupMessage {
    const repliedMessage = message.replyToMessageId === undefined
      ? undefined
      : this.#messages.findChatMessage(message.chat, message.replyToMessageId);
    const observed = this.#observeSupergroupMessage(message, observerId);
    return projectSupergroupMessage({
      ...observed,
      ...(repliedMessage === undefined
        ? {}
        : { repliedMessage: this.#viewRepliedSupergroupMessage(repliedMessage, observerId) }),
      ...(message.content.kind === 'message_pinned'
        ? {
          pinnedMessage:
            this.#findPinnedSupergroupMessage(message.chat, message.content, observerId) ?? {
              message_id: this.#requireSupergroupMessageId(
                message.chat,
                message.content.pinnedMessageId,
              ),
              chat: projectSupergroupChat(observed.supergroup),
              date: 0,
            },
        }
        : {}),
    });
  }

  /**
   * Returns a callback query as the bot that owns the pressed button receives it, carrying the
   * given state of the button's message, unless the bot knows it only as an inline message.
   */
  viewCallbackQueryForBot(
    callbackQuery: CallbackQuery,
    message: ChatMessage,
  ): BotApiCallbackQuery {
    return projectCallbackQueryForBot({
      callbackQuery,
      account: this.#findAccountProfile(
        callbackQuery.accountId,
        `callback query ${callbackQuery.id}`,
      ),
      ...(callbackQuery.inlineMessageId === undefined
        ? { message: this.viewMessageForBot(message, callbackQuery.botId) }
        : {}),
    });
  }

  /**
   * Returns a poll's state as its creator sees it apart from any message, as a bot that sent the
   * poll receives it in a `poll` update, which shows a quiz's solution.
   */
  viewPollForCreator(poll: Poll): BotApiPoll {
    return projectPoll(this.#observePoll(poll, { observerId: getPollCreatorId(poll.creator) }));
  }

  /** Returns an account's changed answer to a poll as the bot that sent the poll receives it. */
  viewPollAnswerForBot(event: PollAnswerChangedEvent): BotApiPollAnswer {
    return projectPollAnswerForBot(
      event,
      this.#findAccountProfile(event.voterId, `answer to poll ${event.poll.id}`),
    );
  }

  /** Returns an inline query as the inline bot receives it. */
  viewInlineQueryForBot(inlineQuery: InlineQuery): BotApiInlineQuery {
    return projectInlineQueryForBot(
      inlineQuery,
      this.#findAccountProfile(inlineQuery.accountId, `inline query ${inlineQuery.id}`),
    );
  }

  /**
   * Returns a checkout attempt's pre-checkout query as the bot that sent the invoice receives it,
   * from the payer.
   */
  viewPreCheckoutQueryForBot(attempt: CheckoutAttempt): BotApiPreCheckoutQuery {
    return projectPreCheckoutQueryForBot(
      attempt,
      this.#findAccountProfile(attempt.payerAccountId, `pre-checkout query ${attempt.id}`),
    );
  }

  /** Returns an account's choice of an inline query result as the inline bot receives it. */
  viewChosenInlineResultForBot(event: InlineQueryResultChosenEvent): BotApiChosenInlineResult {
    const { inlineQuery } = event;
    return projectChosenInlineResultForBot(
      event,
      this.#findAccountProfile(inlineQuery.accountId, `inline query ${inlineQuery.id}`),
    );
  }

  /** Returns an account's block or unblock of a bot as the blocked bot receives it. */
  viewBotBlockChangeForBot(event: BotBlockChangedEvent): BotApiMyChatMemberUpdated {
    const account = this.#accounts.getById(event.accountId);
    if (account === undefined) {
      throw new Error(`Account ${event.accountId} that changed a bot block does not exist`);
    }
    const bot = this.#bots.getById(event.botId);
    if (bot === undefined) {
      throw new Error(`Bot ${event.botId} whose block changed does not exist`);
    }
    return projectBotBlockChangeForBot({ event, account: account.profile, bot: bot.profile });
  }

  /** Returns an account's press of the Stop button of a bot's draft as the bot receives it. */
  viewMessageGenerationStopForBot(
    event: MessageGenerationStoppedEvent,
  ): BotApiMessageGenerationStopped {
    const account = this.#accounts.getById(event.accountId);
    if (account === undefined) {
      throw new Error(`Account ${event.accountId} that stopped a draft does not exist`);
    }
    return projectMessageGenerationStoppedForBot(event, account.profile);
  }

  /**
   * Returns a change of a bot's standing in a supergroup as the bot receives it. The member must
   * be a bot.
   */
  viewBotMembershipChangeForBot(event: ChatMemberStatusChangedEvent): BotApiMyChatMemberUpdated {
    const { chat } = event;
    const actor = this.#findUser(event.actorId);
    if (actor === undefined) {
      throw new Error(`User ${event.actorId} that changed a membership does not exist`);
    }
    const bot = this.#bots.getById(event.memberId);
    if (bot === undefined) {
      throw new Error(`Member ${event.memberId} whose membership changed is no bot`);
    }
    return projectBotMembershipChangeForBot({
      event,
      chat,
      actor,
      bot: bot.profile,
      canObserverEdit: this.#getAdministratorEditability(chat.id, event.memberId),
    });
  }

  /**
   * Returns a change of a user's standing in a supergroup as an administrator bot observes it.
   *
   * Call it as the change is published: whether the bot may edit the member as an administrator
   * is read from the memberships the change left, which also decide it for the member's old
   * standing, since the administrators that promoted a member never include the member itself.
   */
  viewChatMemberChange(
    event: ChatMemberStatusChangedEvent,
    observerBotId: number,
  ): BotApiChatMemberUpdated {
    const { chat } = event;
    const actor = this.#findUser(event.actorId);
    if (actor === undefined) {
      throw new Error(`User ${event.actorId} that changed a membership does not exist`);
    }
    const member = this.#findUser(event.memberId);
    if (member === undefined) {
      throw new Error(`Member ${event.memberId} whose membership changed does not exist`);
    }
    return projectChatMemberChange({
      event,
      chat,
      actor,
      member,
      canObserverEdit: this.#getAdministratorEditability(chat.id, observerBotId),
      ...(event.inviteLink === undefined
        ? {}
        : { inviteLink: this.viewChatInviteLink(event.inviteLink, observerBotId) }),
    });
  }

  /**
   * Returns an invite link as the Bot API shows it to an observing user, which sees the whole link
   * only if it created it, with the pending join requests sent through it now.
   */
  viewChatInviteLink(link: ChatInviteLink, observerId: number): BotApiChatInviteLink {
    const creator = this.#findUser(link.creatorId);
    if (creator === undefined) {
      throw new Error(`Creator ${link.creatorId} of invite link ${link.url} does not exist`);
    }
    return projectChatInviteLink({
      link,
      creator,
      observerId,
      pendingJoinRequestCount: this.#sharedChats.countJoinRequestsByInviteLink(
        link.chatId,
        link.url,
      ),
    });
  }

  /**
   * Returns a request to join a supergroup as an administrator bot receives it, with the invite
   * link it was sent through as the bot sees it.
   */
  viewChatJoinRequestForBot(
    event: ChatJoinRequestedEvent,
    observerBotId: number,
  ): BotApiChatJoinRequest {
    return projectChatJoinRequest({
      event,
      requester: this.#findAccountProfile(event.request.userId, 'a join request'),
      inviteLink: this.viewChatInviteLink(event.inviteLink, observerBotId),
    });
  }

  /**
   * Returns an account's change of its reactions to a supergroup message as an administrator bot
   * of the supergroup receives it; every member sees a supergroup message under the same ID, so
   * every observer receives the same update.
   */
  viewMessageReactionChangeForBot(
    event: MessageReactionChangedEvent,
  ): BotApiMessageReactionUpdated {
    const { message } = event;
    const supergroup = this.#sharedChats.getSharedChat(message.chat.chatId);
    if (supergroup?.kind !== 'supergroup') {
      throw new Error(`Supergroup ${message.chat.chatId} of a reaction change does not exist`);
    }
    return projectMessageReactionChange({
      event,
      supergroup,
      reactor: this.#findAccountProfile(event.accountId, 'a reaction change'),
      messageId: this.#requireSupergroupMessageId(message.chat, message.id),
    });
  }

  /**
   * Returns a user's standing in a chat as the Bot API shows it to an observing bot, or
   * `undefined` for a user the session does not know. Without an observer, the standing is shown
   * as to a bot that may edit no administrator.
   */
  viewChatMember(
    { chatId, userId, status, observerBotId }: {
      readonly chatId: number;
      readonly userId: number;
      readonly status: ChatMemberStatus;
      readonly observerBotId?: number;
    },
  ): BotApiChatMember | undefined {
    const user = this.#findUser(userId);
    if (user === undefined) {
      return undefined;
    }
    return projectChatMember(
      user,
      status,
      observerBotId === undefined
        ? () => false
        : this.#getAdministratorEditability(chatId, observerBotId),
    );
  }

  /**
   * Decides whether a bot may edit an administrator of a chat, as
   * `canEditSupergroupAdministrator` does from the chat's current memberships. It never fails,
   * so a change that is already stored is always delivered.
   */
  #getAdministratorEditability(chatId: number, observerBotId: number): AdministratorEditability {
    return (administrator) =>
      canEditSupergroupAdministrator(
        (userId) => this.#sharedChats.getChatMembership(chatId, userId),
        observerBotId,
        administrator,
      );
  }

  /**
   * Returns everything `getChat` shows a bot about its private chat with an account, whose access
   * the caller checked; `undefined` for an account that does not exist. The chat's newest pinned
   * message, if given, is shown as a replied message is, without its own `reply_to_message`.
   */
  viewPrivateChatFullInfo(
    { accountId, pinnedMessage }: {
      readonly accountId: number;
      /** The chat's newest pinned message; omitted when it pins none. */
      readonly pinnedMessage: PrivateMessage | undefined;
    },
  ): BotApiChatFullInfo | undefined {
    const account = this.#accounts.getById(accountId);
    return account === undefined ? undefined : projectPrivateChatFullInfo(
      account,
      pinnedMessage === undefined ? undefined : this.#viewPinnedPrivateMessage(pinnedMessage),
    );
  }

  /**
   * Returns everything `getChat` shows a bot about its private chat with another bot, whose access
   * the caller checked; `undefined` for an ID of no bot.
   */
  viewBotPrivateChatFullInfo(peerBotId: number): BotApiChatFullInfo | undefined {
    const peerBot = this.#bots.getById(peerBotId);
    return peerBot === undefined ? undefined : projectBotPrivateChatFullInfo(peerBot.profile);
  }

  /**
   * Returns everything `getChat` shows a bot about a supergroup, whose access the caller checked;
   * `undefined` for a chat that is no supergroup. The newest pinned message is shown as for a
   * private chat, and the observer's own primary invite link in full.
   */
  viewSupergroupChatFullInfo(
    { chatId, observerBotId, pinnedMessage, primaryInviteLink }: {
      readonly chatId: number;
      readonly observerBotId: number;
      /** The chat's newest pinned message; omitted when it pins none. */
      readonly pinnedMessage: SupergroupMessage | undefined;
      /** The observer's own primary link of the supergroup to show; omitted for none. */
      readonly primaryInviteLink: ChatInviteLink | undefined;
    },
  ): BotApiChatFullInfo | undefined {
    const chat = this.#sharedChats.getSharedChat(chatId);
    return chat?.kind === 'supergroup'
      ? projectSupergroupChatFullInfo(
        chat,
        pinnedMessage === undefined
          ? undefined
          : this.#viewPinnedSupergroupMessage(pinnedMessage, observerBotId),
        primaryInviteLink === undefined
          ? undefined
          : this.#viewOwnPrimaryInviteLinkUrl(primaryInviteLink, chatId, observerBotId),
      )
      : undefined;
  }

  /** Returns the whole URL of a primary link of the chat that the observer created. */
  #viewOwnPrimaryInviteLinkUrl(link: ChatInviteLink, chatId: number, observerId: number): string {
    if (!link.isPrimary || link.chatId !== chatId || link.creatorId !== observerId) {
      throw new Error(
        `Invite link ${link.url} is not a primary link of ${observerId} in ${chatId}`,
      );
    }
    return link.url;
  }

  /**
   * Shows a supergroup message as the message another one replies to shows it: without its own
   * reply, and, for a pin, with the pinned message unless it was deleted.
   */
  #viewRepliedSupergroupMessage(
    message: SupergroupMessage,
    observerId: number,
  ): BotApiRepliedSupergroupMessage {
    const pinnedMessage = message.content.kind === 'message_pinned'
      ? this.#findPinnedSupergroupMessage(message.chat, message.content, observerId)
      : undefined;
    return projectRepliedSupergroupMessage({
      ...this.#observeSupergroupMessage(message, observerId),
      ...(pinnedMessage === undefined ? {} : { pinnedMessage }),
    });
  }

  /**
   * Finds and shows the message a pin's service message pinned, as it is now; `undefined` once it
   * was deleted.
   */
  #findPinnedSupergroupMessage(
    chat: SupergroupChatKey,
    { pinnedMessageId }: MessagePinnedContent,
    observerId: number,
  ): BotApiPinnedSupergroupMessage | undefined {
    const pinnedMessage = this.#messages.findChatMessage(chat, pinnedMessageId);
    return pinnedMessage === undefined
      ? undefined
      : this.#viewPinnedSupergroupMessage(pinnedMessage, observerId);
  }

  /**
   * Shows a pinned supergroup message as a pin's service message and `getChat` show it, without
   * its reply. A pinned message is never a service message.
   */
  #viewPinnedSupergroupMessage(
    message: SupergroupMessage,
    observerId: number,
  ): BotApiPinnedSupergroupMessage {
    if (!isSupergroupContentMessage(message)) {
      throw new Error(`Service message ${message.id} cannot be pinned`);
    }
    return projectPinnedSupergroupMessage(this.#observeSupergroupMessage(message, observerId));
  }

  /** Resolves what a member's projection of a committed supergroup message needs. */
  #observeSupergroupMessage<Message extends SupergroupMessage>(
    message: Message,
    observerId: number,
  ): ObservedSupergroupMessage<Message> {
    const supergroup = this.#sharedChats.getSharedChat(message.chat.chatId);
    if (supergroup?.kind !== 'supergroup') {
      throw new Error(`Supergroup ${message.chat.chatId} of message ${message.id} does not exist`);
    }
    return {
      message,
      supergroup,
      sender: this.#findSupergroupMessageSender(message.sender, message.id),
      messageId: this.#requireSupergroupMessageId(message.chat, message.id),
      context: this.#resolveProjectionContext(message, observerId),
    };
  }

  /**
   * The ID a message box gives a message, which every committed message has in the boxes it was
   * numbered in, and keeps once deleted.
   */
  #requireMessageId(boxOwnerId: number, messageId: CanonicalMessageId): number {
    const observerMessageId = this.#messageBoxes.getMessageId(boxOwnerId, messageId);
    if (observerMessageId === undefined) {
      throw new Error(`Message ${messageId} is not numbered in the message box of ${boxOwnerId}`);
    }
    return observerMessageId;
  }

  /** The ID by which the bot of a private conversation sees one of the conversation's messages. */
  #requirePrivateBotMessageId(chat: PrivateChatKey, messageId: CanonicalMessageId): number {
    return this.#requireMessageId(
      privateChatMessagePolicy.getObserverBoxOwnerId(chat, 'bot'),
      messageId,
    );
  }

  /** The ID by which every member of a supergroup sees one of its messages. */
  #requireSupergroupMessageId(chat: SupergroupChatKey, messageId: CanonicalMessageId): number {
    return this.#requireMessageId(
      supergroupMessagePolicy.getObserverBoxOwnerId(chat, 'member'),
      messageId,
    );
  }

  #findSupergroupMessageSender(
    sender: SupergroupMessageSender,
    messageId: CanonicalMessageId,
  ): BotApiUser {
    const user = this.#findUser(sender.kind === 'account' ? sender.accountId : sender.botId);
    if (user === undefined) {
      throw new Error(`Sender of message ${messageId} does not exist`);
    }
    return user;
  }

  /** Looks up the account a query names, which exists as long as the session does. */
  #findAccountProfile(accountId: number, queryDescription: string) {
    const account = this.#accounts.getById(accountId);
    if (account === undefined) {
      throw new Error(`Account ${accountId} of ${queryDescription} does not exist`);
    }
    return account.profile;
  }

  /** Shows an account or a bot as messages show users. */
  #findUser(userId: number): BotApiUser | undefined {
    const account = this.#accounts.getById(userId);
    if (account !== undefined) {
      return account.profile;
    }
    const bot = this.#bots.getById(userId);
    return bot === undefined ? undefined : projectBotAsUser(bot.profile);
  }

  /**
   * Shows a private message as the message another one replies to shows it: without its own
   * reply, and, for a pin, with the pinned message unless it was deleted.
   */
  #viewRepliedPrivateMessage(message: PrivateMessage): BotApiRepliedPrivateMessage {
    const pinnedMessage = message.content.kind === 'message_pinned'
      ? this.#findPinnedPrivateMessage(message.chat, message.content)
      : undefined;
    return projectRepliedPrivateMessageForBot({
      ...this.#observePrivateMessage(message),
      ...(pinnedMessage === undefined ? {} : { pinnedMessage }),
    });
  }

  /**
   * Finds and shows the message a pin's service message pinned, as it is now; `undefined` once it
   * was deleted.
   */
  #findPinnedPrivateMessage(
    chat: PrivateChatKey,
    { pinnedMessageId }: MessagePinnedContent,
  ): BotApiPinnedPrivateMessage | undefined {
    const pinnedMessage = this.#messages.findChatMessage(chat, pinnedMessageId);
    return pinnedMessage === undefined ? undefined : this.#viewPinnedPrivateMessage(pinnedMessage);
  }

  /**
   * Shows a pinned private message as a pin's service message and `getChat` show it, without its
   * reply. A pinned message is never a service message.
   */
  #viewPinnedPrivateMessage(message: PrivateMessage): BotApiPinnedPrivateMessage {
    if (!isPrivateContentMessage(message)) {
      throw new Error(`Service message ${message.id} cannot be pinned`);
    }
    return projectPinnedPrivateMessageForBot(this.#observePrivateMessage(message));
  }

  /**
   * Resolves what the projection of a committed private message for the bot of its conversation
   * needs: its participants exist, and it is numbered in the bot's message box.
   */
  #observePrivateMessage<Message extends PrivateMessage>(
    message: Message,
  ): ObservedPrivateMessage<Message> {
    const { accountId, botId: observingBotId } = message.chat.conversation;
    const account = this.#accounts.getById(accountId);
    if (account === undefined) {
      throw new Error(`Account ${accountId} of message ${message.id} does not exist`);
    }
    const bot = this.#bots.getById(observingBotId);
    if (bot === undefined) {
      throw new Error(`Bot ${observingBotId} of message ${message.id} does not exist`);
    }
    return {
      message,
      account: account.profile,
      bot: bot.profile,
      observerMessageId: this.#requirePrivateBotMessageId(message.chat, message.id),
      context: this.#resolveProjectionContext(message, observingBotId),
    };
  }

  /**
   * Resolves what the projection of a committed bot-to-bot private message for one of the
   * conversation's bots needs: both bots exist, and it is numbered in the observer's message box.
   */
  #observeBotToBotPrivateMessage(
    message: BotToBotPrivateMessage,
    observerBotId: number,
  ): ObservedBotToBotPrivateMessage {
    const { chat, sender } = message;
    return {
      message,
      sender: this.#requireBotProfile(sender.botId, message.id),
      peer: this.#requireBotProfile(
        getBotToBotConversationPeerId(chat.conversation, observerBotId),
        message.id,
      ),
      observerMessageId: this.#requireMessageId(
        botToBotPrivateChatMessagePolicy.getObserverBoxOwnerId(chat, observerBotId),
        message.id,
      ),
      context: this.#resolveProjectionContext(message, observerBotId),
    };
  }

  /** Looks up a bot of a committed message, which exists as long as the session does. */
  #requireBotProfile(botId: number, messageId: CanonicalMessageId) {
    const bot = this.#bots.getById(botId);
    if (bot === undefined) {
      throw new Error(`Bot ${botId} of message ${messageId} does not exist`);
    }
    return bot.profile;
  }

  /**
   * Resolves the users a message mentions, the bot it was sent through, a forward's original
   * sender, its files or poll, and the members a service message names, as the observer sees them.
   */
  #resolveProjectionContext(message: ChatMessage, observerId: number) {
    const context = {
      observerId,
      mentionedUsers: this.#findMentionedUsers(message),
      ...this.#resolveProvenance(message),
      ...(message.externalReply === undefined ? {} : {
        externalReply: this.#resolveExternalReply(message.externalReply, observerId, message),
      }),
    };
    const { content } = message;
    if (isFileMessageContent(content)) {
      return {
        ...context,
        contentFile: this.#observeFile(content.fileId, observerId, message.id),
      };
    }
    switch (content.kind) {
      case 'text':
      case 'contact':
      case 'location':
      case 'invoice':
        return context;
      case 'rich_message':
        return {
          ...context,
          richMessageFiles: this.#observeRichMessageFiles(content, observerId, message.id),
        };
      case 'poll':
        return {
          ...context,
          poll: this.#observePoll(this.#findPoll(content.pollId, message), {
            observerId,
            pollMessage: message,
          }),
        };
      case 'members_joined':
        return { ...context, changedMembers: this.#findChangedMembers(content.memberIds, message) };
      case 'member_left':
        return {
          ...context,
          changedMembers: this.#findChangedMembers([content.memberId], message),
        };
      case 'title_changed':
      case 'message_pinned':
      case 'users_shared':
      case 'chat_shared':
      case 'web_app_data':
      case 'successful_payment':
        return context;
      default: {
        const unhandledContent: never = content;
        throw new Error(`Unhandled message content: ${JSON.stringify(unhandledContent)}`);
      }
    }
  }

  /**
   * Looks up where a message came from: the inline bot that it, or a forward's original, was sent
   * through, and the original sender of a forward.
   */
  #resolveProvenance(
    message: ChatMessage,
  ): { readonly viaBot?: BotApiBotUser; readonly forwardSender?: BotApiUser } {
    const viaBotId = message.viaBot?.botId ?? message.forwardInfo?.viaBotId;
    const forwardSender = message.forwardInfo === undefined
      ? undefined
      : this.#findOriginSender(message.forwardInfo, message);
    return {
      ...(viaBotId === undefined ? {} : { viaBot: this.#findViaBot(viaBotId, message) }),
      ...(forwardSender === undefined ? {} : { forwardSender }),
    };
  }

  /**
   * Looks up what a reply to a message of another chat shows of it: its original sender and
   * supergroup, which exist as long as the session does, and its media as the observer knows it,
   * or its poll as it is now.
   */
  #resolveExternalReply(
    { origin, supergroupMessage, media }: ExternalReply,
    observerId: number,
    message: ChatMessage,
  ): ExternalReplyProjectionContext {
    const originSender = this.#findOriginSender(origin, message);
    let supergroup: Supergroup | undefined;
    if (supergroupMessage !== undefined) {
      const chat = this.#sharedChats.getSharedChat(supergroupMessage.chatId);
      if (chat?.kind !== 'supergroup') {
        throw new Error(
          `Supergroup ${supergroupMessage.chatId} of the reply of ${message.id} does not exist`,
        );
      }
      supergroup = chat;
    }
    return {
      ...(originSender === undefined ? {} : { originSender }),
      ...(supergroup === undefined ? {} : { supergroup }),
      ...this.#observeExternalReplyMedia(media, observerId, message),
    };
  }

  /**
   * Resolves what an observer sees of the media of a reply to another chat: the file of replied
   * media or a replied sticker, or the replied poll; a contact, location, or invoice needs nothing
   * resolved.
   */
  #observeExternalReplyMedia(
    media: ExternalReply['media'],
    observerId: number,
    message: ChatMessage,
  ): Pick<ExternalReplyProjectionContext, 'mediaFile' | 'poll'> {
    switch (media?.kind) {
      case undefined:
      case 'contact':
      case 'location':
      case 'invoice':
        return {};
      case 'poll':
        return { poll: this.#observePoll(this.#findPoll(media.pollId, message), { observerId }) };
      case 'photo':
      case 'document':
      case 'video':
      case 'voice':
      case 'audio':
      case 'sticker':
        return { mediaFile: this.#observeFile(media.fileId, observerId, message.id) };
      default: {
        const unhandledMedia: never = media;
        throw new Error(`Unhandled external reply media: ${JSON.stringify(unhandledMedia)}`);
      }
    }
  }

  /** Looks up the poll a message shows, which exists as long as the session does. */
  #findPoll(pollId: PollId, message: ChatMessage): Poll {
    const poll = this.#polls.getPoll(pollId);
    if (poll === undefined) {
      throw new Error(`Poll ${pollId} of message ${message.id} does not exist`);
    }
    return poll;
  }

  /**
   * Resolves what an observer sees of a poll: a quiz's solution, as `showsQuizSolution` decides,
   * with the users its explanation mentions, which sending the quiz verified exist.
   */
  #observePoll(poll: Poll, observation: PollObservation): ObservedPoll {
    const showsSolution = showsQuizSolution(poll, observation);
    const explanationMentionedUsers = new Map<number, BotApiUser>();
    if (showsSolution && poll.type.kind === 'quiz') {
      for (const entity of poll.type.explanation.entities) {
        if (entity.type !== 'text_mention') {
          continue;
        }
        const user = this.#findUser(entity.userId);
        if (user === undefined) {
          throw new Error(`User ${entity.userId} mentioned in poll ${poll.id} does not exist`);
        }
        explanationMentionedUsers.set(entity.userId, user);
      }
    }
    return { poll, showsQuizSolution: showsSolution, explanationMentionedUsers };
  }

  /** Looks up the inline bot a message was sent through, which exists as long as the session does. */
  #findViaBot(botId: number, message: ChatMessage): BotApiBotUser {
    const bot = this.#bots.getById(botId);
    if (bot === undefined) {
      throw new Error(`Inline bot ${botId} of message ${message.id} does not exist`);
    }
    return projectBotAsUser(bot.profile);
  }

  /**
   * Looks up who wrote the original of a forward or of a message of another chat that a message
   * replies to, which exists as long as the session does. Returns `undefined` for a hidden user,
   * whose origin shows only a name.
   */
  #findOriginSender(
    { originalSender }: MessageForwardInfo,
    message: ChatMessage,
  ): BotApiUser | undefined {
    if (originalSender.kind === 'hidden_user') {
      return undefined;
    }
    const sender = this.#findUser(originalSender.userId);
    if (sender === undefined) {
      throw new Error(
        `Original sender ${originalSender.userId} of message ${message.id} does not exist`,
      );
    }
    return sender;
  }

  /** Looks up the members a service message names, which exist as long as the session does. */
  #findChangedMembers(memberIds: readonly number[], message: ChatMessage): BotApiUser[] {
    return memberIds.map((memberId) => {
      const user = this.#findUser(memberId);
      if (user === undefined) {
        throw new Error(`Member ${memberId} named by message ${message.id} does not exist`);
      }
      return user;
    });
  }

  /** Observes the files of a rich message's media blocks, by stored file. */
  #observeRichMessageFiles(
    richMessage: RichMessage,
    observerId: number,
    messageId: CanonicalMessageId,
  ): ReadonlyMap<StoredFileId, ObservedFile> {
    return new Map(
      listRichMessageFiles(richMessage).map(({ file }) => [
        file,
        this.#observeFile(file, observerId, messageId),
      ]),
    );
  }

  #observeFile(
    fileId: StoredFileId,
    observerId: number,
    messageId: CanonicalMessageId,
  ): ObservedFile {
    const file = this.#files.getFile(fileId);
    if (file === undefined) {
      throw new Error(`File ${fileId} of message ${messageId} does not exist`);
    }
    const observerFileId = this.#files.getOrAssignObserverFileId(observerId, fileId);
    const thumbnail = getStoredFileThumbnail(file);
    if (thumbnail === undefined) {
      return { file, observerFileId };
    }
    return {
      file,
      observerFileId,
      observerThumbnailFileId: this.#files.getOrAssignObserverFileId(observerId, thumbnail.id),
    };
  }

  /**
   * Looks up the users a message's text, caption, or rich message mentions by ID, which sending
   * the message verified exist.
   */
  #findMentionedUsers(message: ChatMessage): ReadonlyMap<number, BotApiUser> {
    const { content } = message;
    return this.#findUsersMentionedIn(
      content.kind === 'rich_message'
        ? getRichMessageMentionedUserIds(content)
        : getTextMentionedUserIds(getContentText(content)),
      `message ${message.id}`,
    );
  }

  /** Looks up users that text mentions by ID, which normalizing the text verified exist. */
  #findUsersMentionedIn(
    mentionedUserIds: readonly number[],
    textDescription: string,
  ): ReadonlyMap<number, BotApiUser> {
    const mentionedUsers = new Map<number, BotApiUser>();
    for (const userId of mentionedUserIds) {
      const user = this.#findUser(userId);
      if (user === undefined) {
        throw new Error(`User ${userId} mentioned in ${textDescription} does not exist`);
      }
      mentionedUsers.set(userId, user);
    }
    return mentionedUsers;
  }
}

/** The IDs of the users that text mentions by ID, in the order of its entities. */
function getTextMentionedUserIds({ entities }: FormattedText): readonly number[] {
  return entities.flatMap((entity) => entity.type === 'text_mention' ? [entity.userId] : []);
}
