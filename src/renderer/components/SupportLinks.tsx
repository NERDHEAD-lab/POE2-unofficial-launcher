import React, { useMemo } from "react";

import "./SupportLinks.css";
import { WebShortcutIcon } from "./WebShortcutIcon";
import { buildErrorReportData } from "../../shared/debug-log-policy";
import { SUPPORT_URLS } from "../../shared/urls";
import { webUrl } from "../../shared/web-shortcuts";
import iconDiscord from "../assets/icon-discord.svg?raw";
import { GAME_TOOLS } from "../settings/game-tools";

import type { QuickTool } from "../settings/quick-tools";

interface SupportLinkItemDef {
  id: string;
  type: "link" | "separator";
  label?: string;
  icon?: string;
  website?: boolean;
  siteIcon?: string;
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
          {item.website ? (
            <WebShortcutIcon icon={item.siteIcon} />
          ) : item.icon.includes("<svg") ? (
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
      {item.website ? (
        <span className="web-link-name" title={label}>
          {label}
        </span>
      ) : (
        label
      )}
    </button>
  );
};

interface SupportLinksProps {
  repair: { label: string; disabled: boolean };
  tools: QuickTool[];
  onOpenSetting: (id: string) => void;
  onEdit: () => void;
  editDisabled?: boolean;
}

const SupportLinks: React.FC<SupportLinksProps> = ({
  repair,
  tools,
  onOpenSetting,
  onEdit,
  editDisabled,
}) => {
  const linkDefinitions = useMemo<SupportLinkItemDef[]>(
    () => [
      ...tools.map((tool) => ({
        id: tool.id,
        type: "link" as const,
        icon: tool.icon,
        website: tool.kind === "web",
        siteIcon: tool.kind === "web" ? tool.siteIcon : undefined,
        label: tool.id === GAME_TOOLS.repair.id ? repair.label : tool.menuLabel,
        disabled: tool.id === GAME_TOOLS.repair.id && repair.disabled,
        onClick: () => {
          if (tool.kind !== "web") return onOpenSetting(tool.id);
          const url = webUrl(tool.url);
          if (url) window.open(url, "_blank", "noopener,noreferrer");
        },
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
    [tools, onOpenSetting, repair.label, repair.disabled],
  );

  return (
    <div className="support-links-wrapper custom-scrollbar">
      <div className="quick-tools-menu-heading">
        <span>빠른 도구</span>
        <button
          type="button"
          disabled={editDisabled}
          onClick={onEdit}
          aria-label="빠른 도구 목록 편집"
          title="빠른 도구 목록 편집"
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            edit
          </span>
        </button>
      </div>
      {linkDefinitions.map((def) => (
        <SupportLinkItemRenderer key={def.id} item={def} />
      ))}
    </div>
  );
};

export default SupportLinks;
