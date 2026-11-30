import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { cleanText } from '../../lib/connector-form/text';
import { CliError } from '../../lib/errors';
import { jsonOutput } from '../../lib/json-output';
import { color, logInfo } from '../../lib/logger';
import { processJsonInputDeps, readJsonInput, type JsonInputFlags } from './json-input';
import { ingestionService } from './runtime';
import { orInvalid, orNotFound, requireOption, RULE, step } from './shared';

type TargetOptions = { target?: string; json?: boolean };

/** The type of an attribute or identifier, for the terminal view only. */
function typeName(type: Record<string, unknown> | undefined): string {
  return typeof type?.type === 'string' ? cleanText(type.type) : '';
}

/** The Brevo objects a source can feed. The ID printed is the one `--target` takes. */
export const listTargetsCommand = withCommandHandler(
  async (options: { json?: boolean }): Promise<void> => {
    const targets = await step(messages.INGESTION_TARGETS_FETCHING, options.json, () =>
      ingestionService.listTargetObjects(),
    );

    if (options.json) {
      jsonOutput({ target_object_definitions: targets });
      return;
    }

    if (targets.length === 0) {
      logInfo(`\n  ${messages.INGESTION_TARGETS_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_TARGETS_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const target of targets) {
      process.stdout.write(
        `  ${color('1', cleanText(target.singular_label))}  ${color('90', `(${cleanText(target.id)})`)}\n`,
      );
      process.stdout.write(`    Plural: ${cleanText(target.plural_label)}\n`);
      process.stdout.write(
        `    Custom attributes: ${target.supports_custom_attributes ? 'yes' : 'no'}\n\n`,
      );
    }
    process.stdout.write(`  ${color('90', messages.INGESTION_TARGETS_TOTAL(targets.length))}\n\n`);
  },
);

/**
 * A target's attributes. The `key` printed is the `attribute_id` a source mapping refers to;
 * the required groups say which attributes a mapping must cover.
 */
export const listTargetAttributesCommand = withCommandHandler(
  async (options: TargetOptions): Promise<void> => {
    const targetId = requireOption(options.target, messages.INGESTION_TARGET_REQUIRED);

    const attributes = await orNotFound(
      () =>
        step(messages.INGESTION_TARGET_ATTRIBUTES_FETCHING, options.json, () =>
          ingestionService.listTargetAttributes(targetId),
        ),
      () => messages.INGESTION_TARGET_NOT_FOUND(cleanText(targetId)),
    );

    if (options.json) {
      jsonOutput(attributes);
      return;
    }

    const definitions = attributes.attribute_definitions ?? [];
    if (definitions.length === 0) {
      logInfo(`\n  ${messages.INGESTION_TARGET_ATTRIBUTES_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_TARGET_ATTRIBUTES_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const attribute of definitions) {
      const type = typeName(attribute.type);
      const system = attribute.is_system ? '  system' : '';
      process.stdout.write(
        `  ${color('1', cleanText(attribute.key))}  ${cleanText(attribute.label)}` +
          `${type ? `  ${color('90', type)}` : ''}${color('90', system)}\n`,
      );
    }
    for (const group of attributes.required_attribute_definition_id_groups ?? []) {
      const ids = (group.attribute_definition_ids ?? []).map((id) => cleanText(id)).join(', ');
      process.stdout.write(`\n  ${messages.INGESTION_TARGET_ATTRIBUTES_REQUIRED} ${ids}\n`);
    }
    process.stdout.write(
      `\n  ${color('90', messages.INGESTION_TARGET_ATTRIBUTES_TOTAL(definitions.length))}\n\n`,
    );
  },
);

/**
 * The other objects a target can be linked to, and which of their attributes a source field
 * can be matched against. `--json` keeps `to_object` as the `{ domain, type }` pair a
 * mapping entry takes.
 */
export const listTargetAssociationsCommand = withCommandHandler(
  async (options: TargetOptions): Promise<void> => {
    const targetId = requireOption(options.target, messages.INGESTION_TARGET_REQUIRED);

    const associations = await orNotFound(
      () =>
        step(messages.INGESTION_TARGET_ASSOCIATIONS_FETCHING, options.json, () =>
          ingestionService.listTargetAssociations(targetId),
        ),
      () => messages.INGESTION_TARGET_NOT_FOUND(cleanText(targetId)),
    );

    if (options.json) {
      jsonOutput({ association_definitions: associations });
      return;
    }

    if (associations.length === 0) {
      logInfo(`\n  ${messages.INGESTION_TARGET_ASSOCIATIONS_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_TARGET_ASSOCIATIONS_HEADER}`);
    process.stdout.write(`  ${color('90', RULE)}\n\n`);
    for (const association of associations) {
      const to = `${cleanText(association.to_object?.domain)}.${cleanText(association.to_object?.type)}`;
      const label = cleanText(association.singular_label);
      process.stdout.write(
        label ? `  ${color('1', label)}  ${color('90', `(${to})`)}\n` : `  ${color('1', to)}\n`,
      );
      process.stdout.write(`    Cardinality: ${cleanText(association.cardinality)}\n`);
      for (const identifier of association.identifiers ?? []) {
        const type = typeName(identifier.type);
        process.stdout.write(
          `    Match on: ${cleanText(identifier.id)}  ${cleanText(identifier.label)}` +
            `${type ? `  ${color('90', type)}` : ''}\n`,
        );
      }
      process.stdout.write('\n');
    }
    process.stdout.write(
      `  ${color('90', messages.INGESTION_TARGET_ASSOCIATIONS_TOTAL(associations.length))}\n\n`,
    );
  },
);

const ATTRIBUTE_SPEC_FLAGS: JsonInputFlags = { file: '--spec-file', stdin: '--spec-stdin' };

/**
 * Create a custom attribute on a target object. It is permanent on the account, so the type is
 * checked only for a `type` here and left to the server for the rest (its options, its
 * allowed types), whose reasons are shown if it refuses.
 */
export const createTargetAttributeCommand = withCommandHandler(
  async (options: {
    target?: string;
    label?: string;
    specFile?: string;
    specStdin?: boolean;
    json?: boolean;
  }): Promise<void> => {
    const targetId = requireOption(options.target, messages.INGESTION_TARGET_REQUIRED);
    const label = requireOption(options.label, messages.INGESTION_ATTRIBUTE_LABEL_REQUIRED);
    const spec = await readJsonInput(
      { file: options.specFile, stdin: options.specStdin },
      ATTRIBUTE_SPEC_FLAGS,
      processJsonInputDeps(ATTRIBUTE_SPEC_FLAGS),
    );
    if (typeof spec.type !== 'string' || spec.type.trim() === '') {
      throw new CliError(
        messages.INGESTION_ATTRIBUTE_SPEC_PROBLEMS([
          messages.INGESTION_SOURCE_SPEC_MISSING_KEY('type'),
        ]),
      );
    }

    const attribute = await orNotFound(
      () =>
        orInvalid(
          () =>
            step(messages.INGESTION_ATTRIBUTE_CREATING, options.json, () =>
              ingestionService.createTargetAttribute(targetId, label, spec),
            ),
          'attribute type',
        ),
      () => messages.INGESTION_TARGET_NOT_FOUND(cleanText(targetId)),
    );

    if (options.json) {
      jsonOutput({ target_object_attribute_definition: attribute });
      return;
    }
    logInfo(
      `\n  ${messages.INGESTION_ATTRIBUTE_CREATED(cleanText(attribute?.key), cleanText(label))}`,
    );
    logInfo(`  ${color('90', messages.INGESTION_ATTRIBUTE_CREATED_NEXT)}\n`);
  },
);
