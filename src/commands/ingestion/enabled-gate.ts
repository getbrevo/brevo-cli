import { ApiError, CliError } from '../../lib/errors';
import { messages } from '../../lang/en';

/**
 * The organization-enabled check every `brevo ingestion` command starts with.
 *
 * Ingestion is entitled per organization by subscription level; an organization that is
 * not entitled gets a 404 from `GET /enabled` and nothing else. Asking on every command
 * would double the round trips of a command that is mostly one call, so a *positive*
 * answer is remembered for {@link ENABLED_CACHE_TTL_MS}. Three rules keep that cache from
 * being wrong in a way the user would notice:
 *
 * - Only a "yes" is stored. A refusal is never cached, so an organization that upgrades is
 *   unblocked on its next run instead of after a timeout.
 * - The remembered answer names its organization, so logging in as someone else misses.
 * - A plan can also be *downgraded* while a "yes" is still warm. The first 404 an action
 *   returns is therefore not trusted at face value — it means "not found" for an integration
 *   and "not entitled" for the feature, and the status code cannot tell the two apart — so
 *   {@link EnabledGate.guard} re-asks the API once, bypassing the cache, before deciding.
 *
 * Dependencies are injected so every branch is testable without a network or a credentials
 * file; `./runtime.ts` wires the real ones.
 */

/** How long a positive answer is trusted. A stale "yes" costs one re-check, no more. */
export const ENABLED_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** The cache key this feature uses in `config.ts`'s entitlement store. */
export const ENTITLEMENT_FEATURE = 'ingestion';

/**
 * The organization's plan does not include ingestion.
 *
 * A distinct class, not a bare `CliError`, so a script reading `--json` can match
 * `error.name` without parsing prose. Exit code 1 — the same as the CLI's other
 * "not enabled for this account" refusals, which are 403s.
 */
export class IngestionNotEnabledError extends CliError {
  constructor() {
    super(messages.INGESTION_NOT_ENABLED);
    this.name = 'IngestionNotEnabledError';
  }
}

export interface EnabledGateDeps {
  /** A live `GET /enabled`. Resolves false on the API's 404; rejects on anything else. */
  isEnabled: () => Promise<boolean>;
  /** The authenticated organization, if the CLI knows it. */
  getOrganizationId: () => string | undefined;
  getCheckedAt: (organizationId: string) => number | undefined;
  saveChecked: (organizationId: string, checkedAt: number) => void;
  clearChecked: () => void;
  now: () => number;
}

export interface EnabledGate {
  /** Resolves when the organization may use ingestion; throws {@link IngestionNotEnabledError} when not. */
  ensureEnabled: () => Promise<void>;
  /** Run an ingestion action behind the check, re-verifying on an ambiguous 404. */
  guard: <T>(action: () => Promise<T>) => Promise<T>;
}

export function createEnabledGate(deps: EnabledGateDeps): EnabledGate {
  /**
   * Returns true if this call had to ask the API (so its answer is fresh), false if it
   * trusted the cache. `guard` uses that to skip a pointless second ask.
   */
  async function check(): Promise<boolean> {
    const organizationId = deps.getOrganizationId();
    if (organizationId) {
      const checkedAt = deps.getCheckedAt(organizationId);
      const now = deps.now();
      // A timestamp in the future means the clock moved; it proves nothing about now.
      if (checkedAt !== undefined && checkedAt <= now && now - checkedAt < ENABLED_CACHE_TTL_MS) {
        return false;
      }
    }

    if (!(await deps.isEnabled())) {
      deps.clearChecked();
      throw new IngestionNotEnabledError();
    }
    // Without a stored organization (an API key supplied only through the environment)
    // there is nothing to key the answer on, so it is asked every time rather than
    // remembered under a guess.
    if (organizationId) deps.saveChecked(organizationId, deps.now());
    return true;
  }

  return {
    async ensureEnabled(): Promise<void> {
      await check();
    },

    async guard<T>(action: () => Promise<T>): Promise<T> {
      const askedLive = await check();
      try {
        return await action();
      } catch (err) {
        if (askedLive || !(err instanceof ApiError) || err.statusCode !== 404) throw err;

        // Ambiguous 404 on a trusted-but-possibly-stale "yes": ask for real.
        let stillEnabled: boolean;
        try {
          stillEnabled = await deps.isEnabled();
        } catch {
          // The re-check itself failed. The action's own error is the more useful one.
          throw err;
        }
        if (!stillEnabled) {
          deps.clearChecked();
          throw new IngestionNotEnabledError();
        }
        throw err;
      }
    },
  };
}
