import React, { useEffect, useRef, useState } from "react";

import { AppConfig, GameStatusState } from "../../shared/types";
import { shouldOpenGamePathDiagnostic } from "../utils/game-start-label";
import { SERVICE_CHANNEL_ASSETS } from "../utils/service-channel-assets";
import GameFolderButton from "./GameFolderButton";
import "./ServiceChannelSelector.css";

type ServiceChannel = AppConfig["serviceChannel"];

interface ServiceChannelSelectorProps {
  gameStatus: GameStatusState;
  onChannelChange: (channel: ServiceChannel) => void;
  onSettingsClick: () => void;
}

const ServiceChannelSelector: React.FC<ServiceChannelSelectorProps> = ({
  gameStatus,
  onChannelChange,
  onSettingsClick,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isOpen]);

  const { gameId, serviceId: channel, installPathHealth } = gameStatus;
  const activeInfo = SERVICE_CHANNEL_ASSETS[channel];
  const folder =
    installPathHealth?.installationStatus === "installed" &&
    !shouldOpenGamePathDiagnostic(gameStatus.status)
      ? installPathHealth.verifiedPath
      : undefined;

  return (
    <div className="service-channel-container" ref={containerRef}>
      <div className="service-channel-label">서비스 채널</div>
      <div className="service-channel-controls">
        {/* Dropdown Wrapper (Trigger + List) */}
        <div className="dropdown-wrapper">
          <div
            className={`custom-dropdown-trigger ${isOpen ? "active" : ""}`}
            onClick={() => setIsOpen(!isOpen)}
          >
            <img
              src={activeInfo.logo}
              alt={activeInfo.alt}
              className="channel-logo"
            />
          </div>

          {/* Dropdown List (Automatic based on shared channel assets) */}
          {isOpen && (
            <div className="custom-dropdown-list">
              {(Object.keys(SERVICE_CHANNEL_ASSETS) as ServiceChannel[]).map(
                (key) => {
                  const info = SERVICE_CHANNEL_ASSETS[key];

                  return (
                    <div
                      key={key}
                      className={`custom-dropdown-item ${
                        channel === key ? "selected" : ""
                      }`}
                      onClick={() => {
                        onChannelChange(key);
                        setIsOpen(false);
                      }}
                    >
                      <img
                        src={info.logo}
                        alt={info.alt}
                        className="channel-logo"
                      />
                    </div>
                  );
                },
              )}
            </div>
          )}
        </div>

        <GameFolderButton
          key={`${gameId}:${channel}:${folder}`}
          gameStatus={gameStatus}
          path={folder}
        />

        <button
          className="settings-button"
          onClick={onSettingsClick}
          aria-label="Settings"
          title="설정 (Settings)"
        >
          <span
            className="material-symbols-outlined"
            style={{ fontSize: "20px" }}
          >
            settings
          </span>
        </button>
      </div>
    </div>
  );
};

export default ServiceChannelSelector;
