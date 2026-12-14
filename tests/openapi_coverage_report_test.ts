import { assertEquals, assertThrows } from '@std/assert';

import {
  buildCoverageBaseline,
  collectRunCoverage,
  evaluateCoverageGate,
  formatCoverageReport,
  parseCoverageBaseline,
  parseExchangeRecordsText,
  readExchangeRecords,
  serializeCoverageBaseline,
} from './support/openapi_conformance/coverage_report.ts';
import type { ExchangeRecord } from './support/openapi_conformance/exchange_record.ts';
import type {
  DocumentedOperation,
  DocumentedResponse,
} from './support/openapi_conformance/openapi_document.ts';

const EMPTY_RESPONSE: DocumentedResponse = {
  headers: new Map(),
  content: new Map(),
};

function makeOperation(
  operationId: string,
  method: DocumentedOperation['method'],
  pathTemplate: string,
  statusKeys: readonly string[],
): DocumentedOperation {
  return {
    operationId,
    method,
    pathTemplate,
    parameters: [],
    requestBody: undefined,
    responses: new Map(statusKeys.map((key) => [key, EMPTY_RESPONSE])),
  };
}

function makeDocumentedRecord(
  operation: DocumentedOperation,
  status: number,
  statusKey: string | undefined,
  violations: readonly string[] = [],
): ExchangeRecord {
  return {
    request: {
      method: operation.method.toUpperCase(),
      path: operation.pathTemplate
        .replace('{sessionId}', 's1')
        .replace('{widgetId}', '1')
        .replace('{token}', '1:secret'),
      query: '',
    },
    status,
    route: {
      kind: 'documented',
      surface: operation.pathTemplate.includes('/bot-api/') ? 'bot-api' : 'control',
      operationId: operation.operationId,
      method: operation.method,
      pathTemplate: operation.pathTemplate,
      ...(statusKey === undefined ? {} : { statusKey }),
      requestClassification: { validity: 'valid' },
    },
    violations: [...violations],
  };
}

function makeAllowedUndocumentedRecord(status = 404): ExchangeRecord {
  return {
    request: { method: 'POST', path: '/sessions/s1/bot-api/bot1:secret/sendDice', query: '' },
    status,
    route: { kind: 'allowed-undocumented', allowanceReason: 'Unknown Bot API method' },
    violations: [],
  };
}

const CREATE_WIDGET = makeOperation('createWidget', 'post', '/sessions/{sessionId}/widgets', [
  '201',
  '400',
]);
const DELETE_WIDGET = makeOperation(
  'deleteWidget',
  'delete',
  '/sessions/{sessionId}/widgets/{widgetId}',
  ['204', '404'],
);
const RANGE_OPERATION = makeOperation('rangeOp', 'get', '/sessions/{sessionId}/range', [
  '2XX',
  '4XX',
  'default',
]);
const DEFAULT_ONLY_OPERATION = makeOperation('defaultOnly', 'get', '/sessions/{sessionId}/audit', [
  'default',
]);
const ERROR_ONLY_OPERATION = makeOperation('errorOnly', 'get', '/sessions/{sessionId}/errors', [
  '400',
  '404',
]);

Deno.test('readExchangeRecords and parseExchangeRecordsText fail closed on missing, empty, or malformed input', () => {
  assertThrows(
    () => readExchangeRecords('./.nonexistent-openapi-records-file-for-test.jsonl'),
    Error,
    'No OpenAPI exchange record file found',
  );
  assertThrows(
    () => parseExchangeRecordsText('', 'empty.jsonl'),
    Error,
    'No OpenAPI exchange records were captured',
  );
  assertThrows(
    () => parseExchangeRecordsText('   \n\t\n', 'blank.jsonl'),
    Error,
    'No OpenAPI exchange records were captured',
  );
  assertThrows(
    () => parseExchangeRecordsText('{not json\n', 'bad.jsonl'),
    Error,
    'Line 1 of bad.jsonl is not an exchange record',
  );
  assertThrows(
    () => parseExchangeRecordsText('{"unexpected":true}\n', 'wrong-shape.jsonl'),
    Error,
    'Line 1 of wrong-shape.jsonl is not an exchange record',
  );
  // Out-of-range HTTP status codes (e.g. 700) are rejected at record parse time.
  const outOfRangeStatus = makeDocumentedRecord(DEFAULT_ONLY_OPERATION, 700, 'default');
  assertThrows(
    () => parseExchangeRecordsText(`${JSON.stringify(outOfRangeStatus)}\n`, 'status-700.jsonl'),
    Error,
    'Line 1 of status-700.jsonl is not an exchange record',
  );
});

Deno.test('collectRunCoverage rejects duplicate operationIds and inconsistent documented or undocumented records', () => {
  const getMe = makeOperation('getMe', 'post', '/sessions/{sessionId}/bot-api/bot{token}/getMe', [
    '200',
  ]);
  const operations = [CREATE_WIDGET, DELETE_WIDGET, getMe];
  const validCreate = makeDocumentedRecord(CREATE_WIDGET, 201, '201');
  const validGetMeViaGet: ExchangeRecord = {
    ...makeDocumentedRecord(getMe, 200, '200'),
    request: { method: 'GET', path: '/sessions/s1/bot-api/bot1:secret/GETME', query: '' },
  };

  // Sanity check: Bot API GET-to-POST fallback and case-insensitive method matching are accepted.
  const validRun = collectRunCoverage([validCreate, validGetMeViaGet], operations);
  assertEquals(validRun.observedStatusCodesByOperation.get('getMe')?.has(200), true);

  assertThrows(
    () => collectRunCoverage([], [CREATE_WIDGET, CREATE_WIDGET]),
    Error,
    'lists operationId createWidget twice',
  );

  // Conforming record claiming an undocumented status fails.
  const undocumentedStatusRecord = makeDocumentedRecord(CREATE_WIDGET, 500, '500');
  assertThrows(
    () => collectRunCoverage([validCreate, undocumentedStatusRecord], operations),
    Error,
    'Inconsistent exchange record #2: createWidget recorded conforming status 500',
  );

  // Conforming record with mismatched statusKey fails.
  const wrongKeyRecord = makeDocumentedRecord(CREATE_WIDGET, 201, '200');
  assertThrows(
    () => collectRunCoverage([validCreate, wrongKeyRecord], operations),
    Error,
    'Inconsistent exchange record #2: createWidget status 201 recorded statusKey "200", expected "201"',
  );

  // Contradictory route metadata (control record relabeled as getMe) fails in mixed captures.
  const contradictoryRoute: ExchangeRecord = {
    ...validCreate,
    route: {
      ...validCreate.route,
      kind: 'documented',
      operationId: 'getMe',
      surface: 'control',
      method: 'post',
      pathTemplate: CREATE_WIDGET.pathTemplate,
      statusKey: '200',
      requestClassification: { validity: 'valid' },
    },
    status: 200,
  };
  assertThrows(
    () => collectRunCoverage([validCreate, contradictoryRoute], operations),
    Error,
    'Inconsistent exchange record #2: getMe recorded (control post /sessions/{sessionId}/widgets)',
  );

  // Request URL/method resolving to a different operation than recorded route metadata fails.
  const mismatchedRequest: ExchangeRecord = {
    ...makeDocumentedRecord(getMe, 200, '200'),
    request: { method: 'POST', path: '/sessions/s1/widgets', query: '' },
  };
  assertThrows(
    () => collectRunCoverage([validCreate, mismatchedRequest], operations),
    Error,
    'Inconsistent exchange record #2: POST /sessions/s1/widgets resolves to createWidget, not recorded operation getMe',
  );

  // Undocumented route with no violations fails even alongside valid exchanges.
  const silentUndocumented: ExchangeRecord = {
    request: { method: 'GET', path: '/sessions/s1/unknown', query: '' },
    status: 404,
    route: { kind: 'undocumented' },
    violations: [],
  };
  assertThrows(
    () => collectRunCoverage([validCreate, silentUndocumented], operations),
    Error,
    'Inconsistent exchange record #2: undocumented route GET /sessions/s1/unknown has no violations',
  );
});

Deno.test('evaluateCoverageGate fails closed on empty captures, allowance-only captures, and missing baseline', () => {
  const operations = [CREATE_WIDGET];
  const emptyCoverage = collectRunCoverage([], operations);
  const emptyGate = evaluateCoverageGate(emptyCoverage, undefined, { requireBaseline: true });
  assertEquals(emptyGate.passed, false);
  assertEquals(
    emptyGate.failures.some((failure) => failure.includes('No OpenAPI exchanges were recorded')),
    true,
  );
  assertEquals(
    emptyGate.failures.some((failure) => failure.includes('OpenAPI coverage baseline is required')),
    true,
  );

  const allowanceOnlyCoverage = collectRunCoverage([makeAllowedUndocumentedRecord()], operations);
  const allowanceOnlyGate = evaluateCoverageGate(allowanceOnlyCoverage, undefined, {
    requireBaseline: false,
  });
  assertEquals(allowanceOnlyGate.passed, false);
  assertEquals(
    allowanceOnlyGate.failures.some((failure) =>
      failure.includes('Zero documented OpenAPI exchanges were recorded')
    ),
    true,
  );
});

Deno.test('evaluateCoverageGate enforces the 2xx floor for exact and 2XX range operations, but not default-only or error-only operations', () => {
  const operations = [
    CREATE_WIDGET,
    DELETE_WIDGET,
    RANGE_OPERATION,
    DEFAULT_ONLY_OPERATION,
    ERROR_ONLY_OPERATION,
  ];

  // Error-only exercise on CREATE_WIDGET and RANGE_OPERATION fails the 2xx floor.
  const errorOnlyRun = collectRunCoverage(
    [
      makeDocumentedRecord(CREATE_WIDGET, 400, '400'),
      makeDocumentedRecord(DELETE_WIDGET, 204, '204'),
      makeDocumentedRecord(RANGE_OPERATION, 404, '4XX'),
      makeDocumentedRecord(DEFAULT_ONLY_OPERATION, 500, 'default'),
      makeDocumentedRecord(ERROR_ONLY_OPERATION, 400, '400'),
    ],
    operations,
  );
  const failedGate = evaluateCoverageGate(errorOnlyRun, undefined, { requireBaseline: false });
  assertEquals(failedGate.passed, false);
  assertEquals(failedGate.failures, [
    'No conforming 2xx response exercised for createWidget (POST /sessions/{sessionId}/widgets)',
    'No conforming 2xx response exercised for rangeOp (GET /sessions/{sessionId}/range)',
  ]);

  // Conforming 201, 204, and 202 (via 2XX) satisfy the 2xx floor; defaultOnly and errorOnly need no 2xx.
  const passingRun = collectRunCoverage(
    [
      makeDocumentedRecord(CREATE_WIDGET, 201, '201'),
      makeDocumentedRecord(DELETE_WIDGET, 204, '204'),
      makeDocumentedRecord(RANGE_OPERATION, 202, '2XX'),
      makeDocumentedRecord(DEFAULT_ONLY_OPERATION, 500, 'default'),
      makeDocumentedRecord(ERROR_ONLY_OPERATION, 404, '404'),
    ],
    operations,
  );
  const passingGate = evaluateCoverageGate(passingRun, undefined, { requireBaseline: false });
  assertEquals(passingGate, { passed: true, failures: [] });
});

Deno.test('evaluateCoverageGate treats departing exchanges as fatal and excludes them from satisfying coverage', () => {
  const operations = [CREATE_WIDGET];
  const departingRun = collectRunCoverage(
    [makeDocumentedRecord(CREATE_WIDGET, 201, '201', ['missing required Location header'])],
    operations,
  );
  const baseline = parseCoverageBaseline(
    JSON.stringify({ exercisedStatusCodesByOperation: { createWidget: [201] } }),
    operations,
    'baseline.json',
  );
  const gate = evaluateCoverageGate(departingRun, baseline);
  assertEquals(gate.passed, false);
  assertEquals(
    gate.failures.some((failure) => failure.includes('1 conformance departure(s)')),
    true,
  );
  assertEquals(
    gate.failures.some((failure) =>
      failure.includes('No conforming 2xx response exercised for createWidget')
    ),
    true,
  );
  assertEquals(
    gate.failures.some((failure) =>
      failure.includes('Baseline regression: createWidget') && failure.includes('status 201')
    ),
    true,
  );
});

Deno.test('baseline comparison allows additions and deduplicates exchanges, but fails on dropped statuses', () => {
  const operations = [CREATE_WIDGET, DELETE_WIDGET, RANGE_OPERATION];
  const initialRun = collectRunCoverage(
    [
      makeDocumentedRecord(CREATE_WIDGET, 201, '201'),
      makeDocumentedRecord(CREATE_WIDGET, 201, '201'),
      makeDocumentedRecord(CREATE_WIDGET, 400, '400'),
      makeDocumentedRecord(DELETE_WIDGET, 204, '204'),
      makeDocumentedRecord(RANGE_OPERATION, 200, '2XX'),
      makeDocumentedRecord(RANGE_OPERATION, 418, '4XX'),
      makeAllowedUndocumentedRecord(),
    ],
    operations,
  );
  const built = buildCoverageBaseline(initialRun);
  assertEquals(built, {
    exercisedStatusCodesByOperation: {
      createWidget: [201, 400],
      deleteWidget: [204],
      rangeOp: [200, 418],
    },
  });
  const serialized = serializeCoverageBaseline(built);
  const baseline = parseCoverageBaseline(serialized, operations, 'coverage_baseline.json');

  // Additions beyond baseline (e.g. deleteWidget 404, rangeOp 503 via default) pass.
  const expandedRun = collectRunCoverage(
    [
      makeDocumentedRecord(CREATE_WIDGET, 201, '201'),
      makeDocumentedRecord(CREATE_WIDGET, 400, '400'),
      makeDocumentedRecord(DELETE_WIDGET, 204, '204'),
      makeDocumentedRecord(DELETE_WIDGET, 404, '404'),
      makeDocumentedRecord(RANGE_OPERATION, 200, '2XX'),
      makeDocumentedRecord(RANGE_OPERATION, 418, '4XX'),
      makeDocumentedRecord(RANGE_OPERATION, 503, 'default'),
    ],
    operations,
  );
  assertEquals(evaluateCoverageGate(expandedRun, baseline), { passed: true, failures: [] });

  // Dropping an error status (createWidget 400 and rangeOp 418) fails with sorted regressions.
  const regressedRun = collectRunCoverage(
    [
      makeDocumentedRecord(CREATE_WIDGET, 201, '201'),
      makeDocumentedRecord(DELETE_WIDGET, 204, '204'),
      makeDocumentedRecord(RANGE_OPERATION, 200, '2XX'),
    ],
    operations,
  );
  const regressedGate = evaluateCoverageGate(regressedRun, baseline);
  assertEquals(regressedGate.passed, false);
  assertEquals(regressedGate.failures.slice(0, 2), [
    'Baseline regression: createWidget (POST /sessions/{sessionId}/widgets) no longer exercised conforming status 400',
    'Baseline regression: rangeOp (GET /sessions/{sessionId}/range) no longer exercised conforming status 418',
  ]);
  assertEquals(
    regressedGate.failures[2].includes('deno task openapi:coverage:update-baseline'),
    true,
  );

  // Report formatting stays clean and includes allowance statistics.
  const report = formatCoverageReport(initialRun);
  assertEquals(report.includes('7 exchanges checked, 0 departures'), true);
  assertEquals(report.includes('1 × Unknown Bot API method'), true);
});

Deno.test('parseCoverageBaseline rejects malformed, empty, duplicate, unknown, or undocumented entries', () => {
  const operations = [CREATE_WIDGET, RANGE_OPERATION];

  assertThrows(
    () => parseCoverageBaseline('{bad', operations, 'baseline.json'),
    Error,
    'is not valid JSON',
  );
  assertThrows(
    () => parseCoverageBaseline('{}', operations, 'baseline.json'),
    Error,
    'has an invalid shape',
  );
  assertThrows(
    () =>
      parseCoverageBaseline(
        JSON.stringify({ exercisedStatusCodesByOperation: {} }),
        operations,
        'baseline.json',
      ),
    Error,
    'must not be empty',
  );
  assertThrows(
    () =>
      parseCoverageBaseline(
        JSON.stringify({ exercisedStatusCodesByOperation: { createWidget: [201, 201] } }),
        operations,
        'baseline.json',
      ),
    Error,
    'lists status 201 twice for createWidget',
  );
  assertThrows(
    () =>
      parseCoverageBaseline(
        JSON.stringify({ exercisedStatusCodesByOperation: { removedOp: [200] } }),
        operations,
        'baseline.json',
      ),
    Error,
    'lists unknown operation removedOp',
  );
  assertThrows(
    () =>
      parseCoverageBaseline(
        JSON.stringify({ exercisedStatusCodesByOperation: { createWidget: [404] } }),
        operations,
        'baseline.json',
      ),
    Error,
    'lists undocumented status 404 for createWidget',
  );
  // Raw JSON with duplicate operation keys (which JSON.parse would silently collapse) is rejected.
  assertThrows(
    () =>
      parseCoverageBaseline(
        '{"exercisedStatusCodesByOperation":{"createWidget":[201,400],"createWidget":[201]}}',
        operations,
        'duplicate-key.json',
      ),
    Error,
    'lists duplicate key "createWidget"',
  );
  assertThrows(
    () =>
      parseCoverageBaseline(
        '{"exercisedStatusCodesByOperation":{"createWidget":[201,400],"\\u0063reateWidget":[201]}}',
        operations,
        'unicode-duplicate-key.json',
      ),
    Error,
    'lists duplicate key "createWidget"',
  );
  // Special own keys such as __proto__ are not silently dropped during schema parsing.
  assertThrows(
    () =>
      parseCoverageBaseline(
        '{"exercisedStatusCodesByOperation":{"createWidget":[201],"__proto__":[400]}}',
        operations,
        'proto-key.json',
      ),
    Error,
    'lists unknown operation __proto__',
  );
});
