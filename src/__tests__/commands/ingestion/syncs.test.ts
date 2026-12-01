import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  getSyncCommand,
  listSyncsCommand,
  syncErrorsCommand,
  syncTracesCommand,
} from '../../../commands/ingestion/syncs';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    listSyncs: jest.fn(),
    getSync: jest.fn(),
    getSyncErrorSamples: jest.fn(),
    getSyncTraces: jest.fn(),
  },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

import { ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

const BASE = { integration: 'int-1', source: 'src-1' };

const SYNC = {
  job_id: 12345,
  start_time: '2026-11-01T08:00:00Z',
  duration: 'PT2H30M15S',
  sync_type: 'sync',
  trigger_type: 'auto',
  status: 'failed',
  statistics: { processed_count: 1000, failed_count: 20, created_count: 500 },
  error: {
    level: 'source',
    failure_reason: 'authentication failed',
    explanation: 'The credentials were rejected.',
    suggestions: ['Re-enter the password'],
  },
};

// Placeholder row data, standing in for a customer's own records.
const SAMPLES = [
  {
    error_type: 'data_preparation_error',
    field_name: 'email',
    affected_count: 142,
    sample_records: [
      {
        batch_id: 3,
        record_id: 'PLACEHOLDER-RECORD-ID',
        operation: '',
        raw_fields: { email: 'PLACEHOLDER-RAW-VALUE' },
        prepared_fields: null,
        attributes: null,
        error: {
          type: 'data_preparation_error',
          message: 'invalid email format',
          value: 'PLACEHOLDER-VALUE',
        },
      },
      {
        batch_id: 3,
        record_id: 'PLACEHOLDER-RECORD-ID-2',
        operation: '',
        raw_fields: { email: 'PLACEHOLDER-RAW-VALUE-2' },
        error: { type: 'data_preparation_error', message: 'invalid email format' },
      },
    ],
  },
  { error_type: 'no_identifier', field_name: null, affected_count: 25, sample_records: [] },
];

describe('ingestion/syncs', () => {
  let stdoutSpy: jest.SpyInstance;
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    svc.listSyncs.mockResolvedValue({ syncs: [SYNC], hasMore: true } as never);
    svc.getSync.mockResolvedValue(SYNC as never);
    svc.getSyncErrorSamples.mockResolvedValue(SAMPLES as never);
    svc.getSyncTraces.mockResolvedValue('timestamp,message\n2026-11-01T08:00:00Z,"hello, world"\n');
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  describe('list', () => {
    it('requires both IDs before asking the API anything', async () => {
      await expect(listSyncsCommand({ source: 'src-1' })).rejects.toThrow(
        '--integration is required',
      );
      await expect(listSyncsCommand({ integration: 'int-1' })).rejects.toThrow(
        '--source is required',
      );
      expect(svc.listSyncs).not.toHaveBeenCalled();
    });

    it('asks for 20 by default and for the limit when one is given', async () => {
      await listSyncsCommand({ ...BASE, json: true });
      expect(svc.listSyncs).toHaveBeenLastCalledWith('int-1', 'src-1', 20);

      await listSyncsCommand({ ...BASE, limit: '50', json: true });
      expect(svc.listSyncs).toHaveBeenLastCalledWith('int-1', 'src-1', 50);
    });

    it('rejects a bad limit before asking the API anything', async () => {
      await expect(listSyncsCommand({ ...BASE, limit: '0' })).rejects.toThrow('--limit');
      expect(svc.listSyncs).not.toHaveBeenCalled();
    });

    it('shows the job ID, status and counters, and says older syncs exist', async () => {
      await listSyncsCommand(BASE);

      const text = output();
      expect(text).toContain('12345');
      expect(text).toContain('failed');
      expect(text).toContain('processed 1000 · failed 20 · created 500');
      expect(text).toContain('Older syncs exist');
    });

    it('reports whether older syncs exist under --json', async () => {
      await listSyncsCommand({ ...BASE, json: true });

      expect(JSON.parse(output())).toEqual({ syncs: [SYNC], has_more: true });
    });

    it('says so when the source has not synced', async () => {
      svc.listSyncs.mockResolvedValue({ syncs: [], hasMore: false });

      await listSyncsCommand(BASE);

      expect(output()).toContain('has not synced yet');
    });

    it('turns a 404 into a message naming the source', async () => {
      svc.listSyncs.mockRejectedValue(new ApiError('not found', 404));

      await expect(listSyncsCommand(BASE)).rejects.toThrow(/No source has the ID "src-1"/);
    });
  });

  describe('get', () => {
    it('requires a numeric --sync', async () => {
      await expect(getSyncCommand(BASE)).rejects.toThrow('--sync is required');
      await expect(getSyncCommand({ ...BASE, sync: 'abc' })).rejects.toThrow(/numeric ID/);
      expect(svc.getSync).not.toHaveBeenCalled();
    });

    it('asks for the job by its number', async () => {
      await getSyncCommand({ ...BASE, sync: '12345', json: true });

      expect(svc.getSync).toHaveBeenCalledWith('int-1', 'src-1', 12345);
      expect(JSON.parse(output())).toEqual(SYNC);
    });

    it('shows the status, the counters and why it failed', async () => {
      await getSyncCommand({ ...BASE, sync: '12345' });

      const text = output();
      expect(text).toContain('failed');
      expect(text).toContain('PT2H30M15S');
      expect(text).toContain('authentication failed');
      expect(text).toContain('The credentials were rejected.');
      expect(text).toContain('Re-enter the password');
    });

    it('turns a 404 into a message naming the job', async () => {
      svc.getSync.mockRejectedValue(new ApiError('not found', 404));

      await expect(getSyncCommand({ ...BASE, sync: '99' })).rejects.toThrow(
        /Nothing was found for sync job 99/,
      );
    });
  });

  describe('errors', () => {
    it('shows the type, field, count and message, once each', async () => {
      await syncErrorsCommand({ ...BASE, sync: '12345' });

      const text = output();
      expect(text).toContain('data_preparation_error');
      expect(text).toContain('email');
      expect(text).toContain('142 records');
      expect(text.match(/invalid email format/g)).toHaveLength(1);
      expect(text).toContain('(no field)');
    });

    // The samples are the customer's own rows.
    it('never shows record contents in the terminal view', async () => {
      await syncErrorsCommand({ ...BASE, sync: '12345' });

      expect(output()).not.toContain('PLACEHOLDER');
      expect(output()).toContain('not shown here');
    });

    it('returns the samples whole under --json, where the caller asked for the data', async () => {
      await syncErrorsCommand({ ...BASE, sync: '12345', json: true });

      expect(JSON.parse(output())).toEqual({ items: SAMPLES });
    });

    it('says so when there are no samples', async () => {
      svc.getSyncErrorSamples.mockResolvedValue([]);

      await syncErrorsCommand({ ...BASE, sync: '12345' });

      expect(output()).toContain('no error samples');
    });
  });

  describe('traces', () => {
    const CSV = 'timestamp,message\n2026-11-01T08:00:00Z,"hello, world"\n';
    let dir: string;

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brevo-traces-'));
    });

    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('prints the CSV raw to stdout when it is not a terminal', async () => {
      await syncTracesCommand({ ...BASE, sync: '12345' });

      expect(output()).toBe(CSV);
    });

    it('wraps the text under --json without --output', async () => {
      await syncTracesCommand({ ...BASE, sync: '12345', json: true });

      expect(JSON.parse(output())).toEqual({ csv: CSV });
    });

    it('writes a file only the user can read, and says so', async () => {
      const file = path.join(dir, 'traces.csv');

      await syncTracesCommand({ ...BASE, sync: '12345', output: file });

      expect(fs.readFileSync(file, 'utf8')).toBe(CSV);
      if (process.platform !== 'win32') {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      }
      expect(output()).toContain(`Wrote ${Buffer.byteLength(CSV)} bytes`);
      expect(output()).toContain('readable only by you');
    });

    it('reports the file under --json --output, without the CSV', async () => {
      const file = path.join(dir, 'traces.csv');

      await syncTracesCommand({ ...BASE, sync: '12345', output: file, json: true });

      expect(JSON.parse(output())).toEqual({ output: file, bytes: Buffer.byteLength(CSV) });
    });

    it('refuses to overwrite a file that exists', async () => {
      const file = path.join(dir, 'traces.csv');
      fs.writeFileSync(file, 'keep me');

      await expect(syncTracesCommand({ ...BASE, sync: '12345', output: file })).rejects.toThrow(
        /already exists/,
      );
      expect(fs.readFileSync(file, 'utf8')).toBe('keep me');
    });

    it('names a path it cannot write', async () => {
      const file = path.join(dir, 'missing-dir', 'traces.csv');

      await expect(syncTracesCommand({ ...BASE, sync: '12345', output: file })).rejects.toThrow(
        `Cannot write ${file}.`,
      );
    });

    it('turns a 404 into a message naming the job', async () => {
      svc.getSyncTraces.mockRejectedValue(new ApiError('not found', 404));

      await expect(syncTracesCommand({ ...BASE, sync: '99' })).rejects.toThrow(
        /Nothing was found for sync job 99/,
      );
    });
  });
});
