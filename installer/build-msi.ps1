param(
  [Parameter(Mandatory=$true)][string]$PayloadDirectory,
  [Parameter(Mandatory=$true)][string]$WixDirectory,
  [Parameter(Mandatory=$true)][string]$OutputDirectory
)
$ErrorActionPreference='Stop'
if(!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\WDAGUtilityAccount$'){throw 'Installer creation is allowed only in the prepared disposable guest.'}
$root=Split-Path -Parent $PSScriptRoot
$payload=[IO.Path]::GetFullPath($PayloadDirectory)
$catalog=Get-Content "$payload\payload-hashes.json" -Raw|ConvertFrom-Json
foreach($entry in $catalog){
  if([IO.Path]::IsPathRooted($entry.path) -or $entry.path -match '(^|[/\\])\.\.([/\\]|$)'){throw 'Unsafe payload manifest path'}
  if((Get-FileHash -LiteralPath (Join-Path $payload $entry.path)).Hash -ne $entry.sha256){throw 'Payload changed since assembly'}
}
foreach($file in Get-ChildItem -LiteralPath $payload -File -Recurse -Force){
  $relative=$file.FullName.Substring($payload.Length+1)
  if($relative -ne 'payload-hashes.json' -and $relative -notin $catalog.path){throw "Unreviewed payload file: $relative"}
}
$pkg=Get-Content "$payload\resources\app\package.json" -Raw|ConvertFrom-Json
if($pkg.main -ne 'main.js' -or $pkg.name -ne 'soranix-hardened'){throw 'Unexpected application payload'}
New-Item -ItemType Directory -Force $OutputDirectory|Out-Null
$obj=Join-Path $OutputDirectory 'obj';New-Item -ItemType Directory -Force $obj|Out-Null
function Tool($name,$arguments){& (Join-Path $WixDirectory $name) @arguments;if($LASTEXITCODE){throw "$name failed: $LASTEXITCODE"}}
Tool heat.exe @('dir',$payload,'-nologo','-cg','AppFiles','-dr','INSTALLFOLDER','-srd','-ag','-sfrag','-sreg','-var','var.SourceDir','-out',"$obj\files.wxs")
& "$PSScriptRoot\prepare-files.ps1" -Path "$obj\files.wxs"
Tool candle.exe @('-nologo','-arch','x64','-ext','WixUIExtension',"-dSourceDir=$payload","-dVersion=$($pkg.version)","-dIconFile=$root\icons\soranix.ico","-dLicenseFile=$root\installer\License.rtf",'-out',"$obj\","$PSScriptRoot\Soranix.wxs","$obj\files.wxs")
$msi=Join-Path $OutputDirectory "SoranixHardened-$($pkg.version).msi"
Tool light.exe @('-nologo','-ext','WixUIExtension','-spdb','-out',$msi,"$obj\Soranix.wixobj","$obj\files.wixobj")
Get-FileHash -LiteralPath $msi
