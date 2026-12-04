#Requires -Version 7
# Download and hash-check inert test inputs on the host. Never installs packages
# or executes downloaded tools. Launch the resulting .wsb only for isolated tests.
param([switch]$IncludeOnlineTools)
$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$stage = Join-Path $repo 'sandbox-input'
New-Item -ItemType Directory -Force $stage, "$stage\packages", "$stage\runtime", "$stage\source" | Out-Null
function Download($url,$file) {
  if (!(Test-Path -LiteralPath $file)) { Invoke-WebRequest -Uri $url -OutFile $file }
}
$records = @()
$lock = Get-Content "$repo\package-lock.json" -Raw | ConvertFrom-Json -AsHashtable
foreach ($entry in $lock.packages.GetEnumerator()) {
  $p = $entry.Value
  if (!$p.resolved -or !$p.resolved.StartsWith('https://registry.npmjs.org/')) { continue }
  $uri = [uri]$p.resolved
  if ($uri.Host -ne 'registry.npmjs.org' -or $uri.Scheme -ne 'https' -or !$p.integrity.StartsWith('sha512-')) { throw 'Unexpected package origin or integrity' }
  $name = $entry.Key -replace '^node_modules/', ''
  $metaUrl = 'https://registry.npmjs.org/' + [uri]::EscapeDataString($name) + '/' + $p.version
  $meta = Invoke-RestMethod $metaUrl
  if ($meta.dist.integrity -ne $p.integrity -or $meta.dist.tarball -ne $p.resolved) { throw "Registry/lock mismatch: $name" }
  $file = Join-Path "$stage\packages" (($name -replace '[/@]','_') + '-' + $p.version + '.tgz')
  Download $p.resolved $file
  $bytes = [IO.File]::ReadAllBytes($file)
  $actual = 'sha512-' + [Convert]::ToBase64String([Security.Cryptography.SHA512]::HashData($bytes))
  if ($actual -ne $p.integrity) { throw "Package integrity failed: $name" }
  $records += [ordered]@{package=$name;version=$p.version;url=$p.resolved;file=(Split-Path $file -Leaf);integrity=$actual;registryMatch=$true}
  Write-Output "Verified $name $($p.version)"
}
$commit = 'ab2120c6a5d49d412bcb2b7e3f9c9c3e74cb0243'
Download "https://codeload.github.com/castlabs/electron-releases/tar.gz/$commit" "$stage\packages\electron-source.tgz"
Download "https://raw.githubusercontent.com/castlabs/electron-releases/$commit/checksums.json" "$stage\runtime\electron-checksums.json"
$checksums = Get-Content "$stage\runtime\electron-checksums.json" -Raw | ConvertFrom-Json
$electronZip = 'electron-v45.2.1+wvcus-win32-x64.zip'
Download "https://github.com/castlabs/electron-releases/releases/download/v45.2.1%2Bwvcus/$electronZip" "$stage\runtime\$electronZip"
$actual = (Get-FileHash "$stage\runtime\$electronZip" -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -ne $checksums.$electronZip) { throw 'Electron checksum mismatch' }
$records += @{package='castlabs-electron-runtime';version='45.2.1+wvcus';sha256=$actual;commit=$commit;file=$electronZip}
$nodeZip = 'node-v24.15.0-win-x64.zip'
Download 'https://nodejs.org/dist/v24.15.0/SHASUMS256.txt' "$stage\runtime\node-SHASUMS256.txt"
Download "https://nodejs.org/dist/v24.15.0/$nodeZip" "$stage\runtime\$nodeZip"
$actual = (Get-FileHash "$stage\runtime\$nodeZip" -Algorithm SHA256).Hash.ToLowerInvariant()
if (!(Select-String -LiteralPath "$stage\runtime\node-SHASUMS256.txt" -SimpleMatch "$actual  $nodeZip")) { throw 'Node checksum mismatch' }
$records += @{package='node';version='24.15.0';sha256=$actual;file=$nodeZip}
$records | ConvertTo-Json -Depth 10 | Set-Content "$stage\provenance.json" -Encoding utf8
if($IncludeOnlineTools){
  Download 'https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip' "$stage\runtime\python-3.13.17-embed-amd64.zip"
  if((Get-FileHash "$stage\runtime\python-3.13.17-embed-amd64.zip").Hash -ne '9E35319BFFEDAB8B36AD44D8F377CB4F1733BCEC257A0B6D04D94F01486DDB38'){throw 'Python hash mismatch'}
  New-Item -ItemType Directory -Force "$stage\evs-wheels"|Out-Null
  Copy-Item "$PSScriptRoot\evs-inputs.json" "$stage\evs-provenance.json" -Force
  foreach($wheel in (Get-Content "$PSScriptRoot\evs-inputs.json" -Raw|ConvertFrom-Json)){
    if(([uri]$wheel.url).Host -ne 'files.pythonhosted.org' -or ([uri]$wheel.url).Scheme -ne 'https'){throw 'Unexpected wheel source'}
    $file=Join-Path "$stage\evs-wheels" $wheel.file;Download $wheel.url $file
    if((Get-FileHash $file).Hash -ne $wheel.sha256){throw 'EVS wheel hash mismatch'}
  }
  Download 'https://github.com/wixtoolset/wix3/releases/download/wix3141rtm/wix314-binaries.zip' "$stage\runtime\wix314-binaries.zip"
  if((Get-FileHash "$stage\runtime\wix314-binaries.zip").Hash -ne '6AC824E1642D6F7277D0ED7EA09411A508F6116BA6FAE0AA5F2C7DAA2FF43D31'){throw 'WiX hash mismatch'}
  $baseline=& git -C $repo show '5d7ea63b26791ea93e62ce60ccac00264e24001e:app.js'
  if($LASTEXITCODE){throw 'Previous reviewed source commit is required for application-upgrade testing'}
  $baseline|Set-Content "$stage\baseline-app.js" -Encoding utf8
}
$sourceFiles = Get-Content "$repo\scripts\sandbox-source-files.json" -Raw | ConvertFrom-Json
foreach ($relative in $sourceFiles) {
  if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|[/\\])(\.\.|\.git|\.env|\.npmrc|\.ssh)([/\\]|$)') { throw 'Unsafe source inventory entry' }
  $source = Join-Path $repo $relative
  if (!(Test-Path -LiteralPath $source -PathType Leaf)) { throw "Missing reviewed source file: $relative" }
  $destination = Join-Path "$stage\source" $relative
  New-Item -ItemType Directory -Force (Split-Path -Parent $destination) | Out-Null
  Copy-Item -LiteralPath $source -Destination $destination -Force
}
foreach ($file in Get-ChildItem "$stage\source" -File -Recurse -Force) {
  $relative = [IO.Path]::GetRelativePath("$stage\source", $file.FullName).Replace('\','/')
  if ($relative -notin $sourceFiles) { throw "Unreviewed staged source file; use a fresh staging directory: $relative" }
}
Copy-Item "$repo\scripts\test-sandbox.ps1" "$stage\startup.ps1" -Force
$entries = @(Get-ChildItem $stage -File -Recurse | Where-Object Name -ne 'input-manifest.json' | ForEach-Object { @{path=[IO.Path]::GetRelativePath($stage,$_.FullName);sha256=(Get-FileHash -LiteralPath $_.FullName).Hash} })
$entries | ConvertTo-Json -Depth 5 | Set-Content "$stage\input-manifest.json"
$escaped = [Security.SecurityElement]::Escape($stage)
$config = "<Configuration><VGpu>Disable</VGpu><Networking>Disable</Networking><ClipboardRedirection>Disable</ClipboardRedirection><AudioInput>Disable</AudioInput><VideoInput>Disable</VideoInput><PrinterRedirection>Disable</PrinterRedirection><MemoryInMB>4096</MemoryInMB><MappedFolders><MappedFolder><HostFolder>$escaped</HostFolder><SandboxFolder>C:\SoranixInput</SandboxFolder><ReadOnly>true</ReadOnly></MappedFolder></MappedFolders><LogonCommand><Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File C:\SoranixInput\startup.ps1</Command></LogonCommand></Configuration>"
$config | Set-Content "$repo\Soranix-Offline-Test.wsb"
Write-Output 'All staged downloads verified against their recorded publisher hashes. No package scripts executed.'

