import {
  buildConfiguration,
  buildForm,
  redactConfiguration,
  REDACTED,
  secretPaths,
  selectedBranch,
  rootNodes,
} from '../../../lib/connector-form';
import type { OneOfNode } from '../../../lib/connector-form';
import { databaseSpec, fileSpec } from './fixtures';

const db = buildForm(databaseSpec);
const files = buildForm(fileSpec);

const validDb = {
  host: 'db.example.com',
  database: 'analytics',
  username: 'etl_user',
  password: 'placeholder-secret',
};

describe('connector-form: buildConfiguration', () => {
  describe('a valid set of answers', () => {
    const result = buildConfiguration(db, validDb);

    it('has no errors', () => {
      expect(result.errors).toEqual([]);
    });

    it('applies a field’s default when nothing was answered', () => {
      expect(result.configuration.port).toBe(5432);
    });

    it('leaves unset optional fields out', () => {
      expect(result.configuration).not.toHaveProperty('schemas');
      expect(result.configuration).not.toHaveProperty('start_date');
      expect(result.configuration).not.toHaveProperty('jdbc_url_params');
    });

    // As the platform's form sends: a oneOf always carries its discriminator.
    it('selects the first branch of a oneOf and writes its discriminator', () => {
      expect(result.configuration.ssl_mode).toEqual({ mode: 'disable' });
      expect(result.configuration.tunnel_method).toEqual({ tunnel_method: 'NO_TUNNEL' });
    });
  });

  describe('oneOf', () => {
    it('follows the selected branch and its fields', () => {
      const { configuration, errors } = buildConfiguration(db, {
        ...validDb,
        ssl_mode: { mode: 'verify-full', ca_certificate: 'PEM-PLACEHOLDER' },
      });
      expect(errors).toEqual([]);
      expect(configuration.ssl_mode).toEqual({
        mode: 'verify-full',
        ca_certificate: 'PEM-PLACEHOLDER',
      });
    });

    it('requires the selected branch’s required fields', () => {
      const { errors } = buildConfiguration(db, { ...validDb, ssl_mode: { mode: 'verify-full' } });
      expect(errors).toEqual([{ path: ['ssl_mode', 'ca_certificate'], message: 'is required' }]);
    });

    it('does not require fields of a branch that is not selected', () => {
      const { errors } = buildConfiguration(db, { ...validDb, ssl_mode: { mode: 'disable' } });
      expect(errors).toEqual([]);
    });

    it('rejects a branch that does not exist, and lists the real ones', () => {
      const { errors } = buildConfiguration(db, { ...validDb, ssl_mode: { mode: 'bogus' } });
      expect(errors).toEqual([
        { path: ['ssl_mode', 'mode'], message: 'must be one of: disable, verify-full' },
      ]);
    });

    // Silently dropping it would send a connection the user thinks is encrypted unencrypted.
    it('rejects an answer that belongs to a branch that is not selected', () => {
      const { errors } = buildConfiguration(db, {
        ...validDb,
        ssl_mode: { mode: 'disable', ca_certificate: 'PEM-PLACEHOLDER' },
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]!.path).toEqual(['ssl_mode', 'ca_certificate']);
      expect(errors[0]!.message).toContain('not a field of this connector');
    });

    it('selectedBranch reports a choice that does not exist', () => {
      const node = rootNodes(db).find((n) => n.key === 'ssl_mode') as OneOfNode;
      expect(selectedBranch(node, { mode: 'verify-full' })).toMatchObject({
        branch: { value: 'verify-full' },
        invalid: false,
      });
      expect(selectedBranch(node, undefined)).toMatchObject({
        branch: { value: 'disable' },
        invalid: false,
      });
      expect(selectedBranch(node, { mode: 'nope' })).toMatchObject({ invalid: true });
    });
  });

  describe('required fields', () => {
    it('reports every missing one, not just the first', () => {
      const { errors } = buildConfiguration(db, {});
      expect(errors.map((e) => e.path.join('.'))).toEqual([
        'host',
        'database',
        'username',
        'password',
      ]);
      expect(errors.every((e) => e.message === 'is required')).toBe(true);
    });

    it.each([undefined, null, ''])('treats %j as missing', (blank) => {
      const { errors } = buildConfiguration(db, { ...validDb, host: blank });
      expect(errors).toEqual([{ path: ['host'], message: 'is required' }]);
    });

    it('lets a default satisfy a required field', () => {
      // `port` is required and was not answered; its default fills it.
      expect(buildConfiguration(db, validDb).errors).toEqual([]);
    });
  });

  describe('unknown fields', () => {
    it('rejects a field the connector does not have, naming the valid ones', () => {
      const { errors } = buildConfiguration(db, { ...validDb, hots: 'typo' });
      expect(errors).toHaveLength(1);
      expect(errors[0]!.path).toEqual(['hots']);
      expect(errors[0]!.message).toContain('Valid fields here: ');
      expect(errors[0]!.message).toContain('host');
    });

    it('rejects an unknown field inside a nested object', () => {
      const { errors } = buildConfiguration(files, {
        host: 'h',
        user: 'u',
        options: { delimiter: ';', nope: 1 },
      });
      expect(errors.map((e) => e.path.join('.'))).toEqual(['options.nope']);
    });
  });

  describe('values', () => {
    it('validates typed answers against the field', () => {
      const { errors } = buildConfiguration(db, { ...validDb, port: '5432' });
      expect(errors).toEqual([{ path: ['port'], message: 'must be a whole number' }]);
    });

    it('accepts a bare date for a date-time field and writes it as midnight UTC', () => {
      const { configuration, errors } = buildConfiguration(db, {
        ...validDb,
        start_date: '2024-05-01',
      });
      expect(errors).toEqual([]);
      expect(configuration.start_date).toBe('2024-05-01T00:00:00Z');
    });

    it('always writes a boolean, defaulting to false or to its declared default', () => {
      const { configuration } = buildConfiguration(files, { host: 'h', user: 'u' });
      expect(configuration.recursive).toBe(false);
      expect(configuration.notify).toBe(true);
    });

    it('writes a fixed value, and refuses an attempt to change it', () => {
      expect(buildConfiguration(files, { host: 'h', user: 'u' }).configuration.version).toBe('v2');
      const { errors } = buildConfiguration(files, { host: 'h', user: 'u', version: 'v3' });
      expect(errors).toEqual([
        { path: ['version'], message: 'is fixed by the connector and cannot be changed' },
      ]);
    });

    it('drops an object that ends up empty, but keeps one with content', () => {
      const bare = buildConfiguration(files, { host: 'h', user: 'u' });
      // `options` has a required `delimiter` whose default fills it, so it is present.
      expect(bare.configuration.options).toEqual({ delimiter: ',' });

      const withQuote = buildConfiguration(files, {
        host: 'h',
        user: 'u',
        options: { quote: '"' },
      });
      expect(withQuote.configuration.options).toEqual({ delimiter: ',', quote: '"' });
    });

    it('keeps an empty list when one was given', () => {
      const { configuration } = buildConfiguration(files, { host: 'h', user: 'u', ports: [] });
      expect(configuration.ports).toEqual([]);
    });
  });

  // The rule that keeps a secret out of an error line, whatever went wrong with it.
  describe('errors never carry a value', () => {
    it('for a rejected secret, a rejected enum and an unknown field alike', () => {
      const { errors } = buildConfiguration(files, {
        host: 'h',
        user: 'u',
        api_token: 12345,
        file_type: 'hunter2-bad-enum',
        'hunter2-unknown': 'hunter2-value',
      });
      expect(errors.length).toBeGreaterThanOrEqual(2);
      // The unknown key's *name* is echoed (it is a typo the user needs to see); what was
      // typed as a value never is.
      expect(JSON.stringify(errors).replace('hunter2-unknown', '')).not.toContain('hunter2');
      expect(JSON.stringify(errors)).not.toContain('12345');
    });
  });
});

describe('connector-form: redaction', () => {
  const full = {
    ...validDb,
    port: 5432,
    ssl_mode: { mode: 'verify-full', ca_certificate: 'PEM-PLACEHOLDER', client_key_password: 'kp' },
    tunnel_method: {
      tunnel_method: 'SSH_KEY_AUTH',
      tunnel_host: 'jump',
      ssh_key: 'KEY-PLACEHOLDER',
    },
  };

  it('replaces every secret value, wherever it sits, and nothing else', () => {
    const shown = redactConfiguration(db, full);
    expect(shown).toEqual({
      host: 'db.example.com',
      database: 'analytics',
      username: 'etl_user',
      password: REDACTED,
      port: 5432,
      ssl_mode: { mode: 'verify-full', ca_certificate: REDACTED, client_key_password: REDACTED },
      tunnel_method: { tunnel_method: 'SSH_KEY_AUTH', tunnel_host: 'jump', ssh_key: REDACTED },
    });
  });

  it('does not mutate what it was given', () => {
    const before = JSON.stringify(full);
    redactConfiguration(db, full);
    expect(JSON.stringify(full)).toBe(before);
  });

  it('redacts a nested object’s secret', () => {
    const shown = redactConfiguration(files, {
      host: 'h',
      options: { delimiter: ',', credentials: { secret_key: 'sk' } },
    });
    expect(shown).toEqual({
      host: 'h',
      options: { delimiter: ',', credentials: { secret_key: REDACTED } },
    });
  });

  // Data from a newer connector version may name a branch this spec does not know. Failing
  // open would print a secret; so every branch's secrets are redacted instead.
  it('redacts against every branch when the selected one is unknown', () => {
    const shown = redactConfiguration(db, {
      ssl_mode: { mode: 'from-the-future', ca_certificate: 'PEM-PLACEHOLDER' },
    });
    expect(shown).toEqual({ ssl_mode: { mode: 'from-the-future', ca_certificate: REDACTED } });
  });

  it('leaves an unset secret unset rather than inventing a mask', () => {
    expect(redactConfiguration(db, { host: 'h' })).toEqual({ host: 'h' });
    expect(redactConfiguration(db, { password: '' })).toEqual({ password: '' });
  });

  describe('maskUnknown', () => {
    const strict = { maskUnknown: true };

    it('masks a key the model has no node for, at any depth', () => {
      const shown = redactConfiguration(
        db,
        { host: 'h', api_token: 'tok', ssl_mode: { mode: 'verify-full', extra: 'x' } },
        strict,
      );
      expect(shown).toMatchObject({
        host: 'h',
        api_token: REDACTED,
        ssl_mode: { mode: 'verify-full', extra: REDACTED },
      });
    });

    it('keeps a oneOf discriminator, which no branch lists as a child', () => {
      const shown = redactConfiguration(db, full, strict);
      expect(shown).toEqual(redactConfiguration(db, full));
    });

    it('leaves an unknown key that is unset unset', () => {
      expect(redactConfiguration(db, { unknown: '' }, strict)).toEqual({ unknown: '' });
    });

    it('is off by default, as before', () => {
      expect(redactConfiguration(db, { api_token: 'tok' })).toEqual({ api_token: 'tok' });
    });
  });

  it('agrees with secretPaths on what is secret', () => {
    expect(secretPaths(db)).toContainEqual(['ssl_mode', 'client_key_password']);
  });
});
