import { session } from "electron";
import { parse, type HTMLElement } from "node-html-parser";

import { KAKAO_ACCOUNT_VALIDATION_SELECTORS } from "./account-validation-dom";
import { KAKAO_PARTITION } from "./session";
import { BASE_URLS } from "../../shared/urls";

export interface TwitchReward {
  name: string;
  receivedAt: string;
}

const REWARDS_URL = BASE_URLS["Kakao Games"].POE1 + "/my-account/twitch";

function text(element: HTMLElement | null) {
  return element?.text.replace(/\s+/g, " ").trim() ?? "";
}

function grantTime(value: string) {
  const match =
    /^(\d{4})\.\s*(\d{1,2})\.\s*(\d{1,2})\.\s*(오전|오후)\s*(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(
      value,
    );
  if (!match) return null;
  const [, year, month, day, period, hour, minute, second] = match;
  if (
    +hour < 1 ||
    +hour > 12 ||
    +month < 1 ||
    +month > 12 ||
    +day < 1 ||
    +day > new Date(Date.UTC(+year, +month, 0)).getUTCDate()
  )
    return null;
  const hours = (+hour % 12) + (period === "오후" ? 12 : 0);
  return new Date(
    Date.UTC(+year, +month - 1, +day, hours - 9, +minute, +second),
  ).toISOString();
}

// 계정 상태는 기존 로그인 확인과 동일하게 판정한다. 내역은 표의 제목과
// 지급 행을 함께 확인하고, 한 행이라도 해석하지 못하면 기준을 갱신하지 않는다.
export function parseTwitchRewards(
  html: string,
  account: string,
): TwitchReward[] | null {
  if (!account || !/<\/html\s*>/i.test(html)) return null;
  const root = parse(html, {
    blockTextElements: { script: false, style: false },
  });
  const profile = root.querySelector(
    KAKAO_ACCOUNT_VALIDATION_SELECTORS.STATUS_NICKNAME,
  );
  if (text(profile) !== account) return null;

  // 카카오 Twitch 보상 화면은 제목과 표 사이에 줄바꿈을 둔다.
  const headings = root
    .querySelectorAll("div.layoutBoxContent > h3")
    .filter((heading) => text(heading) === "Twitch 포인트 아이템");
  if (headings.length !== 1) return null;
  let table = headings[0].nextElementSibling;
  while (table?.tagName === "BR") table = table.nextElementSibling;
  if (table?.tagName !== "TABLE") return null;

  const rewards: TwitchReward[] = [];
  const rows = table
    .getElementsByTagName("tr")
    .filter(
      (row) =>
        !row.children.length ||
        !row.children.every((cell) => cell.tagName === "TH"),
    );
  for (const row of rows) {
    const cells = row.children;
    if (
      cells.length === 1 &&
      /^(?:수령한 )?포인트 아이템이 없습니다\.?$/.test(text(cells[0])) &&
      rows.length === 1
    )
      return [];
    if (cells.length !== 3 || cells.some((cell) => cell.tagName !== "TD"))
      return null;
    const [name, date, status] = cells.map(text);
    const receivedAt = grantTime(date);
    if (!name || name.length > 200 || !receivedAt || status !== "✔")
      return null;
    rewards.push({ name, receivedAt });
  }
  return rewards.length ? rewards : null;
}

async function readHtml(url: string, signal: AbortSignal) {
  const response = await session.fromPartition(KAKAO_PARTITION).fetch(url, {
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (
    response.status !== 200 ||
    !response.headers.get("content-type")?.toLowerCase().startsWith("text/html")
  ) {
    await response.body?.cancel();
    return null;
  }
  return response.text();
}

// 게임 실행 중 로그인하면 설정의 계정 캐시를 거치지 않을 수 있다.
// 계정 확인 창을 열거나 로그인 버튼을 누르지 않고 현재 세션만 읽는다.
export async function readKakaoAccount(signal: AbortSignal) {
  const html = await readHtml(BASE_URLS["Kakao Games"].POE1, signal);
  if (signal.aborted || !html) return null;
  return (
    text(
      parse(html).querySelector(
        KAKAO_ACCOUNT_VALIDATION_SELECTORS.STATUS_NICKNAME,
      ),
    ) || null
  );
}

export async function readTwitchRewards(account: string, signal: AbortSignal) {
  const html = await readHtml(REWARDS_URL, signal);
  return signal.aborted || !html ? null : parseTwitchRewards(html, account);
}
