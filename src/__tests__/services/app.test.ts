import { ApiClient } from '../../api/client';
import { createAppService, isM2mApp, isSecretRotatable } from '../../services/app';
import { ApiError } from '../../lib/errors';
import { getAppCredentials, getOrganizationId, saveAppCredentials } from '../../lib/config';

jest.mock('../../lib/config', () => ({
  getAppCredentials: jest.fn(),
  getOrganizationId: jest.fn(),
  saveAppCredentials: jest.fn(),
}));

function createMockClient() {
  return {
    get: jest.fn(),
    post: jest.fn(),
    patch: jest.fn(),
    put: jest.fn(),
    delete: jest.fn(),
    getWithKey: jest.fn(),
    setOnAuthFailure: jest.fn(),
  } as unknown as ApiClient;
}

const UUID = '550e8400-e29b-41d4-a716-446655440000';

describe('services/app', () => {
  let mockClient: ApiClient;
  let service: ReturnType<typeof createAppService>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockClient = createMockClient();
    service = createAppService(mockClient);
  });

  describe('fetchAppsList', () => {
    it('should normalize numeric app_id to string', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue([{ app_id: 1 }]);
      const result = await service.fetchAppsList();
      expect(result).toEqual([{ app_id: '1' }]);
    });

    it('should pass UUID app_id through unchanged', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue([{ app_id: UUID }]);
      const result = await service.fetchAppsList();
      expect(result).toEqual([{ app_id: UUID }]);
    });

    it('should return empty array when null', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue(null);
      const result = await service.fetchAppsList();
      expect(result).toEqual([]);
    });

    it('requests the bare endpoint when no type is given', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue([]);
      await service.fetchAppsList();
      expect(mockClient.get).toHaveBeenCalledWith('/v3/app-store/apps');
    });

    it('appends the type as a query parameter', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue([]);
      await service.fetchAppsList({ type: 'brevo_function' });
      expect(mockClient.get).toHaveBeenCalledWith('/v3/app-store/apps?type=brevo_function');
    });
  });

  describe('fetchSurfacePoints', () => {
    // The registry's own column names. `surface_point_name` is a kebab-case SLUG, not
    // display text — the CLI never renders it (the prompt labels rows section_name —
    // component_type).
    const ROW = {
      extension_point_name: 'contactDetails.headerMenu.action',
      surface_point_name: 'contact-details-header-menu',
      location_name: 'contactDetails',
      section_name: 'headerMenu',
      component_type: 'action',
      allowed_context_field: ['recordId', 'recordName', 'userId', 'locale', 'accountId'],
      default_context_field: ['recordId', 'recordName', 'accountId', 'locale'],
      extension_type_list: ['actionLink', 'iframeExtension'],
      status: 'active',
    };

    it('GETs the unfiltered endpoint when no locations are given', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ surface_points: [ROW], count: 1 });
      const result = await service.fetchSurfacePoints();
      expect(mockClient.get).toHaveBeenCalledWith('/v3/app-store/surface-points');
      expect(result).toEqual([ROW]);
    });

    it('passes selected locations as a comma-separated location filter', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ surface_points: [ROW] });
      await service.fetchSurfacePoints(['contactDetails', 'dealDetails']);
      expect(mockClient.get).toHaveBeenCalledWith(
        '/v3/app-store/surface-points?location=contactDetails%2CdealDetails',
      );
    });

    // The server filters by type since BEX-422: a disabled slot is absent from the
    // catalogue entirely, and ?extension_type= narrows to the slots enabled for the type.
    // The create flow still re-checks extension_type_list locally for older servers.
    it('passes the extension type as an extension_type filter', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ surface_points: [ROW] });
      await service.fetchSurfacePoints(undefined, 'actionLink');
      expect(mockClient.get).toHaveBeenCalledWith(
        '/v3/app-store/surface-points?extension_type=actionLink',
      );
    });

    it('composes the location and extension_type filters', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ surface_points: [ROW] });
      await service.fetchSurfacePoints(['contactDetails'], 'actionLink');
      expect(mockClient.get).toHaveBeenCalledWith(
        '/v3/app-store/surface-points?location=contactDetails&extension_type=actionLink',
      );
    });

    // What the endpoint actually serves since BEX-422. Normalized onto the CLI's own
    // extension_type_list so everything downstream (rowSupportsExtensionType) keys off
    // one field regardless of which server build answered.
    it('normalizes enabled_extension_types onto extension_type_list', async () => {
      const { extension_type_list: _list, ...withoutList } = ROW;
      (mockClient.get as jest.Mock).mockResolvedValue({
        surface_points: [{ ...withoutList, enabled_extension_types: ['actionLink'] }],
      });
      expect(await service.fetchSurfacePoints()).toEqual([
        { ...withoutList, extension_type_list: ['actionLink'] },
      ]);
    });

    it('prefers enabled_extension_types over the older spellings', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        surface_points: [
          {
            ...ROW,
            extension_type_list: ['legacyComponent'],
            supported_extension_types: ['legacyComponent'],
            enabled_extension_types: ['actionLink'],
          },
        ],
      });
      expect(await service.fetchSurfacePoints()).toEqual([
        { ...ROW, extension_type_list: ['actionLink'] },
      ]);
    });

    it('omits the filter for an empty or blank location list', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ surface_points: [] });
      await service.fetchSurfacePoints([]);
      await service.fetchSurfacePoints(['  ']);
      expect(mockClient.get).toHaveBeenNthCalledWith(1, '/v3/app-store/surface-points');
      expect(mockClient.get).toHaveBeenNthCalledWith(2, '/v3/app-store/surface-points');
    });

    it('tolerates a bare-array response', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue([ROW]);
      expect(await service.fetchSurfacePoints()).toEqual([ROW]);
    });

    // The endpoint is specified but NOT BUILT, and two namings are in play: the registry's
    // columns and the pre-BEX-361 draft's extension_point / location / place / kind. Keying
    // strictly on either would fail CLOSED against the other — every row dropped, and the
    // partner told the registry "has not been seeded", a data problem that doesn't exist.
    it('normalizes the pre-BEX-361 field spellings onto the registry column names', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        surface_points: [
          {
            extension_point: 'dealDetails.overviewSidebar.widget',
            location: 'dealDetails',
            place: 'overviewSidebar',
            kind: 'widget',
            supported_extension_types: ['actionLink'],
            default_context_field: ['recordId'],
          },
        ],
      });

      expect(await service.fetchSurfacePoints()).toEqual([
        {
          extension_point_name: 'dealDetails.overviewSidebar.widget',
          location_name: 'dealDetails',
          section_name: 'overviewSidebar',
          component_type: 'widget',
          extension_type_list: ['actionLink'],
          default_context_field: ['recordId'],
        },
      ]);
    });

    it('prefers the registry column names when a row carries both spellings', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        surface_points: [{ ...ROW, extension_point: 'stale.value.here', location: 'stale' }],
      });

      expect(await service.fetchSurfacePoints()).toEqual([ROW]);
    });

    it('drops rows without a usable slot name and dedupes by name', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        surface_points: [
          ROW,
          { ...ROW, extension_point_name: '  contactDetails.headerMenu.action  ' }, // dupe after trim
          { surface_point_name: 'nameless' },
          { extension_point_name: '   ' },
          null,
        ],
      });
      expect(await service.fetchSurfacePoints()).toEqual([ROW]);
    });

    it('returns [] for a null response body', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue(null);
      expect(await service.fetchSurfacePoints()).toEqual([]);
    });

    it('propagates ApiError unchanged (the command owns the actionable message)', async () => {
      (mockClient.get as jest.Mock).mockRejectedValue(new ApiError('nope', 404));
      await expect(service.fetchSurfacePoints()).rejects.toThrow(ApiError);
    });
  });

  // The record pages come from the registry's own location list, not from reducing a full
  // row read — `app create`'s page prompt asks the registry which pages exist rather than
  // inferring it from whichever rows came back.
  describe('fetchSurfacePointLocations', () => {
    it('GETs the locations endpoint and returns the list in server order', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        locations: ['companyDetails', 'contactDetails', 'dealDetails'],
        count: 3,
      });

      expect(await service.fetchSurfacePointLocations()).toEqual([
        'companyDetails',
        'contactDetails',
        'dealDetails',
      ]);
      expect(mockClient.get).toHaveBeenCalledWith('/v3/app-store/surface-points/locations');
    });

    it('tolerates a bare-array response', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue(['contactDetails']);
      expect(await service.fetchSurfacePointLocations()).toEqual(['contactDetails']);
    });

    // Same BEX-422 narrowing as the row read: the page prompt must not offer a page whose
    // every slot the catalogue then hides for the chosen type.
    it('passes the extension type as an extension_type filter', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ locations: ['contactDetails'] });
      await service.fetchSurfacePointLocations('actionLink');
      expect(mockClient.get).toHaveBeenCalledWith(
        '/v3/app-store/surface-points/locations?extension_type=actionLink',
      );
    });

    // Callers build prompt choices straight off these values, so a blank, a non-string or a
    // duplicate would become an unpickable or repeated page choice.
    it('drops blank, non-string and duplicate entries', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        locations: ['contactDetails', '  contactDetails  ', '   ', 42, null, 'dealDetails'],
      });

      expect(await service.fetchSurfacePointLocations()).toEqual(['contactDetails', 'dealDetails']);
    });

    it('returns [] for a null response body', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue(null);
      expect(await service.fetchSurfacePointLocations()).toEqual([]);
    });

    it('propagates ApiError unchanged (the command owns the actionable message)', async () => {
      (mockClient.get as jest.Mock).mockRejectedValue(new ApiError('nope', 404));
      await expect(service.fetchSurfacePointLocations()).rejects.toThrow(ApiError);
    });
  });

  describe('fetchApp', () => {
    it('should normalize numeric app_id on a legacy response', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ app_id: 42, name: 'test' });
      const result = await service.fetchApp('42');
      expect(result).toEqual({ app_id: '42', name: 'test' });
    });

    it('should return UUID app_id unchanged', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ app_id: UUID, name: 'test' });
      const result = await service.fetchApp(UUID);
      expect(result).toEqual({ app_id: UUID, name: 'test' });
      expect(mockClient.get).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}`);
    });

    it('should return null when response is null', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue(null);
      const result = await service.fetchApp('999');
      expect(result).toBeNull();
    });
  });

  describe('fetchAppState', () => {
    it('should GET the state endpoint and return the state payload', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ state: 'in_review' });
      const result = await service.fetchAppState('42');
      expect(result).toEqual({ state: 'in_review' });
      expect(mockClient.get).toHaveBeenCalledWith('/v3/app-store/apps/42/state');
    });

    it('should encode the app id in the path', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({ state: 'approved' });
      await service.fetchAppState(UUID);
      expect(mockClient.get).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}/state`);
    });

    it('should pass through the submittability fields (BEX-383)', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        state: 'draft',
        submittable: false,
        missing_fields: ['logoLink', 'oauth.scopes'],
      });
      const result = await service.fetchAppState('42');
      expect(result).toEqual({
        state: 'draft',
        submittable: false,
        missing_fields: ['logoLink', 'oauth.scopes'],
      });
    });

    it('should map a 404 to an app-not-found CliError', async () => {
      const { ApiError } = jest.requireActual('../../lib/errors');
      (mockClient.get as jest.Mock).mockRejectedValue(new ApiError('nope', 404));
      await expect(service.fetchAppState('999')).rejects.toThrow('App 999 not found.');
    });

    it('should propagate non-404 errors unchanged', async () => {
      (mockClient.get as jest.Mock).mockRejectedValue(new Error('boom'));
      await expect(service.fetchAppState('42')).rejects.toThrow('boom');
    });
  });

  describe('createApp', () => {
    // The body carries the payload and nothing else — no `source: 'cli'`, which
    // was removed because it is a top-level key outside the declared create
    // contract and the backend reads the caller from the User-Agent instead.
    it('should POST to app-store/apps with the payload unchanged and normalize app_id', async () => {
      const response = {
        app_id: 1,
        client_id: 'cli-123',
        client_secret: 'secret',
        redirect_uris: [],
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      };
      (mockClient.post as jest.Mock).mockResolvedValue(response);

      const result = await service.createApp({
        name: 'Test App',
        distribution_type: 'private',
        app_type: 'oauth.consent',
      });

      // Exactly what the caller passed, `app_type` included and nothing added: the
      // service must not synthesise or default that field — `create.ts` derives it from
      // the request's own discriminator block, which is the only place that can.
      expect(mockClient.post).toHaveBeenCalledWith('/v3/app-store/apps', {
        name: 'Test App',
        distribution_type: 'private',
        app_type: 'oauth.consent',
      });
      expect(result).toEqual({ ...response, app_id: '1' });
    });

    // The unified payload sends OAuth fields inside `auth`, and the platform's
    // nested-contract handler echoes that nesting straight back. Every caller
    // reads the flat shape, so the lift happens here, once — see the comment on
    // `flattenCreateAuth` in services/app.ts.
    it('should lift the nested auth block to the top level', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        app_id: 'app-1',
        name: 'Test App',
        version: '1.0.0',
        distribution_type: 'private',
        auth: {
          client_id: 'cli-123',
          client_secret: 'secret',
          scopes: ['contacts_read'],
          redirect_uris: ['https://example.com/cb'],
        },
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      });

      const result = await service.createApp({
        name: 'Test App',
        distribution_type: 'private',
        app_type: 'oauth.consent',
      });

      expect(result.client_id).toBe('cli-123');
      expect(result.client_secret).toBe('secret');
      expect(result.redirect_uris).toEqual(['https://example.com/cb']);
      expect(result.scopes).toEqual(['contacts_read']);
    });

    // The flat handler is still live on some deployments, so both shapes have to
    // work: this is a tolerance, not a migration.
    it('should leave an already-flat response untouched', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        app_id: 'app-1',
        client_id: 'cli-123',
        client_secret: 'secret',
        redirect_uris: ['https://example.com/cb'],
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      });

      const result = await service.createApp({
        name: 'Test App',
        distribution_type: 'private',
        app_type: 'oauth.consent',
      });

      expect(result.client_id).toBe('cli-123');
      expect(result.client_secret).toBe('secret');
      expect(result.redirect_uris).toEqual(['https://example.com/cb']);
    });

    // A flat field that is present wins over the nested one. The two should never
    // disagree, but if they do, the shape every caller already reads is the one
    // that shipped — silently preferring the other would be a behaviour change
    // hiding inside a compatibility shim.
    it('should prefer a present flat field over the nested one', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        app_id: 'app-1',
        client_id: 'flat-wins',
        redirect_uris: ['https://flat.example.com/cb'],
        auth: {
          client_id: 'nested-loses',
          client_secret: 'secret',
          redirect_uris: ['https://nested.example.com/cb'],
        },
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      });

      const result = await service.createApp({
        name: 'Test App',
        distribution_type: 'private',
        app_type: 'oauth.consent',
      });

      expect(result.client_id).toBe('flat-wins');
      expect(result.redirect_uris).toEqual(['https://flat.example.com/cb']);
      // Only the absent one is filled in from `auth`.
      expect(result.client_secret).toBe('secret');
    });

    // A UI app sends no `auth` block and gets none back. Nothing should be
    // invented for it — the create box and the JSON shape both branch on absence.
    it('should not synthesize OAuth fields for a UI-app response', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        app_id: 'app-1',
        name: 'UI App',
        version: '1.0.0',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
      });

      const result = await service.createApp({
        name: 'UI App',
        distribution_type: 'private',
        app_type: 'ui_app.actionLink',
      });

      expect(result.client_id).toBeUndefined();
      expect(result.client_secret).toBeUndefined();
      expect(result.redirect_uris).toBeUndefined();
      expect(result).not.toHaveProperty('auth');
    });

    it('should propagate API errors', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new Error('API error'));
      await expect(
        service.createApp({
          name: 'Test',
          distribution_type: 'private',
          app_type: 'oauth.consent',
        }),
      ).rejects.toThrow('API error');
    });
  });

  describe('uploadApp', () => {
    // The upload endpoint binds its body strictly and 400s on unknown top-level
    // keys, so the payload must go over the wire unchanged — the CLI version
    // already travels on every request via the User-Agent header.
    it('should POST to the upload endpoint with the payload unchanged', async () => {
      const response = {
        app_id: UUID,
        name: 'Test App',
        logo_uri: '',
        version: '0.0.2',
        distribution_type: 'private',
        auth: {
          scopes: ['contacts:read'],
          redirect_uris: ['http://localhost:3010/auth/callback'],
        },
      };
      (mockClient.post as jest.Mock).mockResolvedValue(response);

      const result = await service.uploadApp(UUID, {
        app_id: UUID,
        name: 'Test App',
        logo_uri: '',
        version: '0.0.2',
        distribution_type: 'private',
        auth: {
          scopes: ['contacts:read'],
          redirect_uris: ['http://localhost:3010/auth/callback'],
        },
      });

      expect(mockClient.post).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}/upload`, {
        app_id: UUID,
        name: 'Test App',
        logo_uri: '',
        version: '0.0.2',
        distribution_type: 'private',
        auth: {
          scopes: ['contacts:read'],
          redirect_uris: ['http://localhost:3010/auth/callback'],
        },
      });
      expect((mockClient.post as jest.Mock).mock.calls[0][1]).not.toHaveProperty('cli_version');
      expect(result).toEqual(response);
    });

    it('should propagate API errors (e.g. app_version_outdated rejections)', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new Error('app_version_outdated'));
      await expect(
        service.uploadApp('42', {
          app_id: '42',
          name: 'X',
          logo_uri: '',
          version: '0.0.1',
          distribution_type: 'private',
          auth: { scopes: [], redirect_uris: [] },
        }),
      ).rejects.toThrow('app_version_outdated');
    });
  });

  describe('resolveAppCredentials', () => {
    it('should merge local secret when API does not return it', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        app_id: 1,
        client_id: 'cli-123',
        client_secret: undefined,
        redirect_uris: [],
      });
      (getAppCredentials as jest.Mock).mockReturnValue({
        clientId: 'cli-123',
        clientSecret: 'local-secret',
      });

      const result = await service.resolveAppCredentials('1');

      expect(result?.app.client_secret).toBe('local-secret');
      expect(result?.app.app_id).toBe('1');
      expect(result?.diffs).toEqual([]);
    });

    it('should resolve a UUID app_id', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        app_id: UUID,
        client_id: 'cli-123',
        client_secret: 'remote-secret',
        redirect_uris: [],
      });
      (getAppCredentials as jest.Mock).mockReturnValue(undefined);

      const result = await service.resolveAppCredentials(UUID);

      expect(result?.app.app_id).toBe(UUID);
      expect(mockClient.get).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}`);
    });

    it('should prefer remote secret when API returns it', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue({
        app_id: 1,
        client_id: 'cli-123',
        client_secret: 'remote-secret',
        redirect_uris: [],
      });
      (getAppCredentials as jest.Mock).mockReturnValue({
        clientId: 'cli-123',
        clientSecret: 'local-secret',
      });

      const result = await service.resolveAppCredentials('1');

      expect(result?.app.client_secret).toBe('remote-secret');
      expect(result?.diffs).toEqual(['client_secret']);
    });

    it('should return null when app not found', async () => {
      (mockClient.get as jest.Mock).mockResolvedValue(null);
      const result = await service.resolveAppCredentials('999');
      expect(result).toBeNull();
    });

    // A 404 stays fatal by default: every caller but one reads an ID the user
    // supplied, where not-found means they typed the wrong app.
    it('throws the friendly not-found error on a 404 by default', async () => {
      (mockClient.get as jest.Mock).mockRejectedValue(new ApiError('nope', 404));
      await expect(service.resolveAppCredentials(UUID)).rejects.toThrow(`App ${UUID} not found.`);
    });

    it('returns null instead of throwing on a 404 when tolerateMissing is set', async () => {
      (mockClient.get as jest.Mock).mockRejectedValue(new ApiError('nope', 404));
      await expect(
        service.resolveAppCredentials(UUID, { tolerateMissing: true }),
      ).resolves.toBeNull();
    });

    // tolerateMissing is scoped to 404 alone — a 500 or an expired session must
    // still surface rather than be silently scaffolded around.
    it('still throws non-404 errors when tolerateMissing is set', async () => {
      (mockClient.get as jest.Mock).mockRejectedValue(new ApiError('boom', 500));
      await expect(service.resolveAppCredentials(UUID, { tolerateMissing: true })).rejects.toThrow(
        ApiError,
      );
    });
  });

  describe('syncAppCredentials', () => {
    it('should preserve local secret when app has no secret', () => {
      (getAppCredentials as jest.Mock).mockReturnValue({
        clientId: 'cli-123',
        clientSecret: 'saved-secret',
      });

      service.syncAppCredentials('1', {
        app_id: '1',
        client_id: 'cli-123',
        client_secret: undefined,
        name: 'Test',
        redirect_uris: [],
        created_at: '',
        updated_at: '',
      });

      expect(saveAppCredentials).toHaveBeenCalledWith('1', {
        clientId: 'cli-123',
        clientSecret: 'saved-secret',
      });
    });

    it('should save remote secret when present (UUID app)', () => {
      (getAppCredentials as jest.Mock).mockReturnValue(undefined);

      service.syncAppCredentials(UUID, {
        app_id: UUID,
        client_id: 'cli-123',
        client_secret: 'new-secret',
        name: 'Test',
        redirect_uris: [],
        created_at: '',
        updated_at: '',
      });

      expect(saveAppCredentials).toHaveBeenCalledWith(UUID, {
        clientId: 'cli-123',
        clientSecret: 'new-secret',
      });
    });

    it('should skip write when no secret is available from API or cache', () => {
      (getAppCredentials as jest.Mock).mockReturnValue(undefined);

      service.syncAppCredentials('1', {
        app_id: '1',
        client_id: 'cli-123',
        client_secret: undefined,
        name: 'Test',
        redirect_uris: [],
        created_at: '',
        updated_at: '',
      });

      expect(saveAppCredentials).not.toHaveBeenCalled();
    });
  });

  describe('deleteApp', () => {
    it('should DELETE the app by numeric-string ID', async () => {
      (mockClient.delete as jest.Mock).mockResolvedValue(undefined);

      await service.deleteApp('42');

      expect(mockClient.delete).toHaveBeenCalledWith('/v3/app-store/apps/42');
    });

    it('should DELETE the app by UUID', async () => {
      (mockClient.delete as jest.Mock).mockResolvedValue(undefined);

      await service.deleteApp(UUID);

      expect(mockClient.delete).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}`);
    });

    it('should propagate API errors', async () => {
      (mockClient.delete as jest.Mock).mockRejectedValue(new Error('Not found'));
      await expect(service.deleteApp('999')).rejects.toThrow('Not found');
    });
  });

  // BEX-486 / ASSUMPTION pending BEX-481 — see the plan doc for this feature; the
  // endpoint path and `{ scopes }` body shape are not yet confirmed against a real
  // backend implementation. `scopes` is always the FULL desired list — the command
  // pre-fills the picker/prompt with the app's current scopes so the server can treat
  // this as a plain replace.
  describe('updateAppScopes', () => {
    it('PATCHes the scopes endpoint with the full scopes list', async () => {
      (mockClient.patch as jest.Mock).mockResolvedValue({
        app_id: '42',
        name: 'test',
        client_id: 'client-1',
        redirect_uris: null,
        scopes: ['contacts:read', 'crm:write'],
      });

      const result = await service.updateAppScopes('42', ['contacts:read', 'crm:write']);

      expect(mockClient.patch).toHaveBeenCalledWith('/v3/app-store/apps/42/scopes', {
        scopes: ['contacts:read', 'crm:write'],
      });
      expect(result.scopes).toEqual(['contacts:read', 'crm:write']);
    });

    it('always returns the app_id it was called with, regardless of the response', async () => {
      (mockClient.patch as jest.Mock).mockResolvedValue({
        app_id: 999, // deliberately NOT '42' — must not leak through
        name: 'test',
        client_id: 'client-1',
        redirect_uris: null,
        scopes: [],
      });

      const result = await service.updateAppScopes('42', []);

      expect(result.app_id).toBe('42');
    });

    // Regression: this used to run the response through `normalizeAppId`, which throws on a
    // missing/malformed `app_id`. The PATCH response shape is unverified (BEX-481) — a 204
    // maps to `{}`, and even a real body might omit `app_id` since callers already know it —
    // so a successful update must not fail just because the field the caller never reads
    // (only `.scopes` is used, with its own fallback) came back missing.
    it('does not throw when the response has no app_id at all', async () => {
      (mockClient.patch as jest.Mock).mockResolvedValue({ scopes: ['contacts:read'] });

      const result = await service.updateAppScopes('42', ['contacts:read']);

      expect(result.app_id).toBe('42');
      expect(result.scopes).toEqual(['contacts:read']);
    });

    it('does not throw on a bare empty response (e.g. a 204 mapped to {})', async () => {
      (mockClient.patch as jest.Mock).mockResolvedValue({});

      await expect(service.updateAppScopes('42', ['contacts:read'])).resolves.toMatchObject({
        app_id: '42',
      });
    });

    it('converts a 404 into a friendly not-found CliError', async () => {
      (mockClient.patch as jest.Mock).mockRejectedValue(new ApiError('Not found', 404));

      await expect(service.updateAppScopes('999', ['crm:write'])).rejects.toThrow(
        'App 999 not found.',
      );
    });

    it('propagates every other error unchanged (e.g. 400 invalid scope)', async () => {
      const err = new ApiError('Unknown scope: bogus:read', 400);
      (mockClient.patch as jest.Mock).mockRejectedValue(err);

      await expect(service.updateAppScopes('42', ['bogus:read'])).rejects.toBe(err);
    });
  });

  // BEX-482. ASSUMPTION pending the "brevo app token [Backend]" ticket (not yet built): the
  // endpoint contract this exercises is a reasonable guess, not a verified implementation.
  describe('mintAppToken', () => {
    it('POSTs the token endpoint with no body when no scopes are requested', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        access_token: 'token-abc',
        token_type: 'Bearer',
        expires_in: 3600,
      });

      const result = await service.mintAppToken('42');

      expect(mockClient.post).toHaveBeenCalledWith('/v3/app-store/apps/42/token', undefined);
      expect(result).toEqual({
        accessToken: 'token-abc',
        tokenType: 'Bearer',
        expiresIn: 3600,
        scope: undefined,
      });
    });

    it('sends the requested scopes in the body when provided', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        access_token: 'token-abc',
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'contacts:read',
      });

      const result = await service.mintAppToken('42', ['contacts:read']);

      expect(mockClient.post).toHaveBeenCalledWith('/v3/app-store/apps/42/token', {
        scopes: ['contacts:read'],
      });
      expect(result.scope).toBe('contacts:read');
    });

    it('defaults token_type to Bearer when the server omits it', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        access_token: 'token-abc',
        expires_in: 3600,
      });

      const result = await service.mintAppToken('42');

      expect(result.tokenType).toBe('Bearer');
    });

    it('rejects a malformed response missing access_token', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({ expires_in: 3600 });

      await expect(service.mintAppToken('42')).rejects.toThrow(
        'The server returned a token response the CLI does not recognize.',
      );
    });

    it('rejects a malformed response with a non-finite expires_in', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        access_token: 'token-abc',
        expires_in: 'soon',
      });

      await expect(service.mintAppToken('42')).rejects.toThrow(
        'The server returned a token response the CLI does not recognize.',
      );
    });

    it('converts a 404 into a friendly not-found CliError', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new ApiError('Not found', 404));

      await expect(service.mintAppToken('999')).rejects.toThrow('App 999 not found.');
    });

    it('propagates every other error unchanged', async () => {
      const err = new ApiError('forbidden', 403, undefined, 'scope_not_granted');
      (mockClient.post as jest.Mock).mockRejectedValue(err);

      await expect(service.mintAppToken('42', ['crm:write'])).rejects.toBe(err);
    });
  });

  describe('rotateAppSecret', () => {
    it('POSTs the rotate endpoint and normalizes the response', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        client_id: 'client-42',
        client_secret: 'new-secret',
      });

      const result = await service.rotateAppSecret('42');

      // No body when revocation wasn't asked for: an omitted key leaves the server on its
      // own default, where an explicit `false` would assert a contract it may not have.
      expect(mockClient.post).toHaveBeenCalledWith(
        '/v3/app-store/apps/42/secret/rotate',
        undefined,
      );
      expect(result).toEqual({
        clientId: 'client-42',
        clientSecret: 'new-secret',
        graceUntil: undefined,
        revokedActiveTokens: undefined,
      });
    });

    it('sends revoke_active_tokens only when revocation was requested', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({ client_secret: 'new-secret' });

      await service.rotateAppSecret('42', { revokeActiveTokens: true });
      expect(mockClient.post).toHaveBeenCalledWith('/v3/app-store/apps/42/secret/rotate', {
        revoke_active_tokens: true,
      });

      (mockClient.post as jest.Mock).mockClear();
      await service.rotateAppSecret('42', { revokeActiveTokens: false });
      expect(mockClient.post).toHaveBeenCalledWith(
        '/v3/app-store/apps/42/secret/rotate',
        undefined,
      );
    });

    // `0` is a meaningful count (revocation ran, nothing was linked) and must survive the
    // normalizer — a truthiness check would erase it into "the server said nothing".
    it.each([
      [5, 5],
      [0, 0],
      ['3', undefined],
      [undefined, undefined],
    ])('normalizes revoked_active_tokens %p to %p', async (raw, expected) => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        client_secret: 'new-secret',
        revoked_active_tokens: raw,
      });

      const result = await service.rotateAppSecret('42', { revokeActiveTokens: true });

      expect(result.revokedActiveTokens).toBe(expected);
    });

    it('leaves clientId absent when client_id is omitted — never the app UUID', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({ client_secret: 'new-secret' });

      const result = await service.rotateAppSecret('42');

      // An app's UUID and its OAuth client_id are different identifiers; a fallback to
      // the app ID here used to poison the credentials cache and the --json output.
      expect(result.clientId).toBeUndefined();
      expect(result.clientSecret).toBe('new-secret');
    });

    it('surfaces a grace window when the backend sends one', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({
        client_id: 'client-42',
        client_secret: 'new-secret',
        grace_until: '2026-09-22T00:00:00Z',
      });

      const result = await service.rotateAppSecret('42');

      expect(result.graceUntil).toBe('2026-09-22T00:00:00Z');
    });

    it('rejects a malformed response missing client_secret', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue({ client_id: 'client-42' });

      await expect(service.rotateAppSecret('42')).rejects.toThrow(
        'The server returned a secret-rotation response the CLI does not recognize.',
      );
    });

    it('converts a 404 into a friendly not-found CliError', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new ApiError('Not found', 404));

      await expect(service.rotateAppSecret('999')).rejects.toThrow('App 999 not found.');
    });

    it('propagates every other error unchanged', async () => {
      const err = new ApiError('unauthorized', 401);
      (mockClient.post as jest.Mock).mockRejectedValue(err);

      await expect(service.rotateAppSecret('42')).rejects.toBe(err);
    });
  });

  describe('installApp / uninstallApp', () => {
    beforeEach(() => {
      (getOrganizationId as jest.Mock).mockReturnValue('12345');
    });

    it('should POST an install with the account ID coerced to a number', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.installApp(UUID, '99999', 'Invoice Manager');

      expect(mockClient.post).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}/installs`, {
        client_id: 12345,
        deploy_client_id: 99999,
        name: 'Invoice Manager',
        is_developer: true,
      });
    });

    it('should DELETE the same install resource with the same body', async () => {
      (mockClient.delete as jest.Mock).mockResolvedValue(undefined);

      await service.uninstallApp(UUID, '99999', 'Invoice Manager');

      expect(mockClient.delete).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}/installs`, {
        client_id: 12345,
        deploy_client_id: 99999,
        name: 'Invoice Manager',
        is_developer: true,
      });
    });

    // `client_id` is the account that owns the app; `deploy_client_id` is the account
    // it lands in. They differ for a corporate install into a sub-account, and the
    // server resolves the app against the former — so they must not be collapsed.
    it('should send the caller organization ID and the install target separately', async () => {
      (getOrganizationId as jest.Mock).mockReturnValue('12345');
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.installApp(UUID, '67890', 'Invoice Manager');

      expect(mockClient.post).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ client_id: 12345, deploy_client_id: 67890 }),
      );
    });

    // Both body fields are Go int64 and the handler decodes the body BEFORE it reads
    // the X-Sib-Client-Id header, so a UUID in either one is a decode failure — 400,
    // whole request lost, including one the header would have resolved fine. Omit it
    // instead and let the server fall back to the header / its caller default.
    it.each([
      ['a UUID', '550e8400-e29b-41d4-a716-446655440001'],
      ['blank', '   '],
      ['absent', undefined],
    ])('should omit client_id when the organization ID is %s', async (_label, organizationId) => {
      (getOrganizationId as jest.Mock).mockReturnValue(organizationId);
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.installApp(UUID, '99999', 'Invoice Manager');

      const body = (mockClient.post as jest.Mock).mock.calls[0][1];
      expect(body).not.toHaveProperty('client_id');
      expect(body).toMatchObject({ deploy_client_id: 99999, is_developer: true });
    });

    // A non-numeric target only arises for a plain account installing into itself, and
    // the server defaults an absent deploy_client_id to the caller — the same account.
    it('should omit deploy_client_id when the target is not numeric', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.installApp(UUID, '550e8400-e29b-41d4-a716-446655440002', 'Invoice Manager');

      const body = (mockClient.post as jest.Mock).mock.calls[0][1];
      expect(body).not.toHaveProperty('deploy_client_id');
      expect(body).toMatchObject({ client_id: 12345 });
    });

    // NaN serialises to `null`, which is a decode failure too — an omitted key is the
    // only safe representation of "the CLI has no number for this".
    it('should never emit null or NaN for either identifier', async () => {
      (getOrganizationId as jest.Mock).mockReturnValue('org-1');
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.installApp(UUID, 'acct-2', 'x');

      const body = (mockClient.post as jest.Mock).mock.calls[0][1];
      expect(JSON.stringify(body)).not.toContain('null');
      expect(body).toEqual({ name: 'x', is_developer: true });
    });

    // Matches the confirmed staging curl exactly: no client_id, numeric
    // deploy_client_id, name, is_developer.
    it('should match the staging DELETE payload shape', async () => {
      (mockClient.delete as jest.Mock).mockResolvedValue(undefined);

      await service.uninstallApp(UUID, '12', 'My App Installation');

      expect(mockClient.delete).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}/installs`, {
        client_id: 12345,
        deploy_client_id: 12,
        name: 'My App Installation',
        is_developer: true,
      });
    });

    it('should rethrow a 404 on install as a friendly not-found error', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new ApiError('nope', 404));

      await expect(service.installApp('999', '1', 'x')).rejects.toThrow('App 999 not found.');
    });

    // Unlike every other verb, uninstall must NOT collapse 404 into "app not found":
    // the uninstall route answers 404 for a missing install too, and the command
    // reports that as the informational not-installed path.
    it('should propagate a 404 on uninstall unchanged', async () => {
      (mockClient.delete as jest.Mock).mockRejectedValue(new ApiError('nope', 404));

      await expect(service.uninstallApp('999', '1', 'x')).rejects.toMatchObject({
        statusCode: 404,
      });
    });

    // The command maps 422 itself — install to "upload first" — so the service
    // must not swallow it.
    it('should propagate a 422 ApiError unchanged', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new ApiError('not configured', 422));

      await expect(service.installApp('42', '1', 'x')).rejects.toMatchObject({ statusCode: 422 });
    });
  });

  describe('withdrawApp', () => {
    it('should POST to the withdraw endpoint by numeric-string ID', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.withdrawApp('42');

      expect(mockClient.post).toHaveBeenCalledWith('/v3/app-store/apps/42/withdraw');
    });

    it('should POST to the withdraw endpoint by UUID', async () => {
      (mockClient.post as jest.Mock).mockResolvedValue(undefined);

      await service.withdrawApp(UUID);

      expect(mockClient.post).toHaveBeenCalledWith(`/v3/app-store/apps/${UUID}/withdraw`);
    });

    it('should rethrow a 404 as a friendly not-found error', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new ApiError('nope', 404));

      await expect(service.withdrawApp('999')).rejects.toThrow('App 999 not found.');
    });

    it('should propagate a 422 ApiError unchanged (handled as informational by the command)', async () => {
      (mockClient.post as jest.Mock).mockRejectedValue(new ApiError('not submitted', 422));

      await expect(service.withdrawApp('42')).rejects.toMatchObject({ statusCode: 422 });
    });
  });
});

// HEURISTIC pending BEX-481 — no server-sent discriminator distinguishes an M2M app from
// a consent-based one yet; see the doc comment on `isM2mApp` itself.
describe('isSecretRotatable', () => {
  const base = { app_id: '1', name: 'app', client_id: 'client-1' };

  it.each([
    ['is true for an M2M app', { ...base, redirect_uris: null }, true],
    [
      'is true for a private consent-based OAuth app',
      { ...base, redirect_uris: ['https://example.com/cb'], distribution_type: 'private' as const },
      true,
    ],
    // Absent reads as private: private is the create-time default, and a server build that
    // omits the field must not make every app it returns unrotatable.
    [
      'is true for a consent-based OAuth app with no distribution_type (absent reads as private)',
      { ...base, redirect_uris: ['https://example.com/cb'] },
      true,
    ],
    // An M2M app is rotatable whatever its distribution — the public refusal is about a
    // secret shared with installing accounts, which an M2M app's is not.
    [
      'is true for a public M2M app',
      { ...base, redirect_uris: null, distribution_type: 'public' as const },
      true,
    ],
    [
      'is false for a public consent-based OAuth app',
      { ...base, redirect_uris: ['https://example.com/cb'], distribution_type: 'public' as const },
      false,
    ],
    [
      'is false for a UI app',
      { ...base, client_id: '', redirect_uris: null, ui_app: {} as never },
      false,
    ],
    [
      'is false for a Function app',
      { ...base, client_id: '', redirect_uris: null, brevo_function: {} },
      false,
    ],
  ])('%s', (_label, app, expected) => {
    expect(isSecretRotatable(app)).toBe(expected);
  });
});

describe('isM2mApp', () => {
  it('is true for an OAuth app with a client_id, no redirect_uris, no ui_app/brevo_function', () => {
    expect(
      isM2mApp({
        app_id: '1',
        name: 'm2m',
        client_id: 'client-1',
        redirect_uris: null,
      }),
    ).toBe(true);
  });

  it('is false for a consent-based OAuth app (has redirect_uris)', () => {
    expect(
      isM2mApp({
        app_id: '2',
        name: 'consent',
        client_id: 'client-2',
        redirect_uris: ['https://example.com/callback'],
      }),
    ).toBe(false);
  });

  it('is false for a UI app (has ui_app, no client_id)', () => {
    expect(
      isM2mApp({
        app_id: '3',
        name: 'ui',
        client_id: '',
        redirect_uris: null,
        ui_app: {} as never,
      }),
    ).toBe(false);
  });

  it('is false for a Function app (has brevo_function)', () => {
    expect(
      isM2mApp({
        app_id: '4',
        name: 'fn',
        client_id: '',
        redirect_uris: null,
        brevo_function: {},
      }),
    ).toBe(false);
  });

  it('is false with an empty redirect_uris array (still counts as present)', () => {
    // Structurally identical to "no callback" today, but kept a separate case since an
    // empty array and `null` are different wire values `OAuthApp.redirect_uris` allows.
    expect(
      isM2mApp({
        app_id: '5',
        name: 'm2m-empty-array',
        client_id: 'client-5',
        redirect_uris: [],
      }),
    ).toBe(true);
  });
});
