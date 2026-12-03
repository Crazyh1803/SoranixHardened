$ErrorActionPreference = 'Stop'
if (!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\WDAGUtilityAccount$') { throw 'Disposable signed-in Windows Sandbox required' }
$out='C:\SoranixResults'
$checks=@()
function Check($condition,$name){if(!$condition){throw $name};$script:checks+=$name}
function RunTool($exe,$arguments){& $exe @arguments *> "$out\tool-last.txt";if($LASTEXITCODE){throw "Tool failed: $(Split-Path $exe -Leaf) $LASTEXITCODE"}}
try {
  Check ((Get-FileHash C:\SoranixInput\runtime\wix314-binaries.zip).Hash -eq '6AC824E1642D6F7277D0ED7EA09411A508F6116BA6FAE0AA5F2C7DAA2FF43D31') 'WiX input hash'
  Expand-Archive C:\SoranixInput\runtime\wix314-binaries.zip C:\SoranixTools\wix3 -Force
  $wix='C:\SoranixTools\wix3'
  [xml]$xml=Get-Content C:\SoranixInput\source\installer\Soranix.wxs -Raw
  $ns=New-Object Xml.XmlNamespaceManager($xml.NameTable);$ns.AddNamespace('w','http://schemas.microsoft.com/wix/2006/wi')
  $product=$xml.SelectSingleNode('//w:Product',$ns)
  Check ($product.UpgradeCode -ne '6B1E2C7A-4F7D-4C1B-9E52-3A8D2F0C9B41') 'Independent fork upgrade identity'
  Check ($xml.SelectSingleNode('//w:Directory[@Id="INSTALLFOLDER"]',$ns).Name -eq 'SoranixHardened') 'Independent fork directory'
  Check ($xml.SelectNodes('//w:CustomAction|//w:Directory[@Id="OLDNAMEFOLDER"]',$ns).Count -eq 0) 'No auto-launch action or legacy migration directory'
  foreach($key in $xml.SelectNodes('//w:RegistryValue',$ns)){Check ($key.Key -eq 'Software\SoranixHardened') 'Fork registry namespace'}
  $payload='C:\SoranixMsiPayload';New-Item -ItemType Directory -Force $payload,"$payload\resources\app",C:\SoranixMsiObj | Out-Null
  Get-ChildItem C:\SoranixBuild\node_modules\electron\dist -Force|Copy-Item -Destination $payload -Recurse -Force
  Copy-Item "$payload\electron.exe" "$payload\SoranixHardened.exe" -Force; Remove-Item "$payload\electron.exe" -Force
  Remove-Item "$payload\resources\default_app.asar" -Force
  $root='C:\SoranixInput\source';$appDir="$payload\resources\app"
  foreach($name in 'main.js','preload.js','index.html','app.js','ytm.js','ytm-bridge.js','eq-frame.js','skin.js','versions.js','style.css','manifest.json','icons','vendor'){Copy-Item (Join-Path $root $name) $appDir -Recurse -Force}
  @{name='soranix-hardened';productName='Soranix Hardened';version='1.0.339';main='main.js'}|ConvertTo-Json|Set-Content "$appDir\package.json"
  $fixture=Join-Path $env:LOCALAPPDATA 'Programs\Soranix';New-Item -ItemType Directory -Force $fixture|Out-Null;Set-Content "$fixture\isolation-sentinel.txt" 'upstream-fixture'
  $obj='C:\SoranixMsiObj'
  RunTool "$wix\heat.exe" @('dir',$payload,'-nologo','-cg','AppFiles','-dr','INSTALLFOLDER','-srd','-ag','-sfrag','-sreg','-var','var.SourceDir','-out',"$obj\files.wxs")
  (Get-Content "$obj\files.wxs" -Raw).Replace('<Component ','<Component Win64="yes" ')|Set-Content "$obj\files.wxs"
  foreach($version in '1.0.339','1.0.340'){
    if (!(Test-Path "$out\SoranixHardened-$version.msi")) {
    RunTool "$wix\candle.exe" @('-nologo','-arch','x64','-ext','WixUIExtension',"-dSourceDir=$payload","-dVersion=$version","-dIconFile=$root\icons\soranix.ico","-dLicenseFile=$root\installer\License.rtf",'-out',"$obj\","$root\installer\Soranix.wxs","$obj\files.wxs")
    # Existing per-user authoring is tested with ICE validation disabled; this
    # limitation is recorded and must be resolved before installer approval.
    $msi="$out\SoranixHardened-$version.msi"
    RunTool "$wix\light.exe" @('-nologo','-sval','-ext','WixUIExtension','-spdb','-out',$msi,"$obj\Soranix.wixobj","$obj\files.wixobj")
    }
    $msi="$out\SoranixHardened-$version.msi"
    $p=Start-Process msiexec.exe -ArgumentList "/i $msi /qn /norestart /l*v $out\install-$version.log" -PassThru;$handle=$p.Handle
    if(!$p.WaitForExit(600000)){throw 'Installer timeout'};$p.Refresh();Check ($p.ExitCode -eq 0) "Install/upgrade $version"
    Check (Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\SoranixHardened\SoranixHardened.exe')) "Fork executable exists $version"
    Check ((Get-Content "$fixture\isolation-sentinel.txt") -eq 'upstream-fixture') "Upstream fixture preserved $version"
    Check (@(Get-Process SoranixHardened -ErrorAction SilentlyContinue).Count -eq 0) "No automatic application launch $version"
  }
  $p=Start-Process msiexec.exe -ArgumentList "/x $out\SoranixHardened-1.0.340.msi /qn /norestart /l*v $out\uninstall.log" -PassThru;$handle=$p.Handle
  if(!$p.WaitForExit(600000)){throw 'Uninstaller timeout'};$p.Refresh();Check ($p.ExitCode -eq 0) 'Uninstall succeeded'
  Check (!(Test-Path (Join-Path $env:LOCALAPPDATA 'Programs\SoranixHardened\SoranixHardened.exe'))) 'Fork executable removed'
  Check ((Get-Content "$fixture\isolation-sentinel.txt") -eq 'upstream-fixture') 'Upstream fixture preserved after uninstall'
  Set-Content "$out\installer.exit" '0'
} catch { $_|Out-String|Set-Content "$out\installer-failure.txt";Set-Content "$out\installer.exit" '1' }
finally { @{checks=$checks;count=$checks.Count}|ConvertTo-Json -Depth 6|Set-Content "$out\installer-checks.json" }
