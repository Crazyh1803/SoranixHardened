param([switch]$PreflightOnly)
$ErrorActionPreference = 'Stop'
if (!(Test-Path C:\SoranixInput\input-manifest.json)) { throw 'Prepared Windows Sandbox input mapping required' }
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($identity.User.Value -ne 'S-1-5-18' -and $identity.Name -notmatch '\\WDAGUtilityAccount$') { throw 'Disposable Sandbox identity required' }
$out = 'C:\SoranixResults'
New-Item -ItemType Directory -Force $out | Out-Null
foreach ($name in 'preflight.exit','complete.exit','runtime.exit','failure.txt') { Remove-Item -LiteralPath (Join-Path $out $name) -Force -ErrorAction SilentlyContinue }
$checks = @()
Start-Transcript "$out\transcript.txt"
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  if ($identity.User.Value -ne 'S-1-5-18' -and $identity.Name -notmatch '\\WDAGUtilityAccount$') { throw "Refusing execution outside expected Sandbox identity: $($identity.Name)" }
  $manifest = Get-Content C:\SoranixInput\input-manifest.json -Raw | ConvertFrom-Json
  foreach ($entry in $manifest) {
    $item = Join-Path C:\SoranixInput $entry.path
    if ((Get-FileHash -LiteralPath $item -Algorithm SHA256).Hash -ne $entry.sha256) { throw "Input integrity mismatch: $($entry.path)" }
  }
  $checks += 'input hashes verified'
  # A write attempt must fail; no output share exists.
  $writable = $false
  try { [IO.File]::WriteAllText('C:\SoranixInput\write-probe.txt','probe'); $writable = $true } catch {}
  if ($writable) { throw 'Host input mapping is writable' }
  $checks += 'host input read-only verified'
  $routes = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue)
  $routes += @(Get-NetRoute -DestinationPrefix '::/0' -ErrorAction SilentlyContinue)
  if ($routes.Count) { throw 'Network has a default route' }
  $checks += 'no IPv4 or IPv6 default route'
  if (Test-Path "$env:USERPROFILE\.ssh") { throw 'Unexpected SSH directory' }
  if (Test-Path "$env:USERPROFILE\.npmrc") { throw 'Unexpected npm credentials/config' }
  $sensitive = @(Get-ChildItem Env: | Where-Object Name -Match '(^|_)(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|SSH_AUTH_SOCK|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY)(_|$)')
  if ($sensitive.Count) { throw 'Unexpected credential environment variable; refusing to run application code' }
  Expand-Archive C:\SoranixInput\runtime\node-v24.15.0-win-x64.zip C:\SoranixTools -Force
  $nodeDir = 'C:\SoranixTools\node-v24.15.0-win-x64'
  $env:PATH = "$nodeDir;$env:WINDIR\system32;$env:WINDIR"
  $env:npm_config_userconfig = 'C:\SoranixTools\empty.npmrc'
  $env:npm_config_cache = 'C:\SoranixTools\npm-cache'
  $env:npm_config_ignore_scripts = 'true'
  Set-Content $env:npm_config_userconfig ''
  New-Item -ItemType Directory -Force C:\SoranixBuild | Out-Null
  Get-ChildItem C:\SoranixInput\source -Force | Copy-Item -Destination C:\SoranixBuild -Recurse -Force
  Set-Location C:\SoranixBuild
  $sig = Get-AuthenticodeSignature "$nodeDir\node.exe"
  if ($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch 'OpenJS|Node.js') { throw 'Node signature not trusted' }
  & "$nodeDir\node.exe" --version
  & "$nodeDir\npm.cmd" --version
  & "$nodeDir\node.exe" tests\security-static.cjs *> "$out\static-tests.txt"
  if ($LASTEXITCODE) { throw 'Static regression failed' }
  $checks += 'static regression passed'
  & "$nodeDir\node.exe" tests\skin-security.cjs *> "$out\skin-tests.txt"
  if ($LASTEXITCODE) { throw 'Skin security regression failed' }
  $checks += 'skin security regression passed'
  & "$nodeDir\node.exe" tests\auth-security.cjs *> "$out\auth-tests.txt"
  if ($LASTEXITCODE) { throw 'Authentication security regression failed' }
  $checks += 'authentication security regression passed'
  & "$nodeDir\node.exe" tests\playback-fault.cjs *> "$out\playback-fault-tests.txt"
  if ($LASTEXITCODE) { throw 'Playback fault regression failed' }
  $checks += 'playback fault regression passed'
  & "$nodeDir\node.exe" tests\playback-device.cjs *> "$out\playback-device-tests.txt"
  if ($LASTEXITCODE) { throw 'Playback device regression failed' }
  $checks += 'playback device regression passed'
  New-Item -ItemType Directory -Force node_modules | Out-Null
  $provenance = Get-Content C:\SoranixInput\provenance.json -Raw | ConvertFrom-Json
  foreach ($p in $provenance | Where-Object registryMatch) {
    $dest = Join-Path 'C:\SoranixBuild\node_modules' $p.package
    New-Item -ItemType Directory -Force $dest | Out-Null
    & tar.exe -xf (Join-Path C:\SoranixInput\packages $p.file) -C $dest --strip-components=1
    if ($LASTEXITCODE) { throw "Extraction failed: $($p.package)" }
  }
  New-Item -ItemType Directory -Force node_modules\electron | Out-Null
  & tar.exe -xf C:\SoranixInput\packages\electron-source.tgz -C node_modules\electron --strip-components=1
  if ($LASTEXITCODE) { throw 'Electron source extraction failed' }
  Expand-Archive 'C:\SoranixInput\runtime\electron-v45.2.1+wvcus-win32-x64.zip' C:\SoranixBuild\node_modules\electron\dist -Force
  $electron = 'C:\SoranixBuild\node_modules\electron\dist\electron.exe'
  $electronSig = Get-AuthenticodeSignature $electron
  $electronSig | Select-Object Status,@{n='Signer';e={$_.SignerCertificate.Subject}} | Format-List
  # The pinned castLabs archive contains an unsigned executable. Its hash was
  # checked against the pinned source checksum; this permits isolated testing
  # only, and remains a host-installation provenance blocker.
  if ($electronSig.Status -notin 'Valid','NotSigned') { throw 'Electron signature is present but invalid' }
  Set-Content node_modules\electron\path.txt 'electron.exe' -NoNewline
  $pairs = @(
    @('vendor\butterchurn.min.js','node_modules\butterchurn\lib\butterchurn.min.js'),
    @('vendor\butterchurnPresets.min.js','node_modules\butterchurn-presets\lib\butterchurnPresets.min.js'),
    @('vendor\butterchurnPresetsExtra.min.js','node_modules\butterchurn-presets\lib\butterchurnPresetsExtra.min.js'),
    @('vendor\hls.min.js','node_modules\hls.js\dist\hls.min.js'))
  foreach ($pair in $pairs) {
    if ((Get-FileHash $pair[0]).Hash -ne (Get-FileHash $pair[1]).Hash) { throw "Bundled library differs from locked package: $($pair[0])" }
    Write-Output "Bundled library verified: $($pair[0])"
  }
  $checks += 'all four vendor libraries match locked registry packages'
  # Portable independent package; no rcedit, signing service, MSI or upstream installer.
  New-Item -ItemType Directory -Force C:\SoranixPortable,C:\SoranixPortable\resources\app | Out-Null
  Get-ChildItem node_modules\electron\dist -Force | Copy-Item -Destination C:\SoranixPortable -Recurse -Force
  Get-ChildItem C:\SoranixInput\source -Force | Copy-Item -Destination C:\SoranixPortable\resources\app -Recurse -Force
  Remove-Item -LiteralPath C:\SoranixPortable\resources\default_app.asar -Force -ErrorAction SilentlyContinue
  Set-Content "$out\preflight.exit" '0'
  $checks += 'portable package assembled without signing or installers'
  if ($PreflightOnly) {
    Set-Content "$out\interactive-pending.txt" 'Preflight completed under the isolated system account. Interactive guest login is required for runtime tests.'
    exit 0
  }
  # Instrument the portable copy's entry point, while retaining the original
  # application main.js. Restore package.json byte-for-byte after the test.
  $packageFile = 'C:\SoranixPortable\resources\app\package.json'
  $originalPackage = [IO.File]::ReadAllBytes($packageFile)
  try {
    $instrumented = Get-Content $packageFile -Raw | ConvertFrom-Json
    $instrumented.main = 'tests/runtime-isolated.cjs'
    $instrumented | ConvertTo-Json -Depth 10 | Set-Content $packageFile
    $p = Start-Process -FilePath C:\SoranixPortable\electron.exe -ArgumentList '--disable-gpu' -WorkingDirectory C:\SoranixPortable\resources\app -RedirectStandardOutput "$out\electron-stdout.txt" -RedirectStandardError "$out\electron-stderr.txt" -PassThru
    $processHandle = $p.Handle
    if (!$p.WaitForExit(135000)) { Stop-Process -Id $p.Id -Force; throw 'Runtime timed out' }
    $p.Refresh()
    if ($p.ExitCode -ne 0) { throw "Runtime failed: $($p.ExitCode)" }
    if (!(Test-Path "$out\runtime.exit") -or (Get-Content "$out\runtime.exit") -ne '0') { throw 'Runtime harness did not report success' }
  } finally { [IO.File]::WriteAllBytes($packageFile, $originalPackage) }
  Set-Content "$out\complete.exit" '0'
} catch {
  $_ | Out-String | Set-Content "$out\failure.txt"
  Set-Content "$out\complete.exit" '1'
  exit 1
} finally {
  @{checks=$checks;failure=if(Test-Path "$out\failure.txt"){(Get-Content "$out\failure.txt" -Raw).Substring(0,[Math]::Min(250,(Get-Item "$out\failure.txt").Length))}else{$null}} | ConvertTo-Json -Depth 5 | Set-Content "$out\preflight.json"
  Stop-Transcript
}
