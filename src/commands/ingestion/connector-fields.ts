import type { FieldKind, FormModel, FormNode } from '../../lib/connector-form';
import { rootNodes } from '../../lib/connector-form';
import { cleanText } from '../../lib/connector-form/text';
import { secretEnvName } from './headless';

/**
 * What `connectors get` says about a connector: the settings its configuration takes, in the
 * order `connect` would ask for them, read from the same form model so the two can never
 * disagree about what a connector needs. Nothing here knows a connector's field names.
 */

type Obj = Record<string, unknown>;

export interface ConnectorField {
  /** Dotted path from the root of the configuration, which is how `--field` names it. */
  path: string;
  label: string;
  help?: string;
  kind: FieldKind;
  /** Asked for by default; an optional field can be left out. */
  required: boolean;
  secret: boolean;
  /** The environment variable that carries a secret field (never `--field`). */
  env?: string;
  default?: unknown;
  /** The allowed values of an `enum`, or of a `oneOf`'s discriminator. */
  options?: Array<string | number | boolean>;
  format?: string;
  /** Present only inside a `oneOf` branch: the discriminator values that make it apply. */
  when?: Record<string, string>;
}

function flatten(nodes: FormNode[], when: Record<string, string>, out: ConnectorField[]): void {
  const applies = Object.keys(when).length > 0 ? { when } : {};
  for (const node of nodes) {
    switch (node.node) {
      case 'field':
        // A `const` is fixed by the spec and never asked for, so it is not a setting.
        if (node.fixed) break;
        out.push({
          path: node.path.join('.'),
          label: cleanText(node.label),
          ...(node.help ? { help: cleanText(node.help) } : {}),
          kind: node.kind,
          required: !node.optional,
          secret: node.secret,
          ...(node.secret ? { env: secretEnvName(node.path) } : {}),
          ...(node.default !== undefined ? { default: node.default } : {}),
          ...(node.options ? { options: node.options } : {}),
          ...(node.format ? { format: node.format } : {}),
          ...applies,
        });
        break;
      case 'object':
        flatten(node.children, when, out);
        break;
      case 'oneOf': {
        const key = [...node.path, node.discriminator].join('.');
        out.push({
          path: key,
          label: cleanText(node.label),
          ...(node.help ? { help: cleanText(node.help) } : {}),
          kind: 'enum',
          required: !node.optional,
          secret: false,
          options: node.branches.map((branch) => branch.value),
          ...applies,
        });
        for (const branch of node.branches) {
          flatten(branch.children, { ...when, [key]: branch.value }, out);
        }
        break;
      }
    }
  }
}

/** Every setting of the connector, with the conditions under which each applies. */
export function describeFields(model: FormModel): ConnectorField[] {
  const fields: ConnectorField[] = [];
  flatten(rootNodes(model), {}, fields);
  return fields;
}

function placeholder(node: Extract<FormNode, { node: 'field' }>): unknown {
  if (node.default !== undefined) return node.default;
  if (node.options && node.options.length > 0) return node.options[0];
  switch (node.kind) {
    case 'integer':
    case 'number':
      return node.minimum ?? 0;
    case 'boolean':
      return false;
    case 'array':
      return [];
    case 'json':
      return {};
    default:
      return `<${node.key}>`;
  }
}

function exampleOf(nodes: FormNode[]): Obj {
  // A null prototype, so a spec that names a property `__proto__` stays an ordinary key.
  const out: Obj = Object.create(null);
  for (const node of nodes) {
    if (node.node === 'field') {
      if (node.fixed) continue;
      if (!node.optional) out[node.key] = placeholder(node);
    } else if (node.node === 'object') {
      if (!node.optional) out[node.key] = exampleOf(node.children);
    } else if (!node.optional) {
      // The first branch stands for the choice; the others are in `describeFields`.
      const first = node.branches[0];
      if (first)
        out[node.key] = { [node.discriminator]: first.value, ...exampleOf(first.children) };
    }
  }
  return out;
}

/**
 * A configuration holding only the settings that are asked for by default, with a stand-in
 * value for each, so the shape of the JSON `--secrets-stdin` takes can be seen at a glance.
 */
export function exampleConfiguration(model: FormModel): Obj {
  return exampleOf(rootNodes(model));
}
