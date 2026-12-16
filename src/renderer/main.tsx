import React, { useState, useEffect } from "react";
import ReactDOM from "react-dom/client";

import App from "./App";
import DebugConsole from "./components/DebugConsole";
import { ErrorBoundary } from "./components/ErrorBoundary";
import FatalErrorModal from "./components/modals/FatalErrorModal";
import { GameStateProvider } from "./contexts/GameStateContext";
import { DEBUG_APP_CONFIG } from "../shared/config";
import { removeLauncherSplashForGamePathDiagnosticQaFixture } from "./qa/game-path-diagnostic-qa-dom";
import { GamePathDiagnosticQaFixture } from "./qa/GamePathDiagnosticQaFixture";
import { initGamepadNav } from "./utils/gamepad-nav";
import { logger } from "./utils/logger";
import { parseGamePathDiagnosticQaSearch } from "../shared/qa/game-path-diagnostic";

import type { ErrorReportData } from "../shared/debug-log-policy";
import type { FatalErrorPayload } from "../shared/types";

import "./App.css";

// [SteamDeck] 게임패드 연결 시 컨트롤러 포커스 내비게이션 활성화
initGamepadNav();

const isDebug = window.location.hash === DEBUG_APP_CONFIG.HASH;
const gamePathDiagnosticQaFixture = parseGamePathDiagnosticQaSearch(
  window.location.search,
);
removeLauncherSplashForGamePathDiagnosticQaFixture(gamePathDiagnosticQaFixture);

if (!isDebug && !gamePathDiagnosticQaFixture) {
  logger.log("[Renderer] Renderer Logger initialized.");
}

export const Root = () => {
  const [fatalError, setFatalError] = useState<FatalErrorPayload | null>(null);
  const [reportData, setReportData] = useState<
    | (ErrorReportData & {
        type: "bug" | "suggestion";
      })
    | null
  >(null);
  const launcherVersion = __APP_VERSION__;

  useEffect(() => {
    if (fatalError || reportData) {
      // Ensure splash screen is removed if an error or report modal occurs
      const splash = document.getElementById("launcher-splash");
      if (splash) splash.remove();
    }
  }, [fatalError, reportData]);

  useEffect(() => {
    if (window.electronAPI && window.electronAPI.onFatalError) {
      const cleanup = window.electronAPI.onFatalError((payload) => {
        logger.error(
          "[Root] Fatal Error received from Main:",
          payload.errorDetails,
        );
        setFatalError(payload);
      });

      window.electronAPI.reportFatalReady();
      return cleanup;
    }
  }, []);

  useEffect(() => {
    // Listen for manual report modal trigger
    const handleShowReport = (event: Event) => {
      const customEvent = event as CustomEvent<
        ErrorReportData & { type: "bug" | "suggestion" }
      >;
      setReportData(customEvent.detail);
    };

    window.addEventListener("SHOW_REPORT_MODAL", handleShowReport);
    return () => {
      window.removeEventListener("SHOW_REPORT_MODAL", handleShowReport);
    };
  }, []);

  return (
    <div id="app-container">
      {fatalError && (
        <FatalErrorModal
          key={`fatal-${fatalError.occurredAt}`}
          errorDetails={fatalError.errorDetails}
          occurredAt={fatalError.occurredAt}
          launcherVersion={launcherVersion}
          type="fatal"
        />
      )}
      {reportData && !fatalError && (
        <FatalErrorModal
          key={`report-${reportData.occurredAt ?? "none"}`}
          errorDetails={reportData.errorDetails}
          errorSummary={reportData.errorSummary}
          occurredAt={reportData.occurredAt}
          type={reportData.type}
          launcherVersion={launcherVersion}
          onClose={() => setReportData(null)}
        />
      )}
      <ErrorBoundary onFatalError={setFatalError}>
        <GameStateProvider>
          {isDebug ? <DebugConsole /> : <App />}
        </GameStateProvider>
      </ErrorBoundary>
    </div>
  );
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {gamePathDiagnosticQaFixture ? (
      <GamePathDiagnosticQaFixture
        mode={gamePathDiagnosticQaFixture.fixtureMode}
        runId={gamePathDiagnosticQaFixture.runId}
      />
    ) : (
      <Root />
    )}
  </React.StrictMode>,
);
