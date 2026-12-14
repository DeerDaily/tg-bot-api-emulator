/**
 * Keeps the repository's Markdown documentation navigable and the TypeScript client guide in step
 * with the client: relative links lead to existing files and headings, the guide's fixture listing
 * is the fixture file, and the API index matches every public client operation, property, helper,
 * and error bidirectionally by owner.
 */
import { assertEquals } from '@std/assert';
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

Deno.test('API-index parity checker detects missing, stale, misowned, duplicate, fenced, and topical-only mutations', () => {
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

  // 1. Removing createInProcessEmulator row fails even if mentioned in prose or inside a fenced fake table.
  const missingFactoryWithProseAndFence = validIndex.replace(
    '| `createInProcessEmulator()` | Runs in process with `a \\| b` pipe | [G](g.md) |\n',
    '',
  ) +
    '\nSee `createInProcessEmulator` in prose.\n\n```md\n| Operation | Purpose | Guide |\n| --- | --- | --- |\n| `createInProcessEmulator()` | Fake | [G](g.md) |\n```\n';
  assertEquals(
    checkApiIndexParity(missingFactoryWithProseAndFence, inventory),
    ['Missing from api-index.md: in-process:createInProcessEmulator'],
  );

  // 2. Stale second code span in a multi-span cell fails.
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

  // 3. Wrong receiver prefix fails (both stale misowned entry and missing real entry).
  const wrongReceiver = validIndex.replace(
    '| `session.end()` | Ends session | [G](g.md) |',
    '| `client.end()` | Ends session | [G](g.md) |',
  );
  const wrongReceiverDrift = checkApiIndexParity(wrongReceiver, inventory);
  assertEquals(wrongReceiverDrift.some((msg) => msg.includes('client.end')), true);
  assertEquals(wrongReceiverDrift.some((msg) => msg.includes('session.end')), true);

  // 4. Colliding names across owners cannot mask each other (`session.position()` != `activity.position()`).
  const collidingOwner = validIndex.replace(
    '| `activity.position()` | Latest position | [G](g.md) |',
    '| `session.position()` | Latest position | [G](g.md) |',
  );
  const collidingDrift = checkApiIndexParity(collidingOwner, inventory);
  assertEquals(collidingDrift.some((msg) => msg.includes('session.position')), true);
  assertEquals(collidingDrift.some((msg) => msg.includes('activity.position')), true);

  // 5. Removing an error from `## Errors` still fails even when referenced in `## Bot activity`.
  const removedErrorRow = validIndex.replace(
    '| `BotActivityTimeoutError` | Timeout | [G](g.md) |\n',
    '',
  );
  assertEquals(
    checkApiIndexParity(removedErrorRow, inventory),
    ['Missing from api-index.md: error:BotActivityTimeoutError'],
  );

  // 6. Duplicate entry within the same role fails.
  const duplicateRow = validIndex.replace(
    '| `pinMessage` | Pins | [G](g.md) |',
    '| `pinMessage` | Pins | [G](g.md) |\n| `pinMessage` | Duplicate | [G](g.md) |',
  );
  assertEquals(
    checkApiIndexParity(duplicateRow, inventory).some((msg) => msg.includes('Duplicate entry')),
    true,
  );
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

  for (
    const method of await extractPublicMethodNames(
      'clients/typescript/telegram_emulation_client.ts',
      'class',
      'TelegramEmulationClient',
    )
  ) {
    requiredEntries.add(`client.${method}`);
  }
  for (const prop of Object.keys(createSessionContract.success.body.schema.shape)) {
    requiredEntries.add(`session-prop:${prop}`);
  }
  for (
    const method of await extractPublicMethodNames(
      'clients/typescript/emulation_session_client.ts',
      'interface',
      'EmulationSessionClient',
    )
  ) {
    requiredEntries.add(`session.${method}`);
  }
  for (
    const method of await extractPublicMethodNames(
      'clients/typescript/types.ts',
      'interface',
      'VirtualAccountClient',
    )
  ) {
    requiredEntries.add(`account.${method}`);
  }
  for (
    const method of await extractPublicMethodNames(
      'clients/typescript/types.ts',
      'interface',
      'BotActivityLog',
    )
  ) {
    requiredEntries.add(`activity.${method}`);
  }
  const cursorMembers = await extractInterfaceMembers(
    'clients/typescript/types.ts',
    'BotActivityCursor',
  );
  for (const method of cursorMembers.methods) {
    requiredEntries.add(`cursor.${method}`);
  }
  for (const prop of cursorMembers.properties) {
    requiredEntries.add(`cursor-prop:${prop}`);
  }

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
 * Parses unfenced Markdown tables in `api-index.md`, classifying every code span in the first
 * column strictly by heading section and syntactic receiver prefix (independent of the TypeScript
 * source inventory).
 */
function parseApiIndexTables(markdown: string): ParsedApiIndex {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const authoritativeEntries = new Map<string, number>();
  const topicalErrorReferences: { readonly name: string; readonly line: number }[] = [];
  const issues: string[] = [];

  let inFence = false;
  let currentSection = '';
  let sawErrorsTable = false;
  let sawHelpersTable = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    if (/^```/.test(line.trimStart())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const headingMatch = /^## (.+)$/.exec(line);
    if (headingMatch !== null) {
      currentSection = (headingMatch[1] ?? '').trim();
      continue;
    }

    const nextLine = lines[index + 1];
    if (!isTableRow(line) || nextLine === undefined || !isTableSeparatorRow(nextLine)) {
      continue;
    }

    const headerCells = splitTableRow(line);
    const firstHeader = headerCells[0];
    if (firstHeader !== 'Operation' && firstHeader !== 'Error') {
      issues.push(
        `Unrecognized table header ${JSON.stringify(firstHeader)} at line ${index + 1}`,
      );
      continue;
    }
    if (currentSection === 'Errors') sawErrorsTable = true;
    if (currentSection === 'Helpers and constants') sawHelpersTable = true;

    // Advance past header and separator row to consume contiguous table body rows.
    index += 2;
    for (; index < lines.length; index++) {
      const rowLine = lines[index] ?? '';
      if (!isTableRow(rowLine)) {
        index--;
        break;
      }
      const lineNumber = index + 1;
      const cells = splitTableRow(rowLine);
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
      if (receiver === 'session' && !isCall) {
        recordAuthoritative(`session-prop:${member}`);
      } else if (isCall) {
        recordAuthoritative(`${receiver}.${member}`);
      } else {
        issues.push(
          `Unexpected property syntax ${JSON.stringify(span)} on ${receiver} at line ${lineNumber}`,
        );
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
      if (receiver === 'cursor' && !isCall) {
        recordAuthoritative(`cursor-prop:${member}`);
      } else if (isCall) {
        recordAuthoritative(`${receiver}.${member}`);
      } else {
        issues.push(
          `Unexpected property syntax ${JSON.stringify(span)} on ${receiver} at line ${lineNumber}`,
        );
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

function isTableRow(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.length >= 2;
}

function isTableSeparatorRow(line: string): boolean {
  if (!isTableRow(line)) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

/** Splits a Markdown table row into trimmed cell contents, honoring escaped `\|` pipes. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim().slice(1, -1);
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < trimmed.length; index++) {
    const ch = trimmed[index];
    if (ch === '\\' && trimmed[index + 1] === '|') {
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

/**
 * Extracts public method names of one exported class or interface in `sourcePath` using Deno's
 * TypeScript AST parser (`Deno.lint.runPlugin`), scoped by file, declaration kind, and name.
 */
async function extractPublicMethodNames(
  sourcePath: string,
  declarationKind: 'interface' | 'class',
  declarationName: string,
): Promise<readonly string[]> {
  if (declarationKind === 'interface') {
    return (await extractInterfaceMembers(sourcePath, declarationName)).methods;
  }

  const source = await Deno.readTextFile(new URL(sourcePath, REPOSITORY_ROOT));
  const methods = new Set<string>();
  let foundDeclaration = false;

  Deno.lint.runPlugin(
    {
      name: 'client-api-class-methods',
      rules: {
        'collect-class-methods': {
          create(_context) {
            return {
              ExportNamedDeclaration(exportDecl) {
                const declaration = exportDecl.declaration;
                if (
                  declaration?.type !== 'ClassDeclaration' ||
                  declaration.id?.name !== declarationName
                ) {
                  return;
                }
                foundDeclaration = true;
                for (const member of declaration.body.body) {
                  if (member.type !== 'MethodDefinition') continue;
                  if (member.kind === 'constructor') continue;
                  if (member.accessibility === 'private' || member.accessibility === 'protected') {
                    continue;
                  }
                  if (member.key.type === 'Identifier') {
                    methods.add(member.key.name);
                  }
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

  if (!foundDeclaration) {
    throw new Error(`No exported class ${declarationName} in ${sourcePath}`);
  }
  return [...methods].sort();
}

/**
 * Extracts method and property member names of one exported interface in `sourcePath` using Deno's
 * TypeScript AST parser (`Deno.lint.runPlugin`).
 */
async function extractInterfaceMembers(
  sourcePath: string,
  declarationName: string,
): Promise<{ readonly methods: readonly string[]; readonly properties: readonly string[] }> {
  const source = await Deno.readTextFile(new URL(sourcePath, REPOSITORY_ROOT));
  const methods = new Set<string>();
  const properties = new Set<string>();
  let foundDeclaration = false;

  Deno.lint.runPlugin(
    {
      name: 'client-api-interface-members',
      rules: {
        'collect-interface-members': {
          create(_context) {
            return {
              ExportNamedDeclaration(exportDecl) {
                const declaration = exportDecl.declaration;
                if (
                  declaration?.type !== 'TSInterfaceDeclaration' ||
                  declaration.id.name !== declarationName
                ) {
                  return;
                }
                foundDeclaration = true;
                for (const member of declaration.body.body) {
                  if (member.type === 'TSMethodSignature' && member.key.type === 'Identifier') {
                    methods.add(member.key.name);
                  } else if (
                    member.type === 'TSPropertySignature' && member.key.type === 'Identifier'
                  ) {
                    properties.add(member.key.name);
                  }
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

  if (!foundDeclaration) {
    throw new Error(`No exported interface ${declarationName} in ${sourcePath}`);
  }
  return { methods: [...methods].sort(), properties: [...properties].sort() };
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
