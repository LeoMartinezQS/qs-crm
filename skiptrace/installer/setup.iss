; Makes the one installer file. Installs for this Windows user only, so no administrator is needed.
[Setup]
AppId={{2F0C9E57-5B1D-4B7A-9E0E-6C1D2A8B7F43}
AppName=QuickSell SkipTrace
AppVersion={#Version}
AppPublisher=QuickSell Homes
DefaultDirName={localappdata}\Programs\QuickSell SkipTrace
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
DisableReadyPage=yes
OutputBaseFilename=QuickSellSkipTraceSetup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
CloseApplications=force
UninstallDisplayName=QuickSell SkipTrace

[Files]
Source: "{#App}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[InstallDelete]
Type: filesandordirs; Name: "{app}\_internal"

[Icons]
Name: "{userprograms}\QuickSell SkipTrace"; Filename: "{app}\SkipTrace.exe"

[Registry]
; Starts with Windows, in the background, so the CRM finds it.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "QuickSell SkipTrace"; ValueData: """{app}\SkipTrace.exe"" run"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\SkipTrace.exe"; Description: "Start it and connect the CRM"; Flags: nowait postinstall skipifsilent

[UninstallRun]
Filename: "taskkill"; Parameters: "/IM SkipTrace.exe /F"; Flags: runhidden; RunOnceId: "stop"

[Code]
function PrepareToInstall(var NeedsRestart: Boolean): String;
var R: Integer;
begin
  Exec('taskkill', '/IM SkipTrace.exe /F', '', SW_HIDE, ewWaitUntilTerminated, R);
  Result := '';
end;

{ The research stays unless the person says otherwise. }
procedure CurUninstallStepChanged(S: TUninstallStep);
begin
  if (S = usPostUninstall) and not UninstallSilent then
    if DirExists(ExpandConstant('{localappdata}\QuickSell SkipTrace')) then
      if MsgBox('Also delete the research stored on this computer? What was written to the CRM stays there.', mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(ExpandConstant('{localappdata}\QuickSell SkipTrace'), True, True, True);
end;
