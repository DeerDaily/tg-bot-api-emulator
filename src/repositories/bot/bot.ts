import type { ChangeStaging } from '../../transactions/staging/change_staging.ts';
import { TransactionalMap } from '../../transactions/staging/transactional_collections.ts';
import type { VirtualBot } from '../../types/virtual_bot.ts';

export class BotRepository {
  readonly #botsById: TransactionalMap<number, VirtualBot>;
  readonly #botsByToken: TransactionalMap<string, VirtualBot>;

  constructor(staging: ChangeStaging) {
    this.#botsById = new TransactionalMap(staging);
    this.#botsByToken = new TransactionalMap(staging);
  }

  add(bot: VirtualBot): boolean {
    if (this.#botsById.has(bot.profile.id) || this.#botsByToken.has(bot.token)) {
      return false;
    }
    this.#botsById.set(bot.profile.id, bot);
    this.#botsByToken.set(bot.token, bot);
    return true;
  }

  getById(id: number): VirtualBot | undefined {
    return this.#botsById.get(id);
  }

  getByToken(token: string): VirtualBot | undefined {
    return this.#botsByToken.get(token);
  }
}
