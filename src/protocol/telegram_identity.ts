export const MIN_TELEGRAM_USER_ID = 1;
export const MAX_TELEGRAM_USER_ID = 0xff_ffff_ffff;

/** Supergroups and channels share one range of chat IDs, which Bot API marks with a `-100` prefix. */
export const MIN_SUPERGROUP_OR_CHANNEL_ID = -1_997_852_516_352;
export const MAX_SUPERGROUP_OR_CHANNEL_ID = -1_000_000_000_001;

/** The most characters of a Telegram username. */
export const MAX_TELEGRAM_USERNAME_LENGTH = 32;

/**
 * An ASCII letter, then ASCII letters and digits, each of which may follow a single underscore, so
 * that an underscore is never last nor doubled.
 */
export const TELEGRAM_USERNAME_PATTERN = /^[A-Za-z](?:_?[A-Za-z0-9])*$/;
