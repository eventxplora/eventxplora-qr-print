/**
 * Substitutes `{{field_id | filter1 | filter2:arg}}` tokens inside an XPML/TSPL
 * template with dynamic field values, running each value through the
 * text-pipeline filter chain (see ./text-pipeline).
 */

import { applyFilters, isKnownFilter, parseFilterExpr, type PipelineContext } from './text-pipeline';

const TOKEN_RE = /\{\{\s*([^}|]+?)\s*((?:\|[^}]*)?)\}\}/g;

export interface CompileResult {
  output: string;
  /** Field ids referenced in the template but missing from `values`. */
  missingFields: string[];
  /** Field ids referenced in the template, in first-seen order. */
  referencedFields: string[];
  /** Filter names used in the template that aren't registered — they pass their input through unchanged. */
  unknownFilters: string[];
}

/** Returns the unique field ids referenced by `{{...}}` tokens, in first-seen order. */
export function extractFieldIds(template: string): string[] {
  const seen: string[] = [];
  const seenSet = new Set<string>();
  for (const match of template.matchAll(TOKEN_RE)) {
    const id = match[1].trim();
    if (id && !seenSet.has(id)) {
      seenSet.add(id);
      seen.push(id);
    }
  }
  return seen;
}

/**
 * Built-in field ids always available in a template, regardless of user-defined fields —
 * e.g. `{{LABEL_WIDTH_DOTS}}` for a `BLOCK` command's width, so it centers across the
 * label's actual printable width (from the template's own `SIZE` line) instead of a
 * value hardcoded per template.
 */
function builtinValues(ctx: PipelineContext): Record<string, string> {
  return { LABEL_WIDTH_DOTS: String(ctx.labelWidthDots) };
}

/**
 * Compiles a template by replacing every `{{field_id | filters...}}` token with
 * the corresponding value from `values` (or a built-in, see `builtinValues`), piped
 * through its filter chain. A field referenced but absent from both resolves to an
 * empty string and is reported in `missingFields` so the UI can warn about it.
 */
export function compileTemplate(template: string, values: Record<string, string>, ctx: PipelineContext): CompileResult {
  const referencedFields: string[] = [];
  const referencedSet = new Set<string>();
  const missingSet = new Set<string>();
  const unknownFilterSet = new Set<string>();
  const builtins = builtinValues(ctx);

  const output = template.replace(TOKEN_RE, (_match, rawId: string, rawFilters: string) => {
    const id = rawId.trim();
    if (!referencedSet.has(id)) {
      referencedSet.add(id);
      referencedFields.push(id);
    }
    const hasField = Object.prototype.hasOwnProperty.call(values, id);
    const hasBuiltin = Object.prototype.hasOwnProperty.call(builtins, id);
    if (!hasField && !hasBuiltin) missingSet.add(id);
    const raw = hasField ? values[id] ?? '' : hasBuiltin ? builtins[id] : '';

    const filters = rawFilters
      .split('|')
      .slice(1) // first split segment is empty (string starts with '|') when filters exist
      .map(parseFilterExpr)
      .filter((f): f is NonNullable<typeof f> => f !== null);

    for (const f of filters) {
      if (!isKnownFilter(f.name)) unknownFilterSet.add(f.name);
    }

    return applyFilters(raw, filters, ctx);
  });

  return { output, missingFields: Array.from(missingSet), referencedFields, unknownFilters: Array.from(unknownFilterSet) };
}
