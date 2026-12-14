import {
  botApiError,
  type BotApiMethodAnswer,
  type BotApiOrdinaryErrorCode,
} from '../method_call.ts';

/**
 * A Bot API error as a template over the details of one failure: its HTTP status and description
 * may each vary with the details, as an upload's limit does with the session's Bot API server.
 *
 * Catalogue descriptions follow TDLib
 * (https://github.com/tdlib/td/commit/bc9c263e2bfee06aaab41e82db51a103376030bc), the official Bot
 * API server (https://github.com/tdlib/telegram-bot-api/commit/e3e9dd8e5b3d7ab8537cd5a10dc31d5ffa8f82d1),
 * Telegram MTProto method documentation, and observed Bot API responses, with emulator-specific
 * wording noted where Telegram has no open-source error string or accepts invalid input that the
 * emulator rejects.
 */
export interface BotApiErrorTemplate<Details> {
  readonly status: (details: Details) => BotApiOrdinaryErrorCode;
  readonly description: (details: Details) => string;
}

/** An error whose status and description never vary. */
export type FixedBotApiError = BotApiErrorTemplate<void>;

export function fixedBotApiError(
  status: BotApiOrdinaryErrorCode,
  description: string,
): FixedBotApiError {
  return {
    status: () => status,
    description: () => description,
  };
}

/** Telegram's answer with an error of the catalogue, for a failure with these details. */
export function presentBotApiError<Details>(
  template: BotApiErrorTemplate<Details>,
  details: Details,
): BotApiMethodAnswer {
  return botApiError(template.status(details), template.description(details));
}

/** Telegram's answer with an error of the catalogue whose status and description never vary. */
export function presentFixedBotApiError(template: FixedBotApiError): BotApiMethodAnswer {
  return presentBotApiError(template, undefined);
}
