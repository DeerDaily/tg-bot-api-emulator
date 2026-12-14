import type { ChangeStaging } from '../../transactions/staging/change_staging.ts';
import {
  TransactionalMap,
  TransactionalSet,
} from '../../transactions/staging/transactional_collections.ts';
import type { WebhookAttempt, WebhookScheduling } from '../../types/bot_webhook.ts';

/**
 * Stores a session's control-visible webhook delivery scheduling, recorded attempts, and in-flight
 * expiry reservations so that control commands stage and revert them atomically.
 */
export class WebhookAttemptRepository {
  readonly #schedulingByBotId: TransactionalMap<number, WebhookScheduling>;
  /** Every attempt of the session, in the order they began, which is also the order of their IDs. */
  readonly #attemptsById: TransactionalMap<number, WebhookAttempt>;
  /** Attempt IDs whose expiry has been admitted in an open transaction and not yet published. */
  readonly #pendingExpiryAttemptIds: TransactionalSet<number>;

  constructor(staging: ChangeStaging) {
    this.#schedulingByBotId = new TransactionalMap(staging);
    this.#attemptsById = new TransactionalMap(staging);
    this.#pendingExpiryAttemptIds = new TransactionalSet(staging);
  }

  getScheduling(botId: number): WebhookScheduling | undefined {
    return this.#schedulingByBotId.get(botId);
  }

  setScheduling(botId: number, scheduling: WebhookScheduling): void {
    this.#schedulingByBotId.set(botId, scheduling);
  }

  getAttempt(attemptId: number): WebhookAttempt | undefined {
    return this.#attemptsById.get(attemptId);
  }

  setAttempt(attempt: WebhookAttempt): void {
    this.#attemptsById.set(attempt.id, attempt);
  }

  listAttemptsOfBot(botId: number): readonly WebhookAttempt[] {
    return [...this.#attemptsById.values()].filter((attempt) => attempt.botId === botId);
  }

  hasPendingExpiry(attemptId: number): boolean {
    return this.#pendingExpiryAttemptIds.has(attemptId);
  }

  reserveExpiry(attemptId: number): void {
    this.#pendingExpiryAttemptIds.add(attemptId);
  }

  clearPendingExpiry(attemptId: number): void {
    this.#pendingExpiryAttemptIds.delete(attemptId);
  }
}
