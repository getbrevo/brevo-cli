import {
  cancelSourceCommand,
  createSourceCommand,
  sourceSpecProblems,
  syncSourceCommand,
  updateSourceCommand,
} from '../../../commands/ingestion/source-writes';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    createSource: jest.fn(),
    updateSource: jest.fn(),
    runSource: jest.fn(),
    cancelSource: jest.fn(),
  },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

// The real reader, fed from memory instead of the filesystem and the process's stdin.
jest.mock('../../../commands/ingestion/json-input', () => ({
  ...jest.requireActual('../../../commands/ingestion/json-input'),
  processJsonInputDeps: jest.fn(),
}));

import { processJsonInputDeps } from '../../../commands/ingestion/json-input';
import { ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

const SPEC = {
  name: 'Customer Contacts',
  target_object_type: 'contact',
  target_object_domain: 'contacts',
  stream_name: 'customers',
  stream_field_names: ['email'],
  sync_frequency: 'daily',
  mapping: [{ source_field: 'email', type: 'Attribute', attribute: { attribute_id: 'email' } }],
  // A key this command does not know: it must reach the server untouched.
  list_ids: { add: [101] },
};

const api = (status: number, body: Record<string, unknown>) =>
  new ApiError('server message', status, undefined, undefined, body);

describe('ingestion/source-writes', () => {
  let stdoutSpy: jest.SpyInstance;
  let files: Record<string, string>;
  let stdin: Record<string, string>;
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    files = { 'spec.json': JSON.stringify(SPEC) };
    stdin = {};
    (processJsonInputDeps as jest.Mock).mockImplementation((flags: { stdin: string }) => ({
      stdinIsTTY: false,
      readStdin: async () => stdin[flags.stdin] ?? '',
      readFile: (path: string) => {
        if (!(path in files)) throw new Error('ENOENT');
        return files[path];
      },
    }));
    svc.createSource.mockResolvedValue('src-new');
    svc.updateSource.mockResolvedValue(undefined);
    svc.runSource.mockResolvedValue({ execution_status: 'pending' });
    svc.cancelSource.mockResolvedValue({ execution_status: 'cancelled' });
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  describe('sourceSpecProblems', () => {
    it('accepts a complete specification', () => {
      expect(sourceSpecProblems(SPEC)).toEqual([]);
    });

    it('names every missing required key', () => {
      expect(sourceSpecProblems({ name: 'x', mapping: [] })).toEqual([
        '"target_object_type" is required',
        '"target_object_domain" is required',
        '"stream_name" is required',
        '"stream_field_names" is required',
        '"sync_frequency" is required',
      ]);
    });

    // The server answers an empty list with only "empty stream fields".
    it.each([[[]], ['email'], [{ email: true }]])(
      'rejects stream_field_names that is not a non-empty list: %j',
      (value) => {
        expect(sourceSpecProblems({ ...SPEC, stream_field_names: value })).toEqual([
          '"stream_field_names" must be a list of at least one field: the names `brevo ingestion streams` prints',
        ]);
      },
    );

    it('does not look at which fields stream_field_names holds', () => {
      expect(sourceSpecProblems({ ...SPEC, stream_field_names: ['no-such-field'] })).toEqual([]);
    });

    it('rejects a frequency the API does not know, listing the ones it does', () => {
      expect(sourceSpecProblems({ ...SPEC, sync_frequency: 'weekly' })).toEqual([
        '"sync_frequency" is "weekly", but must be one of: manually, hourly, daily',
      ]);
    });

    // The mapping is the server's to judge: it accepts two formats and checks each entry.
    it('does not look inside the mapping', () => {
      expect(sourceSpecProblems({ ...SPEC, mapping: 'anything at all' })).toEqual([]);
    });
  });

  describe('create', () => {
    const base = { integration: 'int-1', specFile: 'spec.json' };

    it('requires --integration and a specification before asking the API anything', async () => {
      await expect(createSourceCommand({ specFile: 'spec.json' })).rejects.toThrow(
        '--integration is required',
      );
      await expect(createSourceCommand({ integration: 'int-1' })).rejects.toThrow(
        /--spec-file <path>.*--spec-stdin/s,
      );
      expect(svc.createSource).not.toHaveBeenCalled();
    });

    it('refuses an incomplete specification locally, naming what is missing', async () => {
      files['spec.json'] = JSON.stringify({ name: 'x' });

      await expect(createSourceCommand(base)).rejects.toThrow(/"stream_name" is required/);
      expect(svc.createSource).not.toHaveBeenCalled();
    });

    it('sends the specification exactly as given, keys it does not know included', async () => {
      await createSourceCommand({ ...base, json: true });

      expect(svc.createSource).toHaveBeenCalledWith('int-1', SPEC);
      expect(JSON.parse(output())).toEqual({
        source_id: 'src-new',
        integration_id: 'int-1',
        name: 'Customer Contacts',
      });
    });

    it('reads the specification from stdin', async () => {
      stdin['--spec-stdin'] = JSON.stringify(SPEC);

      await createSourceCommand({ integration: 'int-1', specStdin: true, json: true });

      expect(svc.createSource).toHaveBeenCalledWith('int-1', SPEC);
    });

    it('says what was created and how to start its first sync', async () => {
      await createSourceCommand(base);

      expect(output()).toContain('Created source "Customer Contacts" (src-new).');
      expect(output()).toContain(
        'brevo ingestion sources sync --integration int-1 --source src-new',
      );
    });

    it("shows the server's reasons when it refuses the specification", async () => {
      svc.createSource.mockRejectedValue(
        api(422, {
          error: 'validation_error',
          details: {
            errors: [
              {
                reason: 'source-spec-required-attribute',
                details: { missingAttributeIds: ['id'] },
              },
            ],
          },
        }),
      );

      await expect(createSourceCommand(base)).rejects.toThrow(
        /source specification is not valid:\n {2}- source-spec-required-attribute/,
      );
    });

    it('turns a 404 into a message naming the integration', async () => {
      svc.createSource.mockRejectedValue(api(404, { error: 'not_found_error' }));

      await expect(createSourceCommand({ ...base, integration: 'int-9' })).rejects.toThrow(
        /No integration has the ID "int-9"/,
      );
    });
  });

  describe('update', () => {
    const base = { integration: 'int-1', source: 'src-1', specFile: 'spec.json' };

    it('requires both IDs and a specification', async () => {
      await expect(updateSourceCommand({ source: 'src-1', specFile: 'spec.json' })).rejects.toThrow(
        '--integration is required',
      );
      await expect(
        updateSourceCommand({ integration: 'int-1', specFile: 'spec.json' }),
      ).rejects.toThrow('--source is required');
      await expect(updateSourceCommand({ integration: 'int-1', source: 'src-1' })).rejects.toThrow(
        /--spec-file <path>/,
      );
      expect(svc.updateSource).not.toHaveBeenCalled();
    });

    it('replaces the specification with the one given', async () => {
      await updateSourceCommand({ ...base, json: true });

      expect(svc.updateSource).toHaveBeenCalledWith('int-1', 'src-1', SPEC);
      expect(JSON.parse(output())).toEqual({
        updated: true,
        integration_id: 'int-1',
        source_id: 'src-1',
      });
    });

    it('says when another change is still in progress, matched on the API code', async () => {
      svc.updateSource.mockRejectedValue(api(409, { error: 'resource_change_in_progress' }));

      await expect(updateSourceCommand(base)).rejects.toThrow(/still in progress/);
    });

    it('turns a 404 into a message naming the source', async () => {
      svc.updateSource.mockRejectedValue(api(404, { error: 'validation_error' }));

      await expect(updateSourceCommand({ ...base, source: 'src-9' })).rejects.toThrow(
        /No source has the ID "src-9"/,
      );
    });

    it("shows the server's reasons when it refuses the specification", async () => {
      svc.updateSource.mockRejectedValue(
        api(422, { details: { errors: [{ reason: 'source-spec-mapping-not-set' }] } }),
      );

      await expect(updateSourceCommand(base)).rejects.toThrow(/- source-spec-mapping-not-set/);
    });
  });

  describe('sync', () => {
    const base = { integration: 'int-1', source: 'src-1' };

    it('requires both IDs', async () => {
      await expect(syncSourceCommand({ source: 'src-1' })).rejects.toThrow(
        '--integration is required',
      );
      await expect(syncSourceCommand({ integration: 'int-1' })).rejects.toThrow(
        '--source is required',
      );
    });

    it('runs a plain sync unless told otherwise', async () => {
      await syncSourceCommand({ ...base, json: true });

      expect(svc.runSource).toHaveBeenCalledWith('int-1', 'src-1', 'sync');
    });

    it('can run a refresh', async () => {
      await syncSourceCommand({ ...base, type: 'refresh', json: true });

      expect(svc.runSource).toHaveBeenCalledWith('int-1', 'src-1', 'refresh');
    });

    it('rejects any other type before asking the API anything', async () => {
      await expect(syncSourceCommand({ ...base, type: 'full' })).rejects.toThrow(
        '--type must be "sync" or "refresh", not "full"',
      );
      expect(svc.runSource).not.toHaveBeenCalled();
    });

    // No job exists yet, so there is no job ID to report.
    it('reports the status it was given and what it ran, with no job ID', async () => {
      await syncSourceCommand({ ...base, type: 'refresh', json: true });

      expect(JSON.parse(output())).toEqual({
        execution_status: 'pending',
        sync_type: 'refresh',
        integration_id: 'int-1',
        source_id: 'src-1',
      });
    });

    it('points at syncs list to follow it, and warns the first one can take hours', async () => {
      await syncSourceCommand(base);

      expect(output()).toContain('Queued a sync (status: pending).');
      expect(output()).toContain('brevo ingestion syncs list --integration int-1 --source src-1');
      expect(output()).toContain('hours');
    });

    it('says a sync is already running, matched on the API code', async () => {
      svc.runSource.mockRejectedValue(api(409, { error: 'resource_change_in_progress' }));

      await expect(syncSourceCommand(base)).rejects.toThrow(
        /A sync is already running for source src-1/,
      );
    });

    it('turns a 404 into a message naming the source', async () => {
      svc.runSource.mockRejectedValue(api(404, {}));

      await expect(syncSourceCommand(base)).rejects.toThrow(/No source has the ID "src-1"/);
    });
  });

  describe('cancel', () => {
    const base = { integration: 'int-1', source: 'src-1' };

    it('requires both IDs', async () => {
      await expect(cancelSourceCommand({ source: 'src-1' })).rejects.toThrow(
        '--integration is required',
      );
      await expect(cancelSourceCommand({ integration: 'int-1' })).rejects.toThrow(
        '--source is required',
      );
    });

    it('cancels a running sync', async () => {
      await cancelSourceCommand({ ...base, json: true });

      expect(JSON.parse(output())).toEqual({
        cancelled: true,
        execution_status: 'cancelled',
        integration_id: 'int-1',
        source_id: 'src-1',
      });
    });

    it('says so in words', async () => {
      await cancelSourceCommand(base);

      expect(output()).toContain('Cancelled the running sync (status: cancelled).');
    });

    // Nothing to cancel is an answer, not a failure.
    it('reports nothing running as cancelled false, without failing', async () => {
      svc.cancelSource.mockRejectedValue(api(404, { error: 'not_found_error' }));

      await expect(cancelSourceCommand({ ...base, json: true })).resolves.toBeUndefined();

      expect(JSON.parse(output())).toEqual({
        cancelled: false,
        reason: 'no_execution',
        integration_id: 'int-1',
        source_id: 'src-1',
      });
    });

    it('says nothing is running in words', async () => {
      svc.cancelSource.mockRejectedValue(api(404, { error: 'not_found_error' }));

      await cancelSourceCommand(base);

      expect(output()).toContain('no sync is running for this source');
    });

    it('reports a run that already ended, with the status it ended in', async () => {
      svc.cancelSource.mockRejectedValue(api(409, { execution_status: 'completed' }));

      await expect(cancelSourceCommand({ ...base, json: true })).resolves.toBeUndefined();

      expect(JSON.parse(output())).toEqual({
        cancelled: false,
        execution_status: 'completed',
        reason: 'already_finished',
        integration_id: 'int-1',
        source_id: 'src-1',
      });
    });

    it('says the last run already ended in words', async () => {
      svc.cancelSource.mockRejectedValue(api(409, { execution_status: 'failed' }));

      await cancelSourceCommand(base);

      expect(output()).toContain('the last run already ended (status: failed)');
    });

    // The two 404s differ only in the API's stable code: a missing run versus a missing source.
    it('treats any other 404 as a source that does not exist', async () => {
      svc.cancelSource.mockRejectedValue(api(404, { error: 'validation_error' }));

      await expect(cancelSourceCommand(base)).rejects.toThrow(/No source has the ID "src-1"/);
    });

    it('lets any other failure through', async () => {
      const failure = api(500, { error: 'internal_error' });
      svc.cancelSource.mockRejectedValue(failure);

      await expect(cancelSourceCommand(base)).rejects.toBe(failure);
    });
  });
});
