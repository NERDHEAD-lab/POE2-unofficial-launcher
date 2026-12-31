import { BACKGROUND_CACHE } from "../utils/displayBackground";

import type { SettingButton, SettingChangeContext } from "./types";

async function backgroundSize() {
  if (!window.caches || !(await caches.has(BACKGROUND_CACHE))) return 0;
  const cache = await caches.open(BACKGROUND_CACHE);
  const images = await cache.matchAll();
  const blobs = await Promise.all(images.map((image) => image.blob()));
  return blobs.reduce((sum, blob) => sum + blob.size, 0);
}

function formatSize(bytes: number) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1e6) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1e6).toFixed(1)} MB`;
}

async function clearCache() {
  const [launcher, background] = await Promise.allSettled([
    window.electronAPI.clearLauncherCache(),
    window.caches?.delete(BACKGROUND_CACHE),
  ]);
  return (
    launcher.status === "fulfilled" &&
    launcher.value &&
    background.status === "fulfilled"
  );
}

// The user can leave this category and return while deletion is still running.
let clearing: Promise<boolean> | undefined;

async function refreshSize(
  control: Pick<
    SettingChangeContext,
    "resetDescription" | "addDescription" | "setDisabled" | "setButtonText"
  >,
) {
  control.setDisabled(true);
  control.resetDescription();
  control.addDescription(clearing ? "캐시 삭제 중..." : "용량 확인 중...");
  try {
    await clearing;
    const [launcher, background] = await Promise.all([
      window.electronAPI.getLauncherCacheSize(),
      backgroundSize(),
    ]);
    control.resetDescription();
    control.addDescription(
      `사용 중인 용량  ${formatSize(launcher + background)}`,
    );
  } catch {
    control.resetDescription();
    control.addDescription("용량을 확인하지 못했습니다.", "warning");
  } finally {
    control.setDisabled(false);
    control.setButtonText("캐시 삭제");
  }
}

export const launcherCacheButton: SettingButton = {
  id: "clear_launcher_cache",
  type: "button",
  icon: "cleaning_services",
  label: "캐시 관리",
  buttonText: "캐시 삭제",
  defaultValue: false,
  busyWhenDisabled: true,
  onInit: refreshSize,
  onClickListener: (control) => {
    control.showConfirm({
      title: "캐시를 삭제하시겠습니까?",
      message:
        "내장 브라우저의 이미지와 게시글 캐시를 삭제합니다.\n로그인 정보와 설정은 유지됩니다.",
      confirmText: "삭제",
      variant: "danger",
      onConfirm: async () => {
        if (clearing) return;
        control.setDisabled(true);
        control.setButtonText("삭제 중...");
        clearing = clearCache();
        try {
          if (await clearing)
            control.showToast("캐시를 삭제했습니다.", "success");
          else control.showToast("일부 캐시를 삭제하지 못했습니다.", "error");
        } finally {
          clearing = undefined;
          await refreshSize(control);
        }
      },
    });
  },
};
