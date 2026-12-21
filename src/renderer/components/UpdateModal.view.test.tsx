import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import UpdateModal from "./UpdateModal";

import type { UpdateStatus } from "../../shared/types";

const renderModal = (status: UpdateStatus, autoUpdate = false) => {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    <UpdateModal
      version={"version" in status ? status.version || "" : ""}
      status={status}
      autoUpdate={autoUpdate}
      onAutoUpdateChange={vi.fn()}
      onUpdate={vi.fn()}
      onInstall={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return container;
};

describe("UpdateModal view states", () => {
  it("explains when automatic updates run before opting in", () => {
    const modal = renderModal({ state: "available", version: "1.11.0" });
    const option = modal.querySelector<HTMLInputElement>(
      ".update-auto-option input",
    );
    expect(option?.checked).toBe(false);
    expect(
      modal.querySelector("#" + option?.getAttribute("aria-describedby"))
        ?.textContent,
    ).toBe("런처를 사용하지 않을 때 자동으로 업데이트합니다.");
  });

  it("disables repeat downloads but offers background progress while requesting", () => {
    const modal = renderModal({
      state: "requesting",
      progress: 0,
      version: "1.6.1",
    });

    expect(modal.textContent).toContain("다운로드 준비 중...");
    expect(modal.textContent).toContain("0%");
    expect(modal.querySelector(".update-changelog-list")).toBeNull();
    expect(
      modal.querySelector<HTMLButtonElement>(".btn-update-primary")?.disabled,
    ).toBe(true);
    expect(modal.querySelector(".btn-update-secondary")?.textContent).toBe(
      "백그라운드에서 계속",
    );
  });

  it("shows the first actual progress value as downloading", () => {
    const modal = renderModal(
      {
        state: "downloading",
        progress: 7.25,
        version: "1.6.1",
      },
      true,
    );

    expect(modal.textContent).toContain("업데이트 다운로드 중...");
    expect(modal.textContent).toContain("7%");
    expect(
      modal.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked,
    ).toBe(true);
    expect(modal.querySelector(".btn-update-secondary")?.textContent).toBe(
      "백그라운드에서 계속",
    );
  });

  it("shows an enabled retry state after failure", () => {
    const modal = renderModal({
      state: "error",
      message: "다운로드를 시작하지 못했습니다. 다시 시도해주세요.",
      version: "1.6.1",
    });

    expect(modal.textContent).toContain(
      "다운로드를 시작하지 못했습니다. 다시 시도해주세요.",
    );
    expect(
      modal.querySelector<HTMLButtonElement>(".btn-update-primary")?.disabled,
    ).toBe(false);
    expect(modal.querySelector(".btn-update-primary")?.textContent).toContain(
      "다시 시도",
    );
    expect(modal.querySelector(".update-secondary-actions")).not.toBeNull();
  });

  it("preserves restart and manual update actions after download", () => {
    const modal = renderModal({
      state: "downloaded",
      version: "1.6.1",
    });

    expect(modal.querySelector(".btn-update-primary")?.textContent).toContain(
      "재시작하여 설치",
    );
    expect(modal.querySelector(".btn-update-manual")?.textContent).toContain(
      "수동 업데이트",
    );
    expect(modal.querySelector(".update-secondary-actions")).not.toBeNull();
  });
});
