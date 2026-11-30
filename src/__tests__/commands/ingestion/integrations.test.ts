import {
  deleteIntegrationCommand,
  getIntegrationCommand,
  listIntegrationsCommand,
} from '../../../commands/ingestion/integrations';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    listIntegrations: jest.fn(),
    getIntegration: jest.fn(),
    getConnectorSpec: jest.fn(),
    deleteIntegration: jest.fn(),
  },
  ingestionGate: {
    ensureEnabled: jest.fn(),
    guard: jest.fn((action: () => Promise<unknown>) => action()),
  },
}));
jest.mock('../../../commands/ingestion/prompter', () => ({
  inquirerPrompter: { select: jest.fn(), confirm: jest.fn() },
}));

import { inquirerPrompter } from '../../../commands/ingestion/prompter';
import { ingestionGate, ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

// A spec with one secret field. Values are placeholders, not real credentials.
const SPEC = {
  type: 'object',
  required: ['host'],
  properties: {
    host: { type: 'string', title: 'Host' },
    password: { type: 'string', title: 'Password', airbyte_secret: true },
  },
};

const INTEGRATION = {
  id: 'int-001',
  name: 'Orders DB',
  workspace_id: 'ws-1',
  connector_id: 'conn-001',
  configuration: {
    host: 'db.example.com',
    password: 'PLACEHOLDER-SECRET',
    api_token: 'PLACEHOLDER-TOKEN',
  },
  created_at: '2026-11-01T10:00:00Z',
  updated_at: '2026-11-02T10:00:00Z',
};

describe('ingestion/integrations', () => {
  let stdoutSpy: jest.SpyInstance;
  const originalIsTTY = process.stdin.isTTY;
  const setTTY = (value: boolean) =>
    Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    setTTY(false);
    svc.listIntegrations.mockResolvedValue([INTEGRATION]);
    svc.getIntegration.mockResolvedValue(INTEGRATION);
    svc.getConnectorSpec.mockResolvedValue(SPEC);
    svc.deleteIntegration.mockResolvedValue(undefined);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    setTTY(originalIsTTY as boolean);
  });

  describe('list', () => {
    it('shows each integration and the total, with no configuration', async () => {
      await listIntegrationsCommand({});

      const text = output();
      expect(text).toContain('Orders DB');
      expect(text).toContain('int-001');
      expect(text).toContain('conn-001');
      expect(text).toContain('1 integration');
      expect(text).not.toContain('db.example.com');
    });

    it('drops the configuration from --json', async () => {
      await listIntegrationsCommand({ json: true });

      const parsed = JSON.parse(output());
      expect(parsed.integrations[0]).not.toHaveProperty('configuration');
      expect(parsed.integrations[0]).toMatchObject({ id: 'int-001', name: 'Orders DB' });
      expect(output()).not.toContain('PLACEHOLDER');
    });

    it('points at connect when there are none', async () => {
      svc.listIntegrations.mockResolvedValue([]);

      await listIntegrationsCommand({});

      expect(output()).toContain('brevo ingestion connect');
    });
  });

  describe('get', () => {
    it('masks secret and unrecognised values in the terminal output', async () => {
      await getIntegrationCommand({ integration: 'int-001' });

      const text = output();
      expect(text).toContain('db.example.com');
      expect(text).toContain('********');
      expect(text).not.toContain('PLACEHOLDER-SECRET');
      expect(text).not.toContain('PLACEHOLDER-TOKEN');
    });

    it('masks the same values in --json', async () => {
      await getIntegrationCommand({ integration: 'int-001', json: true });

      const text = output();
      expect(JSON.parse(text).configuration).toEqual({
        host: 'db.example.com',
        password: '********',
        api_token: '********',
      });
      expect(text).not.toContain('PLACEHOLDER');
    });

    it('prints nothing unmasked when the connector spec cannot be read', async () => {
      svc.getConnectorSpec.mockRejectedValue(new Error('spec unavailable'));

      await expect(getIntegrationCommand({ integration: 'int-001' })).rejects.toThrow(
        'spec unavailable',
      );
      expect(output()).not.toContain('db.example.com');
      expect(output()).not.toContain('PLACEHOLDER');
    });

    it('turns a 404 into a message naming the ID', async () => {
      svc.getIntegration.mockRejectedValue(new ApiError('not found', 404));

      await expect(getIntegrationCommand({ integration: 'int-999' })).rejects.toThrow(
        /No integration has the ID "int-999"/,
      );
    });

    it('requires --integration without a terminal, and under --json', async () => {
      await expect(getIntegrationCommand({})).rejects.toThrow('--integration is required');
      setTTY(true);
      await expect(getIntegrationCommand({ json: true })).rejects.toThrow(
        '--integration is required',
      );
      expect(svc.listIntegrations).not.toHaveBeenCalled();
    });

    it('words its two fetches differently, so a log does not repeat one line', async () => {
      const stderrSpy = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
      try {
        await getIntegrationCommand({ integration: 'int-001' });

        const lines = stderrSpy.mock.calls.map((call) => String(call[0]).trim());
        expect(lines).toContain('Fetching the integration...');
        expect(lines).toContain('Loading the connector configuration...');
        expect(lines.filter((line) => line === 'Fetching the integration...')).toHaveLength(1);
      } finally {
        stderrSpy.mockRestore();
      }
    });

    it('offers a picker in a terminal', async () => {
      setTTY(true);
      (inquirerPrompter.select as jest.Mock).mockResolvedValue('int-001');

      await getIntegrationCommand({});

      expect(svc.getIntegration).toHaveBeenCalledWith('int-001');
    });
  });
  describe('delete', () => {
    it('requires --integration: a picker is a poor way to choose what to destroy', async () => {
      setTTY(true);

      await expect(deleteIntegrationCommand({ force: true })).rejects.toThrow(
        '--integration is required',
      );
      expect(inquirerPrompter.select).not.toHaveBeenCalled();
      expect(svc.deleteIntegration).not.toHaveBeenCalled();
    });

    it('refuses without --force when there is no terminal, and deletes nothing', async () => {
      await expect(deleteIntegrationCommand({ integration: 'int-001' })).rejects.toThrow(/--force/);
      expect(svc.deleteIntegration).not.toHaveBeenCalled();
    });

    it('checks entitlement before asking anything', async () => {
      (ingestionGate.ensureEnabled as jest.Mock).mockRejectedValueOnce(new Error('not enabled'));

      await expect(
        deleteIntegrationCommand({ integration: 'int-001', force: true }),
      ).rejects.toThrow('not enabled');
      expect(svc.deleteIntegration).not.toHaveBeenCalled();
    });

    it('deletes under --force and reports it', async () => {
      await deleteIntegrationCommand({ integration: 'int-001', force: true });

      expect(svc.deleteIntegration).toHaveBeenCalledWith('int-001');
      expect(output()).toContain('Deleted integration int-001');
      expect(output()).toContain('every source under it');
    });

    it('reports the deletion as JSON under --force --json', async () => {
      await deleteIntegrationCommand({ integration: 'int-001', force: true, json: true });

      expect(JSON.parse(output())).toEqual({ deleted: true, integration_id: 'int-001' });
    });

    it('does nothing when the question is answered no', async () => {
      setTTY(true);
      (inquirerPrompter.confirm as jest.Mock).mockResolvedValue(false);

      await deleteIntegrationCommand({ integration: 'int-001' });

      expect(svc.deleteIntegration).not.toHaveBeenCalled();
    });

    it('turns a 404 into a message naming the ID', async () => {
      svc.deleteIntegration.mockRejectedValue(new ApiError('not found', 404));

      await expect(
        deleteIntegrationCommand({ integration: 'int-999', force: true }),
      ).rejects.toThrow(/No integration has the ID "int-999"/);
    });
  });
});
