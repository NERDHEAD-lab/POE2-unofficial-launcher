import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import ServiceChannelSelector from "./ServiceChannelSelector";

import type { GameStatusState } from "../../shared/types";

const path = "D:\\Games\\Path of Exile 2";
const installed: GameStatusState = {
  serviceId: "Kakao Games",
  gameId: "POE2",
  status: "idle",
  installPathHealth: {
    installationStatus: "installed",
    verifiedPath: path,
    checkedAt: 1,
  },
};
const valid = { verification: "valid", path };
const missing = { verification: "missing", path: "C:\\Old" };
const diagnose = vi.fn();
const openPath = vi.fn();
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("electronAPI", {
    getGameInstallPathDiagnostics: diagnose,
    openPath,
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

function render(status: GameStatusState) {
  act(() =>
    root.render(
      <ServiceChannelSelector
        gameStatus={status}
        onChannelChange={vi.fn()}
        onSettingsClick={vi.fn()}
      />,
    ),
  );
  return host.querySelector<HTMLButtonElement>(
    'button[aria-label="설치 폴더 열기"]',
  )!;
}

it("keeps the folder disabled until the selected installation is verified", () => {
  for (const state of [
    { installPathHealth: undefined },
    { status: "uninstalled" },
    { status: "install_check_blocked" },
    {
      status: "running",
      installPathHealth: { installationStatus: "unknown", checkedAt: 2 },
    },
  ] as const) {
    const button = render({ ...installed, ...state });
    expect(button.disabled).toBe(true);
    button.click();
  }
  expect(diagnose).not.toHaveBeenCalled();
  expect(openPath).not.toHaveBeenCalled();
});

it("checks only on click, opens the verified fallback once and handles Explorer failure", async () => {
  diagnose.mockResolvedValue({ config: missing, registry: valid });
  openPath.mockResolvedValueOnce("Could not open").mockResolvedValueOnce("");
  const button = render(installed);
  expect(host.textContent).toContain(path);
  expect(diagnose).not.toHaveBeenCalled();
  await act(async () => button.click());
  expect(diagnose).toHaveBeenCalledWith("Kakao Games", "POE2");
  expect(openPath).toHaveBeenCalledExactlyOnceWith(path);
  expect(host.textContent).toContain("폴더를 열지 못했습니다");
  await act(async () => button.click());
  expect(host.textContent).toContain(path);
});

it.each(["missing", "rejected"])(
  "disables on a %s path check until a new install result arrives",
  async (reason) => {
    const check = Promise.withResolvers<unknown>();
    diagnose.mockReturnValue(check.promise);
    const button = render(installed);
    act(() => button.click());
    render({
      ...installed,
      installPathHealth: { ...installed.installPathHealth!, checkedAt: 2 },
    });
    await act(async () => {
      if (reason === "missing")
        check.resolve({ config: missing, registry: missing });
      else check.reject(new Error("unavailable"));
    });
    expect(openPath).not.toHaveBeenCalled();
    expect(button.disabled).toBe(true);
    expect(
      render({
        ...installed,
        installPathHealth: { ...installed.installPathHealth!, checkedAt: 3 },
      }).disabled,
    ).toBe(false);
  },
);

it("keeps a pending click when the same path is rechecked", async () => {
  const check = Promise.withResolvers<unknown>();
  diagnose.mockReturnValue(check.promise);
  const button = render(installed);
  act(() => button.click());
  render({
    ...installed,
    installPathHealth: { ...installed.installPathHealth!, checkedAt: 2 },
  });
  await act(async () => check.resolve({ config: valid, registry: missing }));
  expect(openPath).toHaveBeenCalledExactlyOnceWith(path);
});

it("ignores repeated clicks and a late check after switching away and back", async () => {
  const check = Promise.withResolvers<unknown>();
  diagnose.mockReturnValue(check.promise);
  const button = render(installed);
  act(() => button.click());
  button.click();
  expect(diagnose).toHaveBeenCalledOnce();
  render({ ...installed, gameId: "POE1", serviceId: "GGG" });
  render(installed);
  await act(async () => check.resolve({ config: valid, registry: missing }));
  expect(openPath).not.toHaveBeenCalled();
});
