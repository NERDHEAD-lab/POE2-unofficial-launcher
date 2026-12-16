import { lookup } from "node:dns/promises";
import { get } from "node:https";
import { BlockList } from "node:net";

import { parse } from "node-html-parser";

import { webUrl, type ShortcutCheck } from "../../shared/web-shortcuts";

// No launcher cookies or browser session. Pin each connection to a checked
// address, including the destination of each redirect and icon reference.
const excluded = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  excluded.addSubnet(address, bits);

type Resource = { url: URL; bytes: Buffer; type: string };
const maxBytes = 384 * 1024;

async function read(
  start: URL,
  signal: AbortSignal,
  redirects = 3,
): Promise<Resource> {
  const href = webUrl(start.href);
  if (!href || start.port || signal.aborted)
    throw new Error("Unsupported site");
  const { address } = await lookup(start.hostname, { family: 4 });
  if (signal.aborted || excluded.check(address))
    throw new Error("Non-public site");
  return new Promise((resolve, reject) => {
    const req = get(
      href,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_name, _options, done) => done(null, address, 4),
        headers: {
          "User-Agent": "POE2-Unofficial-Launcher/1.0 (website icon lookup)",
          "Accept-Encoding": "identity",
        },
      },
      (res) => {
        res.on("error", reject);
        const code = res.statusCode ?? 0;
        const location = res.headers.location;
        if (location && code >= 300 && code < 400 && redirects > 0) {
          res.destroy();
          try {
            resolve(read(new URL(location, start), signal, redirects - 1));
          } catch (error) {
            reject(error);
          }
          return;
        }
        if (code < 200 || code >= 300) {
          res.destroy();
          reject(new Error("Site unavailable"));
          return;
        }
        const type = res.headers["content-type"]?.split(";")[0] ?? "";
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () =>
          resolve({ url: start, type, bytes: Buffer.concat(chunks) });
        res.on("data", (chunk: Buffer) => {
          chunks.push(chunk.subarray(0, maxBytes - size));
          size += chunk.length;
          if (size >= maxBytes) {
            finish();
            res.destroy();
          }
        });
        res.on("end", finish);
      },
    );
    req.on("error", reject);
  });
}

export function iconLinks(page: Resource) {
  const html = page.bytes.toString("utf8").split(/<\/head\s*>/i, 1)[0];
  const links = parse(html)
    .querySelectorAll("link[href]")
    .filter((link) =>
      /(?:^|\s)(?:icon|apple-touch-icon)(?:\s|$)/i.test(
        link.getAttribute("rel") ?? "",
      ),
    );
  const candidates = new Set<string>();
  for (const link of links) {
    try {
      const href = webUrl(new URL(link.getAttribute("href")!, page.url).href);
      if (href) candidates.add(href);
    } catch {
      continue;
    }
    if (candidates.size === 3) break;
  }
  candidates.add(new URL("/favicon.ico", page.url).href);
  return [...candidates];
}

function imageData({ bytes, type }: Resource) {
  if (!bytes.length || bytes.length >= maxBytes) return;
  const signature = bytes.subarray(0, 4).toString("hex");
  const mime =
    signature === "89504e47"
      ? "png"
      : signature === "00000100"
        ? "x-icon"
        : signature.startsWith("ffd8ff")
          ? "jpeg"
          : signature === "47494638"
            ? "gif"
            : type === "image/svg+xml"
              ? "svg+xml"
              : type === "image/webp"
                ? "webp"
                : undefined;
  if (mime) return "data:image/" + mime + ";base64," + bytes.toString("base64");
}

async function probe(url: URL, signal: AbortSignal): Promise<ShortcutCheck> {
  const page = await read(url, signal).catch(() => undefined);
  const links = page ? iconLinks(page) : [new URL("/favicon.ico", url).href];
  for (const candidate of links) {
    if (signal.aborted) break;
    const icon = await read(new URL(candidate), signal)
      .then(imageData)
      .catch(() => undefined);
    if (icon) return { reached: !!page, icon };
  }
  return { reached: !!page };
}

export async function checkShortcutSite(raw: unknown): Promise<ShortcutCheck> {
  const url = webUrl(raw);
  if (!url) return { reached: false };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await Promise.race([
      probe(new URL(url), controller.signal),
      new Promise<ShortcutCheck>((resolve) =>
        controller.signal.addEventListener(
          "abort",
          () => resolve({ reached: false }),
          { once: true },
        ),
      ),
    ]);
  } catch {
    return { reached: false };
  } finally {
    clearTimeout(timer);
  }
}
