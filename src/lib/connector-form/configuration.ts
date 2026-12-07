import { normalizeDateTime, validateValue } from './value';
import type {
  Answers,
  Branch,
  FieldError,
  FieldNode,
  FormModel,
  FormNode,
  OneOfNode,
} from './types';

export interface BuildResult {
  /** The connector configuration to send. Meaningful only when `errors` is empty. */
  configuration: Record<string, unknown>;
  errors: FieldError[];
}

/** What a secret's value is replaced by wherever a configuration is shown. */
export const REDACTED = '********';

/** The message of a required field left blank, for a caller that needs to tell it apart. */
export const REQUIRED_MESSAGE = 'is required';

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function pathKey(path: string[]): string {
  return path.join('.');
}

/** Every top-level node of a form, in the order the form presents them. */
export function rootNodes(model: FormModel): FormNode[] {
  return model.groups.flatMap((group) => group.nodes);
}

/**
 * The branch a `oneOf` is currently on: the one the answers select, else the first.
 * `invalid` is set when the answers name a branch that does not exist.
 */
export function selectedBranch(
  node: OneOfNode,
  answer: unknown,
): { branch: Branch; invalid: boolean } {
  const chosen = isObj(answer) ? answer[node.discriminator] : undefined;
  if (chosen === undefined || chosen === null) return { branch: node.branches[0]!, invalid: false };
  const match = node.branches.find((branch) => branch.value === String(chosen));
  return match ? { branch: match, invalid: false } : { branch: node.branches[0]!, invalid: true };
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function unknownKeyErrors(answer: Obj, allowed: string[], path: string[]): FieldError[] {
  return Object.keys(answer)
    .filter((key) => !allowed.includes(key))
    .map((key) => ({
      path: [...path, key],
      message: `is not a field of this connector. Valid fields here: ${allowed.join(', ') || '(none)'}`,
    }));
}

function buildField(node: FieldNode, answer: unknown, errors: FieldError[]): unknown {
  if (node.fixed) {
    if (!isBlank(answer) && String(answer) !== String(node.fixed.value)) {
      errors.push({ path: node.path, message: 'is fixed by the connector and cannot be changed' });
    }
    return node.fixed.value;
  }

  let value = isBlank(answer) ? node.default : answer;
  if (node.kind === 'boolean' && isBlank(value)) value = false;

  if (isBlank(value)) {
    if (node.required) errors.push({ path: node.path, message: REQUIRED_MESSAGE });
    return undefined;
  }

  if (node.format === 'date-time' && typeof value === 'string') value = normalizeDateTime(value);

  const problem = validateValue(node, value);
  if (problem) {
    errors.push({ path: node.path, message: problem });
    return undefined;
  }
  return value;
}

function buildChildren(children: FormNode[], answer: unknown, errors: FieldError[]): Obj {
  const answers = isObj(answer) ? answer : {};
  const out: Obj = {};
  for (const child of children) {
    const value = buildNode(child, answers[child.key], errors);
    if (value !== undefined) out[child.key] = value;
  }
  return out;
}

function buildNode(node: FormNode, answer: unknown, errors: FieldError[]): unknown {
  switch (node.node) {
    case 'field':
      return buildField(node, answer, errors);

    case 'object': {
      if (!isBlank(answer) && !isObj(answer)) {
        errors.push({ path: node.path, message: 'must be an object' });
        return undefined;
      }
      if (isObj(answer)) {
        errors.push(
          ...unknownKeyErrors(
            answer,
            node.children.map((c) => c.key),
            node.path,
          ),
        );
      }
      const built = buildChildren(node.children, answer, errors);
      return Object.keys(built).length > 0 ? built : undefined;
    }

    case 'oneOf': {
      if (!isBlank(answer) && !isObj(answer)) {
        errors.push({ path: node.path, message: 'must be an object' });
        return undefined;
      }
      const { branch, invalid } = selectedBranch(node, answer);
      if (invalid) {
        errors.push({
          path: [...node.path, node.discriminator],
          message: `must be one of: ${node.branches.map((b) => b.value).join(', ')}`,
        });
        return undefined;
      }
      if (isObj(answer)) {
        errors.push(
          ...unknownKeyErrors(
            answer,
            [node.discriminator, ...branch.children.map((c) => c.key)],
            node.path,
          ),
        );
      }
      return {
        [node.discriminator]: branch.value,
        ...buildChildren(branch.children, answer, errors),
      };
    }
  }
}

/**
 * Build the configuration to send from a user's answers, validating as it goes.
 *
 * Follows what the platform's own form sends: unset optional fields are left out, a field's
 * `default` is used when nothing was answered, booleans are always present, an object that
 * ends up empty is dropped, and a `oneOf` is always present with its discriminator. It is
 * stricter in two places a terminal can afford to be — a required field left blank is an
 * error, and an answer for a field the connector does not have (or one that belongs to a
 * branch that is not selected) is an error rather than being silently dropped.
 *
 * Every error names a field and what was wrong, and none carries a value.
 */
export function buildConfiguration(model: FormModel, answers: Answers): BuildResult {
  const errors: FieldError[] = [];
  const nodes = rootNodes(model);
  errors.push(
    ...unknownKeyErrors(
      answers,
      nodes.map((n) => n.key),
      [],
    ),
  );
  return { configuration: buildChildren(nodes, answers, errors), errors };
}

function secretPathsIn(nodes: FormNode[]): string[][] {
  return nodes.flatMap((node): string[][] => {
    switch (node.node) {
      case 'field':
        return node.secret ? [node.path] : [];
      case 'object':
        return secretPathsIn(node.children);
      case 'oneOf':
        return node.branches.flatMap((branch) => secretPathsIn(branch.children));
    }
  });
}

/**
 * Every field the connector declares secret, across all `oneOf` branches. Derived from
 * `airbyte_secret` in the spec — never from a list of names.
 */
export function secretPaths(model: FormModel): string[][] {
  return secretPathsIn(rootNodes(model));
}

function redactNodes(nodes: FormNode[], source: Obj, maskUnknown: boolean, keep?: string): Obj {
  const out: Obj = { ...source };
  if (maskUnknown) {
    // A key the model has no node for may well be a secret; only `keep` (a `oneOf`'s
    // discriminator, which no branch lists among its children) is known to be safe.
    const known = new Set(nodes.map((node) => node.key));
    for (const key of Object.keys(out)) {
      if (!known.has(key) && key !== keep && !isBlank(out[key])) out[key] = REDACTED;
    }
  }
  for (const node of nodes) {
    if (!(node.key in out)) continue;
    const value = out[node.key];
    switch (node.node) {
      case 'field':
        if (node.secret && !isBlank(value)) out[node.key] = REDACTED;
        break;
      case 'object':
        if (isObj(value)) out[node.key] = redactNodes(node.children, value, maskUnknown);
        break;
      case 'oneOf':
        if (isObj(value)) {
          // Redact against the matching branch; if none matches (data from another
          // version of the connector), against every branch, so no secret slips through.
          const match = node.branches.find((b) => b.value === String(value[node.discriminator]));
          const children = (match ? [match] : node.branches).flatMap((b) => b.children);
          out[node.key] = redactNodes(children, value, maskUnknown, node.discriminator);
        }
        break;
    }
  }
  return out;
}

/**
 * A copy of `configuration` that is safe to print: every secret field's value replaced by
 * {@link REDACTED}. Keys the model does not know are left as they are — the model cannot
 * say whether they are secret, which is why {@link buildConfiguration} refuses them.
 *
 * Pass `maskUnknown` for a configuration that came from the server rather than from this
 * CLI: it may hold keys from another version of the connector, so an unrecognised key is
 * masked too instead of trusted.
 */
export function redactConfiguration(
  model: FormModel,
  configuration: Obj,
  options: { maskUnknown?: boolean } = {},
): Obj {
  return redactNodes(rootNodes(model), configuration, options.maskUnknown === true);
}
