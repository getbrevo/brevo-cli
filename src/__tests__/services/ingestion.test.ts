import { ApiClient } from '../../api/client';
import { ApiError, CliError } from '../../lib/errors';
import { createIngestionService } from '../../services/ingestion';

function createMockClient() {
  return {
    get: jest.fn(),
    getText: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  } as unknown as ApiClient;
}

const CONNECTOR_ID = '2e4f7a9b-1c3d-5e6f-8a9b-0c1d2e3f4a5b';
const INTEGRATION_ID = '4f1b8b9c-fa2c-4fc2-b041-e3bde27a0cb1';
const SOURCE_ID = '7a3c9e1f-8b2d-4a5c-9f1e-3d4b7c8a9e0f';

describe('services/ingestion', () => {
  let client: ApiClient;
  let service: ReturnType<typeof createIngestionService>;

  beforeEach(() => {
    client = createMockClient();
    service = createIngestionService(client);
  });

  describe('isEnabled', () => {
    it('is true when the API answers enabled', async () => {
      (client.get as jest.Mock).mockResolvedValue({ enabled: true });
      await expect(service.isEnabled()).resolves.toBe(true);
      expect(client.get).toHaveBeenCalledWith('/v3/ingestion/enabled');
    });

    // The contract is 200 for enabled and 404 for not: the 404 is the answer.
    it('is false when the API answers 404', async () => {
      (client.get as jest.Mock).mockRejectedValue(new ApiError('Resource not found', 404));
      await expect(service.isEnabled()).resolves.toBe(false);
    });

    it('is false on a 200 that does not say enabled', async () => {
      (client.get as jest.Mock).mockResolvedValue({ enabled: false });
      await expect(service.isEnabled()).resolves.toBe(false);
      (client.get as jest.Mock).mockResolvedValue({});
      await expect(service.isEnabled()).resolves.toBe(false);
    });

    // An outage must never read as "upgrade your subscription".
    it.each([500, 502, 0])('rethrows a %s instead of reporting "not enabled"', async (status) => {
      const err = new ApiError('boom', status);
      (client.get as jest.Mock).mockRejectedValue(err);
      await expect(service.isEnabled()).rejects.toBe(err);
    });

    it('rethrows an error that is not an API error', async () => {
      const err = new Error('socket hang up');
      (client.get as jest.Mock).mockRejectedValue(err);
      await expect(service.isEnabled()).rejects.toBe(err);
    });
  });

  describe('listConnectors', () => {
    it('returns the connectors from the public path', async () => {
      const connectors = [
        {
          id: CONNECTOR_ID,
          app_id: 1,
          name: 'PostgreSQL',
          docker_repository: 'airbyte/source-postgres',
          docker_image_tag: '1.0.0',
          documentation_url: 'https://example.com/docs',
        },
      ];
      (client.get as jest.Mock).mockResolvedValue({ connectors });
      await expect(service.listConnectors()).resolves.toEqual(connectors);
      expect(client.get).toHaveBeenCalledWith('/v3/ingestion/connectors');
    });

    it('returns an empty list when the response carries none', async () => {
      (client.get as jest.Mock).mockResolvedValue({});
      await expect(service.listConnectors()).resolves.toEqual([]);
    });
  });

  describe('getConnectorSpec', () => {
    it('returns the specification exactly as served', async () => {
      const specification = {
        type: 'object',
        required: ['host'],
        properties: { password: { type: 'string', airbyte_secret: true } },
      };
      (client.get as jest.Mock).mockResolvedValue({ specification });
      await expect(service.getConnectorSpec(CONNECTOR_ID)).resolves.toBe(specification);
      expect(client.get).toHaveBeenCalledWith(
        `/v3/ingestion/connectors/${CONNECTOR_ID}/specification`,
      );
    });

    it('encodes the connector id into the path', async () => {
      (client.get as jest.Mock).mockResolvedValue({ specification: {} });
      await service.getConnectorSpec('a/b c');
      expect(client.get).toHaveBeenCalledWith('/v3/ingestion/connectors/a%2Fb%20c/specification');
    });

    it.each([[undefined], [null], ['text'], [[]]])(
      'refuses a response whose specification is %p',
      async (specification) => {
        (client.get as jest.Mock).mockResolvedValue({ specification });
        const promise = service.getConnectorSpec(CONNECTOR_ID);
        await expect(promise).rejects.toBeInstanceOf(CliError);
        await expect(promise).rejects.toThrow(CONNECTOR_ID);
      },
    );
  });

  describe('testConfiguration', () => {
    it('posts the configuration as the body and marks the call sensitive', async () => {
      const result = { status: 'succeeded', message: 'ok' };
      (client.post as jest.Mock).mockResolvedValue(result);
      const configuration = { host: 'db.example.com', password: 'placeholder-secret' };

      await expect(service.testConfiguration(CONNECTOR_ID, configuration)).resolves.toBe(result);

      expect(client.post).toHaveBeenCalledWith(
        `/v3/ingestion/connectors/${CONNECTOR_ID}/test-configuration`,
        configuration,
        { sensitive: true },
      );
    });

    // A failed check is a result for the caller to present, not an exception.
    it('returns a failed check instead of throwing', async () => {
      const result = { status: 'failed', message: 'connection refused' };
      (client.post as jest.Mock).mockResolvedValue(result);
      await expect(service.testConfiguration(CONNECTOR_ID, {})).resolves.toEqual(result);
    });
  });

  describe('createIntegration', () => {
    it('posts the request, marks the call sensitive, and returns only the id', async () => {
      (client.post as jest.Mock).mockResolvedValue({ integration_id: 'int-1' });
      const request = {
        connector_id: CONNECTOR_ID,
        name: 'Production database',
        configuration: { host: 'db.example.com' },
      };

      await expect(service.createIntegration(request)).resolves.toBe('int-1');

      expect(client.post).toHaveBeenCalledWith('/v3/ingestion/integrations', request, {
        sensitive: true,
      });
    });
  });

  describe('listIntegrations', () => {
    const integration = (id: string) => ({
      id,
      name: id,
      workspace_id: 'ws',
      connector_id: CONNECTOR_ID,
      configuration: {},
    });

    it('follows next_page_token until it is empty', async () => {
      (client.get as jest.Mock)
        .mockResolvedValueOnce({ integrations: [integration('a')], next_page_token: 'MTAw' })
        .mockResolvedValueOnce({ integrations: [integration('b')], next_page_token: '' });

      const all = await service.listIntegrations();

      expect(all.map((i) => i.id)).toEqual(['a', 'b']);
      expect(client.get).toHaveBeenNthCalledWith(1, '/v3/ingestion/integrations?pageSize=100', {
        sensitive: true,
      });
      expect(client.get).toHaveBeenNthCalledWith(
        2,
        '/v3/ingestion/integrations?pageSize=100&pageToken=MTAw',
        { sensitive: true },
      );
    });

    it('stops when the server keeps returning the same token', async () => {
      (client.get as jest.Mock).mockResolvedValue({
        integrations: [integration('a')],
        next_page_token: 'same',
      });

      await service.listIntegrations();

      expect(client.get).toHaveBeenCalledTimes(2);
    });

    it('returns an empty list for an organization with none', async () => {
      (client.get as jest.Mock).mockResolvedValue({});
      await expect(service.listIntegrations()).resolves.toEqual([]);
    });
  });

  describe('getIntegration', () => {
    it('fetches one integration, marked sensitive, with the id encoded', async () => {
      const found = { id: 'int-1' };
      (client.get as jest.Mock).mockResolvedValue(found);

      await expect(service.getIntegration('int 1')).resolves.toBe(found);

      expect(client.get).toHaveBeenCalledWith('/v3/ingestion/integrations/int%201', {
        sensitive: true,
      });
    });
  });

  // No public route exists for these, and the CLI must not grow one by accident.
  describe('changing an integration', () => {
    const CONFIG = { host: 'db.example.com', password: '**********' };

    it('tests a proposed configuration against the integration, marked sensitive', async () => {
      (client.post as jest.Mock).mockResolvedValue({ status: 'succeeded' });

      await expect(service.testIntegrationUpdate('int/1', 'Orders DB', CONFIG)).resolves.toEqual({
        status: 'succeeded',
      });
      expect(client.post).toHaveBeenCalledWith(
        '/v3/ingestion/integrations/int%2F1/test-configuration',
        { name: 'Orders DB', configuration: CONFIG },
        { sensitive: true },
      );
    });

    it('returns a failed check instead of throwing', async () => {
      (client.post as jest.Mock).mockResolvedValue({ status: 'failed', message: 'bad host' });

      await expect(service.testIntegrationUpdate('int-1', 'x', CONFIG)).resolves.toEqual({
        status: 'failed',
        message: 'bad host',
      });
    });

    it('replaces the name and the whole configuration, marked sensitive, and returns nothing', async () => {
      (client.put as jest.Mock).mockResolvedValue({});

      await expect(
        service.updateIntegration('int-1', 'Orders DB', CONFIG),
      ).resolves.toBeUndefined();
      expect(client.put).toHaveBeenCalledWith(
        '/v3/ingestion/integrations/int-1',
        { name: 'Orders DB', configuration: CONFIG },
        { sensitive: true },
      );
    });
  });

  describe('deleteIntegration', () => {
    it('deletes by id, encoded, and returns nothing', async () => {
      (client.delete as jest.Mock).mockResolvedValue({});

      await expect(service.deleteIntegration('a/b')).resolves.toBeUndefined();
      expect(client.delete).toHaveBeenCalledWith('/v3/ingestion/integrations/a%2Fb');
    });
  });

  describe('listStreams', () => {
    it('returns the response as served, fields included', async () => {
      const served = { succeeded: true, streams: [{ name: 'customers', fields: { id: {} } }] };
      (client.get as jest.Mock).mockResolvedValue(served);

      await expect(service.listStreams(INTEGRATION_ID)).resolves.toBe(served);
      expect(client.get).toHaveBeenCalledWith(
        `/v3/ingestion/integrations/${INTEGRATION_ID}/streams`,
      );
    });

    it('asks the server to bypass its cache on refresh', async () => {
      (client.get as jest.Mock).mockResolvedValue({ succeeded: true });

      await service.listStreams(INTEGRATION_ID, { refresh: true });

      expect(client.get).toHaveBeenCalledWith(
        `/v3/ingestion/integrations/${INTEGRATION_ID}/streams?forceRefresh=true`,
      );
    });

    // An unreachable data source is an answer, not an exception.
    it('returns an unsuccessful answer instead of throwing', async () => {
      (client.get as jest.Mock).mockResolvedValue({
        succeeded: false,
        error: 'connection refused',
      });

      await expect(service.listStreams(INTEGRATION_ID)).resolves.toEqual({
        succeeded: false,
        error: 'connection refused',
      });
    });
  });

  describe('target objects', () => {
    it('lists the target objects', async () => {
      (client.get as jest.Mock).mockResolvedValue({
        target_object_definitions: [{ id: 'contacts.contact' }],
      });

      await expect(service.listTargetObjects()).resolves.toEqual([{ id: 'contacts.contact' }]);
      expect(client.get).toHaveBeenCalledWith('/v3/ingestion/target-object-definitions');
    });

    it('unwraps the attributes and their required groups', async () => {
      const attributes = {
        attribute_definitions: [{ key: 'email' }],
        required_attribute_definition_id_groups: [{ attribute_definition_ids: ['email'] }],
      };
      (client.get as jest.Mock).mockResolvedValue({
        target_object_attribute_definitions: attributes,
      });

      await expect(service.listTargetAttributes('contacts.contact')).resolves.toBe(attributes);
      expect(client.get).toHaveBeenCalledWith(
        '/v3/ingestion/target-object-definitions/contacts.contact/attributes',
      );
    });

    it('treats an answer with no attributes as empty', async () => {
      (client.get as jest.Mock).mockResolvedValue({});

      await expect(service.listTargetAttributes('contacts.contact')).resolves.toEqual({
        attribute_definitions: [],
        required_attribute_definition_id_groups: [],
      });
    });

    it('lists the associations of a target object', async () => {
      (client.get as jest.Mock).mockResolvedValue({
        association_definitions: [{ cardinality: 'n-1' }],
      });

      await expect(service.listTargetAssociations('contacts.contact')).resolves.toEqual([
        { cardinality: 'n-1' },
      ]);
      expect(client.get).toHaveBeenCalledWith(
        '/v3/ingestion/target-object-definitions/contacts.contact/associations',
      );
    });
  });

  describe('sources', () => {
    it('lists the sources of an integration', async () => {
      (client.get as jest.Mock).mockResolvedValue({ sources: [{ id: SOURCE_ID }] });

      await expect(service.listSources(INTEGRATION_ID)).resolves.toEqual([{ id: SOURCE_ID }]);
      expect(client.get).toHaveBeenCalledWith(
        `/v3/ingestion/integrations/${INTEGRATION_ID}/sources`,
      );
    });

    it('asks for failure details only when told to', async () => {
      (client.get as jest.Mock).mockResolvedValue({ sources: [] });

      await service.listSources(INTEGRATION_ID, { withFailureDetails: true });

      expect(client.get).toHaveBeenCalledWith(
        `/v3/ingestion/integrations/${INTEGRATION_ID}/sources?with_failure_details=true`,
      );
    });

    it('fetches and deletes one source by its path', async () => {
      (client.get as jest.Mock).mockResolvedValue({ id: SOURCE_ID });
      (client.delete as jest.Mock).mockResolvedValue({});
      const path = `/v3/ingestion/integrations/${INTEGRATION_ID}/sources/${SOURCE_ID}`;

      await expect(service.getSource(INTEGRATION_ID, SOURCE_ID)).resolves.toEqual({
        id: SOURCE_ID,
      });
      await expect(service.deleteSource(INTEGRATION_ID, SOURCE_ID)).resolves.toBeUndefined();

      expect(client.get).toHaveBeenCalledWith(path);
      expect(client.delete).toHaveBeenCalledWith(path);
    });
  });

  describe('syncs', () => {
    const SYNCS_PATH = `/v3/ingestion/integrations/${INTEGRATION_ID}/sources/${SOURCE_ID}/syncs`;
    const sync = (job_id: number) => ({ job_id });

    it('returns the first page and says older syncs exist', async () => {
      (client.get as jest.Mock).mockResolvedValue({
        syncs: [sync(3), sync(2)],
        next_page_token: 'MTAw',
      });

      await expect(service.listSyncs(INTEGRATION_ID, SOURCE_ID, 2)).resolves.toEqual({
        syncs: [sync(3), sync(2)],
        hasMore: true,
      });
      expect(client.get).toHaveBeenCalledTimes(1);
      expect(client.get).toHaveBeenCalledWith(`${SYNCS_PATH}?pageSize=2`);
    });

    it('follows next_page_token until the limit is met', async () => {
      (client.get as jest.Mock)
        .mockResolvedValueOnce({ syncs: [sync(4), sync(3)], next_page_token: 'p2' })
        .mockResolvedValueOnce({ syncs: [sync(2)], next_page_token: 'p3' });

      const result = await service.listSyncs(INTEGRATION_ID, SOURCE_ID, 3);

      expect(result.syncs.map((s) => s.job_id)).toEqual([4, 3, 2]);
      expect(result.hasMore).toBe(true);
      expect(client.get).toHaveBeenNthCalledWith(2, `${SYNCS_PATH}?pageSize=1&pageToken=p2`);
    });

    it('stops at the end of the history and says nothing more exists', async () => {
      (client.get as jest.Mock).mockResolvedValue({ syncs: [sync(1)] });

      await expect(service.listSyncs(INTEGRATION_ID, SOURCE_ID, 20)).resolves.toEqual({
        syncs: [sync(1)],
        hasMore: false,
      });
    });

    it('never asks for more than the API allows in one page', async () => {
      (client.get as jest.Mock).mockResolvedValue({ syncs: [] });

      await service.listSyncs(INTEGRATION_ID, SOURCE_ID, 500);

      expect(client.get).toHaveBeenCalledWith(`${SYNCS_PATH}?pageSize=100`);
    });

    it('trims a page that overshoots the limit', async () => {
      (client.get as jest.Mock).mockResolvedValue({ syncs: [sync(3), sync(2), sync(1)] });

      await expect(service.listSyncs(INTEGRATION_ID, SOURCE_ID, 2)).resolves.toEqual({
        syncs: [sync(3), sync(2)],
        hasMore: true,
      });
    });

    it('stops when the server keeps returning the same token', async () => {
      (client.get as jest.Mock).mockResolvedValue({ syncs: [sync(1)], next_page_token: 'same' });

      const result = await service.listSyncs(INTEGRATION_ID, SOURCE_ID, 50);

      // Asked twice: the first token is new, the second is the same one again.
      expect(client.get).toHaveBeenCalledTimes(2);
      expect(result.syncs).toHaveLength(2);
      expect(result.hasMore).toBe(false);
    });

    it('fetches one sync by its numeric job id', async () => {
      (client.get as jest.Mock).mockResolvedValue({ job_id: 12345 });

      await expect(service.getSync(INTEGRATION_ID, SOURCE_ID, 12345)).resolves.toEqual({
        job_id: 12345,
      });
      expect(client.get).toHaveBeenCalledWith(`${SYNCS_PATH}/12345`);
    });

    // Failing records carry the customer's own rows.
    it('marks the error samples and the traces sensitive', async () => {
      (client.get as jest.Mock).mockResolvedValue({ items: [{ error_type: 'no_identifier' }] });
      (client.getText as jest.Mock).mockResolvedValue('a,b\n');

      await expect(service.getSyncErrorSamples(INTEGRATION_ID, SOURCE_ID, 7)).resolves.toEqual([
        { error_type: 'no_identifier' },
      ]);
      await expect(service.getSyncTraces(INTEGRATION_ID, SOURCE_ID, 7)).resolves.toBe('a,b\n');

      expect(client.get).toHaveBeenCalledWith(`${SYNCS_PATH}/7/error-samples`, {
        sensitive: true,
      });
      expect(client.getText).toHaveBeenCalledWith(`${SYNCS_PATH}/7/detailed-traces`, {
        sensitive: true,
      });
    });

    it('treats an answer with no items as no samples', async () => {
      (client.get as jest.Mock).mockResolvedValue({});

      await expect(service.getSyncErrorSamples(INTEGRATION_ID, SOURCE_ID, 7)).resolves.toEqual([]);
    });
  });

  describe('CEL formulas', () => {
    const FIELDS = { email: { type: 'string' } };

    it('posts the fields for the editor configuration and returns it as served', async () => {
      const served = { operators: [], functions: [{ id: 'size' }], variables: [{ name: 'email' }] };
      (client.post as jest.Mock).mockResolvedValue(served);

      await expect(service.getCelConfig(FIELDS)).resolves.toBe(served);
      expect(client.post).toHaveBeenCalledWith('/v3/ingestion/cel-editor/config', {
        fields: FIELDS,
      });
    });

    // The formulas are plain strings: the service's own code decodes them as such.
    it('posts the fields and the formulas, unwrapped, to be validated in one batch', async () => {
      const served = { results: { full_name: { is_valid: true } } };
      (client.post as jest.Mock).mockResolvedValue(served);

      await expect(service.validateFormulas(FIELDS, { full_name: 'email' })).resolves.toBe(served);
      expect(client.post).toHaveBeenCalledWith('/v3/ingestion/validate-data-preparations', {
        fields: FIELDS,
        formulas: { full_name: 'email' },
      });
    });

    // An invalid formula is an answer.
    it('returns invalid formulas instead of throwing', async () => {
      const served = {
        results: { bad: { is_valid: false, errors: [{ type: 'ParseError' }, null] } },
      };
      (client.post as jest.Mock).mockResolvedValue(served);

      await expect(service.validateFormulas(FIELDS, { bad: '(' })).resolves.toBe(served);
    });

    it('posts to the target object and unwraps the assignable attributes', async () => {
      (client.post as jest.Mock).mockResolvedValue({
        assignable_attributes: { email: [{ key: 'email' }] },
      });

      await expect(
        service.getAssignableAttributes('contacts.contact', FIELDS, { x: 'email' }),
      ).resolves.toEqual({ email: [{ key: 'email' }] });
      expect(client.post).toHaveBeenCalledWith(
        '/v3/ingestion/target-object-definitions/contacts.contact/assignable-attributes',
        { fields: FIELDS, formulas: { x: 'email' } },
      );
    });

    it('sends an empty formula set when there are none', async () => {
      (client.post as jest.Mock).mockResolvedValue({});

      await expect(service.getAssignableAttributes('contacts.contact', FIELDS)).resolves.toEqual(
        {},
      );
      expect(client.post).toHaveBeenCalledWith(expect.any(String), {
        fields: FIELDS,
        formulas: {},
      });
    });
  });

  describe('writes', () => {
    const SPEC = { name: 'Contacts', stream_name: 'customers', mapping: [] };
    const SOURCES_PATH = `/v3/ingestion/integrations/${INTEGRATION_ID}/sources`;

    it('creates a source from the specification as given, and returns only its id', async () => {
      (client.post as jest.Mock).mockResolvedValue({ source_id: SOURCE_ID });

      await expect(service.createSource(INTEGRATION_ID, SPEC)).resolves.toBe(SOURCE_ID);
      expect(client.post).toHaveBeenCalledWith(SOURCES_PATH, { source_spec: SPEC });
    });

    it('replaces a source specification and returns nothing', async () => {
      (client.put as jest.Mock).mockResolvedValue({});

      await expect(service.updateSource(INTEGRATION_ID, SOURCE_ID, SPEC)).resolves.toBeUndefined();
      expect(client.put).toHaveBeenCalledWith(`${SOURCES_PATH}/${SOURCE_ID}`, {
        source_spec: SPEC,
      });
    });

    it.each(['sync', 'refresh'] as const)('starts a %s run, with no body', async (type) => {
      (client.post as jest.Mock).mockResolvedValue({ execution_status: 'pending' });

      await expect(service.runSource(INTEGRATION_ID, SOURCE_ID, type)).resolves.toEqual({
        execution_status: 'pending',
      });
      expect(client.post).toHaveBeenCalledWith(
        `${SOURCES_PATH}/${SOURCE_ID}/execute?syncType=${type}`,
      );
    });

    it('cancels the running sync', async () => {
      (client.post as jest.Mock).mockResolvedValue({ execution_status: 'cancelled' });

      await expect(service.cancelSource(INTEGRATION_ID, SOURCE_ID)).resolves.toEqual({
        execution_status: 'cancelled',
      });
      expect(client.post).toHaveBeenCalledWith(`${SOURCES_PATH}/${SOURCE_ID}/cancel`);
    });

    it('creates an attribute from its label and type, and unwraps the definition', async () => {
      (client.post as jest.Mock).mockResolvedValue({
        target_object_attribute_definition: { key: 'tier', label: 'Tier' },
      });

      await expect(
        service.createTargetAttribute('contacts.contact', 'Tier', { type: 'text' }),
      ).resolves.toEqual({ key: 'tier', label: 'Tier' });
      expect(client.post).toHaveBeenCalledWith(
        '/v3/ingestion/target-object-definitions/contacts.contact/attributes',
        { label: 'Tier', attribute_spec: { type: 'text' } },
      );
    });
  });

  it('exposes no connector enable/disable operation', () => {
    expect(Object.keys(service).some((k) => /enable(?!d)|disable/i.test(k))).toBe(false);
  });
});
