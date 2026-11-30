import { describeFields, exampleConfiguration } from '../../../commands/ingestion/connector-fields';
import { buildForm } from '../../../lib/connector-form';
import { databaseSpec, fileSpec } from '../../lib/connector-form/fixtures';

describe('ingestion/connector-fields', () => {
  describe('describeFields', () => {
    const fields = describeFields(buildForm(databaseSpec));
    const byPath = (path: string) => fields.find((f) => f.path === path);

    it('lists the settings in the order connect asks for them', () => {
      expect(fields.slice(0, 5).map((f) => f.path)).toEqual([
        'host',
        'port',
        'database',
        'username',
        'password',
      ]);
    });

    it('says what is required and what has a default', () => {
      expect(byPath('host')).toMatchObject({ kind: 'string', required: true, secret: false });
      expect(byPath('port')).toMatchObject({ kind: 'integer', default: 5432 });
      expect(byPath('schemas')).toMatchObject({ kind: 'array', required: false });
      expect(byPath('start_date')).toMatchObject({ required: false, format: 'date-time' });
    });

    it('names the environment variable of a secret, and only of a secret', () => {
      expect(byPath('password')).toMatchObject({
        secret: true,
        env: 'BREVO_INGESTION_FIELD_PASSWORD',
      });
      expect(byPath('host')).not.toHaveProperty('env');
      expect(byPath('tunnel_method.ssh_key')).toMatchObject({
        secret: true,
        env: 'BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY',
      });
    });

    it('lists a oneOf choice as an enum of its branches', () => {
      expect(byPath('tunnel_method.tunnel_method')).toMatchObject({
        kind: 'enum',
        options: ['NO_TUNNEL', 'SSH_KEY_AUTH'],
      });
    });

    it('says which choice a branch setting depends on, and leaves other settings unconditional', () => {
      expect(byPath('tunnel_method.tunnel_host')).toMatchObject({
        when: { 'tunnel_method.tunnel_method': 'SSH_KEY_AUTH' },
      });
      expect(byPath('ssl_mode.ca_certificate')).toMatchObject({
        when: { 'ssl_mode.mode': 'verify-full' },
      });
      expect(byPath('host')).not.toHaveProperty('when');
    });

    it('does not list a setting the spec fixes with a const', () => {
      expect(fields.map((f) => f.path)).not.toContain('tunnel_method.const');
    });

    it('lists the allowed values of an enum', () => {
      const file = describeFields(buildForm(fileSpec));
      expect(file.find((f) => f.path === 'file_type')).toMatchObject({
        kind: 'enum',
        options: ['csv', 'json', 'parquet'],
        default: 'csv',
      });
    });

    it('is not fooled by a setting named like a secret that the spec does not mark', () => {
      const file = describeFields(buildForm(fileSpec));
      expect(file.find((f) => f.path === 'password_policy_url')).toMatchObject({ secret: false });
    });
  });

  describe('exampleConfiguration', () => {
    it('holds the settings asked for by default, with the default where there is one', () => {
      expect(exampleConfiguration(buildForm(databaseSpec))).toEqual({
        host: '<host>',
        port: 5432,
        database: '<database>',
        username: '<username>',
        password: '<password>',
        // A choice is asked for like any other setting, so it starts on its first branch.
        ssl_mode: { mode: 'disable' },
        tunnel_method: { tunnel_method: 'NO_TUNNEL' },
      });
    });

    it('spells out a required oneOf with its first branch and that branch’s required settings', () => {
      const spec = {
        type: 'object',
        required: ['credentials'],
        properties: {
          credentials: {
            type: 'object',
            title: 'Credentials',
            oneOf: [
              {
                title: 'Key',
                required: ['auth_type', 'key'],
                properties: {
                  auth_type: { type: 'string', const: 'key' },
                  key: { type: 'string', airbyte_secret: true },
                  passphrase: { type: 'string', airbyte_secret: true },
                },
              },
              {
                title: 'Token',
                required: ['auth_type', 'token'],
                properties: {
                  auth_type: { type: 'string', const: 'token' },
                  token: { type: 'string', airbyte_secret: true },
                },
              },
            ],
          },
        },
      };

      expect(exampleConfiguration(buildForm(spec))).toEqual({
        credentials: { auth_type: 'key', key: '<key>' },
      });
    });

    it('keeps a property named __proto__ as an ordinary key', () => {
      const spec = {
        type: 'object',
        required: ['__proto__'],
        properties: { __proto__: { type: 'string' } },
      };
      const parsed = JSON.parse(JSON.stringify(exampleConfiguration(buildForm(spec))));
      expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
    });
  });
});
