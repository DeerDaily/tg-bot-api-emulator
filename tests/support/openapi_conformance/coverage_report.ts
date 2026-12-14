/**
 * Reports which documented operations and statuses a test run exercised, from the exchange records
 * that `deno task openapi:coverage` collects, and enforces the conformance coverage gate:
 * - non-empty, valid exchange records with at least one documented exchange
 * - zero conformance departures from the OpenAPI document
 * - at least one conforming 2xx exchange for every operation that documents a 2xx response
 * - no regression against the committed `(operationId, status)` baseline (additions are allowed)
 *
 * Usage:
 * - Check: `deno run --allow-read=. tests/support/openapi_conformance/coverage_report.ts <records>`
 * - Update baseline locally:
 *   `deno run --allow-read=. --allow-write=tests/support/openapi_conformance/coverage_baseline.json tests/support/openapi_conformance/coverage_report.ts --update-baseline <records>`
 */
import { z } from 'zod';

import {
  type ApiSurface,
  apiSurfaceOf,
  type ExchangeRecord,
  exchangeRecordSchema,
} from './exchange_record.ts';
import { type DocumentedOperation, readOpenApiDocument } from './openapi_document.ts';
import { OperationMatcher } from './operation_matcher.ts';
import { findDocumentedResponse } from './response_conformance.ts';

/** Committed baseline of exercised conforming `(operationId, numeric status)` pairs. */
const DEFAULT_BASELINE_URL = new URL('./coverage_baseline.json', import.meta.url);

/** What the run exercised of one documented operation. */
interface OperationCoverage {
  readonly operation: DocumentedOperation;
  /** How many exchanges answered with each documented status key. */
  readonly exchangesByStatusKey: Map<string, number>;
  readonly requestCountsByValidity: Map<string, number>;
  /**
   * How many requests the document allows were refused as malformed, with a 400: refusals that
   * rules beyond the schemas decide, or that show a schema allows too much.
   */
  refusedValidRequestCount: number;
  /** Requests the document does not allow that succeeded, with the reasons it gives. */
  readonly acceptedInvalidRequests: string[];
}

/** What a run exercised of the whole document. */
export interface RunCoverage {
  readonly exchangeCount: number;
  readonly documentedExchangeCount: number;
  readonly operationCoverages: readonly OperationCoverage[];
  /** Unique numeric HTTP statuses observed from conforming documented exchanges, by operationId. */
  readonly observedStatusCodesByOperation: ReadonlyMap<string, ReadonlySet<number>>;
  /** How many requests to undocumented routes each allowance let through. */
  readonly allowedUndocumentedCountsByReason: ReadonlyMap<string, number>;
  readonly departures: readonly string[];
}

export interface CoverageBaseline {
  readonly exercisedStatusCodesByOperation: Readonly<Record<string, readonly number[]>>;
}

export interface CoverageGateResult {
  readonly passed: boolean;
  readonly failures: readonly string[];
}

const SURFACE_TITLES: Readonly<Record<ApiSurface, string>> = {
  control: 'Control API',
  'bot-api': 'Bot API',
};

const statusCodeListSchema = z.array(z.int().min(100).max(599)).min(1);

if (import.meta.main) {
  const args = Deno.args;
  const updateBaseline = args[0] === '--update-baseline';
  const recordsPath = updateBaseline ? args[1] : args[0];
  if (recordsPath === undefined || args.length !== (updateBaseline ? 2 : 1)) {
    console.error(
      'Usage: coverage_report.ts [--update-baseline] <exchange records file>',
    );
    Deno.exit(2);
  }
  try {
    const document = readOpenApiDocument();
    const records = readExchangeRecords(recordsPath);
    const coverage = collectRunCoverage(records, document.operations);
    console.log(formatCoverageReport(coverage));

    if (updateBaseline) {
      const gate = evaluateCoverageGate(coverage, undefined, { requireBaseline: false });
      if (!gate.passed) {
        printGateFailures(gate.failures);
        Deno.exit(1);
      }
      const baseline = buildCoverageBaseline(coverage);
      Deno.writeTextFileSync(DEFAULT_BASELINE_URL, serializeCoverageBaseline(baseline));
      console.log(
        `\nUpdated OpenAPI coverage baseline (${
          countBaselinePairs(baseline)
        } operation/status pairs).`,
      );
    } else {
      const baseline = readCoverageBaseline(DEFAULT_BASELINE_URL, document.operations);
      const gate = evaluateCoverageGate(coverage, baseline, { requireBaseline: true });
      if (!gate.passed) {
        printGateFailures(gate.failures);
        Deno.exit(1);
      }
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    Deno.exit(1);
  }
}

function printGateFailures(failures: readonly string[]): void {
  console.error('\nOpenAPI coverage gate failed:');
  for (const failure of failures) {
    console.error(`  - ${failure}`);
  }
}

/** Reads exchange records from `recordsPath`, failing closed when missing, empty, or malformed. */
export function readExchangeRecords(recordsPath: string): ExchangeRecord[] {
  let text: string;
  try {
    text = Deno.readTextFileSync(recordsPath);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(
        `No OpenAPI exchange record file found at ${recordsPath}; run the test suite with OPENAPI_CONFORMANCE_RECORD_FILE set first`,
      );
    }
    throw error;
  }
  return parseExchangeRecordsText(text, recordsPath);
}

/** Parses JSON Lines exchange records text, failing closed on empty/whitespace or malformed lines. */
export function parseExchangeRecordsText(text: string, sourceName: string): ExchangeRecord[] {
  if (text.trim().length === 0) {
    throw new Error(`No OpenAPI exchange records were captured in ${sourceName}`);
  }
  return text
    .split('\n')
    .map((line, index) => ({ line: line.trim(), lineNumber: index + 1 }))
    .filter(({ line }) => line.length > 0)
    .map(({ line, lineNumber }) => {
      const parsed = exchangeRecordSchema.safeParse(parseJsonLine(line));
      if (!parsed.success) {
        throw new Error(`Line ${lineNumber} of ${sourceName} is not an exchange record`);
      }
      return parsed.data;
    });
}

function parseJsonLine(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** Reads and validates the committed coverage baseline file against `operations`. */
function readCoverageBaseline(
  baselineUrl: URL,
  operations: readonly DocumentedOperation[],
): ReadonlyMap<string, ReadonlySet<number>> {
  let text: string;
  try {
    text = Deno.readTextFileSync(baselineUrl);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(
        `OpenAPI coverage baseline file not found at ${baselineUrl.pathname}; regenerate it locally with \`deno task openapi:coverage:update-baseline\``,
      );
    }
    throw error;
  }
  return parseCoverageBaseline(text, operations, baselineUrl.pathname);
}

/**
 * Validates a coverage baseline JSON string against `operations`, rejecting malformed shapes,
 * empty baselines, duplicate status codes, unknown operations, and undocumented statuses.
 */
export function parseCoverageBaseline(
  text: string,
  operations: readonly DocumentedOperation[],
  sourceName: string,
): ReadonlyMap<string, ReadonlySet<number>> {
  const operationsById = indexOperationsById(operations);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `OpenAPI coverage baseline ${sourceName} is not valid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
  assertNoDuplicateJsonObjectKeys(text, sourceName);
  if (!isPlainRecord(raw)) {
    throw new Error(`OpenAPI coverage baseline ${sourceName} must be a JSON object`);
  }
  const rootEntries = Object.entries(raw);
  if (rootEntries.length !== 1 || rootEntries[0][0] !== 'exercisedStatusCodesByOperation') {
    throw new Error(
      `OpenAPI coverage baseline ${sourceName} has an invalid shape: expected only "exercisedStatusCodesByOperation"`,
    );
  }
  const rawOperationMap = rootEntries[0][1];
  if (!isPlainRecord(rawOperationMap)) {
    throw new Error(
      `OpenAPI coverage baseline ${sourceName} has an invalid shape: "exercisedStatusCodesByOperation" must be an object`,
    );
  }
  const entries = Object.entries(rawOperationMap);
  if (entries.length === 0) {
    throw new Error(`OpenAPI coverage baseline ${sourceName} must not be empty`);
  }

  const requiredByOperation = new Map<string, ReadonlySet<number>>();
  for (const [operationId, rawStatusCodes] of entries) {
    const operation = operationsById.get(operationId);
    if (operation === undefined) {
      throw new Error(
        `OpenAPI coverage baseline ${sourceName} lists unknown operation ${operationId}`,
      );
    }
    const parsedStatuses = statusCodeListSchema.safeParse(rawStatusCodes);
    if (!parsedStatuses.success) {
      throw new Error(
        `OpenAPI coverage baseline ${sourceName} has invalid status list for ${operationId}: ${
          z.prettifyError(parsedStatuses.error)
        }`,
      );
    }
    const uniqueStatuses = new Set<number>();
    for (const statusCode of parsedStatuses.data) {
      if (uniqueStatuses.has(statusCode)) {
        throw new Error(
          `OpenAPI coverage baseline ${sourceName} lists status ${statusCode} twice for ${operationId}`,
        );
      }
      if (findDocumentedResponse(operation, statusCode) === undefined) {
        throw new Error(
          `OpenAPI coverage baseline ${sourceName} lists undocumented status ${statusCode} for ${operationId}`,
        );
      }
      uniqueStatuses.add(statusCode);
    }
    requiredByOperation.set(operationId, uniqueStatuses);
  }
  return requiredByOperation;
}

/** Builds a deterministic, sorted coverage baseline from conforming documented exchanges. */
export function buildCoverageBaseline(coverage: RunCoverage): CoverageBaseline {
  const sortedOperationIds = [...coverage.observedStatusCodesByOperation.keys()].sort(
    compareAscii,
  );
  const exercisedStatusCodesByOperation: Record<string, readonly number[]> = {};
  for (const operationId of sortedOperationIds) {
    const statuses = coverage.observedStatusCodesByOperation.get(operationId);
    if (statuses === undefined || statuses.size === 0) continue;
    exercisedStatusCodesByOperation[operationId] = [...statuses].sort((a, b) => a - b);
  }
  return { exercisedStatusCodesByOperation };
}

/** Serializes a coverage baseline to deterministic formatted JSON ending with a newline. */
export function serializeCoverageBaseline(baseline: CoverageBaseline): string {
  return `${JSON.stringify(baseline, null, 2)}\n`;
}

function countBaselinePairs(baseline: CoverageBaseline): number {
  return sum(Object.values(baseline.exercisedStatusCodesByOperation).map((codes) => codes.length));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Verifies that an already-parsed RFC 8259 JSON string contains no duplicate keys in any object,
 * catching collisions (including unicode-escaped duplicates) that `JSON.parse` would silently
 * collapse.
 */
function assertNoDuplicateJsonObjectKeys(text: string, sourceName: string): void {
  type Container =
    | { readonly kind: 'object'; readonly seenKeys: Set<string>; expectKey: boolean }
    | { readonly kind: 'array' };
  const stack: Container[] = [];
  let index = 0;
  while (index < text.length) {
    const ch = text[index];
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      index++;
      continue;
    }
    if (ch === '{') {
      stack.push({ kind: 'object', seenKeys: new Set(), expectKey: true });
      index++;
      continue;
    }
    if (ch === '}') {
      stack.pop();
      index++;
      continue;
    }
    if (ch === '[') {
      stack.push({ kind: 'array' });
      index++;
      continue;
    }
    if (ch === ']') {
      stack.pop();
      index++;
      continue;
    }
    if (ch === ',') {
      const top = stack.at(-1);
      if (top?.kind === 'object') top.expectKey = true;
      index++;
      continue;
    }
    if (ch === ':') {
      const top = stack.at(-1);
      if (top?.kind === 'object') top.expectKey = false;
      index++;
      continue;
    }
    if (ch === '"') {
      const start = index;
      index++;
      while (index < text.length) {
        const inner = text[index];
        if (inner === '\\') {
          index += 2;
          continue;
        }
        if (inner === '"') {
          index++;
          break;
        }
        index++;
      }
      const top = stack.at(-1);
      if (top?.kind === 'object' && top.expectKey) {
        const key: unknown = JSON.parse(text.slice(start, index));
        if (typeof key === 'string') {
          if (top.seenKeys.has(key)) {
            throw new Error(
              `OpenAPI coverage baseline ${sourceName} lists duplicate key ${JSON.stringify(key)}`,
            );
          }
          top.seenKeys.add(key);
        }
        top.expectKey = false;
      }
      continue;
    }
    index++;
  }
}

function indexOperationsById(
  operations: readonly DocumentedOperation[],
): ReadonlyMap<string, DocumentedOperation> {
  const byId = new Map<string, DocumentedOperation>();
  for (const operation of operations) {
    if (byId.has(operation.operationId)) {
      throw new Error(`The OpenAPI document lists operationId ${operation.operationId} twice`);
    }
    byId.set(operation.operationId, operation);
  }
  return byId;
}

/** Collects operation coverage, observed conforming pairs, and departures from `records`. */
export function collectRunCoverage(
  records: readonly ExchangeRecord[],
  operations: readonly DocumentedOperation[] = readOpenApiDocument().operations,
): RunCoverage {
  const operationsById = indexOperationsById(operations);
  const matcher = new OperationMatcher({
    operations,
    pathTemplates: [...new Set(operations.map((operation) => operation.pathTemplate))],
    schemaFiles: new Map(),
  });
  const coverageByOperationId = new Map(
    operations.map((operation) => [operation.operationId, emptyCoverage(operation)]),
  );
  const observedStatusCodesByOperation = new Map<string, Set<number>>();
  const allowedUndocumentedCountsByReason = new Map<string, number>();
  const departures: string[] = [];
  let documentedExchangeCount = 0;

  for (const [recordIndex, record] of records.entries()) {
    const recordNumber = recordIndex + 1;
    const { request, route, status } = record;
    departures.push(
      ...record.violations.map((violation) =>
        `${request.method} ${request.path} ${status}: ${violation}`
      ),
    );
    if (route.kind === 'allowed-undocumented') {
      increment(allowedUndocumentedCountsByReason, route.allowanceReason);
      continue;
    }
    if (route.kind === 'undocumented') {
      if (record.violations.length === 0) {
        throw new Error(
          `Inconsistent exchange record #${recordNumber}: undocumented route ${request.method} ${request.path} has no violations`,
        );
      }
      continue;
    }

    documentedExchangeCount++;
    const operation = operationsById.get(route.operationId);
    const coverage = coverageByOperationId.get(route.operationId);
    if (operation === undefined || coverage === undefined) {
      throw new Error(
        `Inconsistent exchange record #${recordNumber}: names unknown operation ${route.operationId}`,
      );
    }
    const expectedSurface = apiSurfaceOf(operation.pathTemplate);
    if (
      route.method !== operation.method ||
      route.pathTemplate !== operation.pathTemplate ||
      route.surface !== expectedSurface
    ) {
      throw new Error(
        `Inconsistent exchange record #${recordNumber}: ${route.operationId} recorded ` +
          `(${route.surface} ${route.method} ${route.pathTemplate}), expected ` +
          `(${expectedSurface} ${operation.method} ${operation.pathTemplate})`,
      );
    }
    const matched = matcher.match(request.method, request.path);
    if (matched.kind !== 'operation' || matched.operation.operationId !== route.operationId) {
      const resolvedLabel = matched.kind === 'operation'
        ? matched.operation.operationId
        : matched.kind;
      throw new Error(
        `Inconsistent exchange record #${recordNumber}: ${request.method} ${request.path} ` +
          `resolves to ${resolvedLabel}, not recorded operation ${route.operationId}`,
      );
    }
    if (route.statusKey !== undefined) increment(coverage.exchangesByStatusKey, route.statusKey);

    if (record.violations.length === 0) {
      const documentedResponse = findDocumentedResponse(operation, status);
      if (documentedResponse === undefined) {
        throw new Error(
          `Inconsistent exchange record #${recordNumber}: ${route.operationId} recorded conforming status ${status}, which is not documented`,
        );
      }
      if (route.statusKey !== documentedResponse.statusKey) {
        throw new Error(
          `Inconsistent exchange record #${recordNumber}: ${route.operationId} status ${status} recorded statusKey ${
            JSON.stringify(route.statusKey)
          }, expected ${JSON.stringify(documentedResponse.statusKey)}`,
        );
      }
      let statuses = observedStatusCodesByOperation.get(route.operationId);
      if (statuses === undefined) {
        statuses = new Set<number>();
        observedStatusCodesByOperation.set(route.operationId, statuses);
      }
      statuses.add(status);
    }

    const classification = route.requestClassification;
    increment(coverage.requestCountsByValidity, classification.validity);
    if (classification.validity === 'valid' && status === 400) {
      coverage.refusedValidRequestCount++;
    } else if (classification.validity === 'invalid' && status >= 200 && status < 300) {
      coverage.acceptedInvalidRequests.push(
        `${request.method} ${request.path}${request.query} ${status}: ${
          classification.reasons.join('; ')
        }`,
      );
    }
  }
  return {
    exchangeCount: records.length,
    documentedExchangeCount,
    operationCoverages: [...coverageByOperationId.values()],
    observedStatusCodesByOperation,
    allowedUndocumentedCountsByReason,
    departures,
  };
}

/**
 * Evaluates the fail-closed OpenAPI coverage gate:
 * 1. At least one exchange and at least one documented exchange were captured.
 * 2. Zero conformance departures occurred.
 * 3. Every operation declaring an explicit 2xx response (`200`–`299` or `2XX`) has at least one
 *    conforming 2xx exchange (a `default` response alone does not create a success obligation).
 * 4. Every `(operationId, status)` pair in `baseline` was exercised as a conforming exchange
 *    (additions beyond the baseline are allowed).
 */
export function evaluateCoverageGate(
  coverage: RunCoverage,
  baseline: ReadonlyMap<string, ReadonlySet<number>> | undefined,
  { requireBaseline = true }: { readonly requireBaseline?: boolean } = {},
): CoverageGateResult {
  const failures: string[] = [];

  if (coverage.exchangeCount === 0) {
    failures.push('No OpenAPI exchanges were recorded');
  } else if (coverage.documentedExchangeCount === 0) {
    failures.push('Zero documented OpenAPI exchanges were recorded');
  }

  if (coverage.departures.length > 0) {
    failures.push(
      `${coverage.departures.length} conformance departure(s) from the OpenAPI document`,
    );
  }

  const missingSuccessOperations: string[] = [];
  const operationsById = new Map<string, DocumentedOperation>();
  for (const { operation } of coverage.operationCoverages) {
    operationsById.set(operation.operationId, operation);
    if (!declaresExplicitSuccessResponse(operation)) continue;
    const observed = coverage.observedStatusCodesByOperation.get(operation.operationId);
    const hasConforming2xx = observed !== undefined &&
      [...observed].some((status) => status >= 200 && status < 300);
    if (!hasConforming2xx) {
      missingSuccessOperations.push(
        `${operation.operationId} (${operation.method.toUpperCase()} ${operation.pathTemplate})`,
      );
    }
  }
  for (const label of missingSuccessOperations.sort(compareAscii)) {
    failures.push(`No conforming 2xx response exercised for ${label}`);
  }

  if (baseline === undefined) {
    if (requireBaseline) {
      failures.push(
        'OpenAPI coverage baseline is required; regenerate locally with `deno task openapi:coverage:update-baseline`',
      );
    }
  } else {
    const missingPairs: { readonly operationId: string; readonly status: number }[] = [];
    for (const [operationId, requiredStatuses] of baseline) {
      const observed = coverage.observedStatusCodesByOperation.get(operationId);
      for (const status of requiredStatuses) {
        if (observed === undefined || !observed.has(status)) {
          missingPairs.push({ operationId, status });
        }
      }
    }
    missingPairs.sort((left, right) =>
      compareAscii(left.operationId, right.operationId) || left.status - right.status
    );
    for (const { operationId, status } of missingPairs) {
      const operation = operationsById.get(operationId);
      const label = operation === undefined
        ? operationId
        : `${operation.operationId} (${operation.method.toUpperCase()} ${operation.pathTemplate})`;
      failures.push(
        `Baseline regression: ${label} no longer exercised conforming status ${status}`,
      );
    }
    if (missingPairs.length > 0) {
      failures.push(
        'If an operation or status was intentionally removed or changed, regenerate the baseline locally with `deno task openapi:coverage:update-baseline` and review the diff.',
      );
    }
  }

  return { passed: failures.length === 0, failures };
}

/** Whether `operation` declares an explicit `200`–`299` or `2XX` response (not `default` alone). */
function declaresExplicitSuccessResponse(operation: DocumentedOperation): boolean {
  for (const statusKey of operation.responses.keys()) {
    if (statusKey === '2XX' || /^2\d\d$/.test(statusKey)) {
      return true;
    }
  }
  return false;
}

/** Formats what a run exercised of the repository's OpenAPI document as plain text. */
export function formatCoverageReport(coverage: RunCoverage): string {
  const lines = [
    'OpenAPI conformance coverage of openapi/openapi.yaml',
    '',
    `${coverage.exchangeCount} exchanges checked, ${coverage.departures.length} departures from ` +
    'the document.',
  ];
  for (const surface of ['control', 'bot-api'] as const) {
    lines.push('', ...formatSurfaceCoverage(surface, coverage.operationCoverages));
  }
  lines.push('', 'Requests to undocumented routes that tests send on purpose:');
  if (coverage.allowedUndocumentedCountsByReason.size === 0) lines.push('  none');
  for (const [reason, count] of coverage.allowedUndocumentedCountsByReason) {
    lines.push(`  ${count} × ${reason}`);
  }
  lines.push('', 'Departures from the document:');
  if (coverage.departures.length === 0) lines.push('  none');
  lines.push(...coverage.departures.map((departure) => `  ${departure}`));
  return lines.join('\n');
}

function emptyCoverage(operation: DocumentedOperation): OperationCoverage {
  return {
    operation,
    exchangesByStatusKey: new Map(),
    requestCountsByValidity: new Map(),
    refusedValidRequestCount: 0,
    acceptedInvalidRequests: [],
  };
}

function formatSurfaceCoverage(
  surface: ApiSurface,
  coverages: readonly OperationCoverage[],
): string[] {
  const surfaceCoverages = coverages.filter((coverage) =>
    apiSurfaceOf(coverage.operation.pathTemplate) === surface
  );
  const exercised = surfaceCoverages.filter((coverage) => coverage.exchangesByStatusKey.size > 0);
  const documentedStatusCount = sum(
    surfaceCoverages.map((coverage) => coverage.operation.responses.size),
  );
  const exercisedStatusCount = sum(
    surfaceCoverages.map((coverage) => coverage.exchangesByStatusKey.size),
  );
  const lines = [
    `${
      SURFACE_TITLES[surface]
    }: ${exercised.length} of ${surfaceCoverages.length} operations and ` +
    `${exercisedStatusCount} of ${documentedStatusCount} documented statuses exercised.`,
  ];
  for (const coverage of surfaceCoverages) {
    const { operation } = coverage;
    const unexercised = [...operation.responses.keys()].filter((statusKey) =>
      !coverage.exchangesByStatusKey.has(statusKey)
    );
    lines.push(
      `  ${operation.operationId} (${operation.method.toUpperCase()} ${operation.pathTemplate})`,
      `    exercised: ${formatCounts(coverage.exchangesByStatusKey)}`,
      `    not exercised: ${unexercised.length === 0 ? 'none' : unexercised.join(', ')}`,
    );
    if (surface === 'control' && coverage.requestCountsByValidity.size > 0) {
      lines.push(`    requests: ${formatCounts(coverage.requestCountsByValidity)}`);
    }
    if (coverage.refusedValidRequestCount > 0) {
      lines.push(
        `    requests the schemas allow, refused with 400: ${coverage.refusedValidRequestCount}`,
      );
    }
    for (const acceptedInvalidRequest of coverage.acceptedInvalidRequests) {
      lines.push(`    request the document does not allow, accepted: ${acceptedInvalidRequest}`);
    }
  }
  return lines;
}

function formatCounts(counts: ReadonlyMap<string, number>): string {
  if (counts.size === 0) return 'none';
  return [...counts].sort(([left], [right]) => compareAscii(left, right))
    .map(([key, count]) => `${key} ×${count}`).join(', ');
}

function compareAscii(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function increment<Key>(counts: Map<Key, number>, key: Key): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
