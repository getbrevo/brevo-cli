import { buildForm, coerceInput, rootNodes, validateValue } from '../../../lib/connector-form';
import type { FieldNode } from '../../../lib/connector-form';
import { databaseSpec, fileSpec } from './fixtures';

const fileFields = rootNodes(buildForm(fileSpec));
const dbFields = rootNodes(buildForm(databaseSpec));
const get = (nodes: ReturnType<typeof rootNodes>, key: string) =>
  nodes.find((n) => n.key === key) as FieldNode;

describe('connector-form: coerceInput', () => {
  describe('blank', () => {
    it.each(['', '   ', '\n'])('is "left blank" for %j, for any kind', (raw) => {
      expect(coerceInput(get(fileFields, 'host'), raw)).toEqual({ ok: true, value: undefined });
      expect(coerceInput(get(fileFields, 'pool_size'), raw)).toEqual({
        ok: true,
        value: undefined,
      });
    });
  });

  describe('integer and number', () => {
    const port = get(dbFields, 'port');

    it('parses a whole number', () => {
      expect(coerceInput(port, ' 5432 ')).toEqual({ ok: true, value: 5432 });
    });

    it.each(['54.5', 'abc', '1e3', '0x10', '12abc'])('rejects %j as an integer', (raw) => {
      expect(coerceInput(port, raw)).toEqual({ ok: false, error: 'must be a whole number' });
    });

    it('enforces minimum and maximum', () => {
      expect(coerceInput(port, '-1')).toEqual({ ok: false, error: 'must be at least 0' });
      expect(coerceInput(port, '70000')).toEqual({ ok: false, error: 'must be at most 65536' });
    });

    it('parses a decimal for a number field and rejects text', () => {
      const ratio = get(fileFields, 'ratio');
      expect(coerceInput(ratio, '0.25')).toEqual({ ok: true, value: 0.25 });
      expect(coerceInput(ratio, 'x')).toEqual({ ok: false, error: 'must be a number' });
      expect(coerceInput(ratio, '2')).toEqual({ ok: false, error: 'must be at most 1' });
    });
  });

  describe('boolean', () => {
    const recursive = get(fileFields, 'recursive');

    it.each([
      ['true', true],
      ['YES', true],
      ['y', true],
      ['1', true],
      ['false', false],
      ['No', false],
      ['0', false],
    ])('reads %j as %s', (raw, value) => {
      expect(coerceInput(recursive, raw)).toEqual({ ok: true, value });
    });

    it('rejects anything else', () => {
      expect(coerceInput(recursive, 'maybe')).toEqual({
        ok: false,
        error: 'must be true or false',
      });
    });
  });

  describe('enum', () => {
    it('accepts a listed value', () => {
      expect(coerceInput(get(fileFields, 'file_type'), 'json')).toEqual({
        ok: true,
        value: 'json',
      });
    });

    it('maps typed text back to the option’s own type', () => {
      expect(coerceInput(get(fileFields, 'compression_level'), '5')).toEqual({
        ok: true,
        value: 5,
      });
    });

    it('rejects an unlisted value and lists the options', () => {
      expect(coerceInput(get(fileFields, 'file_type'), 'xml')).toEqual({
        ok: false,
        error: 'must be one of: csv, json, parquet',
      });
    });
  });

  describe('dates', () => {
    const start = get(dbFields, 'start_date');

    it('accepts an ISO 8601 date-time', () => {
      expect(coerceInput(start, '2024-01-31T10:00:00Z')).toEqual({
        ok: true,
        value: '2024-01-31T10:00:00Z',
      });
    });

    // The platform's date picker sends exactly this for a chosen day.
    it('reads a bare date as midnight UTC for a date-time field', () => {
      expect(coerceInput(start, '2024-01-31')).toEqual({ ok: true, value: '2024-01-31T00:00:00Z' });
    });

    it.each(['yesterday', '2024-02-30', '2024-13-01', '2024-01-31T25:00:00Z'])(
      'rejects %j',
      (raw) => {
        const result = coerceInput(start, raw);
        expect(result.ok).toBe(false);
      },
    );

    it('checks a `date` field as a calendar date', () => {
      const day = get(fileFields, 'day');
      expect(coerceInput(day, '2024-02-29')).toEqual({ ok: true, value: '2024-02-29' });
      expect(coerceInput(day, '2023-02-29').ok).toBe(false);
    });
  });

  describe('pattern', () => {
    it('reports the descriptor, not the raw regex, when there is one', () => {
      const field: FieldNode = {
        ...get(dbFields, 'start_date'),
        format: undefined,
        pattern: /^[a-z]+$/,
        patternHint: 'lowercase letters',
      };
      expect(coerceInput(field, 'ABC')).toEqual({
        ok: false,
        error: 'must match lowercase letters',
      });
    });
  });

  describe('lists', () => {
    const ports = get(fileFields, 'ports');
    const formats = get(fileFields, 'formats');
    const schemas = get(dbFields, 'schemas');

    it('splits a comma-separated list and trims items', () => {
      expect(coerceInput(schemas, 'public, sales ,,hr')).toEqual({
        ok: true,
        value: ['public', 'sales', 'hr'],
      });
    });

    it('accepts a JSON array, which is how an item can contain a comma', () => {
      expect(coerceInput(schemas, '["a,b","c"]')).toEqual({ ok: true, value: ['a,b', 'c'] });
    });

    it('types each item and names the offending one', () => {
      expect(coerceInput(ports, '22, 80')).toEqual({ ok: true, value: [22, 80] });
      expect(coerceInput(ports, '22, http')).toEqual({
        ok: false,
        error: 'item 2 must be a whole number',
      });
    });

    it('constrains items to their enum', () => {
      expect(coerceInput(formats, 'csv,json')).toEqual({ ok: true, value: ['csv', 'json'] });
      expect(coerceInput(formats, 'csv,xml')).toEqual({
        ok: false,
        error: 'item 2 must be one of: csv, json',
      });
    });

    it('rejects malformed or non-list JSON', () => {
      expect(coerceInput(schemas, '[oops').ok).toBe(false);
      expect(coerceInput(schemas, '[1,')).toEqual({
        ok: false,
        error: 'must be a comma-separated list or a JSON array',
      });
    });
  });

  describe('json', () => {
    const json: FieldNode = { ...get(fileFields, 'host'), kind: 'json' };

    it('parses JSON', () => {
      expect(coerceInput(json, '{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
    });

    it('rejects text that is not JSON', () => {
      expect(coerceInput(json, 'not json')).toEqual({ ok: false, error: 'must be valid JSON' });
    });
  });

  describe('text', () => {
    it('keeps a string exactly, including inner and edge spaces, minus the line ending', () => {
      expect(coerceInput(get(fileFields, 'host'), '  a b  \n')).toEqual({
        ok: true,
        value: '  a b  ',
      });
    });

    it('keeps a multi-line secret intact', () => {
      const ca = (
        rootNodes(buildForm(databaseSpec)).find((n) => n.key === 'ssl_mode') as never as {
          branches: { children: FieldNode[] }[];
        }
      ).branches[1]!.children[0]!;
      const pem = '-----BEGIN CERTIFICATE-----\nAAA\n-----END CERTIFICATE-----';
      expect(coerceInput(ca, pem)).toEqual({ ok: true, value: pem });
    });
  });

  // A rejected password must not come back out in an error line.
  describe('errors never echo what was typed', () => {
    it.each([
      ['integer', get(dbFields, 'port'), 'hunter2-not-a-number'],
      ['enum', get(fileFields, 'file_type'), 'hunter2-not-an-option'],
      ['date', get(dbFields, 'start_date'), 'hunter2-not-a-date'],
      ['boolean', get(fileFields, 'recursive'), 'hunter2-not-a-bool'],
    ])('for %s', (_label, field, typed) => {
      const result = coerceInput(field, typed);
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain('hunter2');
    });
  });
});

describe('connector-form: validateValue', () => {
  it('accepts a typed value that fits', () => {
    expect(validateValue(get(dbFields, 'port'), 5432)).toBeUndefined();
  });

  it('rejects a value of the wrong type — typed answers (e.g. from a file) are not coerced', () => {
    expect(validateValue(get(dbFields, 'port'), '5432')).toBe('must be a whole number');
    expect(validateValue(get(fileFields, 'recursive'), 'true')).toBe('must be true or false');
  });

  it('rejects a non-list for a list field', () => {
    expect(validateValue(get(fileFields, 'ports'), 22)).toBe('must be a list');
  });
});
