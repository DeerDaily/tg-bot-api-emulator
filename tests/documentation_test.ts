/**
 * Keeps the repository's Markdown documentation navigable and the TypeScript client guide in step
 * with the client: relative links lead to existing files and headings, the guide's fixture listing
 * is the fixture file, and the API index matches every public client operation, property, helper,
 * and error bidirectionally by owner.
 *
 * Inherited `VirtualAccountProfile` data fields (such as `account.id` and `account.first_name`)
 * belong to the profile snapshot type rather than the operation index; session properties from
 * `EmulationSession` (`id`, `botApiRoot`, `uploadProfile`) and every member declared directly on
 * the client classes and interfaces are tracked explicitly.
 */
import { assertEquals, assertThrows } from '@std/assert';
import * as inProcessModule from '../clients/typescript/in_process/mod.ts';
import * as clientModule from '../clients/typescript/mod.ts';
import { createSessionContract } from '../src/api/contracts/sessions.ts';

const REPOSITORY_ROOT = new URL('../', import.meta.url);
const GUIDE_DIRECTORY = 'docs/clients/typescript/';

interface ClientApiInventory {
  /** Authoritative qualified entries that must appear in their owning tables in `api-index.md`. */
  readonly requiredEntries: ReadonlySet<string>;
  /** Authoritative error class names (`error:<Name>`) allowed as topical references too. */
  readonly errorNames: ReadonlySet<string>;
}

interface ExtractedMembers {
  readonly methods: readonly string[];
  readonly properties: readonly string[];
}

interface ParsedApiIndex {
  readonly authoritativeEntries: ReadonlyMap<string, number>;
  readonly topicalErrorReferences: ReadonlyArray<{ readonly name: string; readonly line: number }>;
  readonly issues: readonly string[];
}

Deno.test('relative links in the documentation lead to existing files and headings', async () => {
  const brokenLinks: string[] = [];
  for (const documentPath of await listDocumentationPaths()) {
    const documentUrl = new URL(documentPath, REPOSITORY_ROOT);
    const markdown = await Deno.readTextFile(documentUrl);
    for (const target of extractLinkTargets(markdown)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      const [pathPart, anchor] = splitAnchor(target);
      const targetUrl = pathPart === '' ? documentUrl : new URL(pathPart, documentUrl);
      const targetMarkdown = await readTextIfFile(targetUrl);
      if (targetMarkdown === undefined && !(await isDirectory(targetUrl))) {
        brokenLinks.push(`${documentPath}: ${target} (no such file)`);
      } else if (
        anchor !== undefined && targetUrl.pathname.endsWith('.md') &&
        !headingAnchors(targetMarkdown ?? '').has(decodeURIComponent(anchor))
      ) {
        brokenLinks.push(`${documentPath}: ${target} (no such heading)`);
      }
    }
  }
  if (brokenLinks.length > 0) {
    throw new Error(`Broken documentation links:\n${brokenLinks.join('\n')}`);
  }
});

Deno.test('the fixture listing of the client guide is the fixture file', async () => {
  const fixtureSource = await Deno.readTextFile(
    new URL(`${GUIDE_DIRECTORY}bot_fixture.ts`, REPOSITORY_ROOT),
  );
  const page = await Deno.readTextFile(
    new URL(`${GUIDE_DIRECTORY}sessions-and-fixtures.md`, REPOSITORY_ROOT),
  );
  if (!extractTypeScriptBlocks(page).includes(fixtureSource)) {
    throw new Error('Expected sessions-and-fixtures.md to list bot_fixture.ts exactly');
  }
});

Deno.test('the client guide API index matches every public client operation, export, and error bidirectionally', async () => {
  const apiIndex = await Deno.readTextFile(
    new URL(`${GUIDE_DIRECTORY}api-index.md`, REPOSITORY_ROOT),
  );
  const inventory = await deriveClientApiInventory();
  const drift = checkApiIndexParity(apiIndex, inventory);
  if (drift.length > 0) {
    throw new Error(`api-index.md drift:\n${drift.map((line) => `  - ${line}`).join('\n')}`);
  }
});

Deno.test('AST member extractor classifies class methods, parameter properties, accessors, computed keys, static members, and interface members', () => {
  const classSource = [
    'export class SampleClient {',
    '  #secret = 1;',
    '  private hidden = 2;',
    '  protected internal = 3;',
    '  readonly tag = "v1";',
    '  readonly ping = () => Promise.resolve(true);',
    '  constructor(',
    '    public readonly serverRoot: string,',
    '    readonly implicitPublic: number = 1,',
    '    readonly inferredPing = () => true,',
    '    readonly typedPing: () => boolean = () => true,',
    '    readonly defaultFn = function () { return true; },',
    '    private readonly secretArg: string = "",',
    '    protected readonly internalArg: string = "",',
    '  ) {',
    '    void [',
    '      this.serverRoot,',
    '      this.implicitPublic,',
    '      this.inferredPing,',
    '      this.typedPing,',
    '      this.defaultFn,',
    '      this.secretArg,',
    '      this.internalArg,',
    '    ];',
    '  }',
    '  get status(): string { return "ok"; }',
    '  async createSession(): Promise<void> {}',
    '  createSession_2(): void {}',
    '  private helper(): void {}',
    '  #privateMethod(): void {}',
    '}',
  ].join('\n');

  assertEquals(
    extractExportedMembersFromSource('sample.ts', classSource, 'class', 'SampleClient'),
    {
      methods: [
        'createSession',
        'createSession_2',
        'defaultFn',
        'inferredPing',
        'ping',
        'typedPing',
      ],
      properties: ['implicitPublic', 'serverRoot', 'status', 'tag'],
    },
  );

  // Static public methods are rejected instead of masquerading as instance operations.
  const staticClassSource = [
    'export class StaticClient {',
    '  static createSession(): void {}',
    '}',
  ].join('\n');
  assertThrows(
    () => extractExportedMembersFromSource('static.ts', staticClassSource, 'class', 'StaticClient'),
    Error,
    'Unsupported static public member',
  );

  // Computed class method and property keys (e.g. `[ping]()`) are rejected even when Deno AST reports computed: false.
  const computedClassMethodSource = [
    "const ping = 'pong' as const;",
    'export class ComputedMethodClient {',
    '  [ping](): boolean { return true; }',
    '}',
  ].join('\n');
  assertThrows(
    () =>
      extractExportedMembersFromSource(
        'computed_method.ts',
        computedClassMethodSource,
        'class',
        'ComputedMethodClient',
      ),
    Error,
    'Unsupported computed public method',
  );

  const computedClassPropertySource = [
    "const key = 'value' as const;",
    'export class ComputedPropertyClient {',
    '  readonly [key] = 1;',
    '}',
  ].join('\n');
  assertThrows(
    () =>
      extractExportedMembersFromSource(
        'computed_prop.ts',
        computedClassPropertySource,
        'class',
        'ComputedPropertyClient',
      ),
    Error,
    'Unsupported computed public property',
  );

  // Interfaces classify getters/setters as properties, callable fields as methods, and deduplicate overloads.
  const interfaceSource = [
    'export interface SampleCursor {',
    '  get position(): number;',
    '  set position(value: number);',
    '  readonly tag: string;',
    '  readonly run: () => Promise<void>;',
    '  fetch(id: number): Promise<void>;',
    '  fetch(id: string): Promise<void>;',
    '}',
  ].join('\n');
  assertEquals(
    extractExportedMembersFromSource('iface.ts', interfaceSource, 'interface', 'SampleCursor'),
    {
      methods: ['fetch', 'run'],
      properties: ['position', 'tag'],
    },
  );

  // End-to-end fixture: extracted interface getters and direct account properties feed directly into parity checking.
  const accountMembers = extractExportedMembersFromSource(
    'account.ts',
    'export interface VirtualAccountClient { readonly tag: string; sendMessage(): Promise<void>; }',
    'interface',
    'VirtualAccountClient',
  );
  const cursorMembers = extractExportedMembersFromSource(
    'cursor.ts',
    'export interface BotActivityCursor { get position(): number; next(): Promise<void>; }',
    'interface',
    'BotActivityCursor',
  );
  const derivedInventory: ClientApiInventory = {
    requiredEntries: new Set([
      ...accountMembers.methods.map((m) => `account.${m}`),
      ...accountMembers.properties.map((p) => `account-prop:${p}`),
      ...cursorMembers.methods.map((m) => `cursor.${m}`),
      ...cursorMembers.properties.map((p) => `cursor-prop:${p}`),
      'helper:latest',
      'error:EmulationClientError',
    ]),
    errorNames: new Set(['EmulationClientError']),
  };
  const derivedMarkdown = [
    '## Bot activity',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `cursor.position` | Current position | [G](g.md) |',
    '| `cursor.next()` | Next entry | [G](g.md) |',
    '',
    '## Account: messages',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `account.tag` | Direct account property | [G](g.md) |',
    '| `sendMessage` | Sends text | [G](g.md) |',
    '',
    '## Helpers and constants',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `latest()` | Latest | [G](g.md) |',
    '',
    '## Errors',
    '',
    '| Error | Raised when | Guide |',
    '| --- | --- | --- |',
    '| `EmulationClientError` | Error | [G](g.md) |',
  ].join('\n');
  assertEquals(checkApiIndexParity(derivedMarkdown, derivedInventory), []);
  // Documenting getter `cursor.position` as a method call `cursor.position()` fails parity.
  assertEquals(
    checkApiIndexParity(
      derivedMarkdown.replace('`cursor.position`', '`cursor.position()`'),
      derivedInventory,
    ).some((msg) => msg.includes('cursor-prop:position')),
    true,
  );
});

Deno.test('API-index parity checker detects missing, stale, hidden, misowned, duplicate, and malformed table mutations', () => {
  const inventory: ClientApiInventory = {
    requiredEntries: new Set([
      'class:TelegramEmulationClient',
      'in-process:createInProcessEmulator',
      'client.createSession',
      'session-prop:id',
      'session.end',
      'session.botActivity',
      'activity.position',
      'activity.cursor',
      'cursor.next',
      'cursor-prop:position',
      'account.sendMessage',
      'account.pinMessage',
      'helper:latest',
      'helper:CONTROL_REFUSAL_REASONS',
      'error:BotActivityTimeoutError',
      'error:EmulationClientError',
    ]),
    errorNames: new Set(['BotActivityTimeoutError', 'EmulationClientError']),
  };

  const validIndex = [
    '# API index',
    '',
    '## Client and session',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `new TelegramEmulationClient(url)` | Connects (`extraBacktick` ignored) | [G](g.md) |',
    '| `createInProcessEmulator()` | Runs in process with `a \\| b` pipe | [G](g.md) |',
    '| `client.createSession()` | Creates a session | [G](g.md) |',
    '| `session.id` | Session identity | [G](g.md) |',
    '| `session.end()` | Ends session | [G](g.md) |',
    '',
    '## Bot activity',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `session.botActivity()` | Log view | [G](g.md) |',
    '| `activity.position()` | Latest position | [G](g.md) |',
    '| `activity.cursor({ after })`, `cursor.next(filter)` | Cursor wait | [G](g.md) |',
    '| `cursor.position` | Cursor position | [G](g.md) |',
    '| `BotActivityTimeoutError` | Timeout error | [G](g.md) |',
    '',
    '## Account: messages',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `sendMessage` | Sends text | [G](g.md) |',
    '| `pinMessage` | Pins | [G](g.md) |',
    '',
    '## Helpers and constants',
    '',
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `latest(...positions)` | Latest position | [G](g.md) |',
    '| `CONTROL_REFUSAL_REASONS` | Reasons | [G](g.md) |',
    '',
    '## Errors',
    '',
    '| Error | Raised when | Guide |',
    '| --- | --- | --- |',
    '| `BotActivityTimeoutError` | Timeout | [G](g.md) |',
    '| `EmulationClientError` | Failure | [G](g.md) |',
  ].join('\n');

  assertEquals(checkApiIndexParity(validIndex, inventory), []);

  // 1. Removing createInProcessEmulator row fails even when mentioned in prose and inside a fenced table IN its real section.
  const fencedInRealSection = validIndex.replace(
    '| `createInProcessEmulator()` | Runs in process with `a \\| b` pipe | [G](g.md) |\n',
    '',
  ).replace(
    '## Bot activity',
    [
      'See `createInProcessEmulator` in prose.',
      '',
      '````md',
      '```ts',
      'const example = 1;',
      '```',
      '| Operation | Purpose | Guide |',
      '| --- | --- | --- |',
      '| `createInProcessEmulator()` | Hidden inside 4-backtick outer fence | [G](g.md) |',
      '````',
      '',
      '## Bot activity',
    ].join('\n'),
  );
  assertEquals(
    checkApiIndexParity(fencedInRealSection, inventory),
    ['Missing from api-index.md: in-process:createInProcessEmulator'],
  );

  // 2. Wrapping the helpers table in HTML comments hides it and fails parity.
  const helpersTableBlock = [
    '| Operation | Purpose | Guide |',
    '| --- | --- | --- |',
    '| `latest(...positions)` | Latest position | [G](g.md) |',
    '| `CONTROL_REFUSAL_REASONS` | Reasons | [G](g.md) |',
  ].join('\n');
  const htmlCommentedHelpers = validIndex.replace(
    helpersTableBlock,
    `<!--\n${helpersTableBlock}\n-->`,
  );
  assertEquals(
    checkApiIndexParity(htmlCommentedHelpers, inventory).some((msg) =>
      msg.includes('Missing dedicated "## Helpers and constants" table')
    ),
    true,
  );

  // 3. Indenting the helpers table by 4 spaces makes it a code block and fails parity.
  const indentedHelpers = validIndex.replace(
    helpersTableBlock,
    helpersTableBlock.split('\n').map((line) => `    ${line}`).join('\n'),
  );
  assertEquals(
    checkApiIndexParity(indentedHelpers, inventory).some((msg) =>
      msg.includes('Missing dedicated "## Helpers and constants" table')
    ),
    true,
  );

  // 4. Wrapping the helpers table in a tilde fence hides it and fails parity.
  const tildeFencedHelpers = validIndex.replace(
    helpersTableBlock,
    `~~~\n${helpersTableBlock}\n~~~`,
  );
  assertEquals(
    checkApiIndexParity(tildeFencedHelpers, inventory).some((msg) =>
      msg.includes('Missing dedicated "## Helpers and constants" table')
    ),
    true,
  );

  // 5. A 2-cell delimiter under a 3-cell header does not qualify as a valid table.
  const mismatchedDelimiter = validIndex.replace(
    helpersTableBlock,
    helpersTableBlock.replace('| --- | --- | --- |', '| --- | --- |'),
  );
  assertEquals(
    checkApiIndexParity(mismatchedDelimiter, inventory).some((msg) =>
      msg.includes('Missing dedicated "## Helpers and constants" table')
    ),
    true,
  );

  // 6. A stale final row lacking its trailing pipe is still parsed and flagged.
  const staleNoTrailingPipe = validIndex.replace(
    '| `pinMessage` | Pins | [G](g.md) |',
    '| `pinMessage` | Pins | [G](g.md) |\n| `ghostMethod` | Stale | [G](g.md)',
  );
  assertEquals(
    checkApiIndexParity(staleNoTrailingPipe, inventory).some((msg) =>
      msg.includes('account.ghostMethod')
    ),
    true,
  );

  // 7. Stale second code span in a multi-span cell fails.
  const staleSecondSpan = validIndex.replace(
    '| `pinMessage` | Pins | [G](g.md) |',
    '| `pinMessage`, `ghostMethod` | Pins | [G](g.md) |',
  );
  assertEquals(
    checkApiIndexParity(staleSecondSpan, inventory).some((msg) =>
      msg.includes('account.ghostMethod')
    ),
    true,
  );

  // 8. Wrong receiver prefix and colliding owner names fail.
  const wrongReceiver = validIndex
    .replace(
      '| `session.end()` | Ends session | [G](g.md) |',
      '| `client.end()` | Ends | [G](g.md) |',
    )
    .replace(
      '| `activity.position()` | Latest position | [G](g.md) |',
      '| `session.position()` | Latest position | [G](g.md) |',
    );
  const wrongReceiverDrift = checkApiIndexParity(wrongReceiver, inventory);
  assertEquals(wrongReceiverDrift.some((msg) => msg.includes('client.end')), true);
  assertEquals(wrongReceiverDrift.some((msg) => msg.includes('session.end')), true);
  assertEquals(wrongReceiverDrift.some((msg) => msg.includes('session.position')), true);
  assertEquals(wrongReceiverDrift.some((msg) => msg.includes('activity.position')), true);

  // 9. Removing an error from `## Errors` still fails even when referenced in `## Bot activity`.
  const removedErrorRow = validIndex.replace(
    '| `BotActivityTimeoutError` | Timeout | [G](g.md) |\n',
    '',
  );
  assertEquals(
    checkApiIndexParity(removedErrorRow, inventory),
    ['Missing from api-index.md: error:BotActivityTimeoutError'],
  );

  // 10. Duplicate entry within the same role fails.
  const duplicateRow = validIndex.replace(
    '| `pinMessage` | Pins | [G](g.md) |',
    '| `pinMessage` | Pins | [G](g.md) |\n| `pinMessage` | Duplicate | [G](g.md) |',
  );
  assertEquals(
    checkApiIndexParity(duplicateRow, inventory).some((msg) => msg.includes('Duplicate entry')),
    true,
  );

  // 11. Inline code spans containing `<!--` (both single-backtick and longer inner backtick runs)
  // do not open a comment or hide subsequent tables.
  for (
    const proseLine of [
      'The comment opener is `<!--`.',
      'The opener is ``foo`````<!--``.',
    ]
  ) {
    const inlineCommentOpenerWithStaleTable = [
      validIndex,
      '',
      proseLine,
      '',
      '## Account: extra',
      '',
      '| Operation | Purpose | Guide |',
      '| --- | --- | --- |',
      '| `ghostMethod` | Stale after inline code | [G](g.md) |',
    ].join('\n');
    assertEquals(
      checkApiIndexParity(inlineCommentOpenerWithStaleTable, inventory).some((msg) =>
        msg.includes('account.ghostMethod')
      ),
      true,
    );
  }
});

async function deriveClientApiInventory(): Promise<ClientApiInventory> {
  const requiredEntries = new Set<string>();
  const errorNames = new Set<string>();

  for (const [name, value] of Object.entries(clientModule)) {
    if (typeof value === 'function' && value.prototype instanceof Error) {
      errorNames.add(name);
      requiredEntries.add(`error:${name}`);
    } else if (name === 'TelegramEmulationClient') {
      requiredEntries.add(`class:${name}`);
    } else {
      requiredEntries.add(`helper:${name}`);
    }
  }
  for (const name of Object.keys(inProcessModule)) {
    requiredEntries.add(`in-process:${name}`);
  }

  const addOwnerMembers = (
    owner: string,
    propPrefix: string,
    members: ExtractedMembers,
  ): void => {
    for (const method of members.methods) {
      requiredEntries.add(`${owner}.${method}`);
    }
    for (const prop of members.properties) {
      requiredEntries.add(`${propPrefix}:${prop}`);
    }
  };

  addOwnerMembers(
    'client',
    'client-prop',
    await extractExportedMembers(
      'clients/typescript/telegram_emulation_client.ts',
      'class',
      'TelegramEmulationClient',
    ),
  );
  for (const prop of Object.keys(createSessionContract.success.body.schema.shape)) {
    requiredEntries.add(`session-prop:${prop}`);
  }
  addOwnerMembers(
    'session',
    'session-prop',
    await extractExportedMembers(
      'clients/typescript/emulation_session_client.ts',
      'interface',
      'EmulationSessionClient',
    ),
  );
  addOwnerMembers(
    'account',
    'account-prop',
    await extractExportedMembers(
      'clients/typescript/types.ts',
      'interface',
      'VirtualAccountClient',
    ),
  );
  addOwnerMembers(
    'activity',
    'activity-prop',
    await extractExportedMembers(
      'clients/typescript/types.ts',
      'interface',
      'BotActivityLog',
    ),
  );
  addOwnerMembers(
    'cursor',
    'cursor-prop',
    await extractExportedMembers(
      'clients/typescript/types.ts',
      'interface',
      'BotActivityCursor',
    ),
  );

  return { requiredEntries, errorNames };
}

function checkApiIndexParity(markdown: string, inventory: ClientApiInventory): string[] {
  const parsed = parseApiIndexTables(markdown);
  const drift: string[] = [...parsed.issues];

  const missing = [...inventory.requiredEntries]
    .filter((entry) => !parsed.authoritativeEntries.has(entry))
    .sort();
  for (const entry of missing) {
    drift.push(`Missing from api-index.md: ${entry}`);
  }

  const stale = [...parsed.authoritativeEntries.entries()]
    .filter(([entry]) => !inventory.requiredEntries.has(entry))
    .sort(([left], [right]) => left.localeCompare(right));
  for (const [entry, line] of stale) {
    drift.push(`Stale or unknown entry in api-index.md line ${line}: ${entry}`);
  }

  for (const { name, line } of parsed.topicalErrorReferences) {
    if (!inventory.errorNames.has(name)) {
      drift.push(`Unknown topical error reference in api-index.md line ${line}: ${name}`);
    }
  }

  return drift;
}

/**
 * Parses visible Markdown tables in `api-index.md`, ignoring fenced code blocks (tracking fence
 * character and opening length for both backticks and tildes), HTML comments, and 4-space/tab
 * indented code blocks. Classifies every code span in column 1 strictly by heading section and
 * receiver prefix, independent of the TypeScript source inventory.
 */
function parseApiIndexTables(markdown: string): ParsedApiIndex {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const authoritativeEntries = new Map<string, number>();
  const topicalErrorReferences: { readonly name: string; readonly line: number }[] = [];
  const issues: string[] = [];

  let openFence: { readonly char: '`' | '~'; readonly length: number } | undefined;
  let inHtmlComment = false;
  let currentSection = '';
  let sawErrorsTable = false;
  let sawHelpersTable = false;

  for (let index = 0; index < lines.length; index++) {
    const rawLine = lines[index] ?? '';

    if (openFence !== undefined) {
      const closingFence = new RegExp(`^ {0,3}${openFence.char}{${openFence.length},}\\s*$`);
      if (closingFence.test(rawLine)) {
        openFence = undefined;
      }
      continue;
    }

    if (inHtmlComment) {
      const closeIndex = rawLine.indexOf('-->');
      if (closeIndex !== -1) {
        inHtmlComment = false;
      }
      continue;
    }

    // 4-space or tab indented lines are Markdown indented code blocks, never visible tables.
    if (/^(?: {4}|\t)/.test(rawLine)) {
      continue;
    }

    const fenceOpenMatch = /^ {0,3}(`{3,}|~{3,})/.exec(rawLine);
    if (fenceOpenMatch !== null && fenceOpenMatch[1] !== undefined) {
      const marker = fenceOpenMatch[1];
      const fenceChar = marker[0] === '~' ? '~' : '`';
      // Backtick info strings cannot contain backticks (otherwise it is inline code).
      if (fenceChar === '`' && rawLine.slice(fenceOpenMatch[0].length).includes('`')) {
        // Inline code line, not a fence opener.
      } else {
        openFence = { char: fenceChar, length: marker.length };
        continue;
      }
    }

    const commentState = stripHtmlCommentsFromLine(rawLine);
    if (commentState.opensMultilineComment) {
      inHtmlComment = true;
    }
    const line = commentState.visibleText;
    if (line.trim().length === 0) continue;

    const headingMatch = /^ {0,3}## (.+)$/.exec(line);
    if (headingMatch !== null) {
      currentSection = (headingMatch[1] ?? '').trim();
      continue;
    }

    const nextRawLine = lines[index + 1];
    if (
      nextRawLine === undefined ||
      /^(?: {4}|\t)/.test(nextRawLine) ||
      !isTableCandidateRow(line)
    ) {
      continue;
    }
    const headerCells = splitTableRow(line);
    if (!isMatchingTableSeparatorRow(nextRawLine, headerCells.length)) {
      continue;
    }

    const firstHeader = headerCells[0];
    if (firstHeader !== 'Operation' && firstHeader !== 'Error') {
      issues.push(
        `Unrecognized table header ${JSON.stringify(firstHeader)} at line ${index + 1}`,
      );
      continue;
    }
    if (currentSection === 'Errors') sawErrorsTable = true;
    if (currentSection === 'Helpers and constants') sawHelpersTable = true;

    // Advance past header and delimiter row to consume contiguous visible table body rows.
    index += 2;
    for (; index < lines.length; index++) {
      const bodyRawLine = lines[index] ?? '';
      if (
        bodyRawLine.trim().length === 0 ||
        /^(?: {4}|\t)/.test(bodyRawLine) ||
        /^ {0,3}(?:`{3,}|~{3,}|<!--|#{1,6} )/.test(bodyRawLine) ||
        !isTableCandidateRow(bodyRawLine)
      ) {
        index--;
        break;
      }
      const lineNumber = index + 1;
      const cells = splitTableRow(bodyRawLine);
      if (cells.length !== headerCells.length) {
        issues.push(
          `Malformed table row at line ${lineNumber}: expected ${headerCells.length} columns, found ${cells.length}`,
        );
        continue;
      }
      const firstCell = cells[0] ?? '';
      const spans = extractCompleteCodeSpans(firstCell, lineNumber, issues);
      for (const span of spans) {
        classifyIndexCodeSpan(
          span,
          currentSection,
          lineNumber,
          authoritativeEntries,
          topicalErrorReferences,
          issues,
        );
      }
    }
  }

  if (!sawErrorsTable) {
    issues.push('Missing authoritative "## Errors" table');
  }
  if (!sawHelpersTable) {
    issues.push('Missing dedicated "## Helpers and constants" table');
  }

  return { authoritativeEntries, topicalErrorReferences, issues };
}

function stripHtmlCommentsFromLine(
  line: string,
): { readonly visibleText: string; readonly opensMultilineComment: boolean } {
  let visible = '';
  let index = 0;

  while (index < line.length) {
    if (line[index] === '`') {
      // Preserve CommonMark inline code spans verbatim (closing only on an exact-length backtick
      // run) so literal `<!--` inside backticks never opens an HTML comment.
      let fenceEnd = index;
      while (fenceEnd < line.length && line[fenceEnd] === '`') {
        fenceEnd++;
      }
      const runLength = fenceEnd - index;
      const closing = findMatchingBacktickRun(line, fenceEnd, runLength);
      if (closing !== -1) {
        visible += line.slice(index, closing + runLength);
        index = closing + runLength;
        continue;
      }
      visible += line.slice(index, fenceEnd);
      index = fenceEnd;
      continue;
    }

    if (line.startsWith('<!--', index)) {
      const end = line.indexOf('-->', index + 4);
      if (end === -1) {
        return { visibleText: visible, opensMultilineComment: true };
      }
      index = end + 3;
      continue;
    }

    visible += line[index] ?? '';
    index++;
  }

  return { visibleText: visible, opensMultilineComment: false };
}

function findMatchingBacktickRun(line: string, searchFrom: number, runLength: number): number {
  let cursor = searchFrom;
  while (cursor < line.length) {
    if (line[cursor] !== '`') {
      cursor++;
      continue;
    }
    let runEnd = cursor;
    while (runEnd < line.length && line[runEnd] === '`') {
      runEnd++;
    }
    if (runEnd - cursor === runLength) {
      return cursor;
    }
    cursor = runEnd;
  }
  return -1;
}

function classifyIndexCodeSpan(
  span: string,
  section: string,
  lineNumber: number,
  authoritativeEntries: Map<string, number>,
  topicalErrorReferences: { readonly name: string; readonly line: number }[],
  issues: string[],
): void {
  const recordAuthoritative = (key: string): void => {
    const existingLine = authoritativeEntries.get(key);
    if (existingLine !== undefined) {
      issues.push(
        `Duplicate entry ${key} at line ${lineNumber} (already listed at line ${existingLine})`,
      );
      return;
    }
    authoritativeEntries.set(key, lineNumber);
  };

  if (section === 'Errors') {
    const match = /^([A-Z][A-Za-z0-9_]*)$/.exec(span);
    if (match === null || match[1] === undefined) {
      issues.push(`Invalid error entry ${JSON.stringify(span)} at line ${lineNumber}`);
      return;
    }
    recordAuthoritative(`error:${match[1]}`);
    return;
  }

  if (section === 'Helpers and constants') {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:\([^)]*\))?$/.exec(span);
    if (match === null || match[1] === undefined) {
      issues.push(`Invalid helper/constant entry ${JSON.stringify(span)} at line ${lineNumber}`);
      return;
    }
    recordAuthoritative(`helper:${match[1]}`);
    return;
  }

  if (section === 'Client and session') {
    const ctorMatch = /^new ([A-Z][A-Za-z0-9_]*)\([^)]*\)$/.exec(span);
    if (ctorMatch !== null && ctorMatch[1] !== undefined) {
      recordAuthoritative(`class:${ctorMatch[1]}`);
      return;
    }
    const receiverMatch = /^(client|session)\.([A-Za-z_][A-Za-z0-9_]*)(\([^)]*\))?$/.exec(span);
    if (
      receiverMatch !== null && receiverMatch[1] !== undefined && receiverMatch[2] !== undefined
    ) {
      const receiver = receiverMatch[1];
      const member = receiverMatch[2];
      const isCall = receiverMatch[3] !== undefined;
      if (isCall) {
        recordAuthoritative(`${receiver}.${member}`);
      } else {
        recordAuthoritative(`${receiver}-prop:${member}`);
      }
      return;
    }
    const factoryMatch = /^([a-z][A-Za-z0-9_]*)\([^)]*\)$/.exec(span);
    if (factoryMatch !== null && factoryMatch[1] !== undefined) {
      recordAuthoritative(`in-process:${factoryMatch[1]}`);
      return;
    }
    issues.push(`Unrecognized entry ${JSON.stringify(span)} in "${section}" at line ${lineNumber}`);
    return;
  }

  if (section === 'Bot activity') {
    const receiverMatch = /^(session|activity|cursor)\.([A-Za-z_][A-Za-z0-9_]*)(\([^)]*\))?$/.exec(
      span,
    );
    if (
      receiverMatch !== null && receiverMatch[1] !== undefined && receiverMatch[2] !== undefined
    ) {
      const receiver = receiverMatch[1];
      const member = receiverMatch[2];
      const isCall = receiverMatch[3] !== undefined;
      if (isCall) {
        recordAuthoritative(`${receiver}.${member}`);
      } else {
        recordAuthoritative(`${receiver}-prop:${member}`);
      }
      return;
    }
    const errorMatch = /^([A-Z][A-Za-z0-9_]*Error)$/.exec(span);
    if (errorMatch !== null && errorMatch[1] !== undefined) {
      topicalErrorReferences.push({ name: errorMatch[1], line: lineNumber });
      return;
    }
    issues.push(`Unrecognized entry ${JSON.stringify(span)} in "${section}" at line ${lineNumber}`);
    return;
  }

  if (section.startsWith('Account:')) {
    const errorMatch = /^([A-Z][A-Za-z0-9_]*Error)$/.exec(span);
    if (errorMatch !== null && errorMatch[1] !== undefined) {
      topicalErrorReferences.push({ name: errorMatch[1], line: lineNumber });
      return;
    }
    const accountReceiverMatch = /^account\.([A-Za-z_][A-Za-z0-9_]*)(\([^)]*\))?$/.exec(span);
    if (accountReceiverMatch !== null && accountReceiverMatch[1] !== undefined) {
      const member = accountReceiverMatch[1];
      const isCall = accountReceiverMatch[2] !== undefined;
      recordAuthoritative(isCall ? `account.${member}` : `account-prop:${member}`);
      return;
    }
    const methodMatch = /^([a-z][A-Za-z0-9_]*)(?:\([^)]*\))?$/.exec(span);
    if (methodMatch !== null && methodMatch[1] !== undefined) {
      recordAuthoritative(`account.${methodMatch[1]}`);
      return;
    }
    issues.push(`Unrecognized entry ${JSON.stringify(span)} in "${section}" at line ${lineNumber}`);
    return;
  }

  issues.push(`Unexpected table in unrecognized section "${section}" at line ${lineNumber}`);
}

/** Returns true when a trimmed line contains at least one unescaped `|` pipe. */
function isTableCandidateRow(line: string): boolean {
  const trimmed = line.trim();
  for (let index = 0; index < trimmed.length; index++) {
    if (trimmed[index] === '\\' && trimmed[index + 1] === '|') {
      index++;
      continue;
    }
    if (trimmed[index] === '|') return true;
  }
  return false;
}

function isMatchingTableSeparatorRow(line: string, expectedColumnCount: number): boolean {
  if (!isTableCandidateRow(line)) return false;
  const cells = splitTableRow(line);
  return cells.length === expectedColumnCount &&
    cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

/**
 * Splits a GFM Markdown table row into trimmed cell contents, handling optional leading/trailing
 * outer pipes and escaped `\|` pipes.
 */
function splitTableRow(line: string): string[] {
  let content = line.trim();
  if (content.startsWith('|')) {
    content = content.slice(1);
  }
  if (content.endsWith('|') && !content.endsWith('\\|')) {
    content = content.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < content.length; index++) {
    const ch = content[index];
    if (ch === '\\' && content[index + 1] === '|') {
      current += '|';
      index++;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch ?? '';
  }
  cells.push(current.trim());
  return cells;
}

/** Extracts every backtick code span from a first-column cell and rejects unexpected text outside spans. */
function extractCompleteCodeSpans(
  cell: string,
  lineNumber: number,
  issues: string[],
): string[] {
  const spans: string[] = [];
  let remainder = '';
  let index = 0;
  while (index < cell.length) {
    if (cell[index] === '`') {
      const end = cell.indexOf('`', index + 1);
      if (end === -1) {
        issues.push(`Unclosed backtick span in first column at line ${lineNumber}: ${cell}`);
        return spans;
      }
      spans.push(cell.slice(index + 1, end).trim());
      index = end + 1;
      continue;
    }
    remainder += cell[index] ?? '';
    index++;
  }
  if (spans.length === 0) {
    issues.push(`First column cell at line ${lineNumber} contains no code span: ${cell}`);
  }
  if (remainder.replace(/[\s,]+/g, '').length > 0) {
    issues.push(
      `Unexpected text outside code spans in first column at line ${lineNumber}: ${
        JSON.stringify(cell)
      }`,
    );
  }
  return spans;
}

async function extractExportedMembers(
  sourcePath: string,
  declarationKind: 'interface' | 'class',
  declarationName: string,
): Promise<ExtractedMembers> {
  const source = await Deno.readTextFile(new URL(sourcePath, REPOSITORY_ROOT));
  return extractExportedMembersFromSource(sourcePath, source, declarationKind, declarationName);
}

/**
 * Extracts public methods (including callable fields) and data/accessor properties of one exported
 * class or interface using Deno's TypeScript AST parser (`Deno.lint.runPlugin`), scoped by file,
 * declaration kind, and name. Throws loudly on unsupported public declaration forms (such as static
 * or computed public members) so no public surface can silently evade the inventory.
 */
function extractExportedMembersFromSource(
  sourcePath: string,
  source: string,
  declarationKind: 'interface' | 'class',
  declarationName: string,
): ExtractedMembers {
  const methods = new Set<string>();
  const properties = new Set<string>();
  const errors: string[] = [];
  let foundDeclaration = false;

  Deno.lint.runPlugin(
    {
      name: 'client-api-members',
      rules: {
        'collect-members': {
          create(_context) {
            return {
              ExportNamedDeclaration(exportDecl) {
                const declaration = exportDecl.declaration;
                if (declarationKind === 'class') {
                  if (
                    declaration?.type !== 'ClassDeclaration' ||
                    declaration.id?.name !== declarationName
                  ) {
                    return;
                  }
                  foundDeclaration = true;
                  collectClassMembers(
                    declaration,
                    source,
                    sourcePath,
                    declarationName,
                    methods,
                    properties,
                    errors,
                  );
                } else {
                  if (
                    declaration?.type !== 'TSInterfaceDeclaration' ||
                    declaration.id.name !== declarationName
                  ) {
                    return;
                  }
                  foundDeclaration = true;
                  collectInterfaceMembers(
                    declaration,
                    sourcePath,
                    declarationName,
                    methods,
                    properties,
                    errors,
                  );
                }
              },
            };
          },
        },
      },
    },
    sourcePath,
    source,
  );

  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
  if (!foundDeclaration) {
    throw new Error(`No exported ${declarationKind} ${declarationName} in ${sourcePath}`);
  }
  return { methods: [...methods].sort(), properties: [...properties].sort() };
}

function collectClassMembers(
  declaration: Deno.lint.ClassDeclaration,
  source: string,
  sourcePath: string,
  declarationName: string,
  methods: Set<string>,
  properties: Set<string>,
  errors: string[],
): void {
  for (const member of declaration.body.body) {
    if (member.type === 'StaticBlock') continue;

    if (member.type === 'MethodDefinition') {
      if (member.kind === 'constructor') {
        collectConstructorParameterProperties(
          member,
          source,
          sourcePath,
          declarationName,
          methods,
          properties,
          errors,
        );
        continue;
      }
      if (
        member.accessibility === 'private' ||
        member.accessibility === 'protected' ||
        member.key.type === 'PrivateIdentifier'
      ) {
        continue;
      }
      if (member.static) {
        errors.push(`Unsupported static public member on ${declarationName} in ${sourcePath}`);
        continue;
      }
      if (
        member.computed ||
        member.key.type !== 'Identifier' ||
        hasBracketedComputedKeyInSource(source, member.range, member.key.range)
      ) {
        errors.push(`Unsupported computed public method on ${declarationName} in ${sourcePath}`);
        continue;
      }
      if (member.kind === 'method') {
        methods.add(member.key.name);
      } else {
        properties.add(member.key.name);
      }
      continue;
    }

    if (member.type === 'PropertyDefinition') {
      if (
        member.accessibility === 'private' ||
        member.accessibility === 'protected' ||
        member.key.type === 'PrivateIdentifier'
      ) {
        continue;
      }
      if (member.static) {
        errors.push(`Unsupported static public property on ${declarationName} in ${sourcePath}`);
        continue;
      }
      if (
        member.computed ||
        member.key.type !== 'Identifier' ||
        hasBracketedComputedKeyInSource(source, member.range, member.key.range)
      ) {
        errors.push(`Unsupported computed public property on ${declarationName} in ${sourcePath}`);
        continue;
      }
      if (isCallableValueOrType(member.value, member.typeAnnotation)) {
        methods.add(member.key.name);
      } else {
        properties.add(member.key.name);
      }
      continue;
    }

    errors.push(
      `Unsupported public class member kind ${member.type} on ${declarationName} in ${sourcePath}`,
    );
  }
}

function collectConstructorParameterProperties(
  constructorMethod: Deno.lint.MethodDefinition,
  source: string,
  sourcePath: string,
  declarationName: string,
  methods: Set<string>,
  properties: Set<string>,
  errors: string[],
): void {
  const params = constructorMethod.value.params;
  for (const param of params) {
    if (param.type !== 'TSParameterProperty') continue;
    if (isPrivateOrProtectedParameterProperty(param, source)) {
      continue;
    }
    const target = param.parameter.type === 'AssignmentPattern'
      ? param.parameter.left
      : param.parameter;
    const defaultValue = param.parameter.type === 'AssignmentPattern'
      ? param.parameter.right
      : undefined;
    if (target.type !== 'Identifier') {
      errors.push(
        `Unsupported constructor parameter property on ${declarationName} in ${sourcePath}`,
      );
      continue;
    }
    if (isCallableValueOrType(defaultValue, target.typeAnnotation)) {
      methods.add(target.name);
    } else {
      properties.add(target.name);
    }
  }
}

function isCallableValueOrType(
  value: Deno.lint.Expression | null | undefined,
  typeAnnotation: Deno.lint.TSTypeAnnotation | undefined,
): boolean {
  return value?.type === 'ArrowFunctionExpression' ||
    value?.type === 'FunctionExpression' ||
    typeAnnotation?.typeAnnotation.type === 'TSFunctionType';
}

/**
 * Guards against a Deno AST quirk where `TSParameterProperty.accessibility` can be omitted: check
 * the AST field first, then inspect modifier tokens between any decorators and the parameter name.
 */
function isPrivateOrProtectedParameterProperty(
  param: Deno.lint.TSParameterProperty,
  source: string,
): boolean {
  if (param.accessibility === 'private' || param.accessibility === 'protected') {
    return true;
  }
  const lastDecorator = param.decorators?.at(-1);
  const modifierStart = lastDecorator !== undefined ? lastDecorator.range[1] : param.range[0];
  const modifiers = stripTypeScriptComments(source.slice(modifierStart, param.parameter.range[0]))
    .trim()
    .split(/\s+/);
  return modifiers.includes('private') || modifiers.includes('protected');
}

/**
 * Guards against a Deno AST quirk where class computed keys such as `[ping]()` or `readonly [key]`
 * can report `computed: false` with an `Identifier` key: inspect the prefix before the key span in
 * source text.
 */
function hasBracketedComputedKeyInSource(
  source: string,
  memberRange: readonly [number, number],
  keyRange: readonly [number, number],
): boolean {
  const prefix = stripTypeScriptComments(source.slice(memberRange[0], keyRange[0])).trimEnd();
  return prefix.endsWith('[');
}

function stripTypeScriptComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
}

function collectInterfaceMembers(
  declaration: Deno.lint.TSInterfaceDeclaration,
  sourcePath: string,
  declarationName: string,
  methods: Set<string>,
  properties: Set<string>,
  errors: string[],
): void {
  for (const member of declaration.body.body) {
    if (member.type === 'TSMethodSignature') {
      if (member.computed || member.key.type !== 'Identifier') {
        errors.push(`Unsupported computed method signature on ${declarationName} in ${sourcePath}`);
        continue;
      }
      if (member.kind === 'get' || member.kind === 'set') {
        properties.add(member.key.name);
      } else {
        methods.add(member.key.name);
      }
      continue;
    }
    if (member.type === 'TSPropertySignature') {
      if (member.computed || member.key.type !== 'Identifier') {
        errors.push(
          `Unsupported computed property signature on ${declarationName} in ${sourcePath}`,
        );
        continue;
      }
      if (member.typeAnnotation?.typeAnnotation.type === 'TSFunctionType') {
        methods.add(member.key.name);
      } else {
        properties.add(member.key.name);
      }
      continue;
    }
    errors.push(
      `Unsupported interface member kind ${member.type} on ${declarationName} in ${sourcePath}`,
    );
  }
}

async function listDocumentationPaths(): Promise<string[]> {
  const paths = ['README.md'];
  const pending = ['docs/'];
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    for await (const entry of Deno.readDir(new URL(directory, REPOSITORY_ROOT))) {
      if (entry.isDirectory) pending.push(`${directory}${entry.name}/`);
      else if (entry.name.endsWith('.md')) paths.push(`${directory}${entry.name}`);
    }
  }
  return paths.sort();
}

/** The targets of inline links and link reference definitions, outside code. */
function extractLinkTargets(markdown: string): string[] {
  const prose = withoutCode(markdown);
  const inlineTargets: string[] = [];
  for (const match of prose.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = match[1];
    if (target !== undefined) inlineTargets.push(target);
  }
  const definitionTargets: string[] = [];
  for (const match of prose.matchAll(/^\[[^\]]+\]:\s+(\S+)/gm)) {
    const target = match[1];
    if (target !== undefined) definitionTargets.push(target);
  }
  return [...inlineTargets, ...definitionTargets];
}

function withoutCode(markdown: string): string {
  return markdown.replace(/^```[\s\S]*?^```$/gm, '').replace(/`[^`\n]*`/g, 'code');
}

function extractTypeScriptBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  for (const match of markdown.matchAll(/^```ts\n([\s\S]*?)^```$/gm)) {
    const block = match[1];
    if (block !== undefined) blocks.push(block);
  }
  return blocks;
}

function splitAnchor(target: string): [path: string, anchor: string | undefined] {
  const hashIndex = target.indexOf('#');
  return hashIndex === -1
    ? [target, undefined]
    : [target.slice(0, hashIndex), target.slice(hashIndex + 1)];
}

/** The anchors GitHub gives a document's headings, numbering repeated ones as it does. */
function headingAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const occurrences = new Map<string, number>();
  for (
    const match of markdown.replace(/^```[\s\S]*?^```$/gm, '').matchAll(/^#{1,6} (.+)$/gm)
  ) {
    const heading = match[1];
    if (heading === undefined) continue;
    const slug = heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(
      /\s/g,
      '-',
    );
    const count = occurrences.get(slug) ?? 0;
    occurrences.set(slug, count + 1);
    anchors.add(count === 0 ? slug : `${slug}-${count}`);
  }
  return anchors;
}

async function readTextIfFile(url: URL): Promise<string | undefined> {
  try {
    return await Deno.readTextFile(url);
  } catch (error) {
    if (error instanceof Deno.errors.NotFound || error instanceof Deno.errors.IsADirectory) {
      return undefined;
    }
    throw error;
  }
}

async function isDirectory(url: URL): Promise<boolean> {
  try {
    return (await Deno.stat(url)).isDirectory;
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
}
