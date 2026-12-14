import { assertEquals, assertStrictEquals } from '@std/assert';

import { AccountRepository } from '../src/repositories/account/account.ts';
import type { VirtualAccount } from '../src/types/virtual_account.ts';
import { createTestChangeJournal } from './support/unprojected_transactions.ts';

Deno.test('AccountRepository adds and retrieves an account without overwriting its ID', () => {
  const accounts = new AccountRepository(createTestChangeJournal());
  const account: VirtualAccount = {
    profile: {
      id: 1,
      is_bot: false,
      first_name: 'Ada',
    },
    hasPrivateForwards: false,
  };
  const conflictingAccount: VirtualAccount = {
    profile: {
      id: 1,
      is_bot: false,
      first_name: 'Grace',
    },
    hasPrivateForwards: true,
  };

  assertEquals(accounts.add(account), true, 'Expected the account to be added');
  assertStrictEquals(
    accounts.getById(account.profile.id),
    account,
    'Expected ID lookup to return the added account',
  );
  assertEquals(
    accounts.add(conflictingAccount),
    false,
    'Expected a duplicate account ID to be refused',
  );
  const stored = accounts.getById(account.profile.id);
  assertStrictEquals(
    stored,
    account,
    'Expected a duplicate account ID not to replace the stored account',
  );
  assertEquals(
    stored,
    {
      profile: {
        id: 1,
        is_bot: false,
        first_name: 'Ada',
      },
      hasPrivateForwards: false,
    },
    'Expected the stored account fields to remain untouched',
  );
});
