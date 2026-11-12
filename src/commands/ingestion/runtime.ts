import { client } from '../../container';
import {
  clearEntitlement,
  getEntitlementCheckedAt,
  getOrganizationId,
  saveEntitlement,
} from '../../lib/config';
import { createIngestionService } from '../../services/ingestion';
import { createEnabledGate, ENTITLEMENT_FEATURE } from './enabled-gate';

/**
 * The real ingestion wiring: one service over the shared API client, and the enabled gate
 * backed by the credentials file's entitlement cache.
 *
 * Built here rather than in `container.ts` because the container is imported by every
 * command in every build — instantiating the service there would make the gated service a
 * live reference. This module is imported only by `brevo ingestion` commands, which are
 * themselves reachable only from behind `__BREVO_PREVIEW__`.
 */
export const ingestionService = createIngestionService(client);

export const ingestionGate = createEnabledGate({
  isEnabled: () => ingestionService.isEnabled(),
  getOrganizationId,
  getCheckedAt: (organizationId) => getEntitlementCheckedAt(ENTITLEMENT_FEATURE, organizationId),
  saveChecked: (organizationId, checkedAt) =>
    saveEntitlement(ENTITLEMENT_FEATURE, organizationId, checkedAt),
  clearChecked: () => clearEntitlement(ENTITLEMENT_FEATURE),
  now: () => Date.now(),
});
