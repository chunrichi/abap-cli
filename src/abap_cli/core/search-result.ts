/**
 * ADT search responses are parsed from XML/JSON where an attribute can be
 * missing or arrive with a non-string type (number, array, object). Normalize
 * scalars to strings and treat anything else as empty so consumers never call
 * string methods on a non-string value or emit non-string fields.
 */
export function asSearchString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}
