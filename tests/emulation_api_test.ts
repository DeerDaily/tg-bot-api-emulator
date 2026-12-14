import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { z } from 'zod';
import { type EmulationApi, requestJson, requestJsonWithSchema } from './support/emulation_api.ts';

Deno.test('requestJson returns unknown body, serializes optional request bodies, and lazily throws on empty responses', async () => {
  const captured: { path: string; init: RequestInit | undefined }[] = [];
  const api: EmulationApi = {
    request(path, init) {
      captured.push({ path, init });
      if (path === '/empty') {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  };

  const created = await requestJson(api, 'POST', '/items', { name: 'Ada' });
  assertEquals(created, { status: 201, body: { ok: true } });
  assertEquals(captured[0], {
    path: '/items',
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ada' }),
    },
  });

  const empty = await requestJson(api, 'DELETE', '/empty');
  assertEquals(empty.status, 204);
  assertThrows(
    () => empty.body,
    Error,
    'Expected DELETE /empty to answer with a JSON body, but its 204 response had none',
  );
  assertEquals(captured[1], { path: '/empty', init: { method: 'DELETE' } });
});

Deno.test('requestJsonWithSchema validates JSON bodies, preserves transforms and non-2xx statuses, and rejects invalid or empty responses', async () => {
  const captured: { path: string; init: RequestInit | undefined }[] = [];
  const api: EmulationApi = {
    request(path, init) {
      captured.push({ path, init });
      switch (path) {
        case '/transformed':
          return new Response(JSON.stringify({ count: '42' }), { status: 200 });
        case '/refused':
          return new Response(JSON.stringify({ reason: 'not_found' }), { status: 404 });
        case '/mismatch':
          return new Response(JSON.stringify({ count: 42 }), { status: 200 });
        case '/malformed':
          return new Response('{not json', { status: 200 });
        case '/empty':
          return new Response(null, { status: 204 });
        default:
          return new Response(null, { status: 500 });
      }
    },
  };

  const transformedSchema = z.strictObject({
    count: z.string().transform((text) => Number(text)),
  });
  const refusalSchema = z.strictObject({ reason: z.literal('not_found') });

  const transformed = await requestJsonWithSchema(
    api,
    'POST',
    '/transformed',
    transformedSchema,
    { seed: 1 },
  );
  assertEquals(transformed, { status: 200, body: { count: 42 } });
  assertEquals(captured[0], {
    path: '/transformed',
    init: {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: 1 }),
    },
  });

  const refused = await requestJsonWithSchema(api, 'GET', '/refused', refusalSchema);
  assertEquals(refused, { status: 404, body: { reason: 'not_found' } });

  await assertRejects(
    () => requestJsonWithSchema(api, 'GET', '/mismatch', transformedSchema),
    z.ZodError,
  );
  await assertRejects(
    () => requestJsonWithSchema(api, 'GET', '/malformed', transformedSchema),
    SyntaxError,
  );
  await assertRejects(
    () => requestJsonWithSchema(api, 'DELETE', '/empty', transformedSchema),
    Error,
    'Expected DELETE /empty to answer with a JSON body, but its 204 response had none',
  );
});
