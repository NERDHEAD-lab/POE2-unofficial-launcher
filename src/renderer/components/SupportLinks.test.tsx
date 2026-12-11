import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import SupportLinks from "./SupportLinks";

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
  vi.stubGlobal("electronAPI", { remoteVersion: { resolve } });
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (
    version: RemoteWebRootPayload,
    unavailable: boolean,
  ) => {
    await act(async () =>
      root.render(
        <SupportLinks
          repairVersion={version}
          installationUnavailable={unavailable}
          onForcedRepairRequest={open}
        />,
      ),
    );
    const item = Array.from(
      container.querySelectorAll<HTMLElement>(".support-link"),
    ).find((link) => link.textContent?.includes("실행 파일 강제 복구"));
    return item!;
  };
  try {
    const missing = await render(remote, true);
    expect(missing.textContent).toContain("1.0.0.2");
    expect(missing.getAttribute("aria-disabled")).toBe("true");
    missing.click();
    expect(resolve).not.toHaveBeenCalled();

    const failed = await render(
      { ...installed, status: "unavailable", source: "gh-pages" },
      false,
    );
    expect(failed.textContent).toContain("서버 조회 불가");
    failed.click();
    expect(resolve).not.toHaveBeenCalled();

    const ready = await render(installed, false);
    expect(ready.textContent).toContain("1.0.0.2");
    resolve.mockResolvedValueOnce(remote);
    await act(async () => ready.click());
    expect(open).not.toHaveBeenCalled();
    await act(async () => ready.click());
    expect(open).toHaveBeenCalledWith(installed);

    open.mockClear();
    let finishLookup!: (result: RemoteWebRootPayload) => void;
    resolve.mockReturnValueOnce(
      new Promise<RemoteWebRootPayload>((done) => {
        finishLookup = done;
      }),
    );
    ready.click();
    await render(
      { ...installed, gameId: "POE1", serviceId: "Kakao Games" },
      false,
    );
    await act(async () => finishLookup(installed));
    expect(open).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
