import { buildForm, rootNodes, secretPaths } from '../../../lib/connector-form';
import type { FieldNode, FormNode, ObjectNode, OneOfNode } from '../../../lib/connector-form';
import { awkwardSpec, databaseSpec, fileSpec } from './fixtures';

function find(nodes: FormNode[], key: string): FormNode {
  const node = nodes.find((n) => n.key === key);
  if (!node) throw new Error(`no node ${key}`);
  return node;
}
const field = (nodes: FormNode[], key: string) => find(nodes, key) as FieldNode;

describe('connector-form: buildForm', () => {
  describe('layout', () => {
    const model = buildForm(databaseSpec);

    it('lists declared groups first, in declared order, with their titles', () => {
      expect(model.groups.map((g) => [g.id, g.title])).toEqual([
        ['connection', 'Connection'],
        ['advanced', 'Advanced'],
      ]);
    });

    // `password` is declared first in the spec but ordered fourth.
    it('sorts fields by `order`, not by declaration', () => {
      expect(model.groups[0]!.nodes.map((n) => n.key)).toEqual([
        'host',
        'port',
        'database',
        'username',
        'password',
        'ssl_mode',
      ]);
    });

    it('keeps declaration order for fields without `order`', () => {
      const model2 = buildForm({
        properties: { b: { type: 'string' }, a: { type: 'string' }, c: { type: 'string' } },
      });
      expect(rootNodes(model2).map((n) => n.key)).toEqual(['b', 'a', 'c']);
    });

    it('puts fields with no group after the declared ones', () => {
      const m = buildForm({
        groups: [{ id: 'g', title: 'G' }],
        properties: { loose: { type: 'string' }, grouped: { type: 'string', group: 'g' } },
      });
      expect(m.groups.map((g) => g.id)).toEqual(['g', '__default']);
    });

    it('omits a declared group nothing belongs to', () => {
      const m = buildForm({
        groups: [{ id: 'empty' }],
        properties: { a: { type: 'string' } },
      });
      expect(m.groups.map((g) => g.id)).toEqual(['__default']);
    });
  });

  describe('required, optional and always_show', () => {
    const model = buildForm(fileSpec);
    const nodes = rootNodes(model);

    it('asks for required fields up front', () => {
      expect(field(nodes, 'host')).toMatchObject({ required: true, optional: false });
    });

    it('treats a field that is neither required nor always_show as optional', () => {
      expect(field(nodes, 'file_type')).toMatchObject({ required: false, optional: true });
    });

    it('asks for an always_show field up front even though it is not required', () => {
      expect(field(nodes, 'pool_size')).toMatchObject({ required: false, optional: false });
    });

    it('reads `required` for a nested object from that object, not the root', () => {
      const options = find(nodes, 'options') as ObjectNode;
      expect(field(options.children, 'delimiter').required).toBe(true);
      expect(field(options.children, 'quote').required).toBe(false);
    });
  });

  describe('secrets', () => {
    const model = buildForm(fileSpec);

    it('marks a field secret from `airbyte_secret` and nothing else', () => {
      const nodes = rootNodes(model);
      expect(field(nodes, 'api_token').secret).toBe(true);
      // Its name says "password"; the spec does not say secret. The rule is the keyword.
      expect(field(nodes, 'password_policy_url').secret).toBe(false);
    });

    it('finds secrets nested in objects and in every oneOf branch', () => {
      expect(secretPaths(model)).toEqual([['api_token'], ['options', 'credentials', 'secret_key']]);
      expect(secretPaths(buildForm(databaseSpec))).toEqual([
        ['password'],
        ['ssl_mode', 'ca_certificate'],
        ['ssl_mode', 'client_key_password'],
        ['tunnel_method', 'ssh_key'],
      ]);
    });

    it('keeps `multiline` on a secret, so a driver can take a key or certificate', () => {
      const ssl = find(rootNodes(buildForm(databaseSpec)), 'ssl_mode') as OneOfNode;
      const ca = field(ssl.branches[1]!.children, 'ca_certificate');
      expect(ca).toMatchObject({ secret: true, multiline: true });
    });
  });

  describe('field kinds', () => {
    const nodes = rootNodes(buildForm(fileSpec));

    it.each([
      ['host', 'string'],
      ['pool_size', 'integer'],
      ['ratio', 'number'],
      ['recursive', 'boolean'],
      ['file_type', 'enum'],
      ['formats', 'array'],
    ])('reads %s as %s', (key, kind) => {
      expect(field(nodes, key).kind).toBe(kind);
    });

    it('keeps a numeric enum as numbers', () => {
      expect(field(nodes, 'compression_level').options).toEqual([1, 5, 9]);
    });

    it('reads a list of primitives with its item type and item options', () => {
      expect(field(nodes, 'ports')).toMatchObject({ kind: 'array', itemKind: 'integer' });
      expect(field(nodes, 'formats').itemOptions).toEqual(['csv', 'json']);
    });

    it('takes the first non-null type of a type list', () => {
      const start = field(
        find(rootNodes(buildForm(databaseSpec)), 'start_date')
          ? rootNodes(buildForm(databaseSpec))
          : [],
        'start_date',
      );
      expect(start.kind).toBe('string');
      expect(start.format).toBe('date-time');
    });

    it('keeps a `const` as a fixed value', () => {
      expect(field(nodes, 'version').fixed).toEqual({ value: 'v2' });
    });

    it('keeps min/max, defaults and the pattern with its descriptor', () => {
      const db = rootNodes(buildForm(databaseSpec));
      expect(field(db, 'port')).toMatchObject({ default: 5432, minimum: 0, maximum: 65536 });
      const start = field(db, 'start_date');
      expect(start.pattern).toBeInstanceOf(RegExp);
      expect(start.patternHint).toBe('YYYY-MM-DDTHH:mm:ssZ');
    });

    it('falls back to the key when a field has no title', () => {
      expect(
        field(rootNodes(buildForm({ properties: { x: { type: 'string' } } })), 'x').label,
      ).toBe('x');
    });
  });

  describe('oneOf', () => {
    const nodes = rootNodes(buildForm(databaseSpec));
    const ssl = find(nodes, 'ssl_mode') as OneOfNode;
    const tunnel = find(nodes, 'tunnel_method') as OneOfNode;

    it('finds a `const` discriminator and labels each branch by title', () => {
      expect(ssl).toMatchObject({ node: 'oneOf', discriminator: 'mode', display: 'select' });
      expect(ssl.branches.map((b) => [b.value, b.label])).toEqual([
        ['disable', 'Disable'],
        ['verify-full', 'Verify full'],
      ]);
    });

    it('finds a single-value `enum` discriminator, and honours display_type radio', () => {
      expect(tunnel).toMatchObject({ discriminator: 'tunnel_method', display: 'radio' });
      expect(tunnel.branches.map((b) => b.value)).toEqual(['NO_TUNNEL', 'SSH_KEY_AUTH']);
    });

    it('leaves the discriminator out of each branch’s fields', () => {
      expect(ssl.branches[0]!.children).toEqual([]);
      expect(ssl.branches[1]!.children.map((c) => c.key)).toEqual([
        'ca_certificate',
        'client_key_password',
      ]);
    });

    it('reads `required` per branch', () => {
      const verify = ssl.branches[1]!;
      expect(field(verify.children, 'ca_certificate').required).toBe(true);
      expect(field(verify.children, 'client_key_password').required).toBe(false);
    });

    it('is always asked at the root, whether or not it is required', () => {
      expect(ssl.optional).toBe(false);
    });

    it('gives branch fields their full path', () => {
      expect(field(ssl.branches[1]!.children, 'ca_certificate').path).toEqual([
        'ssl_mode',
        'ca_certificate',
      ]);
    });
  });

  describe('what it cannot render as a typed prompt', () => {
    const model = buildForm(awkwardSpec);
    const nodes = rootNodes(model);

    it.each([
      ['free_form', 'a free-form object'],
      ['list_of_objects', 'a list of objects'],
      ['no_type', 'a field with no type'],
      ['alternatives', 'a oneOf with no discriminator'],
    ])('asks for %s (%s) as JSON, and says so', (key) => {
      expect(field(nodes, key).kind).toBe('json');
      expect(model.warnings.some((w) => w.includes(`'${key}'`))).toBe(true);
    });

    it('drops a pattern it cannot compile, with a warning', () => {
      expect(field(nodes, 'bad_pattern').pattern).toBeUndefined();
      expect(model.warnings.some((w) => w.includes("'bad_pattern'"))).toBe(true);
    });
  });

  describe('a spec that is not usable', () => {
    it.each([[null], [undefined], ['text'], [42], [[]], [{}], [{ properties: 'nope' }]])(
      'does not throw for %p, and says it has nothing to ask',
      (spec) => {
        const model = buildForm(spec);
        expect(model.groups).toEqual([]);
        expect(model.warnings.length).toBeGreaterThan(0);
      },
    );

    it('asks for a property whose schema is not an object as free text', () => {
      const model = buildForm({ properties: { odd: 'string' } });
      expect(field(rootNodes(model), 'odd').kind).toBe('string');
      expect(model.warnings.length).toBeGreaterThan(0);
    });
  });

  // Titles and descriptions are server text that reaches the terminal.
  describe('untrusted text', () => {
    it('strips terminal control sequences and collapses lines in titles, help and options', () => {
      const model = buildForm({
        properties: {
          x: {
            type: 'string',
            title: '\u001b[2JHost\nname',
            description: 'line one\nline two\u001b]0;pwned\u0007',
          },
        },
      });
      const x = field(rootNodes(model), 'x');
      expect(x.label).toBe('Host name');
      expect(x.help).toBe('line one line two');
    });

    it('caps very long text', () => {
      const x = field(
        rootNodes(buildForm({ properties: { x: { type: 'string', title: 'a'.repeat(5000) } } })),
        'x',
      );
      expect(x.label.length).toBeLessThanOrEqual(300);
    });
  });
});
