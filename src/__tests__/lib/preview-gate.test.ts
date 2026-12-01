/**
 * The gate as a user meets it (BEX-405): what `--help` shows, and what the parser
 * registers, in each build.
 *
 * These build the real command tree the way `bin/index.ts` does, rather than testing
 * `isFeatureAvailable` again — the unit coverage in `preview.test.ts` already owns
 * the decision. What is worth asserting here is the wiring: that the decision reaches
 * two independent renderers (the hand-aligned root screen and Commander's generated
 * subcommand screen) and the parser, and that it reaches nothing else.
 *
 * **Nothing is gated today.** Public distribution and the review lifecycle were the last
 * two features behind the gate and shipped at public-apps GA; UI apps went GA before
 * them. So the load-bearing assertion in this file is now the *equality* of the two
 * trees — a published build and a preview build must render and register exactly the
 * same surface. That is a stronger claim than "the gated commands are listed", and it is
 * the one that fails if someone re-gates a shipped feature by accident (a stray
 * `__BREVO_PREVIEW__` wrapper, a definition moved back into a preview module).
 */
import { Command } from 'commander';

type Tree = {
  program: Command;
  rootHelp: string;
  appHelp: string;
};

/**
 * Build the command tree as a given build state would produce it.
 *
 * `isolateModules` is what makes this possible at all: `commands/definitions.ts`
 * resolves its command list, `app create`'s description, the `--distribution` values
 * and the example list at module load, all from `__BREVO_PREVIEW__`. Re-importing with
 * the global flipped reproduces what esbuild bakes into each artifact, so both builds
 * are covered by one test run without building twice.
 */
function buildTree(previewBuild: boolean): Tree {
  const original = globalThis.__BREVO_PREVIEW__;
  globalThis.__BREVO_PREVIEW__ = previewBuild;

  let tree: Tree | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { createHelpFormatter } = require('../../lib/help');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { registerAll } = require('../../lib/command-registry');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const defs = require('../../commands/definitions');

    const program = new Command();
    program
      .name('brevo')
      .description('Brevo Developer CLI — create, manage, and test OAuth integrations')
      .version('0.0.0-test')
      .configureHelp({ formatHelp: createHelpFormatter(program) });
    registerAll(program, defs.topLevelCommands, [
      defs.appCommandGroup,
      defs.skillCommandGroup,
      ...defs.gatedCommandGroups,
    ]);

    tree = {
      program,
      rootHelp: render(program),
      appHelp: render(program.commands.find((c) => c.name() === 'app')!),
    };
  });
  globalThis.__BREVO_PREVIEW__ = original;
  return tree!;
}

/**
 * Load the `messages` object as a given build state would produce it.
 *
 * Same `isolateModules` trick as {@link buildTree}. It used to be the only way to see a
 * public build's `messages`, because `lang/en.ts` decided at module load whether to
 * spread `previewMessages` in. That module emptied and was deleted at public-apps GA, so
 * both flags now yield the same object — kept because the regression below is about a
 * *definition surviving elimination*, and re-arming it only takes a gated strings module
 * coming back. `scripts/build.mjs`'s `orphanedPreviewMessageKeys` is the live enforcement
 * either way, and it asserts on the emitted bundle rather than on a re-import.
 */
function loadMessages(previewBuild: boolean): Record<string, unknown> {
  const original = globalThis.__BREVO_PREVIEW__;
  globalThis.__BREVO_PREVIEW__ = previewBuild;

  let loaded: Record<string, unknown> | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    loaded = require('../../lang/en').messages;
  });
  globalThis.__BREVO_PREVIEW__ = original;
  return loaded!;
}

/**
 * Load `CLI` and `ENDPOINTS` as a given build state would produce them — the two other
 * object literals esbuild cannot prune, so each has its own gated module.
 */
function loadConstants(previewBuild: boolean): {
  CLI: Record<string, unknown>;
  ENDPOINTS: Record<string, unknown>;
} {
  const original = globalThis.__BREVO_PREVIEW__;
  globalThis.__BREVO_PREVIEW__ = previewBuild;

  let loaded: { CLI: Record<string, unknown>; ENDPOINTS: Record<string, unknown> } | undefined;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { CLI, ENDPOINTS } = require('../../lib/constants');
    loaded = { CLI, ENDPOINTS };
  });
  globalThis.__BREVO_PREVIEW__ = original;
  return loaded!;
}

function render(cmd: Command): string {
  let captured = '';
  cmd.configureOutput({ writeOut: (s) => (captured += s), writeErr: (s) => (captured += s) });
  cmd.outputHelp();
  return captured;
}

/**
 * The review-lifecycle commands, GA at BEX-405.
 *
 * They were the last entries in this file's `GATED` list and are now asserted the
 * opposite way round: present in both builds, listed on both help screens. `withdraw` is
 * in the same list as the other two, which is the point — it additionally carried
 * `hidden: true` while the lifecycle was being finished, suppressing its Commander help
 * entry without touching the parser, and the matching omission had to be maintained by
 * hand in the hand-aligned root screen. Both were undone at GA; a `GATED_LISTED`
 * exception list is what used to encode the difference and is deliberately gone.
 */
const REVIEW_LIFECYCLE = ['submit', 'status', 'withdraw'];

/** Section headings that must render in every build. */
const SECTION_HEADINGS = ['App-review commands', 'App-install commands'];

/**
 * Every `brevo app` subcommand, all of them GA.
 *
 * Padded matches throughout: a bare `toContain('install')` is satisfied by `uninstall`'s
 * help entry, so the one test proving `app install` survived would stay green if only
 * `install` were dropped. Same trap for `status` against `start`.
 */
const APP_COMMANDS = [
  'init',
  'create',
  'list',
  'credentials',
  'upload',
  'delete',
  'scaffold',
  'start',
  'install',
  'uninstall',
  'submit',
  'status',
  'withdraw',
];

describe('the pre-GA gate, end to end', () => {
  // `brevo ingestion` is the one gated feature. Everything else is GA, so the two
  // artifacts must still be the same surface *apart from it* — re-gating a shipped
  // feature fails here regardless of *how* it was re-gated, which a per-command list
  // could never promise.
  describe('ingestion is the only difference between the two builds', () => {
    it('registers the `ingestion` group in a preview build only', () => {
      const topLevel = (tree: Tree) => tree.program.commands.map((c) => c.name());
      expect(topLevel(buildTree(true))).toContain('ingestion');
      expect(topLevel(buildTree(false))).not.toContain('ingestion');
    });

    // Integrations are managed under their own noun, so that sources, syncs and the rest
    // can sit beside them without an unqualified `list` or `get` meaning "integration".
    it('puts the integration commands under `ingestion integrations`', () => {
      const ingestion = buildTree(true).program.commands.find((c) => c.name() === 'ingestion');
      const names = (cmd: { commands: readonly { name: () => string }[] } | undefined) =>
        (cmd?.commands ?? []).map((c) => c.name());

      expect(names(ingestion)).toEqual(expect.arrayContaining(['connectors', 'connect']));
      expect(names(ingestion)).not.toContain('list');
      expect(names(ingestion)).not.toContain('get');
      const integrations = ingestion?.commands.find((c) => c.name() === 'integrations');
      expect(names(integrations)).toEqual(['list', 'get', 'test', 'update', 'delete']);
    });

    // The whole surface, as the leaf commands a person can run. A command added or dropped
    // without this list changing is a change nobody reviewed.
    it('registers exactly the ingestion commands, in a preview build', () => {
      type Node = { name: () => string; commands: readonly Node[] };
      const leaves = (node: Node, prefix = ''): string[] =>
        node.commands.flatMap((child) =>
          child.commands.length > 0
            ? leaves(child, `${prefix}${child.name()} `)
            : [`${prefix}${child.name()}`],
        );
      const ingestion = buildTree(true).program.commands.find((c) => c.name() === 'ingestion');

      expect(leaves(ingestion as Node).sort()).toEqual(
        [
          'cel config',
          'cel validate',
          'connect',
          'connectors get',
          'connectors list',
          'integrations delete',
          'integrations get',
          'integrations list',
          'integrations test',
          'integrations update',
          'sources cancel',
          'sources create',
          'sources delete',
          'sources get',
          'sources list',
          'sources sync',
          'sources update',
          'streams',
          'syncs errors',
          'syncs get',
          'syncs list',
          'syncs traces',
          'targets associations list',
          'targets attributes assignable',
          'targets attributes create',
          'targets attributes list',
          'targets list',
        ].sort(),
      );
    });

    // Not merely hidden: a hidden command still parses, so a script could reach it. A
    // public build must answer exactly as it does for any name the CLI has never had.
    it('leaves `ingestion` unknown to the parser of a public build', () => {
      const published = buildTree(false);
      expect(() => {
        published.program.exitOverride().configureOutput({ writeErr: () => undefined });
        published.program.parse(['node', 'brevo', 'ingestion'], { from: 'node' });
      }).toThrow(/unknown command/);
    });

    it('does not name `ingestion` on either help screen of a public build', () => {
      const published = buildTree(false);
      expect(published.rootHelp).not.toMatch(/ingestion/i);
      expect(published.appHelp).not.toMatch(/ingestion/i);
    });

    // The strings live in their own modules because esbuild cannot prune a property from
    // an object literal. These assert the wiring; `scripts/build.mjs` asserts the bundle.
    it('keeps ingestion strings out of a public build’s messages', () => {
      expect(loadMessages(false).INGESTION_SPEC_MISSING).toBeUndefined();
      expect(typeof loadMessages(true).INGESTION_SPEC_MISSING).toBe('function');
    });

    it('keeps the ingestion command name and endpoints out of a public build’s constants', () => {
      const published = loadConstants(false);
      expect(published.CLI.INGESTION).toBeUndefined();
      expect(published.ENDPOINTS.INGESTION_ENABLED).toBeUndefined();
      expect(published.ENDPOINTS.INGESTION_CONNECTORS).toBeUndefined();

      const preview = loadConstants(true);
      expect(preview.CLI.INGESTION).toBe('brevo ingestion');
      expect(preview.ENDPOINTS.INGESTION_ENABLED).toBe('/v3/ingestion/enabled');
    });
  });

  describe('every other surface is identical in both builds', () => {
    it('renders identical root and `app` help screens, bar the preview-only ingestion section', () => {
      const published = buildTree(false);
      const preview = buildTree(true);
      const withoutIngestion = preview.rootHelp.replace(
        /Ingestion commands \(preview\):\n(?: {2}.*\n)+\n/,
        '',
      );
      expect(withoutIngestion).toBe(published.rootHelp);
      expect(published.appHelp).toBe(preview.appHelp);
    });

    it('lists `brevo ingestion` on the root help of a preview build only', () => {
      expect(buildTree(true).rootHelp).toContain('brevo ingestion <command>');
      expect(buildTree(false).rootHelp).not.toMatch(/ingestion/i);
    });

    it('registers the same `brevo app` subcommands', () => {
      const names = (tree: Tree) =>
        tree.program.commands
          .find((c) => c.name() === 'app')!
          .commands.map((c) => c.name())
          .sort();
      expect(names(buildTree(false))).toEqual(names(buildTree(true)));
    });
  });

  describe.each([
    ['a published (public) build', false],
    ['a preview build (PREVIEW=1 yarn link:dev)', true],
  ])('%s', (_label, previewBuild) => {
    let tree: Tree;
    beforeAll(() => {
      tree = buildTree(previewBuild as boolean);
    });

    it.each(APP_COMMANDS)('lists `app %s` on `brevo app --help`', (name) => {
      expect(tree.appHelp).toContain(` ${name} `);
    });

    it.each(REVIEW_LIFECYCLE)('registers `app %s`', (name) => {
      const app = tree.program.commands.find((c) => c.name() === 'app')!;
      expect(app.commands.find((c) => c.name() === name)).toBeDefined();
    });

    it.each(SECTION_HEADINGS)('renders the "%s" section on the root help', (heading) => {
      expect(tree.rootHelp).toContain(heading);
    });

    // Both renderers, because they are independent: Commander's `hidden` filters the
    // generated `brevo app --help`, and the hand-aligned root screen is a string it
    // cannot reach. `withdraw` was suppressed in both while the review lifecycle was
    // being finished, each by its own mechanism, and un-hidden in both at GA — a change
    // to one and not the other is exactly what this pair is here to catch.
    it('lists `app withdraw` on both help screens', () => {
      expect(tree.appHelp).toContain(' withdraw ');
      expect(tree.rootHelp).toContain('brevo app withdraw');
      expect(tree.rootHelp).toContain('Withdraw an app from submission');
    });

    it('answers `app withdraw --help` with its own usage', () => {
      const app = tree.program.commands.find((c) => c.name() === 'app')!;
      const withdraw = app.commands.find((c) => c.name() === 'withdraw')!;
      const own = render(withdraw);
      expect(own).toContain('Usage: brevo app withdraw');
      expect(own).toContain('--app-id');
      expect(own).toContain('--force');
    });

    // The flag was always GA; only the `public` value was gated, and it shipped at
    // BEX-405. Dropping the flag would be wrong either way — `--distribution private`
    // is the documented default path.
    it('advertises both distribution values', () => {
      expect(tree.rootHelp).toContain('private|public');
    });

    it('advertises UI apps in the create description', () => {
      expect(tree.rootHelp).toContain('Create a new app (OAuth, or a UI app via the prompts)');
      expect(tree.rootHelp).toMatch(/UI app/i);
    });

    it('keeps the "App-install commands" section on the root help', () => {
      expect(tree.rootHelp).toContain('App-install commands (UI apps only):');
      expect(tree.rootHelp).toContain('brevo app install');
      expect(tree.rootHelp).toContain('brevo app uninstall');
    });

    it('offers both --distribution values in `app create --help`', () => {
      const createHelp = render(
        tree.program.commands
          .find((c) => c.name() === 'app')!
          .commands.find((c) => c.name() === 'create')!,
      );
      expect(createHelp).toContain('--distribution private');
      expect(createHelp).toContain('--distribution public');
    });
  });

  describe('GA strings survive in a published build', () => {
    // Regression: the legacy-'all'-scope deprecation (BEX-214) is GA, and its strings are
    // read by `app upload` and `app start`, which ship in every build. BEX-405 moved
    // `_DEPRECATED_BLOCK` into `lang/preview-messages.ts` with the genuinely gated strings,
    // so a public build eliminated the definition while leaving the read — and
    // `new CliError(undefined)` has `message === ''`. `brevo app upload` on any app still
    // holding the 'all' scope printed a bare `✗` and exited 1, telling the one group of
    // users who need the migration text precisely nothing.
    //
    // Asserted on the whole family rather than the one key that broke: they are GA
    // together, and a future tidy-up that sweeps "legacy scope" strings into a gated
    // module would take the others the same way. Now that no gated strings module exists
    // these pass trivially, which is the correct state, not a reason to delete them — the
    // failure they describe returns the moment one comes back, and `scripts/build.mjs`
    // enforces the general rule on the emitted bundle.
    it.each([
      'LEGACY_ALL_SCOPE_DEPRECATED_BLOCK',
      'LEGACY_ALL_SCOPE_START_BLOCK',
      'LEGACY_ALL_SCOPE_LIST_TAG',
      'LEGACY_ALL_SCOPE_SCAFFOLD_SUBSTITUTED',
      'LEGACY_ALL_SCOPE_UPDATE_MIGRATING',
    ])('still defines messages.%s', (key) => {
      const value = loadMessages(false)[key];
      expect(value).toBeDefined();
      expect(typeof value === 'string' ? value : 'fn').not.toBe('');
    });

    // The review-lifecycle strings made the same trip in the other direction at
    // public-apps GA: out of `preview-messages.ts` and into `en.ts`. A public build that
    // registers `app submit` while its copy was left behind is the same silent failure.
    it.each([
      'APP_SUBMIT_FORM_GATE',
      'APP_SUBMIT_NEXT_STEPS',
      'APP_SUBMIT_NOT_PUBLIC',
      'APP_STATUS_MESSAGE',
      'APP_WITHDRAW_SUCCESS',
      'APP_WITHDRAW_NOT_SUBMITTED',
    ])('defines the review-lifecycle string messages.%s', (key) => {
      const value = loadMessages(false)[key];
      expect(value).toBeDefined();
      expect(typeof value === 'string' ? value : 'fn').not.toBe('');
    });

    // The failure mode above, stated as the user-visible symptom rather than the cause:
    // a CliError built from a missing message renders as an empty line, not an error.
    it('builds a non-empty CliError from the legacy-scope block', () => {
      const messages = loadMessages(false);
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const { CliError } = require('../../lib/errors');
      const err = new CliError(messages.LEGACY_ALL_SCOPE_DEPRECATED_BLOCK as string);
      expect(err.message).not.toBe('');
      expect(err.message).toContain("'all'");
    });
  });
});
