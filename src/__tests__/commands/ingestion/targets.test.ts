import {
  createTargetAttributeCommand,
  listTargetAssociationsCommand,
  listTargetAttributesCommand,
  listTargetsCommand,
} from '../../../commands/ingestion/targets';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    listTargetObjects: jest.fn(),
    listTargetAttributes: jest.fn(),
    listTargetAssociations: jest.fn(),
    createTargetAttribute: jest.fn(),
  },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

// The real reader, fed from memory instead of the filesystem and the process's stdin.
jest.mock('../../../commands/ingestion/json-input', () => ({
  ...jest.requireActual('../../../commands/ingestion/json-input'),
  processJsonInputDeps: jest.fn(),
}));

import { processJsonInputDeps } from '../../../commands/ingestion/json-input';
import { ingestionService } from '../../../commands/ingestion/runtime';

const svc = ingestionService as jest.Mocked<typeof ingestionService>;

const TARGETS = [
  {
    id: 'contacts.contact',
    type: 'contact',
    domain: 'contacts',
    singular_label: 'Contact',
    plural_label: 'Contacts',
    is_system: true,
    supports_custom_attributes: true,
  },
];

const ATTRIBUTES = {
  attribute_definitions: [
    { key: 'email', label: 'Email', type: { kind: 'datatype', type: 'string' }, is_system: true },
    { key: 'SMS', label: 'Phone', type: { kind: 'datatype', type: 'string' }, is_system: true },
  ],
  required_attribute_definition_id_groups: [{ attribute_definition_ids: ['email', 'SMS'] }],
};

const ASSOCIATIONS = [
  {
    to_object: { domain: 'objects', type: 'company' },
    singular_label: 'Company',
    identifiers: [{ id: 'name', label: 'Name', type: { kind: 'datatype', type: 'string' } }],
    cardinality: 'n-1',
  },
];

describe('ingestion/targets', () => {
  let stdoutSpy: jest.SpyInstance;
  let files: Record<string, string>;
  let stdin: Record<string, string>;
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    svc.listTargetObjects.mockResolvedValue(TARGETS);
    svc.listTargetAttributes.mockResolvedValue(ATTRIBUTES);
    svc.listTargetAssociations.mockResolvedValue(ASSOCIATIONS);
    svc.createTargetAttribute.mockResolvedValue({
      key: 'tier',
      label: 'Customer tier',
      type: { kind: 'brevo', type: 'text' },
      is_system: false,
    });
    files = { 'type.json': JSON.stringify({ type: 'text' }) };
    stdin = {};
    (processJsonInputDeps as jest.Mock).mockImplementation((flags: { stdin: string }) => ({
      stdinIsTTY: false,
      readStdin: async () => stdin[flags.stdin] ?? '',
      readFile: (path: string) => {
        if (!(path in files)) throw new Error('ENOENT');
        return files[path];
      },
    }));
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  describe('list', () => {
    it('shows each target with the ID that --target takes', async () => {
      await listTargetsCommand({});

      expect(output()).toContain('Contact');
      expect(output()).toContain('contacts.contact');
      expect(output()).toContain('1 target object');
    });

    it('prints the API key name under --json', async () => {
      await listTargetsCommand({ json: true });

      expect(JSON.parse(output())).toEqual({ target_object_definitions: TARGETS });
    });
  });

  describe('attributes list', () => {
    it('requires --target before asking the API anything', async () => {
      await expect(listTargetAttributesCommand({})).rejects.toThrow('--target is required');
      expect(svc.listTargetAttributes).not.toHaveBeenCalled();
    });

    it('shows the keys a mapping refers to, and the required groups', async () => {
      await listTargetAttributesCommand({ target: 'contacts.contact' });

      const text = output();
      expect(text).toContain('email');
      expect(text).toContain('SMS');
      expect(text).toContain('Map at least one attribute from each group: email, SMS');
    });

    it('prints the attributes and required groups as served under --json', async () => {
      await listTargetAttributesCommand({ target: 'contacts.contact', json: true });

      expect(JSON.parse(output())).toEqual(ATTRIBUTES);
    });

    it('turns a 404 into a message naming the target', async () => {
      svc.listTargetAttributes.mockRejectedValue(new ApiError('not found', 404));

      await expect(listTargetAttributesCommand({ target: 'nope.nope' })).rejects.toThrow(
        /No target object has the ID "nope.nope"/,
      );
    });
  });

  describe('associations list', () => {
    it('requires --target', async () => {
      await expect(listTargetAssociationsCommand({})).rejects.toThrow('--target is required');
    });

    it('shows the related object and what to match on', async () => {
      await listTargetAssociationsCommand({ target: 'contacts.contact' });

      const text = output();
      expect(text).toContain('Company');
      expect(text).toContain('objects.company');
      expect(text).toContain('n-1');
      expect(text).toContain('Match on: name');
    });

    // `to_object` is the { domain, type } pair a mapping entry takes, so it must survive.
    it('keeps to_object as the domain and type pair under --json', async () => {
      await listTargetAssociationsCommand({ target: 'contacts.contact', json: true });

      expect(JSON.parse(output())).toEqual({ association_definitions: ASSOCIATIONS });
    });

    it('names the related object when the API gives it no label', async () => {
      svc.listTargetAssociations.mockResolvedValue([
        {
          to_object: { domain: 'objects', type: 'company' },
          singular_label: '',
          identifiers: [],
          cardinality: 'n-1',
        },
      ]);

      await listTargetAssociationsCommand({ target: 'contacts.contact' });

      // The related object stands where the label would, not after a blank one.
      expect(output()).toMatch(/^ {2}\S*objects\.company\S*$/m);
    });

    it('says so when there are none', async () => {
      svc.listTargetAssociations.mockResolvedValue([]);

      await listTargetAssociationsCommand({ target: 'contacts.contact' });

      expect(output()).toContain('no associations');
    });
  });
  describe('attributes create', () => {
    const base = { target: 'contacts.contact', label: 'Customer tier', specFile: 'type.json' };

    it('requires the target, the label and the type before asking the API anything', async () => {
      await expect(
        createTargetAttributeCommand({ label: 'x', specFile: 'type.json' }),
      ).rejects.toThrow('--target is required');
      await expect(
        createTargetAttributeCommand({ target: 'contacts.contact', specFile: 'type.json' }),
      ).rejects.toThrow('--label is required');
      await expect(
        createTargetAttributeCommand({ target: 'contacts.contact', label: 'x' }),
      ).rejects.toThrow(/--spec-file <path>.*--spec-stdin/s);
      expect(svc.createTargetAttribute).not.toHaveBeenCalled();
    });

    it('refuses a type with no "type" locally', async () => {
      files['type.json'] = JSON.stringify({ options: [] });

      await expect(createTargetAttributeCommand(base)).rejects.toThrow(/"type" is required/);
      expect(svc.createTargetAttribute).not.toHaveBeenCalled();
    });

    it('sends the label and the type as given, options included', async () => {
      files['type.json'] = JSON.stringify({ type: 'category', options: [{ value: 'gold' }] });

      await createTargetAttributeCommand(base);

      expect(svc.createTargetAttribute).toHaveBeenCalledWith('contacts.contact', 'Customer tier', {
        type: 'category',
        options: [{ value: 'gold' }],
      });
    });

    it('reads the type from stdin', async () => {
      stdin['--spec-stdin'] = JSON.stringify({ type: 'text' });

      await createTargetAttributeCommand({
        target: 'contacts.contact',
        label: 'Customer tier',
        specStdin: true,
      });

      expect(svc.createTargetAttribute).toHaveBeenCalled();
    });

    it('prints the attribute under its API key name with --json', async () => {
      await createTargetAttributeCommand({ ...base, json: true });

      expect(JSON.parse(output())).toEqual({
        target_object_attribute_definition: {
          key: 'tier',
          label: 'Customer tier',
          type: { kind: 'brevo', type: 'text' },
          is_system: false,
        },
      });
    });

    it('says what was created, and that its key is what a mapping refers to', async () => {
      await createTargetAttributeCommand(base);

      expect(output()).toContain('Created attribute tier ("Customer tier")');
      expect(output()).toContain('attribute_id');
    });

    it("shows the server's reasons when it refuses the type", async () => {
      svc.createTargetAttribute.mockRejectedValue(
        new ApiError('invalid', 400, undefined, undefined, {
          details: { errors: [{ reason: 'unknown-attribute-type' }] },
        }),
      );

      await expect(createTargetAttributeCommand(base)).rejects.toThrow(
        /attribute type is not valid:\n {2}- unknown-attribute-type/,
      );
    });

    it('turns a 404 into a message naming the target', async () => {
      svc.createTargetAttribute.mockRejectedValue(new ApiError('not found', 404));

      await expect(createTargetAttributeCommand({ ...base, target: 'nope.nope' })).rejects.toThrow(
        /No target object has the ID "nope.nope"/,
      );
    });
  });
});
