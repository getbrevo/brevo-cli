import { listStreamsCommand } from '../../../commands/ingestion/streams';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: { listStreams: jest.fn() },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

import { ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

const RESPONSE = {
  succeeded: true,
  streams: [
    {
      name: 'customers',
      namespace: 'public',
      description: 'Customer table',
      schema: {
        fields: {
          customer_id: { kind: 'datatype', type: 'integer' },
          email: { kind: 'datatype', type: 'string' },
        },
      },
    },
  ],
};

describe('ingestion/streams', () => {
  let stdoutSpy: jest.SpyInstance;
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    svc.listStreams.mockResolvedValue(RESPONSE as never);
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  it('requires --integration before asking the API anything', async () => {
    await expect(listStreamsCommand({})).rejects.toThrow('--integration is required');
    expect(svc.listStreams).not.toHaveBeenCalled();
  });

  it('prints each stream with its fields and types', async () => {
    await listStreamsCommand({ integration: 'int-1' });

    const text = output();
    expect(text).toContain('customers');
    expect(text).toContain('public');
    expect(text).toContain('customer_id');
    expect(text).toContain('integer');
    expect(text).toContain('1 stream');
  });

  it('prints the response exactly as served under --json, fields included', async () => {
    await listStreamsCommand({ integration: 'int-1', json: true });

    expect(JSON.parse(output())).toEqual(RESPONSE);
  });

  it('passes --refresh on to the service', async () => {
    await listStreamsCommand({ integration: 'int-1', refresh: true, json: true });

    expect(svc.listStreams).toHaveBeenCalledWith('int-1', { refresh: true });
  });

  // An unreachable data source is a state to fix and retry, not a failed command.
  it('shows an unreachable data source as a message, not an error', async () => {
    svc.listStreams.mockResolvedValue({ succeeded: false, error: 'connection refused' });

    await expect(listStreamsCommand({ integration: 'int-1' })).resolves.toBeUndefined();

    expect(output()).toContain('could not be read: connection refused');
    expect(output()).toContain('--refresh');
  });

  it('passes an unreachable data source through under --json', async () => {
    svc.listStreams.mockResolvedValue({ succeeded: false, error: 'connection refused' });

    await listStreamsCommand({ integration: 'int-1', json: true });

    expect(JSON.parse(output())).toEqual({ succeeded: false, error: 'connection refused' });
  });

  it('says so when there are no streams', async () => {
    svc.listStreams.mockResolvedValue({ succeeded: true, streams: [] });

    await listStreamsCommand({ integration: 'int-1' });

    expect(output()).toContain('exposes no streams');
  });

  it('strips terminal control sequences from server-provided names', async () => {
    svc.listStreams.mockResolvedValue({
      succeeded: true,
      streams: [
        {
          name: 'evil\u001b[31mred',
          schema: { fields: { 'f\u001b]0;title\u0007x': { type: 'string' } } },
        },
      ],
    });

    await listStreamsCommand({ integration: 'int-1' });

    expect(output()).not.toContain('\u001b[31m');
    expect(output()).not.toContain('\u001b]0;');
  });

  it('turns a 404 into a message naming the integration', async () => {
    svc.listStreams.mockRejectedValue(new ApiError('not found', 404));

    await expect(listStreamsCommand({ integration: 'int-9' })).rejects.toThrow(
      /No integration has the ID "int-9"/,
    );
  });
});
