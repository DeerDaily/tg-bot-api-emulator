import { parse as parseYaml } from '@std/yaml';

import { CONTROL_REFUSAL_REASONS } from './control_refusal_reasons.ts';

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

Deno.test('The client knows exactly the refusal reasons the OpenAPI document lists', async () => {
  const documentedReasons = new Set<string>(['route_not_found']);
  const cache = new Map<string, unknown>();
  for await (const entry of Deno.readDir('openapi/paths')) {
    if (!entry.isFile || entry.name.includes('bot-api')) continue;
    const fileUrl = new URL(`../../openapi/paths/${entry.name}`, import.meta.url);
    const pathItem = await readYaml(fileUrl, cache);
    if (typeof pathItem !== 'object' || pathItem === null) continue;
    for (const method of HTTP_METHODS) {
      const operation = (pathItem as Record<string, unknown>)[method];
      if (typeof operation !== 'object' || operation === null) continue;
      const responses = (operation as Record<string, unknown>).responses;
      if (typeof responses !== 'object' || responses === null) continue;
      for (const [status, response] of Object.entries(responses)) {
        if (Number(status) < 400) continue;
        await collectReasonValues(response, fileUrl, cache, documentedReasons);
      }
    }
  }
  const clientReasons = new Set<string>(CONTROL_REFUSAL_REASONS);

  const missing = [...documentedReasons].filter((reason) => !clientReasons.has(reason));
  const undocumented = [...clientReasons].filter((reason) => !documentedReasons.has(reason));
  if (missing.length > 0 || undocumented.length > 0) {
    throw new Error(
      `Expected CONTROL_REFUSAL_REASONS to list the documented reasons: missing ${
        JSON.stringify(missing)
      }, undocumented ${JSON.stringify(undocumented)}`,
    );
  }
});

async function readYaml(fileUrl: URL, cache: Map<string, unknown>): Promise<unknown> {
  const cached = cache.get(fileUrl.href);
  if (cached !== undefined) return cached;
  const parsed = parseYaml(await Deno.readTextFile(fileUrl));
  cache.set(fileUrl.href, parsed);
  return parsed;
}

/**
 * Adds every `enum` or `const` of a `reason` property within an error response (following local
 * `$ref` targets) to `reasons`, excluding `invalid_request` which is a validation error.
 */
async function collectReasonValues(
  value: unknown,
  currentFileUrl: URL,
  cache: Map<string, unknown>,
  reasons: Set<string>,
  visitedRefs: ReadonlySet<string> = new Set(),
): Promise<void> {
  if (Array.isArray(value)) {
    for (const item of value) {
      await collectReasonValues(item, currentFileUrl, cache, reasons, visitedRefs);
    }
    return;
  }
  if (typeof value !== 'object' || value === null) {
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.$ref === 'string' && !record.$ref.startsWith('#')) {
    const targetUrl = new URL(record.$ref, currentFileUrl);
    if (!visitedRefs.has(targetUrl.href)) {
      const nextVisited = new Set(visitedRefs);
      nextVisited.add(targetUrl.href);
      await collectReasonValues(
        await readYaml(targetUrl, cache),
        targetUrl,
        cache,
        reasons,
        nextVisited,
      );
    }
  }
  for (const [key, child] of Object.entries(record)) {
    if (key === 'reason' && typeof child === 'object' && child !== null) {
      const reasonSchema = child as Record<string, unknown>;
      if ('enum' in reasonSchema) {
        if (!Array.isArray(reasonSchema.enum)) {
          throw new TypeError(`Expected a reason enum to be a list, received ${reasonSchema.enum}`);
        }
        for (const reason of reasonSchema.enum) {
          if (typeof reason !== 'string') {
            throw new TypeError(`Expected a reason to be text, received ${JSON.stringify(reason)}`);
          }
          if (reason !== 'invalid_request') reasons.add(reason);
        }
      }
      if ('const' in reasonSchema) {
        if (typeof reasonSchema.const !== 'string') {
          throw new TypeError(
            `Expected a reason const to be text, received ${JSON.stringify(reasonSchema.const)}`,
          );
        }
        if (reasonSchema.const !== 'invalid_request') reasons.add(reasonSchema.const);
      }
    }
    await collectReasonValues(child, currentFileUrl, cache, reasons, visitedRefs);
  }
}
