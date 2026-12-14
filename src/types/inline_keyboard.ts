import type { ButtonAppearance } from './button_appearance.ts';

/** The most bytes of UTF-8 callback data Telegram accepts on one button. */
export const MAX_CALLBACK_DATA_BYTES = 64;

/** The Bot API's documented limit on the text a copy-text button copies. */
export const MAX_COPIED_TEXT_LENGTH = 256;

/** A button that sends its callback data to the message's bot when a user presses it. */
interface CallbackInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'callback';
  readonly text: string;
  readonly callbackData: string;
}

/** A button that opens a URL on the user's device, without involving the bot. */
interface UrlInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'url';
  readonly text: string;
  readonly url: string;
}

/** A button that copies text to the user's clipboard, without involving the bot. */
interface CopyTextInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'copy_text';
  readonly text: string;
  readonly copiedText: string;
}

/** The kinds of chats a user may choose to start an inline query in, as TDLib's `targetChatTypes`. */
interface InlineQueryChatTypes {
  readonly allowsUserChats: boolean;
  readonly allowsBotChats: boolean;
  readonly allowsGroupChats: boolean;
  readonly allowsChannelChats: boolean;
}

/** Whether a user may choose some chat, which TDLib requires of a switch-inline button. */
export function allowsSomeInlineQueryChat(chatTypes: InlineQueryChatTypes): boolean {
  return chatTypes.allowsUserChats || chatTypes.allowsBotChats || chatTypes.allowsGroupChats ||
    chatTypes.allowsChannelChats;
}

/** Whether a user may choose any chat, as a plain `switch_inline_query` button lets it. */
export function allowsEveryInlineQueryChat(chatTypes: InlineQueryChatTypes): boolean {
  return chatTypes.allowsUserChats && chatTypes.allowsBotChats && chatTypes.allowsGroupChats &&
    chatTypes.allowsChannelChats;
}

/**
 * Where a switch-inline button starts its inline query: in the message's own chat, or in a chat
 * the user chooses among the allowed kinds.
 */
export type InlineQuerySwitchTarget =
  | { readonly kind: 'current_chat' }
  | { readonly kind: 'chosen_chat'; readonly chatTypes: InlineQueryChatTypes };

/**
 * A button that puts the bot's username and a query into the input field of a chat, so that the
 * user can send the message's bot an inline query. Pressing it involves only the user's client;
 * tests send the inline query itself.
 */
interface SwitchInlineQueryInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'switch_inline_query';
  readonly text: string;
  /** The query put after the bot's username; empty for the username alone. */
  readonly query: string;
  readonly target: InlineQuerySwitchTarget;
}

/**
 * A button that opens an HTTPS page as a user Telegram has authorized for the page's site, in
 * place of the Telegram Login Widget. Telegram's servers and the user's client authorize the user;
 * the bot is not involved.
 */
interface LoginUrlInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'login_url';
  readonly text: string;
  readonly url: string;
  /** The text the button shows in forwards of its message; omitted to keep its text. */
  readonly forwardText?: string;
  /**
   * The username, without `@`, of the bot whose domain the site must be linked to and which the
   * user authorizes; omitted for the bot that sent the message. Sending checks that it names a
   * bot; as on Telegram, its letter case does not matter.
   */
  readonly authorizingBotUsername?: string;
  /** Whether authorizing the user also asks the user to let the bot send it messages. */
  readonly requestsWriteAccess: boolean;
}

/** A button that opens a Web App of the message's bot in the user's client. */
interface WebAppInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'web_app';
  readonly text: string;
  /** The HTTPS page the Web App opens. */
  readonly url: string;
}

/** A button that does nothing when pressed. */
interface DisabledInlineKeyboardButton extends ButtonAppearance {
  readonly kind: 'disabled';
  readonly text: string;
}

export type InlineKeyboardButton =
  | CallbackInlineKeyboardButton
  | UrlInlineKeyboardButton
  | CopyTextInlineKeyboardButton
  | SwitchInlineQueryInlineKeyboardButton
  | LoginUrlInlineKeyboardButton
  | WebAppInlineKeyboardButton
  | DisabledInlineKeyboardButton;

/** Rows of buttons shown below a message. A keyboard has at least one row and no empty rows. */
export type InlineKeyboard = readonly (readonly InlineKeyboardButton[])[];
