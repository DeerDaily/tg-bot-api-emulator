import type { QueueableServerErrorCode } from '../protocol/bot_control.ts';

export type { QueueableServerErrorCode };

/**
 * Server error answers that a test queues for a bot's next Bot API calls, so that the bot's
 * handling of failed calls, such as retrying them, can be tested deterministically. They inject
 * faults; they do not reproduce when Telegram fails calls.
 */
export interface QueuedServerErrorResponses {
  /**
   * The Bot API method whose calls receive the answers, by its current name; omitted for calls of
   * any method.
   */
  readonly methodName?: string;
  /** The HTTP status and `error_code` of every answer. */
  readonly errorCode: QueueableServerErrorCode;
  /** How many of the next matching calls still receive an answer; always positive. */
  readonly remainingCount: number;
}
