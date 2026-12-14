import type { ChangeStaging } from '../../transactions/staging/change_staging.ts';
import { TransactionalMap } from '../../transactions/staging/transactional_collections.ts';
import type { VirtualAccount } from '../../types/virtual_account.ts';

export class AccountRepository {
  readonly #accountsById: TransactionalMap<number, VirtualAccount>;

  constructor(staging: ChangeStaging) {
    this.#accountsById = new TransactionalMap(staging);
  }

  add(account: VirtualAccount): boolean {
    if (this.#accountsById.has(account.profile.id)) {
      return false;
    }
    this.#accountsById.set(account.profile.id, account);
    return true;
  }

  getById(id: number): VirtualAccount | undefined {
    return this.#accountsById.get(id);
  }
}
