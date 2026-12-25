/* global fetch, AbortSignal, Buffer, process, URL, console */
import {
  readFile,
  writeFile,
  rename,
  mkdir,
  appendFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import defaultGameRules from "./game-rules.json" with { type: "json" };
import {
  communityUrl,
  discoverCommunity,
  readCommunity,
} from "./community.mjs";
import {
  allDrops,
  splitDrops,
  communitySource,
  parsePromotionFeed,
} from "./contract.mjs";
import { collectStashSales, collectionSummary } from "./stash-sales.mjs";
import {
  canonicalSource,
  parseArticle,
  parseCommunityArticle,
  parseForum,
  parseRss,
  mergePromotions,
  compileGameRules,
} from "./collector.mjs";

export async function fetchOfficial(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "PoE-Unofficial-Launcher-Promotions/1.0 (+https://github.com/NERDHEAD-lab/POE2-unofficial-launcher)",
      Accept: "application/json, text/html, application/rss+xml",
    },
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 2 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("Response too large");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function collect({
  previous = null,
  overrides,
  gameRules = defaultGameRules,
  fetchText = fetchOfficial,
  pause = () => delay(500),
  now,
  clock = now ? () => now : () => new Date(),
}) {
  now ??= clock();
  const rules = compileGameRules(gameRules);
  if (previous) previous = parsePromotionFeed(previous);
  // Input corruption still fails before writing. Source failures are independent.
  const fallback = mergePromotions(previous, [], overrides, now);
  let drops;
  try {
    drops = await collectDrops({
      previous,
      overrides,
      fetchText,
      pause,
      now,
      rules,
    });
  } catch (error) {
    drops = {
      feed: fallback,
      warnings: [`Drops collection unavailable: ${error.message}`],
    };
  }
  const shop = await collectStashSales({
    previous: previous?.stashSales,
    fetchText,
    pause,
    clock,
  });
  const completedAt = clock();
  const feed = parsePromotionFeed({
    schemaVersion: 1,
    generatedAt: completedAt.toISOString(),
    ...splitDrops(
      allDrops(drops.feed).filter(
        (event) => Date.parse(event.endsAt) > completedAt.getTime(),
      ),
    ),
    stashSales: shop.stashSales,
  });
  const warnings = [...drops.warnings, ...shop.warnings];
  return {
    feed,
    warnings,
    summary: collectionSummary(feed, shop.reports, warnings),
  };
}

async function collectDrops({
  previous,
  overrides,
  fetchText,
  pause,
  now,
  rules,
}) {
  const prior = previous
    ? allDrops(previous).filter((event) => event.kind === "twitch-drops")
    : [];
  // Validate controls before requests. Disabled official IDs retain their source
  // as a candidate even after the published feed no longer contains the event.
  mergePromotions(previous, [], overrides, now);
  const disabledSources = new Set(
    overrides.disabledIds.flatMap((id) => {
      const post = /^ggg-community-([1-9]\d*)-/.exec(id);
      if (post) return [communityUrl(post[1])];
      const match = /^ggg-(\d+)-/.exec(id);
      return match
        ? [`https://www.pathofexile.com/forum/view-thread/${match[1]}`]
        : [];
    }),
  );
  const candidates = new Map();
  const discover = (items) => {
    for (const item of items)
      candidates.set(item.url, { ...candidates.get(item.url), ...item });
  };
  // The two announcement sites can fail independently. Keep the same bounded
  // retry window on every run, including after partial successes.
  const warnings = [];
  const pages = 3;
  try {
    discover(parseRss(await fetchText("https://www.pathofexile.com/news/rss")));
    for (let page = 1; page <= pages; page++) {
      await pause();
      discover(
        parseForum(
          await fetchText(
            `https://www.pathofexile.com/forum/view-forum/news${page === 1 ? "" : `/page/${page}`}`,
          ),
        ),
      );
    }
  } catch (error) {
    warnings.push("GGG forum: " + error.message);
  }
  try {
    await discoverCommunity(fetchText, pause, discover, pages);
  } catch (error) {
    warnings.push("PoE 2 community: " + error.message);
  }
  for (const event of prior) {
    if (Date.parse(event.endsAt) > now.getTime()) {
      const url = canonicalSource(event.sourceUrl);
      if (!candidates.has(url)) candidates.set(url, { url });
    }
  }
  for (const url of disabledSources)
    if (!candidates.has(url)) candidates.set(url, { url });
  if (candidates.size > 60) throw new Error("Unexpected candidate volume");
  const parsed = [];
  const successfulSources = [];
  for (const item of candidates.values()) {
    const known = prior.filter(
      (event) => canonicalSource(event.sourceUrl) === item.url,
    );
    if (
      !disabledSources.has(item.url) &&
      known.length &&
      known.every((event) => Date.parse(event.endsAt) <= now.getTime())
    )
      continue;
    await pause();
    try {
      parsed.push(
        ...(communitySource.test(item.url)
          ? parseCommunityArticle(
              await readCommunity(item.url, fetchText),
              item.url,
              rules,
            )
          : parseArticle(
              await fetchText(`${item.url}/filter-account-type/staff`),
              item.url,
              item.publishedAt,
              rules,
            )),
      );
      successfulSources.push(item.url);
    } catch (error) {
      if (disabledSources.has(item.url))
        throw new Error(
          `Cannot validate disabled source ${item.url}: ${error.message}`,
        );
      // A failed candidate keeps its last validated events; other sources may advance.
      warnings.push(`${item.url}: ${error.message}`);
    }
  }
  if (warnings.length && !successfulSources.length && !prior.length)
    throw new Error(`No validated promotions: ${warnings.join("; ")}`);
  return {
    feed: mergePromotions(previous, parsed, overrides, now, successfulSources),
    warnings,
  };
}

async function readJson(path, optional = false) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (optional && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function collectToFile({
  output,
  previousPath = output,
  gameRulesPath = new URL("./game-rules.json", import.meta.url),
  ...options
}) {
  const previous = await readJson(previousPath, true);
  const overrides = await readJson(
    new URL("./overrides.json", import.meta.url),
  );
  const gameRules = await readJson(gameRulesPath);
  const result = await collect({ ...options, previous, overrides, gameRules });
  await mkdir(dirname(output), { recursive: true });
  const temporary = `${output}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(result.feed, null, 2)}\n`);
  await rename(temporary, output);
  return result;
}

async function main() {
  const args = process.argv.slice(2);
  const option = (key) => args[args.indexOf(key) + 1];
  if (
    !args.includes("--output") ||
    ![2, 4].includes(args.length) ||
    args.some((value, index) =>
      index % 2 === 0
        ? !["--output", "--previous"].includes(value)
        : value.startsWith("--"),
    ) ||
    new Set(args.filter((_, index) => index % 2 === 0)).size !== args.length / 2
  )
    throw new Error(
      "Usage: node scripts/promotions/collect.mjs --output <promotions.json> [--previous <promotions.json>]",
    );
  const output = resolve(option("--output"));
  const { feed, warnings, summary } = await collectToFile({
    output,
    previousPath: args.includes("--previous")
      ? resolve(option("--previous"))
      : output,
  });
  console.log(`Validated ${allDrops(feed).length} events -> ${output}`);
  console.log(summary);
  if (process.env.GITHUB_STEP_SUMMARY)
    await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
  for (const warning of warnings) console.warn(warning);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
