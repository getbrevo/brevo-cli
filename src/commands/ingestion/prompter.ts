import * as fs from 'node:fs';
import inquirer from 'inquirer';
import { logInfo } from '../../lib/logger';
import type { InteractiveDeps, Prompter } from './interactive';

/**
 * The terminal implementation of {@link Prompter}, on inquirer like the rest of the CLI's
 * prompts (login's API-key prompt is the same masked `password` type).
 */
export const inquirerPrompter: Prompter = {
  async input({ message, default: fallback, validate }) {
    const { answer } = await inquirer.prompt([
      {
        type: 'input',
        name: 'answer',
        message,
        ...(fallback !== undefined ? { default: fallback } : {}),
        validate,
      },
    ]);
    return answer as string;
  },

  async secret({ message, validate }) {
    const { answer } = await inquirer.prompt([
      { type: 'password', name: 'answer', message, mask: '*', validate },
    ]);
    return answer as string;
  },

  async confirm({ message, default: fallback }) {
    const { answer } = await inquirer.prompt([
      { type: 'confirm', name: 'answer', message, default: fallback },
    ]);
    return answer as boolean;
  },

  async select({ message, choices, default: fallback }) {
    const { answer } = await inquirer.prompt([
      {
        type: 'list',
        name: 'answer',
        message,
        choices,
        ...(fallback !== undefined ? { default: fallback } : {}),
      },
    ]);
    return answer as string;
  },
};

export function terminalInteractiveDeps(): InteractiveDeps {
  return {
    prompter: inquirerPrompter,
    readSecretFile: (path) => fs.readFileSync(path, 'utf8'),
    print: (line) => logInfo(line),
  };
}
