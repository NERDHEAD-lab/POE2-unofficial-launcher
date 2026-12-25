// @vitest-environment node
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { build } from "vite";
import { afterAll, beforeAll, describe, it } from "vitest";

import { NEWS_REFRESH_SOURCES } from "../../shared/news-config";

// Community lists need a real WebContentsView. Running the production service
// in an empty profile also prevents an old disk cache from passing a live test.
describe("NewsService Integration (Live)", () => {
  const electron = createRequire(import.meta.url)("electron") as string;
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "poe2-news-live-"));
    await build({
      configFile: false,
      publicDir: false,
      logLevel: "error",
      define: { __APP_AUTHOR_EMAIL__: JSON.stringify("test@example.com") },
      ssr: { noExternal: true, external: ["electron"] },
      build: {
        ssr: "src/main/tests/news-live-electron.ts",
        outDir: dir,
        rolldownOptions: { output: { entryFileNames: "live.mjs" } },
      },
    });
  }, 20_000);

  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  for (const [index, source] of NEWS_REFRESH_SOURCES.entries()) {
    if (source.game === "POE1" && source.category === "events") continue;
    it(`reads ${source.service} ${source.game} ${source.category} and the first article`, async () => {
      await promisify(execFile)(
        electron,
        [
          "--user-data-dir=" + join(dir, String(index)),
          join(dir, "live.mjs"),
          String(index),
        ],
        { windowsHide: true, timeout: 65_000 },
      );
    }, 70_000);
  }
});
