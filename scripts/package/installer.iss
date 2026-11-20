; Built by scripts/package/build-installer.mjs, which passes these defines.
#ifndef AppVersion
  #error AppVersion is required
#endif
#ifndef SourceDir
  #error SourceDir is required
#endif
#ifndef ExeName
  #error ExeName is required
#endif
#ifndef OutputDir
  #error OutputDir is required
#endif
#ifndef OutputBaseFilename
  #error OutputBaseFilename is required
#endif
#ifndef SwaggerUiFolder
  #error SwaggerUiFolder is required
#endif
#ifndef AppDataFolder
  #error AppDataFolder is required
#endif
#ifndef DataFolder
  #error DataFolder is required
#endif
#ifndef MpvFolder
  #error MpvFolder is required
#endif
#ifndef ToolsFolder
  #error ToolsFolder is required
#endif
#ifndef LicensesFolder
  #error LicensesFolder is required
#endif

#define AppName "Monitor Livestream"
#define AppPublisher "eCentric"
#define AppFolder "LiveQC"
#define RunValueName "LiveQC"
#define ServiceExitTimeoutMs 5000
#define ServiceExitPollMs 500

[Setup]
; Never change AppId: upgrades and uninstall find the existing install through it.
AppId={{DDD94C28-92DA-4D87-BCBF-D591C77436E8}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher={#AppPublisher}
PrivilegesRequired=lowest
DefaultDirName={localappdata}\Programs\{#AppFolder}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputDir={#OutputDir}
OutputBaseFilename={#OutputBaseFilename}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayIcon={app}\{#ExeName}
UninstallDisplayName={#AppName}
; PrepareToInstall stops the service itself; Restart Manager cannot close a process without windows.
CloseApplications=no

[CustomMessages]
ServiceStillRunning=Không dừng được Monitor Livestream đang chạy ({#ExeName}). Hãy tắt nó trong Task Manager rồi chạy lại Setup.
DeleteDataPrompt=Xóa luôn dữ liệu Monitor Livestream trên máy này (danh sách kênh, đăng nhập backend, log)?

[InstallDelete]
Type: filesandordirs; Name: "{app}\{#SwaggerUiFolder}"
Type: filesandordirs; Name: "{app}\{#MpvFolder}"
Type: filesandordirs; Name: "{app}\{#ToolsFolder}"
Type: filesandordirs; Name: "{app}\{#LicensesFolder}"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "{#RunValueName}"; ValueData: """{app}\{#ExeName}"""; Flags: uninsdeletevalue

[Run]
Filename: "{app}\{#ExeName}"; Flags: nowait

[Code]
procedure StopService;
var
  ResultCode: Integer;
  AppDir: String;
begin
  // Without the user filter, an admin running Setup would also stop other users' instances. No /T: together
  // with the user filter it took about two minutes while a player ran, and the players end with the service.
  Exec(ExpandConstant('{sys}\taskkill.exe'), ExpandConstant('/F /FI "USERNAME eq {username}" /IM {#ExeName}'), '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  // An mpv or ffmpeg orphaned by a crash keeps its file locked; players started from elsewhere are left alone,
  // and the name filter keeps a /DIR= pointed at a shared folder from stopping other programs.
  AppDir := ExpandConstant('{app}');
  StringChangeEx(AppDir, '''', '''''', True);
  Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), '-NoProfile -NonInteractive -Command "Get-Process -Name mpv, ffmpeg, {#StringChange(ExeName, ".exe", "")} -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith(''' + AppDir + '\'', [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force"', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

function ServiceRunning: Boolean;
var
  ResultCode, I: Integer;
  Output: TExecOutput;
begin
  Result := False;
  // A tasklist that cannot run must not block every install.
  if not ExecAndCaptureOutput(ExpandConstant('{sys}\tasklist.exe'), ExpandConstant('/NH /FI "USERNAME eq {username}" /FI "IMAGENAME eq {#ExeName}"'), '', SW_HIDE, ewWaitUntilTerminated, ResultCode, Output) then
    Exit;
  // tasklist exits 0 and prints a localized notice when nothing matches, so look for the name.
  for I := 0 to GetArrayLength(Output.StdOut) - 1 do
    if Pos(Lowercase('{#ExeName}'), Lowercase(Output.StdOut[I])) > 0 then
    begin
      Result := True;
      Exit;
    end;
end;

// taskkill returns once termination is requested; the image stays locked until the process is gone.
function WaitForServiceExit: Boolean;
var
  Waited: Integer;
begin
  Waited := 0;
  while ServiceRunning do
  begin
    if Waited >= {#ServiceExitTimeoutMs} then
    begin
      Log(Format('%s still running after %d ms', ['{#ExeName}', Waited]));
      Result := False;
      Exit;
    end;
    Sleep({#ServiceExitPollMs});
    Waited := Waited + {#ServiceExitPollMs};
  end;
  Log(Format('%s not running after waiting %d ms', ['{#ExeName}', Waited]));
  Result := True;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  StopService;
  if WaitForServiceExit then
    Result := ''
  else
    Result := CustomMessage('ServiceStillRunning');
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  // usUninstall comes after the operator confirmed and before any file is removed;
  // InitializeUninstall would stop the service even when the operator then answers No.
  if CurUninstallStep = usUninstall then
  begin
    StopService;
    if not WaitForServiceExit then
    begin
      SuppressibleMsgBox(CustomMessage('ServiceStillRunning'), mbError, MB_OK, IDOK);
      Abort;
    end;
  end;
  if (CurUninstallStep = usPostUninstall) and
     (SuppressibleMsgBox(CustomMessage('DeleteDataPrompt'), mbConfirmation, MB_YESNO or MB_DEFBUTTON2, IDNO) = IDYES) then
  begin
    DelTree(ExpandConstant('{localappdata}\{#AppDataFolder}\{#DataFolder}'), True, True, True);
    RemoveDir(ExpandConstant('{localappdata}\{#AppDataFolder}'));
  end;
end;
