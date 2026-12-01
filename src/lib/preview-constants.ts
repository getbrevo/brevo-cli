/**
 * Command references and endpoints for features that have not shipped.
 *
 * Split out of `constants.ts` because `CLI` and `ENDPOINTS` are each a single object
 * literal and esbuild cannot prune properties from one: with these inline, `brevo
 * ingestion` and the `/v3/ingestion` paths would be readable via `strings` on the
 * published binary even though no command could reach them. As separate objects spread
 * in behind `__BREVO_PREVIEW__`, they become unreachable and the bundler drops them.
 * See `lib/preview.ts` for the full argument.
 *
 * `constants.ts` types each spread as `typeof previewCli` / `typeof previewEndpoints`
 * even when it is empty, so every call site stays type-safe. That is a deliberate lie
 * about the runtime shape, and a safe one: the only code reading these keys lives in
 * modules eliminated alongside them.
 *
 * At GA, move these back into `constants.ts` and delete this file when it empties.
 */

// Read only by the gated `brevo ingestion` commands and `lang/preview-messages.ts`.
export const previewCli = {
  INGESTION: 'brevo ingestion',
} as const;

// Public ingestion API. The gateway rewrites these onto the admin API's
// `/organizations/{orgId}/...` routes using the caller's identity, so the organization
// never appears in a path the CLI builds. Only routes on the public allowlist belong here.
const INGESTION_BASE = '/v3/ingestion';

// Read only by `services/ingestion.ts`.
export const previewEndpoints = {
  // 200 `{ enabled: true }` when the organization may use ingestion, 404 when it may not.
  INGESTION_ENABLED: `${INGESTION_BASE}/enabled`,
  INGESTION_CONNECTORS: `${INGESTION_BASE}/connectors`,
  INGESTION_CONNECTOR_SPEC: (connectorId: string): string =>
    `${INGESTION_BASE}/connectors/${encodeURIComponent(connectorId)}/specification`,
  INGESTION_CONNECTOR_TEST: (connectorId: string): string =>
    `${INGESTION_BASE}/connectors/${encodeURIComponent(connectorId)}/test-configuration`,
  INGESTION_INTEGRATIONS: `${INGESTION_BASE}/integrations`,
  INGESTION_INTEGRATION: (integrationId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}`,
  INGESTION_INTEGRATION_TEST: (integrationId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/test-configuration`,
  INGESTION_INTEGRATION_STREAMS: (integrationId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/streams`,
  INGESTION_SOURCES: (integrationId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources`,
  INGESTION_SOURCE: (integrationId: string, sourceId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}`,
  INGESTION_SOURCE_EXECUTE: (integrationId: string, sourceId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}/execute`,
  INGESTION_SOURCE_CANCEL: (integrationId: string, sourceId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}/cancel`,
  INGESTION_SYNCS: (integrationId: string, sourceId: string): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}/syncs`,
  INGESTION_SYNC: (integrationId: string, sourceId: string, syncJobId: number): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}/syncs/${syncJobId}`,
  INGESTION_SYNC_ERROR_SAMPLES: (
    integrationId: string,
    sourceId: string,
    syncJobId: number,
  ): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}/syncs/${syncJobId}/error-samples`,
  INGESTION_SYNC_TRACES: (integrationId: string, sourceId: string, syncJobId: number): string =>
    `${INGESTION_BASE}/integrations/${encodeURIComponent(integrationId)}/sources/${encodeURIComponent(sourceId)}/syncs/${syncJobId}/detailed-traces`,
  // Not organization-scoped: they work on the field types and formulas in the request alone.
  INGESTION_CEL_CONFIG: `${INGESTION_BASE}/cel-editor/config`,
  INGESTION_VALIDATE_FORMULAS: `${INGESTION_BASE}/validate-data-preparations`,
  INGESTION_TARGETS: `${INGESTION_BASE}/target-object-definitions`,
  INGESTION_TARGET_ASSIGNABLE_ATTRIBUTES: (targetId: string): string =>
    `${INGESTION_BASE}/target-object-definitions/${encodeURIComponent(targetId)}/assignable-attributes`,
  INGESTION_TARGET_ATTRIBUTES: (targetId: string): string =>
    `${INGESTION_BASE}/target-object-definitions/${encodeURIComponent(targetId)}/attributes`,
  INGESTION_TARGET_ASSOCIATIONS: (targetId: string): string =>
    `${INGESTION_BASE}/target-object-definitions/${encodeURIComponent(targetId)}/associations`,
} as const;
