import { Readable } from 'node:stream';
import { buildConfiguration, buildForm, type FormModel } from '../../../lib/connector-form';
import {
  formatFieldErrors,
  gatherAnswers,
  readStreamText,
  secretEnvName,
  type HeadlessDeps,
  type HeadlessOptions,
} from '../../../commands/ingestion/headless';
import { CliError } from '../../../lib/errors';
import { databaseSpec } from '../../lib/connector-form/fixtures';

const db = buildForm(databaseSpec);

// Not a credential: a placeholder that is easy to grep for in an error message.
const LEAK = 'placeholder-leak-marker';
// Short enough to survive inside the excerpt Node's JSON parser quotes in its own messages.
const SHORT_LEAK = 'leakx';

function makeDeps(overrides: Partial<HeadlessDeps> = {}): HeadlessDeps {
  return {
    env: {},
    stdinIsTTY: false,
    readStdin: async () => '',
    readFile: () => {
      throw new Error('no file');
    },
    fileMode: () => 0o600,
    ...overrides,
  };
}

async function gather(
  options: HeadlessOptions,
  deps: Partial<HeadlessDeps> = {},
  model: FormModel = db,
) {
  return gatherAnswers(model, options, makeDeps(deps));
}

async function failure(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(CliError);
    return (err as Error).message;
  }
  throw new Error('expected a CliError');
}

describe('secretEnvName', () => {
  it('upper-cases the path and joins segments with a double underscore', () => {
    expect(secretEnvName(['password'])).toBe('BREVO_INGESTION_FIELD_PASSWORD');
    expect(secretEnvName(['tunnel_method', 'ssh_key'])).toBe(
      'BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY',
    );
  });

  it('turns characters outside A-Z0-9 into underscores', () => {
    expect(secretEnvName(['api-key', 'v2.token'])).toBe('BREVO_INGESTION_FIELD_API_KEY__V2_TOKEN');
  });
});

describe('gatherAnswers: --field', () => {
  it('types non-secret values from the spec', async () => {
    const answers = await gather({ fields: ['host=db.example.com', 'port=5433'] });
    expect(answers).toEqual({ host: 'db.example.com', port: 5433 });
  });

  it('addresses a nested field by its dotted path, including a discriminator', async () => {
    const answers = await gather({
      fields: [
        'tunnel_method.tunnel_method=SSH_KEY_AUTH',
        'tunnel_method.tunnel_host=bastion.example.com',
      ],
    });
    expect(answers).toEqual({
      tunnel_method: { tunnel_method: 'SSH_KEY_AUTH', tunnel_host: 'bastion.example.com' },
    });
  });

  it('keeps everything after the first = as the value', async () => {
    const answers = await gather({ fields: ['jdbc_url_params=a=1&b=2'] });
    expect(answers).toEqual({ jdbc_url_params: 'a=1&b=2' });
  });

  it('reports a malformed flag without echoing it', async () => {
    const message = await failure(gather({ fields: [LEAK] }));
    expect(message).toContain('--field expects key=value');
    expect(message).not.toContain(LEAK);
  });

  it('refuses a secret on the command line, names the safe channels, and does not echo the value', async () => {
    const message = await failure(gather({ fields: [`password=${LEAK}`] }));
    expect(message).toContain('BREVO_INGESTION_FIELD_PASSWORD');
    expect(message).toContain('--secrets-stdin');
    expect(message).not.toContain(LEAK);
  });

  it('refuses a nested secret too, with the nested variable name', async () => {
    const message = await failure(gather({ fields: [`tunnel_method.ssh_key=${LEAK}`] }));
    expect(message).toContain('BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY');
    expect(message).not.toContain(LEAK);
  });

  it('lists the fields that can be set when the name is unknown, without listing secrets', async () => {
    const message = await failure(gather({ fields: ['hots=db.example.com'] }));
    expect(message).toContain('host');
    expect(message).toContain('port');
    expect(message).not.toMatch(/\bpassword\b/);
  });

  it('reports every problem in one run', async () => {
    const message = await failure(gather({ fields: ['nope=1', `password=${LEAK}`, 'port=abc'] }));
    expect(message).toContain('--field nope');
    expect(message).toContain('--field password');
    expect(message).toContain('--field port');
    expect(message).not.toContain(LEAK);
    expect(message).not.toContain('abc');
  });

  it('treats a blank value as unset', async () => {
    expect(await gather({ fields: ['host='] })).toEqual({});
  });

  it('refuses a field name that would reach Object.prototype', async () => {
    const spec = { type: 'object', properties: { ['__proto__']: { type: 'string' } } };
    const model = buildForm(spec);
    await failure(gather({ fields: ['__proto__=x'] }, {}, model));
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe('gatherAnswers: environment', () => {
  it('reads a secret from its variable', async () => {
    const answers = await gather({}, { env: { BREVO_INGESTION_FIELD_PASSWORD: LEAK } });
    expect(answers).toEqual({ password: LEAK });
  });

  it('ignores an empty variable', async () => {
    expect(await gather({}, { env: { BREVO_INGESTION_FIELD_PASSWORD: '' } })).toEqual({});
  });

  it('never reads a non-secret field from the environment', async () => {
    expect(await gather({}, { env: { BREVO_INGESTION_FIELD_HOST: 'db.example.com' } })).toEqual({});
  });

  it('ignores a secret that belongs to a oneOf branch that is not selected', async () => {
    const env = { BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY: LEAK };
    const off = await gather({ fields: ['tunnel_method.tunnel_method=NO_TUNNEL'] }, { env });
    expect(off).toEqual({ tunnel_method: { tunnel_method: 'NO_TUNNEL' } });
    // Nothing selected means the first branch, which has no key either.
    expect(await gather({}, { env })).toEqual({});
  });

  it('reads it once its branch is selected', async () => {
    const answers = await gather(
      { fields: ['tunnel_method.tunnel_method=SSH_KEY_AUTH'] },
      { env: { BREVO_INGESTION_FIELD_TUNNEL_METHOD__SSH_KEY: LEAK } },
    );
    expect(answers).toEqual({
      tunnel_method: { tunnel_method: 'SSH_KEY_AUTH', ssh_key: LEAK },
    });
  });
});

describe('gatherAnswers: --secrets-stdin', () => {
  it('merges a nested JSON object', async () => {
    const answers = await gather(
      { secretsStdin: true },
      { readStdin: async () => JSON.stringify({ password: LEAK, ssl_mode: { mode: 'disable' } }) },
    );
    expect(answers).toEqual({ password: LEAK, ssl_mode: { mode: 'disable' } });
  });

  it('refuses to read from a terminal', async () => {
    const message = await failure(gather({ secretsStdin: true }, { stdinIsTTY: true }));
    expect(message).toContain('--secrets-stdin');
  });

  it('does not read stdin unless asked', async () => {
    const readStdin = jest.fn(async () => '{}');
    await gather({}, { readStdin });
    expect(readStdin).not.toHaveBeenCalled();
  });

  it('reports malformed JSON without the parser message, which can quote the input', async () => {
    const message = await failure(
      gather({ secretsStdin: true }, { readStdin: async () => `{"password": ${SHORT_LEAK}}` }),
    );
    expect(message).toContain('not valid JSON');
    expect(message).not.toContain(SHORT_LEAK);
  });

  it('requires an object', async () => {
    const message = await failure(gather({ secretsStdin: true }, { readStdin: async () => '[1]' }));
    expect(message).toContain('JSON object');
  });

  it('drops keys that would pollute Object.prototype', async () => {
    const answers = await gather(
      { secretsStdin: true },
      { readStdin: async () => '{"__proto__":{"polluted":true},"host":"h"}' },
    );
    expect(Object.keys(answers)).toEqual(['host']);
    expect((answers as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe('gatherAnswers: --config-file', () => {
  const file = (content: unknown, mode: number | null = 0o644): Partial<HeadlessDeps> => ({
    readFile: () => JSON.stringify(content),
    fileMode: () => mode ?? undefined,
  });

  it('reads non-secret fields without caring about the file mode', async () => {
    const answers = await gather(
      { configFile: 'cfg.json' },
      file({ host: 'db.example.com' }, 0o644),
    );
    expect(answers).toEqual({ host: 'db.example.com' });
  });

  it('rejects secrets in the file by default, naming the fields and not the values', async () => {
    const message = await failure(
      gather(
        { configFile: 'cfg.json' },
        file({ host: 'h', password: LEAK, tunnel_method: { ssh_key: LEAK } }),
      ),
    );
    expect(message).toContain('password');
    expect(message).toContain('tunnel_method.ssh_key');
    expect(message).toContain('--allow-secrets-in-file');
    expect(message).not.toContain(LEAK);
  });

  it('accepts secrets with --allow-secrets-in-file when the file is private', async () => {
    const answers = await gather(
      { configFile: 'cfg.json', allowSecretsInFile: true },
      file({ password: LEAK }, 0o600),
    );
    expect(answers).toEqual({ password: LEAK });
  });

  it('rejects a file other users can read when secrets are allowed in it', async () => {
    for (const mode of [0o644, 0o640, 0o604]) {
      const message = await failure(
        gather(
          { configFile: 'cfg.json', allowSecretsInFile: true },
          file({ password: LEAK }, mode),
        ),
      );
      expect(message).toContain('chmod 600');
      expect(message).not.toContain(LEAK);
    }
  });

  it('skips the mode check where the platform has no modes', async () => {
    const answers = await gather(
      { configFile: 'cfg.json', allowSecretsInFile: true },
      file({ password: LEAK }, null),
    );
    expect(answers).toEqual({ password: LEAK });
  });

  it('reports an unreadable file by path', async () => {
    const message = await failure(gather({ configFile: 'missing.json' }));
    expect(message).toContain('missing.json');
  });

  it('reports malformed JSON without quoting it', async () => {
    const message = await failure(
      gather({ configFile: 'cfg.json' }, { readFile: () => `{"password": ${SHORT_LEAK}}` }),
    );
    expect(message).not.toContain(SHORT_LEAK);
  });
});

describe('gatherAnswers: precedence', () => {
  it('prefers --field over stdin over the environment over the file', async () => {
    const answers = await gather(
      {
        configFile: 'cfg.json',
        secretsStdin: true,
        fields: ['host=from-flag.example.com'],
      },
      {
        env: { BREVO_INGESTION_FIELD_PASSWORD: 'from-env' },
        readStdin: async () =>
          JSON.stringify({ host: 'from-stdin.example.com', password: 'from-stdin' }),
        readFile: () => JSON.stringify({ host: 'from-file.example.com', database: 'from-file' }),
      },
    );
    expect(answers).toEqual({
      host: 'from-flag.example.com',
      password: 'from-stdin',
      database: 'from-file',
    });
  });

  it('lets the environment override the file', async () => {
    const answers = await gather(
      { configFile: 'cfg.json', allowSecretsInFile: true },
      {
        env: { BREVO_INGESTION_FIELD_PASSWORD: 'from-env' },
        readFile: () => JSON.stringify({ password: 'from-file' }),
      },
    );
    expect(answers).toEqual({ password: 'from-env' });
  });
});

describe('formatFieldErrors', () => {
  it('says which variable supplies a missing secret', () => {
    const { errors } = buildConfiguration(db, { host: 'h' });
    const lines = formatFieldErrors(db, errors);
    const password = lines.find((line) => line.startsWith('password'))!;
    expect(password).toContain('is required');
    expect(password).toContain('BREVO_INGESTION_FIELD_PASSWORD');
    const host = buildConfiguration(db, { password: LEAK }).errors;
    expect(formatFieldErrors(db, host).find((l) => l.startsWith('host'))).not.toContain('BREVO_');
  });

  it('never carries an answer', () => {
    const { errors } = buildConfiguration(db, { host: 'h', port: LEAK, password: LEAK });
    expect(formatFieldErrors(db, errors).join('\n')).not.toContain(LEAK);
  });
});

describe('readStreamText', () => {
  it('concatenates chunks', async () => {
    expect(await readStreamText(Readable.from(['{"a":', '1}']))).toBe('{"a":1}');
  });

  it('refuses input beyond the limit', async () => {
    await failure(readStreamText(Readable.from(['x'.repeat(20)]), 10));
  });
});
