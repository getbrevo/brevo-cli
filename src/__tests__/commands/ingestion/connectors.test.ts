import { getConnectorCommand, listConnectorsCommand } from '../../../commands/ingestion/connectors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: { listConnectors: jest.fn(), getConnectorSpec: jest.fn() },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

import { ingestionGate, ingestionService } from '../../../commands/ingestion/runtime';
import { databaseSpec } from '../../lib/connector-form/fixtures';

const CONNECTORS = [
  {
    id: 'conn-001',
    app_id: 1,
    name: 'Postgres',
    docker_repository: 'example/source-postgres',
    docker_image_tag: '1.0.0',
    documentation_url: 'https://example.com/docs/postgres',
  },
  {
    id: 'conn-002',
    app_id: 2,
    name: 'MySQL',
    docker_repository: 'example/source-mysql',
    docker_image_tag: '1.0.0',
    documentation_url: '',
  },
];

describe('ingestion/connectors', () => {
  let stdoutSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  it('lists connectors with their IDs and the total', async () => {
    (ingestionService.listConnectors as jest.Mock).mockResolvedValue(CONNECTORS);

    await listConnectorsCommand({});

    const text = output();
    expect(text).toContain('Postgres');
    expect(text).toContain('conn-001');
    expect(text).toContain('https://example.com/docs/postgres');
    expect(text).toContain('MySQL');
    expect(text).toContain('2 connectors');
  });

  it('runs the fetch behind the enabled gate', async () => {
    (ingestionService.listConnectors as jest.Mock).mockResolvedValue(CONNECTORS);

    await listConnectorsCommand({});

    expect(ingestionGate.guard).toHaveBeenCalledTimes(1);
  });

  it('prints an empty-state message when there are no connectors', async () => {
    (ingestionService.listConnectors as jest.Mock).mockResolvedValue([]);

    await listConnectorsCommand({});

    expect(output()).toContain('No connectors are available.');
  });

  it('emits JSON under --json and nothing else', async () => {
    (ingestionService.listConnectors as jest.Mock).mockResolvedValue(CONNECTORS);

    await listConnectorsCommand({ json: true });

    const text = output();
    expect(JSON.parse(text)).toEqual({ connectors: CONNECTORS });
  });

  it('propagates a gate refusal', async () => {
    (ingestionGate.guard as jest.Mock).mockRejectedValueOnce(new Error('not enabled'));

    await expect(listConnectorsCommand({})).rejects.toThrow('not enabled');
  });

  describe('get', () => {
    beforeEach(() => {
      (ingestionService.listConnectors as jest.Mock).mockResolvedValue(CONNECTORS);
      (ingestionService.getConnectorSpec as jest.Mock).mockResolvedValue(databaseSpec);
    });

    it('requires --connector before asking the API anything', async () => {
      await expect(getConnectorCommand({})).rejects.toThrow('--connector is required');
      expect(ingestionService.listConnectors).not.toHaveBeenCalled();
    });

    it('rejects an unknown connector and lists the valid IDs', async () => {
      await expect(getConnectorCommand({ connector: 'nope' })).rejects.toThrow(
        /"nope"[\s\S]*conn-001, conn-002/,
      );
      expect(ingestionService.getConnectorSpec).not.toHaveBeenCalled();
    });

    it('prints each setting with what is worth knowing about it, and an example', async () => {
      await getConnectorCommand({ connector: 'conn-001' });

      const text = output();
      expect(text).toContain('Postgres');
      expect(text).toMatch(/host\s+string\s+required/);
      expect(text).toMatch(/password\s+string\s+required, secret/);
      expect(text).toContain('BREVO_INGESTION_FIELD_PASSWORD');
      expect(text).toContain('Default:  5432');
      expect(text).toContain('Applies when: tunnel_method.tunnel_method = SSH_KEY_AUTH');
      expect(text).toContain('Example configuration');
      expect(text).toContain('"host": "<host>"');
    });

    it('prints the fields, an example and warnings as JSON under --json', async () => {
      await getConnectorCommand({ connector: 'conn-001', json: true });

      const parsed = JSON.parse(output());
      expect(parsed.connector).toEqual({ id: 'conn-001', name: 'Postgres' });
      expect(parsed.fields.find((f: { path: string }) => f.path === 'password')).toMatchObject({
        secret: true,
        env: 'BREVO_INGESTION_FIELD_PASSWORD',
      });
      expect(parsed.example).toMatchObject({ host: '<host>', port: 5432 });
      expect(parsed.warnings).toEqual([]);
    });

    it('never prints a secret value, only the name of where it goes', async () => {
      await getConnectorCommand({ connector: 'conn-001', json: true });

      expect(output()).not.toMatch(/airbyte_secret/);
    });
  });
});
