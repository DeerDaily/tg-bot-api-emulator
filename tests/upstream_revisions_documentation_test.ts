/**
 * Keeps `docs/upstream-revisions.md` synchronized with upstream GitHub commit/blob/tree URLs cited
 * in working-tree text files under `docs/`, `src/`, `tests/`, and `clients/`, and verifies exact
 * version parity between `docs/upstream-revisions.md`'s `grammyjs/types` reference and `deno.json`'s
 * `grammy-types-reference` import pin.
 *
 * This checks local citation consistency only; upstream applicability and link validity remain part
 * of human re-review.
 */
import { assertEquals, assertThrows } from '@std/assert';
import { encodeRelativePathToUrl } from './support/ratchets/count_baseline.ts';

const REPO_ROOT_URL = new URL('../', import.meta.url);
const MANIFEST_PATH = 'docs/upstream-revisions.md';
const SCAN_ROOTS = ['docs', 'src', 'tests', 'clients'] as const;
const TEXT_EXTENSIONS = ['.ts', '.md', '.yaml', '.yml', '.json'] as const;
const SKIPPED_DIRECTORY_NAMES = new Set(['.deno', '.git', 'dist', 'node_modules', 'npm']);

interface DeclaredRevision {
  readonly repo: string;
  readonly sha: string;
  readonly key: string;
}

interface CitedRevision {
  readonly filePath: string;
  readonly repo: string;
  readonly sha: string;
  readonly key: string;
  readonly url: string;
}

const MANIFEST_DECLARATION_PATTERN =
  /\*\*\[`([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)` at `([0-9a-fA-F]{40})`\]\(https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/commit\/([0-9a-fA-F]{40})\)\*\*/g;

const GITHUB_SHA_URL_PATTERN =
  /https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/(?:commit|blob|tree)\/([0-9a-fA-F]{40})(?=$|[/?#)\]>'"`|\s,;:.])/g;

const MANIFEST_GRAMMY_TYPES_PATTERN =
  /\[`grammyjs\/types` v([^\]]+)\]\(https:\/\/github\.com\/grammyjs\/types\/tree\/v([^)\s]+)\)/g;

const DENO_GRAMMY_TYPES_PIN_PATTERN =
  /^https:\/\/cdn\.jsdelivr\.net\/gh\/grammyjs\/types@(\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?)\/mod\.ts$/;

Deno.test('docs/upstream-revisions.md stays in bidirectional sync with cited GitHub revision URLs', () => {
  const manifestText = Deno.readTextFileSync(encodeRelativePathToUrl(REPO_ROOT_URL, MANIFEST_PATH));
  const declared = parseManifestDeclarations(manifestText);
  const files = listWorkingTreeTextFiles(REPO_ROOT_URL, SCAN_ROOTS).filter((path) =>
    path !== MANIFEST_PATH
  );

  const citations: CitedRevision[] = [];
  for (const filePath of files) {
    const content = Deno.readTextFileSync(encodeRelativePathToUrl(REPO_ROOT_URL, filePath));
    citations.push(...scanGithubRevisionCitations(filePath, content));
  }

  const drift = compareUpstreamRevisions(declared, citations);
  if (drift.length > 0) {
    throw new Error(
      `Upstream revision citation drift against ${MANIFEST_PATH}:\n${
        drift.map((line) => `  - ${line}`).join('\n')
      }`,
    );
  }
});

Deno.test('docs/upstream-revisions.md grammyjs/types version matches deno.json grammy-types-reference pin', () => {
  const manifestText = Deno.readTextFileSync(encodeRelativePathToUrl(REPO_ROOT_URL, MANIFEST_PATH));
  const denoConfig = JSON.parse(
    Deno.readTextFileSync(new URL('./deno.json', REPO_ROOT_URL)),
  ) as { readonly imports?: Readonly<Record<string, string>> };
  verifyGrammyTypesPinParity(manifestText, denoConfig.imports?.['grammy-types-reference']);
});

Deno.test('upstream revision parser and comparator catch mismatched repos, extra/dead SHAs, invalid hex lengths, and pin drift', () => {
  const gh = ['https://', 'github.com/'].join('');
  const shaA = 'a'.repeat(40);
  const shaB = 'b'.repeat(40);
  const sha39 = 'c'.repeat(39);
  const sha41 = 'd'.repeat(41);

  const makeDecl = (
    labelRepo: string,
    labelSha: string,
    targetRepo = labelRepo,
    targetSha = labelSha,
  ) => `**[\`${labelRepo}\` at \`${labelSha}\`](${gh}${targetRepo}/commit/${targetSha})**`;

  // Valid manifest with two SHAs for one repo, mixed-case owner, and incidental tree link.
  const manifest = [
    makeDecl('tdlib/td', shaA),
    `Incidental submodule link: [td](${gh}tdlib/telegram-bot-api/tree/${shaB})`,
    makeDecl('DrKLO/Telegram', shaB),
  ].join('\n');
  const declared = parseManifestDeclarations(manifest);
  assertEquals(declared.length, 2);

  // Matching citations recognize backticks, template literals, and Markdown table pipes, while
  // ignoring 39-digit, 41-digit, longer ref names, and tag URLs.
  const citations = [
    ...scanGithubRevisionCitations(
      'docs/a.md',
      [
        `See \`${gh}tdlib/td/commit/${shaA.toUpperCase()}\`.`,
        `|${gh}DrKLO/Telegram/commit/${shaB}|`,
        `${gh}tdlib/td/blob/${sha39}/too-short.cpp`,
        `${gh}tdlib/td/blob/${sha41}/too-long.cpp`,
        `${gh}tdlib/td/commit/${shaA}extra`,
        `${gh}grammyjs/types/tree/v5.0.0`,
      ].join('\n'),
    ),
  ];
  assertEquals(citations.length, 2);
  assertEquals(compareUpstreamRevisions(declared, citations), []);

  // Undeclared SHA inside inline code backticks or a Markdown table pipe is caught.
  const shaE = 'e'.repeat(40);
  const inlineCodeUndeclared = scanGithubRevisionCitations(
    'docs/inline.md',
    `See \`${gh}tdlib/td/commit/${shaE}\` and |${gh}tdlib/td/commit/${shaE}|.`,
  );
  assertEquals(inlineCodeUndeclared.length, 2);
  assertEquals(
    compareUpstreamRevisions(declared, [...citations, ...inlineCodeUndeclared]).length,
    2,
  );

  // Sole surviving citation inside a template literal satisfies a declared revision.
  const templateOnly = scanGithubRevisionCitations(
    'tests/tpl.ts',
    `const url = \`${gh}tdlib/td/commit/${shaA}\`; const other = \`${gh}DrKLO/Telegram/commit/${shaB}\`;`,
  );
  assertEquals(templateOnly.length, 2);
  assertEquals(compareUpstreamRevisions(declared, templateOnly), []);

  // Same SHA cited under the wrong repository fails.
  const wrongRepoCitations = scanGithubRevisionCitations(
    'tests/wrong_repo.ts',
    `// ${gh}tdlib/telegram-bot-api/blob/${shaA}/Client.cpp`,
  );
  const wrongRepoDrift = compareUpstreamRevisions(declared, [...citations, ...wrongRepoCitations]);
  assertEquals(
    wrongRepoDrift.some((line) =>
      line.includes('tests/wrong_repo.ts') && line.includes('tdlib/telegram-bot-api')
    ),
    true,
  );

  // Dead declared revision (no external citation) fails.
  const missingCitationDrift = compareUpstreamRevisions(declared, citations.slice(0, 1));
  assertEquals(
    missingCitationDrift.some((line) => line.includes('DrKLO/Telegram') && line.includes(shaB)),
    true,
  );

  // Manifest declaration with mismatched visible vs target repo or SHA fails.
  assertThrows(
    () => parseManifestDeclarations(makeDecl('tdlib/td', shaA, 'tdlib/other', shaA)),
    Error,
    'mismatched repository',
  );
  assertThrows(
    () => parseManifestDeclarations(makeDecl('tdlib/td', shaA, 'tdlib/td', shaB)),
    Error,
    'mismatched commit SHA',
  );
  assertThrows(
    () => parseManifestDeclarations(`${makeDecl('tdlib/td', shaA)}\n${makeDecl('tdlib/td', shaA)}`),
    Error,
    'declares duplicate revision',
  );

  // grammyjs/types version parity checks exact pin and rejects ranged/mismatched/missing pins.
  const validManifestPin = `[\`grammyjs/types\` v5.0.0](${gh}grammyjs/types/tree/v5.0.0)`;
  const validDenoPin = ['https://', 'cdn.jsdelivr.net/gh/grammyjs/types@5.0.0/mod.ts'].join('');
  verifyGrammyTypesPinParity(validManifestPin, validDenoPin);

  assertThrows(
    () =>
      verifyGrammyTypesPinParity(
        validManifestPin,
        ['https://', 'cdn.jsdelivr.net/gh/grammyjs/types@^5.0.0/mod.ts'].join(''),
      ),
    Error,
    'exact pinned version',
  );
  assertThrows(
    () =>
      verifyGrammyTypesPinParity(
        validManifestPin,
        ['https://', 'cdn.jsdelivr.net/gh/grammyjs/types@5.1.0/mod.ts'].join(''),
      ),
    Error,
    'does not match deno.json',
  );
  assertThrows(
    () =>
      verifyGrammyTypesPinParity(
        `[\`grammyjs/types\` v5.0.0](${gh}grammyjs/types/tree/v5.1.0)`,
        validDenoPin,
      ),
    Error,
    'mismatched grammyjs/types version',
  );
  assertThrows(
    () => verifyGrammyTypesPinParity(validManifestPin, undefined),
    Error,
    'missing "grammy-types-reference"',
  );
});

function parseManifestDeclarations(manifestText: string): DeclaredRevision[] {
  const declared: DeclaredRevision[] = [];
  const seenKeys = new Set<string>();

  for (const match of manifestText.matchAll(MANIFEST_DECLARATION_PATTERN)) {
    const labelRepo = match[1];
    const labelSha = match[2];
    const targetRepo = match[3];
    const targetSha = match[4];
    if (
      labelRepo === undefined || labelSha === undefined ||
      targetRepo === undefined || targetSha === undefined
    ) {
      continue;
    }
    if (labelRepo.toLowerCase() !== targetRepo.toLowerCase()) {
      throw new Error(
        `Manifest declaration has mismatched repository "${labelRepo}" vs target "${targetRepo}"`,
      );
    }
    if (labelSha.toLowerCase() !== targetSha.toLowerCase()) {
      throw new Error(
        `Manifest declaration for ${labelRepo} has mismatched commit SHA "${labelSha}" vs target "${targetSha}"`,
      );
    }
    const normalizedSha = labelSha.toLowerCase();
    const key = `${labelRepo.toLowerCase()}@${normalizedSha}`;
    if (seenKeys.has(key)) {
      throw new Error(`Manifest declares duplicate revision ${labelRepo} at ${normalizedSha}`);
    }
    seenKeys.add(key);
    declared.push({ repo: labelRepo, sha: normalizedSha, key });
  }

  if (declared.length === 0) {
    throw new Error(`No upstream commit declarations found in ${MANIFEST_PATH}`);
  }
  return declared;
}

function scanGithubRevisionCitations(filePath: string, content: string): CitedRevision[] {
  const citations: CitedRevision[] = [];
  for (const match of content.matchAll(GITHUB_SHA_URL_PATTERN)) {
    const url = match[0];
    const repo = match[1];
    const sha = match[2];
    if (repo === undefined || sha === undefined) continue;
    const normalizedSha = sha.toLowerCase();
    citations.push({
      filePath,
      repo,
      sha: normalizedSha,
      key: `${repo.toLowerCase()}@${normalizedSha}`,
      url,
    });
  }
  return citations;
}

function compareUpstreamRevisions(
  declared: readonly DeclaredRevision[],
  citations: readonly CitedRevision[],
): string[] {
  const declaredByKey = new Map(declared.map((entry) => [entry.key, entry]));
  const citedKeys = new Set<string>();
  const drift: string[] = [];

  for (const citation of citations) {
    citedKeys.add(citation.key);
    if (!declaredByKey.has(citation.key)) {
      drift.push(
        `Undeclared upstream revision cited in ${citation.filePath}: ${citation.repo} at ${citation.sha} (${citation.url})`,
      );
    }
  }

  for (const entry of declared) {
    if (!citedKeys.has(entry.key)) {
      drift.push(
        `Declared revision in ${MANIFEST_PATH} has no external URL citation: ${entry.repo} at ${entry.sha}`,
      );
    }
  }

  return drift;
}

function verifyGrammyTypesPinParity(
  manifestText: string,
  denoImportUrl: string | undefined,
): void {
  if (denoImportUrl === undefined) {
    throw new Error('deno.json is missing "grammy-types-reference" in imports');
  }
  const denoPinMatch = DENO_GRAMMY_TYPES_PIN_PATTERN.exec(denoImportUrl);
  const denoVersion = denoPinMatch?.[1];
  if (denoVersion === undefined) {
    throw new Error(
      `Expected deno.json "grammy-types-reference" to be an exact pinned version URL, got ${
        JSON.stringify(denoImportUrl)
      }`,
    );
  }

  const manifestMatches = [...manifestText.matchAll(MANIFEST_GRAMMY_TYPES_PATTERN)];
  const onlyMatch = manifestMatches[0];
  if (manifestMatches.length !== 1 || onlyMatch === undefined) {
    throw new Error(
      `Expected exactly one grammyjs/types reference link in ${MANIFEST_PATH}, found ${manifestMatches.length}`,
    );
  }
  const labelVersion = onlyMatch[1];
  const tagVersion = onlyMatch[2];
  if (labelVersion === undefined || tagVersion === undefined || labelVersion !== tagVersion) {
    throw new Error(
      `${MANIFEST_PATH} has mismatched grammyjs/types version label v${labelVersion} vs tag v${tagVersion}`,
    );
  }
  if (labelVersion !== denoVersion) {
    throw new Error(
      `${MANIFEST_PATH} cites grammyjs/types v${labelVersion}, which does not match deno.json grammy-types-reference v${denoVersion}`,
    );
  }
}

function listWorkingTreeTextFiles(repoRootUrl: URL, roots: readonly string[]): string[] {
  const files: string[] = [];

  function walk(relativeDir: string): void {
    const dirUrl = encodeRelativePathToUrl(repoRootUrl, relativeDir, { trailingSlash: true });
    const entries: Deno.DirEntry[] = [];
    for (const entry of Deno.readDirSync(dirUrl)) {
      entries.push(entry);
    }
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    for (const entry of entries) {
      if (entry.isSymlink) continue;
      const entryPath = `${relativeDir}/${entry.name}`;
      if (entry.isDirectory) {
        if (SKIPPED_DIRECTORY_NAMES.has(entry.name)) continue;
        walk(entryPath);
      } else if (
        entry.isFile &&
        TEXT_EXTENSIONS.some((extension) => entry.name.endsWith(extension))
      ) {
        files.push(entryPath);
      }
    }
  }

  for (const root of roots) {
    walk(root.replace(/\/+$/, ''));
  }
  return files.sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}
