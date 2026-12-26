; Nissanity installer for Windows (NSIS).
; Installs for the current user, so no admin rights are needed.
; Build: bun run installer

Unicode True
!include "MUI2.nsh"
!ifndef VERSION
  !define VERSION "0.2.0"
!endif

Name "Nissanity"
OutFile "..\release\Nissanity-Setup-${VERSION}.exe"
InstallDir "$LOCALAPPDATA\Programs\Nissanity"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Icon "..\assets\icon.ico"
UninstallIcon "..\assets\icon.ico"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Nissanity"
VIAddVersionKey "FileDescription" "Nissanity installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_ICON "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
!define MUI_FINISHPAGE_RUN "$INSTDIR\Nissanity.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Run Nissanity"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install Nissanity"
  SetOutPath "$INSTDIR"
  File "..\release\Nissanity.exe"
  File "/oname=icon.ico" "..\assets\icon.ico"
  WriteUninstaller "$INSTDIR\Uninstall.exe"

  CreateShortcut "$SMPROGRAMS\Nissanity.lnk" "$INSTDIR\Nissanity.exe" "" "$INSTDIR\icon.ico"
  CreateShortcut "$DESKTOP\Nissanity.lnk" "$INSTDIR\Nissanity.exe" "" "$INSTDIR\icon.ico"

  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "DisplayName" "Nissanity"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "DisplayIcon" "$INSTDIR\icon.ico"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$DESKTOP\Nissanity.lnk"
  Delete "$SMPROGRAMS\Nissanity.lnk"
  Delete "$INSTDIR\Nissanity.exe"
  Delete "$INSTDIR\icon.ico"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Nissanity"
SectionEnd
