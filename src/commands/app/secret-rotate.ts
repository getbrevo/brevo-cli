import inquirer from 'inquirer';
import { CLI } from '../../lib/constants';
import { logInfo, logSuccess, logWarn } from '../../lib/logger';
import { messages } from '../../lang/en';
import { ApiError, CliError } from '../../lib/errors';
import { withCommandHandler } from '../../lib/command-handler';
import { jsonOutput } from '../../lib/json-output';
import { createSpinner } from '../../lib/ui';
import { appService } from '../../container';
import { isSecretRotatable } from '../../services/app';
import { saveAppCredentials } from '../../lib/config';
import { assertAppSelectionAllowed, promptAppSelection } from './select-app';

export interface SecretRotateOptions {
  appId?: string;
  yes?: boolean;
  json?: boolean;
  /**
   * Also revoke the app's stored tokens — the records holding its access and refresh
   * tokens — so nothing can be renewed and every integration must re-authorize. Access
   * tokens already issued keep working until they expire.
   *
   * Answers the interactive question ahead of time, and is the ONLY way to revoke in a
   * non-interactive run — `--yes` alone means "don't ask", never "yes to everything the
   * command could have asked".
   */
  revokeActiveTokens?: boolean;
}

/**
 * The flags a non-interactive re-run has to carry, for the hints below.
 *
 * `--yes` always: the hints only render when consent is missing. `--revoke-active-tokens`
 * only when THIS run asked for it — a hint that silently dropped it would, when copied,
 * rotate the secret and revoke nothing, which is precisely the outcome someone chasing a
 * leak must not get by following the CLI's own advice. `--json` last, so the suggestion
 * reads in the order people type it.
 */
function nonInteractiveFlags(options: SecretRotateOptions): string {
  return [
    '--yes',
    ...(options.revokeActiveTokens ? ['--revoke-active-tokens'] : []),
    ...(options.json ? ['--json'] : []),
  ].join(' ');
}

/**
 * Remap a rotate failure to friendlier copy for the codes this command knows about;
 * anything else is rethrown unchanged so the server's own message still reaches the
 * partner. The 401 matched here is the gateway's, not a documented response of the rotate
 * handler itself — a wrong guess only loses the friendlier copy, it never hides the real
 * error.
 */
function mapRotateError(err: unknown, appId: string): unknown {
  if (err instanceof ApiError && err.statusCode === 401) {
    return new CliError(messages.APP_SECRET_ROTATE_UNAUTHORIZED(appId), err.exitCode);
  }
  return err;
}

/**
 * `brevo app secret rotate` (BEX-484) — rotate an app's client secret.
 *
 * Eligible apps are `isSecretRotatable`: M2M apps and private consent-based OAuth apps.
 * Public OAuth apps are refused — their secret is in use by every account that installed
 * them. The gate is applied twice, as the picker filter and as a post-fetch refusal, so
 * `--app-id` cannot reach an app the picker would not have offered.
 *
 * Rotation can optionally revoke the app's stored tokens (`--revoke-active-tokens`, or the
 * interactive question after the confirmation). That deletes the token records — each
 * holding an access and a refresh token — so nothing can be renewed and every integration
 * must re-authorize; access tokens already issued are stateless and keep working until they
 * expire. The copy on this path says so, because the short version ("revoke all access
 * tokens") reads as an immediate cut-off to someone rotating after a leak.
 *
 * The count is reported only when the server sends one back. When it does not and revocation
 * was requested, that is a backend which ignored the flag — warned about rather than passed
 * over in silence, since a silent no-op looks exactly like success.
 *
 * The endpoint contract is CONFIRMED against app-store-bo-be — the handler is
 * `http_cli_rotate_app_secret.go`, and `revoke_active_tokens` / `revoked_active_tokens`
 * are the OAuth service's own rotate-secret contract. What is version-dependent is the
 * widening: an environment running a build from before it refuses a private OAuth app
 * (422) and ignores the revocation flag, which is what the unconfirmed-revocation warning
 * below exists for.
 *
 * The new secret is printed in full, with no `--reveal-secret`-style gate — unlike
 * `app credentials`/`app create`. That gate exists to keep a permanent, disk-cached
 * secret off a screen unless someone deliberately asks; this command's entire purpose
 * IS handing back a new secret, including from a non-interactive CI rotation script,
 * where a TTY-gated reveal would make the command unable to ever return the value it
 * exists to produce. Do not "fix" this into the reveal-gated pattern. The confirmation
 * prompt below is a different gate: it confirms the destructive ACTION (the old secret
 * stops working immediately), not permission to display the result.
 */
export const secretRotateCommand = withCommandHandler(
  async (options: SecretRotateOptions): Promise<void> => {
    let appId = options.appId;
    let appLabel = '';

    if (!appId) {
      // The hint carries every flag the re-run needs: any non-interactive re-run also has
      // to clear the consent gate below, so a hint without --yes would be refused again.
      assertAppSelectionAllowed(
        `${CLI.APP_SECRET_ROTATE()} ${nonInteractiveFlags(options)}`,
        options.json,
      );
      const selection = await promptAppSelection(messages.APP_SECRET_ROTATE_SELECT, {
        filter: isSecretRotatable,
        emptyMessage: messages.APP_SECRET_ROTATE_NO_ELIGIBLE_APPS,
      });
      appId = selection.appId;
      appLabel = selection.appLabel;
    }

    // --json is a request for machine-readable output, not consent: it suppresses the
    // confirmation prompt (one parseable document, no questions), and rotating on it
    // alone would make an information flag destructive. Off a TTY the prompt cannot be
    // asked at all — inquirer dies with a raw ERR_USE_AFTER_CLOSE readline stack, the
    // failure assertAppSelectionAllowed exists to prevent on the picker. Both mean the
    // same thing: no one can answer the question, so require the consent flag explicitly
    // instead of treating silence as a yes. Checked BEFORE the app read: every input to
    // the decision is known at entry, so refusing first keeps the promise that nothing —
    // not even a GET — is spent on a run that was never going to proceed.
    if (!options.yes && (options.json || !process.stdin.isTTY)) {
      throw new CliError(
        messages.APP_CONFIRM_NON_INTERACTIVE(
          `${CLI.APP_SECRET_ROTATE(appId)} ${nonInteractiveFlags(options)}`,
        ),
      );
    }

    const loadSpinner = createSpinner(messages.APP_LOAD_SPINNER, { silent: options.json });
    let app;
    try {
      app = await appService.fetchApp(appId);
    } finally {
      // Stop on failure too — a throw here (404 via rethrowNotFound, network error) must
      // not leave the spinner redrawing "Loading app..." over the error message on a TTY.
      loadSpinner.stop();
    }
    if (!app) throw new CliError(messages.APP_NOT_FOUND(appId));
    if (!isSecretRotatable(app)) throw new CliError(messages.APP_SECRET_ROTATE_NOT_ELIGIBLE(appId));
    appLabel = appLabel || app.name || '';

    if (!options.yes) {
      const { confirmed } = await inquirer.prompt([
        {
          type: 'confirm',
          name: 'confirmed',
          message: messages.APP_SECRET_ROTATE_CONFIRM(appLabel || appId, appId),
          default: false,
        },
      ]);
      if (!confirmed) {
        logInfo(messages.APP_SECRET_ROTATE_CANCELLED);
        return;
      }
    }

    // Asked only after the rotation itself is agreed to, so declining above never reaches a
    // second question. Two ways to skip it, and both mean the answer is already known:
    // `--revoke-active-tokens` said yes on the command line, and `--yes` is a non-interactive
    // run where nobody can answer — which resolves to NOT revoking, because `--yes` consents
    // to the command as invoked, not to an extra destructive action it was never asked for.
    let revokeActiveTokens = Boolean(options.revokeActiveTokens);
    if (!revokeActiveTokens && !options.yes) {
      const { revoke } = await inquirer.prompt([
        {
          type: 'confirm',
          name: 'revoke',
          message: messages.APP_SECRET_ROTATE_REVOKE_CONFIRM,
          default: false,
        },
      ]);
      revokeActiveTokens = Boolean(revoke);
    }

    const rotateSpinner = createSpinner(messages.APP_SECRET_ROTATE_SPINNER, {
      silent: options.json,
    });
    let rotated;
    try {
      rotated = await appService.rotateAppSecret(appId, { revokeActiveTokens });
    } catch (err) {
      rotateSpinner.stop();
      throw mapRotateError(err, appId);
    }
    rotateSpinner.stop();

    // The rotate response may omit `client_id`; the app fetched above carries the real
    // one (isSecretRotatable guarantees it). Never substitute the app UUID — it is a different
    // identifier, and caching or printing it as a client_id sends every later token
    // request to the IdP with a value it rejects.
    const clientId = rotated.clientId ?? app.client_id;

    // Keep the local cache in step with the secret that now actually works — the same
    // cache `app credentials`/`app start`/scaffolded templates read from. With no
    // client_id from either source there is nothing safe to write: skip the save and
    // leave the cached entry alone rather than storing a credential pair missing its id.
    if (clientId) {
      saveAppCredentials(appId, { clientId, clientSecret: rotated.clientSecret });
    }

    if (options.json) {
      jsonOutput({
        appId,
        clientId: clientId ?? null,
        clientSecret: rotated.clientSecret,
        graceUntil: rotated.graceUntil ?? null,
        // Null, not absent, when the server reported no count — same convention as
        // graceUntil, so the document's key set never varies with the response. A script
        // reading `revokeActiveTokens: true` with `revokedActiveTokens: null` is looking at
        // the same unconfirmed revocation the human path warns about, which is why the
        // request's own flag is echoed rather than left to be inferred.
        revokeActiveTokens,
        revokedActiveTokens: rotated.revokedActiveTokens ?? null,
      });
      return;
    }

    logSuccess(messages.APP_SECRET_ROTATE_SUCCESS(appId));
    logInfo(`  ${messages.APP_SECRET_ROTATE_SECRET_LINE(rotated.clientSecret)}`);
    if (rotated.graceUntil)
      logInfo(`  ${messages.APP_SECRET_ROTATE_GRACE_LINE(rotated.graceUntil)}`);
    // Three cases, and the third is the one that matters. Revocation requested and a count
    // returned: report it, with the note about what it does and does not stop. Revocation
    // requested and NO count: the server ignored the flag, so say the tokens are probably
    // still live rather than let a no-op read as success. Revocation not requested: say
    // nothing, since any count would describe an action this run never took.
    if (revokeActiveTokens) {
      if (rotated.revokedActiveTokens !== undefined) {
        logInfo(`  ${messages.APP_SECRET_ROTATE_REVOKED_LINE(rotated.revokedActiveTokens)}`);
        logInfo(`  ${messages.APP_SECRET_ROTATE_REVOKED_NOTE}`);
      } else {
        logWarn(messages.APP_SECRET_ROTATE_REVOKE_UNCONFIRMED);
      }
    }
    logInfo(`  ${messages.APP_SECRET_ROTATE_STORE_HINT}`);
    process.stdout.write('\n');
  },
);
