import { buildConfiguration, buildForm } from '../../../lib/connector-form';
import {
  promptForAnswers,
  type InteractiveDeps,
  type Prompter,
} from '../../../commands/ingestion/interactive';
import { databaseSpec, fileSpec } from '../../lib/connector-form/fixtures';

const db = buildForm(databaseSpec);
const files = buildForm(fileSpec);

const LEAK = 'placeholder-leak-marker';

interface Asked {
  kind: 'input' | 'secret' | 'confirm' | 'select';
  message: string;
  default?: unknown;
  choices?: string[];
}

/** A prompter that answers from a script keyed by (a prefix of) the question. */
function scripted(script: Record<string, string | boolean>) {
  const asked: Asked[] = [];
  const answerFor = (message: string): string | boolean => {
    const key = Object.keys(script).find((k) => message.startsWith(k));
    if (key === undefined) throw new Error(`unscripted question: ${message}`);
    return script[key]!;
  };
  const prompter: Prompter = {
    async input({ message, default: fallback, validate }) {
      asked.push({ kind: 'input', message, default: fallback });
      const raw = String(answerFor(message));
      const value = raw === '' && fallback !== undefined ? fallback : raw;
      const verdict = validate(value);
      if (verdict !== true) throw new Error(`invalid answer to "${message}": ${verdict}`);
      return value;
    },
    async secret({ message, validate }) {
      asked.push({ kind: 'secret', message });
      const value = String(answerFor(message));
      const verdict = validate(value);
      if (verdict !== true) throw new Error(`invalid answer to "${message}": ${verdict}`);
      return value;
    },
    async confirm({ message, default: fallback }) {
      asked.push({ kind: 'confirm', message, default: fallback });
      return Boolean(answerFor(message));
    },
    async select({ message, choices, default: fallback }) {
      asked.push({
        kind: 'select',
        message,
        default: fallback,
        choices: choices.map((c) => c.value),
      });
      return String(answerFor(message));
    },
  };
  return { prompter, asked };
}

function depsWith(script: Record<string, string | boolean>, extra: Partial<InteractiveDeps> = {}) {
  const { prompter, asked } = scripted(script);
  const printed: string[] = [];
  const deps: InteractiveDeps = {
    prompter,
    readSecretFile: () => {
      throw new Error('no such file');
    },
    print: (line) => printed.push(line),
    ...extra,
  };
  return { deps, asked, printed };
}

describe('promptForAnswers', () => {
  it('asks the required fields in the form’s order and produces a valid configuration', async () => {
    const { deps, asked } = depsWith({
      Host: 'db.example.com',
      Port: '',
      Database: 'analytics',
      Username: 'etl_user',
      Password: LEAK,
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    const answers = await promptForAnswers(db, {}, deps);

    expect(asked.map((a) => a.message.split(' (')[0])).toEqual([
      'Host',
      'Port',
      'Database',
      'Username',
      'Password',
      'SSL mode',
      'SSH tunnel',
      'Set optional fields?',
    ]);
    const { configuration, errors } = buildConfiguration(db, answers);
    expect(errors).toEqual([]);
    expect(configuration).toMatchObject({ host: 'db.example.com', port: 5432, password: LEAK });
  });

  it('reads a secret masked and every other field as plain input', async () => {
    const { deps, asked } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: LEAK,
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    await promptForAnswers(db, {}, deps);
    expect(asked.find((a) => a.message.startsWith('Password'))!.kind).toBe('secret');
    expect(asked.find((a) => a.message.startsWith('Host'))!.kind).toBe('input');
  });

  it('shows a default and accepts it on a blank answer', async () => {
    const { deps, asked } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    const answers = await promptForAnswers(db, {}, deps);
    expect(asked.find((a) => a.message.startsWith('Port'))!.default).toBe('5432');
    expect(answers.port).toBe(5432);
  });

  it('does not ask again for what was already supplied', async () => {
    const { deps, asked } = depsWith({
      Database: 'd',
      Username: 'u',
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    const answers = await promptForAnswers(
      db,
      { host: 'db.example.com', port: 5433, password: LEAK },
      deps,
    );
    const questions = asked.map((a) => a.message);
    expect(questions.some((q) => q.startsWith('Host'))).toBe(false);
    expect(questions.some((q) => q.startsWith('Port'))).toBe(false);
    expect(questions.some((q) => q.startsWith('Password'))).toBe(false);
    expect(answers).toMatchObject({ host: 'db.example.com', port: 5433, password: LEAK });
  });

  it('does not modify the preset it was given', async () => {
    const preset = { host: 'h' };
    const { deps } = depsWith({
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    await promptForAnswers(db, preset, deps);
    expect(preset).toEqual({ host: 'h' });
  });

  it('offers a oneOf’s branches and asks only the chosen branch’s fields', async () => {
    const { deps, asked } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'verify-full',
      'SSH tunnel': 'NO_TUNNEL',
      'CA certificate': '/keys/ca.pem',
      'Set optional fields?': false,
    });
    const answers = await promptForAnswers(
      db,
      {},
      {
        ...deps,
        readSecretFile: (path) =>
          path === '/keys/ca.pem'
            ? 'CA-CONTENT'
            : (() => {
                throw new Error('x');
              })(),
      },
    );
    const ssl = asked.find((a) => a.message === 'SSL mode')!;
    expect(ssl.choices).toEqual(['disable', 'verify-full']);
    expect(answers.ssl_mode).toEqual({ mode: 'verify-full', ca_certificate: 'CA-CONTENT' });
  });

  it('takes a multiline secret from a file, never from typed input', async () => {
    const { deps, asked } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'verify-full',
      'SSH tunnel': 'NO_TUNNEL',
      'CA certificate': '/keys/ca.pem',
      'Set optional fields?': false,
    });
    await promptForAnswers(db, {}, { ...deps, readSecretFile: () => 'CA-CONTENT' });
    const question = asked.find((a) => a.message.startsWith('CA certificate'))!;
    expect(question.kind).toBe('input');
    expect(question.message).toContain('path to a file');
  });

  it('rejects an unreadable secret file at the prompt, without echoing the path’s contents', async () => {
    const { deps } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'verify-full',
      'SSH tunnel': 'NO_TUNNEL',
      'CA certificate': '/missing.pem',
    });
    await expect(promptForAnswers(db, {}, deps)).rejects.toThrow('Cannot read that file');
  });

  it('asks optional fields together, after the required ones, and only on opt-in', async () => {
    const { deps, asked } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': true,
      Schemas: 'public, audit',
      'Start date': '2024-01-15',
      'JDBC URL params': '',
    });
    const answers = await promptForAnswers(db, {}, deps);
    expect(answers.schemas).toEqual(['public', 'audit']);
    expect(answers.start_date).toBe('2024-01-15T00:00:00Z');
    expect(answers).not.toHaveProperty('jdbc_url_params');
    expect(asked.some((a) => a.message.startsWith('Schemas'))).toBe(true);
  });

  it('prints a group’s title and a field’s help text', async () => {
    const { deps, printed } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: 'x',
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    await promptForAnswers(db, {}, deps);
    expect(printed.join('\n')).toContain('Connection');
    expect(printed.join('\n')).toContain('Password for the user.');
  });

  it('prompts booleans as confirmations, enums as selections, and skips fixed values', async () => {
    const { deps, asked } = depsWith({
      Host: 'h',
      User: 'u',
      'Set optional fields?': true,
      'API token': 'x',
      'Password policy URL': '',
      'File type': 'json',
      Level: '',
      Recursive: true,
      Notify: false,
      'Pool size': '',
      Ratio: '',
      Day: '',
      Formats: '',
      Ports: '',
      'Configure Options?': false,
    });
    const answers = await promptForAnswers(files, {}, deps);
    expect(asked.find((a) => a.message.startsWith('Recursive'))!.kind).toBe('confirm');
    expect(asked.find((a) => a.message.startsWith('File type'))!.kind).toBe('select');
    expect(asked.find((a) => a.message.startsWith('File type'))!.default).toBe('csv');
    expect(asked.some((a) => a.message.startsWith('Version'))).toBe(false);
    expect(answers.recursive).toBe(true);
    expect(answers.notify).toBe(false);
    expect(answers.file_type).toBe('json');
  });

  it('never prints an answer', async () => {
    const { deps, printed } = depsWith({
      Host: 'h',
      Port: '',
      Database: 'd',
      Username: 'u',
      Password: LEAK,
      'SSL mode': 'disable',
      'SSH tunnel': 'NO_TUNNEL',
      'Set optional fields?': false,
    });
    await promptForAnswers(db, {}, deps);
    expect(printed.join('\n')).not.toContain(LEAK);
  });
});

describe('the prompt validators', () => {
  /** Capture the validator the driver hands to the prompter, then probe it. */
  async function validatorFor(
    model = db,
    preset = {},
  ): Promise<Record<string, (v: string) => true | string>> {
    const validators: Record<string, (v: string) => true | string> = {};
    const prompter: Prompter = {
      async input({ message, validate }) {
        validators[message.split(' (')[0]!] = validate;
        return '';
      },
      async secret({ message, validate }) {
        validators[message.split(' (')[0]!] = validate;
        return '';
      },
      async confirm() {
        return false;
      },
      async select({ choices }) {
        return choices[0]!.value;
      },
    };
    await promptForAnswers(model, preset, { prompter, readSecretFile: () => '', print: () => {} });
    return validators;
  }

  it('requires a required field with no default', async () => {
    const v = await validatorFor();
    expect(v.Host!('')).toBe('This field is required.');
    expect(v.Host!('h')).toBe(true);
  });

  it('lets a field with a default be left blank', async () => {
    expect((await validatorFor()).Port!('')).toBe(true);
  });

  it('rejects a value of the wrong type without echoing it', async () => {
    const result = (await validatorFor()).Port!(`${LEAK}`);
    expect(typeof result).toBe('string');
    expect(result).not.toContain(LEAK);
  });

  it('applies the field’s bounds', async () => {
    expect((await validatorFor()).Port!('70000')).not.toBe(true);
  });
});
