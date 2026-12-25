import assert from "node:assert/strict";

import { app } from "electron";

import { NEWS_REFRESH_SOURCES } from "../../shared/news-config";

app.disableHardwareAcceleration();
async function checkBoard() {
  const source = NEWS_REFRESH_SOURCES[Number(process.argv.at(-1))];
  assert(source && app.commandLine.hasSwitch("user-data-dir"));
  await app.whenReady();
  assert.equal(
    app.getPath("userData"),
    app.commandLine.getSwitchValue("user-data-dir"),
  );
  const { newsService } = await import("../services/NewsService");
  const items = await newsService.fetchNewsList(
    source.game,
    source.service,
    source.category,
  );
  const board = newsService.getView(source.game, source.service).boards[
    source.category
  ];
  assert(!board.failed, "Live board refresh failed");
  assert(items.length > 0, "No live articles");
  if (source.game === "POE2")
    assert(
      items.every((item) => item.id.startsWith("community:")),
      "Unexpected forum fallback",
    );
  const first = items[0];
  assert(first.title && first.id && first.link.startsWith("https://"));
  const content = await newsService.fetchNewsContent(source, first.id);
  assert(
    content.length > 50 &&
      !content.includes("실패했습니다") &&
      !content.includes("내용을 불러올 수 없습니다"),
    "Could not read first article",
  );
}
void checkBoard().then(
  () => app.exit(0),
  (error) => {
    console.error(error);
    app.exit(1);
  },
);
