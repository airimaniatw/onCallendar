' Launch onCallendar by AirimaniaTW without a console window.
Option Explicit
Dim sh, fso, appDir, exePath, debugOn, logPath, logStream, launchCmd, runRc
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
exePath = appDir & "\node_modules\electron\dist\electron.exe"
If Not fso.FileExists(exePath) Then
  MsgBox "Electron not found:" & vbCrLf & exePath, 16, "Launch failed"
  WScript.Quit 1
End If
sh.CurrentDirectory = appDir
launchCmd = """" & exePath & """ """ & appDir & """"
debugOn = sh.ExpandEnvironmentStrings("%ONCALLENDAR_LAUNCH_DEBUG%")
If debugOn = "1" Then
  On Error Resume Next
  logPath = sh.ExpandEnvironmentStrings("%TEMP%\oncallendar-launch.log")
  Set logStream = fso.OpenTextFile(logPath, 8, True)
  logStream.WriteLine Now & " | cwd=" & appDir
  logStream.WriteLine Now & " | cmd=" & launchCmd
  runRc = sh.Run(launchCmd, 0, False)
  logStream.WriteLine Now & " | run_rc=" & runRc & " | err=" & Err.Number
  logStream.Close
  On Error GoTo 0
Else
  sh.Run launchCmd, 0, False
End If