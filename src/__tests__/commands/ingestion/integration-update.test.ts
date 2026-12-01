import {
  testIntegrationCommand,
  updateIntegrationCommand,
} from '../../../commands/ingestion/integration-update';
import { ApiError } from '../../../lib/errors';
import { databaseSpec } from '../../lib/connector-form/fixtures';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    getIntegration: jest.fn(),
    getConnectorSpec: jest.fn(),
    testIntegrationUpdate: jest.fn(),
    updateIntegration: jest.fn(),
  },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

// The real input gathering, fed from memory instead of the process, the filesystem and stdin.
jest.mock('../../../commands/ingestion/headless', () => ({
  ...jest.requireActual('../../../commands/ingestion/headless'),
  processHeadlessDeps: jest.fn(),
}));

import { processHeadlessDeps } from '../../../commands/ingestion/headless';
import { ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

// The server returns secrets masked.
const MASK = '**********';
const INTEGRATION = {
  id: 'int-1',
  name: 'Orders DB',
  workspace_id: 'ws-1',
  connector_id: 'conn-1',
  configuration: {
    host: 'old.example.com',
    port: 5432,
    database: 'analytics',
    username: 'etl_user',
    password: MASK,
    ssl_mode: { mode: 'disable' },
    tunnel_method: { tunnel_method: 'NO_TUNNEL' },
  },
};

const api = (status: number, body: Record<string, unknown> = {}) =>
  new ApiError('server message', status, undefined, undefined, body);

describe('ingestion/integration-update', () => {
  let stdoutSpy: jest.SpyInstance;
  let env: NodeJS.ProcessEnv;
  let stdin: string;
  let files: Record<string, string>;
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    env = {};
    stdin = '';
    files = {};
    (processHeadlessDeps as jest.Mock).mockImplementation(() => ({
      env,
      stdinIsTTY: false,
      readStdin: async () => stdin,
      readFile: (path: string) => {
        if (!(path in files)) throw new Error('ENOENT');
        return files[path];
      },
      fileMode: () => 0o600,
    }));
    svc.getIntegration.mockResolvedValue(INTEGRATION as never);
    svc.getConnectorSpec.mockResolvedValue(databaseSpec as never);
    svc.testIntegrationUpdate.mockResolvedValue({ status: 'succeeded' });
    svc.updateIntegration.mockResolvedValue(undefined);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  describe('update', () => {
    it('requires --integration before asking the API anything', async () => {
      await expect(updateIntegrationCommand({ name: 'x' })).rejects.toThrow(
        '--integration is required',
      );
      expect(svc.getIntegration).not.toHaveBeenCalled();
    });

    it('refuses a change that changes nothing, and tests and saves nothing', async () => {
      await expect(updateIntegrationCommand({ integration: 'int-1' })).rejects.toThrow(
        'There is nothing to change',
      );
      expect(svc.testIntegrationUpdate).not.toHaveBeenCalled();
      expect(svc.updateIntegration).not.toHaveBeenCalled();
    });

    // What the server returns for a secret is not the secret: a save that sends it back can
    // store it as the new value. The test call accepts it; the save must not carry it.
    const { password: _returned, ...WITHOUT_PASSWORD } = INTEGRATION.configuration;

    it('renames an integration, leaving its configuration and its secret as they are', async () => {
      await updateIntegrationCommand({ integration: 'int-1', name: ' Shop DB ', json: true });

      expect(svc.testIntegrationUpdate).toHaveBeenCalledWith(
        'int-1',
        'Shop DB',
        INTEGRATION.configuration,
      );
      expect(svc.updateIntegration).toHaveBeenCalledWith('int-1', 'Shop DB', WITHOUT_PASSWORD);
      expect(JSON.parse(output())).toEqual({
        updated: true,
        integration_id: 'int-1',
        name: 'Shop DB',
        changed: ['name'],
      });
    });

    it('changes one field, tests with the secret as returned, and saves without it', async () => {
      await updateIntegrationCommand({
        integration: 'int-1',
        field: ['host=new.example.com'],
        json: true,
      });

      const tested = { ...INTEGRATION.configuration, host: 'new.example.com' };
      const saved = { ...WITHOUT_PASSWORD, host: 'new.example.com' };
      expect(svc.testIntegrationUpdate).toHaveBeenCalledWith('int-1', 'Orders DB', tested);
      expect(svc.updateIntegration).toHaveBeenCalledWith('int-1', 'Orders DB', saved);
    });

    it('saves a secret the change supplies, and leaves out the ones it does not', async () => {
      stdin = JSON.stringify({ password: 'a-new-password' });

      await updateIntegrationCommand({ integration: 'int-1', secretsStdin: true, json: true });

      const [, , saved] = svc.updateIntegration.mock.calls[0]!;
      expect(saved).toEqual({ ...WITHOUT_PASSWORD, password: 'a-new-password' });
      expect(JSON.stringify(saved)).not.toContain(MASK);
    });

    // A bad host or secret would break an integration that was working.
    it('tests the new configuration first and saves nothing if it does not connect', async () => {
      svc.testIntegrationUpdate.mockResolvedValue({
        status: 'failed',
        message: 'could not resolve host',
      });

      await expect(
        updateIntegrationCommand({ integration: 'int-1', field: ['host=nope.example.com'] }),
      ).rejects.toThrow(/nothing was changed[\s\S]*could not resolve host/);
      expect(svc.updateIntegration).not.toHaveBeenCalled();
    });

    it('replaces a secret supplied on stdin, and prints its name but never its value', async () => {
      stdin = JSON.stringify({ password: 'NEW-SECRET-PLACEHOLDER' });

      await updateIntegrationCommand({ integration: 'int-1', secretsStdin: true });

      expect(svc.updateIntegration).toHaveBeenCalledWith(
        'int-1',
        'Orders DB',
        expect.objectContaining({ password: 'NEW-SECRET-PLACEHOLDER' }),
      );
      expect(output()).toContain('Changed: password');
      expect(output()).not.toContain('NEW-SECRET-PLACEHOLDER');
      expect(output()).not.toContain(MASK);
    });

    it('takes a secret from its environment variable', async () => {
      env.BREVO_INGESTION_FIELD_PASSWORD = 'ENV-SECRET-PLACEHOLDER';

      await updateIntegrationCommand({ integration: 'int-1' });

      expect(svc.updateIntegration).toHaveBeenCalledWith(
        'int-1',
        'Orders DB',
        expect.objectContaining({ password: 'ENV-SECRET-PLACEHOLDER' }),
      );
    });

    it('reads non-secret changes from a file', async () => {
      files['change.json'] = JSON.stringify({ database: 'reporting' });

      await updateIntegrationCommand({
        integration: 'int-1',
        configFile: 'change.json',
        json: true,
      });

      expect(svc.updateIntegration).toHaveBeenCalledWith(
        'int-1',
        'Orders DB',
        expect.objectContaining({ database: 'reporting' }),
      );
    });

    it('names an invalid --field value without testing or saving', async () => {
      await expect(
        updateIntegrationCommand({ integration: 'int-1', field: ['port=70000'] }),
      ).rejects.toThrow(/--field port: must be at most 65536/);
      expect(svc.testIntegrationUpdate).not.toHaveBeenCalled();
      expect(svc.updateIntegration).not.toHaveBeenCalled();
    });

    it('names an invalid value from a file, and not the value itself', async () => {
      files['change.json'] = JSON.stringify({ port: 'PLACEHOLDER-NOT-A-NUMBER' });

      const error = await updateIntegrationCommand({
        integration: 'int-1',
        configFile: 'change.json',
      }).catch((e: Error) => e);

      expect((error as Error).message).toMatch(
        /The change is not valid:[\s\S]*port must be a whole number/,
      );
      expect((error as Error).message).not.toContain('PLACEHOLDER-NOT-A-NUMBER');
      expect(svc.testIntegrationUpdate).not.toHaveBeenCalled();
      expect(svc.updateIntegration).not.toHaveBeenCalled();
    });

    it('refuses to clear a required field', async () => {
      files['change.json'] = JSON.stringify({ host: '' });

      await expect(
        updateIntegrationCommand({ integration: 'int-1', configFile: 'change.json' }),
      ).rejects.toThrow(/host is required and cannot be cleared/);
      expect(svc.updateIntegration).not.toHaveBeenCalled();
    });

    it('names a field the connector does not have', async () => {
      await expect(
        updateIntegrationCommand({ integration: 'int-1', field: ['hots=x'] }),
      ).rejects.toThrow(/hots/);
      expect(svc.updateIntegration).not.toHaveBeenCalled();
    });

    it('never prints or returns the configuration', async () => {
      await updateIntegrationCommand({
        integration: 'int-1',
        field: ['host=new.example.com'],
        json: true,
      });

      expect(output()).not.toContain('etl_user');
      expect(JSON.parse(output())).not.toHaveProperty('configuration');
    });

    it('turns a 404 on fetching into a message naming the integration', async () => {
      svc.getIntegration.mockRejectedValue(api(404));

      await expect(updateIntegrationCommand({ integration: 'int-9', name: 'x' })).rejects.toThrow(
        /No integration has the ID "int-9"/,
      );
    });

    it('says when another change is still in progress, matched on the API code', async () => {
      svc.updateIntegration.mockRejectedValue(api(409, { error: 'resource_change_in_progress' }));

      await expect(updateIntegrationCommand({ integration: 'int-1', name: 'x' })).rejects.toThrow(
        /still in progress/,
      );
    });

    it('turns a 404 on saving into a message naming the integration', async () => {
      svc.updateIntegration.mockRejectedValue(api(404));

      await expect(updateIntegrationCommand({ integration: 'int-1', name: 'x' })).rejects.toThrow(
        /No integration has the ID "int-1"/,
      );
    });
  });

  describe('test', () => {
    it('requires --integration', async () => {
      await expect(testIntegrationCommand({})).rejects.toThrow('--integration is required');
    });

    it('with no change, tests what is stored and saves nothing', async () => {
      await testIntegrationCommand({ integration: 'int-1' });

      expect(svc.testIntegrationUpdate).toHaveBeenCalledWith(
        'int-1',
        'Orders DB',
        INTEGRATION.configuration,
      );
      expect(svc.updateIntegration).not.toHaveBeenCalled();
      expect(output()).toContain('The connection to "Orders DB" works.');
    });

    it('with a change, tests the proposed configuration and says nothing was saved', async () => {
      await testIntegrationCommand({ integration: 'int-1', field: ['host=new.example.com'] });

      expect(svc.testIntegrationUpdate).toHaveBeenCalledWith(
        'int-1',
        'Orders DB',
        expect.objectContaining({ host: 'new.example.com' }),
      );
      expect(svc.updateIntegration).not.toHaveBeenCalled();
      expect(output()).toContain('Nothing was saved.');
    });

    it('reports a success, and whether a change was proposed, under --json', async () => {
      await testIntegrationCommand({ integration: 'int-1', json: true });
      expect(JSON.parse(output())).toEqual({
        status: 'succeeded',
        integration_id: 'int-1',
        proposed: false,
      });
    });

    it('fails with the connector message when the connection does not work', async () => {
      svc.testIntegrationUpdate.mockResolvedValue({ status: 'failed', message: 'bad credentials' });

      await expect(testIntegrationCommand({ integration: 'int-1' })).rejects.toThrow(
        /connection test failed[\s\S]*bad credentials/,
      );
    });

    it('strips terminal control sequences from the connector message', async () => {
      svc.testIntegrationUpdate.mockResolvedValue({
        status: 'failed',
        message: 'evil\u001b[31mred',
      });

      const error = await testIntegrationCommand({ integration: 'int-1' }).catch((e: Error) => e);

      expect((error as Error).message).not.toContain('\u001b[31m');
    });

    it('never prints the configuration', async () => {
      await testIntegrationCommand({ integration: 'int-1' });

      expect(output()).not.toContain('etl_user');
      expect(output()).not.toContain(MASK);
    });
  });
});
