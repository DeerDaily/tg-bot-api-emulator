import { assertEquals } from '@std/assert';

import {
  discoverControlOperationContracts,
  extractControlRefusalReasons,
} from '../../tests/support/control_contract_consistency/discover_contracts.ts';
import { renderControlRefusalReasonsModule } from '../../tests/support/control_contract_consistency/generate_control_refusal_reasons.ts';
import { CONTROL_REFUSAL_REASONS } from './control_refusal_reasons.ts';

const GENERATED_MODULE_URL = new URL('./control_refusal_reasons.ts', import.meta.url);

Deno.test('The client refusal reasons module is up to date with the control contracts', async () => {
  const contracts = await discoverControlOperationContracts();
  const expectedReasons = extractControlRefusalReasons(contracts);
  const actualContent = await Deno.readTextFile(GENERATED_MODULE_URL);
  const expectedContent = renderControlRefusalReasonsModule(expectedReasons);

  assertEquals(
    [...CONTROL_REFUSAL_REASONS],
    [...expectedReasons],
    'CONTROL_REFUSAL_REASONS is stale. Run `deno task generate:refusal-reasons` to regenerate clients/typescript/control_refusal_reasons.ts from src/api/contracts/*.ts.',
  );
  assertEquals(
    actualContent,
    expectedContent,
    'clients/typescript/control_refusal_reasons.ts is out of sync with the generator. Run `deno task generate:refusal-reasons`.',
  );
});
