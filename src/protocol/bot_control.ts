/**
 * The deployment of the official Bot API server whose upload limits a session's bots meet:
 * `cloud` for `api.telegram.org`, and `local` for a self-hosted server started with `--local`.
 */
export const UPLOAD_PROFILES = ['cloud', 'local'] as const;

/**
 * The deployment of the official Bot API server whose upload limits a session's bots meet:
 * `cloud` for the server Telegram hosts at `api.telegram.org`, `local` for a self-hosted server
 * started with `--local`. The profile changes only upload limits; every other behavior stays that
 * of the cloud server.
 */
export type UploadProfile = typeof UPLOAD_PROFILES[number];

/**
 * The HTTP statuses of the server error answers a test can queue: `500 Internal Server Error` and
 * `503 Service Unavailable`.
 */
export const QUEUEABLE_SERVER_ERROR_CODES = [500, 503] as const;

export type QueueableServerErrorCode = typeof QUEUEABLE_SERVER_ERROR_CODES[number];

/**
 * Who ends a bot's webhook delivery attempts and retry waits: `automatic` lets the emulator's own
 * timing decide; `manual` lets a test expire attempts and release retries deterministically.
 */
export const WEBHOOK_SCHEDULINGS = ['automatic', 'manual'] as const;

/**
 * Who ends a bot's webhook delivery attempts and retry waits: the emulator by its own timing
 * (`automatic`, the default), or only the test, by expiring attempts and releasing retries
 * (`manual`). These are emulator controls; they do not reproduce Telegram's timing.
 */
export type WebhookScheduling = typeof WEBHOOK_SCHEDULINGS[number];
