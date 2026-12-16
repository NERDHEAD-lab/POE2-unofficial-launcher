import { describe, expect, it, vi } from "vitest";

import { KAKAO_PARTITION } from "../kakao/session";
import {
  parseTwitchRewards,
  readKakaoAccount,
  readTwitchRewards,
} from "../kakao/twitch-rewards";

const { fetchPage, fromPartition } = vi.hoisted(() => {
  const fetchPage = vi.fn<typeof fetch>();
  return { fetchPage, fromPartition: vi.fn(() => ({ fetch: fetchPage })) };
});
vi.mock("electron", () => ({ session: { fromPartition } }));

// 2026-12-12 카카오 보상 화면에서 확인한 제목, 줄바꿈, 표와 지급 행 구조.
// 실제 사용자 정보와 보상명·시각은 포함하지 않는다.
const account = "Player#1234";
const profile =
  '<div id="statusBar"><div class="statusItem loggedInStatus"><span class="profile-link"><a>Player#1234</a></span></div></div>';
const row =
  "<tr><td>번개 &amp; 불꽃</td><td>2026. 11. 17. 오후 1:02:03</td><td>&#10004;</td></tr>";
function page(rows: string) {
  return (
    "<html><body>" +
    profile +
    "<table>" +
    row +
    '</table><h1 class="topBar last layoutBoxTitle">Twitch 보상</h1>' +
    '<div class="layoutBoxContent"><p class="description"></p>' +
    "<h3>Twitch 포인트 아이템</h3><br><table><tbody>" +
    rows +
    "</tbody></table></div></body></html>"
  );
}

describe("Kakao Twitch rewards", () => {
  it("reads the active account from the existing Kakao home session without starting login", async () => {
    const headers = { "Content-Type": "text/html" };
    fetchPage.mockResolvedValueOnce(
      new Response("<html><body>로그인</body></html>", { headers }),
    );
    fetchPage.mockResolvedValueOnce(
      new Response("<html><body>" + profile + "</body></html>", { headers }),
    );
    const { signal } = new AbortController();
    expect(await readKakaoAccount(signal)).toBeNull();
    expect(await readKakaoAccount(signal)).toBe(account);
    expect(fetchPage).toHaveBeenLastCalledWith(
      "https://poe.kakaogames.com",
      expect.objectContaining({ redirect: "error", credentials: "include" }),
    );
  });

  it("visits only the Kakao reward URL with the game session and reads the signed-in account's completed grants", async () => {
    fetchPage.mockResolvedValueOnce(
      new Response(page(row), {
        headers: { "Content-Type": "text/html; charset=UTF-8" },
      }),
    );
    const { signal } = new AbortController();
    expect(await readTwitchRewards(account, signal)).toEqual([
      { name: "번개 & 불꽃", receivedAt: "2026-11-17T04:02:03.000Z" },
    ]);
    expect(fromPartition).toHaveBeenCalledWith(KAKAO_PARTITION);
    expect(fetchPage).toHaveBeenCalledWith(
      "https://poe.kakaogames.com/my-account/twitch",
      {
        signal,
        credentials: "include",
        cache: "no-store",
        redirect: "error",
      },
    );
  });

  it("distinguishes an explicit empty list from errors, stale identity, partial data and pending grants", async () => {
    const empty = page(
      "<tr><th>보상</th></tr><tr><td>수령한 포인트 아이템이 없습니다.</td></tr>",
    );
    expect(parseTwitchRewards(empty, account)).toEqual([]);
    expect(parseTwitchRewards(page(""), account)).toBeNull();
    expect(parseTwitchRewards(page(row), "Other#4567")).toBeNull();
    expect(
      parseTwitchRewards(page(row).replace(profile, ""), account),
    ).toBeNull();
    expect(parseTwitchRewards(page(row).slice(0, -10), account)).toBeNull();
    expect(
      parseTwitchRewards(page(row.replace("1:02:03", "99:99:99")), account),
    ).toBeNull();
    expect(
      parseTwitchRewards(page(row.replace("11. 17.", "2. 30.")), account),
    ).toBeNull();
    expect(
      parseTwitchRewards(
        page(row + row.replace("&#10004;", "대기 중")),
        account,
      ),
    ).toBeNull();
    for (const status of [401, 429, 503]) {
      fetchPage.mockResolvedValueOnce(
        new Response(empty, {
          status,
          headers: { "Content-Type": "text/html" },
        }),
      );
      expect(
        await readTwitchRewards(account, new AbortController().signal),
      ).toBeNull();
    }
  });
});
