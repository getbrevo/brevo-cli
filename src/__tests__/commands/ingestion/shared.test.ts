import { confirmDelete, parseLimit, parseSyncId } from '../../../commands/ingestion/shared';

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
});
