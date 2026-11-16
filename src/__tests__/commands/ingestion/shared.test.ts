import {
  confirmDelete,
  orBusy,
  orInvalid,
  parseLimit,
  parseSyncId,
} from '../../../commands/ingestion/shared';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));
jest.mock('../../../commands/ingestion/prompter', () => ({
  inquirerPrompter: { confirm: jest.fn() },
}));

import { inquirerPrompter } from '../../../commands/ingestion/prompter';

describe('ingestion/shared', () => {
  describe('parseSyncId', () => {
    it('accepts a positive whole number', () => {
      expect(parseSyncId('12345')).toBe(12345);
      expect(parseSyncId(' 7 ')).toBe(7);
    });

    it('asks for the flag when it is missing or blank', () => {
      expect(() => parseSyncId(undefined)).toThrow('--sync is required');
      expect(() => parseSyncId('  ')).toThrow('--sync is required');
    });

    // A UUID is what every other ingestion ID looks like, so it is the likely mistake.
    it.each([
      '4f1b8b9c-fa2c-4fc2-b041-e3bde27a0cb1',
      '12.5',
      '-3',
      '0',
      '1e3',
      '99999999999999999999',
    ])('rejects %s, naming what a sync ID is', (value) => {
      expect(() => parseSyncId(value)).toThrow(/numeric ID of a sync job/);
    });
  });

  describe('parseLimit', () => {
    it('defaults to a page of 20', () => {
      expect(parseLimit(undefined)).toBe(20);
    });

    it('accepts 1 through 1000', () => {
      expect(parseLimit('1')).toBe(1);
      expect(parseLimit('1000')).toBe(1000);
    });

    it.each(['0', '1001', '-1', 'ten', '2.5', ''])('rejects %p', (value) => {
      expect(() => parseLimit(value)).toThrow('--limit must be a whole number between 1 and 1000');
    });
  });

  describe('confirmDelete', () => {
    const originalIsTTY = process.stdin.isTTY;
    let stdoutSpy: jest.SpyInstance;
    const setTTY = (value: boolean) =>
      Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
    const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

    beforeEach(() => {
      jest.clearAllMocks();
      stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
      setTTY(false);
    });

    afterEach(() => {
      stdoutSpy.mockRestore();
      setTTY(originalIsTTY as boolean);
    });

    it('goes ahead under --force without asking, and says what it will do', async () => {
      setTTY(true);

      await expect(confirmDelete('source x', 'This deletes it.', { force: true })).resolves.toBe(
        true,
      );
      expect(inquirerPrompter.confirm).not.toHaveBeenCalled();
      expect(output()).toContain('This deletes it.');
    });

    it('prints nothing of its own under --force --json', async () => {
      await confirmDelete('source x', 'This deletes it.', { force: true, json: true });

      expect(output()).toBe('');
    });

    it('refuses without a terminal, naming --force', async () => {
      await expect(confirmDelete('source x', 'c', {})).rejects.toThrow(/--force/);
      expect(inquirerPrompter.confirm).not.toHaveBeenCalled();
    });

    it('refuses under --json even with a terminal, since --json never prompts', async () => {
      setTTY(true);

      await expect(confirmDelete('source x', 'c', { json: true })).rejects.toThrow(/--force/);
      expect(inquirerPrompter.confirm).not.toHaveBeenCalled();
    });

    it('asks in a terminal, defaulting to no, and follows the answer', async () => {
      setTTY(true);
      (inquirerPrompter.confirm as jest.Mock).mockResolvedValueOnce(true);
      await expect(confirmDelete('source x', 'c', {})).resolves.toBe(true);
      expect(inquirerPrompter.confirm).toHaveBeenCalledWith(
        expect.objectContaining({ default: false }),
      );

      (inquirerPrompter.confirm as jest.Mock).mockResolvedValueOnce(false);
      await expect(confirmDelete('source x', 'c', {})).resolves.toBe(false);
      expect(output()).toContain('Nothing was deleted');
    });
  });
  describe('orInvalid', () => {
    const invalid = (errors: unknown[], status = 422) =>
      new ApiError('source spec validation error', status, undefined, undefined, {
        error: 'validation_error',
        details: { errors },
      });

    it('shows the reasons the server lists, one per line', async () => {
      const failure = invalid([
        { reason: 'source-spec-required-attribute', details: { missingAttributeIds: ['email'] } },
        { reason: 'source-spec-unknown-mapped-field-name', message: 'unknown mapped field name' },
      ]);

      await expect(
        orInvalid(() => Promise.reject(failure), 'source specification'),
      ).rejects.toThrow(
        /The source specification is not valid:\n {2}- source-spec-required-attribute \{"missingAttributeIds":\["email"\]\}\n {2}- source-spec-unknown-mapped-field-name: unknown mapped field name/,
      );
    });

    it('works for a 400 too', async () => {
      const failure = invalid([{ reason: 'bad-type' }], 400);

      await expect(orInvalid(() => Promise.reject(failure), 'attribute type')).rejects.toThrow(
        /The attribute type is not valid:\n {2}- bad-type/,
      );
    });

    it('caps a long list and says how many more there are', async () => {
      const failure = invalid(Array.from({ length: 25 }, (_, i) => ({ reason: `reason-${i}` })));

      const error = await orInvalid(() => Promise.reject(failure), 'x').catch((e: Error) => e);

      expect((error as Error).message).toContain('reason-19');
      expect((error as Error).message).not.toContain('reason-20');
      expect((error as Error).message).toContain('... and 5 more');
    });

    it('strips terminal control sequences from the server wording', async () => {
      const failure = invalid([{ reason: 'r', message: 'evil\u001b[31mred' }]);

      const error = await orInvalid(() => Promise.reject(failure), 'x').catch((e: Error) => e);

      expect((error as Error).message).not.toContain('\u001b[31m');
    });

    it('lets a failure without a list through unchanged', async () => {
      const failure = new ApiError('data source is unreachable', 422, undefined, undefined, {
        error: 'validation_error',
      });

      await expect(orInvalid(() => Promise.reject(failure), 'x')).rejects.toBe(failure);
    });

    it('lets other statuses and other errors through unchanged', async () => {
      const serverError = invalid([{ reason: 'r' }], 500);
      const plain = new Error('boom');

      await expect(orInvalid(() => Promise.reject(serverError), 'x')).rejects.toBe(serverError);
      await expect(orInvalid(() => Promise.reject(plain), 'x')).rejects.toBe(plain);
    });

    it('returns the result when nothing fails', async () => {
      await expect(orInvalid(() => Promise.resolve('ok'), 'x')).resolves.toBe('ok');
    });
  });

  describe('orBusy', () => {
    it('words a change already in progress for the command, matched on the stable code', async () => {
      const busy = new ApiError('whatever the server says', 409, undefined, undefined, {
        error: 'resource_change_in_progress',
      });

      await expect(
        orBusy(
          () => Promise.reject(busy),
          () => 'try later',
        ),
      ).rejects.toThrow('try later');
    });

    it('lets any other 409 through unchanged', async () => {
      const other = new ApiError('conflict', 409, undefined, undefined, {
        error: 'conflict_error',
      });

      await expect(
        orBusy(
          () => Promise.reject(other),
          () => 'try later',
        ),
      ).rejects.toBe(other);
    });
  });
});
