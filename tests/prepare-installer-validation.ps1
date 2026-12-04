$ErrorActionPreference='Stop'
if(!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\(WDAGUtilityAccount|SYSTEM)$'){throw 'Disposable guest required'}
# A stripped Sandbox image lacks the COM engine needed by WiX ICE09/ICE32.
# Host catalog signatures are verified before staging; hashes bind guest copies.
$root='C:\SoranixTools\validation';New-Item -ItemType Directory -Force $root|Out-Null
foreach($entry in (Get-Content C:\SoranixInput\validation\provenance.json -Raw|ConvertFrom-Json)){
  if($entry.arch -notin @('x86','x64')){throw 'Unexpected validation architecture'}
  $source="C:\SoranixInput\validation\$($entry.arch)\vbscript.dll"
  if((Get-FileHash $source).Hash -ne $entry.sha256){throw 'Validation component hash mismatch'}
  $folder=Join-Path $root $entry.arch;New-Item -ItemType Directory -Force $folder|Out-Null
  Copy-Item $source (Join-Path $folder 'vbscript.dll') -Force
  $view=if($entry.arch -eq 'x86'){[Microsoft.Win32.RegistryView]::Registry32}else{[Microsoft.Win32.RegistryView]::Registry64}
  $registry=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::LocalMachine,$view)
  $key=$registry.CreateSubKey('SOFTWARE\Classes\CLSID\{B54F3741-5B07-11cf-A4B0-00AA004A55E8}\InprocServer32')
  try{$key.SetValue('',(Join-Path $folder 'vbscript.dll'));$key.SetValue('ThreadingModel','Both')}finally{$key.Dispose();$registry.Dispose()}
}
