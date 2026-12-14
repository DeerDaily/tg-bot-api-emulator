/**
 * The shape of a control API operation's contract: one declaration of its HTTP wire facts, which
 * the server registers its route from and the TypeScript client infers its types from.
 *
 * A contract holds wire schemas only. They describe JSON as it crosses the wire, with no
 * transforms, so that a request schema's input type is what a client sends and its output type is
 * what the server decodes, defaults applied. Turning wire values into domain commands, and domain
 * results into wire values, is the job of codecs beside each route.
 */
import type { z } from 'zod';

import { isMediaRange } from '../../http_grammar/media_type.ts';
import { actionReceiptHeadersSchema, type ActionReceiptSource } from './action_receipts.ts';
import type { ReadonlySnapshot } from './readonly_snapshot.ts';

type ControlHttpMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

/** A JSON request body, which the operation may let a request leave out. */
interface RequestBodyContract {
  /** Whether a request must send the body; one without it is read as an empty object. */
  readonly required: boolean;
  readonly schema: z.ZodType;
}

/** A success response's JSON body. */
interface JsonResponseBodyContract<Schema extends z.ZodType = z.ZodType> {
  readonly kind: 'json';
  readonly schema: Schema;
}

/** A success response without content, such as a `204`. */
interface EmptyResponseBodyContract {
  readonly kind: 'empty';
}

/** A success response whose content is bytes of a media type the response names, such as a file. */
interface BytesResponseBodyContract {
  readonly kind: 'bytes';
  /**
   * The media type of the bytes, or the range of media types they may have, such as `image/*` or
   * the range of every media type; the response's `Content-Type` names the exact one.
   */
  readonly mediaTypeRange: string;
}

type ResponseBodyContract =
  | JsonResponseBodyContract
  | EmptyResponseBodyContract
  | BytesResponseBodyContract;

/**
 * How a query parameter is written in a URL, other than as one `name=value` pair, which OpenAPI's
 * default `form` style writes for text, an integer, or a boolean:
 *
 * - `deepObject`: an object of text, one `name[member]=value` pair per member, as OpenAPI's
 *   `deepObject` style writes it;
 * - `json`: a JSON value, written as its JSON text in one `name=value` pair, as OpenAPI's
 *   `content: application/json` describes it.
 */
export type QueryParameterSerialization = 'deepObject' | 'json';

/** The response of an operation that succeeds. */
interface SuccessResponseContract {
  readonly status: number;
  /**
   * The headers the response carries, by name, other than its action receipt's; an optional field
   * is a header it may leave out.
   */
  readonly headers?: z.ZodObject;
  readonly body: ResponseBodyContract;
  /**
   * Where the action receipt comes from that the response carries, in the headers
   * `actionReceiptHeadersSchema` describes; omitted for an operation that answers with none, such
   * as a read.
   */
  readonly actionReceipt?: ActionReceiptSource;
}

/**
 * One control API operation: its route, the parts of a request it reads, and its responses.
 *
 * `path` is an OpenAPI path template from the server root, such as `/sessions/{sessionId}`, and
 * `params` names exactly its placeholders. Path and query parameters arrive as text, and their
 * schemas describe the values that text stands for, as OpenAPI's parameter schemas do: text, an
 * integer written in decimal digits, or a boolean written `true` or `false`; or, for a query
 * parameter that `querySerialization` names, the object or JSON value it writes. A refusal always
 * answers with a JSON error body, so `refusals` gives the body schema of each status the
 * operation refuses a request with, whichever part of the server answers it.
 */
export interface ControlOperationContract {
  /** The OpenAPI document's `operationId` for the operation. */
  readonly operationId: string;
  readonly method: ControlHttpMethod;
  readonly path: `/${string}`;
  readonly params?: z.ZodObject;
  readonly query?: z.ZodObject;
  /** How each query parameter that is not one `name=value` pair is written, by its name. */
  readonly querySerialization?: {
    readonly [name: string]: QueryParameterSerialization | undefined;
  };
  readonly body?: RequestBodyContract;
  readonly success: SuccessResponseContract;
  readonly refusals: { readonly [status: number]: z.ZodType };
}

/** Matches each `{name}` placeholder of a path template. */
const PATH_PLACEHOLDER_PATTERN = /\{([^{}]+)\}/g;

/**
 * A header name as HTTP compares field names: without regard to the case of its ASCII letters, so
 * that `Location` and `location` name one header.
 */
export function normalizeHeaderName(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

/**
 * The headers a route writes itself, which a contract cannot declare as its own: the media type of
 * its body, and its action receipt.
 */
const ROUTE_WRITTEN_HEADER_NAMES: ReadonlySet<string> = new Set(
  ['Content-Type', ...Object.keys(actionReceiptHeadersSchema.shape)].map(normalizeHeaderName),
);

/** Compile-time constraint forbidding `actionReceipt` on literal `GET` operations. */
type ReceiptConstraint<Method extends ControlHttpMethod> = [Method] extends ['GET']
  ? { readonly success: { readonly actionReceipt?: never } }
  : unknown;

/** Collects keys from every member of a union (unlike `keyof`, which intersects union keys). */
type DefinedKeysOfUnion<Value> = Value extends unknown ? {
    [Key in keyof Value]: [Exclude<Value[Key], undefined>] extends [never] ? never : Key;
  }[keyof Value]
  : never;

/** Normalizes string and numeric literal property keys to their `Object.keys` string form. */
type StringifiedPropertyKey<Key> = Key extends string | number ? `${Key}` : never;

/** The declared query parameter names of a contract, or `never` when `query` is absent. */
type ContractQueryKeys<Query> = Query extends { readonly shape: infer Shape }
  ? StringifiedPropertyKey<keyof Shape>
  : never;

type QuerySerializationKeys<Serialization> = StringifiedPropertyKey<
  DefinedKeysOfUnion<Exclude<Serialization, undefined>>
>;

type InvalidSerializationKeys<Query, Serialization> = string extends
  QuerySerializationKeys<Serialization> ? never
  : Exclude<QuerySerializationKeys<Serialization>, ContractQueryKeys<Query>>;

/**
 * Compile-time constraint forbidding `querySerialization` keys absent from `query.shape` on
 * literal contracts (including conditional union maps and numeric keys), while allowing widened
 * `ControlOperationContract` values to reach runtime checks.
 */
type QueryConstraint<Query, Serialization> = [
  InvalidSerializationKeys<Query, Serialization>,
] extends [never] ? unknown
  : {
    readonly querySerialization: {
      readonly [Key in InvalidSerializationKeys<Query, Serialization>]?: never;
    };
  };

/**
 * Declares an operation's contract, keeping its literal types for the server and client to infer
 * from.
 *
 * @throws {Error} when `path` repeats a placeholder or `params` does not name exactly the unique
 * placeholders of `path`, `querySerialization` names a parameter that `query` does not, a bytes
 * success declares text that is no media range, a `GET` declares an action receipt, the success
 * headers name one header twice or name a header the route writes, `Content-Type` or a receipt's,
 * in any letter case, or a refusal status is not an error status.
 */
export function defineControlOperation<
  const Contract extends ControlOperationContract,
  const Method extends ControlHttpMethod = Contract['method'],
>(
  contract:
    & Contract
    & { readonly method: Method }
    & NoInfer<
      ReceiptConstraint<Method> & QueryConstraint<Contract['query'], Contract['querySerialization']>
    >,
): Contract {
  const placeholders = readPathPlaceholders(contract.path);
  const uniquePlaceholders = new Set(placeholders);
  if (uniquePlaceholders.size !== placeholders.length) {
    throw new Error(`${contract.operationId}'s path ${contract.path} repeats a placeholder`);
  }
  const parameterNames = Object.keys(contract.params?.shape ?? {});
  if (
    uniquePlaceholders.size !== parameterNames.length ||
    parameterNames.some((parameterName) => !uniquePlaceholders.has(parameterName))
  ) {
    throw new Error(
      `The params of ${contract.operationId} must name exactly the placeholders of ${contract.path}`,
    );
  }
  const queryParameterNames = Object.keys(contract.query?.shape ?? {});
  for (const [name, mode] of Object.entries(contract.querySerialization ?? {})) {
    if (mode === undefined) continue;
    if (!queryParameterNames.includes(name)) {
      throw new Error(`${contract.operationId} serializes ${name}, which is no query parameter`);
    }
  }
  const successBody = contract.success.body;
  if (successBody.kind === 'bytes' && !isMediaRange(successBody.mediaTypeRange)) {
    throw new Error(
      `${contract.operationId} declares ${successBody.mediaTypeRange}, which is no media range`,
    );
  }
  if (contract.method === 'GET' && contract.success.actionReceipt !== undefined) {
    throw new Error(`${contract.operationId} reads, so it answers with no action receipt`);
  }
  const declaredHeaderNames = new Set<string>();
  for (const name of Object.keys(contract.success.headers?.shape ?? {})) {
    const normalizedName = normalizeHeaderName(name);
    if (ROUTE_WRITTEN_HEADER_NAMES.has(normalizedName)) {
      throw new Error(
        `${contract.operationId} declares the ${name} header, which its route writes`,
      );
    }
    if (declaredHeaderNames.has(normalizedName)) {
      throw new Error(`${contract.operationId} declares the ${name} header twice`);
    }
    declaredHeaderNames.add(normalizedName);
  }
  for (const status of Object.keys(contract.refusals).map(Number)) {
    if (!Number.isInteger(status) || status < 400 || status > 599) {
      throw new Error(`${contract.operationId} refuses with ${status}, which is no error status`);
    }
  }
  return contract;
}

/** The names of a path template's placeholders, in order: `['sessionId']` for `/sessions/{sessionId}`. */
export function readPathPlaceholders(pathTemplate: string): string[] {
  const placeholders: string[] = [];
  for (const match of pathTemplate.matchAll(PATH_PLACEHOLDER_PATTERN)) {
    const name = match[1];
    if (name !== undefined) {
      placeholders.push(name);
    }
  }
  return placeholders;
}

/**
 * What a client sends for an operation, in input semantics: a field the server defaults is
 * optional. A part the operation does not read is absent, and an optional body may be left out.
 * The body is readonly all the way down, as a client only serializes it, so that a caller sends
 * its own values as they are rather than copies.
 */
export type ControlOperationRequest<Contract extends ControlOperationContract> =
  & (Contract['params'] extends z.ZodObject ? { readonly params: z.input<Contract['params']> }
    : { readonly params?: never })
  & (Contract['query'] extends z.ZodObject ? { readonly query: z.input<Contract['query']> }
    : { readonly query?: never })
  & (Contract['body'] extends RequestBodyContract
    ? Contract['body']['required'] extends true
      ? { readonly body: ReadonlySnapshot<z.input<Contract['body']['schema']>> }
    : { readonly body?: ReadonlySnapshot<z.input<Contract['body']['schema']>> }
    : { readonly body?: never });

/**
 * A request as the server decodes it, in output semantics: every default applied. A part the
 * operation does not read is absent.
 */
export type DecodedControlRequest<Contract extends ControlOperationContract> =
  & (Contract['params'] extends z.ZodObject ? { readonly params: z.output<Contract['params']> }
    : unknown)
  & (Contract['query'] extends z.ZodObject ? { readonly query: z.output<Contract['query']> }
    : unknown)
  & (Contract['body'] extends RequestBodyContract
    ? { readonly body: z.output<Contract['body']['schema']> }
    : unknown);

/** The body a success response carries: its JSON value, its bytes, or nothing. */
type SuccessBodyFields<Body extends ResponseBodyContract> = Body extends
  JsonResponseBodyContract<infer Schema> ? { readonly body: z.output<Schema> }
  : Body extends BytesResponseBodyContract
    ? { readonly body: Uint8Array; readonly mediaType: string }
  : { readonly body?: never };

type SuccessHeaderFields<Success extends SuccessResponseContract> = Success['headers'] extends
  z.ZodObject ? { readonly headers: z.output<Success['headers']> }
  : { readonly headers?: never };

/**
 * What a route gives for its success's action receipt: the ID of the session it created, for a
 * receipt from the session's creation; nothing for one captured before the action, which the
 * route's registration captures.
 */
type SuccessReceiptFields<Success extends SuccessResponseContract> =
  Success['actionReceipt'] extends 'session_creation' ? { readonly createdSessionId: string }
    : { readonly createdSessionId?: never };

/** A success response as a route gives it, in output semantics. */
type ControlOperationSuccess<Contract extends ControlOperationContract> =
  & { readonly status: Contract['success']['status'] }
  & SuccessHeaderFields<Contract['success']>
  & SuccessBodyFields<Contract['success']['body']>
  & SuccessReceiptFields<Contract['success']>;

/** A refusal as a route gives it: one of the operation's refusal statuses with its JSON body. */
export type ControlOperationRefusal<Contract extends ControlOperationContract> = {
  readonly [Status in keyof Contract['refusals'] & number]: {
    readonly status: Status;
    readonly body: z.output<Contract['refusals'][Status]>;
  };
}[keyof Contract['refusals'] & number];

/** Any response the operation declares, as a route gives it. */
export type ControlOperationResponse<Contract extends ControlOperationContract> =
  | ControlOperationSuccess<Contract>
  | ControlOperationRefusal<Contract>;

/** A contract whose success response has a JSON body. */
export type JsonSuccessContract = ControlOperationContract & {
  readonly success: { readonly body: JsonResponseBodyContract };
};

/** A contract whose success response has no content. */
export type EmptySuccessContract = ControlOperationContract & {
  readonly success: { readonly body: EmptyResponseBodyContract };
};

/** A contract whose success response is bytes. */
export type BytesSuccessContract = ControlOperationContract & {
  readonly success: { readonly body: BytesResponseBodyContract };
};

/**
 * Every header a success response carries: its own, and its action receipt's when it answers with
 * one; `undefined` when it carries none.
 */
export function readSuccessHeadersSchema(
  success: SuccessResponseContract,
): z.ZodObject | undefined {
  if (success.actionReceipt === undefined) {
    return success.headers;
  }
  return success.headers === undefined
    ? actionReceiptHeadersSchema
    : success.headers.extend(actionReceiptHeadersSchema.shape);
}

/** The JSON value of a success response, as a client reads it, in output semantics. */
export type ControlOperationResult<Contract extends JsonSuccessContract> = z.output<
  Contract['success']['body']['schema']
>;
