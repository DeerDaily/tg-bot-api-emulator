import { assertEquals } from '@std/assert';

import {
  discoverControlOperationContracts,
  extractControlRefusalReasons,
} from '../../tests/support/control_contract_consistency/discover_contracts.ts';
import { CONTROL_REFUSAL_REASONS } from './control_refusal_reasons.ts';

Deno.test('The client knows exactly the refusal reasons declared by the control contracts', async () => {
  const contracts = await discoverControlOperationContracts();
  const expectedReasons = extractControlRefusalReasons(contracts);

  assertEquals(
    [...CONTROL_REFUSAL_REASONS],
    [...expectedReasons],
    'Expected CONTROL_REFUSAL_REASONS to match the sorted refusal reasons declared in src/api/contracts/*.ts',
  );
});
