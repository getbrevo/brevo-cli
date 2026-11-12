import { listConnectorsCommand } from '../../../commands/ingestion/connectors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: { listConnectors: jest.fn() },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

import { ingestionGate, ingestionService } from '../../../commands/ingestion/runtime';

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
});
