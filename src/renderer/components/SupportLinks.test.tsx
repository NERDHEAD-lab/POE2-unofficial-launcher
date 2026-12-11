import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import SettingsModal from "./settings/SettingsModal";
import SupportLinks from "./SupportLinks";
import { GAME_TOOLS, SettingActionsContext } from "../settings/game-tools";
import { resolveQuickTools } from "../settings/quick-tools";
import { useRepairTool } from "../settings/useRepairTool";

import type { RemoteWebRootPayload } from "../../shared/types";

it("keeps the verified version visible without an installation and only opens repair for the verified path", async () => {
  const remote: RemoteWebRootPayload = {
    gameId: "POE2",
    serviceId: "GGG",
    installPath: "",
    source: "master-socket",
    status: "ok",
    version: "1.0.0.2",
    webRoot: "https://example.com/patch/1.0.0.2/",
    revision: 1,
    fetchedAt: 1,
    sourceTimestamp: null,
  };
  const installed = { ...remote, installPath: "D:\\Games\\PoE2" };
  const resolve = vi.fn().mockResolvedValue(installed);
  const open = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("electronAPI", {
    remoteVersion: { resolve },
    getConfig: vi.fn(async () => undefined),
    onConfigChange: () => () => {},
    isUACBypassEnabled: async () => false,
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const navigate = vi.fn();
  function Screen({
    version,
    unavailable,
  }: {
    version: RemoteWebRootPayload;
    unavailable: boolean;
  }) {
    const repair = useRepairTool(version, unavailable, true, open);
    const [destination, setDestination] = useState<string>(
      GAME_TOOLS.repair.id,
    );
    return (
      <>
        <SupportLinks
          repair={repair}
          tools={resolveQuickTools(undefined)}
          onEdit={() => {}}
          onOpenSetting={(id) => {
            navigate(id);
            setDestination(id);
          }}
        />
        <SettingActionsContext.Provider
          value={{ [GAME_TOOLS.repair.id]: repair }}
        >
          <SettingsModal
            isOpen
            initialSettingId={destination}
            onClose={() => {}}
          />
        </SettingActionsContext.Provider>
      </>
    );
  }
  const render = async (
    version: RemoteWebRootPayload,
    unavailable: boolean,
  ) => {
    await act(async () =>
      root.render(<Screen version={version} unavailable={unavailable} />),
    );
    const row = Array.from(
      container.querySelectorAll<HTMLElement>(".setting-item"),
    ).find((row) => row.textContent?.includes("실행 파일 강제 복구"))!;
    return {
      row,
      button: row.querySelector("button")!,
      shortcut:
        container.querySelectorAll<HTMLButtonElement>(".support-link")[3],
    };
  };
  try {
    const missing = await render(remote, true);
    expect(missing.row.textContent).toContain("1.0.0.2");
    expect(missing.shortcut.textContent).toContain("1.0.0.2");
    expect(missing.shortcut.disabled).toBe(true);
    expect(missing.button.disabled).toBe(true);
    missing.shortcut.click();
    missing.button.click();
    expect(navigate).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();

    const failed = await render(
      { ...installed, status: "unavailable", source: "gh-pages" },
      false,
    );
    expect(failed.row.textContent).toContain("서버 조회 불가");
    expect(failed.button.disabled).toBe(true);
    failed.button.click();
    expect(resolve).not.toHaveBeenCalled();

    const ready = await render(installed, false);
    expect(ready.row.textContent).toContain("1.0.0.2");
    const menu = container.querySelectorAll<HTMLButtonElement>(".support-link");
    for (const [shortcut, heading] of [
      ["이벤트 알림 관리", "이벤트 알림 관리"],
      ["게임 패치 예약", "게임 패치 예약"],
      ["커스텀 폰트 설정", "커스텀 폰트 관리"],
      ["실행 파일 강제 복구", "실행 파일 강제 복구"],
    ]) {
      const button = [...menu].find((candidate) =>
        candidate.textContent?.includes(shortcut),
      )!;
      await act(async () => button.click());
      await act(async () => {
        await new Promise((done) => setTimeout(done, 0));
      });
      expect(
        container.querySelector(".setting-item.highlighted .setting-label")
          ?.textContent,
      ).toContain(heading);
    }
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockResolvedValueOnce(remote);
    await act(async () => ready.button.click());
    expect(open).not.toHaveBeenCalled();
    await act(async () => ready.button.click());
    expect(open).toHaveBeenCalledWith(installed);

    open.mockClear();
    let finishLookup!: (result: RemoteWebRootPayload) => void;
    resolve.mockReturnValueOnce(
      new Promise<RemoteWebRootPayload>((done) => {
        finishLookup = done;
      }),
    );
    await act(async () => ready.button.click());
    await render(
      { ...installed, gameId: "POE1", serviceId: "Kakao Games" },
      false,
    );
    await act(async () => finishLookup(installed));
    expect(open).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
