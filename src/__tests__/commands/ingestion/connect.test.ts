import { connectCommand } from '../../../commands/ingestion/connect';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    listConnectors: jest.fn(),
    getConnectorSpec: jest.fn(),
    testConfiguration: jest.fn(),
    createIntegration: jest.fn(),
  },
  ingestionGate: {
    ensureEnabled: jest.fn(),
    guard: jest.fn((action: () => Promise<unknown>) => action()),
  },
}));
jest.mock('../../../commands/ingestion/collect', () => ({ collectConfiguration: jest.fn() }));
jest.mock('../../../commands/ingestion/prompter', () => ({
  inquirerPrompter: { select: jest.fn(), input: jest.fn() },
  terminalInteractiveDeps: jest.fn(() => ({})),
}));

import { collectConfiguration } from '../../../commands/ingestion/collect';
import { inquirerPrompter } from '../../../commands/ingestion/prompter';
import { ingestionGate, ingestionService } from '../../../commands/ingestion/runtime';

const CONNECTORS = [
  { id: 'conn-001', app_id: 1, name: 'Postgres' },
  { id: 'conn-002', app_id: 2, name: 'MySQL' },
];
const CONFIGURATION = { host: 'db.example.com' };

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

describe('ingestion/connect', () => {
  let stdoutSpy: jest.SpyInstance;
  const originalIsTTY = process.stdin.isTTY;

  const setTTY = (value: boolean) =>
    Object.defineProperty(process.stdin, 'isTTY', { value, configurable: true });
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    setTTY(false);
    svc.listConnectors.mockResolvedValue(CONNECTORS as never);
    svc.getConnectorSpec.mockResolvedValue({ type: 'object', properties: {} });
    svc.testConfiguration.mockResolvedValue({ status: 'succeeded' });
    svc.createIntegration.mockResolvedValue('int-123');
    (collectConfiguration as jest.Mock).mockResolvedValue(CONFIGURATION);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
    setTTY(originalIsTTY as boolean);
  });

  it('tests the configuration and then creates the integration', async () => {
    await connectCommand({ connector: 'conn-001', name: 'Orders DB', json: true });

    expect(svc.testConfiguration).toHaveBeenCalledWith('conn-001', CONFIGURATION);
    expect(svc.createIntegration).toHaveBeenCalledWith({
      connector_id: 'conn-001',
      name: 'Orders DB',
      configuration: CONFIGURATION,
    });
    expect(JSON.parse(output())).toEqual({
      integration_id: 'int-123',
      connector_id: 'conn-001',
      name: 'Orders DB',
    });
  });

  it('checks entitlement before anything else', async () => {
    (ingestionGate.ensureEnabled as jest.Mock).mockRejectedValueOnce(new Error('not enabled'));

    await expect(connectCommand({ connector: 'conn-001', name: 'x' })).rejects.toThrow(
      'not enabled',
    );
    expect(svc.listConnectors).not.toHaveBeenCalled();
  });

  it('passes the supplied inputs to the collector, not prompting under --json', async () => {
    setTTY(true);
    await connectCommand({
      connector: 'conn-001',
      name: 'Orders DB',
      field: ['host=db.example.com'],
      configFile: 'cfg.json',
      json: true,
    });

    expect(collectConfiguration).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        fields: ['host=db.example.com'],
        configFile: 'cfg.json',
        interactive: false,
      }),
      expect.anything(),
    );
  });

  it('does not create an integration when the connection test fails', async () => {
    svc.testConfiguration.mockResolvedValue({ status: 'failed', message: 'bad credentials' });

    await expect(connectCommand({ connector: 'conn-001', name: 'Orders DB' })).rejects.toThrow(
      /no integration was created[\s\S]*bad credentials/,
    );
    expect(svc.createIntegration).not.toHaveBeenCalled();
  });

  it('requires --connector and --name when there is no terminal', async () => {
    await expect(connectCommand({ name: 'x' })).rejects.toThrow('--connector is required');
    await expect(connectCommand({ connector: 'conn-001' })).rejects.toThrow('--name is required');
    expect(svc.createIntegration).not.toHaveBeenCalled();
  });

  it('reports a missing --connector or --name before checking entitlement', async () => {
    (ingestionGate.ensureEnabled as jest.Mock).mockRejectedValue(new Error('not enabled'));

    await expect(connectCommand({ name: 'x', json: true })).rejects.toThrow(
      '--connector is required',
    );
    await expect(connectCommand({ connector: 'conn-001', json: true })).rejects.toThrow(
      '--name is required',
    );
    expect(ingestionGate.ensureEnabled).not.toHaveBeenCalled();
    (ingestionGate.ensureEnabled as jest.Mock).mockReset();
  });

  it('rejects an unknown connector and lists the valid IDs', async () => {
    await expect(connectCommand({ connector: 'nope', name: 'x' })).rejects.toThrow(
      /"nope"[\s\S]*conn-001, conn-002/,
    );
    expect(svc.getConnectorSpec).not.toHaveBeenCalled();
  });

  it('asks for the connector and name in a terminal', async () => {
    setTTY(true);
    (inquirerPrompter.select as jest.Mock).mockResolvedValue('conn-002');
    (inquirerPrompter.input as jest.Mock).mockResolvedValue('  Shop DB ');

    await connectCommand({});

    expect(svc.getConnectorSpec).toHaveBeenCalledWith('conn-002');
    expect(svc.createIntegration).toHaveBeenCalledWith(
      expect.objectContaining({ connector_id: 'conn-002', name: 'Shop DB' }),
    );
    expect(output()).toContain('Shop DB');
    expect(output()).toContain('int-123');
  });

  it('does not prompt under --secrets-stdin even with a terminal', async () => {
    setTTY(true);

    await expect(connectCommand({ secretsStdin: true })).rejects.toThrow('--connector is required');
    expect(inquirerPrompter.select).not.toHaveBeenCalled();
  });
});
