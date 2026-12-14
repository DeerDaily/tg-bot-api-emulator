import type { DefaultAdministratorRights } from './bot_default_administrator_rights.ts';
import type { ButtonAppearance } from './button_appearance.ts';
import type { GeoLocation } from './geo_location.ts';
import type { InlineKeyboard } from './inline_keyboard.ts';
import type { SpecifiedAccountPoll } from './poll.ts';

/**
 * A request that the user choose users to share with the bot, as the Bot API's
 * `KeyboardButtonRequestUsers` describes it.
 */
export interface ReplyKeyboardUsersRequest {
  readonly kind: 'users';
  /** Identifies the request in the service message that shares the users. */
  readonly requestId: number;
  /** Requires bots when `true` and other users when `false`; omitted for either. */
  readonly userIsBot?: boolean;
  /** Requires Premium users when `true` and other users when `false`; omitted for either. */
  readonly userIsPremium?: boolean;
  /** How many users the user may choose, from 1 to 10. */
  readonly maxQuantity: number;
  readonly requestsName: boolean;
  readonly requestsUsername: boolean;
  readonly requestsPhoto: boolean;
}

/**
 * A request that the user choose a chat to share with the bot, as the Bot API's
 * `KeyboardButtonRequestChat` describes it.
 */
export interface ReplyKeyboardChatRequest {
  readonly kind: 'chat';
  /** Identifies the request in the service message that shares the chat. */
  readonly requestId: number;
  /** Requires a channel rather than a group. */
  readonly chatIsChannel: boolean;
  /** Requires a forum when `true` and another chat when `false`; omitted for either. */
  readonly chatIsForum?: boolean;
  /** Requires a public chat when `true` and a private one when `false`; omitted for either. */
  readonly chatHasUsername?: boolean;
  /** Requires a chat the user created. */
  readonly chatIsCreated: boolean;
  /**
   * The rights the user must have in the chat, kept for the chat's kind as TDLib's
   * `AdministratorRights` keeps them; omitted for no requirement.
   */
  readonly userAdministratorRights?: DefaultAdministratorRights;
  /** The rights the bot must have in the chat, kept as `userAdministratorRights` is. */
  readonly botAdministratorRights?: DefaultAdministratorRights;
  /** Requires a chat of which the bot is a member. */
  readonly botIsMember: boolean;
  readonly requestsTitle: boolean;
  readonly requestsUsername: boolean;
  readonly requestsPhoto: boolean;
}

/**
 * What a reply keyboard button asks the user's client to do instead of sending the button's text:
 * share the user's contact or location, create a poll, open a Web App, or share users or a chat.
 * TDLib allows such buttons only in private chats.
 */
export type ReplyKeyboardButtonRequest =
  | { readonly kind: 'contact' }
  | { readonly kind: 'location' }
  | {
    readonly kind: 'poll';
    /** The only type of poll the user may create; omitted for either. */
    readonly pollType?: 'quiz' | 'regular';
  }
  | {
    readonly kind: 'web_app';
    /** The HTTPS page the Web App opens. */
    readonly url: string;
  }
  | ReplyKeyboardUsersRequest
  | ReplyKeyboardChatRequest;

/**
 * What the user's client answers a reply keyboard button's request with, by the request's kind:
 * the location the client reports, the users the user chose, the chat the user chose, the poll
 * the user created, or the data the Web App sent. A button that requests the user's contact takes
 * no answer, as the client shares the user's own contact.
 */
export type ReplyKeyboardRequestAnswer =
  | { readonly kind: 'location'; readonly location: GeoLocation }
  | {
    readonly kind: 'users';
    /** The chosen users' IDs, in the order the user chose them. */
    readonly userIds: readonly number[];
  }
  | { readonly kind: 'chat'; readonly chatId: number }
  | { readonly kind: 'poll'; readonly poll: SpecifiedAccountPoll }
  | {
    readonly kind: 'web_app';
    /** The string the Web App passed to `Telegram.WebApp.sendData`, as it passed it. */
    readonly data: string;
  };

/** The most UTF-8 bytes of data a Web App may send, as `Telegram.WebApp.sendData` allows. */
const MAX_WEB_APP_DATA_BYTES = 4_096;

const utf8Encoder = new TextEncoder();

/**
 * Whether a Web App can send the data to the bot: Telegram's `telegram-web-app.js` throws
 * `WebAppDataInvalid` from `sendData` for empty data and for data longer than 4096 bytes in UTF-8,
 * so no message reaches the bot. What the data means is the Web App's and the bot's business.
 */
export function isSendableWebAppData(data: string): boolean {
  return data.length > 0 && utf8Encoder.encode(data).length <= MAX_WEB_APP_DATA_BYTES;
}

/**
 * Whether a poll the user created is of the type a `request_poll` button allows, as Telegram's
 * clients lock the poll creation form's quiz switch when the button names a type.
 */
export function isRequestedPollType(
  request: Extract<ReplyKeyboardButtonRequest, { readonly kind: 'poll' }>,
  poll: SpecifiedAccountPoll,
): boolean {
  return request.pollType === undefined || request.pollType === poll.type.kind;
}

/**
 * A reply keyboard button, which sends its text to the chat as the user's message, or asks the
 * user's client to do what its request describes.
 */
export interface ReplyKeyboardButton extends ButtonAppearance {
  readonly text: string;
  /** Omitted for a button that sends its text. */
  readonly request?: ReplyKeyboardButtonRequest;
}

/**
 * A custom keyboard that the recipient's client shows in place of its letter keyboard. The
 * keyboard has at least one row and no empty rows.
 */
export interface ReplyKeyboard {
  readonly kind: 'reply_keyboard';
  readonly rows: readonly (readonly ReplyKeyboardButton[])[];
  /** Keeps the keyboard shown even when the client would otherwise hide it. */
  readonly isPersistent: boolean;
  /** Fits the keyboard's height to its rows instead of the letter keyboard's height. */
  readonly resizesToFit: boolean;
  /**
   * Hides the keyboard once a button is pressed; the keyboard stays available and can be shown
   * again, as on Telegram.
   */
  readonly isOneTime: boolean;
  /** Shown in the input field while the keyboard is shown; omitted for the client's default. */
  readonly inputFieldPlaceholder?: string;
  /**
   * The Bot API's `selective`: in a group, applies the markup only to the users the message
   * mentions and the sender of the message of the chat that it replies to, rather than to every
   * member. As in TDLib's `get_reply_markup`, it has no effect in private chats.
   */
  readonly isSelective: boolean;
}

/** A request that the recipient's client show a reply interface to the message. */
interface ForcedReply {
  readonly kind: 'forced_reply';
  /** Shown in the input field while replying; omitted for the client's default. */
  readonly inputFieldPlaceholder?: string;
  /** As `ReplyKeyboard` describes it. */
  readonly isSelective: boolean;
}

/**
 * What a message asks its recipient's client to show in place of the usual input. The chat keeps
 * showing it until a later message replaces or removes it, or the message is deleted.
 */
export type ReplyInterface = ReplyKeyboard | ForcedReply;

/** A request that the recipient's client remove the reply keyboard it shows. */
interface ReplyKeyboardRemoval {
  readonly kind: 'reply_keyboard_removal';
  /** As `ReplyKeyboard` describes it. */
  readonly isSelective: boolean;
}

/**
 * Reply markup other than an inline keyboard: it changes the reply interface of the recipient's
 * client instead of adding buttons to the message.
 */
export type ReplyInterfaceMarkup = ReplyInterface | ReplyKeyboardRemoval;

/** Why a press names no single button of a reply keyboard. */
export type ReplyKeyboardButtonSelectionFailureReason =
  /** No button has the press's text. */
  | 'reply_keyboard_button_not_found'
  /** Every button with the text requests something, and the press answers nothing. */
  | 'reply_keyboard_button_answer_missing'
  /** No button with the text has a request that takes the press's kind of answer. */
  | 'reply_keyboard_button_answer_not_requested'
  /** Buttons with the text that request different things all take the press's answer, or none. */
  | 'reply_keyboard_button_ambiguous';

export type ReplyKeyboardButtonSelection =
  | { readonly selected: true; readonly button: ReplyKeyboardButton }
  | { readonly selected: false; readonly reason: ReplyKeyboardButtonSelectionFailureReason };

/**
 * Selects the button of a reply keyboard that a press names by its text and the kind of its
 * answer, `undefined` for a press that answers nothing. A Telegram user presses a button by its
 * place on the keyboard, but a press names it by its text, which buttons may share, so of the
 * buttons with the text it selects those that take the press's kind of answer: a button whose
 * request takes an answer of that kind, or, for a press without an answer, a button that sends its
 * text or shares the user's own contact.
 *
 * Buttons left that request the same thing act the same, so the first in row order is selected.
 * Buttons left that request different things, such as a text button and a contact button, users
 * requests with different IDs or criteria, poll requests of different types, or Web Apps at
 * different URLs, are ambiguous: the press is refused rather than selecting one whose request the
 * user may not have meant. The selected button's request still decides whether it accepts the
 * answer.
 */
export function selectReplyKeyboardButton(
  replyKeyboard: ReplyKeyboard,
  text: string,
  answerKind: ReplyKeyboardRequestAnswer['kind'] | undefined,
): ReplyKeyboardButtonSelection {
  const buttonsWithText = replyKeyboard.rows.flat().filter((button) => button.text === text);
  if (buttonsWithText.length === 0) {
    return { selected: false, reason: 'reply_keyboard_button_not_found' };
  }
  const [button, ...otherButtons] = buttonsWithText.filter((candidate) =>
    getTakenAnswerKind(candidate.request) === answerKind
  );
  if (button === undefined) {
    return {
      selected: false,
      reason: answerKind === undefined
        ? 'reply_keyboard_button_answer_missing'
        : 'reply_keyboard_button_answer_not_requested',
    };
  }
  if (
    otherButtons.some((other) => !isSameReplyKeyboardButtonRequest(button.request, other.request))
  ) {
    return { selected: false, reason: 'reply_keyboard_button_ambiguous' };
  }
  return { selected: true, button };
}

/**
 * The kind of answer a button's request takes; `undefined` for a button that takes none: one that
 * sends its text, or one that shares the user's own contact.
 */
function getTakenAnswerKind(
  request: ReplyKeyboardButtonRequest | undefined,
): ReplyKeyboardRequestAnswer['kind'] | undefined {
  return request?.kind === 'contact' ? undefined : request?.kind;
}

/**
 * Whether two buttons request the same thing, so that pressing either with the same answer has
 * the same outcome; `undefined` stands for a button that sends its text. Requests are compared
 * field by field, so that a field a request kind gains is compared too: sets, such as
 * administrator rights, by their elements, and other values by identity, under which distinct
 * objects differ, so that buttons are refused as ambiguous rather than conflated.
 */
function isSameReplyKeyboardButtonRequest(
  first: ReplyKeyboardButtonRequest | undefined,
  second: ReplyKeyboardButtonRequest | undefined,
): boolean {
  if (first === undefined || second === undefined) {
    return first === second;
  }
  const firstFields = getSpecifiedFields(first);
  const secondFields = new Map(getSpecifiedFields(second));
  return firstFields.length === secondFields.size &&
    firstFields.every(([name, value]) =>
      secondFields.has(name) && isSameRequestFieldValue(value, secondFields.get(name))
    );
}

/** A request's fields, without those its kind leaves unspecified. */
function getSpecifiedFields(request: ReplyKeyboardButtonRequest): [string, unknown][] {
  return Object.entries(request).filter(([, value]) => value !== undefined);
}

function isSameRequestFieldValue(first: unknown, second: unknown): boolean {
  if (first instanceof Set && second instanceof Set) {
    return first.size === second.size && [...first].every((element) => second.has(element));
  }
  return first === second;
}

/**
 * Whether a group message's reply interface markup applies to a member, as TDLib's
 * `get_reply_markup` decides for received markup: markup that is not selective applies to every
 * member, and selective markup only to a member whom the message mentions or whose message it
 * replies to, which Telegram marks as mentioning the member.
 */
export function appliesReplyInterfaceTo(
  { isSelective }: ReplyInterfaceMarkup,
  { mentionsMember, repliesToMember }: {
    readonly mentionsMember: boolean;
    readonly repliesToMember: boolean;
  },
): boolean {
  return !isSelective || mentionsMember || repliesToMember;
}

/**
 * The reply markup a bot sends with a message: an inline keyboard on the message, or a change of
 * the recipient's reply interface, but not both.
 */
export type BotMessageReplyMarkup =
  | { readonly inlineKeyboard?: InlineKeyboard; readonly replyInterfaceMarkup?: never }
  | { readonly inlineKeyboard?: never; readonly replyInterfaceMarkup: ReplyInterfaceMarkup };
