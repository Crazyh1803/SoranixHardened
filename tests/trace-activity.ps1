$ErrorActionPreference='Stop'
try {
  if(!(Test-Path C:\SoranixInput\input-manifest.json)){throw 'Guest input required'}
  $captureName='app-trace-'+[Guid]::NewGuid().ToString('N')
  $out='C:\SoranixResults';$tool='C:\SoranixTools\procmon\Procmon64.exe'
  if((Get-FileHash C:\SoranixInput\runtime\ProcessMonitor.zip).Hash -ne '97330813853E0E514A11EE16A47D4C6FE90148FAE834649839AFB30487CC8B0B'){throw 'Trace tool hash mismatch'}
  Expand-Archive C:\SoranixInput\runtime\ProcessMonitor.zip C:\SoranixTools\procmon -Force
  $sig=Get-AuthenticodeSignature $tool
  if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation'){throw 'Trace tool signature mismatch'}
  Start-Process $tool -ArgumentList "/AcceptEula /Quiet /Minimized /BackingFile $out\$captureName.pml" -WindowStyle Hidden
  Start-Sleep 40
  & $tool /Terminate
  Start-Sleep 3
  $p=Start-Process $tool -ArgumentList "/AcceptEula /Quiet /OpenLog $out\$captureName.pml /SaveAs $out\$captureName.csv" -WindowStyle Hidden -PassThru
  $handle=$p.Handle;if(!$p.WaitForExit(120000)){throw 'Trace export timeout'};$p.Refresh()
  if(!(Test-Path "$out\$captureName.csv")){throw 'Trace CSV unavailable'}
  # Raw trace remains guest-only; summarize no command lines, values or HTTP content.
  $rows=@(Import-Csv "$out\$captureName.csv"|Where-Object {$_.'Process Name' -in @('electron.exe','SoranixHardened.exe')})
  if(!$rows.Count){throw 'No application events captured'}
  $writes=@($rows|Where-Object {$_.Operation -match 'WriteFile|SetEndOfFile|SetRenameInformation|SetDispositionInformation|RegSetValue|RegCreateKey|RegDelete' -and $_.Result -eq 'SUCCESS'})
  $unexpected=@($writes|Where-Object {$_.Path -notmatch '^C:\\Users\\WDAGUtilityAccount\\AppData\\(Roaming\\SoranixHardened|Local\\(Temp|CrashDumps|Microsoft\\Windows\\(INetCache|WebCache)))' -and $_.Path -notmatch '^HK(CU|U)\\.*(SoranixHardened|Internet Settings|Cryptography|MuiCache|Tracing|Uninstall|AppCompatFlags)'})
  $network=@($rows|Where-Object {$_.Operation -match '^TCP|^UDP'})
  $summary=[ordered]@{events=$rows.Count;operations=@($rows|Group-Object Operation|Select-Object Name,Count);successfulWrites=$writes.Count;writePaths=@($writes.Path|Sort-Object -Unique);unexpectedWritePaths=@($unexpected.Path|Sort-Object -Unique);networkPaths=@($network.Path|Sort-Object -Unique);processNames=@($rows.'Process Name'|Sort-Object -Unique);scope='40 seconds of current app activity; raw details retained only inside guest; network paths contain transport endpoints, not request contents'}
  $summary|ConvertTo-Json -Depth 6|Set-Content "$out\activity-summary.json"
  Set-Content "$out\activity.exit" '0'
}catch{$_|Out-String|Set-Content C:\SoranixResults\activity-failure.txt;Set-Content C:\SoranixResults\activity.exit '1'}
