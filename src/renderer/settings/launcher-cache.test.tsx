import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import SettingsModal from "../components/settings/SettingsModal";

it("requires confirmation, waits for all caches and remeasures after a partial failure", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const pending = Promise.withResolvers<boolean>();
  const clear = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const remove = vi
    .fn()
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(true);
  const size = vi.fn().mockResolvedValue(500_000);
  vi.stubGlobal("electronAPI", {
    getConfig: async () => false,
    onConfigChange: () => () => {},
    sendDebugLog: vi.fn(),
    getLauncherCacheSize: size,
    clearLauncherCache: clear,
  });
  vi.stubGlobal("caches", {
    has: vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false),
    open: async () => ({
      matchAll: async () => [{ blob: async () => ({ size: 750_000 }) }],
    }),
    delete: remove,
  });
  const button = (selector: string) =>
    host.querySelector<HTMLButtonElement>(selector)!;
  const click = (selector: string) => act(async () => button(selector).click());
  try {
    await act(async () =>
      root.render(
        <SettingsModal
          isOpen
          initialSettingId="page:advanced"
          onClose={() => {}}
        />,
      ),
    );
    expect(host.textContent).toContain("1.3 MB");
    await click(".setting-btn");
    await click(".btn-confirm-secondary");
    expect(clear).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
    await click(".setting-btn");
    await click(".btn-confirm-primary");
    expect(button(".setting-btn").disabled).toBe(true);
    expect(remove).toHaveBeenCalledWith("launcher-background-v1");
    await act(async () => pending.resolve(true));
    expect(host.textContent).toContain("일부 캐시를 삭제하지 못했습니다.");
    expect(host.textContent).toContain("500.0 KB");
    size.mockResolvedValueOnce(0);
    await click(".setting-btn");
    await click(".btn-confirm-primary");
    expect(host.textContent).toContain("캐시를 삭제했습니다.");
    expect(host.textContent).toContain("0 B");
    expect(clear).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
