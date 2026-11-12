import { ApiClient } from '../api/client';
import { ENDPOINTS } from '../lib/constants';
import { ApiError, CliError } from '../lib/errors';
import { messages } from '../lang/en';
import {
  IngestionConfiguration,
  IngestionConnector,
  IngestionConnectorListResponse,
  IngestionConnectorSpec,
  IngestionConnectorSpecResponse,
  IngestionCreateIntegrationRequest,
  IngestionCreateIntegrationResponse,
  IngestionIntegration,
  IngestionIntegrationListResponse,
  IngestionTestResult,
} from '../types';

const PAGE_SIZE = 100; // the API's documented maximum

// Every call below that sends or receives a connector configuration is `sensitive`: a
// connector names its own secret fields, so the debug log cannot recognise them by key
// (see `RequestFlags` in api/client.ts).
const SENSITIVE = { sensitive: true } as const;

/**
 * Client for the public data-ingestion API (`/v3/ingestion`).
 *
 * Transport only. It does not interpret a connector spec, decide what to ask the user, or
 * choose how to present an error — those belong to the form engine and the commands. It
 * also never enables or disables a connector: that is an internal operation driven by the
 * account's subscription, and no public route exists for it.
 */
export function createIngestionService(client: ApiClient) {
  return {
    /**
     * Whether the caller's organization may use ingestion.
     *
     * The API answers 200 when enabled and 404 when not, so a 404 is the *answer* here,
     * not a failure. Any other error is rethrown: treating a 500 or a network fault as
     * "not enabled" would tell a paying customer to upgrade because of an outage.
     */
    async isEnabled(): Promise<boolean> {
      try {
        const res = await client.get<{ enabled?: boolean }>(ENDPOINTS.INGESTION_ENABLED);
        return res?.enabled === true;
      } catch (err) {
        if (err instanceof ApiError && err.statusCode === 404) return false;
        throw err;
      }
    },

    async listConnectors(): Promise<IngestionConnector[]> {
      const res = await client.get<IngestionConnectorListResponse>(ENDPOINTS.INGESTION_CONNECTORS);
      return res.connectors ?? [];
    },

    /** The connector's configuration schema, exactly as served. */
    async getConnectorSpec(connectorId: string): Promise<IngestionConnectorSpec> {
      const res = await client.get<IngestionConnectorSpecResponse>(
        ENDPOINTS.INGESTION_CONNECTOR_SPEC(connectorId),
      );
      const spec = res?.specification;
      if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) {
        throw new CliError(messages.INGESTION_SPEC_MISSING(connectorId));
      }
      return spec;
    },

    /**
     * Run the connector's connection check against a configuration. A failed check is a
     * normal result (`status: 'failed'`), not an exception — the caller decides what to
     * tell the user and whether to retry.
     */
    testConfiguration(
      connectorId: string,
      configuration: IngestionConfiguration,
    ): Promise<IngestionTestResult> {
      return client.post<IngestionTestResult>(
        ENDPOINTS.INGESTION_CONNECTOR_TEST(connectorId),
        configuration,
        SENSITIVE,
      );
    },

    /** Returns the new integration's ID — the API answers nothing else. */
    async createIntegration(request: IngestionCreateIntegrationRequest): Promise<string> {
      const res = await client.post<IngestionCreateIntegrationResponse>(
        ENDPOINTS.INGESTION_INTEGRATIONS,
        request,
        SENSITIVE,
      );
      return res.integration_id;
    },

    /** Every integration of the organization, following `next_page_token` to the end. */
    async listIntegrations(): Promise<IngestionIntegration[]> {
      const all: IngestionIntegration[] = [];
      let pageToken: string | undefined;
      const seen = new Set<string>();
      do {
        const params = new URLSearchParams({ pageSize: String(PAGE_SIZE) });
        if (pageToken) params.set('pageToken', pageToken);
        const res = await client.get<IngestionIntegrationListResponse>(
          `${ENDPOINTS.INGESTION_INTEGRATIONS}?${params}`,
          SENSITIVE,
        );
        all.push(...(res.integrations ?? []));
        pageToken = res.next_page_token || undefined;
        // A server that keeps handing back the same token would loop forever.
        if (pageToken !== undefined) {
          if (seen.has(pageToken)) break;
          seen.add(pageToken);
        }
      } while (pageToken);
      return all;
    },

    getIntegration(integrationId: string): Promise<IngestionIntegration> {
      return client.get<IngestionIntegration>(
        ENDPOINTS.INGESTION_INTEGRATION(integrationId),
        SENSITIVE,
      );
    },
  };
}

export type IngestionService = ReturnType<typeof createIngestionService>;
