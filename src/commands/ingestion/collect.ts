import { buildConfiguration, type FormModel } from '../../lib/connector-form';
import { CliError } from '../../lib/errors';
import { messages } from '../../lang/en';
import {
  formatFieldErrors,
  gatherAnswers,
  type HeadlessDeps,
  type HeadlessOptions,
} from './headless';
import { promptForAnswers, type InteractiveDeps } from './interactive';

export interface CollectOptions extends HeadlessOptions {
  /** Whether the user may be prompted: a terminal, and not `--json`. */
  interactive: boolean;
}

export interface CollectDeps {
  headless: HeadlessDeps;
  interactive: InteractiveDeps;
}

/**
 * Produce a validated connector configuration from whatever the user supplied, prompting
 * for the rest when allowed.
 *
 * The supplied inputs are gathered first (flags, environment, stdin, file), so a prompt
 * never asks for what is already known. Prompting is switched off when `--secrets-stdin`
 * is used, since stdin is then the pipe and not the keyboard.
 *
 * Throws a `CliError` naming every field that is missing or invalid; never a value.
 */
export async function collectConfiguration(
  model: FormModel,
  options: CollectOptions,
  deps: CollectDeps,
): Promise<Record<string, unknown>> {
  const supplied = await gatherAnswers(model, options, deps.headless);
  const canPrompt = options.interactive && !options.secretsStdin;
  const answers = canPrompt ? await promptForAnswers(model, supplied, deps.interactive) : supplied;

  const { configuration, errors } = buildConfiguration(model, answers);
  if (errors.length > 0) {
    throw new CliError(
      messages.INGESTION_CONFIG_INVALID(formatFieldErrors(model, errors), canPrompt),
    );
  }
  return configuration;
}
