Option Explicit

Dim shell, fso, scriptDir, psScript, args, argText, i

Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
psScript = fso.BuildPath(scriptDir, "gvscraper-tray.ps1")

argText = ""
Set args = WScript.Arguments
For i = 0 To args.Count - 1
  argText = argText & " """ & Replace(args(i), """", "\""") & """"
Next

shell.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & psScript & """" & argText, 0, False
