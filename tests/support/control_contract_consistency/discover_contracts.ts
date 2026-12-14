/**
 * Discovers every `ControlOperationContract` exported from `src/api/contracts/*.ts` and extracts
 * their declared refusal reasons from their Zod schemas, so contract consistency and client
 * refusal checks never rely on hand-synced operation lists or parallel YAML walkers.
 */
import type { ControlOperationContract } from '../../../src/api/contracts/operation_contract.ts';
import { INVALID_REQUEST_REASON } from '../../../src/api/contracts/control_errors.ts';
import { readWireJsonSchema } from './wire_json_schema.ts';

const CONTRACTS_DIR_URL = new URL('../../../src/api/contracts/', import.meta.url);
const HTTP_METHODS = new Set(['DELETE', 'GET', 'PATCH', 'POST', 'PUT']);

function isControlOperationContract(value: unknown): value is ControlOperationContract {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.operationId === 'string' &&
    typeof candidate.method === 'string' &&
    HTTP_METHODS.has(candidate.method) &&
    typeof candidate.path === 'string' &&
    candidate.path.startsWith('/') &&
    typeof candidate.success === 'object' &&
    candidate.success !== null &&
    typeof candidate.refusals === 'object' &&
    candidate.refusals !== null
  );
}

/**
 * Loads every exported `ControlOperationContract` under `src/api/contracts/*.ts`, rejecting
 * duplicate `operationId`s or `METHOD path` pairs, and returns them sorted by `operationId`.
 */
export async function discoverControlOperationContracts(): Promise<
  readonly ControlOperationContract[]
> {
  const fileNames: string[] = [];
  for await (const entry of Deno.readDir(CONTRACTS_DIR_URL)) {
    if (entry.isFile && entry.name.endsWith('.ts')) {
      fileNames.push(entry.name);
    }
  }
  fileNames.sort();

  const contracts: ControlOperationContract[] = [];
  const seenIds = new Set<string>();
  const seenRoutes = new Set<string>();
  for (const fileName of fileNames) {
    const mod = await import(new URL(fileName, CONTRACTS_DIR_URL).href) as Record<string, unknown>;
    for (const [exportName, value] of Object.entries(mod)) {
      if (!isControlOperationContract(value)) continue;
      if (seenIds.has(value.operationId)) {
        throw new Error(
          `Duplicate control operationId ${value.operationId} (${fileName}:${exportName})`,
        );
      }
      const routeKey = `${value.method} ${value.path}`;
      if (seenRoutes.has(routeKey)) {
        throw new Error(`Duplicate control route ${routeKey} (${fileName}:${exportName})`);
      }
      seenIds.add(value.operationId);
      seenRoutes.add(routeKey);
      contracts.push(value);
    }
  }
  contracts.sort((left, right) => left.operationId.localeCompare(right.operationId));
  return contracts;
}

/**
 * Extracts every refusal reason declared across `contracts` (excluding validation's
 * `invalid_request`), adds the router's `route_not_found`, and returns them in sorted order.
 */
export function extractControlRefusalReasons(
  contracts: readonly ControlOperationContract[],
): readonly string[] {
  const reasons = new Set<string>(['route_not_found']);
  for (const contract of contracts) {
    for (const [status, schema] of Object.entries(contract.refusals)) {
      collectRefusalReasons(
        readWireJsonSchema(schema, 'output'),
        `${contract.operationId} ${status}`,
        reasons,
      );
    }
  }
  return [...reasons].sort();
}

function collectRefusalReasons(
  schema: unknown,
  label: string,
  reasons: Set<string>,
): void {
  if (typeof schema !== 'object' || schema === null) {
    throw new Error(`Unrecognized non-object refusal schema in ${label}`);
  }
  const record = schema as Record<string, unknown>;
  if (Array.isArray(record.anyOf)) {
    for (const variant of record.anyOf) {
      collectRefusalReasons(variant, label, reasons);
    }
    return;
  }
  const properties = record.properties;
  if (typeof properties !== 'object' || properties === null || !('reason' in properties)) {
    throw new Error(`Unrecognized refusal schema without properties.reason in ${label}`);
  }
  const reason = (properties as Record<string, unknown>).reason;
  if (typeof reason !== 'object' || reason === null) {
    throw new Error(`Unrecognized refusal reason schema in ${label}`);
  }
  const reasonSchema = reason as Record<string, unknown>;
  if (typeof reasonSchema.const === 'string') {
    if (reasonSchema.const !== INVALID_REQUEST_REASON) reasons.add(reasonSchema.const);
    return;
  }
  if (Array.isArray(reasonSchema.enum)) {
    for (const value of reasonSchema.enum) {
      if (typeof value !== 'string') {
        throw new Error(`Non-string refusal reason enum value in ${label}`);
      }
      if (value !== INVALID_REQUEST_REASON) reasons.add(value);
    }
    return;
  }
  throw new Error(`Refusal reason schema in ${label} has neither const nor enum`);
}
