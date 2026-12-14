/**
 * Keeps `deno.json`'s import map as the single source of truth for grammY and `@std/assert`
 * specifiers across `src/`, `clients/`, and `tests/`.
 *
 * Uses `Deno.lint.runPlugin` to inspect static imports, re-exports, dynamic `import(...)`
 * expressions, and `import('...').Type` type queries without false positives in comments or strings.
 */
import { assertEquals } from '@std/assert';
import { encodeRelativePathToUrl, listTypeScriptFiles } from './support/ratchets/count_baseline.ts';

const REPO_ROOT_URL = new URL('../', import.meta.url);
const SCAN_ROOTS = ['src', 'clients', 'tests'] as const;

const RAW_GRAMMY_PATH_PATTERN = /^\/gh\/grammyjs\/grammy(?:[@/]|$)/i;
const RAW_STD_ASSERT_PACKAGE_PATTERN = /^@std\/assert(?:[@/]|$)/;

interface ForbiddenImportSpecifier {
  readonly filePath: string;
  readonly specifier: string;
  readonly guidance: string;
}

Deno.test('deno.json keeps its grammY import-map entries aligned with the `grammy/` base', () => {
  const denoConfig = JSON.parse(
    Deno.readTextFileSync(new URL('./deno.json', REPO_ROOT_URL)),
  ) as { readonly imports?: Readonly<Record<string, string>> };
  const imports = denoConfig.imports;
  if (imports === undefined) {
    throw new Error('Expected `imports` map in deno.json');
  }
  const requiredKeys = [
    'grammy/',
    'grammy/types',
    'https://lib.deno.dev/x/grammy@v1/',
    '@std/assert',
  ] as const;
  for (const key of requiredKeys) {
    if (typeof imports[key] !== 'string' || imports[key].length === 0) {
      throw new Error(`Expected deno.json imports to define non-empty "${key}"`);
    }
  }
  const grammyBase = imports['grammy/'];
  if (grammyBase === undefined || !grammyBase.endsWith('/')) {
    throw new Error(
      `Expected deno.json "grammy/" to end with "/", got ${JSON.stringify(grammyBase)}`,
    );
  }
  assertEquals(
    imports['grammy/types'],
    `${grammyBase}types.ts`,
    'Expected deno.json "grammy/types" to point to `${imports["grammy/"]}types.ts`',
  );
  assertEquals(
    imports['https://lib.deno.dev/x/grammy@v1/'],
    grammyBase,
    'Expected deno.json legacy grammY prefix to match "grammy/"',
  );
});

Deno.test('source, client, and test files use mapped `grammy/` and `@std/assert` specifiers', () => {
  const files = listTypeScriptFiles(REPO_ROOT_URL, SCAN_ROOTS);
  const violations: ForbiddenImportSpecifier[] = [];

  for (const filePath of files) {
    const source = Deno.readTextFileSync(encodeRelativePathToUrl(REPO_ROOT_URL, filePath));
    violations.push(...findForbiddenImportSpecifiers(filePath, source));
  }

  if (violations.length > 0) {
    const lines = violations.map(({ filePath, specifier, guidance }) =>
      `  - ${filePath}: ${JSON.stringify(specifier)} — ${guidance}`
    );
    throw new Error(`Unmapped dependency specifiers found:\n${lines.join('\n')}`);
  }
});

Deno.test('import-map guard detects static, re-export, dynamic, and TSImportType specifiers while ignoring comments, strings, and unrelated packages', () => {
  const forbiddenCases: readonly { readonly label: string; readonly source: string }[] = [
    {
      label: 'static value import of grammY CDN',
      source:
        `import { Bot } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.0.0/src/mod.ts'; void Bot;`,
    },
    {
      label: 'static type import of grammY CDN',
      source:
        `import type { Api } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@v1.0.0/src/core/api.ts'; export type A = Api;`,
    },
    {
      label: 'named re-export of grammY CDN',
      source: `export { Bot } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY/src/mod.ts';`,
    },
    {
      label: 'star re-export of raw jsr:@std/assert',
      source: `export * from 'jsr:@std/assert@^1.0.0';`,
    },
    {
      label: 'dynamic literal import of raw jsr:@std/assert subpath',
      source: `export const mod = import('jsr:@std/assert@1.0.0/equals');`,
    },
    {
      label: 'dynamic static template import of raw jsr:@std/assert',
      source: 'export const mod = import(`jsr:@std/assert`);',
    },
    {
      label: 'TSImportType query against grammY CDN',
      source:
        `export type U = import('https://cdn.jsdelivr.net/gh/grammyjs/grammY@1.0.0/src/types.ts').User;`,
    },
    {
      label: 'explicit default port :443 on grammY CDN',
      source:
        `import { Bot } from 'https://cdn.jsdelivr.net:443/gh/grammyjs/grammY@^1.0.0/src/bot.ts'; void Bot;`,
    },
    {
      label: 'dot-segment /./gh/ path on grammY CDN',
      source:
        `import { Bot } from 'https://cdn.jsdelivr.net/./gh/grammyjs/grammY@^1.0.0/src/bot.ts'; void Bot;`,
    },
    {
      label: 'leading slash jsr:/@std/assert variant',
      source: `import { assertEquals } from 'jsr:/@std/assert@1.0.19'; void assertEquals;`,
    },
    {
      label: 'uppercase JSR:@std/assert scheme variant',
      source: `import { assertEquals } from 'JSR:@std/assert@1.0.19'; void assertEquals;`,
    },
    {
      label: 'single-slash https:/ grammY CDN variant',
      source:
        `import { Bot } from 'https:/cdn.jsdelivr.net/gh/grammyjs/grammY@^1.0.0/src/bot.ts'; void Bot;`,
    },
    {
      label: 'leading whitespace jsr:@std/assert variant',
      source: `import { assertEquals } from ' jsr:@std/assert@1.0.19'; void assertEquals;`,
    },
  ];

  for (const { label, source } of forbiddenCases) {
    const found = findForbiddenImportSpecifiers('tests/sample_test.ts', source);
    assertEquals(found.length, 1, `Expected 1 violation for: ${label}`);
  }

  const allowedSource = [
    "import { Bot } from 'grammy/mod.ts';",
    "import type { User } from 'grammy/types';",
    "import { assertEquals } from '@std/assert';",
    "import type { Message } from 'https://cdn.jsdelivr.net/gh/grammyjs/types@5.0.0/mod.ts';",
    "import { other } from 'jsr:@std/assert-other@1.0.0';",
    "// import { Bot } from 'https://cdn.jsdelivr.net/gh/grammyjs/grammY@^1.0.0/src/mod.ts';",
    "const sample = 'jsr:@std/assert@^1.0.0';",
    'export { Bot, assertEquals, other, sample };',
    'export type { User, Message };',
  ].join('\n');
  assertEquals(findForbiddenImportSpecifiers('tests/allowed_test.ts', allowedSource), []);
});

function findForbiddenImportSpecifiers(
  filePath: string,
  source: string,
): ForbiddenImportSpecifier[] {
  const violations: ForbiddenImportSpecifier[] = [];

  const checkSpecifier = (specifier: string | undefined): void => {
    if (specifier === undefined) return;
    const parsed = tryParseAbsoluteUrl(specifier);
    if (parsed === undefined) return;
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.hostname.toLowerCase() === 'cdn.jsdelivr.net' &&
      RAW_GRAMMY_PATH_PATTERN.test(parsed.pathname)
    ) {
      violations.push({
        filePath,
        specifier,
        guidance: 'import via `grammy/...` (mapped in `deno.json`) instead of a raw grammY CDN URL',
      });
    } else if (
      parsed.protocol === 'jsr:' &&
      RAW_STD_ASSERT_PACKAGE_PATTERN.test(parsed.pathname.replace(/^\/+/, ''))
    ) {
      violations.push({
        filePath,
        specifier,
        guidance:
          'import via `@std/assert` (mapped in `deno.json`) instead of a raw `jsr:@std/assert` URL',
      });
    }
  };

  Deno.lint.runPlugin(
    {
      name: 'import-map-conformance',
      rules: {
        'mapped-specifiers': {
          create(_context) {
            return {
              ImportDeclaration(node) {
                checkSpecifier(node.source.value);
              },
              ExportNamedDeclaration(node) {
                if (node.source !== null) {
                  checkSpecifier(node.source.value);
                }
              },
              ExportAllDeclaration(node) {
                checkSpecifier(node.source.value);
              },
              ImportExpression(node) {
                checkSpecifier(readStaticStringExpression(node.source));
              },
              TSImportType(node) {
                if (
                  node.argument.type === 'TSLiteralType' &&
                  node.argument.literal.type === 'Literal' &&
                  typeof node.argument.literal.value === 'string'
                ) {
                  checkSpecifier(node.argument.literal.value);
                }
              },
            };
          },
        },
      },
    },
    filePath,
    source,
  );

  return violations;
}

function tryParseAbsoluteUrl(specifier: string): URL | undefined {
  try {
    return new URL(specifier);
  } catch {
    return undefined;
  }
}

function readStaticStringExpression(expression: Deno.lint.Expression): string | undefined {
  let current = expression;
  while (
    current.type === 'TSAsExpression' ||
    current.type === 'TSSatisfiesExpression' ||
    current.type === 'TSTypeAssertion' ||
    current.type === 'TSNonNullExpression'
  ) {
    current = current.expression;
  }
  if (current.type === 'Literal' && typeof current.value === 'string') {
    return current.value;
  }
  if (
    current.type === 'TemplateLiteral' &&
    current.expressions.length === 0 &&
    current.quasis.length === 1
  ) {
    return current.quasis[0]?.cooked;
  }
  return undefined;
}
