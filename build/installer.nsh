; Custom pages of the Windows installer (electron-builder includes build/installer.nsh by itself)

; Privacy page, shown before the installation (asked by SignPath Foundation for signed releases).
; Information, not a contract: the button says "Next", not "I Agree". Text: build/installer-privacy.txt
; (ASCII only, so that its encoding cannot be misread). Its links are clickable (NSIS detects URLs).
; Defined here as the `licensePage` macro: assistedInstaller.nsh inserts it, and skips it on updates
; (skipPageIfUpdated). Leave the `license` option of electron-builder unset, it would define the same macro.
!macro licensePage
  !define MUI_PAGE_HEADER_TEXT "Privacy"
  !define MUI_PAGE_HEADER_SUBTEXT "What JungleMesh shares, and with whom."
  !define MUI_LICENSEPAGE_TEXT_TOP "No account, no server of ours, no tracking. Please take a minute to read this."
  !define MUI_LICENSEPAGE_TEXT_BOTTOM "This is for your information: there is nothing to accept. Click Next to continue."
  !define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
  !insertmacro MUI_PAGE_LICENSE "${BUILD_RESOURCES_DIR}\installer-privacy.txt"
!macroend
