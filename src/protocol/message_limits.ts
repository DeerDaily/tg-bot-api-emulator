/** The most characters of message text that Telegram accepts, counted by code point. */
export const MAX_TEXT_MESSAGE_LENGTH = 4_096;

/** The most characters of a contact's first or last name, as TDLib's `contact` documents. */
export const MAX_CONTACT_NAME_LENGTH = 64;

/** The most messages an album holds, as Telegram's servers limit it. */
export const MAX_ALBUM_MESSAGE_COUNT = 10;

/** The most characters of query text that Telegram's clients send. */
export const MAX_INLINE_QUERY_LENGTH = 256;

/** The widest horizontal accuracy radius, in meters, that TDLib's `Location` keeps. */
export const MAX_HORIZONTAL_ACCURACY_METERS = 1500;

/** The most options a poll has, as TDLib's `poll_answer_count_max` limits it. */
export const MAX_POLL_OPTION_COUNT = 12;

/** The shortest and longest a poll sent with `open_period` stays open, in seconds. */
export const MIN_POLL_OPEN_PERIOD_SECONDS = 5;
export const MAX_POLL_OPEN_PERIOD_SECONDS = 2_628_000;

/** The most characters of a quiz's explanation, counted by code point. */
export const MAX_QUIZ_EXPLANATION_LENGTH = 200;
