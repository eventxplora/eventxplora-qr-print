/**
 * Independent text-transform pipeline for XPML/TSPL label templates.
 *
 * A template field value can be piped through named filters, e.g.
 *   {{Primary_Name | compactusername | uppercase}}
 *   {{Primary_Name | compactusername | labellogic:2.5}}
 *
 * Filters are applied left to right; each filter's output feeds the next.
 */

export const LABEL_DPI = 203;

export function mmToDots(mm: number): number {
  return Math.round((mm * LABEL_DPI) / 25.4);
}

/** Known honorific/title prefixes, shortened to their common printed abbreviation. */
const TITLE_MAP: Record<string, string> = {
  professor: 'Prof',
  doctor: 'Dr',
  dr: 'Dr',
  advocate: 'Adv',
  adv: 'Adv',
  honourable: 'Hon',
  honorable: 'Hon',
  hon: 'Hon',
  reverend: 'Rev',
  rev: 'Rev',
  captain: 'Capt',
  capt: 'Capt',
  major: 'Maj',
  maj: 'Maj',
  colonel: 'Col',
  col: 'Col',
  brigadier: 'Brig',
  brig: 'Brig',
  general: 'Gen',
  gen: 'Gen',
  engineer: 'Er',
  er: 'Er',
  chartered: 'CA',
  ca: 'CA',
  sir: 'Sir',
  madam: 'Mdm',
  madame: 'Mdm',
  mdm: 'Mdm',
  mister: 'Mr',
  mr: 'Mr',
  missus: 'Mrs',
  misses: 'Mrs',
  mrs: 'Mrs',
  ms: 'Ms',
  miss: 'Miss',
  master: 'Mstr',
  mstr: 'Mstr',
  prof: 'Prof',
  // Indian honorifics
  shri: 'Shri',
  shree: 'Shri',
  smt: 'Smt',
  shrimati: 'Smt',
  kumari: 'Ku',
  ku: 'Ku'
};

export const DEFAULT_MAX_CHARS = 20;

/**
 * Shortens a person's name to fit within `maxChars`, preserving readability:
 * 1. Return as-is if already short enough.
 * 2. Abbreviate a recognized title prefix (Professor -> Prof.).
 * 3. Reduce middle names to initials (Ravindra Shrimant Pawar -> Ravindra S. Pawar).
 * 4. Reduce the first name to an initial too, keep the last name full.
 * 5. Hard-truncate with an ellipsis as a last resort.
 *
 * Input casing is preserved except for the title abbreviation, which is
 * always rendered in the map's canonical casing (e.g. "PROFESSOR" -> "Prof.").
 */
export function compactUsername(rawInput: string, maxChars: number = DEFAULT_MAX_CHARS): string {
  const name = (rawInput ?? '').trim().replace(/\s+/g, ' ');
  if (!name) return '';
  if (name.length <= maxChars) return name;

  const parts = name.split(' ');

  let titleShort: string | null = null;
  let nameParts = parts;
  const firstBare = parts[0].toLowerCase().replace(/\.$/, '');
  if (TITLE_MAP[firstBare]) {
    titleShort = TITLE_MAP[firstBare] + '.';
    nameParts = parts.slice(1);
  }

  if (nameParts.length === 0) {
    // The whole input was just a title.
    return (titleShort ?? name).substring(0, maxChars);
  }

  const build = (nameArr: string[]): string => (titleShort ? [titleShort, ...nameArr] : nameArr).join(' ');

  let candidate = build(nameParts);
  if (candidate.length <= maxChars) return candidate;

  if (nameParts.length >= 3) {
    const first = nameParts[0];
    const last = nameParts[nameParts.length - 1];
    const midInitials = nameParts.slice(1, -1).map((p) => (p[0] ? p[0].toUpperCase() + '.' : ''));
    candidate = build([first, ...midInitials, last]);
    if (candidate.length <= maxChars) return candidate;
  }

  if (nameParts.length >= 2) {
    const first = nameParts[0];
    const last = nameParts[nameParts.length - 1];
    candidate = build([first, last]);
    if (candidate.length <= maxChars) return candidate;
  }

  if (nameParts.length >= 2) {
    const last = nameParts[nameParts.length - 1];
    const firstInitial = nameParts[0][0] ? nameParts[0][0].toUpperCase() + '.' : '';
    candidate = build([firstInitial, last]);
    if (candidate.length <= maxChars) return candidate;
  }

  const raw = build(nameParts);
  if (maxChars <= 1) return raw.substring(0, maxChars);
  return raw.substring(0, maxChars - 1) + '…';
}

export interface PipelineContext {
  /** Printable label width in dots (e.g. 576 for a 72mm label at 203dpi). */
  labelWidthDots: number;
}

type FilterFn = (value: string, arg: string | undefined, ctx: PipelineContext) => string;

const FILTERS: Record<string, FilterFn> = {
  compactusername: (value, arg) => compactUsername(value, arg ? parseFloat(arg) || DEFAULT_MAX_CHARS : DEFAULT_MAX_CHARS),
  uppercase: (value) => value.toUpperCase(),
  lowercase: (value) => value.toLowerCase(),
  titlecase: (value) =>
    value
      .toLowerCase()
      .replace(/(^|\s)([a-zÀ-ɏ])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase()),
  trim: (value) => value.trim(),
  truncate: (value, arg) => {
    const n = arg ? parseInt(arg, 10) : DEFAULT_MAX_CHARS;
    if (!Number.isFinite(n) || n <= 0 || value.length <= n) return value;
    return value.substring(0, Math.max(0, n - 1)) + '…';
  },
  /** `slice:end` or `slice:start:end` — plain substring, no ellipsis. Mirrors JS `Array.prototype.slice`. */
  slice: (value, arg) => {
    if (!arg) return value;
    const parts = arg.split(':').map((s) => s.trim());
    const toIndex = (s: string): number | undefined => (s === '' ? undefined : parseInt(s, 10));
    if (parts.length === 1) {
      const end = toIndex(parts[0]);
      return value.slice(0, Number.isFinite(end as number) ? end : undefined);
    }
    const start = toIndex(parts[0]);
    const end = toIndex(parts[1]);
    return value.slice(Number.isFinite(start as number) ? start : 0, Number.isFinite(end as number) ? end : undefined);
  }
};

export interface FilterExpr {
  name: string;
  arg?: string;
}

/** Parses a single pipe segment like `labellogic:2.5` into { name, arg }. */
export function parseFilterExpr(raw: string): FilterExpr | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const colonIdx = trimmed.indexOf(':');
  if (colonIdx === -1) return { name: trimmed.toLowerCase() };
  return { name: trimmed.slice(0, colonIdx).trim().toLowerCase(), arg: trimmed.slice(colonIdx + 1).trim() };
}

/** Applies a chain of filters (in order) to a value. Unknown filters pass the value through unchanged. */
export function applyFilters(value: string, filters: FilterExpr[], ctx: PipelineContext): string {
  return filters.reduce((acc, filter) => {
    const fn = FILTERS[filter.name];
    if (!fn) return acc;
    try {
      return fn(acc, filter.arg, ctx);
    } catch {
      return acc;
    }
  }, value ?? '');
}

export function isKnownFilter(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(FILTERS, name.toLowerCase());
}

export const AVAILABLE_FILTERS = Object.keys(FILTERS);
