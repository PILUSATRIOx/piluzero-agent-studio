; =============================================================================
;  PILUSZERO — Sang Penjaga Agent Studio · Custom NSIS theme (Archival Cotton Press)
;  Powered by Pilusatrio
; =============================================================================

; ---- Archival Cotton Press palette for MUI pages ----------------------------
!ifndef MUI_BGCOLOR
  !define MUI_BGCOLOR "F4ECE0"
!endif
!ifndef MUI_TEXTCOLOR
  !define MUI_TEXTCOLOR "1B130C"
!endif
!define MUI_INSTFILESPAGE_COLORS "1B130C F4ECE0"
!define MUI_INSTFILESPAGE_PROGRESSBAR "smooth"

!ifndef BUILD_UNINSTALLER
  Var pzWantDesktop
  Var pzDesktopChk
!endif

!macro customHeader
  BrandingText "PILUSZERO · POWERED BY PILUSATRIO"
!macroend

!macro customInit
  !ifndef BUILD_UNINSTALLER
    StrCpy $pzWantDesktop "1"
  !endif
!macroend

; ---- Welcome page -----------------------------------------------------------
!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "PILUSZERO$\r$\nSang Penjaga Agent Studio"
  !define MUI_WELCOMEPAGE_TITLE_3LINES
  !define MUI_WELCOMEPAGE_TEXT "Selamat datang di Setup PILUSZERO ${VERSION}.$\r$\n$\r$\nAgent Studio desktop bergaya Archival Cotton Press — 80 Skill Market, Local AI Runner (WebGPU), RAG Knowledge Vault, Mission Orchestrator, Browser Bawaan, dan Auto-Update dari GitHub Releases.$\r$\n$\r$\nTahap instalasi:$\r$\n  1. Menyiapkan Direktori$\r$\n  2. Mengekstrak Paket PILUSZERO$\r$\n  3. Membuat Shortcut Desktop && Start Menu$\r$\n  4. Registrasi Auto-Updater$\r$\n  5. Selesai && Jalankan PILUSZERO$\r$\n$\r$\nKlik Next untuk melanjutkan."
  !insertmacro skipPageIfUpdated
  !insertmacro MUI_PAGE_WELCOME
!macroend

; ---- Options page (after install directory): Desktop shortcut checkbox ------
!macro customPageAfterChangeDir
  !include nsDialogs.nsh
  Page custom pzOptionsPageCreate pzOptionsPageLeave

  Function pzOptionsPageCreate
    ${if} ${isUpdated}
      Abort
    ${endif}
    !insertmacro MUI_HEADER_TEXT "Opsi Instalasi PILUSZERO" "Atur shortcut sebelum paket diekstrak."
    nsDialogs::Create 1018
    Pop $0
    ${if} $0 == error
      Abort
    ${endif}
    SetCtlColors $0 "1B130C" "F4ECE0"

    ${NSD_CreateLabel} 0 0 100% 10u "FOLDER INSTALASI"
    Pop $1
    SetCtlColors $1 "B04125" "F4ECE0"
    ${NSD_CreateLabel} 0 12u 100% 22u "$INSTDIR"
    Pop $1
    SetCtlColors $1 "1B130C" "F4ECE0"

    ${NSD_CreateLabel} 0 40u 100% 10u "SHORTCUT"
    Pop $1
    SetCtlColors $1 "B04125" "F4ECE0"
    ${NSD_CreateCheckbox} 0 52u 100% 12u "Buat shortcut PILUSZERO di Desktop"
    Pop $pzDesktopChk
    SetCtlColors $pzDesktopChk "1B130C" "F4ECE0"
    ${if} $pzWantDesktop != "0"
      ${NSD_Check} $pzDesktopChk
    ${endif}
    ${NSD_CreateCheckbox} 0 66u 100% 12u "Shortcut Start Menu (selalu dibuat)"
    Pop $1
    SetCtlColors $1 "5E4E3E" "F4ECE0"
    ${NSD_Check} $1
    EnableWindow $1 0

    ${NSD_CreateLabel} 0 92u 100% 30u "Auto-Update akan diregistrasi ke GitHub Releases sehingga PILUSZERO dapat memperbarui dirinya langsung dari tombol Update di header aplikasi."
    Pop $1
    SetCtlColors $1 "5E4E3E" "F4ECE0"

    nsDialogs::Show
  FunctionEnd

  Function pzOptionsPageLeave
    ${NSD_GetState} $pzDesktopChk $0
    ${if} $0 == ${BST_CHECKED}
      StrCpy $pzWantDesktop "1"
    ${else}
      StrCpy $pzWantDesktop "0"
    ${endif}
  FunctionEnd
!macroend

; ---- Install stages (shown on the progress page) ----------------------------
!macro customInstall
  SetDetailsPrint both
  DetailPrint "[1/5] Menyiapkan Direktori  ·  $INSTDIR"
  DetailPrint "[2/5] Mengekstrak Paket PILUSZERO  ·  selesai"
  ${if} $pzWantDesktop == "0"
    Delete "$newDesktopLink"
    DetailPrint "[3/5] Membuat Shortcut Start Menu  ·  Desktop dilewati"
  ${else}
    DetailPrint "[3/5] Membuat Shortcut Desktop & Start Menu"
  ${endif}
  DetailPrint "[4/5] Registrasi Auto-Updater  ·  GitHub Releases"
  DetailPrint "[5/5] Selesai  ·  PILUSZERO siap dijalankan"
  SetDetailsPrint none
!macroend
