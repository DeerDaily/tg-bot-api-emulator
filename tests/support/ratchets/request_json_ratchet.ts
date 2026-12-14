/**
 * AST scanner and ratchet helpers for unchecked `requestJson<Body>(...)` calls imported from
 * `tests/support/emulation_api.ts`.
 *
 * Uses `Deno.lint.runPlugin` (available under `deno test`) to parse TypeScript syntax with Deno's
 * typed AST. Tracks direct, renamed, and namespace static imports resolved to
 * `tests/support/emulation_api.ts`, including parenthesized instantiation expressions
 * `(requestJson<T>)(...)`, non-null assertions `requestJson!<T>(...)`, optional chaining, and
 * static template-literal property access (`ns[\`requestJson\`]<T>(...)`), while respecting lexical
 * and function-scoped `var` shadowing and ignoring declarations, type references, comments,
 * strings, and unrelated `requestJson` helpers (such as `clients/typescript/utils.ts`).
 *
 * Scope boundary: indirect re-exports through barrel modules and local value aliasing such as
 * `const f = requestJson` are outside static binding tracking.
 */
import { encodeRelativePathToUrl, listTypeScriptFiles } from './count_baseline.ts';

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

type LintNode = Deno.lint.Node | Deno.lint.TSParameterProperty;

interface TrackedBindings {
  readonly direct: Set<string>;
  readonly namespace: Set<string>;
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
  const fileUrl = encodeRelativePathToUrl(repoRootUrl, filePath);
  const targetHref = encodeRelativePathToUrl(repoRootUrl, EMULATION_API_HELPER_PATH).href;
  const bindings: TrackedBindings = { direct: new Set(), namespace: new Set() };
  if (fileUrl.href === targetHref) {
    bindings.direct.add('requestJson');
  }

  let count = 0;

  Deno.lint.runPlugin(
    {
      name: 'unchecked-request-json-ratchet',
      rules: {
        'count-unchecked-request-json': {
          create(_context) {
            return {
              Program(program) {
                for (const statement of program.body) {
                  if (statement.type === 'ImportDeclaration') {
                    collectEmulationApiBindings(statement, fileUrl, targetHref, bindings);
                  }
                }
              },
              CallExpression(call) {
                if (bindings.direct.size === 0 && bindings.namespace.size === 0) return;
                if (isUncheckedTrackedRequestJsonCall(call, bindings)) {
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
  const files = listTypeScriptFiles(repoRootUrl, REQUEST_JSON_SCAN_ROOTS);
  const countsByFile = new Map<string, number>();

  for (const filePath of files) {
    const source = Deno.readTextFileSync(encodeRelativePathToUrl(repoRootUrl, filePath));
    const count = countUncheckedRequestJsonCallsInSource(filePath, source, repoRootUrl);
    if (count > 0) {
      countsByFile.set(filePath, count);
    }
  }

  return { scannedFiles: new Set(files), countsByFile };
}

function collectEmulationApiBindings(
  declaration: Deno.lint.ImportDeclaration,
  fileUrl: URL,
  targetHref: string,
  bindings: TrackedBindings,
): void {
  if (declaration.importKind === 'type') return;
  const specifier = declaration.source.value;
  if (!specifier.startsWith('./') && !specifier.startsWith('../')) return;
  if (new URL(specifier, fileUrl).href !== targetHref) return;

  for (const entry of declaration.specifiers) {
    if (entry.type === 'ImportNamespaceSpecifier') {
      bindings.namespace.add(entry.local.name);
      continue;
    }
    if (entry.type !== 'ImportSpecifier' || entry.importKind === 'type') continue;
    const importedName = entry.imported.type === 'Identifier'
      ? entry.imported.name
      : entry.imported.value;
    if (importedName === 'requestJson') {
      bindings.direct.add(entry.local.name);
    }
  }
}

/**
 * Unwraps transparent runtime and TypeScript expression wrappers (`ChainExpression`,
 * `TSNonNullExpression`, `TSAsExpression`, `TSSatisfiesExpression`, `TSTypeAssertion`, and
 * `TSInstantiationExpression`) while recording whether explicit type arguments were supplied on
 * either the call or an instantiated callee expression.
 */
function unwrapCallTarget(call: Deno.lint.CallExpression): {
  readonly target: Deno.lint.Expression;
  readonly hasTypeArguments: boolean;
} {
  let hasTypeArguments = (call.typeArguments?.params.length ?? 0) > 0;
  let current: Deno.lint.Expression = call.callee;

  while (true) {
    if (current.type === 'TSInstantiationExpression') {
      if (current.typeArguments.params.length > 0) {
        hasTypeArguments = true;
      }
      current = current.expression;
    } else if (isErasedExpressionWrapper(current)) {
      current = current.expression;
    } else {
      return { target: current, hasTypeArguments };
    }
  }
}

function isUncheckedTrackedRequestJsonCall(
  call: Deno.lint.CallExpression,
  bindings: TrackedBindings,
): boolean {
  const { target, hasTypeArguments } = unwrapCallTarget(call);
  if (!hasTypeArguments) return false;

  if (target.type === 'Identifier') {
    return bindings.direct.has(target.name) && !isIdentifierShadowed(call, target.name);
  }
  if (target.type === 'MemberExpression') {
    return isTrackedNamespaceRequestJsonMember(call, target, bindings.namespace);
  }
  return false;
}

function isTrackedNamespaceRequestJsonMember(
  call: Deno.lint.CallExpression,
  member: Deno.lint.MemberExpression,
  namespaceBindings: ReadonlySet<string>,
): boolean {
  const object = unwrapErasedExpression(member.object);
  if (object.type !== 'Identifier') return false;
  if (!namespaceBindings.has(object.name) || isIdentifierShadowed(call, object.name)) {
    return false;
  }
  return isRequestJsonPropertyKey(member);
}

function isErasedExpressionWrapper(
  expression: Deno.lint.Expression,
): expression is
  | Deno.lint.ChainExpression
  | Deno.lint.TSNonNullExpression
  | Deno.lint.TSAsExpression
  | Deno.lint.TSSatisfiesExpression
  | Deno.lint.TSTypeAssertion {
  return expression.type === 'ChainExpression' ||
    expression.type === 'TSNonNullExpression' ||
    expression.type === 'TSAsExpression' ||
    expression.type === 'TSSatisfiesExpression' ||
    expression.type === 'TSTypeAssertion';
}

function unwrapErasedExpression(expression: Deno.lint.Expression): Deno.lint.Expression {
  let current = expression;
  while (isErasedExpressionWrapper(current)) {
    current = current.expression;
  }
  return current;
}

function isRequestJsonPropertyKey(member: Deno.lint.MemberExpression): boolean {
  if (!member.computed) {
    return member.property.type === 'Identifier' && member.property.name === 'requestJson';
  }
  if (member.property.type === 'PrivateIdentifier') {
    return false;
  }
  const property = unwrapErasedExpression(member.property);
  if (property.type === 'Literal') {
    return property.value === 'requestJson';
  }
  if (
    property.type === 'TemplateLiteral' &&
    property.expressions.length === 0 &&
    property.quasis.length === 1
  ) {
    return property.quasis[0]?.cooked === 'requestJson';
  }
  return false;
}

/**
 * Returns true when an enclosing non-program scope shadows `name` via parameters, local block
 * declarations, prior declarators in the same `VariableDeclaration`, shared `switch` case
 * declarations, or function-scoped `var` declarations.
 */
function isIdentifierShadowed(call: Deno.lint.CallExpression, name: string): boolean {
  let child: LintNode = call;
  let current: LintNode | undefined = call.parent;

  while (current !== undefined && current.type !== 'Program') {
    if (nodeShadowsIdentifier(current, child, name)) {
      return true;
    }
    child = current;
    current = 'parent' in current ? current.parent : undefined;
  }
  return false;
}

function nodeShadowsIdentifier(
  node: LintNode,
  child: LintNode,
  name: string,
): boolean {
  switch (node.type) {
    case 'FunctionDeclaration':
    case 'FunctionExpression':
    case 'ArrowFunctionExpression':
      return functionNodeShadowsIdentifier(node, name);
    case 'CatchClause':
      return node.param !== null && patternBindsName(node.param, name);
    case 'VariableDeclaration':
      return priorDeclaratorsBindName(node, child, name);
    case 'ForStatement':
      return node.init !== null && node.init !== child &&
        node.init.type === 'VariableDeclaration' &&
        declarationBindsName(node.init, name);
    case 'ForInStatement':
    case 'ForOfStatement':
      return node.left !== child && node.left.type === 'VariableDeclaration' &&
        declarationBindsName(node.left, name);
    case 'BlockStatement':
    case 'StaticBlock':
      return statementsBindName(node.body, name);
    case 'SwitchStatement':
      return child !== node.discriminant &&
        node.cases.some((switchCase) => statementsBindName(switchCase.consequent, name));
    default:
      return false;
  }
}

function functionNodeShadowsIdentifier(
  fn:
    | Deno.lint.FunctionDeclaration
    | Deno.lint.FunctionExpression
    | Deno.lint.ArrowFunctionExpression,
  name: string,
): boolean {
  if (fn.params.some((param) => patternBindsName(param, name))) return true;
  if (fn.type === 'FunctionExpression' && fn.id?.name === name) return true;
  return fn.body !== null && fn.body.type === 'BlockStatement' &&
    blockHasHoistedVarBinding(fn.body, name);
}

/** Checks earlier declarators in `const a = 1, b = a<T>()` where `a` is already in scope for `b`. */
function priorDeclaratorsBindName(
  declaration: Deno.lint.VariableDeclaration,
  child: LintNode,
  name: string,
): boolean {
  for (const declarator of declaration.declarations) {
    if (declarator === child) return false;
    if (patternBindsName(declarator.id, name)) return true;
  }
  return false;
}

function statementsBindName(statements: readonly Deno.lint.Statement[], name: string): boolean {
  return statements.some((statement) => declarationBindsName(statement, name));
}

function declarationBindsName(node: Deno.lint.Statement, name: string): boolean {
  if (node.type === 'VariableDeclaration') {
    return node.declarations.some((declarator) => patternBindsName(declarator.id, name));
  }
  if (node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') {
    return node.id?.name === name;
  }
  return false;
}

/** Finds `var` bindings hoisted to the enclosing function without entering nested functions. */
function blockHasHoistedVarBinding(statement: Deno.lint.Statement, name: string): boolean {
  switch (statement.type) {
    case 'VariableDeclaration':
      return statement.kind === 'var' &&
        statement.declarations.some((declarator) => patternBindsName(declarator.id, name));
    case 'BlockStatement':
      return statement.body.some((child) => blockHasHoistedVarBinding(child, name));
    case 'IfStatement':
      return blockHasHoistedVarBinding(statement.consequent, name) ||
        (statement.alternate !== null && blockHasHoistedVarBinding(statement.alternate, name));
    case 'ForStatement':
      return (statement.init?.type === 'VariableDeclaration' &&
        blockHasHoistedVarBinding(statement.init, name)) ||
        blockHasHoistedVarBinding(statement.body, name);
    case 'ForInStatement':
    case 'ForOfStatement':
      return (statement.left.type === 'VariableDeclaration' &&
        blockHasHoistedVarBinding(statement.left, name)) ||
        blockHasHoistedVarBinding(statement.body, name);
    case 'WhileStatement':
    case 'DoWhileStatement':
    case 'LabeledStatement':
    case 'WithStatement':
      return blockHasHoistedVarBinding(statement.body, name);
    case 'SwitchStatement':
      return statement.cases.some((switchCase) =>
        switchCase.consequent.some((child) => blockHasHoistedVarBinding(child, name))
      );
    case 'TryStatement':
      return blockHasHoistedVarBinding(statement.block, name) ||
        (statement.handler !== null && blockHasHoistedVarBinding(statement.handler.body, name)) ||
        (statement.finalizer !== null && blockHasHoistedVarBinding(statement.finalizer, name));
    default:
      return false;
  }
}

function patternBindsName(
  pattern: LintNode,
  name: string,
): boolean {
  switch (pattern.type) {
    case 'Identifier':
      return pattern.name === name;
    case 'AssignmentPattern':
      return patternBindsName(pattern.left, name);
    case 'RestElement':
      return patternBindsName(pattern.argument, name);
    case 'ArrayPattern':
      return pattern.elements.some((element) =>
        element !== null && patternBindsName(element, name)
      );
    case 'ObjectPattern':
      return pattern.properties.some((property) =>
        property.type === 'RestElement'
          ? patternBindsName(property.argument, name)
          : patternBindsName(property.value, name)
      );
    case 'TSParameterProperty':
      return patternBindsName(pattern.parameter, name);
    default:
      return false;
  }
}
