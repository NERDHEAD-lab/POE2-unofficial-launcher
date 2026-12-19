import React from "react";

import WindowControls from "./WindowControls";
import { getLauncherTitle } from "../../shared/naming";
import icon from "../assets/icon.ico"; // Assuming copied icon.ico works, or fallback

import type { OperationalNotification, UpdateStatus } from "../../shared/types";

const updateLabels: Partial<Record<UpdateStatus["state"], string>> = {
  available: "런처 업데이트",
  requesting: "다운로드 준비 중",
  downloading: "다운로드 중",
  downloaded: "설치 준비 완료",
  error: "다운로드 실패",
};

interface TitleBarProps {
  title?: string;
  updateStatus?: UpdateStatus;
  onUpdateClick?: () => void;
  devMode?: boolean;
  debugConsole?: boolean;
  operationalNotifications?: readonly OperationalNotification[];
  onOperationalNotificationClick?: (
    notification: OperationalNotification,
  ) => void;
}

const TitleBar: React.FC<TitleBarProps> = ({
  title = getLauncherTitle(
    window.electronAPI?.initialGameName ?? "PoE",
    __APP_VERSION__,
    false,
    import.meta.env.DEV,
  ),
  updateStatus,
  onUpdateClick,
  devMode = false,
  debugConsole = false,
  operationalNotifications = [],
  onOperationalNotificationClick,
}) => {
  const updateLabel = updateStatus && updateLabels[updateStatus.state];
  return (
    <div className="title-bar">
      <div className="title-bar-left">
        <img src={icon} alt="App Icon" className="app-icon" />
        <span className="app-title">{title}</span>
      </div>
      <div className="title-bar-right">
        {updateLabel && (
          <button
            type="button"
            className="update-btn"
            onClick={onUpdateClick}
            title="런처 업데이트 자세히 보기"
          >
            <span className="material-symbols-outlined" aria-hidden="true">
              download
            </span>
            {updateLabel}
          </button>
        )}
        <WindowControls
          devMode={devMode}
          debugConsole={debugConsole}
          operationalNotifications={operationalNotifications}
          onOperationalNotificationClick={onOperationalNotificationClick}
        />
      </div>
    </div>
  );
};

export default TitleBar;
