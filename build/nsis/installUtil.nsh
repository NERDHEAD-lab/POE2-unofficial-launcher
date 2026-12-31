; Restore the compiler's working directory before including any builder code.
!cd "${BUILDER_NSIS_DIR}"
!define LAUNCHER_RETRY_INCLUDED

!define UNINSTALL_RETRY_MS 2000
!define UNINSTALL_TIMEOUT_MS 30000

!macro retryUninstall
  ; ExecWait can take several seconds. Count it, but never kill a running uninstall.
  ; 32-bit subtraction also handles GetTickCount wrapping during the retry window.
  System::Call 'kernel32::GetTickCount() i.R6'
  IntOp $R6 $R6 - $R5
  ${If} $R6 < ${UNINSTALL_TIMEOUT_MS}
    IntOp $R6 ${UNINSTALL_TIMEOUT_MS} - $R6
    ${If} $R6 > ${UNINSTALL_RETRY_MS}
      StrCpy $R6 ${UNINSTALL_RETRY_MS}
    ${EndIf}
    Sleep $R6
    System::Call 'kernel32::GetTickCount() i.R6'
    IntOp $R6 $R6 - $R5
    ${If} $R6 < ${UNINSTALL_TIMEOUT_MS}
      Goto OneMoreAttempt
    ${EndIf}
  ${EndIf}

  ; Keep electron-builder's explicit Retry/Cancel choice and silent default.
  MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY OneMoreAttempt
  Return
!macroend

; electron-builder has no retry settings. Patch a private copy at compile time.
!tempfile LAUNCHER_INSTALL_UTIL
!system 'node "${LAUNCHER_NSIS_DIR}\prepare-install-util.cjs" "${LAUNCHER_INSTALL_UTIL}"' = 0
!include /CHARSET=UTF8 "${LAUNCHER_INSTALL_UTIL}"
!delfile "${LAUNCHER_INSTALL_UTIL}"
