import { SUPPORT_URLS } from "../shared/urls";

import type { PackCatalog, PackDefinition } from "../shared/filter-packs";

const maxBytes = 128 * 1024;

function record(
  value: unknown,
  keys: string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).every((key) => keys.includes(key))
  );
}

function label(value: unknown, max: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.trim() === value &&
    [...value].length <= max &&
    ![...value].some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)
  );
}

function validGame(value: unknown): value is PackDefinition[] {
  if (!Array.isArray(value) || value.length > 32) return false;
  const ids = new Set<string>();
  const members = new Set<string>();
  for (const pack of value) {
    if (!record(pack, ["id", "name", "author", "filters"])) return false;
    const { id, name, author, filters } = pack;
    if (
      !label(id, 48) ||
      !/^[a-z0-9][a-z0-9-]*$/.test(id) ||
      ids.has(id) ||
      !label(name, 40) ||
      !label(author, 53) ||
      !/^[^#\s]{1,48}#[0-9]{4}$/u.test(author) ||
      !Array.isArray(filters) ||
      !filters.length ||
      filters.length > 32
    )
      return false;
    ids.add(id);
    for (const filter of filters) {
      if (!label(filter, 128)) return false;
      const key = author + "\n" + filter;
      if (members.has(key)) return false;
      members.add(key);
    }
  }
  return true;
}

export function parsePackCatalog(input: unknown): PackCatalog | undefined {
  if (
    !record(input, ["$schema", "schemaVersion", "poe1", "poe2"]) ||
    (input.$schema !== undefined &&
      input.$schema !== "./filter-packs.schema.json") ||
    input.schemaVersion !== 1 ||
    !validGame(input.poe1) ||
    !validGame(input.poe2)
  )
    return;
  return { schemaVersion: 1, poe1: input.poe1, poe2: input.poe2 };
}

// Public metadata only. Never use the authenticated Kakao session or follow a redirect.
export async function fetchPackCatalog(): Promise<PackCatalog | undefined> {
  const controller = new AbortController();
  try {
    const response = await fetch(
      SUPPORT_URLS.FILTER_PACKS_JSON + "?t=" + Date.now(),
      {
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      },
    );
    if (!response.ok || !response.body) return;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) return;
      chunks.push(value);
    }
    return parsePackCatalog(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    // An unavailable feed must not hide the last good packs or the official filters.
    return;
  } finally {
    controller.abort();
  }
}
