import { color, logInfo } from '../../lib/logger';
import { messages } from '../../lang/en';
import { withCommandHandler } from '../../lib/command-handler';
import { jsonOutput } from '../../lib/json-output';
import { createSpinner } from '../../lib/ui';
import { ingestionGate, ingestionService } from './runtime';

export const listConnectorsCommand = withCommandHandler(
  async (options: { json?: boolean }): Promise<void> => {
    const spinner = createSpinner(messages.INGESTION_CONNECTORS_FETCHING, {
      silent: options.json,
    });
    let connectors;
    try {
      connectors = await ingestionGate.guard(() => ingestionService.listConnectors());
    } finally {
      spinner.stop();
    }

    if (options.json) {
      jsonOutput({ connectors });
      return;
    }

    if (connectors.length === 0) {
      logInfo(`\n  ${messages.INGESTION_CONNECTORS_EMPTY}\n`);
      return;
    }

    logInfo(`\n  ${messages.INGESTION_CONNECTORS_HEADER}`);
    process.stdout.write(`  ${color('90', '──────────────────────────────────────')}\n\n`);

    for (const connector of connectors) {
      process.stdout.write(
        `  ${color('1', connector.name)}  ${color('90', `(${connector.id})`)}\n`,
      );
      if (connector.documentation_url) {
        process.stdout.write(`    Docs: ${color('90', connector.documentation_url)}\n`);
      }
      process.stdout.write('\n');
    }

    process.stdout.write(
      `  ${color('90', messages.INGESTION_CONNECTORS_TOTAL(connectors.length))}\n\n`,
    );
  },
);
