/**
 * What `brevo ingestion ... --help` tells a newcomer.
 *
 * Builds the preview command tree and reads each screen as Commander renders it, so these
 * fail when a screen loses the thing a person needs from it, or when two commands start
 * naming the same input differently.
 */
import { Command } from 'commander';

type Node = Command;

function buildIngestion(): Node {
  const original = globalThis.__BREVO_PREVIEW__;
  globalThis.__BREVO_PREVIEW__ = true;
  let ingestion: Node | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { registerAll } = require('../../../lib/command-registry');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const defs = require('../../../commands/definitions');
    const program = new Command();
    program.name('brevo');
    registerAll(program, [], [...defs.gatedCommandGroups]);
    ingestion = program.commands.find((c) => c.name() === 'ingestion');
  });
  globalThis.__BREVO_PREVIEW__ = original;
  return ingestion!;
}

const ingestion = buildIngestion();

function find(path: string): Node {
  return path
    .split(' ')
    .reduce<Node>((node, name) => node.commands.find((c) => c.name() === name)!, ingestion);
}

function render(cmd: Node): string {
  let out = '';
  cmd.configureOutput({ writeOut: (s) => (out += s), writeErr: (s) => (out += s) });
  cmd.outputHelp();
  return out;
}

function leaves(node: Node, prefix = ''): string[] {
  return node.commands.flatMap((child) =>
    child.commands.length > 0
      ? leaves(child, `${prefix}${child.name()} `)
      : [`${prefix}${child.name()}`],
  );
}

describe('brevo ingestion --help', () => {
  const overview = render(ingestion);

  it('says an ingestion plan is required', () => {
    expect(overview).toContain('needs an ingestion plan');
  });

  it('lists the workflow in order, from connectors to syncs', () => {
    const order = [
      'connectors',
      'connect ',
      'streams',
      'targets',
      'cel',
      'sources create',
      'sources sync',
      'syncs',
    ];
    const workflow = overview.slice(overview.indexOf('Workflow:'));
    const positions = order.map((word) => workflow.indexOf(word));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  describe('the JSON a command takes', () => {
    it('shows the source specification, its mapping and an example on `sources create`', () => {
      const help = render(find('sources create'));
      for (const key of ['target_object_domain', 'sync_frequency', 'formula_fields', 'list_ids']) {
        expect(help).toContain(key);
      }
      expect(help).toContain('"type": "Attribute"');
      expect(help).toContain('AssociatedObjectIdentifier');
      expect(help).toContain('Example source.json');
      expect(help).toContain('not record.first_name');
    });

    it.each(['sources create', 'sources update'])(
      'lists stream_field_names among the required keys of `%s`',
      (path) => {
        const help = render(find(path));
        const required = help.slice(help.indexOf('Required keys:'), help.indexOf('Optional keys:'));
        expect(required).toContain('stream_field_names');
        expect(help.slice(help.indexOf('Optional keys:'))).not.toMatch(/^\s+stream_field_names\s/m);
      },
    );

    it('includes stream_field_names in the example source of `sources create`', () => {
      const help = render(find('sources create'));
      expect(help.slice(help.indexOf('Example source.json:'))).toContain('"stream_field_names"');
    });

    it('shows the attribute types on `targets attributes create`', () => {
      const help = render(find('targets attributes create'));
      expect(help).toContain('multiple_choice');
      expect(help).toContain('"options": [{"key"');
    });

    it.each(['cel config', 'cel validate', 'targets attributes assignable'])(
      'shows the fields file on `%s`',
      (path) => {
        expect(render(find(path))).toContain('{"first_name": {"type": "string"}}');
      },
    );

    it.each(['cel validate', 'targets attributes assignable'])(
      'shows the formulas file on `%s`',
      (path) => {
        expect(render(find(path))).toContain('written as a string');
      },
    );
  });

  describe('secrets and behaviour notes', () => {
    it.each(['connect', 'integrations test', 'integrations update'])(
      'documents the environment variable route on `%s`',
      (path) => {
        const help = render(find(path));
        expect(help).toContain('BREVO_INGESTION_FIELD_<NAME>');
        expect(help).toContain('TUNNEL_METHOD__SSH_KEY');
        expect(help).toMatch(/--field, then stdin, then the environment,\s+then --config-file/);
      },
    );

    it('says a failed connection exits 1 on `integrations test`', () => {
      expect(render(find('integrations test'))).toContain('exits 1');
    });

    it('says delete needs --force without a terminal', () => {
      expect(render(find('integrations delete'))).toContain('Needs --force');
    });

    it('says traces never overwrites a file, and that it is private', () => {
      const help = render(find('syncs traces'));
      expect(help).toContain('0600');
      expect(help).toContain('never overwritten');
    });

    it('says `sources sync` returns no job ID', () => {
      expect(render(find('sources sync'))).toContain('returns no job ID');
    });
  });

  describe('consistency across every command', () => {
    const all = leaves(ingestion);
    const optionsOf = (path: string) => find(path).options;

    it('names the integration `--integration` everywhere', () => {
      for (const path of all) {
        expect(optionsOf(path).map((o) => o.long)).not.toContain('--id');
      }
      for (const path of ['get', 'test', 'update', 'delete']) {
        expect(optionsOf(`integrations ${path}`).map((o) => o.long)).toContain('--integration');
      }
    });

    it('words --json one way', () => {
      for (const path of all) {
        const json = optionsOf(path).find((o) => o.long === '--json');
        expect(json?.description).toBe('Output as JSON');
      }
    });

    it('says where to get an ID, on every ID option', () => {
      for (const path of all) {
        for (const option of optionsOf(path)) {
          if (['--integration', '--source', '--sync', '--target'].includes(option.long ?? '')) {
            expect(option.description).toMatch(/see `[a-z ]+ (list)`/);
          }
        }
      }
    });
  });
});
