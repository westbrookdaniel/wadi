!include "getProcessInfo.nsh"
Var pid

# Replaces electron-builder's check, which closes Wadi by force.
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !ifndef BUILD_UNINSTALLER
    # An update after an ordinary quit. If Wadi is still there after a few looks, someone has opened it again:
    # it stays as it is, and the update waits for the next quit. Each look takes seconds, because it starts PowerShell.
    ${if} ${isUpdated}
    ${andIf} ${Silent}
    ${andIfNot} ${isForceRun}
      ${ForEach} $R1 1 4 + 1
        Sleep 1000
        !insertmacro FIND_PROCESS "${APP_EXECUTABLE_FILENAME}" $R0
        ${if} $R0 != 0
          ${ExitFor}
        ${endIf}
      ${Next}
      ${if} $R0 == 0
        Quit
      ${endIf}
    ${endIf}
  !endif
  !insertmacro _CHECK_APP_RUNNING
!macroend
