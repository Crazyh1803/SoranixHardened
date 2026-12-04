param(
  [Parameter(Mandatory=$true)][string]$RuntimeDirectory,
  [Parameter(Mandatory=$true)][string]$SignatureFile,
  [Parameter(Mandatory=$true)][string]$OutputDirectory
)
$ErrorActionPreference='Stop'
# Data-only assembly. Never invokes an installer, modifies the native executable,
# downloads packages, copies a user profile or starts the resulting application.
$root=Split-Path -Parent $PSScriptRoot
$runtime=[IO.Path]::GetFullPath($RuntimeDirectory)
$destination=[IO.Path]::GetFullPath($OutputDirectory)
if(Test-Path -LiteralPath $destination){throw 'Use a new empty output path'}
if($destination.StartsWith($runtime+'\',[StringComparison]::OrdinalIgnoreCase) -or $destination -eq $runtime){throw 'Output overlaps runtime input'}
$catalog=Get-Content "$PSScriptRoot\runtime-file-hashes.json" -Raw|ConvertFrom-Json
foreach($entry in $catalog){
  if([IO.Path]::IsPathRooted($entry.path) -or $entry.path -match '(^|[/\\])\.\.([/\\]|$)'){throw 'Invalid runtime catalog path'}
  if((Get-FileHash -LiteralPath (Join-Path $runtime $entry.path)).Hash -ne $entry.sha256){throw "Runtime mismatch: $($entry.path)"}
}
if((Get-FileHash -LiteralPath $SignatureFile).Hash -ne '5FA221EE81BA266831C25883D978431CABD80DDD4A4514A607B580CF744312E1'){throw 'Production signature differs from the verified artifact'}
# The signature is pinned to the guest-verified artifact. Check its certificate
# expiry too; this is not a replacement for EVS verification during re-signing.
$bytes=[IO.File]::ReadAllBytes($SignatureFile);$offset=1;$certificate=$null
if($bytes[0] -ne 0){throw 'Unsupported signature format'}
while($offset -lt $bytes.Length){
  $tag=$bytes[$offset++];$size=0;$shift=0
  do{if($offset -ge $bytes.Length -or $shift -gt 28){throw 'Malformed signature'};$value=$bytes[$offset++];$size=$size -bor (($value -band 127) -shl $shift);$shift+=7}while($value -band 128)
  if($size -lt 1 -or $size -gt ($bytes.Length-$offset)){throw 'Malformed signature entry'}
  if($tag -eq 1){$certificate=[Security.Cryptography.X509Certificates.X509Certificate2]::new([byte[]]$bytes[$offset..($offset+$size-1)])}
  $offset+=$size
}
if(!$certificate -or $certificate.NotAfter.ToUniversalTime() -lt [DateTime]::UtcNow.AddDays(1)){throw 'Streaming certificate expires too soon; isolated re-signing and verification required'}
New-Item -ItemType Directory -Path $destination|Out-Null
foreach($entry in $catalog){
  $target=Join-Path $destination $entry.path
  New-Item -ItemType Directory -Force (Split-Path -Parent $target)|Out-Null
  Copy-Item -LiteralPath (Join-Path $runtime $entry.path) -Destination $target
}
Move-Item "$destination\electron.exe" "$destination\SoranixHardened.exe"
Copy-Item -LiteralPath $SignatureFile -Destination "$destination\SoranixHardened.exe.sig"
$appDir="$destination\resources\app";New-Item -ItemType Directory -Force $appDir|Out-Null
foreach($name in 'main.js','preload.js','index.html','app.js','ytm.js','ytm-bridge.js','eq-frame.js','skin.js','versions.js','style.css','manifest.json','icons','vendor'){
  Copy-Item -LiteralPath (Join-Path $root $name) -Destination $appDir -Recurse
}
$pkg=Get-Content "$root\package.json" -Raw|ConvertFrom-Json
@{name='soranix-hardened';productName='Soranix Hardened';version=$pkg.version;main='main.js';description=$pkg.description}|ConvertTo-Json|Set-Content "$appDir\package.json" -Encoding UTF8
$records=@(Get-ChildItem $destination -File -Recurse|ForEach-Object {@{path=$_.FullName.Substring($destination.Length+1);sha256=(Get-FileHash -LiteralPath $_.FullName).Hash}})
$records|ConvertTo-Json -Depth 4|Set-Content "$destination\payload-hashes.json" -Encoding UTF8
Write-Output "Assembled reviewed $($pkg.version) payload. Application was not started."
