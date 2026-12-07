import { ApiError, CliError } from '../../../lib/errors';
import {
  createEnabledGate,
  ENABLED_CACHE_TTL_MS,
  IngestionNotEnabledError,
  type EnabledGateDeps,
} from '../../../commands/ingestion/enabled-gate';

const NOW = 1_800_000_000_000;

function setup(overrides: Partial<EnabledGateDeps> = {}) {
  const deps: jest.Mocked<EnabledGateDeps> = {
    isEnabled: jest.fn().mockResolvedValue(true),
    getOrganizationId: jest.fn().mockReturnValue('org-1'),
    getCheckedAt: jest.fn().mockReturnValue(undefined),
    saveChecked: jest.fn(),
    clearChecked: jest.fn(),
    now: jest.fn().mockReturnValue(NOW),
    ...overrides,
  } as jest.Mocked<EnabledGateDeps>;
  return { deps, gate: createEnabledGate(deps) };
}

describe('ingestion enabled gate', () => {
  describe('ensureEnabled', () => {
    it('asks the API on a cache miss and remembers a yes for that organization', async () => {
      const { deps, gate } = setup();

      await gate.ensureEnabled();

      expect(deps.isEnabled).toHaveBeenCalledTimes(1);
      expect(deps.saveChecked).toHaveBeenCalledWith('org-1', NOW);
    });

    it('does not ask the API while a remembered yes is fresh', async () => {
      const { deps, gate } = setup({
        getCheckedAt: jest.fn().mockReturnValue(NOW - ENABLED_CACHE_TTL_MS + 1),
      });

      await gate.ensureEnabled();

      expect(deps.isEnabled).not.toHaveBeenCalled();
      expect(deps.saveChecked).not.toHaveBeenCalled();
    });

    it('asks again once the remembered yes has expired', async () => {
      const { deps, gate } = setup({
        getCheckedAt: jest.fn().mockReturnValue(NOW - ENABLED_CACHE_TTL_MS),
      });

      await gate.ensureEnabled();

      expect(deps.isEnabled).toHaveBeenCalledTimes(1);
      expect(deps.saveChecked).toHaveBeenCalledWith('org-1', NOW);
    });

    // A moved clock proves nothing about the present, so it must not buy a free pass.
    it('does not trust a remembered yes dated in the future', async () => {
      const { deps, gate } = setup({ getCheckedAt: jest.fn().mockReturnValue(NOW + 60_000) });

      await gate.ensureEnabled();

      expect(deps.isEnabled).toHaveBeenCalledTimes(1);
    });

    it('looks the answer up under the current organization', async () => {
      const { deps, gate } = setup({ getOrganizationId: jest.fn().mockReturnValue('org-9') });

      await gate.ensureEnabled();

      expect(deps.getCheckedAt).toHaveBeenCalledWith('org-9');
    });

    describe('when the organization is not enabled', () => {
      it('refuses with a typed error naming the plan, never "not found"', async () => {
        const { gate } = setup({ isEnabled: jest.fn().mockResolvedValue(false) });

        const err = await gate.ensureEnabled().then(
          () => undefined,
          (e: unknown) => e,
        );

        expect(err).toBeInstanceOf(IngestionNotEnabledError);
        expect(err).toBeInstanceOf(CliError);
        expect((err as Error).name).toBe('IngestionNotEnabledError');
        expect((err as Error).message).toMatch(/subscription/i);
        expect((err as CliError).exitCode).toBe(1);
      });

      // Otherwise an upgrade would not take effect until the entry expired.
      it('never stores the refusal, and drops any stale yes', async () => {
        const { deps, gate } = setup({ isEnabled: jest.fn().mockResolvedValue(false) });

        await expect(gate.ensureEnabled()).rejects.toThrow(IngestionNotEnabledError);

        expect(deps.saveChecked).not.toHaveBeenCalled();
        expect(deps.clearChecked).toHaveBeenCalled();
      });
    });

    // An outage must read as an outage. Telling a paying customer to upgrade because the
    // check failed is the worst available wrong answer.
    it('lets a failed check surface as itself, and changes nothing', async () => {
      const failure = new ApiError('Bad gateway', 502);
      const { deps, gate } = setup({ isEnabled: jest.fn().mockRejectedValue(failure) });

      await expect(gate.ensureEnabled()).rejects.toBe(failure);

      expect(deps.saveChecked).not.toHaveBeenCalled();
      expect(deps.clearChecked).not.toHaveBeenCalled();
    });

    // `BREVO_API_KEY` alone leaves no stored organization. Remembering the answer under a
    // guess could hand one account's "yes" to another.
    it('asks every time, and stores nothing, when the organization is unknown', async () => {
      const { deps, gate } = setup({ getOrganizationId: jest.fn().mockReturnValue(undefined) });

      await gate.ensureEnabled();
      await gate.ensureEnabled();

      expect(deps.isEnabled).toHaveBeenCalledTimes(2);
      expect(deps.getCheckedAt).not.toHaveBeenCalled();
      expect(deps.saveChecked).not.toHaveBeenCalled();
    });
  });

  describe('guard', () => {
    it('runs the action and returns its result after a passing check', async () => {
      const { gate } = setup();
      await expect(gate.guard(async () => 42)).resolves.toBe(42);
    });

    it('does not run the action for a not-enabled organization', async () => {
      const { gate } = setup({ isEnabled: jest.fn().mockResolvedValue(false) });
      const action = jest.fn();

      await expect(gate.guard(action)).rejects.toThrow(IngestionNotEnabledError);

      expect(action).not.toHaveBeenCalled();
    });

    describe('an action that answers 404 on a remembered yes', () => {
      const cached = { getCheckedAt: jest.fn().mockReturnValue(NOW - 1000) };
      const notFound = () => new ApiError('Resource not found', 404);

      // The ambiguity this exists for: 404 is "no such integration" *and* "plan downgraded".
      it('re-asks once, and reports the plan when it was downgraded', async () => {
        const { deps, gate } = setup({
          ...cached,
          isEnabled: jest.fn().mockResolvedValue(false),
        });

        await expect(
          gate.guard(async () => {
            throw notFound();
          }),
        ).rejects.toThrow(IngestionNotEnabledError);

        expect(deps.isEnabled).toHaveBeenCalledTimes(1);
        expect(deps.clearChecked).toHaveBeenCalled();
      });

      it('rethrows the original 404 when the organization is still enabled', async () => {
        const original = notFound();
        const { deps, gate } = setup(cached);

        await expect(
          gate.guard(async () => {
            throw original;
          }),
        ).rejects.toBe(original);

        expect(deps.isEnabled).toHaveBeenCalledTimes(1);
        expect(deps.clearChecked).not.toHaveBeenCalled();
      });

      it('rethrows the original 404 when the re-check itself fails', async () => {
        const original = notFound();
        const { deps, gate } = setup({
          ...cached,
          isEnabled: jest.fn().mockRejectedValue(new ApiError('Bad gateway', 502)),
        });

        await expect(
          gate.guard(async () => {
            throw original;
          }),
        ).rejects.toBe(original);

        expect(deps.clearChecked).not.toHaveBeenCalled();
      });
    });

    // The answer is seconds old; asking again would only add a round trip to a real 404.
    it('does not re-ask after a check it just made itself', async () => {
      const original = new ApiError('Resource not found', 404);
      const { deps, gate } = setup(); // cache miss → live check

      await expect(
        gate.guard(async () => {
          throw original;
        }),
      ).rejects.toBe(original);

      expect(deps.isEnabled).toHaveBeenCalledTimes(1);
    });

    it.each([400, 403, 409, 500])('does not re-ask for a %s', async (status) => {
      const original = new ApiError('nope', status);
      const { deps, gate } = setup({ getCheckedAt: jest.fn().mockReturnValue(NOW - 1000) });

      await expect(
        gate.guard(async () => {
          throw original;
        }),
      ).rejects.toBe(original);

      expect(deps.isEnabled).not.toHaveBeenCalled();
    });

    it('does not re-ask for an error that is not an API error', async () => {
      const original = new Error('boom');
      const { deps, gate } = setup({ getCheckedAt: jest.fn().mockReturnValue(NOW - 1000) });

      await expect(
        gate.guard(async () => {
          throw original;
        }),
      ).rejects.toBe(original);

      expect(deps.isEnabled).not.toHaveBeenCalled();
    });
  });
});
