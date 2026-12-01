import { cleanText } from './text';
import type {
  Branch,
  FieldNode,
  FormGroup,
  FormModel,
  FormNode,
  ObjectNode,
  OneOfNode,
  PrimitiveKind,
  Scalar,
} from './types';

type Raw = Record<string, unknown>;

const DEFAULT_GROUP = '__default';

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is Scalar {
  return ['string', 'number', 'boolean'].includes(typeof value);
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * The effective JSON Schema type. Draft-07 allows a list (`["null", "string"]` is how an
 * optional field is commonly declared); the first non-null entry is the one to prompt for.
 */
function resolveType(type: unknown): string | undefined {
  if (typeof type === 'string') return type;
  if (Array.isArray(type)) {
    return type.find((t): t is string => typeof t === 'string' && t !== 'null');
  }
  return undefined;
}

function isPrimitive(type: string | undefined): type is PrimitiveKind {
  return type === 'string' || type === 'integer' || type === 'number' || type === 'boolean';
}

/**
 * The value a `oneOf` branch is selected by: `const`, or a single-value `enum` — both
 * appear in real specs, and the platform's own form builder accepts both.
 */
export function discriminatorValue(field: unknown): string | undefined {
  if (!isRecord(field)) return undefined;
  if (field.const !== undefined) return String(field.const);
  if (Array.isArray(field.enum) && field.enum.length === 1) return String(field.enum[0]);
  return undefined;
}

function findDiscriminatorKey(properties: unknown): string | undefined {
  if (!isRecord(properties)) return undefined;
  return Object.keys(properties).find((key) => discriminatorValue(properties[key]) !== undefined);
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Stable sort by `order`, which the spec leaves out for most fields. */
function sortByOrder(nodes: FormNode[]): FormNode[] {
  return [...nodes].sort((a, b) => a.order - b.order);
}

interface Context {
  warnings: string[];
}

function baseOf(
  key: string,
  raw: Raw,
  path: string[],
  required: boolean,
  alwaysVisible: boolean,
): Omit<FieldNode, 'node' | 'kind' | 'secret' | 'multiline'> {
  const help = cleanText(raw.description);
  return {
    key,
    path,
    label: cleanText(raw.title) || key,
    ...(help ? { help } : {}),
    required,
    optional: !(required || raw.always_show === true || alwaysVisible),
    order: numberOrUndefined(raw.order) ?? 0,
    default: raw.default,
  };
}

function buildField(
  key: string,
  raw: Raw,
  path: string[],
  required: boolean,
  alwaysVisible: boolean,
  kind: FieldNode['kind'],
  note?: string,
): FieldNode {
  const field: FieldNode = {
    ...baseOf(key, raw, path, required, alwaysVisible),
    node: 'field',
    kind,
    secret: raw.airbyte_secret === true,
    multiline: raw.multiline === true,
    ...(note ? { note } : {}),
  };
  if (raw.const !== undefined) field.fixed = { value: raw.const };
  return field;
}

function buildNode(
  key: string,
  raw: unknown,
  path: string[],
  required: boolean,
  alwaysVisible: boolean,
  ctx: Context,
): FormNode {
  const here = [...path, key];
  const where = here.join('.');

  if (!isRecord(raw)) {
    ctx.warnings.push(`'${where}' is not a schema object; it is asked for as free text.`);
    return buildField(key, {}, here, required, alwaysVisible, 'string', 'schema not understood');
  }

  if (Array.isArray(raw.oneOf)) {
    const node = buildOneOf(key, raw, here, required, alwaysVisible, ctx);
    if (node) return node;
    ctx.warnings.push(
      `'${where}' offers alternatives with no fixed discriminator; it is asked for as JSON.`,
    );
    return buildField(key, raw, here, required, alwaysVisible, 'json', 'no discriminator');
  }

  const type = resolveType(raw.type);

  // An enum wins over the declared type: it is a closed list whatever the underlying type.
  if (Array.isArray(raw.enum) && raw.enum.length > 0 && raw.enum.every(isScalar)) {
    const field = buildField(key, raw, here, required, alwaysVisible, 'enum');
    field.options = raw.enum as Scalar[];
    return field;
  }

  if (isRecord(raw.properties) && (type === 'object' || type === undefined)) {
    return buildObject(key, raw, here, required, alwaysVisible, ctx);
  }

  if (type === 'array') {
    return buildArray(key, raw, here, required, alwaysVisible, ctx);
  }

  if (isPrimitive(type)) {
    const field = buildField(key, raw, here, required, alwaysVisible, type);
    if (type === 'string' && (raw.format === 'date-time' || raw.format === 'date')) {
      field.format = raw.format;
    }
    if (typeof raw.pattern === 'string') {
      try {
        field.pattern = new RegExp(raw.pattern);
        const hint = cleanText(raw.pattern_descriptor);
        if (hint) field.patternHint = hint;
      } catch {
        ctx.warnings.push(`'${where}' has a pattern this CLI cannot compile; it is not enforced.`);
      }
    }
    const minimum = numberOrUndefined(raw.minimum);
    const maximum = numberOrUndefined(raw.maximum);
    if (minimum !== undefined) field.minimum = minimum;
    if (maximum !== undefined) field.maximum = maximum;
    return field;
  }

  // `object` without properties, or a type this engine does not interpret.
  const why = type ? `type '${cleanText(type)}'` : 'no declared type';
  if (raw.const === undefined) {
    ctx.warnings.push(`'${where}' has ${why}; it is asked for as JSON.`);
  }
  return buildField(key, raw, here, required, alwaysVisible, 'json', why);
}

function buildArray(
  key: string,
  raw: Raw,
  path: string[],
  required: boolean,
  alwaysVisible: boolean,
  ctx: Context,
): FieldNode {
  const items = isRecord(raw.items) ? raw.items : undefined;
  const itemType = items ? resolveType(items.type) : undefined;
  if (items && isPrimitive(itemType)) {
    const field = buildField(key, raw, path, required, alwaysVisible, 'array');
    field.itemKind = itemType;
    if (Array.isArray(items.enum) && items.enum.length > 0 && items.enum.every(isScalar)) {
      field.itemOptions = items.enum as Scalar[];
    }
    return field;
  }
  ctx.warnings.push(
    `'${path.join('.')}' is a list of non-primitive items; it is asked for as JSON.`,
  );
  return buildField(key, raw, path, required, alwaysVisible, 'json', 'list of objects');
}

function buildChildren(
  properties: Raw,
  requiredKeys: string[],
  path: string[],
  ctx: Context,
  skipKey?: string,
): FormNode[] {
  const nodes = Object.entries(properties)
    .filter(([key]) => key !== skipKey)
    .map(([key, raw]) => buildNode(key, raw, path, requiredKeys.includes(key), false, ctx));
  return sortByOrder(nodes);
}

function buildObject(
  key: string,
  raw: Raw,
  path: string[],
  required: boolean,
  alwaysVisible: boolean,
  ctx: Context,
): ObjectNode {
  const { default: _unused, ...base } = baseOf(key, raw, path, required, alwaysVisible);
  return {
    ...base,
    node: 'object',
    children: buildChildren(raw.properties as Raw, stringArray(raw.required), path, ctx),
  };
}

function buildOneOf(
  key: string,
  raw: Raw,
  path: string[],
  required: boolean,
  alwaysVisible: boolean,
  ctx: Context,
): OneOfNode | undefined {
  const schemas = (raw.oneOf as unknown[]).filter(isRecord);
  // The first branch that has a discriminator names it; branches without it are unusable.
  const discriminator = schemas
    .map((schema) => findDiscriminatorKey(schema.properties))
    .find((found) => found !== undefined);
  if (!discriminator) return undefined;

  const branches: Branch[] = [];
  for (const schema of schemas) {
    const properties = isRecord(schema.properties) ? schema.properties : {};
    const value = discriminatorValue(properties[discriminator]);
    if (value === undefined) {
      ctx.warnings.push(
        `'${path.join('.')}' has an alternative without '${discriminator}'; skipped.`,
      );
      continue;
    }
    branches.push({
      value,
      label: cleanText(schema.title) || value,
      children: buildChildren(properties, stringArray(schema.required), path, ctx, discriminator),
    });
  }
  if (branches.length === 0) return undefined;

  const { default: _unused, ...base } = baseOf(key, raw, path, required, alwaysVisible);
  return {
    ...base,
    node: 'oneOf',
    discriminator,
    display: raw.display_type === 'radio' ? 'radio' : 'select',
    branches,
  };
}

/**
 * Interpret a connector's specification into a form model.
 *
 * Lenient by design: a construct this engine cannot render becomes a JSON prompt (or, for a
 * non-schema value, free text) with a warning, so one odd field never blocks connecting.
 * What it will not do is guess a *type* — a value that fails the field's declared type is
 * rejected, not coerced.
 *
 * Mirrors the platform's own form builder where the two overlap: fields are sorted by
 * `order`, grouped by `group` (declared `groups` first, in their declared order), required
 * fields and `always_show` fields are asked up front and the rest are optional, and a
 * `oneOf` is told apart by its `const`/single-value-`enum` discriminator.
 */
export function buildForm(rawSpec: unknown): FormModel {
  const ctx: Context = { warnings: [] };
  const spec = isRecord(rawSpec) ? rawSpec : {};
  const properties = isRecord(spec.properties) ? spec.properties : undefined;
  if (!properties) {
    ctx.warnings.push('The connector specification declares no properties.');
    return { groups: [], warnings: ctx.warnings };
  }

  const requiredKeys = stringArray(spec.required);
  const byGroup = new Map<string, FormNode[]>();
  for (const [key, raw] of Object.entries(properties)) {
    // A `oneOf` at the root is always asked, required or not — as the platform's form does.
    const alwaysVisible = isRecord(raw) && Array.isArray(raw.oneOf);
    const node = buildNode(key, raw, [], requiredKeys.includes(key), alwaysVisible, ctx);
    const group = isRecord(raw) && typeof raw.group === 'string' ? raw.group : DEFAULT_GROUP;
    byGroup.set(group, [...(byGroup.get(group) ?? []), node]);
  }

  const declared = (Array.isArray(spec.groups) ? spec.groups : [])
    .filter(isRecord)
    .filter((g): g is Raw & { id: string } => typeof g.id === 'string');

  const groups: FormGroup[] = [];
  for (const { id, title } of declared) {
    const nodes = byGroup.get(id);
    if (!nodes) continue;
    const cleaned = cleanText(title);
    groups.push({ id, ...(cleaned ? { title: cleaned } : {}), nodes: sortByOrder(nodes) });
    byGroup.delete(id);
  }
  for (const [id, nodes] of byGroup) {
    groups.push({ id, nodes: sortByOrder(nodes) });
  }

  return { groups, warnings: ctx.warnings };
}
