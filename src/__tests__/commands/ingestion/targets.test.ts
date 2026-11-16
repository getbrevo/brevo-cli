import {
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
  },
  ingestionGate: { guard: jest.fn((action: () => Promise<unknown>) => action()) },
}));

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
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    svc.listTargetObjects.mockResolvedValue(TARGETS);
    svc.listTargetAttributes.mockResolvedValue(ATTRIBUTES);
    svc.listTargetAssociations.mockResolvedValue(ASSOCIATIONS);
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

    it('says so when there are none', async () => {
      svc.listTargetAssociations.mockResolvedValue([]);

      await listTargetAssociationsCommand({ target: 'contacts.contact' });

      expect(output()).toContain('no associations');
    });
  });
});
