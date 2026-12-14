/**
 * AST scanner and ratchet helpers for unchecked `requestJson<Body>(...)` calls imported from
 * `tests/support/emulation_api.ts`.
 *
 * Uses `Deno.lint.runPlugin` (available under `deno test`) to parse TypeScript syntax accurately.
 * Tracks direct, renamed, and namespace static imports resolved to `tests/support/emulation_api.ts`
 * while respecting lexical shadowing and ignoring declarations, type references, comments, strings,
 * and unrelated `requestJson` helpers (such as the schema-checked `clients/typescript/utils.ts`).
 *
 * Scope boundary: indirect re-exports through barrel modules and local value aliasing such as
 * `const f = requestJson` are outside static binding tracking.
 */
import { listTypeScriptFiles } from './count_baseline.ts';

/** Roots scanned for unchecked `requestJson<Body>(...)` calls. */
const REQUEST_JSON_SCAN_ROOTS = ['tests', 'clients'] as const;

/** Canonical repository-relative path of the test helper whose `requestJson` is ratcheted. */
const EMULATION_API_HELPER_PATH = 'tests/support/emulation_api.ts';

/** Guidance displayed when a file adds new unchecked `requestJson<Body>` calls. */
export const REQUEST_JSON_INCREASE_GUIDANCE =
  'Use the typed client in `clients/typescript/mod.ts`, `requestJsonWithSchema` in `tests/support/emulation_api.ts`, or untyped `requestJson` (`unknown`) for raw wire assertions instead of unchecked `requestJson<T>` casts.';

/** Local-only task command to refresh the committed baseline after reducing debt. */
export const REQUEST_JSON_UPDATE_TASK = 'deno task ratchet:request-json:update-baseline';

/** Note explaining per-file count ratchet granularity. */
export const REQUEST_JSON_GRANULARITY_NOTE =
  'Note: per-file counts allow replacing one unchecked `requestJson<T>` call with another within the same file.';

interface AstNode {
  readonly type: string;
  readonly parent?: AstNode;
  readonly [key: string]: unknown;
}

/**
 * Counts explicit type-argument `requestJson<...>(...)` calls bound to
 * `tests/support/emulation_api.ts` in one TypeScript source file.
 */
export function countUncheckedRequestJsonCallsInSource(
  filePath: string,
  source: string,
  repoRootUrl: URL,
): number {
  const normalizedRootUrl = normalizeDirUrl(repoRootUrl);
  const fileUrl = new URL(filePath, normalizedRootUrl);
  const targetHref = new URL(EMULATION_API_HELPER_PATH, normalizedRootUrl).href;

  let count = 0;
  const directBindings = new Set<string>();
  const namespaceBindings = new Set<string>();

  if (fileUrl.href === targetHref) {
    directBindings.add('requestJson');
  }

  Deno.lint.runPlugin(
    {
      name: 'unchecked-request-json-ratchet',
      rules: {
        'count-unchecked-request-json': {
          create(_context) {
            return {
              Program(rawProgram) {
                const program = rawProgram as unknown as AstNode;
                const body = program.body;
                if (!Array.isArray(body)) return;
                for (const statement of body) {
                  collectEmulationApiBindings(
                    statement as AstNode,
                    fileUrl,
                    targetHref,
                    directBindings,
                    namespaceBindings,
                  );
                }
              },
              CallExpression(rawCall) {
                if (directBindings.size === 0 && namespaceBindings.size === 0) return;
                const callNode = rawCall as unknown as AstNode;
                if (!hasTypeArguments(callNode)) return;
                if (matchesTrackedRequestJsonCallee(callNode, directBindings, namespaceBindings)) {
                  count++;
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

  return count;
}

/**
 * Scans all `.ts` files under `REQUEST_JSON_SCAN_ROOTS` and returns both the full sorted file set
 * and the map of files containing at least one unchecked `requestJson<...>` call.
 */
export function scanRepositoryUncheckedRequestJsonCalls(
  repoRootUrl: URL,
): {
  readonly scannedFiles: ReadonlySet<string>;
  readonly countsByFile: ReadonlyMap<string, number>;
} {
  const normalizedRootUrl = normalizeDirUrl(repoRootUrl);
  const files = listTypeScriptFiles(normalizedRootUrl, REQUEST_JSON_SCAN_ROOTS);
  const countsByFile = new Map<string, number>();

  for (const filePath of files) {
    const source = Deno.readTextFileSync(new URL(filePath, normalizedRootUrl));
    const count = countUncheckedRequestJsonCallsInSource(filePath, source, normalizedRootUrl);
    if (count > 0) {
      countsByFile.set(filePath, count);
    }
  }

  return { scannedFiles: new Set(files), countsByFile };
}

function normalizeDirUrl(url: URL): URL {
  return url.href.endsWith('/') ? url : new URL(`${url.href}/`);
}

function collectEmulationApiBindings(
  node: AstNode,
  fileUrl: URL,
  targetHref: string,
  directBindings: Set<string>,
  namespaceBindings: Set<string>,
): void {
  if (node.type !== 'ImportDeclaration') return;
  if (node.importKind === 'type') return;
  const sourceNode = asNode(node.source);
  if (sourceNode === undefined || typeof sourceNode.value !== 'string') return;
  const specifier = sourceNode.value;
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return;
  if (new URL(specifier, fileUrl).href !== targetHref) return;

  const specifiers = node.specifiers;
  if (!Array.isArray(specifiers)) return;
  for (const rawSpecifier of specifiers) {
    const spec = asNode(rawSpecifier);
    if (spec === undefined) continue;
    if (spec.type === 'ImportSpecifier') {
      if (spec.importKind === 'type') continue;
      const imported = asNode(spec.imported);
      const local = asNode(spec.local);
      if (imported === undefined || local === undefined || typeof local.name !== 'string') continue;
      const importedName = imported.type === 'Identifier'
        ? imported.name
        : imported.type === 'Literal'
        ? imported.value
        : undefined;
      if (importedName === 'requestJson') {
        directBindings.add(local.name);
      }
    } else if (spec.type === 'ImportNamespaceSpecifier') {
      const local = asNode(spec.local);
      if (local !== undefined && typeof local.name === 'string') {
        namespaceBindings.add(local.name);
      }
    }
  }
}

function hasTypeArguments(callNode: AstNode): boolean {
  const typeArguments = asNode(callNode.typeArguments);
  if (typeArguments === undefined) return false;
  return Array.isArray(typeArguments.params) && typeArguments.params.length > 0;
}

function matchesTrackedRequestJsonCallee(
  callNode: AstNode,
  directBindings: ReadonlySet<string>,
  namespaceBindings: ReadonlySet<string>,
): boolean {
  const callee = unwrapChain(asNode(callNode.callee));
  if (callee === undefined) return false;

  if (callee.type === 'Identifier' && typeof callee.name === 'string') {
    return directBindings.has(callee.name) && !isIdentifierShadowed(callNode, callee.name);
  }

  if (callee.type === 'MemberExpression') {
    const object = unwrapChain(asNode(callee.object));
    if (object === undefined || object.type !== 'Identifier' || typeof object.name !== 'string') {
      return false;
    }
    if (!namespaceBindings.has(object.name) || isIdentifierShadowed(callNode, object.name)) {
      return false;
    }
    const property = asNode(callee.property);
    if (property === undefined) return false;
    if (callee.computed === true) {
      return property.type === 'Literal' && property.value === 'requestJson';
    }
    return property.type === 'Identifier' && property.name === 'requestJson';
  }

  return false;
}

function unwrapChain(node: AstNode | undefined): AstNode | undefined {
  let current = node;
  while (current !== undefined && current.type === 'ChainExpression') {
    current = asNode(current.expression);
  }
  return current;
}

/**
 * Returns true if any enclosing non-program scope declares a local binding for `name` (function
 * parameters, function expression name, catch parameter, loop variables, or block-level variable,
 * function, or class declarations).
 */
function isIdentifierShadowed(startNode: AstNode, name: string): boolean {
  let child: AstNode = startNode;
  let current: AstNode | undefined = startNode.parent;

  while (current !== undefined && current.type !== 'Program') {
    if (
      current.type === 'FunctionDeclaration' ||
      current.type === 'FunctionExpression' ||
      current.type === 'ArrowFunctionExpression'
    ) {
      if (Array.isArray(current.params)) {
        for (const param of current.params) {
          if (patternBindsName(asNode(param), name)) return true;
        }
      }
      if (current.type === 'FunctionExpression') {
        const id = asNode(current.id);
        if (id !== undefined && id.type === 'Identifier' && id.name === name) {
          return true;
        }
      }
    } else if (current.type === 'CatchClause') {
      if (patternBindsName(asNode(current.param), name)) return true;
    } else if (current.type === 'ForStatement') {
      const init = asNode(current.init);
      if (init !== undefined && init !== child && declarationBindsName(init, name)) {
        return true;
      }
    } else if (current.type === 'ForInStatement' || current.type === 'ForOfStatement') {
      const left = asNode(current.left);
      if (left !== undefined && left !== child && declarationBindsName(left, name)) {
        return true;
      }
    } else if (
      current.type === 'BlockStatement' ||
      current.type === 'StaticBlock' ||
      current.type === 'SwitchCase'
    ) {
      const statements = current.type === 'SwitchCase' ? current.consequent : current.body;
      if (Array.isArray(statements)) {
        for (const statement of statements) {
          const stmtNode = asNode(statement);
          if (stmtNode !== undefined && declarationBindsName(stmtNode, name)) {
            return true;
          }
        }
      }
    }

    child = current;
    current = current.parent;
  }

  return false;
}

function declarationBindsName(node: AstNode, name: string): boolean {
  if (node.type === 'VariableDeclaration' && Array.isArray(node.declarations)) {
    for (const rawDeclarator of node.declarations) {
      const declarator = asNode(rawDeclarator);
      if (declarator !== undefined && patternBindsName(asNode(declarator.id), name)) {
        return true;
      }
    }
    return false;
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
    const id = asNode(node.id);
    return id !== undefined && id.type === 'Identifier' && id.name === name;
  }
  return false;
}

function patternBindsName(pattern: AstNode | undefined, name: string): boolean {
  if (pattern === undefined) return false;
  switch (pattern.type) {
    case 'Identifier':
      return pattern.name === name;
    case 'AssignmentPattern':
      return patternBindsName(asNode(pattern.left), name);
    case 'RestElement':
      return patternBindsName(asNode(pattern.argument), name);
    case 'ArrayPattern':
      return Array.isArray(pattern.elements) &&
        pattern.elements.some((element) => patternBindsName(asNode(element), name));
    case 'ObjectPattern':
      return Array.isArray(pattern.properties) &&
        pattern.properties.some((rawProperty) => {
          const property = asNode(rawProperty);
          if (property === undefined) return false;
          return property.type === 'RestElement'
            ? patternBindsName(asNode(property.argument), name)
            : patternBindsName(asNode(property.value), name);
        });
    case 'TSParameterProperty':
      return patternBindsName(asNode(pattern.parameter), name);
    default:
      return false;
  }
}

function asNode(value: unknown): AstNode | undefined {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return undefined;
  }
  const typeValue = (value as { readonly type: unknown }).type;
  return typeof typeValue === 'string' ? (value as AstNode) : undefined;
}
