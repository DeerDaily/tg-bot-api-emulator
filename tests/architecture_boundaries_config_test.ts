/**
 * Guards `.fallowrc.json` boundary configuration invariants: every repository file is classified
 * into a zone (`requireAllFiles` with empty `allowUnmatched`), every declared production zone has
 * an explicit outgoing rule (since omitted rules permit imports in Fallow), and no production zone
 * or child override may import test or documentation zones.
 */
import { assert, assertEquals } from '@std/assert';

interface FallowZone {
  readonly name: string;
  readonly patterns?: readonly string[];
  readonly autoDiscover?: readonly string[];
}

interface FallowRule {
  readonly from: string;
  readonly allow?: readonly string[];
  readonly allowTypeOnly?: readonly string[];
}

interface FallowConfig {
  readonly boundaries: {
    readonly zones: readonly FallowZone[];
    readonly rules: readonly FallowRule[];
    readonly coverage: {
      readonly requireAllFiles: boolean;
      readonly allowUnmatched?: readonly string[];
    };
  };
}

const NON_PRODUCTION_ZONES = new Set([
  'typescript-client-tests',
  'repository-tests',
  'docs-examples',
]);

Deno.test('.fallowrc.json classifies all files and forbids production imports of test or docs zones', async () => {
  const config = JSON.parse(
    await Deno.readTextFile(new URL('../.fallowrc.json', import.meta.url)),
  ) as FallowConfig;
  const { zones, rules, coverage } = config.boundaries;

  assertEquals(coverage.requireAllFiles, true, 'Expected requireAllFiles enabled');
  assertEquals(coverage.allowUnmatched ?? [], [], 'Expected no allowUnmatched boundary exemptions');

  const zoneNames = zones.map((zone) => zone.name);
  const indexOf = (name: string) => zoneNames.indexOf(name);
  assert(
    indexOf('typescript-client-tests') !== -1 &&
      indexOf('in-process-emulator') !== -1 &&
      indexOf('typescript-client') !== -1,
    'Expected typescript-client-tests, in-process-emulator, and typescript-client zones declared',
  );
  assert(
    indexOf('typescript-client-tests') < indexOf('in-process-emulator') &&
      indexOf('in-process-emulator') < indexOf('typescript-client'),
    'Expected zone order: typescript-client-tests < in-process-emulator < typescript-client',
  );
  assertEquals(
    zones.find((zone) => zone.name === 'typescript-client-tests')?.patterns,
    ['clients/typescript/**/*_test.ts', 'clients/typescript/test_support/**/*.ts'],
  );
  assertEquals(
    zones.find((zone) => zone.name === 'in-process-emulator')?.patterns,
    ['clients/typescript/in_process/**/*.ts'],
  );
  assertEquals(
    zones.find((zone) => zone.name === 'typescript-client')?.patterns,
    ['clients/typescript/**/*.ts'],
  );
  assertEquals(
    zones.find((zone) => zone.name === 'repository-tests')?.patterns,
    ['tests/**/*.ts'],
  );
  assertEquals(
    zones.find((zone) => zone.name === 'docs-examples')?.patterns,
    ['docs/**/*.ts'],
  );

  const rulesBySource = new Map(rules.map((rule) => [rule.from, rule]));
  const declaredProductionZones = zones
    .map((zone) => zone.name)
    .filter((name) => !NON_PRODUCTION_ZONES.has(name));

  // Missing source rules permit imports in Fallow, so every declared production zone must have one.
  const missingRules = declaredProductionZones.filter((name) => !rulesBySource.has(name));
  assertEquals(
    missingRules,
    [],
    `Every declared production zone in .fallowrc.json needs an explicit rule; missing: ${
      missingRules.join(', ')
    }`,
  );

  // Check both declared production zones and child overrides (e.g. repositories/*).
  const forbiddenEdges: string[] = [];
  for (const rule of rules) {
    if (NON_PRODUCTION_ZONES.has(rule.from)) {
      continue;
    }
    for (const target of [...(rule.allow ?? []), ...(rule.allowTypeOnly ?? [])]) {
      if (NON_PRODUCTION_ZONES.has(target)) {
        forbiddenEdges.push(`${rule.from} -> ${target}`);
      }
    }
  }
  assertEquals(
    forbiddenEdges,
    [],
    `Production zones must not import test or docs zones: ${forbiddenEdges.join(', ')}`,
  );
});
