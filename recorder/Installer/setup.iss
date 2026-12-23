; Makes the one installer file. Installs for this Windows user only, so no administrator is needed.
[Setup]
AppId={{6B7B0B3A-3E8D-4C0F-9C39-6E3E5A3F9D21}
AppName=QuickSell Call Recorder
AppVersion={#Version}
AppPublisher=QuickSell Homes
DefaultDirName={localappdata}\Programs\QuickSell Call Recorder
PrivilegesRequired=lowest
DisableProgramGroupPage=yes
DisableDirPage=yes
DisableReadyPage=yes
OutputBaseFilename=QuickSellCallRecorderSetup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
WizardStyle=modern
CloseApplications=force
UninstallDisplayName=QuickSell Call Recorder

[Files]
Source: "{#App}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{userprograms}\QuickSell Call Recorder"; Filename: "{app}\QuickSellRecorder.exe"

[Run]
Filename: "{app}\QuickSellRecorder.exe"; Description: "Start it now"; Flags: nowait postinstall skipifsilent

[Registry]
; Only removed with the program. The program itself turns this on and off.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "QuickSell Call Recorder"; Flags: uninsdeletevalue dontcreatekey

[UninstallRun]
Filename: "taskkill"; Parameters: "/IM QuickSellRecorder.exe /F"; Flags: runhidden; RunOnceId: "stop"

[UninstallDelete]
; The recordings in "QuickSell Calls" are never touched.
Type: filesandordirs; Name: "{localappdata}\QuickSell Call Recorder"
