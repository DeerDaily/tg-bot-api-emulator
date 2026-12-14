/**
 * The requests tests send on purpose to routes the OpenAPI document describes no operation for,
 * together with the Telegram Bot API error response envelope each allowed route must answer with.
 * Any other request, or any response that departs from the allowed envelope, fails the conformance
 * check.
 */
import type { JsonSchemaValidator } from './json_schema_validator.ts';
import { mediaTypeEssence, parseJsonBody } from './media_types.ts';
import type { JsonSchema } from './openapi_document.ts';
import type { SerializedResponse } from './response_conformance.ts';

interface UndocumentedRouteAllowance {
  /** Why tests send these requests. */
  readonly reason: string;
  readonly allows: (request: UndocumentedRouteRequest) => boolean;
  /** The HTTP error statuses this undocumented Bot API route may legitimately return. */
  readonly allowedStatuses: readonly (401 | 404)[];
}

interface UndocumentedRouteRequest {
  readonly method: string;
  /** Path segments after splitting on `/` and percent-decoding each segment once. */
  readonly decodedSegments: readonly string[];
  /** The listed path the request matches, when the document lists it without the request's method. */
  readonly pathTemplate: string | undefined;
}

/** Lists a Bot API method name only as a path parameter, describing no operation for it. */
const BOT_API_ANY_METHOD_PATH_TEMPLATE = '/sessions/{sessionId}/bot-api/bot{token}/{method}';

/**
 * Closed JSON Schema for non-429 Telegram Bot API error envelopes (`401` / `404`), forbidding
 * `parameters` (retry metadata) and any extra properties.
 */
const BOT_API_NON_RETRY_ERROR_SCHEMA: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['ok', 'error_code', 'description'],
  properties: {
    ok: { type: 'boolean', const: false },
    error_code: { type: 'integer' },
    description: { type: 'string', minLength: 1 },
  },
};

function isBotApiHttpMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'POST';
}

/** Extracts the decoded segments after `/sessions/{sessionId}/bot-api`, or `undefined`. */
function botApiSubpathSegments(
  decodedSegments: readonly string[],
): readonly string[] | undefined {
  if (
    decodedSegments.length < 4 ||
    decodedSegments[0] !== '' ||
    decodedSegments[1] !== 'sessions' ||
    decodedSegments[2].length === 0 ||
    decodedSegments[3] !== 'bot-api'
  ) {
    return undefined;
  }
  return decodedSegments.slice(4);
}

function isBotTokenSegment(segment: string): boolean {
  return segment.startsWith('bot') && segment.length > 'bot'.length;
}

/**
 * Matches a Bot API subresource path under `bot<token>/...` that is not a single method segment:
 * either an empty trailing method (`/bot<token>/`) or extra segments after the method
 * (`/bot<token>/getMe/extra`). Because token authentication runs on `bot<token>/*`, these paths
 * may answer with `401` (unknown token) or `404` (authenticated unknown path).
 */
function isBotTokenSubresourcePath(decodedSegments: readonly string[]): boolean {
  const rest = botApiSubpathSegments(decodedSegments);
  if (rest === undefined || rest.length < 2 || !isBotTokenSegment(rest[0])) {
    return false;
  }
  return (rest.length === 2 && rest[1] === '') || rest.length >= 3;
}

/**
 * Matches intentionally malformed paths under `/sessions/{sessionId}/bot-api` that do not enter
 * `bot<token>/*`: the root itself, a bare `bot<token>` without a trailing slash, or a lone
 * missing-token method name (such as `/bot-api/getMe`, excluding `file` download routes). These
 * never run token authentication and may only answer with `404`.
 */
function isBotApiRootWithoutTokenSubresource(decodedSegments: readonly string[]): boolean {
  const rest = botApiSubpathSegments(decodedSegments);
  if (rest === undefined) return false;
  if (rest.length === 0) return true;
  if (rest.length === 1) {
    const [only] = rest;
    if (only === '' || isBotTokenSegment(only)) return true;
    return only !== 'file' && /^[A-Za-z][A-Za-z0-9]*$/.test(only);
  }
  return false;
}

const UNDOCUMENTED_ROUTE_ALLOWANCES: readonly UndocumentedRouteAllowance[] = [
  {
    reason:
      "Tests call Bot API methods the emulator does not implement, which answer with Telegram's " +
      '404, as the document states.',
    allows: ({ method, pathTemplate }) =>
      isBotApiHttpMethod(method) && pathTemplate === BOT_API_ANY_METHOD_PATH_TEMPLATE,
    allowedStatuses: [401, 404],
  },
  {
    reason:
      'Tests send requests under a Bot API root whose path is not `bot<token>/<method>`: one ' +
      "without a token or a method, or with segments after the method. Each answers with Telegram's " +
      '404.',
    allows: ({ method, pathTemplate, decodedSegments }) =>
      pathTemplate === undefined && isBotApiHttpMethod(method) &&
      isBotTokenSubresourcePath(decodedSegments),
    allowedStatuses: [401, 404],
  },
  {
    reason:
      'Tests send requests under a Bot API root whose path is not `bot<token>/<method>`: one ' +
      "without a token or a method, or with segments after the method. Each answers with Telegram's " +
      '404.',
    allows: ({ method, pathTemplate, decodedSegments }) =>
      pathTemplate === undefined && isBotApiHttpMethod(method) &&
      isBotApiRootWithoutTokenSubresource(decodedSegments),
    allowedStatuses: [404],
  },
];

/** The allowance that covers `request`, if any. */
export function findUndocumentedRouteAllowance(
  request: UndocumentedRouteRequest,
): UndocumentedRouteAllowance | undefined {
  return UNDOCUMENTED_ROUTE_ALLOWANCES.find((allowance) => allowance.allows(request));
}

/**
 * Checks that an allowed undocumented Bot API route answered with one of its permitted error
 * statuses, no `Retry-After` header, an `application/json` content type, and a closed
 * `BotApiErrorResponse` body without retry metadata whose `error_code` matches the HTTP status.
 */
export function findAllowedUndocumentedResponseViolations(
  allowance: UndocumentedRouteAllowance,
  response: SerializedResponse,
  validator: JsonSchemaValidator,
): string[] {
  const violations: string[] = [];
  if (!allowance.allowedStatuses.some((status) => status === response.status)) {
    violations.push(
      `status ${response.status} is not allowed for this undocumented route; expected ${
        allowance.allowedStatuses.join(' or ')
      }`,
    );
  }
  if (response.headers.get('retry-after') !== null) {
    violations.push('a non-429 undocumented Bot API error must not include a Retry-After header');
  }

  const contentType = response.headers.get('content-type');
  if (contentType === null) {
    violations.push(
      response.body.length === 0
        ? 'the undocumented Bot API error response documents a JSON body, but has none'
        : 'the undocumented Bot API error response has a body without a Content-Type',
    );
    return violations;
  }
  const mediaType = mediaTypeEssence(contentType);
  if (mediaType !== 'application/json') {
    violations.push(
      `the Content-Type ${contentType} is not allowed for this undocumented Bot API error; expected application/json`,
    );
    return violations;
  }

  const parsed = parseJsonBody(response.body);
  if (!parsed.parsed) {
    violations.push(`the ${mediaType} body is not JSON: ${parsed.reason}`);
    return violations;
  }

  for (const violation of validator.findViolations(BOT_API_NON_RETRY_ERROR_SCHEMA, parsed.value)) {
    violations.push(`the body: ${violation}`);
  }
  if (
    parsed.value !== null && typeof parsed.value === 'object' && !Array.isArray(parsed.value) &&
    'error_code' in parsed.value && typeof parsed.value.error_code === 'number' &&
    Number.isInteger(parsed.value.error_code) && parsed.value.error_code !== response.status
  ) {
    violations.push(
      `the body error_code ${parsed.value.error_code} does not match HTTP status ${response.status}`,
    );
  }
  return violations;
}
