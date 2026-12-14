# tg-bot-api-emulator

An HTTP server for emulating the Telegram Bot API in end-to-end tests. Create isolated sessions,
register virtual bots and accounts, drive user actions, wait for the bots' calls in the order they
make them, and inspect the resulting conversations. Bots connect through their usual Bot API clients
using a session-specific API root.

The emulator supports private chats and supergroups, polling and webhooks, text, photos, documents,
videos, voice notes, audio files, static stickers that bots resend, albums of photos and videos, of
documents or of audio files, rich messages, polls, contacts, static locations, invoices in Telegram
Stars, pinned messages, emoji reactions in supergroups, invite links, keyboards, inline queries, and
selected moderation methods. Accounts check out and pay bots' one-off invoices in Telegram Stars,
and bots receive the payment. See the [feature documentation](docs/features/README.md) for the
complete method inventory, missing features, and known differences from the official Bot API server
and TDLib.

## Getting started

With Deno installed, run the server from the repository root:

```sh
deno task start
```

The default address is `http://localhost:8081`. Tests can use the bundled
[TypeScript client](clients/typescript/mod.ts) to create their fixtures:

```ts
import { TelegramEmulationClient } from './clients/typescript/mod.ts';

const emulator = new TelegramEmulationClient('http://localhost:8081');
const { result: session } = await emulator.createSession();

try {
  const { result: { token, bot } } = await session.createBot({
    first_name: 'Test Bot',
    username: 'test_bot',
  });
  const { result: { account } } = await session.createAccount({ first_name: 'Ada' });
  await account.sendMessage({
    to: { type: 'private', botId: bot.id },
    text: '/start',
  });

  // A bot framework can use token and session.botApiRoot as its apiRoot.
  // This example reads the bot's pending updates directly.
  const response = await fetch(`${session.botApiRoot}/bot${token}/getUpdates`);
  if (!response.ok) throw new Error(await response.text());
  console.log(await response.json());
} finally {
  await session.end();
}
```

Save the example at the repository root and run it with `deno run --allow-net <filename>.ts`. The
[TypeScript client guide](docs/clients/typescript/README.md) goes from there to complete tests: its
[getting started](docs/clients/typescript/getting-started.md) page runs a grammY bot against the
emulator and asserts its reply, and its topic pages cover more involved interactions. A test whose
bot runs in the same process can skip the server and use the
[in-process emulator](docs/clients/typescript/in-process-emulator.md) instead.
[openapi/openapi.yaml](openapi/openapi.yaml) describes the HTTP interface; entries marked
`x-implementation-status: unimplemented` are placeholders. Each path item lives in `openapi/paths/`,
named after its URL path with `/` replaced by `_`, and each reusable schema, parameter, and response
lives in `openapi/components/`, named after the component.

Tests hold the server to that description: every response an in-process test API gives is checked
against the operation and status the description documents for it, its headers, media type, and
body, and a departure fails the test. Requests are only classified as valid or invalid, because
tests send invalid ones on purpose; Bot API requests stay unclassified, because Telegram's parameter
conventions are more than the schemas model. A request to an undocumented route fails too, unless
`tests/support/openapi_conformance/undocumented_route_allowances.ts` lists it as one tests send on
purpose.

Control operations with a contract module declare their HTTP wire facts once, in
`src/api/contracts/`: the method and path, the path and query parameters, the JSON body, and each
response's status, headers and body kind (JSON, empty or bytes), as zod schemas without transforms.
The server registers those routes from their contracts and decodes requests with them, and the
TypeScript client infers its types for them and calls them through one typed caller. The OpenAPI
description stays hand-written; `tests/control_contract_openapi_consistency_test.ts` compares each
contract with the description's entry for the same operation, in both directions, so that a change
to either one alone fails. The contracts depend only on `zod` and the local layers
`src/http_grammar/` and `src/protocol/` (enforced for local layer imports by the `control-contracts`
boundary rule in [`.fallowrc.json`](.fallowrc.json)), so the client imports them without depending
on the rest of the emulator's source; `tests/control_contract_definitions_test.ts` checks the facts
they share with the emulator's domain, such as the user ID range.

## Commands

- `deno task start` — start the server using the environment described below
- `deno task dev` — start the server with file watching
- `deno task test` — run tests
- `deno task lint` — lint files
- `deno task fmt` — format files
- `deno task fmt:check` — check formatting
- `deno task check` — type-check source and test files, and the TypeScript examples of this README
  and the [TypeScript client guide](docs/clients/typescript/README.md). This includes
  [checking the emitted Bot API objects' types](tests/bot_api_type_conformance_test.ts) against
  grammY's types at a pinned version, with the known deviations listed there.
- `deno task openapi:lint` — lint the OpenAPI description with Redocly's recommended rules
- `deno task openapi:coverage` — run the tests, report which documented operations and statuses they
  exercised, and fail closed on missing/empty captures, conformance departures, any operation with a
  documented 2xx response missing a conforming 2xx exchange, or any regression against
  [the committed coverage baseline](tests/support/openapi_conformance/coverage_baseline.json)
- `deno task openapi:coverage:update-baseline` — run the full coverage capture locally and
  regenerate `tests/support/openapi_conformance/coverage_baseline.json` after intentional API or
  test-coverage changes (never run in CI; review the baseline diff before committing)
- `deno task architecture:check` — check that imports respect the layer boundaries and have no
  runtime import cycles, as set in `.fallowrc.json`
- `deno task dead-code:check` — check for unused files, unused exports/types, and duplicate exports
  with Fallow
- `deno task indexed-access:check` — run `deno check` with `noUncheckedIndexedAccess` across `src/`,
  `tests/`, `clients/`, and `docs/clients/` (tested on Deno 2.9.9 / TypeScript 6.0.3) and compare
  per-file primary diagnostic counts against
  [the committed baseline](tests/support/ratchets/indexed_access_baseline.json)
- `deno task indexed-access:update-baseline` — regenerate
  `tests/support/ratchets/indexed_access_baseline.json` locally after reducing
  `noUncheckedIndexedAccess` debt (never run in CI; review the diff before committing)
- `deno task ratchet:request-json:update-baseline` — regenerate
  `tests/support/ratchets/unchecked_request_json_baseline.json` locally after removing unchecked
  `requestJson<T>` calls (checked automatically by `deno task test`; never run in CI; review the
  diff before committing)

Deno requires npm and JSR dependencies to be at least one day old, except for `npm:grammy` and
`npm:@grammyjs/types`. These exceptions let the compatibility checks and client examples use newly
published grammY releases.

## Environment

- `DOMAIN` — domain advertised to clients; defaults to `localhost`
- `PORT` — listening and advertised port; defaults to `8081`

## License

The project is almost entirely AI-generated. [COPYRIGHT.md](COPYRIGHT.md) records its provenance and
dedicates any rights the maintainer holds under [CC0 1.0 Universal](LICENSE).
