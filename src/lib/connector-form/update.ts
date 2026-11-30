import {
  buildConfiguration,
  REQUIRED_MESSAGE,
  rootNodes,
  secretPaths,
  selectedBranch,
} from './configuration';
import type { Answers, FieldError, FormModel, FormNode } from './types';

type Obj = Record<string, unknown>;

export interface MergeResult {
  /** The current configuration with the supplied changes applied. Meaningful only when `errors` is empty. */
  configuration: Obj;
  errors: FieldError[];
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === '';
}

function startsWith(path: string[], prefix: string[]): boolean {
  return prefix.every((part, index) => path[index] === part);
}

/**
 * Apply a partial change to a connector configuration that already exists.
 *
 * Only what was supplied changes. Everything else is carried over exactly as it is, which
 * matters for two reasons: the server returns secrets as something other than their value, so
 * an untouched secret must not be re-validated or defaulted (leaving it out of a save is
 * {@link omitUntouchedSecrets}'s job, after the connection test); and a configuration may hold
 * keys this form does not know, which are not ours to delete.
 *
 * The supplied values are validated and normalised by `buildConfiguration`, so a bad type or
 * a misspelt field is reported by name. Its "is required" errors are dropped, since a
 * partial change leaves most fields unsupplied, with two exceptions that stay errors: a
 * required field cleared with a blank value, and the fields of a `oneOf` branch the change
 * switches to, which must then be complete because that branch replaces the old one.
 *
 * A blank value clears an optional field. No error carries a value.
 */
export function mergeConfiguration(model: FormModel, current: Obj, supplied: Answers): MergeResult {
  // A change that names a branch field but not the branch means the branch it is on now.
  const answers = withCurrentBranches(rootNodes(model), current, supplied);
  const { configuration: built, errors } = buildConfiguration(model, answers);
  const replaced: string[][] = [];
  const extra: FieldError[] = [];

  const configuration = mergeNodes(rootNodes(model), current, answers, built, replaced, extra);

  const kept = errors.filter(
    (error) =>
      error.message !== REQUIRED_MESSAGE ||
      replaced.some((prefix) => startsWith(error.path, prefix)),
  );
  return { configuration, errors: [...kept, ...extra] };
}

/**
 * The supplied answers with, inside each `oneOf` the change touches without choosing a branch,
 * the branch the configuration is on now. Without it the validator would fall back to the
 * first branch and reject a field of the current one.
 */
function withCurrentBranches(nodes: FormNode[], current: Obj, supplied: Obj): Obj {
  const out: Obj = { ...supplied };
  for (const node of nodes) {
    const given = supplied[node.key];
    if (!isObj(given)) continue;
    const existing = (isObj(current[node.key]) ? current[node.key] : {}) as Obj;

    if (node.node === 'object') {
      out[node.key] = withCurrentBranches(node.children, existing, given);
    } else if (node.node === 'oneOf') {
      const chosen = given[node.discriminator] ?? existing[node.discriminator];
      const withBranch = isBlank(chosen) ? given : { ...given, [node.discriminator]: chosen };
      const branch = node.branches.find((candidate) => candidate.value === String(chosen));
      out[node.key] = branch
        ? withCurrentBranches(branch.children, existing, withBranch)
        : withBranch;
    }
  }
  return out;
}

function mergeNodes(
  nodes: FormNode[],
  current: Obj,
  supplied: Obj,
  built: Obj,
  replaced: string[][],
  extra: FieldError[],
): Obj {
  const out: Obj = { ...current };

  for (const node of nodes) {
    if (!(node.key in supplied)) continue;
    const given = supplied[node.key];
    const made = built[node.key];

    switch (node.node) {
      case 'field': {
        if (isBlank(given)) {
          if (node.required) {
            extra.push({ path: node.path, message: 'is required and cannot be cleared' });
          } else {
            delete out[node.key];
          }
        } else if (made !== undefined) {
          out[node.key] = made;
        }
        break;
      }

      case 'object': {
        // Not an object: `buildConfiguration` has already said so.
        if (!isObj(given)) break;
        const existing = isObj(current[node.key]) ? current[node.key] : {};
        out[node.key] = mergeNodes(
          node.children,
          existing as Obj,
          given,
          isObj(made) ? made : {},
          replaced,
          extra,
        );
        break;
      }

      case 'oneOf': {
        if (!isObj(given)) break;
        const existing = (isObj(current[node.key]) ? current[node.key] : {}) as Obj;
        const chosen = given[node.discriminator];
        const switching =
          !isBlank(chosen) && String(chosen) !== String(existing[node.discriminator]);

        if (switching) {
          // The new branch replaces the old one: carrying the old branch's fields over would
          // leave the configuration with keys that belong to neither.
          replaced.push(node.path);
          if (made !== undefined) out[node.key] = made;
          break;
        }

        const { branch, invalid } = selectedBranch(node, { ...existing, ...given });
        if (invalid) break;
        const merged = mergeNodes(
          branch.children,
          existing,
          given,
          isObj(made) ? made : {},
          replaced,
          extra,
        );
        out[node.key] = { [node.discriminator]: branch.value, ...merged };
        break;
      }
    }
  }
  return out;
}

function hasPath(value: unknown, path: string[]): boolean {
  let cursor = value;
  for (const key of path) {
    if (!isObj(cursor) || !Object.prototype.hasOwnProperty.call(cursor, key)) return false;
    cursor = cursor[key];
  }
  return true;
}

function deletePath(value: Obj, path: string[]): void {
  let cursor: unknown = value;
  for (const key of path.slice(0, -1)) {
    if (!isObj(cursor) || !Object.prototype.hasOwnProperty.call(cursor, key)) return;
    cursor = cursor[key];
  }
  const last = path[path.length - 1];
  if (isObj(cursor) && last !== undefined) delete cursor[last];
}

/**
 * The configuration to save: `configuration` without the secrets the change did not supply.
 *
 * What the server returns for a secret is not the secret, and a save that sends it back may
 * store it as the new value. A secret the change leaves alone is therefore left out of the
 * payload altogether, and one the change supplies is kept. Nothing is modified in place.
 */
export function omitUntouchedSecrets(model: FormModel, configuration: Obj, supplied: Answers): Obj {
  const out = structuredClone(configuration);
  for (const path of secretPaths(model)) {
    if (!hasPath(supplied, path)) deletePath(out, path);
  }
  return out;
}
