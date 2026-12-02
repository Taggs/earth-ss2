; Registers Earth Screensaver with Windows (see src-tauri/src/screensaver.rs).
; The Screen Saver Settings list only shows .scr files in System32, so the exe is
; copied there as "Earth Screensaver.scr". That copy relaunches the installed exe,
; found through HKLM\Software\Earth Screensaver\InstallDir.
; Needs a per-machine (elevated) install: see bundle.windows.nsis.installMode.

!include x64.nsh

!macro NSIS_HOOK_POSTINSTALL
  ${DisableX64FSRedirection}
  CopyFiles /SILENT "$INSTDIR\Earth Screensaver.exe" "$SYSDIR\Earth Screensaver.scr"
  ${EnableX64FSRedirection}
  SetRegView 64
  WriteRegStr HKLM "Software\Earth Screensaver" "InstallDir" "$INSTDIR"
  SetRegView lastused
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${DisableX64FSRedirection}
  Delete "$SYSDIR\Earth Screensaver.scr"
  ${EnableX64FSRedirection}
  SetRegView 64
  DeleteRegKey HKLM "Software\Earth Screensaver"
  SetRegView lastused
!macroend
