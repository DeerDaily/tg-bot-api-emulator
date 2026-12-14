import type { ChatDomainEvent } from '../../types/chat_domain_event.ts';

/** The staging that a session's transactions open, publish and abort. */
interface TransactionJournal {
  readonly isStaging: boolean;
  /** As `ChangeStaging.notifyAfterPublication` describes it. */
  notifyAfterPublication(notify: () => void): void;
  begin(): void;
  publish(): void;
  abort(): void;
}

/** Whether the session still admits commits, which it stops doing for good when it ends. */
interface SessionCommitGate {
  readonly admitsCommits: boolean;
}

/** Turns an event into the Bot API updates of the bots that observe it, and queues them. */
interface ChatDomainEventProjector {
  project(event: ChatDomainEvent): void;
}

interface SessionTransactionsDependencies {
  readonly journal: TransactionJournal;
  readonly lifetime: SessionCommitGate;
  readonly projector: ChatDomainEventProjector;
}

/**
 * Synchronous return values accepted by transaction callbacks: primitives, `void`, or objects
 * without a `then` property, so `Promise` / `PromiseLike` returns fail to compile.
 */
type SyncValue =
  | string
  | number
  | bigint
  | boolean
  | symbol
  | null
  | void
  | (object & { readonly then?: never });

/**
 * How a command's execution ended: executed in a transaction that was published, or refused
 * without running because the session had ended.
 */
type CommandExecution<Result> =
  | { readonly executed: true; readonly result: Result }
  | { readonly executed: false; readonly reason: 'session_ended' };

/**
 * Runs a session's commands, each in a transaction that stages everything the command and the
 * projections of its events write, as `ChangeStaging` describes, and publishes it in one step once
 * the command returns. A command that throws, in its own checks or in a projection, aborts its
 * transaction, which leaves the session exactly as it was before the command, and the error
 * propagates.
 *
 * Events are emitted into the open transaction and projected at once, in the order they are
 * emitted, against the state the command has staged so far: an update shows the state at its
 * event, as Telegram freezes an update when it creates it. The consumers the updates wake, such as
 * long polls, webhook deliveries and bot activity reads, are notified only after publication.
 */
export class SessionTransactions {
  readonly #journal: TransactionJournal;
  readonly #lifetime: SessionCommitGate;
  readonly #projector: ChatDomainEventProjector;
  /**
   * Records a synchronous-contract violation thrown inside a joined `withinTransaction` so that
   * even if an outer command catches it, the owning transaction still aborts instead of publishing.
   */
  #openTransactionViolation: TypeError | undefined;

  constructor({ journal, lifetime, projector }: SessionTransactionsDependencies) {
    this.#journal = journal;
    this.#lifetime = lifetime;
    this.#projector = projector;
  }

  /**
   * Executes a command at its commit boundary, after its preparation: in a transaction of its
   * own, unless the session has ended, in which case the command does not run and nothing
   * changes. The session is checked in the same synchronous step as the commit, so a command
   * whose preparation outlived the session never commits. The command must check every condition
   * that depends on the session's state itself, since preparation may have outlasted it.
   * Commands do not nest.
   */
  execute<Result extends SyncValue>(command: () => Result): CommandExecution<Result> {
    if (!this.#lifetime.admitsCommits) {
      return { executed: false, reason: 'session_ended' };
    }
    return { executed: true, result: this.#runTransaction(command) };
  }

  /**
   * Runs a change in the transaction of the command that is executing, or, called outside one,
   * in a transaction of its own that it publishes once the change returns. A service runs each of
   * its commands this way, so that the command is one transaction whether it executes at a Bot
   * API call's commit boundary or for a caller that opens none. Unlike `execute`, it does not
   * check whether the session has ended.
   */
  withinTransaction<Result extends SyncValue>(change: () => Result): Result {
    if (!this.#journal.isStaging) {
      return this.#runTransaction(change);
    }
    return this.#invokeSynchronously(change, true);
  }

  /**
   * Emits an event of the executing command, which is projected at once into its transaction.
   * Emitted outside a command, the event is projected in a transaction of its own.
   */
  emit(event: ChatDomainEvent): void {
    this.withinTransaction(() => this.#projector.project(event));
  }

  /**
   * Runs an effect beyond the session's state, such as starting or stopping a webhook delivery or
   * ending a held long poll, once the executing command's transaction is published, or at once
   * outside a command. Effects run among the notifications of the transaction's writes, in the
   * order all of them were asked for. An effect never runs for a transaction that aborts, so the
   * command's effects follow only the changes they belong to; one that throws is reported, and
   * undoes nothing.
   */
  runAfterPublication(effect: () => void): void {
    this.#journal.notifyAfterPublication(effect);
  }

  #runTransaction<Result extends SyncValue>(change: () => Result): Result {
    this.#journal.begin();
    this.#openTransactionViolation = undefined;
    let result: Result;
    try {
      result = this.#invokeSynchronously(change, false);
      if (this.#openTransactionViolation !== undefined) {
        throw this.#openTransactionViolation;
      }
    } catch (error) {
      this.#openTransactionViolation = undefined;
      this.#journal.abort();
      throw error;
    }
    this.#journal.publish();
    return result;
  }

  #invokeSynchronously<Result>(change: () => Result, isJoined: boolean): Result {
    const result = change();
    if (isPromiseLike(result)) {
      const violation = new TypeError(
        'SessionTransactions commands must be synchronous; await async work before calling execute() or withinTransaction()',
      );
      if (isJoined) {
        this.#openTransactionViolation ??= violation;
      }
      // Observe rejections of native Promises via Promise.prototype.then so shadowed `catch`
      // properties or exotic proxies cannot skip poisoning or mask the synchronous contract error.
      try {
        if (result instanceof Promise) {
          Promise.prototype.then.call(result, undefined, () => {});
        }
      } catch {
        // Ignore observation failures on exotic/proxied Promises; throw `violation` below.
      }
      throw violation;
    }
    return result;
  }
}

function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    (typeof value === 'object' && value !== null) || typeof value === 'function'
  ) && typeof (value as { readonly then?: unknown }).then === 'function';
}

/** Runs a synchronous change in the executing transaction, or in a transaction of its own. */
export type TransactionalRunner = Pick<SessionTransactions, 'withinTransaction'>;

/** Runs a synchronous change in a transaction and emits domain events into it. */
export type EventEmittingTransactions = Pick<SessionTransactions, 'withinTransaction' | 'emit'>;

/** Executes a synchronous command at its commit boundary if the session still admits commits. */
export type CommandTransactions = Pick<SessionTransactions, 'execute'>;

/** Defers irreversible effects beyond session state until the executing transaction publishes. */
export type PublicationEffectTransactions = Pick<SessionTransactions, 'runAfterPublication'>;
