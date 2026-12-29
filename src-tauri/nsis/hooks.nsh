; PATH dell'utente e dati si toccano solo da prefyre.exe: le stringhe di NSIS
; hanno una lunghezza massima e un PATH lungo verrebbe troncato.
!define CLI_SOURCE "${__FILEDIR__}\..\target\release\prefyre.exe"

; Ferma il motore avviato da terminale, che altrimenti terrebbe il file aperto.
; Prima si chiede: con un modello acceso e poi con l'app aperta. Se si annulla,
; nulla è ancora cambiato.
!macro STOP_CLI
  ${If} ${FileExists} "$INSTDIR\bin\prefyre.exe"
    nsExec::Exec '"$INSTDIR\bin\prefyre.exe" __running'
    Pop $0
    ${If} $0 == 10
    ${AndIf} $PassiveMode != 1
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "C'è un modello acceso: per continuare va fermato. Continuare?" /SD IDOK IDOK +2
      Abort
    ${EndIf}
    !insertmacro CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    nsExec::Exec '"$INSTDIR\bin\prefyre.exe" stop'
    Pop $0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro STOP_CLI
!macroend

!macro NSIS_HOOK_POSTINSTALL
  SetOutPath "$INSTDIR\bin"
  File "/oname=prefyre.exe" "${CLI_SOURCE}"
  SetOutPath "$INSTDIR"
  nsExec::Exec '"$INSTDIR\bin\prefyre.exe" __path add "$INSTDIR\bin"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION "Il PATH non è stato modificato: il comando prefyre si trova in $INSTDIR\bin." /SD IDOK
  ${EndIf}
  CreateShortcut "$DESKTOP\Prefyre.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  !insertmacro SetLnkAppUserModelId "$DESKTOP\Prefyre.lnk"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ; Il setup lancia questo programma sul posto (`_?=`) sia per reinstallare sia
  ; per «Disinstalla»; Windows ne esegue una copia in %TEMP%. Sul posto si chiede,
  ; e solo col Sì vale come aggiornamento (dati, PATH e avvio restano).
  ${If} $EXEDIR == $INSTDIR
  ${AndIf} $UpdateMode <> 1
  ${AndIf} $PassiveMode <> 1
    MessageBox MB_YESNO|MB_ICONQUESTION "Stai reinstallando o aggiornando Prefyre?" /SD IDYES IDNO +2
    StrCpy $UpdateMode 1
  ${EndIf}
  !insertmacro STOP_CLI
!macroend

; Qui l'app è già chiusa (NSIS lo controlla dopo il passo precedente) e non
; riscrive più i dati.
!macro NSIS_HOOK_POSTUNINSTALL
  ; durante un aggiornamento PATH, avvio automatico e dati restano
  ${If} $UpdateMode <> 1
    nsExec::Exec '"$INSTDIR\bin\prefyre.exe" __path remove "$INSTDIR\bin"'
    Pop $0
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Prefyre"
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Cancellare anche i dati di Prefyre (modelli configurati, impostazioni, storico, registri)?$\n$PROFILE\.prefyre$\nSparisce anche la copia di partenza dei file degli harness configurati: se ne hai, rispondi No e ripristinali prima.$\nI pesi dei modelli non si toccano." /SD IDNO IDNO keep_data
      nsExec::Exec '"$INSTDIR\bin\prefyre.exe" __remove-data'
      Pop $0
      ${If} $0 != 0
        MessageBox MB_ICONEXCLAMATION "I dati non sono stati cancellati del tutto: $PROFILE\.prefyre" /SD IDOK
      ${EndIf}
    keep_data:
  ${EndIf}
  Delete "$INSTDIR\bin\prefyre.exe"
  RMDir "$INSTDIR\bin"
  RMDir "$INSTDIR"
!macroend
