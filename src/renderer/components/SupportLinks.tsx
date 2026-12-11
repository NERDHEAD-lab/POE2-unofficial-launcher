import React, { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import "./SupportLinks.css";
import { buildErrorReportData } from "../../shared/debug-log-policy";
import {
  gameVersionContextKey,
  getServerTarget,
  getServerVersion,
} from "../../shared/game-version";
import { SUPPORT_URLS } from "../../shared/urls";
import iconDiscord from "../assets/icon-discord.svg?raw";

import type { RemoteWebRootPayload } from "../../shared/types";

interface SupportLinkItemDef {
  id: string;
  type: "link" | "separator";
  label?: string;
  icon?: string;
  disabled?: boolean;
  onClick?: () => void;
}

const SupportLinkItemRenderer: React.FC<{
  item: SupportLinkItemDef;
  onClick?: () => void;
}> = ({ item, onClick = item.onClick }) => {
  const { label, disabled } = item;

  if (item.type === "separator") {
    return <div className="support-separator" />;
  }

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!disabled) onClick?.();
  };

  return (
    <div
      onClick={handleClick}
      aria-disabled={disabled || undefined}
      className={`support-link ${disabled ? "disabled" : ""}`}
      style={
        disabled
          ? { opacity: 0.5, cursor: "not-allowed" }
          : { cursor: "pointer" }
      }
    >
      {item.icon && (
        <div
          className="support-link-icon-wrapper"
          style={{
            width: "20px",
            height: "20px",
            marginRight: "10px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {item.icon.includes("<svg") ? (
            <span
              className="support-link-icon"
              style={{
                width: "100%",
                height: "100%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "currentColor",
              }}
              dangerouslySetInnerHTML={{ __html: item.icon }}
            />
          ) : (
            <span
              className="material-symbols-outlined support-link-icon"
              style={{ fontSize: "20px" }}
            >
              {item.icon}
            </span>
          )}
        </div>
      )}
      {label}
    </div>
  );
};

interface SupportLinksProps {
  repairVersion?: RemoteWebRootPayload | null;
  installationUnavailable: boolean;
  onForcedRepairRequest?: (versionInfo: RemoteWebRootPayload) => void;
  onPatchReservationRequest?: () => void;
  onEventNotificationRequest?: () => void;
  onFontManagerSettingsRequest?: () => void;
}

const SupportLinks: React.FC<SupportLinksProps> = ({
  repairVersion,
  installationUnavailable,
  onForcedRepairRequest,
  onPatchReservationRequest,
  onEventNotificationRequest,
  onFontManagerSettingsRequest,
}) => {
  const serverVersion = getServerVersion(repairVersion);
  const versionLabel =
    serverVersion ??
    (repairVersion === undefined ? "확인 중..." : "서버 조회 불가");
  const repairKey =
    repairVersion?.installPath && serverVersion && !installationUnavailable
      ? gameVersionContextKey(repairVersion)
      : null;
  const requestId = useRef(0);
  useLayoutEffect(
    () => () => {
      // Discard a pending click when the user switches or the installation disappears.
      requestId.current++;
    },
    [repairKey],
  );
  const handleRepairClick = useCallback(async () => {
    if (!repairKey || !repairVersion) return;
    const clicked = ++requestId.current;
    const refreshed = await window.electronAPI.remoteVersion.resolve(
      repairVersion.gameId,
      repairVersion.serviceId,
      true,
    );
    const target = getServerTarget(refreshed, repairVersion);
    if (target && clicked === requestId.current)
      onForcedRepairRequest?.(target);
  }, [repairKey, repairVersion, onForcedRepairRequest]);
  const linkDefinitions = useMemo<SupportLinkItemDef[]>(
    () => [
      {
        id: "patch_reservation",
        type: "link",
        icon: "schedule",
        label: "게임 패치 예약",
        onClick: () => {
          if (onPatchReservationRequest) {
            onPatchReservationRequest();
          }
        },
      },
      {
        id: "font_manager",
        type: "link",
        icon: "font_download",
        label: "커스텀 폰트 설정",
        onClick: () => {
          if (onFontManagerSettingsRequest) {
            onFontManagerSettingsRequest();
          }
        },
      },
      {
        id: "force_restore",
        type: "link",
        icon: "build",
        label: `실행 파일 강제 복구 ( ${versionLabel} )`,
        disabled: repairKey === null,
      },
      { id: "sep_1", type: "separator" },
      {
        id: "patch_notes",
        type: "link",
        label: "패치 노트",
        icon: "history",
        // Helper to keep logic self-contained or use prop
        onClick: () => {
          window.electronAPI.getAllChangelogs().then((logs) => {
            const event = new CustomEvent("SHOW_CHANGELOGS", {
              detail: logs,
            });
            window.dispatchEvent(event);
          });
        },
      },
      {
        id: "bug_report",
        type: "link",
        label: "버그 제보",
        icon: "bug_report",
        onClick: async () => {
          try {
            const history = await window.electronAPI.getDebugHistory();
            const report = buildErrorReportData(history);

            const event = new CustomEvent("SHOW_REPORT_MODAL", {
              detail: {
                ...report,
                type: "bug",
              },
            });
            window.dispatchEvent(event);
          } catch (err) {
            console.error("Failed to collect logs for bug report:", err);
            window.open(SUPPORT_URLS.DISCORD_ERRORS, "_blank");
          }
        },
      },
      {
        id: "suggestion",
        type: "link",
        label: "기능 건의",
        icon: "rate_review", // or lightbulb
        onClick: () => {
          const event = new CustomEvent("SHOW_REPORT_MODAL", {
            detail: {
              errorDetails: "",
              errorSummary: "",
              type: "suggestion",
            },
          });
          window.dispatchEvent(event);
        },
      },
      { id: "sep_2", type: "separator" },
      {
        id: "discord_invite",
        type: "link",
        label: "공식 디스코드",
        icon: iconDiscord,
        onClick: () => {
          window.open(SUPPORT_URLS.DISCORD_INVITE, "_blank");
        },
      },
      { id: "sep_3", type: "separator" },
      {
        id: "donation",
        type: "link",
        label: "후원하기",
        icon: "local_cafe",
        onClick: () => {
          window.open(SUPPORT_URLS.DONATION, "_blank");
        },
      },
    ],
    [
      onFontManagerSettingsRequest,
      onPatchReservationRequest,
      repairKey,
      versionLabel,
    ],
  );

  return (
    <div className="support-links-wrapper">
      <button
        type="button"
        className="support-link event-notification-menu"
        onClick={onEventNotificationRequest}
      >
        <span
          className="material-symbols-outlined support-link-icon"
          aria-hidden="true"
        >
          notifications_active
        </span>
        이벤트 알림 관리
      </button>
      {linkDefinitions.map((def) => (
        <SupportLinkItemRenderer
          key={def.id}
          item={def}
          onClick={def.id === "force_restore" ? handleRepairClick : def.onClick}
        />
      ))}
    </div>
  );
};

export default SupportLinks;
