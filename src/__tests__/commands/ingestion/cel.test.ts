import {
  assignableAttributesCommand,
  celConfigCommand,
  celValidateCommand,
} from '../../../commands/ingestion/cel';
import { ApiError } from '../../../lib/errors';

jest.mock('../../../commands/ingestion/runtime', () => ({
  ingestionService: {
    getCelConfig: jest.fn(),
    validateFormulas: jest.fn(),
    getAssignableAttributes: jest.fn(),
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

const FIELDS = { email: { type: 'string' }, first_name: { type: 'string' } };
const FORMULAS = { full_name: "first_name + ' ' + email" };

describe('ingestion/cel', () => {
  let stdoutSpy: jest.SpyInstance;
  let files: Record<string, string>;
  let stdin: Record<string, string>;
  const output = () => stdoutSpy.mock.calls.map((call) => String(call[0])).join('');

  beforeEach(() => {
    jest.clearAllMocks();
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    files = {
      'fields.json': JSON.stringify(FIELDS),
      'formulas.json': JSON.stringify(FORMULAS),
    };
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

  describe('cel config', () => {
    const CONFIG = {
      variables: [{ name: 'email', type: { ref: 'string' } }],
      functions: [
        { id: 'size', name: 'size' },
        { id: 'int', name: 'int' },
      ],
      operators: [{ id: 'add', symbol: '+' }],
    };

    beforeEach(() => {
      svc.getCelConfig.mockResolvedValue(CONFIG as never);
    });

    it('needs the fields, from a file or from stdin', async () => {
      await expect(celConfigCommand({})).rejects.toThrow(/--fields-file <path>.*--fields-stdin/s);
      expect(svc.getCelConfig).not.toHaveBeenCalled();
    });

    it('sends the fields map from the file as it is', async () => {
      await celConfigCommand({ fieldsFile: 'fields.json', json: true });

      expect(svc.getCelConfig).toHaveBeenCalledWith(FIELDS);
      expect(JSON.parse(output())).toEqual(CONFIG);
    });

    it('reads the fields from stdin', async () => {
      stdin['--fields-stdin'] = JSON.stringify({ a: { type: 'integer' } });

      await celConfigCommand({ fieldsStdin: true, json: true });

      expect(svc.getCelConfig).toHaveBeenCalledWith({ a: { type: 'integer' } });
    });

    it('still shows a variable whose type is a bare string', async () => {
      svc.getCelConfig.mockResolvedValue({
        ...CONFIG,
        variables: [{ name: 'age', type: 'int' }],
      } as never);

      await celConfigCommand({ fieldsFile: 'fields.json' });

      expect(output()).toMatch(/age\s+int/);
    });

    it('lists variables with their types, and the functions and operators by name', async () => {
      await celConfigCommand({ fieldsFile: 'fields.json' });

      const text = output();
      expect(text).toContain('Variables (1)');
      expect(text).toMatch(/email\s+string/);
      expect(text).toContain('Functions (2)');
      expect(text).toContain('size, int');
      expect(text).toContain('Operators (1)');
      expect(text).toContain('+');
    });

    it('copes with a response that lacks sections', async () => {
      svc.getCelConfig.mockResolvedValue({} as never);

      await expect(celConfigCommand({ fieldsFile: 'fields.json' })).resolves.toBeUndefined();
      expect(output()).toContain('Functions (0)');
    });

    it('strips terminal control sequences from server-provided names', async () => {
      svc.getCelConfig.mockResolvedValue({
        functions: [{ name: 'evil\u001b[31mfn' }],
      } as never);

      await celConfigCommand({ fieldsFile: 'fields.json' });

      expect(output()).not.toContain('\u001b[31m');
    });
  });

  describe('cel validate', () => {
    const VALID = {
      results: { full_name: { is_valid: true, data_type: { type: 'string' }, errors: [] } },
    };

    beforeEach(() => {
      svc.validateFormulas.mockResolvedValue(VALID as never);
    });

    const base = { fieldsFile: 'fields.json', formulasFile: 'formulas.json' };

    it('needs both the fields and the formulas', async () => {
      await expect(celValidateCommand({ fieldsFile: 'fields.json' })).rejects.toThrow(
        /--formulas-file <path>/,
      );
      await expect(celValidateCommand({ formulasFile: 'formulas.json' })).rejects.toThrow(
        /--fields-file <path>/,
      );
      expect(svc.validateFormulas).not.toHaveBeenCalled();
    });

    it('refuses to read both from stdin, before reading anything', async () => {
      await expect(celValidateCommand({ fieldsStdin: true, formulasStdin: true })).rejects.toThrow(
        '--fields-stdin and --formulas-stdin cannot both read stdin',
      );
      expect(svc.validateFormulas).not.toHaveBeenCalled();
    });

    it('sends the fields and the formulas it was given', async () => {
      await celValidateCommand({ ...base, json: true });

      expect(svc.validateFormulas).toHaveBeenCalledWith(FIELDS, FORMULAS);
    });

    // The OpenAPI file documents `{ expression }`; the service decodes a string.
    it('rejects a formula written as an object, naming it, before calling the API', async () => {
      files['formulas.json'] = JSON.stringify({
        full_name: { expression: 'a + b' },
        ok: 'a',
        also_bad: 3,
      });

      await expect(celValidateCommand(base)).rejects.toThrow(
        /must be a CEL expression written as a string.*full_name, also_bad/s,
      );
      expect(svc.validateFormulas).not.toHaveBeenCalled();
    });

    it('adds a top-level valid to the server response under --json', async () => {
      await celValidateCommand({ ...base, json: true });

      expect(JSON.parse(output())).toEqual({ valid: true, ...VALID });
    });

    it('is not valid unless every formula is, and still exits normally', async () => {
      svc.validateFormulas.mockResolvedValue({
        results: {
          good: { is_valid: true },
          bad: { is_valid: false, errors: [{ type: 'ParseError' }] },
        },
      } as never);

      await expect(celValidateCommand({ ...base, json: true })).resolves.toBeUndefined();

      expect(JSON.parse(output()).valid).toBe(false);
    });

    it('passes a response with no results through, without inventing valid', async () => {
      svc.validateFormulas.mockResolvedValue({ unexpected: true } as never);

      await celValidateCommand({ ...base, json: true });

      expect(JSON.parse(output())).toEqual({ unexpected: true });
    });

    it('shows a valid formula with its type, and says all are valid', async () => {
      await celValidateCommand(base);

      const text = output();
      expect(text).toContain('✓');
      expect(text).toContain('full_name');
      expect(text).toContain('string');
      expect(text).toContain('The formula is valid.');
    });

    it('explains each kind of problem, with where it is', async () => {
      svc.validateFormulas.mockResolvedValue({
        results: {
          parse: {
            is_valid: false,
            errors: [
              {
                type: 'ParseError',
                parse: {
                  message: 'syntax error',
                  errors: [
                    {
                      message: 'unexpected token',
                      location: { start_line: 1, start_column: 4, stop_line: 1, stop_column: 5 },
                    },
                  ],
                },
              },
            ],
          },
          check: {
            is_valid: false,
            errors: [
              {
                type: 'CheckError',
                check: {
                  errors: [
                    {
                      message: "undeclared reference to 'x'",
                      location: { start_line: 1, start_column: 0, stop_line: 1, stop_column: 1 },
                    },
                  ],
                },
              },
            ],
          },
          loop: {
            is_valid: false,
            errors: [{ type: 'CycleError', cycle: { fields: ['a', 'b', 'a'] } }],
          },
          type: { is_valid: false, errors: [{ type: 'UnsupportedTypeError' }] },
          other: { is_valid: false, errors: [{ type: 'FutureError' }] },
        },
      } as never);

      await celValidateCommand(base);

      const text = output();
      expect(text).toContain('unexpected token (line 1, column 4)');
      expect(text).toContain("undeclared reference to 'x' (line 1, column 0)");
      expect(text).toContain('in a loop: a → b → a');
      expect(text).toContain('cannot be used as a field');
      expect(text).toContain('Problem of type FutureError.');
      expect(text).toContain('5 of 5 formulas are not valid.');
    });

    // The server keeps the place of an error it cannot classify, as null.
    it('still reports an invalid formula whose only error is null', async () => {
      svc.validateFormulas.mockResolvedValue({
        results: { odd: { is_valid: false, errors: [null] } },
      } as never);

      await celValidateCommand(base);

      expect(output()).toContain('✗');
      expect(output()).toContain('Problem of type unknown.');
    });

    it('says so when there are no results', async () => {
      svc.validateFormulas.mockResolvedValue({ results: {} } as never);

      await celValidateCommand(base);

      expect(output()).toContain('returned no results');
    });
  });

  describe('assignable attributes', () => {
    const ASSIGNABLE = {
      email: [
        { key: 'email', label: 'Email' },
        { key: 'SMS', label: 'Phone' },
      ],
      count: [],
    };

    beforeEach(() => {
      svc.getAssignableAttributes.mockResolvedValue(ASSIGNABLE as never);
    });

    it('requires --target before reading or asking anything', async () => {
      await expect(assignableAttributesCommand({ fieldsFile: 'fields.json' })).rejects.toThrow(
        '--target is required',
      );
      expect(svc.getAssignableAttributes).not.toHaveBeenCalled();
    });

    it('needs the fields', async () => {
      await expect(assignableAttributesCommand({ target: 'contacts.contact' })).rejects.toThrow(
        /--fields-file <path>/,
      );
    });

    it('takes the formulas as optional', async () => {
      await assignableAttributesCommand({
        target: 'contacts.contact',
        fieldsFile: 'fields.json',
        json: true,
      });

      expect(svc.getAssignableAttributes).toHaveBeenCalledWith(
        'contacts.contact',
        FIELDS,
        undefined,
      );
    });

    it('sends the formulas when they are given', async () => {
      await assignableAttributesCommand({
        target: 'contacts.contact',
        fieldsFile: 'fields.json',
        formulasFile: 'formulas.json',
        json: true,
      });

      expect(svc.getAssignableAttributes).toHaveBeenCalledWith(
        'contacts.contact',
        FIELDS,
        FORMULAS,
      );
    });

    it('rejects a formula that is not a string here too', async () => {
      files['formulas.json'] = JSON.stringify({ bad: { expression: 'a' } });

      await expect(
        assignableAttributesCommand({
          target: 'contacts.contact',
          fieldsFile: 'fields.json',
          formulasFile: 'formulas.json',
        }),
      ).rejects.toThrow(/written as a string.*bad/s);
    });

    it('prints the map under its API key name with --json', async () => {
      await assignableAttributesCommand({
        target: 'contacts.contact',
        fieldsFile: 'fields.json',
        json: true,
      });

      expect(JSON.parse(output())).toEqual({ assignable_attributes: ASSIGNABLE });
    });

    it('lists, for each field, the attributes it can fill, and says when none can', async () => {
      await assignableAttributesCommand({ target: 'contacts.contact', fieldsFile: 'fields.json' });

      const text = output();
      expect(text).toContain('email (Email), SMS (Phone)');
      expect(text).toContain('no attribute fits this type');
    });

    it('turns a 404 into a message naming the target', async () => {
      svc.getAssignableAttributes.mockRejectedValue(new ApiError('not found', 404));

      await expect(
        assignableAttributesCommand({ target: 'nope.nope', fieldsFile: 'fields.json' }),
      ).rejects.toThrow(/No target object has the ID "nope.nope"/);
    });
  });
});
