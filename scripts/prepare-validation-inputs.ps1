param([Parameter(Mandatory=$true)][string]$StagingDirectory)
$ErrorActionPreference='Stop'
# Copies inert Microsoft Windows components for the guest validation tools only.
# No host registration, feature installation or security setting is changed.
$root=Join-Path ([IO.Path]::GetFullPath($StagingDirectory)) 'validation'
$records=@()
foreach($pair in @(@('x86','SysWOW64'),@('x64','System32'))){
  $source=Join-Path $env:WINDIR ($pair[1]+'\vbscript.dll')
  $signature=Get-AuthenticodeSignature -LiteralPath $source
  if($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Microsoft Windows'){throw 'Validation component lacks a trusted Windows signature'}
  $folder=Join-Path $root $pair[0];New-Item -ItemType Directory -Force $folder|Out-Null
  Copy-Item -LiteralPath $source -Destination (Join-Path $folder 'vbscript.dll') -Force
  $records+=@{arch=$pair[0];sha256=(Get-FileHash $source).Hash;signer=$signature.SignerCertificate.Subject;source='Local Windows signed system DLL; copied as inert data for guest-only validation'}
}
$records|ConvertTo-Json|Set-Content (Join-Path $root 'provenance.json') -Encoding UTF8
