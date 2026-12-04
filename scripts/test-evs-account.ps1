$ErrorActionPreference='Stop'
if (!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\WDAGUtilityAccount$') {throw 'Prepared disposable Windows Sandbox required'}
$python='C:\SoranixTools\python\python.exe'
$env:EVS_CONFIG_FILE='C:\SoranixEvsPrivate\config.json';$env:EVS_CACHE_FILE='C:\SoranixEvsPrivate\cache.json'
Write-Host 'Create your castLabs EVS account below. Enter details here, not in chat.'
Write-Host 'The email verification code is entered here as part of signup.'
Write-Host 'After signup, this script requests and verifies a streaming VMP signature for the public Electron executable. It does not upload application source or profile data.'
& $python -m castlabs_evs.account signup
if($LASTEXITCODE){Set-Content C:\SoranixResults\evs-account.exit '1';Write-Host 'Account setup did not complete.';return}
Set-Content C:\SoranixResults\evs-account.exit '0'
$before=(Get-FileHash C:\SoranixOnline\electron.exe).Hash
& $python -m castlabs_evs.vmp -n sign-pkg -M 1 C:\SoranixOnline
if($LASTEXITCODE){Set-Content C:\SoranixResults\evs-signing.exit '1';Write-Host 'Signing failed. Leave this window open for diagnosis.';return}
& $python -m castlabs_evs.vmp -n verify-pkg -M 1 C:\SoranixOnline *> C:\SoranixResults\vmp-after.txt
if($LASTEXITCODE -or (Get-FileHash C:\SoranixOnline\electron.exe).Hash -ne $before){Set-Content C:\SoranixResults\evs-signing.exit '1';Write-Host 'Signature or executable integrity verification failed.';return}
Set-Content C:\SoranixResults\evs-signing.exit '0'
Write-Host 'Production streaming VMP signature verified. Return to the chat and say signing finished.'
