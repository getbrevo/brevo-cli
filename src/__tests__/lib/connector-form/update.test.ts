import { buildForm, mergeConfiguration, omitUntouchedSecrets } from '../../../lib/connector-form';
import { databaseSpec, fileSpec } from './fixtures';

const db = buildForm(databaseSpec);

// What the server hands back: secrets masked, and a key this form has never heard of.
const MASK = '**********';
const current = {
  host: 'old.example.com',
  port: 5433,
  database: 'analytics',
  username: 'etl_user',
  password: MASK,
  jdbc_url_params: 'a=b',
  ssl_mode: { mode: 'disable' },
  tunnel_method: { tunnel_method: 'NO_TUNNEL' },
  added_by_the_platform: 'keep me',
};

describe('connector-form: mergeConfiguration', () => {
  describe('a partial change', () => {
    it('changes only what was supplied and carries everything else over as it was', () => {
      const { configuration, errors } = mergeConfiguration(db, current, {
        host: 'new.example.com',
      });

      expect(errors).toEqual([]);
      expect(configuration).toEqual({ ...current, host: 'new.example.com' });
    });

    it('is not an error that most required fields were not supplied', () => {
      const { configuration, errors } = mergeConfiguration(db, current, {});

      expect(errors).toEqual([]);
      expect(configuration).toEqual(current);
    });

    // The server returns the mask, and sending it back is how a secret is kept.
    it('keeps a masked secret exactly as given, without validating or dropping it', () => {
      const { configuration } = mergeConfiguration(db, current, { host: 'new.example.com' });

      expect(configuration.password).toBe(MASK);
    });

    it('does not invent a default for a field it was not asked about', () => {
      const { port: _port, ...withoutPort } = current;

      const { configuration } = mergeConfiguration(db, withoutPort, { host: 'new.example.com' });

      expect(configuration).not.toHaveProperty('port');
    });

    it('keeps a key the form does not know', () => {
      const { configuration } = mergeConfiguration(db, current, { host: 'new.example.com' });

      expect(configuration.added_by_the_platform).toBe('keep me');
    });

    it('replaces a secret when a new one is supplied', () => {
      const { configuration, errors } = mergeConfiguration(db, current, {
        password: 'new-secret-placeholder',
      });

      expect(errors).toEqual([]);
      expect(configuration.password).toBe('new-secret-placeholder');
    });

    it('applies the same normalisation as a new configuration does', () => {
      const { configuration } = mergeConfiguration(db, current, { start_date: '2026-01-02' });

      expect(configuration.start_date).toBe('2026-01-02T00:00:00Z');
    });
  });

  describe('what is reported', () => {
    it('names a value of the wrong kind, without the value', () => {
      const { errors } = mergeConfiguration(db, current, { port: 'PLACEHOLDER-NOT-A-NUMBER' });

      expect(errors).toHaveLength(1);
      expect(errors[0]!.path).toEqual(['port']);
      expect(JSON.stringify(errors)).not.toContain('PLACEHOLDER-NOT-A-NUMBER');
    });

    it('names a value out of range', () => {
      const { errors } = mergeConfiguration(db, current, { port: 70000 });

      expect(errors.map((error) => error.path)).toEqual([['port']]);
    });

    it('names a field the connector does not have', () => {
      const { errors } = mergeConfiguration(db, current, { hots: 'typo.example.com' });

      expect(errors.map((error) => error.path)).toEqual([['hots']]);
    });

    it('does not apply a value that failed validation', () => {
      const { configuration } = mergeConfiguration(db, current, { port: 70000 });

      expect(configuration.port).toBe(5433);
    });
  });

  describe('clearing', () => {
    it('removes an optional field given a blank value', () => {
      const { configuration, errors } = mergeConfiguration(db, current, { jdbc_url_params: '' });

      expect(errors).toEqual([]);
      expect(configuration).not.toHaveProperty('jdbc_url_params');
    });

    it('refuses to clear a required field, and leaves it as it was', () => {
      const { configuration, errors } = mergeConfiguration(db, current, { host: '' });

      expect(errors).toEqual([{ path: ['host'], message: 'is required and cannot be cleared' }]);
      expect(configuration.host).toBe('old.example.com');
    });
  });

  describe('oneOf', () => {
    const verifying = {
      ...current,
      ssl_mode: { mode: 'verify-full', ca_certificate: MASK },
    };

    it('changes a field of the branch it is already on, keeping the rest of that branch', () => {
      const { configuration, errors } = mergeConfiguration(db, verifying, {
        ssl_mode: { client_key_password: 'pw-placeholder' },
      });

      expect(errors).toEqual([]);
      expect(configuration.ssl_mode).toEqual({
        mode: 'verify-full',
        ca_certificate: MASK,
        client_key_password: 'pw-placeholder',
      });
    });

    it('replaces the branch when the change switches to another, not merging into the old one', () => {
      const { configuration, errors } = mergeConfiguration(
        db,
        {
          ...verifying,
          ssl_mode: { mode: 'verify-full', ca_certificate: MASK, client_key_password: 'x' },
        },
        { ssl_mode: { mode: 'disable' } },
      );

      expect(errors).toEqual([]);
      expect(configuration.ssl_mode).toEqual({ mode: 'disable' });
    });

    it('takes the new branch whole, defaults included, when switching to one with fields', () => {
      const { configuration, errors } = mergeConfiguration(db, current, {
        tunnel_method: {
          tunnel_method: 'SSH_KEY_AUTH',
          tunnel_host: 'bastion.example.com',
          ssh_key: 'key-placeholder',
        },
      });

      expect(errors).toEqual([]);
      expect(configuration.tunnel_method).toEqual({
        tunnel_method: 'SSH_KEY_AUTH',
        tunnel_host: 'bastion.example.com',
        tunnel_port: 22,
        ssh_key: 'key-placeholder',
      });
    });

    // The new branch replaces the old, so it has to be complete.
    it('requires the new branch to be complete', () => {
      const { errors } = mergeConfiguration(db, current, {
        tunnel_method: { tunnel_method: 'SSH_KEY_AUTH' },
      });

      expect(errors.map((error) => error.path).sort()).toEqual([
        ['tunnel_method', 'ssh_key'],
        ['tunnel_method', 'tunnel_host'],
      ]);
    });

    it('names a branch that does not exist', () => {
      const { errors } = mergeConfiguration(db, current, { ssl_mode: { mode: 'nope' } });

      expect(errors.map((error) => error.path)).toEqual([['ssl_mode', 'mode']]);
    });
  });
});

describe('connector-form: omitUntouchedSecrets', () => {
  const withSecrets = {
    ...current,
    ssl_mode: { mode: 'verify-full', ca_certificate: MASK, client_key_password: MASK },
    tunnel_method: {
      tunnel_method: 'SSH_KEY_AUTH',
      tunnel_host: 'jump.example.com',
      ssh_key: MASK,
    },
  };

  it('removes every secret the change did not supply, at any depth', () => {
    const out = omitUntouchedSecrets(db, withSecrets, {});

    expect(out).not.toHaveProperty('password');
    expect(out.ssl_mode).toEqual({ mode: 'verify-full' });
    expect(out.tunnel_method).toEqual({
      tunnel_method: 'SSH_KEY_AUTH',
      tunnel_host: 'jump.example.com',
    });
  });

  it('leaves everything that is not a secret, including keys the form does not know', () => {
    const out = omitUntouchedSecrets(db, withSecrets, {});

    expect(out).toMatchObject({
      host: 'old.example.com',
      port: 5433,
      jdbc_url_params: 'a=b',
      added_by_the_platform: 'keep me',
    });
  });

  it('keeps a secret the change supplies, and removes only the others', () => {
    const merged = { ...withSecrets, password: 'a-new-password' };
    const out = omitUntouchedSecrets(db, merged, { password: 'a-new-password' });

    expect(out.password).toBe('a-new-password');
    expect(out.ssl_mode).toEqual({ mode: 'verify-full' });
  });

  it('keeps a nested secret that was supplied', () => {
    const merged = {
      ...withSecrets,
      tunnel_method: { ...withSecrets.tunnel_method, ssh_key: 'KEY' },
    };
    const out = omitUntouchedSecrets(db, merged, { tunnel_method: { ssh_key: 'KEY' } });

    expect((out.tunnel_method as Record<string, unknown>).ssh_key).toBe('KEY');
    expect(out).not.toHaveProperty('password');
  });

  it('does not change what it was given', () => {
    const copy = structuredClone(withSecrets);
    omitUntouchedSecrets(db, withSecrets, {});

    expect(withSecrets).toEqual(copy);
  });

  it('copes with a secret that is not in the configuration at all', () => {
    const { password: _password, ...without } = current;

    expect(() => omitUntouchedSecrets(db, without, {})).not.toThrow();
  });

  it('goes by what the spec marks secret, not by what a name sounds like', () => {
    const file = buildForm(fileSpec);
    const out = omitUntouchedSecrets(
      file,
      { host: 'h', user: 'u', api_token: MASK, password_policy_url: 'https://example.com/policy' },
      {},
    );

    expect(out).not.toHaveProperty('api_token');
    expect(out.password_policy_url).toBe('https://example.com/policy');
  });
});
