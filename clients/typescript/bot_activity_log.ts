import { MAX_BOT_ACTIVITY_WAIT_MS } from '../../src/api/contracts/bot_activity.ts';
import { BOT_ACTIVITY_KINDS } from '../../src/protocol/bot_activity.ts';
import { toCurrentBotApiMethodName } from '../../src/protocol/bot_api_method_name.ts';
import { EmulationClientError } from './emulation_client_error.ts';
import { type CheckedJsonPattern, checkJsonPattern } from './json_pattern.ts';
import type {
  ActionReceipt,
  BotActivityCriteria,
  BotActivityCursor,
  BotActivityEntry,
  BotActivityEntryMatching,
  BotActivityFilter,
  BotActivityFilterFor,
  BotActivityKind,
  BotActivityLog,
  BotActivityLogOptions,
  BotActivityPosition,
  BotActivityRange,
  JsonStructure,
  WaitForBotActivityOptions,
} from './types.ts';

const DEFAULT_TIMEOUT_MILLISECONDS = 5_000;
/**
 * How long after its deadline a wait's reads of entries already recorded may take: those after a
 * page that filled the read limit, up to the head it reported, and the one read of a wait with no
 * time to wait.
 */
const RECORDED_READ_ALLOWANCE_MILLISECONDS = 1_000;
/** The most entries the server answers a read with. */
const READ_LIMIT = 1_000;

/** Returns the latest of the positions, such as the later of two entries. */
export function latest(
  firstPosition: BotActivityPosition,
  ...otherPositions: readonly BotActivityPosition[]
): number {
  return Math.max(...[firstPosition, ...otherPositions].map(toPositionNumber));
}

/**
 * No entry matching a filter was found after a position before the wait ended. When a read the
 * wait sent was abandoned unanswered, or failed, once the time it had was over, `cause` is the
 * `EmulationClientError` for that read.
 */
export class BotActivityTimeoutError extends Error {
  override readonly name = 'BotActivityTimeoutError';
  readonly filter: BotActivityFilter;
  readonly after: number;
  readonly timeoutMs: number;

  constructor(
    filter: BotActivityFilter,
    after: number,
    timeoutMs: number,
    options?: { readonly cause: EmulationClientError },
  ) {
    super(
      `No bot activity matching ${describeFilter(filter)} was found after position ${after} ` +
        `within ${timeoutMs} ms`,
      options,
    );
    this.filter = filter;
    this.after = after;
    this.timeoutMs = timeoutMs;
  }
}

/** Entries matching a filter were recorded in a range that should hold none. */
export class UnexpectedBotActivityError extends Error {
  override readonly name = 'UnexpectedBotActivityError';
  readonly filter: BotActivityFilter;
  readonly after: number;
  readonly before: number;
  readonly entries: readonly BotActivityEntry[];

  constructor(
    filter: BotActivityFilter,
    after: number,
    before: number,
    entries: readonly BotActivityEntry[],
  ) {
    super(
      `Expected no bot activity matching ${describeFilter(filter)} after position ${after} ` +
        `and before position ${before}, found ${entries.length} entries: ${
          JSON.stringify(entries)
        }`,
    );
    this.filter = filter;
    this.after = after;
    this.before = before;
    this.entries = entries;
  }
}

/**
 * The monotonic clock and timers that measure a wait's time. Waits use the system's, and tests
 * replace it to control time.
 */
export interface BotActivityWaitClock {
  /** The current time in milliseconds on a monotonic clock, as `performance.now()` reads it. */
  now(): number;
  /**
   * Runs `callback` once, about `delayMilliseconds` from now, and never before returning. It may
   * run a little early, as `setTimeout` does with a fractional delay, so a wait checks the time
   * when it runs. Returns a function that cancels the callback if it has not run. A wait schedules
   * only whole milliseconds, and no delay longer than `setTimeout` keeps.
   */
  schedule(callback: () => void, delayMilliseconds: number): () => void;
}

const SYSTEM_WAIT_CLOCK: BotActivityWaitClock = {
  now: () => performance.now(),
  schedule: (callback, delayMilliseconds) => {
    const timerId = setTimeout(callback, delayMilliseconds);
    return () => clearTimeout(timerId);
  },
};

/** A read of the entries after a position that match criteria, in position order. */
export interface BotActivityPageRequest {
  readonly after: number;
  /** The position the entries come before; the read is not bounded when it is absent. */
  readonly before?: number;
  /** What the entries match; a `where` predicate is not part of a read. */
  readonly criteria: BotActivityCriteria;
  /** The most entries the page holds. */
  readonly limit: number;
  /**
   * How long a read that finds no entry holds until one is recorded; it takes what is recorded
   * when this is absent or 0.
   */
  readonly waitMilliseconds?: number;
}

/** The entries a read found, and the position of the log's latest entry when it was answered. */
export interface BotActivityPage {
  readonly entries: readonly BotActivityEntry[];
  readonly headPosition: number;
}

/**
 * Reads a bot activity log a page at a time. A read that fails rejects with an
 * `EmulationClientError`. A read abandoned when its signal aborts, unanswered or with its answer
 * unread, rejects with one whose `cause` is the signal's reason.
 */
export interface BotActivityPageReader {
  /** The session whose log the reader reads, which the action receipts a log takes must name. */
  readonly sessionId: string;
  readPage(request: BotActivityPageRequest, signal?: AbortSignal): Promise<BotActivityPage>;
}

export function createBotActivityLog<Criteria extends BotActivityCriteria>(
  pageReader: BotActivityPageReader,
  baseFilter: BotActivityFilterFor<Criteria> | undefined,
  { timeoutMs = DEFAULT_TIMEOUT_MILLISECONDS }: BotActivityLogOptions,
  waitClock: BotActivityWaitClock = SYSTEM_WAIT_CLOCK,
): BotActivityLog {
  validateTimeout(timeoutMs);
  return new PagedBotActivityLog(
    pageReader,
    baseFilter === undefined ? {} : acceptingAnyEntry(baseFilter),
    timeoutMs,
    waitClock,
  );
}

/**
 * A wait's reads: one that holds until an entry is recorded, which must settle by the deadline, or
 * one of entries already recorded, which gets the allowance after it.
 */
type BotActivityWaitReadKind = 'holding' | 'recorded';

/**
 * Ends a wait's search once a read settled, or was abandoned, after the time its kind of read has;
 * `waitFor` reports it as a `BotActivityTimeoutError`. A read that failed or was abandoned is kept
 * to explain the timeout.
 */
class BotActivityWaitTimeUp extends Error {
  override readonly name = 'BotActivityWaitTimeUp';
  readonly lateRead?: EmulationClientError;

  constructor(lateRead?: EmulationClientError) {
    super('The wait for bot activity ran out of time');
    this.lateRead = lateRead;
  }
}

/** A range of the log whose entries are all recorded, read a page at a time. */
interface RecordedRange {
  readonly after: number;
  readonly before: number;
  readonly criteria: BotActivityCriteria;
}

/** A bot activity log that finds entries in the pages a page reader reads. */
class PagedBotActivityLog implements BotActivityLog {
  readonly #pageReader: BotActivityPageReader;
  readonly #baseFilter: BotActivityFilter;
  readonly #defaultTimeoutMilliseconds: number;
  readonly #waitClock: BotActivityWaitClock;

  constructor(
    pageReader: BotActivityPageReader,
    baseFilter: BotActivityFilter,
    defaultTimeoutMilliseconds: number,
    waitClock: BotActivityWaitClock,
  ) {
    this.#pageReader = pageReader;
    this.#baseFilter = baseFilter;
    this.#defaultTimeoutMilliseconds = defaultTimeoutMilliseconds;
    this.#waitClock = waitClock;
  }

  async position(): Promise<number> {
    const { headPosition } = await this.#pageReader.readPage({ after: 0, criteria: {}, limit: 0 });
    return headPosition;
  }

  async waitFor<const Criteria extends BotActivityCriteria>(
    filter: BotActivityFilterFor<Criteria>,
    { after, timeoutMs = this.#defaultTimeoutMilliseconds, signal }: WaitForBotActivityOptions,
  ): Promise<BotActivityEntryMatching<Criteria>> {
    validateTimeout(timeoutMs);
    const readFilter = acceptingAnyEntry(filter);
    const combinedFilter = combineFilters(this.#baseFilter, readFilter);
    const afterPosition = this.#toAfterPosition(after);
    // A wait the caller has already cancelled reads nothing.
    signal?.throwIfAborted();
    const waitTime = new BotActivityWaitTime(timeoutMs, signal, this.#waitClock);
    let match: BotActivityEntry | undefined;
    try {
      match = await this.#findFirstMatch(
        toCriteria(combinedFilter),
        wherePredicates(this.#baseFilter, readFilter),
        afterPosition,
        waitTime,
      );
    } catch (error) {
      if (error instanceof BotActivityWaitTimeUp) {
        throw new BotActivityTimeoutError(
          combinedFilter,
          afterPosition,
          timeoutMs,
          error.lateRead === undefined ? undefined : { cause: error.lateRead },
        );
      }
      if (error instanceof EmulationClientError && waitTime.isCancellationReason(error.cause)) {
        throw error.cause;
      }
      throw error;
    } finally {
      waitTime.end();
    }
    if (match === undefined) {
      throw new BotActivityTimeoutError(combinedFilter, afterPosition, timeoutMs);
    }
    assertEntryMatching(match, filter);
    return match;
  }

  /**
   * Finds the first entry after a position that matches the criteria and that the `where`
   * predicates all accept, among the entries the emulator reports in the wait's time, or
   * `undefined` once the deadline has passed. The predicates run one at a time, so that one that
   * cancels the wait is the last to run.
   */
  async #findFirstMatch(
    criteria: BotActivityCriteria,
    predicates: readonly BotActivityEntryPredicate[],
    after: number,
    waitTime: BotActivityWaitTime,
  ): Promise<BotActivityEntry | undefined> {
    const isMatch = (entry: BotActivityEntry) => {
      for (const where of predicates) {
        let isAccepted: boolean;
        try {
          isAccepted = where(entry);
        } finally {
          // The predicate, or code it calls, may cancel the wait, which then ends without a match
          // and with the caller's reason, even if the predicate goes on to throw.
          waitTime.throwIfCancelled();
        }
        if (!isAccepted) {
          return false;
        }
      }
      return true;
    };
    const readRecorded = (request: BotActivityPageRequest) =>
      this.#readForWait(request, 'recorded', waitTime);
    let unreadAfter = after;
    let remainingMilliseconds = waitTime.remainingMilliseconds();
    for (;;) {
      // A read with time left holds until an entry is recorded; one without, as in a wait of 0 ms,
      // takes what is recorded.
      const { entries, headPosition } = await this.#readForWait(
        {
          after: unreadAfter,
          criteria,
          limit: READ_LIMIT,
          waitMilliseconds: Math.min(remainingMilliseconds, MAX_BOT_ACTIVITY_WAIT_MS),
        },
        remainingMilliseconds > 0 ? 'holding' : 'recorded',
        waitTime,
      );
      let match = entries.find(isMatch);
      if (match === undefined && entries.length === READ_LIMIT) {
        // A full page may have left entries unread up to the head it reports, which were recorded
        // before it was answered and are checked even after the deadline.
        const unreadRange = {
          after: entries[entries.length - 1].position,
          before: headPosition + 1,
          criteria,
        };
        for await (const recordedEntries of this.#readRecordedPages(unreadRange, readRecorded)) {
          match = recordedEntries.find(isMatch);
          if (match !== undefined) {
            break;
          }
        }
      }
      if (match !== undefined) {
        return match;
      }
      remainingMilliseconds = waitTime.remainingMilliseconds();
      if (remainingMilliseconds === 0) {
        return undefined;
      }
      unreadAfter = Math.max(unreadAfter, headPosition);
    }
  }

  /**
   * Makes one of a wait's reads, and throws `BotActivityWaitTimeUp` unless it settles in the time
   * its kind of read has. The timers that abandon a read run only once the event loop is free, so
   * the clock decides too whether a read settled in time, whether it was answered or failed.
   */
  async #readForWait(
    request: BotActivityPageRequest,
    kind: BotActivityWaitReadKind,
    waitTime: BotActivityWaitTime,
  ): Promise<BotActivityPage> {
    let page: BotActivityPage;
    try {
      page = await this.#pageReader.readPage(request, waitTime.signalFor(kind));
    } catch (error) {
      if (
        error instanceof EmulationClientError && !waitTime.isCancellationReason(error.cause) &&
        (waitTime.isExpiryReason(error.cause) || waitTime.isOverFor(kind))
      ) {
        throw new BotActivityWaitTimeUp(error);
      }
      throw error;
    }
    if (waitTime.isOverFor(kind)) {
      throw new BotActivityWaitTimeUp();
    }
    return page;
  }

  async assertNone<const Criteria extends BotActivityCriteria>(
    filter: BotActivityFilterFor<Criteria>,
    { after, before }: BotActivityRange,
  ): Promise<void> {
    const combinedFilter = combineFilters(this.#baseFilter, acceptingAnyEntry(filter));
    const afterPosition = this.#toAfterPosition(after);
    const beforePosition = toPositionNumber(before);
    const matchingEntries: BotActivityEntry[] = [];
    const range = {
      after: afterPosition,
      before: beforePosition,
      criteria: toCriteria(combinedFilter),
    };
    const readPage = (request: BotActivityPageRequest) => this.#pageReader.readPage(request);
    for await (const entries of this.#readRecordedPages(range, readPage)) {
      matchingEntries.push(...entries.filter((entry) => combinedFilter.where?.(entry) ?? true));
    }
    if (matchingEntries.length > 0) {
      throw new UnexpectedBotActivityError(
        combinedFilter,
        afterPosition,
        beforePosition,
        matchingEntries,
      );
    }
  }

  cursor({ after }: { readonly after: BotActivityPosition | ActionReceipt }): BotActivityCursor {
    let position = this.#toAfterPosition(after);
    let inFlight = false;
    const waitFor = this.waitFor.bind(this);
    return {
      get position() {
        return position;
      },
      async next<const Criteria extends BotActivityCriteria>(
        filter: BotActivityFilterFor<Criteria>,
        options: Omit<WaitForBotActivityOptions, 'after'> = {},
      ): Promise<BotActivityEntryMatching<Criteria>> {
        if (inFlight) {
          throw new TypeError(
            'BotActivityCursor.next() cannot be called concurrently on the same cursor; ' +
              'await each next() sequentially, create separate cursor() instances, or use waitFor()',
          );
        }
        inFlight = true;
        try {
          const entry = await waitFor(filter, { ...options, after: position });
          position = entry.position;
          return entry;
        } finally {
          inFlight = false;
        }
      },
    };
  }

  /**
   * The position a search starts after: a position's own, or the position of a receipt of this
   * log's session.
   *
   * @throws {TypeError} when the position is not a nonnegative integer, or the receipt is of
   * another session, whose positions say nothing about this log.
   */
  #toAfterPosition(after: BotActivityPosition | ActionReceipt): number {
    if (typeof after === 'number' || !('activityPosition' in after)) {
      return toPositionNumber(after);
    }
    if (after.sessionId !== this.#pageReader.sessionId) {
      throw new TypeError(
        `The action receipt is of session ${after.sessionId}, ` +
          `not of this bot activity log's session ${this.#pageReader.sessionId}`,
      );
    }
    return toPositionNumber(after.activityPosition);
  }

  /** Reads the entries in a range that is already recorded, a page at a time, with `readPage`. */
  async *#readRecordedPages(
    { after, before, criteria }: RecordedRange,
    readPage: (request: BotActivityPageRequest) => Promise<BotActivityPage>,
  ): AsyncGenerator<readonly BotActivityEntry[]> {
    let unreadAfter = after;
    for (;;) {
      const { entries } = await readPage({
        after: unreadAfter,
        before,
        criteria,
        limit: READ_LIMIT,
      });
      yield entries;
      if (entries.length < READ_LIMIT) {
        return;
      }
      unreadAfter = entries[entries.length - 1].position;
    }
  }
}

/**
 * The time a wait has. Until its deadline, `timeoutMs` after it starts, it waits for entries to be
 * recorded, and abandons a read that holds for one if the emulator has not answered by then, so
 * that an answer received later never counts. Reads of entries already recorded get
 * `RECORDED_READ_ALLOWANCE_MILLISECONDS` more. The caller's signal abandons every read at once.
 */
class BotActivityWaitTime {
  /** Aborts at the deadline, or when the caller cancels the wait. */
  readonly holdingReadSignal: AbortSignal;
  /** Aborts once the allowance after the deadline is used up, or when the caller cancels. */
  readonly recordedReadSignal: AbortSignal;
  readonly #cancellationSignal: AbortSignal | undefined;
  readonly #clock: BotActivityWaitClock;
  readonly #deadline: number;
  readonly #deadlineController = new AbortController();
  readonly #allowanceController = new AbortController();
  readonly #cancelTimers: readonly (() => void)[];

  constructor(
    timeoutMs: number,
    cancellationSignal: AbortSignal | undefined,
    clock: BotActivityWaitClock,
  ) {
    this.#cancellationSignal = cancellationSignal;
    this.#clock = clock;
    this.#deadline = clock.now() + timeoutMs;
    this.#cancelTimers = [
      abortAtCutoff(
        clock,
        this.#deadlineController,
        this.#cutoffFor('holding'),
        new DOMException(`The wait's ${timeoutMs} ms are up`, 'TimeoutError'),
      ),
      abortAtCutoff(
        clock,
        this.#allowanceController,
        this.#cutoffFor('recorded'),
        new DOMException(
          `The ${RECORDED_READ_ALLOWANCE_MILLISECONDS} ms to read recorded entries after the ` +
            `wait's ${timeoutMs} ms are up`,
          'TimeoutError',
        ),
      ),
    ];
    const cancellationSignals = cancellationSignal === undefined ? [] : [cancellationSignal];
    this.holdingReadSignal = AbortSignal.any([
      ...cancellationSignals,
      this.#deadlineController.signal,
    ]);
    this.recordedReadSignal = AbortSignal.any([
      ...cancellationSignals,
      this.#allowanceController.signal,
    ]);
  }

  /** The signal that abandons a read of the kind. */
  signalFor(kind: BotActivityWaitReadKind): AbortSignal {
    return kind === 'holding' ? this.holdingReadSignal : this.recordedReadSignal;
  }

  /** Whether, by the clock, the time a read of the kind has is over. */
  isOverFor(kind: BotActivityWaitReadKind): boolean {
    return this.#clock.now() >= this.#cutoffFor(kind);
  }

  /** The time by the clock that a read of the kind must settle before. */
  #cutoffFor(kind: BotActivityWaitReadKind): number {
    const allowanceMilliseconds = kind === 'holding' ? 0 : RECORDED_READ_ALLOWANCE_MILLISECONDS;
    return this.#deadline + allowanceMilliseconds;
  }

  /** The whole milliseconds left before the deadline, rounded up; 0 once it has passed. */
  remainingMilliseconds(): number {
    return Math.max(0, Math.ceil(this.#deadline - this.#clock.now()));
  }

  /** Throws the caller's reason if the caller has cancelled the wait. */
  throwIfCancelled(): void {
    this.#cancellationSignal?.throwIfAborted();
  }

  /** Whether a read was abandoned because the caller cancelled the wait. */
  isCancellationReason(reason: unknown): boolean {
    return this.#cancellationSignal?.aborted === true && this.#cancellationSignal.reason === reason;
  }

  /** Whether a read was abandoned because the wait's time was up, rather than cancelled. */
  isExpiryReason(reason: unknown): boolean {
    return [this.#deadlineController.signal, this.#allowanceController.signal].some((signal) =>
      signal.aborted && signal.reason === reason
    );
  }

  /** Stops the timers once the wait has ended. */
  end(): void {
    for (const cancelTimer of this.#cancelTimers) {
      cancelTimer();
    }
  }
}

/** The longest delay `setTimeout` keeps; it runs a callback with a longer one at once. */
const MAX_TIMER_DELAY_MILLISECONDS = 2 ** 31 - 1;

/**
 * Aborts the controller once the clock reaches the cutoff, and returns a function that cancels
 * that. A timer that runs before the cutoff, early or because the time left is longer than a timer
 * keeps, schedules another for the time left.
 */
function abortAtCutoff(
  clock: BotActivityWaitClock,
  controller: AbortController,
  cutoff: number,
  reason: DOMException,
): () => void {
  let cancelArmedTimer: () => void;
  const armTimer = () => {
    const delayMilliseconds = Math.min(
      Math.max(0, Math.ceil(cutoff - clock.now())),
      MAX_TIMER_DELAY_MILLISECONDS,
    );
    cancelArmedTimer = clock.schedule(() => {
      if (clock.now() >= cutoff) {
        controller.abort(reason);
      } else {
        armTimer();
      }
    }, delayMilliseconds);
  };
  armTimer();
  return () => cancelArmedTimer();
}

/**
 * Combines the log's filter with a read's into one that an entry satisfies only by satisfying
 * both. Two different values for one criterion, or criteria only calls have together with criteria
 * only updates have, could match no entry, so they are rejected as a mistake.
 */
function combineFilters(
  logFilter: BotActivityFilter,
  readFilter: BotActivityFilter,
): BotActivityFilter {
  const parameters = combineParameters(logFilter.parameters, readFilter.parameters);
  const parameterPatterns = combineParameterPatterns(
    logFilter.parameters_json,
    readFilter.parameters_json,
  );
  const predicates = wherePredicates(logFilter, readFilter);
  const combinedFilter: BotActivityFilter = {
    bot_id: combineCriterion('bot_id', logFilter.bot_id, readFilter.bot_id),
    kind: combineCriterion('kind', logFilter.kind, readFilter.kind),
    method: combineCriterion(
      'method',
      logFilter.method,
      readFilter.method,
      // The server reads a method by its current name and without regard to case.
      (method) => toCurrentBotApiMethodName(method).toLowerCase(),
    ),
    chat_id: combineCriterion('chat_id', logFilter.chat_id, readFilter.chat_id),
    user_id: combineCriterion('user_id', logFilter.user_id, readFilter.user_id),
    update_id: combineCriterion('update_id', logFilter.update_id, readFilter.update_id),
    ok: combineCriterion('ok', logFilter.ok, readFilter.ok),
    ...(parameters === undefined ? {} : { parameters }),
    ...(parameterPatterns === undefined ? {} : { parameters_json: parameterPatterns }),
    ...(predicates.length === 0
      ? {}
      : { where: (entry: BotActivityEntry) => predicates.every((where) => where(entry)) }),
  };
  if (kindsMatchableBy(combinedFilter).length === 0) {
    throw new TypeError(
      `No bot activity entry can match ${describeFilter(combinedFilter)}, ` +
        'whose criteria include some that only calls have and some that only updates have',
    );
  }
  return combinedFilter;
}

type BotActivityEntryPredicate = (entry: BotActivityEntry) => boolean;

/** The `where` predicates of the log's filter and a read's that an entry must satisfy, in order. */
function wherePredicates(
  logFilter: BotActivityFilter,
  readFilter: BotActivityFilter,
): BotActivityEntryPredicate[] {
  return [logFilter.where, readFilter.where].filter((where) => where !== undefined);
}

/**
 * Combines parameter criteria. An empty map is kept, as it still matches only calls, unlike
 * absent parameter criteria, which match every entry.
 */
function combineParameters(
  logParameters: Readonly<Record<string, string>> | undefined,
  readParameters: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined {
  if (logParameters === undefined && readParameters === undefined) {
    return undefined;
  }
  const parameters = new Map(Object.entries(logParameters ?? {}));
  for (const [name, text] of Object.entries(readParameters ?? {})) {
    assertCompatibleCriteria(`parameter ${name}`, parameters.get(name), text);
    parameters.set(name, text);
  }
  return Object.fromEntries(parameters);
}

/**
 * Combines parameter patterns into copies of the values checked, which `checkJsonPattern`
 * describes, so that later reads, and the text a read sends, see only what was checked. Patterns
 * for one parameter differ only when they differ other than in member order. An empty map is
 * kept, as it is for `combineParameters`.
 */
function combineParameterPatterns(
  logPatterns: Readonly<Record<string, JsonStructure>> | undefined,
  readPatterns: Readonly<Record<string, JsonStructure>> | undefined,
): Readonly<Record<string, JsonStructure>> | undefined {
  if (logPatterns === undefined && readPatterns === undefined) {
    return undefined;
  }
  const patterns = checkParameterPatterns(logPatterns, 'log');
  for (const [name, readPattern] of checkParameterPatterns(readPatterns, 'read')) {
    const logPattern = patterns.get(name);
    if (logPattern !== undefined && logPattern.text !== readPattern.text) {
      throw new TypeError(
        `The read's pattern for parameter ${name} ${readPattern.text} conflicts with the log's ` +
          logPattern.text,
      );
    }
    patterns.set(name, readPattern);
  }
  return Object.fromEntries([...patterns].map(([name, { value }]) => [name, value]));
}

/** Checks the patterns of the log's filter or a read's, by parameter name. */
function checkParameterPatterns(
  patterns: Readonly<Record<string, JsonStructure>> | undefined,
  filterName: 'log' | 'read',
): Map<string, CheckedJsonPattern> {
  if (patterns === undefined) {
    return new Map();
  }
  const { value: checkedPatterns } = checkJsonPattern(
    patterns,
    `The ${filterName}'s parameters_json`,
  );
  if (Array.isArray(checkedPatterns)) {
    throw new TypeError(`The ${filterName}'s parameters_json must be an object, not an array`);
  }
  return new Map(
    Object.entries(checkedPatterns).map(([name, pattern]) => [
      name,
      checkJsonPattern(pattern, `The ${filterName}'s pattern for parameter ${name}`),
    ]),
  );
}

function combineCriterion<Value>(
  name: string,
  logValue: Value | undefined,
  readValue: Value | undefined,
  normalize?: (value: Value) => unknown,
): Value | undefined {
  assertCompatibleCriteria(name, logValue, readValue, normalize);
  return readValue ?? logValue;
}

function assertCompatibleCriteria<Value>(
  name: string,
  logValue: Value | undefined,
  readValue: Value | undefined,
  normalize: (value: Value) => unknown = (value) => value,
): void {
  if (
    logValue !== undefined && readValue !== undefined &&
    normalize(logValue) !== normalize(readValue)
  ) {
    throw new TypeError(
      `The read's ${name} ${JSON.stringify(readValue)} conflicts with the log's ${
        JSON.stringify(logValue)
      }`,
    );
  }
}

/**
 * Adapts a filter whose `where` predicate expects only the entries its criteria can match to one
 * that checks any entry. It is applied to entries the server matched against the criteria, so an
 * entry of another kind means the server broke its answer's contract.
 */
function acceptingAnyEntry<Criteria extends BotActivityCriteria>(
  filter: BotActivityFilterFor<Criteria>,
): BotActivityFilter {
  const { where } = filter;
  return {
    ...filter,
    where: where === undefined ? undefined : (entry) => {
      assertEntryMatching(entry, filter);
      return where(entry);
    },
  };
}

/** Checks that an entry the server matched is of a kind the criteria can match. */
function assertEntryMatching<Criteria extends BotActivityCriteria>(
  entry: BotActivityEntry,
  criteria: Criteria,
): asserts entry is BotActivityEntryMatching<Criteria> {
  if (!isEntryMatching(entry, criteria)) {
    throw new TypeError(
      `The emulator answered a read for ${describeFilter(criteria)} with an entry of kind ` +
        entry.kind,
    );
  }
}

function isEntryMatching(entry: BotActivityEntry, criteria: BotActivityCriteria): boolean {
  return kindsMatchableBy(criteria).includes(entry.kind);
}

/**
 * The kinds of entry criteria can match: the kind they name, if any, narrowed by the criteria
 * that only calls have, `method`, `ok`, `parameters` and `parameters_json`, even an empty map, and
 * those that only updates have, `user_id` and `update_id`.
 */
export function kindsMatchableBy(criteria: BotActivityCriteria): readonly BotActivityKind[] {
  const hasCallCriteria = criteria.method !== undefined || criteria.ok !== undefined ||
    criteria.parameters !== undefined || criteria.parameters_json !== undefined;
  const hasUpdateCriteria = criteria.user_id !== undefined || criteria.update_id !== undefined;
  return BOT_ACTIVITY_KINDS.filter((kind) =>
    (criteria.kind === undefined || kind === criteria.kind) &&
    (kind === 'bot_api_call' ? !hasUpdateCriteria : !hasCallCriteria)
  );
}

/** A filter's criteria without its `where` predicate, which no page read takes. */
function toCriteria({ where: _where, ...criteria }: BotActivityFilter): BotActivityCriteria {
  return criteria;
}

function toPositionNumber(position: BotActivityPosition): number {
  const positionNumber = typeof position === 'number' ? position : position.position;
  if (!Number.isInteger(positionNumber) || positionNumber < 0) {
    throw new TypeError(`A bot activity position must be a nonnegative integer: ${positionNumber}`);
  }
  return positionNumber;
}

function validateTimeout(timeoutMs: number): void {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new TypeError(`A bot activity timeout must be a nonnegative number: ${timeoutMs}`);
  }
}

function describeFilter(filter: BotActivityCriteria & { readonly where?: unknown }): string {
  const { where, ...criteria } = filter;
  return `${JSON.stringify(criteria)}${where === undefined ? '' : ' and its where predicate'}`;
}
