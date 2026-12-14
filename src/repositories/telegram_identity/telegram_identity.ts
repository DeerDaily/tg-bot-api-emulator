import {
  MAX_SUPERGROUP_OR_CHANNEL_ID,
  MAX_TELEGRAM_USER_ID,
  MIN_SUPERGROUP_OR_CHANNEL_ID,
  MIN_TELEGRAM_USER_ID,
} from '../../protocol/telegram_identity.ts';
import type { ChangeStaging } from '../../transactions/staging/change_staging.ts';
import { TransactionalMap } from '../../transactions/staging/transactional_collections.ts';

export type TelegramIdentity =
  | {
    readonly kind: 'account';
    readonly id: number;
    readonly username?: string;
  }
  | {
    readonly kind: 'bot';
    readonly id: number;
    readonly username: string;
  }
  | {
    readonly kind: 'supergroup';
    readonly id: number;
    readonly username?: string;
  };

export type IdentityReservationInput =
  | {
    readonly kind: 'account';
    readonly username?: string;
  }
  | {
    readonly kind: 'bot';
    readonly username: string;
  }
  | {
    readonly kind: 'supergroup';
    readonly username?: string;
  };

export type IdentityReservationFailureReason =
  | 'username_taken'
  | 'identity_limit_reached';

export type IdentityReservationResult =
  | {
    readonly reserved: true;
    readonly identity: TelegramIdentity;
  }
  | {
    readonly reserved: false;
    readonly reason: IdentityReservationFailureReason;
  };

/**
 * Reserves the IDs and usernames of a session's users and supergroups. A reservation that a
 * transaction aborts frees its username and its ID, which the next reservation of its kind takes.
 */
export class TelegramIdentityRepository {
  readonly #staging: ChangeStaging;
  readonly #identitiesByNormalizedUsername: TransactionalMap<string, TelegramIdentity>;
  #nextUserId = MIN_TELEGRAM_USER_ID;
  #nextSupergroupId = MAX_SUPERGROUP_OR_CHANNEL_ID;

  /** `staging` decides how the repository's writes take part in its session's transactions. */
  constructor(staging: ChangeStaging) {
    this.#staging = staging;
    this.#identitiesByNormalizedUsername = new TransactionalMap(staging);
  }

  reserveIdentity(input: IdentityReservationInput): IdentityReservationResult {
    const normalizedUsername = input.username?.toLowerCase();
    if (
      normalizedUsername !== undefined &&
      this.#identitiesByNormalizedUsername.has(normalizedUsername)
    ) {
      return { reserved: false, reason: 'username_taken' };
    }
    const id = this.#allocateId(input.kind);
    if (id === undefined) {
      return { reserved: false, reason: 'identity_limit_reached' };
    }

    const identity: TelegramIdentity = { id, ...input };
    if (normalizedUsername !== undefined) {
      this.#identitiesByNormalizedUsername.set(normalizedUsername, identity);
    }

    return { reserved: true, identity };
  }

  getByUsername(username: string): TelegramIdentity | undefined {
    return this.#identitiesByNormalizedUsername.get(username.toLowerCase());
  }

  #allocateId(kind: TelegramIdentity['kind']): number | undefined {
    switch (kind) {
      case 'account':
      case 'bot': {
        if (this.#nextUserId > MAX_TELEGRAM_USER_ID) {
          return undefined;
        }
        const id = this.#nextUserId++;
        this.#staging.recordRevert(() => {
          this.#nextUserId = id;
        });
        return id;
      }
      case 'supergroup': {
        if (this.#nextSupergroupId < MIN_SUPERGROUP_OR_CHANNEL_ID) {
          return undefined;
        }
        const id = this.#nextSupergroupId--;
        this.#staging.recordRevert(() => {
          this.#nextSupergroupId = id;
        });
        return id;
      }
    }
  }
}
