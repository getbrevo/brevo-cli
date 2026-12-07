import { MAX_STDIN_BYTES, readStreamText } from '../../../commands/ingestion/headless';
import {
  JsonInputDeps,
  readJsonInput,
  processJsonInputDeps,
} from '../../../commands/ingestion/json-input';

const FLAGS = { file: '--spec-file', stdin: '--spec-stdin' };

function makeDeps(overrides: Partial<JsonInputDeps> = {}): JsonInputDeps {
  return {
    stdinIsTTY: false,
    readStdin: jest.fn().mockResolvedValue('{}'),
    readFile: jest.fn().mockReturnValue('{}'),
    ...overrides,
  };
}

describe('ingestion/json-input', () => {
  describe('readJsonInput', () => {
    it('reads a JSON object from a file', async () => {
      const deps = makeDeps({ readFile: jest.fn().mockReturnValue('{"name":"Orders"}') });

      await expect(readJsonInput({ file: 'spec.json' }, FLAGS, deps)).resolves.toEqual({
        name: 'Orders',
      });
      expect(deps.readFile).toHaveBeenCalledWith('spec.json');
      expect(deps.readStdin).not.toHaveBeenCalled();
    });

    it('reads a JSON object from stdin', async () => {
      const deps = makeDeps({ readStdin: jest.fn().mockResolvedValue('{"name":"Orders"}') });

      await expect(readJsonInput({ stdin: true }, FLAGS, deps)).resolves.toEqual({
        name: 'Orders',
      });
      expect(deps.readFile).not.toHaveBeenCalled();
    });

    it('requires one of the two, naming both flags', async () => {
      await expect(readJsonInput({}, FLAGS, makeDeps())).rejects.toThrow(
        /--spec-file <path>.*--spec-stdin/s,
      );
    });

    it('refuses both at once, before reading either', async () => {
      const deps = makeDeps();

      await expect(readJsonInput({ file: 'spec.json', stdin: true }, FLAGS, deps)).rejects.toThrow(
        '--spec-file and --spec-stdin cannot be used together',
      );
      expect(deps.readFile).not.toHaveBeenCalled();
      expect(deps.readStdin).not.toHaveBeenCalled();
    });

    it('refuses stdin when it is a terminal, without waiting on it', async () => {
      const deps = makeDeps({ stdinIsTTY: true });

      await expect(readJsonInput({ stdin: true }, FLAGS, deps)).rejects.toThrow(
        '--spec-stdin reads JSON from a pipe',
      );
      expect(deps.readStdin).not.toHaveBeenCalled();
    });

    it('names the path of a file it cannot read', async () => {
      const deps = makeDeps({
        readFile: jest.fn(() => {
          throw new Error('ENOENT');
        }),
      });

      await expect(readJsonInput({ file: 'missing.json' }, FLAGS, deps)).rejects.toThrow(
        'Cannot read missing.json.',
      );
    });

    it('says which input is not valid JSON and where', async () => {
      const deps = makeDeps({ readFile: jest.fn().mockReturnValue('{"name": ') });

      await expect(readJsonInput({ file: 'spec.json' }, FLAGS, deps)).rejects.toThrow(
        /^--spec-file is not valid JSON: /,
      );
    });

    it.each([
      ['an array', '[1,2]'],
      ['a string', '"text"'],
      ['a number', '12'],
      ['null', 'null'],
    ])('rejects %s, which is not an object', async (_label, text) => {
      const deps = makeDeps({ readStdin: jest.fn().mockResolvedValue(text) });

      await expect(readJsonInput({ stdin: true }, FLAGS, deps)).rejects.toThrow(
        '--spec-stdin must be a JSON object.',
      );
    });
  });

  describe('processJsonInputDeps', () => {
    it('names its own stdin flag, not --secrets-stdin, when the input is too large', async () => {
      const original = Object.getOwnPropertyDescriptor(process, 'stdin');
      async function* oversized(): AsyncIterable<Buffer> {
        yield Buffer.alloc(MAX_STDIN_BYTES + 1);
      }
      Object.defineProperty(process, 'stdin', { value: oversized(), configurable: true });
      try {
        await expect(processJsonInputDeps(FLAGS).readStdin()).rejects.toThrow(
          /^--spec-stdin received more than/,
        );
      } finally {
        if (original) Object.defineProperty(process, 'stdin', original);
      }
    });

    it('keeps --secrets-stdin as the default flag named by readStreamText', async () => {
      async function* oversized(): AsyncIterable<Buffer> {
        yield Buffer.alloc(11);
      }
      await expect(readStreamText(oversized(), 10)).rejects.toThrow(
        /^--secrets-stdin received more than 10 bytes/,
      );
    });
  });
});
