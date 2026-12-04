$ErrorActionPreference='Stop'
if (!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\WDAGUtilityAccount$') {throw 'Prepared disposable Windows Sandbox required'}
try {
  & C:\SoranixInput\source\scripts\test-online-sandbox.ps1 -PrepareOnly
  if (!(Test-Path C:\SoranixResults\online-ready.exit) -or (Get-Content C:\SoranixResults\online-ready.exit) -ne '0') {throw 'Contained network setup failed'}
  $zip='C:\SoranixInput\runtime\python-3.13.17-embed-amd64.zip'
  if ((Get-FileHash $zip).Hash -ne '9E35319BFFEDAB8B36AD44D8F377CB4F1733BCEC257A0B6D04D94F01486DDB38') {throw 'Python publisher checksum mismatch'}
  Expand-Archive $zip C:\SoranixTools\python
  if ((Get-AuthenticodeSignature C:\SoranixTools\python\python.exe).Status -ne 'Valid') {throw 'Python signature verification failed'}
  $site='C:\SoranixTools\python\Lib\site-packages';New-Item -ItemType Directory -Force $site,C:\SoranixEvsPrivate|Out-Null
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  foreach($wheel in (Get-Content C:\SoranixInput\evs-provenance.json -Raw|ConvertFrom-Json)){
    $file=Join-Path C:\SoranixInput\evs-wheels $wheel.file
    if((Get-FileHash $file).Hash -ne $wheel.sha256){throw 'EVS wheel hash mismatch'}
    $archive=[IO.Compression.ZipFile]::OpenRead($file)
    try {foreach($entry in $archive.Entries){
      $dest=[IO.Path]::GetFullPath((Join-Path $site $entry.FullName))
      if(!$dest.StartsWith($site+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Invalid wheel path'}
      if(!$entry.Name){New-Item -ItemType Directory -Force $dest|Out-Null;continue}
      New-Item -ItemType Directory -Force (Split-Path -Parent $dest)|Out-Null
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$dest,$true)
    }}finally{$archive.Dispose()}
  }
  @('python313.zip','.','Lib\site-packages','import site')|Set-Content C:\SoranixTools\python\python313._pth -Encoding ASCII
  $env:EVS_CONFIG_FILE='C:\SoranixEvsPrivate\config.json';$env:EVS_CACHE_FILE='C:\SoranixEvsPrivate\cache.json'
  & C:\SoranixTools\python\python.exe -m castlabs_evs.vmp -n verify-pkg -M 1 C:\SoranixOnline *> C:\SoranixResults\vmp-before.txt
  Set-Content C:\SoranixResults\vmp-before.exit $LASTEXITCODE
  Copy-Item C:\SoranixInput\source\scripts\test-evs-account.ps1 C:\SoranixResults\test-evs-account.ps1
  Start-Process powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-NoExit','-File','C:\SoranixResults\test-evs-account.ps1' -WindowStyle Normal
  Set-Content C:\SoranixResults\evs-setup.exit '0'
}catch{$_|Out-String|Set-Content C:\SoranixResults\evs-setup-failure.txt;Set-Content C:\SoranixResults\evs-setup.exit '1';exit 1}
