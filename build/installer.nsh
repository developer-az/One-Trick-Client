; Clean up shortcuts from Pyke Dominator / old package-name installs when upgrading in place.
!macro customInstall
  Delete "$DESKTOP\Pyke Dominator.lnk"
  Delete "$DESKTOP\pyke-dominator.lnk"
  RMDir /r "$SMPROGRAMS\Pyke Dominator"
  RMDir /r "$SMPROGRAMS\pyke-dominator"

  ; One Trick has never created an "OneTrickLink" shortcut and registers no OneTrickLink/otclink
  ; protocol, so any such shortcut is left over from an older, foreign install and points at a
  ; target that no longer exists.
  ; Trigger: every installer run, upgrade or fresh install. Delete/RMDir/reg delete are silent
  ; no-ops when the target is absent, so nothing needs (or has) a guard here. Do not reintroduce
  ; an isUpdated guard: that flag is only set by electron-updater, which this app does not ship,
  ; so the block would never run for a user who installs a newer build over an older one.
  Delete "$DESKTOP\OneTrickLink.lnk"
  Delete "$DESKTOP\OneTrickLink.lnk.lnk"
  ; The old Start Menu group carried the same stale link, and a foreign launcher can also
  ; land directly in the Start Menu root.
  Delete "$SMPROGRAMS\OneTrick\OneTrickLink.lnk"
  Delete "$SMPROGRAMS\OneTrickLink.lnk"
  ; Drop that group only if it is now empty: no /r, so unrelated user entries keep it alive.
  ; Never touch our real shortcuts: with no menuCategory they are the bare links
  ; "$SMPROGRAMS\One Trick.lnk" and "$DESKTOP\One Trick.lnk" (not a Start Menu folder).
  ; Note: pinned Start/taskbar tiles are not cleaned by deleting the .lnk file; WinShell::UninstShortcut
  ; would be needed for that parity, left as a known limitation.
  RMDir "$SMPROGRAMS\OneTrick"

  ; Remove a legacy OneTrickLink URL-protocol registration if one exists. Keep it user-scoped:
  ; this is a per-user install (allowElevation false), and HKLM was never ours to change.
  ; nsExec::ExecToLog hides the console; the pipe into echo. makes cmd exit 0 even when the key
  ; is missing, so a stale/absent protocol can never fail the install. No guard is needed for the
  ; same reason as the shortcut deletes above.
  nsExec::ExecToLog 'cmd /c reg delete "HKCU\Software\Classes\OneTrickLink" /f | echo.'
  Pop $0
  nsExec::ExecToLog 'cmd /c reg delete "HKCU\Software\Classes\otclink" /f | echo.'
  Pop $0
!macroend

; Stop a running One Trick before files are replaced or removed. Replaces
; electron-builder's default CHECK_APP_RUNNING (allowOnlyOneInstallerInstance.nsh),
; which shows an OK/Cancel box ("app is running, close it?") and, because One Trick's
; main window hides to the tray on close, would then fall through to a force kill
; anyway. This version never prompts, so an upgrade is hands-off:
;   1. taskkill without /f posts WM_CLOSE to the main window (graceful; it hides to tray),
;   2. a short pause,
;   3. /f for OneTrick.exe plus its two helper processes. A force-killed app cannot run its
;      own cleanup, and a surviving onetrick-presenter.exe / onetrick-keys.exe would keep
;      resources\*.exe locked and make the old uninstaller fail.
; Every call is filtered to the current user (per-user install, never touches other sessions).
; Used by both the installer and the uninstaller (both insert CHECK_APP_RUNNING).
!macro customCheckAppRunning
  DetailPrint `Closing running "${PRODUCT_NAME}"...`
  nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /im "${APP_EXECUTABLE_FILENAME}" /fi "USERNAME eq %USERNAME%"`
  Pop $0
  Sleep 1500
  nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /f /im "${APP_EXECUTABLE_FILENAME}" /fi "USERNAME eq %USERNAME%"`
  Pop $0
  nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /f /im "onetrick-presenter.exe" /fi "USERNAME eq %USERNAME%"`
  Pop $0
  nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /f /im "onetrick-keys.exe" /fi "USERNAME eq %USERNAME%"`
  Pop $0
  ; let Windows release the file handles before the old uninstaller deletes them
  Sleep 800
!macroend
