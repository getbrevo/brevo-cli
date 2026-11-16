import {
  deleteSourceCommand,
  getSourceCommand,
  listSourcesCommand,
} from '../../../commands/ingestion/sources';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    listSources: jest.fn(),
    getSource: jest.fn(),
    deleteSource: jest.fn(),
  },
  ingestionGate: {
    ensureEnabled: jest.fn(),
    guard: jest.fn((action: () => Promise<unknown>) => action()),
  },
}));
jest.mock('../../../commands/ingestion/prompter', () => ({
  inquirerPrompter: { confirm: jest.fn() },
}));

import { inquirerPrompter } from '../../../commands/ingestion/prompter';
import { ingestionGate, ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

const SOURCE_ITEM = {
  id: 'src-1',
  name: 'Customer Contacts',
  latest_sync_job_status: 'failed',
  latest_sync_job_created_at: '2026-11-01T10:00:00Z',
  latest_sync_job_failure_reason: 'cursor field missing',
  target_object_type: 'contact',
  target_object_domain: 'contacts',
  sync_frequency: 'daily',
};

const SOURCE = {
  id: 'src-1',
  organization_id: 1,
  integration_id: 'int-1',
  specification: {
    name: 'Customer Contacts',
    target_object_type: 'contact',
    target_object_domain: 'contacts',
    stream_name: 'customers',
    sync_frequency: 'daily',
    mapping: [{ source_field: 'email', type: 'Attribute', attribute: { attribute_id: 'email' } }],
  },
};

describe('ingestion/sources', () => {
  let stdoutSpy: jest.SpyInstance;
  const originalIsTTY = process.stdin.isTTY;
  const setTTY = (value: boolean) =>
    Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    setTTY(false);
    svc.listSources.mockResolvedValue([SOURCE_ITEM] as never);
    svc.getSource.mockResolvedValue(SOURCE as never);
    svc.deleteSource.mockResolvedValue(undefined);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    setTTY(originalIsTTY as boolean);
  });

  describe('list', () => {
    it('requires --integration', async () => {
      await expect(listSourcesCommand({})).rejects.toThrow('--integration is required');
      expect(svc.listSources).not.toHaveBeenCalled();
    });

    it('shows target, frequency, the last sync and why it failed', async () => {
      await listSourcesCommand({ integration: 'int-1' });

      const text = output();
      expect(text).toContain('Customer Contacts');
      expect(text).toContain('contacts.contact');
      expect(text).toContain('daily');
      expect(text).toContain('failed');
      expect(text).toContain('cursor field missing');
      expect(text).toContain('1 source');
    });

    it('asks for failure details only under --failures', async () => {
      await listSourcesCommand({ integration: 'int-1', failures: true, json: true });

      expect(svc.listSources).toHaveBeenCalledWith('int-1', { withFailureDetails: true });
      expect(JSON.parse(output())).toEqual({ sources: [SOURCE_ITEM] });
    });

    it('says so when there are none', async () => {
      svc.listSources.mockResolvedValue([]);

      await listSourcesCommand({ integration: 'int-1' });

      expect(output()).toContain('no sources yet');
    });

    it('turns a 404 into a message naming the integration', async () => {
      svc.listSources.mockRejectedValue(new ApiError('not found', 404));

      await expect(listSourcesCommand({ integration: 'int-9' })).rejects.toThrow(
        /No integration has the ID "int-9"/,
      );
    });
  });

  describe('get', () => {
    it('requires both IDs', async () => {
      await expect(getSourceCommand({ source: 'src-1' })).rejects.toThrow(
        '--integration is required',
      );
      await expect(getSourceCommand({ integration: 'int-1' })).rejects.toThrow(
        '--source is required',
      );
    });

    it('prints the specification whole, mapping included', async () => {
      await getSourceCommand({ integration: 'int-1', source: 'src-1' });

      const text = output();
      expect(text).toContain('customers');
      expect(text).toContain('"attribute_id": "email"');
    });

    it('prints the source exactly as served under --json', async () => {
      await getSourceCommand({ integration: 'int-1', source: 'src-1', json: true });

      expect(JSON.parse(output())).toEqual(SOURCE);
    });

    it('turns a 404 into a message naming the source', async () => {
      svc.getSource.mockRejectedValue(new ApiError('not found', 404));

      await expect(getSourceCommand({ integration: 'int-1', source: 'src-9' })).rejects.toThrow(
        /No source has the ID "src-9"/,
      );
    });
  });

  describe('delete', () => {
    const base = { integration: 'int-1', source: 'src-1' };

    it('refuses without --force when there is no terminal, and deletes nothing', async () => {
      await expect(deleteSourceCommand(base)).rejects.toThrow(/--force/);
      expect(svc.deleteSource).not.toHaveBeenCalled();
    });

    it('checks entitlement before asking anything', async () => {
      (ingestionGate.ensureEnabled as jest.Mock).mockRejectedValueOnce(new Error('not enabled'));

      await expect(deleteSourceCommand({ ...base, force: true })).rejects.toThrow('not enabled');
      expect(svc.deleteSource).not.toHaveBeenCalled();
    });

    it('deletes under --force and reports it', async () => {
      await deleteSourceCommand({ ...base, force: true });

      expect(svc.deleteSource).toHaveBeenCalledWith('int-1', 'src-1');
      expect(output()).toContain('Deleted source src-1');
    });

    it('reports the deletion as JSON under --force --json', async () => {
      await deleteSourceCommand({ ...base, force: true, json: true });

      expect(JSON.parse(output())).toEqual({
        deleted: true,
        integration_id: 'int-1',
        source_id: 'src-1',
      });
    });

    it('does nothing when the question is answered no', async () => {
      setTTY(true);
      (inquirerPrompter.confirm as jest.Mock).mockResolvedValue(false);

      await deleteSourceCommand(base);

      expect(svc.deleteSource).not.toHaveBeenCalled();
    });

    it('deletes when the question is answered yes', async () => {
      setTTY(true);
      (inquirerPrompter.confirm as jest.Mock).mockResolvedValue(true);

      await deleteSourceCommand(base);

      expect(svc.deleteSource).toHaveBeenCalledWith('int-1', 'src-1');
    });

    it('turns a 404 into a message naming the source', async () => {
      svc.deleteSource.mockRejectedValue(new ApiError('not found', 404));

      await expect(deleteSourceCommand({ ...base, force: true })).rejects.toThrow(
        /No source has the ID "src-1"/,
      );
    });
  });
});
