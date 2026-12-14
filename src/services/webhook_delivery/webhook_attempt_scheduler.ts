import type { BotApiUpdate } from '../../types/bot_api.ts';
import {
  endWebhookAttempt,
  endWebhookRetry,
  type WebhookAttempt,
  type WebhookAttemptEnd,
  type WebhookAttemptFailure,
  type WebhookScheduling,
} from '../../types/bot_webhook.ts';
import type { VirtualBot } from '../../types/virtual_bot.ts';
import type { Scheduler } from '../../timing/session/session_timing.ts';

/**
 * How long a webhook may take to answer an update under automatic scheduling. Telegram's webhook
 * connections give up after 60 seconds without data from the webhook.
 */
export const WEBHOOK_ATTEMPT_TIMEOUT_MILLISECONDS = 60_000;

/** The scheduling of a bot whose test has not chosen one. */
const DEFAULT_WEBHOOK_SCHEDULING: WebhookScheduling = 'automatic';

interface BotLookup {
  getById(botId: number): VirtualBot | undefined;
}

/** Staged storage for control-visible webhook delivery scheduling, attempts, and expiry holds. */
interface WebhookAttemptStore {
  getScheduling(botId: number): WebhookScheduling | undefined;
  setScheduling(botId: number, scheduling: WebhookScheduling): void;
  getAttempt(attemptId: number): WebhookAttempt | undefined;
  setAttempt(attempt: WebhookAttempt): void;
  listAttemptsOfBot(botId: number): readonly WebhookAttempt[];
  hasPendingExpiry(attemptId: number): boolean;
  reserveExpiry(attemptId: number): void;
  clearPendingExpiry(attemptId: number): void;
}

interface WebhookAttemptTransactions {
  /** Runs an irreversible delivery trigger only after the enclosing transaction publishes. */
  runAfterPublication(effect: () => void): void;
}

interface WebhookAttemptSchedulerDependencies {
  readonly bots: BotLookup;
  readonly attempts: WebhookAttemptStore;
  readonly transactions: WebhookAttemptTransactions;
  /**
   * How long an automatically scheduled attempt may take before its deadline arrives, which is
   * `WEBHOOK_ATTEMPT_TIMEOUT_MILLISECONDS` outside tests.
   */
  readonly attemptTimeoutMilliseconds: number;
  /**
   * Times automatically scheduled attempts: each attempt's deadline, and the delay before each
   * failed attempt's retry.
   */
  readonly scheduler: Scheduler;
}

export interface BeginWebhookAttemptInput {
  readonly botId: number;
  readonly update: BotApiUpdate;
  /**
   * Aborts when delivery to the webhook stops. The delivery then cancels an attempt still waiting
   * for its complete response, and a waiting retry is cancelled with it.
   */
  readonly deliverySignal: AbortSignal;
}

/** The delivery's side of an attempt: its deadline, and the recording of its outcome. */
export interface WebhookAttemptHandle {
  readonly id: number;
  /**
   * Aborts when the attempt's deadline arrives: once its timeout passes under automatic
   * scheduling, or when a test expires it.
   */
  readonly deadlineSignal: AbortSignal;
  /** Records that the webhook accepted the update; ignored once the attempt is no longer in flight. */
  accept(): void;
  /**
   * Records that delivery stopped before the webhook's complete response arrived; ignored once the
   * attempt is no longer in flight.
   */
  cancel(): void;
  /**
   * Records the failure and schedules the retry, then resolves once the retry is released, or once
   * delivery stops, which cancels it. Resolves at once when the attempt is no longer in flight.
   */
  failAndAwaitRetry(failure: WebhookAttemptFailure, retryDelaySeconds: number): Promise<void>;
}

type WebhookSchedulingResult =
  | { readonly found: true; readonly scheduling: WebhookScheduling }
  | { readonly found: false; readonly reason: 'bot_not_found' };

type ListWebhookAttemptsResult =
  | { readonly found: true; readonly attempts: readonly WebhookAttempt[] }
  | { readonly found: false; readonly reason: 'bot_not_found' };

type ReleaseWebhookRetryResult =
  | { readonly released: true; readonly attempt: WebhookAttempt }
  | {
    readonly released: false;
    readonly reason: 'bot_not_found' | 'attempt_not_found' | 'retry_not_waiting';
  };

type AttemptExpiryAdmission =
  | {
    readonly expired: true;
    /**
     * Read-only waiter that subscribes to settlement and resolves with the attempt once its
     * outcome is decided. Subscribing synchronously inside a transaction before returning the
     * promise is safe when the caller publishes before awaiting it; callers must discard this
     * waiter if the enclosing transaction aborts, as a retained waiter could otherwise observe a
     * later settlement of the same attempt.
     */
    waitForSettlement(): Promise<WebhookAttempt>;
  }
  | {
    readonly expired: false;
    readonly reason: 'bot_not_found' | 'attempt_not_found' | 'attempt_not_in_flight';
  };

/** The controls of an attempt whose request is in flight or whose retry is waiting. */
interface OpenWebhookAttempt {
  /** Aborted when the attempt's deadline arrives. */
  readonly deadline: AbortController;
  /** Aborted when a test releases the attempt's retry. */
  readonly retryRelease: AbortController;
  /** Resolves once the attempt is no longer in flight. */
  readonly settled: PromiseWithResolvers<void>;
  /** Aborts when delivery to the attempt's webhook stops. */
  readonly deliverySignal: AbortSignal;
}

/**
 * Keeps a record of every attempt to deliver an update to a session's webhooks, and decides when
 * each attempt's deadline arrives and each failed attempt's retry is released.
 *
 * Under a bot's `automatic` scheduling, the default, the emulator decides by its own timing, as
 * Telegram does: an attempt's deadline arrives once its timeout passes, and a retry is released
 * once its delay passes, as the session's scheduler measures them. Under `manual` scheduling, nothing ends by itself: a test expires attempts
 * and releases retries, so that it reaches each delivery state without waiting. These are emulator
 * controls; they do not reproduce Telegram's timing. Either way, a test may expire an attempt in
 * flight or release a waiting retry early. An attempt and its retry follow the scheduling of their
 * bot when the attempt began.
 *
 * Each control applies to one attempt of one bot, once: an attempt that is no longer in flight
 * cannot be expired, and a retry that is no longer waiting cannot be released. When delivery stops,
 * because the webhook is replaced or deleted or the session ends, an attempt still waiting for its
 * complete response is cancelled, and so is a waiting retry, along with their timers. An attempt
 * whose complete response arrived is accepted, whatever happens to its webhook afterward.
 */
export class WebhookAttemptScheduler {
  readonly #bots: BotLookup;
  readonly #attempts: WebhookAttemptStore;
  readonly #transactions: WebhookAttemptTransactions;
  readonly #attemptTimeoutMilliseconds: number;
  readonly #scheduler: Scheduler;
  readonly #openAttemptsById = new Map<number, OpenWebhookAttempt>();
  #lastAttemptId = 0;

  constructor(
    {
      bots,
      attempts,
      transactions,
      attemptTimeoutMilliseconds,
      scheduler,
    }: WebhookAttemptSchedulerDependencies,
  ) {
    this.#bots = bots;
    this.#attempts = attempts;
    this.#transactions = transactions;
    this.#attemptTimeoutMilliseconds = attemptTimeoutMilliseconds;
    this.#scheduler = scheduler;
  }

  getScheduling(botId: number): WebhookSchedulingResult {
    if (this.#bots.getById(botId) === undefined) {
      return { found: false, reason: 'bot_not_found' };
    }
    return { found: true, scheduling: this.#getSchedulingOf(botId) };
  }

  /** Sets the scheduling of the bot's attempts that begin from now on. */
  setScheduling(botId: number, scheduling: WebhookScheduling): WebhookSchedulingResult {
    if (this.#bots.getById(botId) === undefined) {
      return { found: false, reason: 'bot_not_found' };
    }
    this.#attempts.setScheduling(botId, scheduling);
    return { found: true, scheduling };
  }

  /** Lists the bot's attempts, earliest first. */
  listAttempts(botId: number): ListWebhookAttemptsResult {
    if (this.#bots.getById(botId) === undefined) {
      return { found: false, reason: 'bot_not_found' };
    }
    return {
      found: true,
      attempts: this.#attempts.listAttemptsOfBot(botId),
    };
  }

  /** Sends the update of the bot's failed attempt again without waiting for the retry's delay. */
  releaseRetry(botId: number, attemptId: number): ReleaseWebhookRetryResult {
    if (this.#bots.getById(botId) === undefined) {
      return { released: false, reason: 'bot_not_found' };
    }
    const attempt = this.#findAttempt(botId, attemptId);
    if (attempt === undefined) {
      return { released: false, reason: 'attempt_not_found' };
    }
    const openAttempt = this.#openAttemptsById.get(attemptId);
    const releasedAttempt = endWebhookRetry(attempt, 'released');
    if (releasedAttempt === undefined || openAttempt === undefined) {
      return { released: false, reason: 'retry_not_waiting' };
    }
    this.#attempts.setAttempt(releasedAttempt);
    this.#transactions.runAfterPublication(() => openAttempt.retryRelease.abort());
    return { released: true, attempt: releasedAttempt };
  }

  /**
   * Synchronously admits expiring the bot's in-flight attempt, reserving it in the current
   * transaction and deferring its deadline abort until publication. Returns a lazy waiter that
   * resolves with the attempt once its outcome is decided. A reservation prevents a second expiry;
   * the attempt remains `in_flight` until delivery settles it.
   */
  admitAttemptExpiry(botId: number, attemptId: number): AttemptExpiryAdmission {
    if (this.#bots.getById(botId) === undefined) {
      return { expired: false, reason: 'bot_not_found' };
    }
    const attempt = this.#findAttempt(botId, attemptId);
    if (attempt === undefined) {
      return { expired: false, reason: 'attempt_not_found' };
    }
    const openAttempt = this.#openAttemptsById.get(attemptId);
    // A reserved attempt remains visibly `in_flight` until settlement, while duplicate expiry
    // admissions, already-aborted deadlines, and stopped deliveries are refused as not in flight.
    if (
      attempt.status !== 'in_flight' || openAttempt === undefined ||
      this.#attempts.hasPendingExpiry(attemptId) ||
      openAttempt.deadline.signal.aborted || openAttempt.deliverySignal.aborted
    ) {
      return { expired: false, reason: 'attempt_not_in_flight' };
    }
    this.#attempts.reserveExpiry(attemptId);
    this.#transactions.runAfterPublication(() => {
      this.#attempts.clearPendingExpiry(attemptId);
      openAttempt.deadline.abort();
    });
    return {
      expired: true,
      waitForSettlement: async () => {
        await openAttempt.settled.promise;
        return this.#getAttempt(attemptId);
      },
    };
  }

  /**
   * Records an attempt in flight under its bot's current scheduling, and starts its timeout when
   * that is automatic.
   */
  beginAttempt({ botId, update, deliverySignal }: BeginWebhookAttemptInput): WebhookAttemptHandle {
    const identity = {
      id: ++this.#lastAttemptId,
      botId,
      updateId: update.update_id,
      scheduling: this.#getSchedulingOf(botId),
    };
    const openAttempt: OpenWebhookAttempt = {
      deadline: new AbortController(),
      retryRelease: new AbortController(),
      settled: Promise.withResolvers(),
      deliverySignal,
    };
    this.#attempts.setAttempt({ ...identity, status: 'in_flight' });
    this.#openAttemptsById.set(identity.id, openAttempt);
    // An automatic attempt's timeout lasts until the attempt settles.
    const attemptSettlement = new AbortController();
    if (identity.scheduling === 'automatic') {
      const timeout = this.#scheduler.deadline(
        this.#attemptTimeoutMilliseconds,
        attemptSettlement.signal,
      );
      timeout.signal.addEventListener('abort', () => openAttempt.deadline.abort(), { once: true });
    }

    /** Ends the attempt as its state machine allows, and answers whether it ended it. */
    const end = (attemptEnd: WebhookAttemptEnd): boolean => {
      const endedAttempt = endWebhookAttempt(this.#getAttempt(identity.id), attemptEnd);
      if (endedAttempt === undefined) {
        return false;
      }
      attemptSettlement.abort();
      this.#attempts.setAttempt(endedAttempt);
      openAttempt.settled.resolve();
      return true;
    };
    /** Ends the attempt's waiting retry as its state machine allows. */
    const endRetry = (status: 'released' | 'cancelled') => {
      const endedAttempt = endWebhookRetry(this.#getAttempt(identity.id), status);
      if (endedAttempt !== undefined) {
        this.#attempts.setAttempt(endedAttempt);
      }
    };
    const close = () => {
      deliverySignal.removeEventListener('abort', cancelWaitingRetry);
      this.#openAttemptsById.delete(identity.id);
    };
    // A waiting retry is cancelled as soon as delivery stops, so that no test can release it; the
    // retry wait then ends, and closes the attempt. An attempt in flight is cancelled by its
    // delivery, which alone knows whether the webhook's complete response arrived first.
    const cancelWaitingRetry = () => endRetry('cancelled');
    deliverySignal.addEventListener('abort', cancelWaitingRetry, { once: true });

    return {
      id: identity.id,
      deadlineSignal: openAttempt.deadline.signal,
      accept: () => {
        if (end({ status: 'accepted' })) {
          close();
        }
      },
      cancel: () => {
        if (end({ status: 'cancelled' })) {
          close();
        }
      },
      failAndAwaitRetry: async (failure, retryDelaySeconds) => {
        if (!end({ status: 'failed', failure, retryDelaySeconds })) {
          return;
        }
        const retryEnd = AbortSignal.any([deliverySignal, openAttempt.retryRelease.signal]);
        try {
          await (identity.scheduling === 'automatic'
            ? this.#scheduler.sleep(retryDelaySeconds * 1_000, retryEnd)
            : waitForAbort(retryEnd));
        } finally {
          endRetry(deliverySignal.aborted ? 'cancelled' : 'released');
          close();
        }
      },
    };
  }

  #getSchedulingOf(botId: number): WebhookScheduling {
    return this.#attempts.getScheduling(botId) ?? DEFAULT_WEBHOOK_SCHEDULING;
  }

  /** Finds an attempt of the bot; another bot's attempt is not found. */
  #findAttempt(botId: number, attemptId: number): WebhookAttempt | undefined {
    const attempt = this.#attempts.getAttempt(attemptId);
    return attempt?.botId === botId ? attempt : undefined;
  }

  #getAttempt(attemptId: number): WebhookAttempt {
    const attempt = this.#attempts.getAttempt(attemptId);
    if (attempt === undefined) {
      throw new Error(`Webhook attempt ${attemptId} was begun but is not recorded`);
    }
    return attempt;
  }
}

/** Resolves once `signal` aborts. */
function waitForAbort(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    signal.addEventListener('abort', () => resolve(), { once: true });
  });
}
