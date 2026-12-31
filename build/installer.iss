#ifndef MyAppVersion
  #define MyAppVersion "2.7.2"
#endif

[Setup]
AppId=com.bouncyfishy.finflow
AppName=FinFlow
AppVersion={#MyAppVersion}
AppPublisher=Bouncyfishy
DefaultDirName={autopf}\FinFlow
DisableDirPage=no
UsePreviousAppDir=yes
DisableProgramGroupPage=yes
PrivilegesRequired=lowest
OutputDir=..\dist
OutputBaseFilename=FinFlow Setup {#MyAppVersion}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
CloseApplications=force
UninstallDisplayIcon={app}\FinFlow.exe

[Languages]
Name: "russian"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\dist\win-unpacked\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\ФинФлоу"; Filename: "{app}\FinFlow.exe"
Name: "{autodesktop}\ФинФлоу"; Filename: "{app}\FinFlow.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\FinFlow.exe"; Description: "{cm:LaunchProgram,FinFlow}"; Flags: nowait postinstall skipifsilent
