import {
  coerceInput,
  selectedBranch,
  type Answers,
  type FieldNode,
  type FormModel,
  type FormNode,
  type ObjectNode,
  type OneOfNode,
} from '../../lib/connector-form';
import { messages } from '../../lang/en';

/**
 * Prompting for a connector configuration, field by field, from the form model.
 *
 * What to ask, in what order, which answers are secret and what a valid answer looks like
 * all come from the model; this file only decides how a terminal asks. Secrets are read
 * masked, never shown, and a multiline secret (a PEM key, a service-account file) is taken
 * from a file path instead of being typed or pasted. Whatever the user already supplied
 * (`preset`, from flags or the environment) is not asked again.
 */

type Obj = Record<string, unknown>;
type Validate = (input: string) => true | string;

export interface Prompter {
  input(options: { message: string; default?: string; validate: Validate }): Promise<string>;
  /** Masked: nothing typed is echoed. */
  secret(options: { message: string; validate: Validate }): Promise<string>;
  confirm(options: { message: string; default: boolean }): Promise<boolean>;
  select(options: {
    message: string;
    choices: Array<{ name: string; value: string }>;
    default?: string;
  }): Promise<string>;
}

export interface InteractiveDeps {
  prompter: Prompter;
  /** Reads a secret's value from a file the user named. Throws if it cannot. */
  readSecretFile: (path: string) => string;
  print: (line: string) => void;
}

function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** How many optional labels to list before summarising. */
const LABEL_PREVIEW = 4;

function listLabels(nodes: FormNode[]): string {
  const labels = nodes.map((node) => node.label);
  const shown = labels.slice(0, LABEL_PREVIEW).join(', ');
  return labels.length > LABEL_PREVIEW ? `${shown}, +${labels.length - LABEL_PREVIEW} more` : shown;
}

function defaultText(value: unknown): string | undefined {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value) && value.every((item) => typeof item !== 'object'))
    return value.join(', ');
  return undefined;
}

function questionFor(field: FieldNode): string {
  return field.required ? field.label : `${field.label} (optional)`;
}

/** Blank is acceptable when the field is optional or has a default to fall back on. */
function blankAllowed(field: FieldNode): boolean {
  return !field.required || field.default !== undefined;
}

function validatorFor(field: FieldNode): Validate {
  return (input) => {
    if (input.trim() === '') return blankAllowed(field) ? true : messages.INGESTION_PROMPT_REQUIRED;
    const result = coerceInput(field, input);
    return result.ok ? true : result.error;
  };
}

function valueOf(field: FieldNode, raw: string): unknown {
  const result = coerceInput(field, raw);
  return result.ok ? result.value : undefined;
}

async function askField(field: FieldNode, deps: InteractiveDeps): Promise<unknown> {
  const { prompter } = deps;
  if (field.help) deps.print(`  ${field.help}`);

  if (field.kind === 'boolean') {
    return prompter.confirm({ message: questionFor(field), default: field.default === true });
  }

  if (field.kind === 'enum' && field.options) {
    const choices = field.options.map((option) => ({
      name: String(option),
      value: String(option),
    }));
    if (!field.required) {
      choices.unshift({ name: messages.INGESTION_PROMPT_NOT_SET, value: '' });
    }
    const fallback = defaultText(field.default);
    const picked = await prompter.select({
      message: questionFor(field),
      choices,
      ...(fallback !== undefined ? { default: fallback } : {}),
    });
    return valueOf(field, picked);
  }

  if (field.secret && field.multiline) {
    const path = await prompter.input({
      message: messages.INGESTION_PROMPT_SECRET_FILE(questionFor(field)),
      validate: (input) => {
        if (input.trim() === '')
          return blankAllowed(field) ? true : messages.INGESTION_PROMPT_REQUIRED;
        try {
          deps.readSecretFile(input.trim());
          return true;
        } catch {
          return messages.INGESTION_PROMPT_SECRET_FILE_BAD;
        }
      },
    });
    if (path.trim() === '') return undefined;
    return valueOf(field, deps.readSecretFile(path.trim()));
  }

  if (field.secret) {
    const typed = await prompter.secret({
      message: questionFor(field),
      validate: validatorFor(field),
    });
    return valueOf(field, typed);
  }

  const fallback = defaultText(field.default);
  const typed = await prompter.input({
    message: questionFor(field),
    ...(fallback !== undefined ? { default: fallback } : {}),
    validate: validatorFor(field),
  });
  return valueOf(field, typed);
}

async function askObject(node: ObjectNode, container: Obj, deps: InteractiveDeps): Promise<void> {
  const existing = container[node.key];
  const sub: Obj = isObj(existing) ? existing : {};
  if (node.optional && existing === undefined) {
    const yes = await deps.prompter.confirm({
      message: messages.INGESTION_PROMPT_OPTIONAL_GROUP(node.label),
      default: false,
    });
    if (!yes) return;
  }
  await askNodes(node.children, sub, deps);
  if (Object.keys(sub).length > 0) container[node.key] = sub;
}

async function askOneOf(node: OneOfNode, container: Obj, deps: InteractiveDeps): Promise<void> {
  const existing = container[node.key];
  const sub: Obj = isObj(existing) ? existing : {};
  if (node.optional && existing === undefined) {
    const yes = await deps.prompter.confirm({
      message: messages.INGESTION_PROMPT_OPTIONAL_GROUP(node.label),
      default: false,
    });
    if (!yes) return;
  }

  if (sub[node.discriminator] === undefined) {
    if (node.branches.length > 1) {
      sub[node.discriminator] = await deps.prompter.select({
        message: node.label,
        choices: node.branches.map((branch) => ({ name: branch.label, value: branch.value })),
        default: node.branches[0]!.value,
      });
    } else {
      sub[node.discriminator] = node.branches[0]!.value;
    }
  }

  // A discriminator that names no branch is left for `buildConfiguration` to report.
  const { branch, invalid } = selectedBranch(node, sub);
  if (!invalid) await askNodes(branch.children, sub, deps);
  container[node.key] = sub;
}

async function askNode(node: FormNode, container: Obj, deps: InteractiveDeps): Promise<void> {
  switch (node.node) {
    case 'field': {
      if (node.fixed || container[node.key] !== undefined) return;
      const value = await askField(node, deps);
      if (value !== undefined) container[node.key] = value;
      return;
    }
    case 'object':
      return askObject(node, container, deps);
    case 'oneOf':
      return askOneOf(node, container, deps);
  }
}

/** Ask the required nodes, then offer the optional ones together. */
async function askNodes(nodes: FormNode[], container: Obj, deps: InteractiveDeps): Promise<void> {
  // An optional node the user already started (say, a `oneOf` whose branch came in on a
  // flag) is asked about like a required one, so its remaining fields are not skipped.
  const started = (node: FormNode): boolean => container[node.key] !== undefined;
  for (const node of nodes.filter((n) => !n.optional || started(n))) {
    await askNode(node, container, deps);
  }

  const optional = nodes.filter(
    (node) => node.optional && !started(node) && !(node.node === 'field' && node.fixed),
  );
  if (optional.length === 0) return;
  const wanted = await deps.prompter.confirm({
    message: messages.INGESTION_PROMPT_OPTIONAL(listLabels(optional)),
    default: false,
  });
  if (!wanted) return;
  for (const node of optional) await askNode(node, container, deps);
}

/**
 * Walk the form, asking for what `preset` does not already answer. The result is shaped
 * like the configuration and unvalidated as a whole — pass it to `buildConfiguration`.
 */
export async function promptForAnswers(
  model: FormModel,
  preset: Answers,
  deps: InteractiveDeps,
): Promise<Answers> {
  const answers: Obj = structuredClone(preset);
  for (const group of model.groups) {
    if (group.title) deps.print(`\n${group.title}`);
    await askNodes(group.nodes, answers, deps);
  }
  return answers;
}
