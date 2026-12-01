import { ApiClient } from '../api/client';
import { ENDPOINTS } from '../lib/constants';
import { ApiError, CliError } from '../lib/errors';
import { messages } from '../lang/en';
import {
  IngestionAssignableAttributesResponse,
  IngestionCelConfig,
  IngestionConfiguration,
  IngestionConnector,
  IngestionConnectorListResponse,
  IngestionConnectorSpec,
  IngestionConnectorSpecResponse,
  IngestionCreateIntegrationRequest,
  IngestionCreateIntegrationResponse,
  IngestionCreateSourceResponse,
  IngestionCreateTargetAttributeResponse,
  IngestionIntegration,
  IngestionAttributeSpec,
  IngestionErrorSampleItem,
  IngestionExecutionResponse,
  IngestionErrorSamplesResponse,
  IngestionFieldMap,
  IngestionFormulaMap,
  IngestionFormulaValidation,
  IngestionIntegrationListResponse,
  IngestionSource,
  IngestionSourceSpec,
  IngestionSourceListItem,
  IngestionSourceListResponse,
  IngestionStreamsResponse,
  IngestionSync,
  IngestionSyncType,
  IngestionSyncListResponse,
  IngestionTargetAssociation,
  IngestionTargetAttribute,
  IngestionTargetAssociationListResponse,
  IngestionTargetAttributes,
  IngestionTargetAttributesResponse,
  IngestionTargetObject,
  IngestionTargetObjectListResponse,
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

    /**
     * Check a configuration meant to replace an existing integration's, before saving it. The
     * server compares it with what is stored, so a secret sent as the mask it returned is the
     * stored one. As with the connector check, a failed test is a normal result
     * (`status: 'failed'`), not an exception. The configuration may hold secrets, so the call
     * is `sensitive`.
     */
    testIntegrationUpdate(
      integrationId: string,
      name: string,
      configuration: IngestionConfiguration,
    ): Promise<IngestionTestResult> {
      return client.post<IngestionTestResult>(
        ENDPOINTS.INGESTION_INTEGRATION_TEST(integrationId),
        { name, configuration },
        SENSITIVE,
      );
    },

    /**
     * Replace an integration's name and configuration. The whole configuration is sent, not a
     * patch. A secret the caller does not mean to change must be left out of it: the value the
     * server returns for a secret is not the secret, and sending it back can overwrite it. The API
     * answers nothing on success.
     */
    async updateIntegration(
      integrationId: string,
      name: string,
      configuration: IngestionConfiguration,
    ): Promise<void> {
      await client.put(
        ENDPOINTS.INGESTION_INTEGRATION(integrationId),
        { name, configuration },
        SENSITIVE,
      );
    },

    /** Delete an integration and every source under it. The API answers nothing on success. */
    async deleteIntegration(integrationId: string): Promise<void> {
      await client.delete(ENDPOINTS.INGESTION_INTEGRATION(integrationId));
    },

    /**
     * The integration's streams, exactly as served. A data source that cannot be reached is
     * `succeeded: false` with an `error`, not an exception: the caller decides what to say.
     * `refresh` bypasses the server's cache.
     */
    listStreams(
      integrationId: string,
      options: { refresh?: boolean } = {},
    ): Promise<IngestionStreamsResponse> {
      const query = options.refresh ? '?forceRefresh=true' : '';
      return client.get<IngestionStreamsResponse>(
        `${ENDPOINTS.INGESTION_INTEGRATION_STREAMS(integrationId)}${query}`,
      );
    },

    async listTargetObjects(): Promise<IngestionTargetObject[]> {
      const res = await client.get<IngestionTargetObjectListResponse>(ENDPOINTS.INGESTION_TARGETS);
      return res.target_object_definitions ?? [];
    },

    async listTargetAttributes(targetId: string): Promise<IngestionTargetAttributes> {
      const res = await client.get<IngestionTargetAttributesResponse>(
        ENDPOINTS.INGESTION_TARGET_ATTRIBUTES(targetId),
      );
      return (
        res.target_object_attribute_definitions ?? {
          attribute_definitions: [],
          required_attribute_definition_id_groups: [],
        }
      );
    },

    /**
     * The CEL editor's operators, functions, variables and types for a set of fields, as
     * served. Nothing here is organization-specific: only the field types in the request.
     */
    getCelConfig(fields: IngestionFieldMap): Promise<IngestionCelConfig> {
      return client.post<IngestionCelConfig>(ENDPOINTS.INGESTION_CEL_CONFIG, { fields });
    },

    /**
     * Check every formula in one batch, since formulas may refer to each other. An invalid
     * formula is part of a normal answer (`is_valid: false` with its errors), not an
     * exception: finding and fixing them is the point of calling this.
     */
    validateFormulas(
      fields: IngestionFieldMap,
      formulas: IngestionFormulaMap,
    ): Promise<IngestionFormulaValidation> {
      return client.post<IngestionFormulaValidation>(ENDPOINTS.INGESTION_VALIDATE_FORMULAS, {
        fields,
        formulas,
      });
    },

    /**
     * For each field, and each valid formula as a field of its own, the attributes of a
     * target object that its type can fill.
     */
    async getAssignableAttributes(
      targetId: string,
      fields: IngestionFieldMap,
      formulas: IngestionFormulaMap = {},
    ): Promise<IngestionAssignableAttributesResponse['assignable_attributes']> {
      const res = await client.post<IngestionAssignableAttributesResponse>(
        ENDPOINTS.INGESTION_TARGET_ASSIGNABLE_ATTRIBUTES(targetId),
        { fields, formulas },
      );
      return res.assignable_attributes ?? {};
    },

    async listTargetAssociations(targetId: string): Promise<IngestionTargetAssociation[]> {
      const res = await client.get<IngestionTargetAssociationListResponse>(
        ENDPOINTS.INGESTION_TARGET_ASSOCIATIONS(targetId),
      );
      return res.association_definitions ?? [];
    },

    /** `withFailureDetails` asks the server to explain a failed latest sync; it is slower. */
    async listSources(
      integrationId: string,
      options: { withFailureDetails?: boolean } = {},
    ): Promise<IngestionSourceListItem[]> {
      const query = options.withFailureDetails ? '?with_failure_details=true' : '';
      const res = await client.get<IngestionSourceListResponse>(
        `${ENDPOINTS.INGESTION_SOURCES(integrationId)}${query}`,
      );
      return res.sources ?? [];
    },

    getSource(integrationId: string, sourceId: string): Promise<IngestionSource> {
      return client.get<IngestionSource>(ENDPOINTS.INGESTION_SOURCE(integrationId, sourceId));
    },

    /**
     * Create a source from a specification, passed through as given: the server checks it
     * against the stream and the target object and answers a failure with the list of reasons
     * (`ApiError.body.details.errors`). Returns the new source's ID.
     */
    async createSource(integrationId: string, spec: IngestionSourceSpec): Promise<string> {
      const res = await client.post<IngestionCreateSourceResponse>(
        ENDPOINTS.INGESTION_SOURCES(integrationId),
        { source_spec: spec },
      );
      return res.source_id;
    },

    /** Replace a source's whole specification. The API answers nothing on success. */
    async updateSource(
      integrationId: string,
      sourceId: string,
      spec: IngestionSourceSpec,
    ): Promise<void> {
      await client.put(ENDPOINTS.INGESTION_SOURCE(integrationId, sourceId), {
        source_spec: spec,
      });
    },

    /**
     * Start a run. The server only queues it and answers `pending`: no job exists yet, so no
     * job ID can come back. Watch for it with `listSyncs`.
     */
    runSource(
      integrationId: string,
      sourceId: string,
      syncType: IngestionSyncType,
    ): Promise<IngestionExecutionResponse> {
      return client.post<IngestionExecutionResponse>(
        `${ENDPOINTS.INGESTION_SOURCE_EXECUTE(integrationId, sourceId)}?syncType=${syncType}`,
      );
    },

    /** Cancel the source's running sync. */
    cancelSource(integrationId: string, sourceId: string): Promise<IngestionExecutionResponse> {
      return client.post<IngestionExecutionResponse>(
        ENDPOINTS.INGESTION_SOURCE_CANCEL(integrationId, sourceId),
      );
    },

    /** Create a custom attribute on a target object. The type is passed through as given. */
    async createTargetAttribute(
      targetId: string,
      label: string,
      attributeSpec: IngestionAttributeSpec,
    ): Promise<IngestionTargetAttribute> {
      const res = await client.post<IngestionCreateTargetAttributeResponse>(
        ENDPOINTS.INGESTION_TARGET_ATTRIBUTES(targetId),
        { label, attribute_spec: attributeSpec },
      );
      return res.target_object_attribute_definition;
    },

    /** Delete a source and stop any sync running on it. The API answers nothing on success. */
    async deleteSource(integrationId: string, sourceId: string): Promise<void> {
      await client.delete(ENDPOINTS.INGESTION_SOURCE(integrationId, sourceId));
    },

    /**
     * The most recent syncs of a source, up to `limit`, following `next_page_token` as
     * needed. `hasMore` says whether older ones exist: a source that syncs hourly has
     * thousands, so this is a window, not the whole history.
     */
    async listSyncs(
      integrationId: string,
      sourceId: string,
      limit: number,
    ): Promise<{ syncs: IngestionSync[]; hasMore: boolean }> {
      const syncs: IngestionSync[] = [];
      let pageToken: string | undefined;
      const seen = new Set<string>();
      do {
        const params = new URLSearchParams({
          pageSize: String(Math.min(Math.max(limit - syncs.length, 1), PAGE_SIZE)),
        });
        if (pageToken) params.set('pageToken', pageToken);
        const res = await client.get<IngestionSyncListResponse>(
          `${ENDPOINTS.INGESTION_SYNCS(integrationId, sourceId)}?${params}`,
        );
        syncs.push(...(res.syncs ?? []));
        pageToken = res.next_page_token || undefined;
        // A server that keeps handing back the same token would loop forever.
        if (pageToken !== undefined) {
          if (seen.has(pageToken)) {
            pageToken = undefined;
            break;
          }
          seen.add(pageToken);
        }
      } while (pageToken && syncs.length < limit);
      return {
        syncs: syncs.slice(0, limit),
        hasMore: pageToken !== undefined || syncs.length > limit,
      };
    },

    getSync(integrationId: string, sourceId: string, syncJobId: number): Promise<IngestionSync> {
      return client.get<IngestionSync>(
        ENDPOINTS.INGESTION_SYNC(integrationId, sourceId, syncJobId),
      );
    },

    /**
     * Failing records of a sync, grouped by error type and field. The records carry the
     * customer's own row data, so the call is `sensitive`: `--debug` withholds the body.
     */
    async getSyncErrorSamples(
      integrationId: string,
      sourceId: string,
      syncJobId: number,
    ): Promise<IngestionErrorSampleItem[]> {
      const res = await client.get<IngestionErrorSamplesResponse>(
        ENDPOINTS.INGESTION_SYNC_ERROR_SAMPLES(integrationId, sourceId, syncJobId),
        SENSITIVE,
      );
      return res.items ?? [];
    },

    /** The sync's detailed trace log as CSV text. Row data again, so `sensitive`. */
    getSyncTraces(integrationId: string, sourceId: string, syncJobId: number): Promise<string> {
      return client.getText(
        ENDPOINTS.INGESTION_SYNC_TRACES(integrationId, sourceId, syncJobId),
        SENSITIVE,
      );
    },
  };
}

export type IngestionService = ReturnType<typeof createIngestionService>;
