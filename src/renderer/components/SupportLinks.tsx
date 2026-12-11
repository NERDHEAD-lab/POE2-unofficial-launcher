import React, { useMemo } from "react";

import "./SupportLinks.css";
import { buildErrorReportData } from "../../shared/debug-log-policy";
import { SUPPORT_URLS } from "../../shared/urls";
import iconDiscord from "../assets/icon-discord.svg?raw";
import { GAME_TOOLS, type GameToolSettingId } from "../settings/game-tools";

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
}> = ({ item }) => {
  const { label, disabled } = item;

  if (item.type === "separator") {
    return <div className="support-separator" />;
  }

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!disabled) item.onClick?.();
  };

  return (
    <button
      type="button"
      disabled={disabled}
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
        <span
          aria-hidden="true"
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
        </span>
      )}
      {label}
    </button>
  );
};

interface SupportLinksProps {
  repair: { label: string; disabled: boolean };
  onOpenSetting: (id: GameToolSettingId) => void;
}

const SupportLinks: React.FC<SupportLinksProps> = ({
  repair,
  onOpenSetting,
}) => {
  const linkDefinitions = useMemo<SupportLinkItemDef[]>(
    () => [
      ...Object.values(GAME_TOOLS).map((tool) => ({
        id: tool.id,
        type: "link" as const,
        icon: tool.icon,
        label:
          tool === GAME_TOOLS.repair
            ? repair.label
            : tool === GAME_TOOLS.font
              ? "커스텀 폰트 설정"
              : tool.label,
        disabled: tool === GAME_TOOLS.repair && repair.disabled,
        onClick: () => onOpenSetting(tool.id),
      })),
      { id: "sep_1", type: "separator" },
      {
        id: "patch_notes",
        type: "link",
        label: "패치 노트",
        icon: "history",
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
        icon: "rate_review",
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
    [onOpenSetting, repair.label, repair.disabled],
  );

  return (
    <div className="support-links-wrapper">
      {linkDefinitions.map((def) => (
        <SupportLinkItemRenderer key={def.id} item={def} />
      ))}
    </div>
  );
};

export default SupportLinks;
