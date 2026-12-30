import React, { useState, useEffect, useCallback } from "react";

import "../../settings/Settings.css";
import { settingsTargets } from "../../settings/quick-tools";
import { SETTINGS_CONFIG } from "../../settings/settings-config";
import { Toast } from "../ui/Toast";
import { useCoveredDialogFocus } from "../ui/useCoveredDialogFocus";
import SettingsContent from "./SettingsContent";
import SettingsSidebar from "./SettingsSidebar";
import { SettingScrollSuspended } from "./useScrollToSetting";

import type { SettingValue } from "../../settings/types";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  initialSettingId?: string;
  covered?: boolean;
}

const SettingsModal: React.FC<Props> = ({
  isOpen,
  onClose,
  initialSettingId,
  covered = false,
}) => {
  const dialogFocus = useCoveredDialogFocus(isOpen, covered);
  const target = initialSettingId
    ? settingsTargets.get(initialSettingId)
    : undefined;
  const targetCategoryId = target?.pageId;
  const [navigation, setNavigation] = useState({
    categoryId: targetCategoryId ?? SETTINGS_CONFIG[0].id,
    settingId: initialSettingId,
  });

  useEffect(() => {
    if (!isOpen || !targetCategoryId) return;
    const timer = setTimeout(
      () =>
        setNavigation({
          categoryId: targetCategoryId,
          settingId: initialSettingId,
        }),
      0,
    );
    return () => clearTimeout(timer);
  }, [isOpen, initialSettingId, targetCategoryId]);

  const [isVisible, setIsVisible] = useState(false);
  // Keep the original values across category changes and "나중에".
  const [restartOriginals, setRestartOriginals] = useState(
    () => new Map<string, SettingValue>(),
  );
  const [restartSaving, setRestartSaving] = useState(false);
  const [restartDeferred, setRestartDeferred] = useState(false);
  const isRestartNeeded = restartOriginals.size > 0 && !restartDeferred;
  const [showRestartConfirm, setShowRestartConfirm] = useState(false);

  // Toast State (Lifted)
  const [toastMsg, setToastMsg] = useState("");
  const [toastVariant, setToastVariant] = useState<
    "default" | "success" | "warning" | "error" | "white"
  >("default");
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimerRef = React.useRef<NodeJS.Timeout | null>(null);

  // Container Ref for Toast Portal (State-based to trigger re-render on mount)
  const [modalContainer, setModalContainer] = useState<HTMLDivElement | null>(
    null,
  );

  const showToast = useCallback(
    (
      msg: string,
      variant:
        "default" | "success" | "warning" | "error" | "white" = "default",
    ) => {
      setToastMsg(msg);
      setToastVariant(variant);
      setToastVisible(true);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToastVisible(false), 2000);
    },
    [],
  );

  // Animation & initial focus Logic
  useEffect(() => {
    if (isOpen) {
      // Defer state update to allow transition
      const raf = requestAnimationFrame(() => setIsVisible(true));
      return () => cancelAnimationFrame(raf);
    } else {
      const timer = setTimeout(() => setIsVisible(false), 200);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  // Prevent click propagation from modal to overlay
  const handleModalClick = (e: React.MouseEvent) => {
    e.stopPropagation();
  };

  const handleCloseAttempt = useCallback(() => {
    if (restartSaving) return;
    if (isRestartNeeded) {
      setShowRestartConfirm(true);
    } else {
      onClose();
    }
  }, [isRestartNeeded, restartSaving, onClose]);

  if (!isVisible && !isOpen) return null;

  const activeCategory =
    SETTINGS_CONFIG.find((c) => c.id === navigation.categoryId) ||
    SETTINGS_CONFIG[0];

  const handleRelaunch = () => {
    if (window.electronAPI) {
      window.electronAPI.relaunchApp();
    }
  };

  return (
    <div
      {...dialogFocus}
      className="settings-overlay"
      inert={!isOpen || covered}
      onClick={handleCloseAttempt}
      style={{
        display: covered ? "none" : undefined,
        opacity: isOpen ? 1 : 0,
        transition: "opacity 0.2s",
      }}
    >
      <div
        className="settings-modal"
        inert={restartSaving}
        ref={setModalContainer}
        onClick={handleModalClick}
      >
        {/* Shared Toast Notification (Portal to this modal) */}
        <Toast
          message={toastMsg}
          visible={toastVisible}
          container={modalContainer}
          variant={toastVariant}
        />

        {/* Left Sidebar */}
        <SettingsSidebar
          categories={SETTINGS_CONFIG}
          activeCategoryId={navigation.categoryId}
          onSelectCategory={(categoryId) =>
            setNavigation({ categoryId, settingId: undefined })
          }
        />

        {/* Right Content */}
        <SettingScrollSuspended.Provider value={covered}>
          <SettingsContent
            key={activeCategory.id} // Force remount on category change to reset internal state
            category={activeCategory}
            onClose={handleCloseAttempt}
            onShowToast={showToast}
            restartRequired={isRestartNeeded}
            onRestartSaving={setRestartSaving}
            onRestartRequired={(id, previous, next) => {
              setRestartOriginals((current) => {
                const originals = new Map(current);
                const original = originals.get(id) ?? previous;
                if (next === original) originals.delete(id);
                else originals.set(id, original);
                return originals;
              });
              setRestartDeferred(false);
            }}
            highlightSectionId={
              isOpen && navigation.settingId === initialSettingId
                ? target?.kind === "section"
                  ? target.sectionId
                  : target?.kind === "page"
                    ? activeCategory.sections[0]?.id
                    : undefined
                : undefined
            }
            highlightSettingId={
              isOpen && navigation.settingId === initialSettingId
                ? initialSettingId
                : undefined
            }
          />
        </SettingScrollSuspended.Provider>

        {/* Restart Confirmation Popup */}
        {showRestartConfirm && (
          <div
            className="confirm-overlay"
            onClick={() => setShowRestartConfirm(false)}
          >
            <div className="confirm-modal" onClick={(e) => e.stopPropagation()}>
              <div className="confirm-header">재시작 필요</div>
              <div className="confirm-body">
                변경 사항을 적용하려면 런처를 다시 시작해 주세요.
              </div>
              <div className="confirm-footer">
                <button
                  className="confirm-btn cancel"
                  onClick={() => {
                    setShowRestartConfirm(false);
                    setRestartDeferred(true);
                    onClose(); // Just close, will apply on next manual restart
                  }}
                >
                  나중에
                </button>
                <button
                  className="confirm-btn primary"
                  onClick={handleRelaunch}
                >
                  지금 재시작
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default SettingsModal;
