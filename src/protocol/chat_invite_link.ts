/**
 * The start of every invite link, as TDLib's `LinkManager::get_dialog_invite_link` writes one: the
 * `t.me` URL, then `+` and the link's hash.
 */
export const INVITE_LINK_PREFIX = 'https://t.me/+';

/**
 * The most characters of an invite link's name, which TDLib's `MAX_INVITE_LINK_TITLE_LENGTH`
 * keeps as Telegram's servers limit it.
 */
export const MAX_INVITE_LINK_NAME_LENGTH = 32;

/**
 * The greatest member limit of an invite link, which TDLib's `createChatInviteLink` documents as
 * 0-99999 and the Bot API as 1-99999.
 */
export const MAX_INVITE_LINK_MEMBER_LIMIT = 99_999;

/** How many characters a link's hash has, as long as the hashes of Telegram's links. */
export const INVITE_LINK_HASH_LENGTH = 16;

/** The characters of `base64url`, which TDLib's `is_base64url_characters` accepts in a hash. */
export const INVITE_LINK_BASE64URL_CHARACTERS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * The hash of an invite link, which follows `https://t.me/+` in the link: 16 characters of the
 * `base64url` alphabet, as TDLib's `is_base64url_characters` accepts them.
 */
export const INVITE_LINK_HASH_PATTERN = /^[A-Za-z0-9_-]{16}$/;

/** An invite link of a supergroup, as Telegram shows it to its creator. */
export const INVITE_LINK_URL_PATTERN = /^https:\/\/t\.me\/\+[A-Za-z0-9_-]{16}$/;
