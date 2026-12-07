import { sanitizeErrorMessage } from '../../api/client';

const MAX_TEXT = 300;

/**
 * Make spec-provided text safe to print on one line.
 *
 * A connector spec is server-provided, so its titles and descriptions are untrusted: they
 * reach the terminal, and from there a local agent's context. Terminal control sequences are
 * stripped (the same sanitizer the client applies to error bodies), whitespace is collapsed
 * so a description cannot forge extra lines, and length is capped. That is as far as a
 * sanitizer can honestly go: it removes what can *act on the terminal*, not text that merely
 * reads like an instruction — which is why secrets are kept out of the agent by construction
 * (see `FieldNode.secret`), not by trusting this.
 */
export function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const flat = sanitizeErrorMessage(value).replaceAll(/\s+/g, ' ').trim();
  return flat.length > MAX_TEXT ? `${flat.slice(0, MAX_TEXT - 1)}…` : flat;
}
