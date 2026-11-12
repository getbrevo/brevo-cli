import { ApiClient } from '../../api/client';
import { ApiError, CliError } from '../../lib/errors';
import { createIngestionService } from '../../services/ingestion';

function createMockClient() {
  return {
    get: jest.fn(),
    post: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
  } as unknown as ApiClient;
}

const CONNECTOR_ID = '2e4f7a9b-1c3d-5e6f-8a9b-0c1d2e3f4a5b';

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
  it('exposes no connector enable/disable operation', () => {
    expect(Object.keys(service).some((k) => /enable(?!d)|disable/i.test(k))).toBe(false);
  });
});
