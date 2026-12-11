import { messages } from '../../lang/en';
// Cross-root import on purpose: the assertion is that the smoke suite's
// patterns and this repo's copy agree, so the test has to see both.
import { UI_CREATE_EXPECT } from '../../../scripts/smoke/ui-app';
import { M2M_CREATE_EXPECT } from '../../../scripts/smoke/m2m';

describe('messages (lang/en)', () => {
  it('should export all required static messages', () => {
    expect(messages.AUTH_WELCOME).toBeDefined();
    expect(messages.AUTH_PROMPT_API_KEY).toBeDefined();
    expect(messages.AUTH_INVALID_KEY).toBeDefined();
    expect(messages.AUTH_LOGGED_OUT).toBeDefined();
    expect(messages.AUTH_NOT_LOGGED_IN).toBeDefined();
    expect(messages.APP_LIST_EMPTY).toBeDefined();
    expect(messages.APP_CREATE_SUCCESS).toBeDefined();
    expect(messages.APP_DELETE_CANCELLED).toBeDefined();
    expect(messages.ERR_NETWORK).toBeDefined();
    expect(messages.ABORTED).toBe('Aborted.');
  });

  it('should have working dynamic message functions', () => {
    expect(messages.AUTH_SUCCESS('user@test.com')).toContain('user@test.com');
    expect(messages.APP_DELETE_CONFIRM('MyApp', '42')).toContain('MyApp');
    expect(messages.APP_DELETE_CONFIRM('MyApp', '42')).toContain('42');
    expect(messages.APP_DELETE_SUCCESS('1')).toContain('1');
    expect(messages.APP_SCAFFOLD_SUCCESS(5, 5)).toContain('5');
    expect(messages.ERR_RATE_LIMITED(5)).toContain('5');
    expect(messages.INIT_APPS_EXIST(3)).toContain('3');
    expect(messages.INIT_APPS_EXIST(1)).not.toContain('apps');
  });

  // A merge keeps existing files and writes only the missing ones, so "wrote 0" and
  // "the project has 5" are both true. Reporting only the first printed
  // "created (0 files)" directly above a five-file tree, which read as a failure.
  it('reports written and total separately when a merge kept existing files', () => {
    expect(messages.APP_CREATE_BASE_SUCCESS(5, 5)).toBe('Project structure created (5 files)');
    expect(messages.APP_CREATE_BASE_SUCCESS(0, 5)).toBe(
      'Project structure already in place (5 files, nothing rewritten)',
    );
    expect(messages.APP_CREATE_BASE_SUCCESS(2, 5)).toBe(
      'Project structure created (2 of 5 files written)',
    );
    expect(messages.APP_SCAFFOLD_SUCCESS(3, 3)).toBe('Feature scaffolded (3 files)');
    expect(messages.APP_SCAFFOLD_SUCCESS(0, 3)).toContain('already in place');
  });

  // `init` closes by naming the obvious next command, and a UI app has no OAuth flow
  // to start — the OAuth line pointed at a command that would fail.
  it('does not send a UI app to the OAuth test server', () => {
    expect(messages.INIT_DONE).toContain('app start oauth');
    expect(messages.INIT_DONE_UI_APP).not.toContain('oauth');
    expect(messages.INIT_DONE_UI_APP).toContain('--help');
  });

  it('should have working app start messages', () => {
    expect(messages.APP_START_FEATURE_NOT_FOUND('src/test/server.js')).toContain(
      'src/test/server.js',
    );
    expect(messages.APP_START_MISSING_FEATURE('  oauth')).toContain('oauth');
    expect(messages.APP_START_UNKNOWN_FEATURE('bad', 'oauth')).toContain('bad');
    expect(messages.APP_START_EXITED('oauth', 1)).toContain('oauth');
    expect(messages.APP_START_FAILED('oauth', 'ENOENT')).toContain('ENOENT');
  });

  it('should have working logout messages', () => {
    expect(messages.AUTH_LOGGED_OUT_WITH_APPS(2)).toContain('2');
    expect(messages.AUTH_LOGGED_OUT_WITH_APPS(1)).not.toContain('apps');
    expect(messages.AUTH_LOGOUT_APP_WARNING).toContain('--reveal-secret');
  });

  it('should have working scaffold next-steps messages without a cd hint', () => {
    const lines = messages.APP_SCAFFOLD_NEXT_STEPS_LINES();
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('yarn --cwd');
    expect(lines[1]).toContain('npm --prefix');
    expect(lines[2]).toContain('oauth');
  });

  it('should lead with a cd step when a cd hint is given', () => {
    const lines = messages.APP_SCAFFOLD_NEXT_STEPS_LINES('my-app');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toBe('1. cd my-app');
    expect(lines[1]).toContain('yarn --cwd');
    expect(lines[2]).toContain('npm --prefix');
    expect(lines[3]).toContain('oauth');
  });

  it('should have working scaffold directory-notice messages', () => {
    expect(messages.APP_SCAFFOLD_TARGET_IS_CWD).toContain('current directory');
    expect(messages.APP_SCAFFOLD_CREATING_DIR('./my-app')).toContain('./my-app');
  });

  it('should have a scaffold scopes tip that points at editing app-config.json + upload', () => {
    const tip = messages.APP_SCAFFOLD_SCOPES_TIP;
    expect(tip).toContain('brevo app available-scopes');
    expect(tip).toContain('brevo app upload');
    expect(tip).toContain('app-config.json');
  });

  it('should have working app upload messages', () => {
    expect(messages.APP_UPLOAD_INVALID_REDIRECT_URL('ftp://bad')).toContain('ftp://bad');
    expect(messages.APP_UPLOAD_INVALID_REDIRECT_PROTOCOL('ftp://bad')).toContain('ftp://bad');
  });

  // Every interactive prompt has to fit an 80-column terminal once inquirer's own `? `
  // prefix is counted, because inquirer wraps a prompt without indenting the
  // continuation — the tail lands flush-left and reads as a separate line.
  //
  // The three UI-app field prompts (label/more_info/redirect_link) were missing from
  // this list until a copy pass noticed `APP_CREATE_UI_REDIRECT_LINK_PROMPT` had drifted
  // to ~100 chars with nothing catching it — the whole point of this test, silently
  // not applying to the prompts most likely to grow a clause too many. Added so the
  // same drift can't happen again unnoticed.
  it('keeps interactive prompts inside 80 columns including inquirer’s prefix', () => {
    const PREFIX = 2; // '? '
    const prompts: Array<[string, string]> = [
      ['APP_CREATE_NAME_PROMPT', messages.APP_CREATE_NAME_PROMPT],
      ['APP_CREATE_TYPE_PROMPT', messages.APP_CREATE_TYPE_PROMPT],
      ['APP_CREATE_APP_TYPE_PROMPT', messages.APP_CREATE_APP_TYPE_PROMPT],
      ['APP_CREATE_OAUTH_FLOW_PROMPT', messages.APP_CREATE_OAUTH_FLOW_PROMPT],
      ['APP_CREATE_M2M_SCOPES_PROMPT', messages.APP_CREATE_M2M_SCOPES_PROMPT],
      ['APP_CREATE_REDIRECT_PROMPT', messages.APP_CREATE_REDIRECT_PROMPT],
      ['APP_SCAFFOLD_FEATURE_EXISTS', messages.APP_SCAFFOLD_FEATURE_EXISTS],
      ['APP_CREATE_UI_LABEL_PROMPT', messages.APP_CREATE_UI_LABEL_PROMPT],
      ['APP_CREATE_UI_MORE_INFO_PROMPT', messages.APP_CREATE_UI_MORE_INFO_PROMPT],
      ['APP_CREATE_UI_REDIRECT_LINK_PROMPT', messages.APP_CREATE_UI_REDIRECT_LINK_PROMPT],
    ];
    for (const [name, text] of prompts) {
      expect([...text].length + PREFIX).toBeLessThanOrEqual(80);
      expect(name).toBeTruthy();
      expect(text).toBeTruthy();
    }
  });

  it('should have proper WHOAMI messages', () => {
    expect(messages.WHOAMI_AUTHENTICATED('a@b.com', 'Corp')).toContain('a@b.com');
    expect(messages.WHOAMI_AUTHENTICATED('a@b.com', 'Corp')).toContain('Corp');
    expect(messages.WHOAMI_NOT_AUTHENTICATED).toContain('brevo login');
  });

  describe('Developer Terms consent messages', () => {
    // The notice and the question are legal's wording, VERBATIM, from the "Developing
    // Process/Use of Dev Tools" section of the Developer Terms wording doc. This pins
    // the exact sentences so a well-meaning copy edit fails loudly instead of silently
    // shipping reworded legal text.
    it('keeps the legal wording verbatim', () => {
      // The doc's notice sentence ends with the terms link; the URL lives on the
      // "Opening…" line printed right below it instead, exactly once.
      expect(messages.APP_CREATE_TERMS_NOTICE).toBe(
        'The Brevo Developer Terms apply to the use of the Brevo Developer Tools. ' +
          'Before continuing, please read the Brevo Developer Terms:',
      );
      expect(messages.APP_CREATE_TERMS_PROMPT).toBe(
        'Do you confirm that you have read and agree to the Brevo Developer Terms?',
      );
    });

    it('prints the terms URL on the auto-open line', () => {
      expect(messages.APP_CREATE_TERMS_OPENING).toBe(
        'Opening the terms in your browser:\nhttps://developers.brevo.com/docs/apps-developer-terms',
      );
    });

    // A script author refused in non-interactive mode must be told both where the
    // terms are and how to consent explicitly.
    it('points the non-interactive refusal at the terms and the flag', () => {
      expect(messages.APP_CREATE_TERMS_REQUIRED_NON_INTERACTIVE).toContain(
        'https://developers.brevo.com/docs/apps-developer-terms',
      );
      expect(messages.APP_CREATE_TERMS_REQUIRED_NON_INTERACTIVE).toContain(
        '--accept-developer-terms',
      );
    });
  });

  describe('M2M create messages', () => {
    // A `list` choice renders one line per option, so the same 80-column budget applies —
    // but with inquirer's pointer (`> `) plus `indentChoices`' own indent rather than the
    // `? ` prefix the prompt test above counts.
    it('keeps both flow choices inside 80 columns', () => {
      for (const choice of [
        messages.APP_CREATE_OAUTH_FLOW_CONSENT,
        messages.APP_CREATE_OAUTH_FLOW_M2M,
      ]) {
        expect([...choice].length + 4).toBeLessThanOrEqual(80);
      }
    });

    // The parentheticals are what distinguish the two flows at a glance; they only do
    // that if they start at the same column.
    it('aligns the two flow choices’ parentheticals', () => {
      const consent = messages.APP_CREATE_OAUTH_FLOW_CONSENT.indexOf('(');
      const m2m = messages.APP_CREATE_OAUTH_FLOW_M2M.indexOf('(');
      expect(consent).toBeGreaterThan(0);
      expect(m2m).toBe(consent);
    });

    // An M2M app writes no app-config.json, so any copy on this path that tells the
    // reader to edit one is describing a file that does not exist.
    it('never points an M2M user at app-config.json', () => {
      const m2mCopy = [
        messages.APP_CREATE_M2M_SCOPES_PROMPT,
        messages.APP_CREATE_M2M_BOX_SCOPES_LABEL,
        messages.APP_CREATE_M2M_REDIRECT_URI,
        messages.APP_CREATE_M2M_PUBLIC,
        ...messages.APP_CREATE_M2M_NEXT('app-1'),
      ].join('\n');
      expect(m2mCopy).not.toMatch(/edit .*app-config\.json/i);
    });

    it('names the token command and the app id in the next steps', () => {
      const next = messages.APP_CREATE_M2M_NEXT('app-1').join('\n');
      // `brevo app token` is the whole of step 2 — the raw `client_credentials` request
      // it replaced must not come back alongside it.
      expect(next).toContain('brevo app token');
      expect(next).not.toContain('client_credentials');
      expect(next).toContain('app-1');
      // The absence of a project is stated rather than left to be discovered.
      expect(next).toMatch(/no project files/i);
    });

    it('names the flag each refusal is about', () => {
      expect(messages.APP_CREATE_M2M_SCOPES_REQUIRED).toContain('--scopes');
      expect(messages.APP_CREATE_M2M_SCOPES_WITHOUT_M2M).toContain('--m2m');
      expect(messages.APP_CREATE_M2M_REDIRECT_URI).toContain('--redirect-uri');
      expect(messages.APP_CREATE_M2M_UI_FLAG('--ui-app')).toContain('--ui-app');
      expect(messages.APP_CREATE_M2M_PUBLIC).toContain('--distribution private');
    });
  });

  describe('scope-related messages', () => {
    it('exports the create-time box strings (title, scopes label, upload hint)', () => {
      expect(messages.APP_CREATE_BOX_TITLE).toMatch(/created/i);
      expect(messages.APP_CREATE_BOX_SCOPES_LABEL).toMatch(/scope/i);
      expect(messages.APP_CREATE_BOX_SCOPE_HINT).toContain('brevo app upload');
    });

    it('exports the M2M scope-picker strings, and its typed fallback', () => {
      expect(messages.APP_CREATE_M2M_SCOPES_PICKER_PROMPT).toMatch(/scope/i);
      expect(messages.APP_CREATE_M2M_SCOPES_PICKER_SPINNER).toMatch(/scope/i);
      // The picker cannot be the only place this is said: the fallback prompt shows when
      // the catalog is unreachable, so the reminder has to live outside the picker copy.
      // BEX-486: scopes are no longer permanent, so this now names the update command
      // instead of claiming they're fixed at creation.
      expect(
        messages.APP_CREATE_M2M_SCOPES_FIXED('brevo app scopes update --app-id <id>'),
      ).toContain('brevo app scopes update --app-id <id>');
      expect(
        messages.APP_CREATE_M2M_SCOPES_CATALOG_UNAVAILABLE('brevo app available-scopes'),
      ).toContain('brevo app available-scopes');
      expect(messages.APP_CREATE_M2M_SCOPES_PROMPT).toMatch(/comma/i);
    });

    it('exports the app scopes empty-result message', () => {
      expect(messages.APP_SCOPES_EMPTY).toBeDefined();
      expect(messages.APP_SCOPES_EMPTY).toMatch(/scope/i);
    });

    it('exports the app scopes usage hint pointing to app-config.json + brevo app upload', () => {
      expect(messages.APP_SCOPES_USAGE_HINT).toContain('brevo app upload');
      expect(messages.APP_SCOPES_USAGE_HINT).toContain('app-config.json');
    });

    it('exports IdP scopes error messages', () => {
      expect(messages.OAUTH_METADATA_MISSING_SCOPES).toMatch(/scopes/i);
      expect(messages.OAUTH_METADATA_FETCH_FAILED('https://x/y', 500)).toContain('https://x/y');
      expect(messages.OAUTH_METADATA_FETCH_FAILED('https://x/y', 500)).toContain('500');
    });

    it("exports the legacy 'all' scope deprecation strings", () => {
      expect(messages.LEGACY_ALL_SCOPE_DEPRECATED_BLOCK).toContain("'all'");
      expect(messages.LEGACY_ALL_SCOPE_DEPRECATED_BLOCK).toContain('app-config.json');
      expect(messages.LEGACY_ALL_SCOPE_DEPRECATED_BLOCK).toContain('brevo app available-scopes');
      expect(messages.LEGACY_ALL_SCOPE_DEPRECATED_BLOCK).toContain('brevo app upload');
      expect(messages.LEGACY_ALL_SCOPE_START_BLOCK).toContain("'all'");
      expect(messages.LEGACY_ALL_SCOPE_START_BLOCK).toContain('brevo app upload');
      expect(messages.LEGACY_ALL_SCOPE_START_BLOCK).toContain('brevo app start oauth');
      expect(messages.LEGACY_ALL_SCOPE_LIST_TAG).toMatch(/legacy/i);
      expect(messages.LEGACY_ALL_SCOPE_LIST_TAG).toMatch(/deprecated/i);
      expect(messages.LEGACY_ALL_SCOPE_UPDATE_MIGRATING).toMatch(/legacy 'all'/i);
      expect(messages.LEGACY_ALL_SCOPE_SCAFFOLD_SUBSTITUTED('contacts:read')).toContain(
        'contacts:read',
      );
      expect(messages.LEGACY_ALL_SCOPE_SCAFFOLD_SUBSTITUTED('contacts:read')).toMatch(/legacy/i);
    });

    it('exports the app scopes web-view strings', () => {
      expect(messages.APP_SCOPES_WEB_LISTENING('http://127.0.0.1:1234/')).toContain(
        'http://127.0.0.1:1234/',
      );
      expect(messages.APP_SCOPES_WEB_TITLE).toBeDefined();
      expect(messages.APP_SCOPES_WEB_INTRO(3, 'https://x/y')).toContain('3 scopes');
      expect(messages.APP_SCOPES_WEB_INTRO(1, 'https://x/y')).toContain('1 scope');
      expect(messages.APP_SCOPES_WEB_INTRO(1, 'https://x/y')).not.toContain('1 scopes');
      expect(messages.APP_SCOPES_WEB_INTRO(3, 'https://x/y')).toContain('https://x/y');
      expect(messages.APP_SCOPES_WEB_SEARCH_PLACEHOLDER).toBeDefined();
      expect(messages.APP_SCOPES_WEB_EMPTY).toMatch(/empty/i);
      expect(messages.APP_SCOPES_WEB_FOOTER).toMatch(/Ctrl/i);
      expect(messages.APP_SCOPES_WEB_REFRESH).toBeDefined();
      expect(messages.APP_SCOPES_WEB_REFRESHING).toBeDefined();
      expect(messages.APP_SCOPES_WEB_REFRESH_FAILED).toMatch(/fail/i);
      expect(messages.APP_SCOPES_WEB_ENDPOINTS_LABEL).toMatch(/endpoint/i);
      expect(messages.APP_SCOPES_WEB_NO_ENDPOINTS).toMatch(/endpoint/i);
      expect(messages.APP_SCOPES_WEB_COPY).toBeDefined();
      expect(messages.APP_SCOPES_WEB_COPIED).toMatch(/copied/i);
      expect(messages.APP_SCOPES_WEB_COPY_CATEGORY_ARIA).toContain('{category}');
      expect(messages.APP_SCOPES_WEB_SELECT_SCOPE_ARIA).toContain('{scope}');
      expect(messages.APP_SCOPES_WEB_COPY_SELECTED).toMatch(/copy/i);
      expect(messages.APP_SCOPES_WEB_SELECTED_PLACEHOLDER).toContain('auth.scopes');
      expect(messages.APP_SCOPES_WEB_LEGACY_BADGE).toMatch(/deprecated/i);
      expect(messages.APP_SCOPES_WEB_LEGACY_TITLE).toMatch(/legacy 'all'/i);
      expect(messages.APP_SCOPES_WEB_DOCS_LINK).toMatch(/cli reference/i);
    });
  });
});

// ── Smoke-suite prompt patterns ────────────────────────────────────────────
//
// `scripts/smoke/ui-app.ts` and `scripts/smoke/m2m.ts` drive `brevo app create`
// through a pty and wait for each prompt by regex. Those regexes duplicate the
// copy in this file by necessity — the smoke exercises the REAL binary, and under
// `--against=published` its strings may legitimately lag this repo — so nothing
// in the smoke itself can catch a reword. This does.
//
// It exists because PR #73 (`890b19e`) reworded three UI-app prompts without
// touching the suite. Nothing failed at PR time; it surfaced as a 122s pty
// timeout on `main`, six steps deep, reported as "pty run timed out waiting for
// prompt 6/9" — which reads like a broken terminal, not a stale string.
describe('smoke-suite prompt patterns', () => {
  it('every UI-app create pattern still matches the copy it waits for', () => {
    const pairs: ReadonlyArray<[keyof typeof UI_CREATE_EXPECT, string]> = [
      ['appTypeOAuth', messages.APP_CREATE_APP_TYPE_OAUTH],
      ['appTypeUi', messages.APP_CREATE_APP_TYPE_UI],
      ['integration', messages.APP_CREATE_UI_INTEGRATION_PROMPT],
      ['integrationLink', messages.APP_CREATE_UI_INTEGRATION_EXTERNAL_LINK],
      ['integrationIframe', messages.APP_CREATE_UI_INTEGRATION_MODAL_IFRAME],
      ['page', messages.APP_CREATE_UI_SURFACE_PROMPT],
      // Any non-empty page name works; 'contact' is representative.
      ['placement', messages.APP_CREATE_UI_PLACEMENT_PAGE_PROMPT('contact')],
      ['label', messages.APP_CREATE_UI_LABEL_PROMPT],
      ['moreInfo', messages.APP_CREATE_UI_MORE_INFO_PROMPT],
      ['redirect', messages.APP_CREATE_UI_REDIRECT_LINK_PROMPT],
      ['iframeUrl', messages.APP_CREATE_UI_IFRAME_HREF_PROMPT],
      ['layout', messages.APP_CREATE_UI_LAYOUT_PROMPT],
      ['modalSize', messages.APP_CREATE_UI_MODAL_SIZE_PROMPT],
      ['outputDir', messages.APP_SCAFFOLD_DIR_PROMPT],
    ];
    for (const [key, copy] of pairs) {
      expect({ key, matches: UI_CREATE_EXPECT[key].test(copy) }).toEqual({ key, matches: true });
    }
  });

  // Same contract for the interactive M2M route. `scopes` is pinned against BOTH
  // scope prompts because it matches either: the suite waits on one pattern and
  // lets the sender decide which prompt actually rendered, so a reword of the
  // FALLBACK copy would strand the run just as surely as a reword of the picker's.
  it('every M2M create pattern still matches the copy it waits for', () => {
    const pairs: ReadonlyArray<[keyof typeof M2M_CREATE_EXPECT, string]> = [
      ['appTypeOAuth', messages.APP_CREATE_APP_TYPE_OAUTH],
      ['flowConsent', messages.APP_CREATE_OAUTH_FLOW_CONSENT],
      ['flowM2m', messages.APP_CREATE_OAUTH_FLOW_M2M],
      ['scopes', messages.APP_CREATE_M2M_SCOPES_PICKER_PROMPT],
      ['scopes', messages.APP_CREATE_M2M_SCOPES_PROMPT],
      ['scopePicker', messages.APP_CREATE_M2M_SCOPES_PICKER_PROMPT],
    ];
    for (const [key, copy] of pairs) {
      expect({ key, copy, matches: M2M_CREATE_EXPECT[key].test(copy) }).toEqual({
        key,
        copy,
        matches: true,
      });
    }
  });

  // The traps #73 walked into. A pattern spanning a curly apostrophe or an em
  // dash is brittle against a reword, and a long one can wrap in the pty
  // transcript — so they are kept short and punctuation-free on purpose.
  it('keeps the patterns free of typographic punctuation', () => {
    // Iterated per map rather than spread into one: the two share keys (e.g.
    // `appTypeOAuth`), and a spread would check one and silently drop the other.
    const maps: ReadonlyArray<[string, Record<string, RegExp>]> = [
      ['ui', UI_CREATE_EXPECT],
      ['m2m', M2M_CREATE_EXPECT],
    ];
    for (const [suite, patterns] of maps) {
      for (const [key, re] of Object.entries(patterns)) {
        expect({ suite, key, clean: !/[’‘“”—–]/.test(re.source) }).toEqual({
          suite,
          key,
          clean: true,
        });
      }
    }
  });

  // The --ui-config refusal for an iframe-only key reads `__BREVO_PREVIEW__` per call: a
  // published build names no gated feature, the preview build keeps the full pointer.
  describe('APP_CREATE_UI_NONINTERACTIVE_UNSUPPORTED_KEY', () => {
    const original = globalThis.__BREVO_PREVIEW__;
    afterEach(() => {
      globalThis.__BREVO_PREVIEW__ = original;
    });

    it('says only "not supported" in a published build', () => {
      globalThis.__BREVO_PREVIEW__ = false;
      const message = messages.APP_CREATE_UI_NONINTERACTIVE_UNSUPPORTED_KEY('sandbox');
      expect(message).toBe(
        '"sandbox" is not supported by --ui-config, which creates "actionLink" apps. Remove it from the file.',
      );
      expect(message).not.toMatch(/iframeExtension/);
    });

    it('keeps the iframe pointer in the preview build', () => {
      globalThis.__BREVO_PREVIEW__ = true;
      expect(messages.APP_CREATE_UI_NONINTERACTIVE_UNSUPPORTED_KEY('sandbox')).toMatch(
        /applies to "iframeExtension" entries only/,
      );
    });
  });
});
