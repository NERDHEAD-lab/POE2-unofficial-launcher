import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { CONFIG_METADATA, DEFAULT_CONFIG } from "../../shared/config";
import SettingsModal from "../components/settings/SettingsModal";

it("saves the GPU preference and only asks to restart for a pending change", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const config: Record<string, unknown> = { ...DEFAULT_CONFIG };
  const close = vi.fn();
  const relaunch = vi.fn();
  const save = vi.fn(async (key: string, value: unknown) => {
    config[key] = value;
  });
  vi.stubGlobal("electronAPI", {
    getConfig: async (key: string) => config[key],
    setConfig: save,
    onConfigChange: () => () => {},
    sendDebugLog: vi.fn(),
    relaunchApp: relaunch,
  });
  const render = async (isOpen: boolean) => {
    await act(async () => {
      root.render(
        <SettingsModal
          isOpen={isOpen}
          onClose={close}
          initialSettingId="page:Display"
        />,
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
  };
  const toggle = () =>
    host.querySelector<HTMLInputElement>(
      'input[aria-label="하드웨어 가속 사용"]',
    )!;
  const click = async (target: string | HTMLElement) => {
    await act(async () => {
      (typeof target === "string"
        ? host.querySelector<HTMLElement>(target)!
        : target
      ).click();
    });
  };
  const reopen = async () => {
    await render(false);
    await render(true);
  };
  const saveSlowly = async (closeTarget: string) => {
    let finish!: () => void;
    save.mockImplementationOnce(
      (key, value) =>
        new Promise<void>((resolve) => {
          finish = () => {
            config[key] = value;
            resolve();
          };
        }),
    );
    await click(toggle());
    expect(toggle().disabled).toBe(true);
    await click(closeTarget);
    expect(close).not.toHaveBeenCalled();
    expect(host.querySelector(".confirm-btn")).toBeNull();
    await act(async () => finish());
  };
  try {
    expect(CONFIG_METADATA.HARDWARE_ACCELERATION.key).toBe(
      "hardwareAcceleration",
    );
    expect(DEFAULT_CONFIG.hardwareAcceleration).toBe(true);
    await render(true);
    expect(toggle().checked).toBe(true);
    expect(save).not.toHaveBeenCalled();
    await saveSlowly(".settings-close-btn-inline");
    expect(save).toHaveBeenLastCalledWith("hardwareAcceleration", false);
    expect(toggle().checked).toBe(false);
    expect(host.querySelector(".restart-notice")).toBeTruthy();
    await saveSlowly(".settings-overlay");
    expect(host.querySelector(".restart-notice")).toBeNull();
    await click(".settings-close-btn-inline");
    expect(close).toHaveBeenCalledOnce();
    await reopen();
    await click(toggle());
    await click(".settings-close-btn-inline");
    expect(host.textContent).toContain("지금 재시작");
    await click(".confirm-btn.cancel");
    expect(relaunch).not.toHaveBeenCalled();
    await render(false);
    await render(true);
    expect(toggle().checked).toBe(false);
    await click(".settings-close-btn-inline");
    expect(close).toHaveBeenCalledTimes(3);
    await reopen();
    expect(host.querySelector(".confirm-btn")).toBeNull();
    await click(toggle());
    expect(host.querySelector(".restart-notice")).toBeNull();
    save.mockRejectedValueOnce(new Error("write failed"));
    await click(toggle());
    expect(toggle().checked).toBe(true);
    expect(host.querySelector(".restart-notice")).toBeNull();
    await click(toggle());
    await click(".settings-close-btn-inline");
    await click(".confirm-btn.primary");
    expect(relaunch).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
