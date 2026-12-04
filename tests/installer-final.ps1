$ErrorActionPreference='Stop'
if(!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\WDAGUtilityAccount$'){throw 'Disposable guest required'}
$out='C:\SoranixResults';$checks=@();$wix='C:\SoranixTools\wix3';$payload='C:\SoranixMsiPayload';$obj='C:\SoranixFinalObj';$root='C:\SoranixInput\source'
$install=Join-Path $env:LOCALAPPDATA 'Programs\SoranixHardened'
function Check($ok,$name){if(!$ok){throw $name};$script:checks+=$name}
function Tool($exe,$arguments,$log){& $exe @arguments *> "$out\$log";if($LASTEXITCODE){throw "Tool failed: $log ($LASTEXITCODE)"}}
function Msi($options,$log){$p=Start-Process msiexec.exe -ArgumentList "$options /qn /norestart /l*v $out\$log" -PassThru;$handle=$p.Handle;if(!$p.WaitForExit(600000)){throw 'Installer timeout'};$p.Refresh();return $p.ExitCode}
function StopApp{Get-Process electron,SoranixHardened -ErrorAction SilentlyContinue|Where-Object {$_.Path -like 'C:\SoranixOnline\*' -or $_.Path -like "$install\*"}|Stop-Process -Force;Start-Sleep 2}
function LaunchCheck($label){
  Start-Process "$install\SoranixHardened.exe" -ArgumentList '--disable-gpu' -WorkingDirectory $install
  $ready=$false;for($i=0;$i -lt 30;$i++){Start-Sleep 1;try{$r=Invoke-WebRequest http://127.0.0.1:8888/ -UseBasicParsing;if($r.StatusCode -eq 200){$ready=$true;break}}catch{}}
  Check $ready "$label UI served";StopApp
}
try{
  StopApp
  Check ((Get-FileHash C:\SoranixInput\runtime\wix314-binaries.zip).Hash -eq '6AC824E1642D6F7277D0ED7EA09411A508F6116BA6FAE0AA5F2C7DAA2FF43D31') 'WiX publisher archive hash'
  if(!(Test-Path "$wix\light.exe")){Expand-Archive C:\SoranixInput\runtime\wix314-binaries.zip $wix -Force}
  if(!(Test-Path "$payload\SoranixHardened.exe")){
    New-Item -ItemType Directory -Force $payload|Out-Null
    Get-ChildItem C:\SoranixOnline -Force|Copy-Item -Destination $payload -Recurse -Force
    Move-Item "$payload\electron.exe" "$payload\SoranixHardened.exe"
    Move-Item "$payload\electron.exe.sig" "$payload\SoranixHardened.exe.sig"
  }
  New-Item -ItemType Directory -Force $obj|Out-Null
  # Include only the reviewed runtime and production app payload, never test code.
  $appDir="$payload\resources\app"
  Remove-Item -LiteralPath $appDir -Recurse -Force
  New-Item -ItemType Directory -Force $appDir|Out-Null
  foreach($name in 'main.js','preload.js','index.html','app.js','ytm.js','ytm-bridge.js','eq-frame.js','skin.js','versions.js','style.css','manifest.json','icons','vendor'){Copy-Item (Join-Path $root $name) $appDir -Recurse -Force}
  $current=[IO.File]::ReadAllBytes("$appDir\app.js")
  $expectedExe='5E4A1C7F6E5C821B7CDA28306E5DE6E0CA56D352CB8650191AA354F06DCCF860'
  Check ((Get-FileHash "$payload\SoranixHardened.exe").Hash -eq $expectedExe) 'Exact signed native executable retained'
  Tool C:\SoranixTools\python\python.exe @('-m','castlabs_evs.vmp','-n','verify-pkg','-M','1',$payload) 'final-payload-vmp.txt'
  Check $true 'Renamed payload production VMP verification'
  $fixture=Join-Path $env:LOCALAPPDATA 'Programs\Soranix';New-Item -ItemType Directory -Force $fixture|Out-Null;Set-Content "$fixture\isolation-sentinel.txt" 'upstream-fixture'
  $profile=Join-Path $env:APPDATA 'SoranixHardened';New-Item -ItemType Directory -Force $profile|Out-Null;Set-Content "$profile\installer-preservation-sentinel.txt" 'user-data'
  foreach($version in '1.0.339','1.0.340','1.0.341'){
    if($version -eq '1.0.339'){Copy-Item C:\SoranixInput\baseline-app.js "$appDir\app.js" -Force}else{[IO.File]::WriteAllBytes("$appDir\app.js",$current)}
    @{name='soranix-hardened';productName='Soranix Hardened';version=$version;main='main.js'}|ConvertTo-Json|Set-Content "$appDir\package.json"
    $src=Get-Content "$root\installer\Soranix.wxs" -Raw
    # Test-only failure occurs after files have changed, inside the MSI transaction.
    if($version -eq '1.0.341'){
      Add-Content "$appDir\app.js" '// rollback-test payload'
      $src=$src.Replace('</Product>','<CustomAction Id="FailUpgradeTest" Error="Injected rollback test" /><InstallExecuteSequence><Custom Action="FailUpgradeTest" After="InstallFiles">NOT Installed</Custom></InstallExecuteSequence></Product>')
    }
    $src.Replace('CompressionLevel="high"','CompressionLevel="medium"')|Set-Content "$obj\product.wxs"
    Tool "$wix\heat.exe" @('dir',$payload,'-nologo','-cg','AppFiles','-dr','INSTALLFOLDER','-srd','-ag','-sfrag','-sreg','-var','var.SourceDir','-out',"$obj\files.wxs") "heat-$version.txt"
    & "$root\installer\prepare-files.ps1" -Path "$obj\files.wxs"
    Tool "$wix\candle.exe" @('-nologo','-arch','x64','-ext','WixUIExtension',"-dSourceDir=$payload","-dVersion=$version","-dIconFile=$root\icons\soranix.ico","-dLicenseFile=$root\installer\License.rtf",'-out',"$obj\","$obj\product.wxs","$obj\files.wxs") "candle-$version.txt"
    $msi="$out\SoranixHardened-final-$version.msi"
    Tool "$wix\light.exe" @('-nologo','-ext','WixUIExtension','-spdb','-out',$msi,"$obj\product.wixobj","$obj\files.wixobj") "ice-$version.txt"
    Check $true "Full ICE validation $version"
    if($version -eq '1.0.341'){
      Check ((Msi "/i $msi" 'rollback.log') -eq 1603) 'Injected upgrade failure returned 1603'
      Check ((Get-Content "$install\resources\app\package.json" -Raw|ConvertFrom-Json).version -eq '1.0.340') 'Rollback restored previous product version'
      Check ((Get-FileHash "$install\resources\app\app.js").Hash -eq $currentHash) 'Rollback restored previous application bytes'
      LaunchCheck 'Rolled-back application'
    }else{
      Check ((Msi "/i $msi" "install-final-$version.log") -eq 0) "Install/upgrade $version"
      Check ((Get-Content "$install\resources\app\package.json" -Raw|ConvertFrom-Json).version -eq $version) "Installed real application version $version"
      Check (@(Get-Process SoranixHardened -ErrorAction SilentlyContinue).Count -eq 0) "No automatic application launch $version"
      Check ((Get-FileHash "$install\SoranixHardened.exe").Hash -eq $expectedExe) "Installed executable integrity $version"
      Tool C:\SoranixTools\python\python.exe @('-m','castlabs_evs.vmp','-n','verify-pkg','-M','1',$install) "installed-vmp-$version.txt"
      Check $true "Installed production VMP signature $version"
      LaunchCheck "Installed $version"
      if($version -eq '1.0.340'){
        $currentHash=(Get-FileHash "$install\resources\app\app.js").Hash
        Remove-Item "$install\resources\app\style.css" -Force
        Check ((Msi "/fa $msi" 'repair-final.log') -eq 0) 'Repair succeeded'
        Check ((Get-FileHash "$install\resources\app\style.css").Hash -eq (Get-FileHash "$root\style.css").Hash) 'Repair restored missing application file'
        Check ((Msi "/i $out\SoranixHardened-final-1.0.339.msi" 'downgrade.log') -eq 1603) 'Downgrade rejected'
      }
    }
    Check ((Get-Content "$fixture\isolation-sentinel.txt") -eq 'upstream-fixture') "Upstream preserved $version"
    Check ((Get-Content "$profile\installer-preservation-sentinel.txt") -eq 'user-data') "User data preserved $version"
  }
  Check ((Msi "/x $out\SoranixHardened-final-1.0.340.msi" 'uninstall-final.log') -eq 0) 'Uninstall succeeded'
  Check (!(Test-Path "$install\SoranixHardened.exe")) 'Uninstall removed executable'
  Check (!(Test-Path "$env:USERPROFILE\Desktop\Soranix Hardened.lnk")) 'Uninstall removed desktop shortcut'
  Check (!(Test-Path "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Soranix Hardened.lnk")) 'Uninstall removed Start menu shortcut'
  Check ((Get-Content "$fixture\isolation-sentinel.txt") -eq 'upstream-fixture') 'Uninstall preserved upstream'
  Check ((Get-Content "$profile\installer-preservation-sentinel.txt") -eq 'user-data') 'Uninstall preserved user data'
  Set-Content "$out\installer-final.exit" '0'
}catch{$_|Out-String|Set-Content "$out\installer-final-failure.txt";Set-Content "$out\installer-final.exit" '1'}
finally{@{checks=$checks;count=$checks.Count}|ConvertTo-Json -Depth 6|Set-Content "$out\installer-final-checks.json"}
