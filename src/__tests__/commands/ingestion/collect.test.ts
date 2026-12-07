import { buildForm } from '../../../lib/connector-form';
import { collectConfiguration, type CollectDeps } from '../../../commands/ingestion/collect';
import { CliError } from '../../../lib/errors';
import { databaseSpec } from '../../lib/connector-form/fixtures';

const db = buildForm(databaseSpec);
const LEAK = 'placeholder-leak-marker';

function makeDeps(overrides: Partial<CollectDeps['headless']> = {}) {
  const prompted: string[] = [];
  const deps: CollectDeps = {
    headless: {
      env: {},
      stdinIsTTY: false,
      readStdin: async () => '',
      readFile: () => {
        throw new Error('no file');
      },
      fileMode: () => 0o600,
      ...overrides,
    },
    interactive: {
      prompter: {
        async input({ message }) {
          prompted.push(message);
          return 'prompted-value';
        },
        async secret({ message }) {
          prompted.push(message);
          return LEAK;
        },
        async confirm() {
          return false;
        },
        async select({ choices }) {
          return choices[0]!.value;
        },
      },
      readSecretFile: () => '',
      print: () => {},
    },
  };
  return { deps, prompted };
}

const complete = {
  fields: ['host=db.example.com', 'database=analytics', 'username=etl_user'],
};
const withPassword = { env: { BREVO_INGESTION_FIELD_PASSWORD: LEAK } };

describe('collectConfiguration', () => {
  it('builds a configuration entirely from flags and the environment, with no prompt', async () => {
    const { deps, prompted } = makeDeps(withPassword);
    const configuration = await collectConfiguration(db, { ...complete, interactive: false }, deps);
    expect(configuration).toMatchObject({
      host: 'db.example.com',
      port: 5432,
      password: LEAK,
      ssl_mode: { mode: 'disable' },
    });
    expect(prompted).toEqual([]);
  });

  it('lists every missing field and names the variable for a secret, without prompting', async () => {
    const { deps, prompted } = makeDeps();
    let message = '';
    try {
      await collectConfiguration(db, { fields: ['host=h'], interactive: false }, deps);
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      message = (err as Error).message;
    }
    expect(message).toContain('database is required');
    expect(message).toContain('username is required');
    expect(message).toContain('password is required');
    expect(message).toContain('BREVO_INGESTION_FIELD_PASSWORD');
    expect(message).toContain('run this in a terminal');
    expect(prompted).toEqual([]);
  });

  it('prompts only for what is missing when interactive', async () => {
    const { deps, prompted } = makeDeps();
    const configuration = await collectConfiguration(
      db,
      { fields: ['host=db.example.com', 'database=analytics'], interactive: true },
      deps,
    );
    expect(prompted.map((q) => q.split(' (')[0])).toEqual(['Port', 'Username', 'Password']);
    expect(configuration).toMatchObject({ username: 'prompted-value', password: LEAK });
  });

  it('does not prompt when stdin carries the secrets, even if interactive was asked for', async () => {
    const { deps, prompted } = makeDeps({
      readStdin: async () => JSON.stringify({ password: LEAK }),
    });
    const configuration = await collectConfiguration(
      db,
      { ...complete, secretsStdin: true, interactive: true },
      deps,
    );
    expect(configuration.password).toBe(LEAK);
    expect(prompted).toEqual([]);
  });

  it('reports a secret that is invalid for its field without quoting it', async () => {
    const spec = {
      type: 'object',
      required: ['pin'],
      properties: { pin: { type: 'integer', airbyte_secret: true } },
    };
    const { deps } = makeDeps({ env: { BREVO_INGESTION_FIELD_PIN: LEAK } });
    await expect(
      collectConfiguration(buildForm(spec), { interactive: false }, deps),
    ).rejects.toThrow(/BREVO_INGESTION_FIELD_PIN/);
    await collectConfiguration(buildForm(spec), { interactive: false }, deps).catch((err: Error) =>
      expect(err.message).not.toContain(LEAK),
    );
  });

  it('rejects a field that is not the connector’s', async () => {
    const { deps } = makeDeps(withPassword);
    await expect(
      collectConfiguration(
        db,
        { ...complete, secretsStdin: true, interactive: false },
        { ...deps, headless: { ...deps.headless, readStdin: async () => '{"surprise":"1"}' } },
      ),
    ).rejects.toThrow(/surprise/);
  });
});
