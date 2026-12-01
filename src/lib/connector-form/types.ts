/**
 * The form model a connector specification is interpreted into.
 *
 * A connector spec is JSON Schema (draft-07) with Airbyte extensions. These types are what
 * a terminal driver needs from it: what to ask, in what order, which answers are secret,
 * and what a valid answer looks like. They deliberately carry no connector-specific names —
 * nothing in the CLI knows what a "host" or a "password" is; it only knows `airbyte_secret`.
 */

export type Scalar = string | number | boolean;
export type PrimitiveKind = 'string' | 'integer' | 'number' | 'boolean';

/**
 * - `string` / `integer` / `number` / `boolean`: a single typed value.
 * - `enum`: one of a fixed list (`options`).
 * - `array`: a list of primitives (`itemKind`, optionally constrained to `itemOptions`).
 * - `json`: anything the model cannot render as a typed prompt — a free-form object, an
 *   array of objects, a schema construct this engine does not interpret. The user supplies
 *   JSON, which fails loudly on a typo; the alternative, a bare string prompt, would send
 *   the server a string where it expects an object and fail later and less clearly.
 */
export type FieldKind = PrimitiveKind | 'enum' | 'array' | 'json';

interface NodeBase {
  /** The property name, which is also the key in the configuration. */
  key: string;
  /** Keys from the root of the configuration to this node. */
  path: string[];
  label: string;
  help?: string;
  /** In its parent's `required` list. */
  required: boolean;
  /** Not required and not `always_show`: asked only if the user opts in. */
  optional: boolean;
  /** `order` from the spec (0 when absent). Children are already sorted by it. */
  order: number;
}

export interface FieldNode extends NodeBase {
  node: 'field';
  kind: FieldKind;
  /** `airbyte_secret`. The value must never be echoed, logged, or sent to an agent. */
  secret: boolean;
  multiline: boolean;
  default?: unknown;
  /** A `const`: the value is fixed by the spec and is never asked for. */
  fixed?: { value: unknown };
  options?: Scalar[];
  itemKind?: PrimitiveKind;
  itemOptions?: Scalar[];
  format?: 'date-time' | 'date';
  pattern?: RegExp;
  /** `pattern_descriptor`: a human-readable form of `pattern`, for error messages. */
  patternHint?: string;
  minimum?: number;
  maximum?: number;
  /** Why the field was degraded to a less specific kind, when it was. */
  note?: string;
}

export interface ObjectNode extends NodeBase {
  node: 'object';
  children: FormNode[];
}

export interface Branch {
  /** The discriminator value that selects this branch. */
  value: string;
  label: string;
  /** The branch's fields, without the discriminator. */
  children: FormNode[];
}

/** A `oneOf` whose branches are told apart by a `const` (or single-value `enum`) property. */
export interface OneOfNode extends NodeBase {
  node: 'oneOf';
  /** The property, present in every branch, whose fixed value selects it. */
  discriminator: string;
  display: 'select' | 'radio';
  branches: Branch[];
}

export type FormNode = FieldNode | ObjectNode | OneOfNode;

export interface FormGroup {
  id: string;
  title?: string;
  nodes: FormNode[];
}

export interface FormModel {
  groups: FormGroup[];
  /** Things in the spec this engine could not interpret faithfully. Never fatal. */
  warnings: string[];
}

/** Answers, shaped like the configuration they produce: nested objects for objects and `oneOf`s. */
export type Answers = Record<string, unknown>;

export interface FieldError {
  path: string[];
  /** Never contains an answer's value — only what was wrong with it. */
  message: string;
}
