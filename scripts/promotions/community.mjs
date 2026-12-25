import { communitySource, isUtcInstant } from "./contract.mjs";

const endpoint = "https://pathofexile2.com/internal-api/community/posts";
export const communityUrl = (id) =>
  "https://pathofexile2.com/en/community/post/" + id;

function isAnnouncement(post) {
  return (
    post?.identityTheme === "staff" &&
    post.type === "announcement" &&
    post.locale === "en_US" &&
    Number.isSafeInteger(post.id) &&
    post.id > 0 &&
    post.tags?.some((tag) => tag.id === "announcement")
  );
}

function plain(node) {
  if (node.type === "text") return node.text;
  if (node.type === "hardBreak") return "\n";
  return (node.content ?? [])
    .map(plain)
    .join(["paragraph", "heading"].includes(node.type) ? "" : "\n");
}

export async function discoverCommunity(fetchText, pause, discover, pages) {
  let offset = 0;
  for (let page = 0; page < pages; page++) {
    await pause();
    const url = new URL(endpoint);
    url.search = new URLSearchParams({
      limit: "20",
      offset: String(offset),
      sort: "new",
      "tags[]": "announcement",
    });
    const { data, meta } = JSON.parse(await fetchText(url.href));
    const pagination = meta?.pagination;
    if (
      !Array.isArray(data) ||
      data.length > 20 ||
      !Number.isSafeInteger(pagination?.total) ||
      pagination.total < 0 ||
      pagination.count !== data.length ||
      (!data.length && offset < pagination.total)
    )
      throw new Error("Invalid PoE 2 announcements page");
    for (const post of data) {
      if (!isAnnouncement(post)) continue;
      const body = post.content ? plain(post.content) : "";
      const named = /\btwitch\s+drops?\b/i;
      // Roundups often just link to the campaign without providing a schedule.
      if (
        named.test(post.title) ||
        (named.test([post.leadIn, body].join("\n")) &&
          /(?:start(?:\s+time)?\s*:|drops?\s+will\s+be)/i.test(body))
      )
        discover([{ url: communityUrl(post.id) }]);
    }
    offset += data.length;
    if (offset >= pagination.total) break;
  }
}

// Rich text carries instants in both ISO and HTTP-date form. Reject implicit
// local time and calendar rollover, including on runners in a different zone.
function instant(value) {
  if (typeof value === "string") {
    const utc = value.replace(/\+00:00$/, "Z");
    if (isUtcInstant(utc)) return new Date(utc).toISOString();
    const date = new Date(value);
    if (Number.isFinite(date.getTime()) && date.toUTCString() === value)
      return date.toISOString();
  }
  throw new Error("Invalid community timestamp");
}

// Labels may share a line, or be separated by hard breaks or entire paragraphs.
export function communityRanges(chunk) {
  const fields = chunk.split(/\b(start|end)(?:\s+time)?\s*:\s*/i);
  const ranges = [];
  for (let i = 1; i < fields.length; i += 4) {
    if (!/^start$/i.test(fields[i]) || !/^end$/i.test(fields[i + 2]))
      throw new Error("Incomplete Twitch date range");
    ranges.push([fields[i + 1].split("\n")[0], fields[i + 3].split("\n")[0]]);
  }
  return ranges;
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// Emit only the small subset of markup understood by the forum parser.
function markup(node) {
  switch (node.type) {
    case "text": {
      const value = escapeHtml(node.text);
      const href = node.marks?.find((mark) => mark.type === "link")?.attrs
        ?.href;
      return typeof href === "string"
        ? '<a href="' + escapeHtml(href) + '">' + value + "</a>"
        : value;
    }
    case "datetime":
      return " " + instant(node.attrs?.date) + " ";
    case "hardBreak":
      return "<br>";
    case "heading": {
      const level = node.attrs?.level;
      const tag =
        Number.isInteger(level) && level >= 1 && level <= 6
          ? "h" + level
          : "h2";
      return (
        "<" + tag + ">" + escapeHtml(plain(node).trim()) + "</" + tag + ">"
      );
    }
    case "doc":
    case "paragraph":
    case "bulletList":
    case "orderedList":
    case "listItem":
      return node.content?.map(markup).join("") + "<br>";
    default:
      return "";
  }
}

export async function readCommunity(url, fetchText) {
  const id = communitySource.exec(url)?.[1];
  if (!id) throw new Error("Invalid PoE 2 source");
  const { data: post } = JSON.parse(await fetchText(endpoint + "/" + id));
  if (
    !isAnnouncement(post) ||
    String(post.id) !== id ||
    typeof post.title !== "string" ||
    post.content?.type !== "doc" ||
    !Array.isArray(post.content.content)
  )
    throw new Error("Official PoE 2 announcement not found");
  return {
    title: post.title,
    leadIn: typeof post.leadIn === "string" ? post.leadIn : "",
    html: markup(post.content),
    publishedAt: instant(post.createTime),
  };
}

// Carry the viewing evidence only into that heading's descendants. A sibling
// campaign must establish its own context, even in the same announcement.
export function* communitySections(chunks, article) {
  const ancestors = [];
  const intro = [article.title, article.leadIn].join("\n");
  const preamble = /^\s*@@[1-6]:/.test(chunks[0]) ? "" : chunks[0];
  const articleDrops = /\btwitch\s+drops?\b/i.test(intro + "\n" + preamble);
  for (const chunk of chunks) {
    const header = /^\s*@@([1-6]):([^\n]+)/.exec(chunk);
    const level = header ? Number(header[1]) : 0;
    ancestors.length = level;
    const heading = header ? header[2] : article.title;
    const parent = ancestors.filter(Boolean).at(-1);
    const paid =
      /\b(?:subscribe|subscriptions?|gift(?:ing)?\s+subs?|purchas(?:e|ing)|discord|quests?)\b/i.test(
        chunk.replace(
          /\bno\s+(?:paid\s+)?(?:subscription|purchase)\s+(?:(?:is|will be)\s+)?(?:required|necessary)\b/gi,
          "",
        ),
      );
    const evidence = header ? chunk : intro + "\n" + chunk;
    const unavailable =
      /\b(?:no|without)\s+(?:twitch\s+)?drops?\b/i.test(evidence) ||
      /\bdrops?\s+(?:(?:are|is|will be)\s+)?(?:disabled|unavailable|cancelled|canceled)\b/i.test(
        evidence,
      ) ||
      /\bdrops?\s+(?:(?:will not|won['’]t)\s+be|(?:(?:are|is)\s+)?not|aren['’]t)\s+(?:available|enabled)\b/i.test(
        evidence,
      );
    const excluded =
      unavailable ||
      parent?.excluded ||
      paid ||
      /\b(?:support[ -]a[ -]streamer|faqs?|frequently asked questions)\b/i.test(
        heading,
      );
    // "Watch" alone in an unrelated sibling is only a broadcast invitation.
    const viewing =
      /\b(?:twitch\s+drops?|drops?\s+(?:enabled|will\s+be))\b/i.test(
        evidence,
      ) ||
      (articleDrops &&
        /\b(?:watch(?:ing|ed)?|tune\s+in)\b/i.test(evidence) &&
        /\b(?:rewards?|earn|unlock|watch\s+time|(?:for|after)\s+\d+\s+(?:minutes?|hours?))\b/i.test(
          evidence,
        ));
    const context = [parent?.context, chunk].filter(Boolean).join("\n");
    if (header)
      ancestors[level] = {
        excluded,
        context,
        viewing: viewing || parent?.viewing,
      };
    if (excluded || !(viewing || parent?.viewing)) continue;
    yield { heading, chunk, context };
  }
}
