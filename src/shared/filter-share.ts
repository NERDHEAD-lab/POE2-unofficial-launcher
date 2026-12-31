// The public URL already contains a compact, case-sensitive identifier.
// F uses fixed eight-character IDs. V keeps other lengths unambiguous.
const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const maxFilters = 256;
const maxLength = 8192;

// Typo detection only. The official site determines identity and game.
function check(text: string) {
  let value = 0;
  for (const c of text) value = (value * 31 + c.charCodeAt(0)) & 4095;
  return alphabet[value >> 6] + alphabet[value & 63];
}

export function validFilterId(id: string) {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

export function encodeFilterShare(values: string[]): string | undefined {
  const ids = [...new Set(values)].sort();
  if (!ids.length || ids.length > maxFilters || !ids.every(validFilterId))
    return;
  const text = ids.every((id) => id.length === 8)
    ? "F" + ids.join("")
    : "V" + ids.join(".");
  if (text.length + 2 > maxLength) return;
  return text + check(text);
}

export function decodeFilterShare(code: unknown): string[] | undefined {
  if (typeof code !== "string" || code.length > maxLength * 2) return;
  const clean = code.replace(/\s/g, "");
  if (clean.length < 4 || clean.length > maxLength) return;
  const text = clean.slice(0, -2);
  if (check(text) !== clean.slice(-2)) return;
  const raw = text.slice(1);
  let ids: string[];
  if (text[0] === "F" && raw.length % 8 === 0) ids = raw.match(/.{8}/g) ?? [];
  else if (text[0] === "V") ids = raw.split(".");
  else return;
  if (!ids.length || ids.length > maxFilters || !ids.every(validFilterId))
    return;
  return [...new Set(ids)];
}
