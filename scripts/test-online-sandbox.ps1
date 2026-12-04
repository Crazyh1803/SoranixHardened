param([switch]$PrepareOnly)
$ErrorActionPreference='Stop'
if (!(Test-Path C:\SoranixInput\input-manifest.json) -or [Security.Principal.WindowsIdentity]::GetCurrent().Name -notmatch '\\WDAGUtilityAccount$') {throw 'Prepared disposable Windows Sandbox required'}
$out='C:\SoranixResults';New-Item -ItemType Directory -Force $out|Out-Null
try {
  $writable=$false;try{[IO.File]::WriteAllText('C:\SoranixInput\online-write-probe.txt','probe');$writable=$true}catch{}
  if($writable){throw 'Input mapping is writable'}
  foreach($e in (Get-Content C:\SoranixInput\input-manifest.json -Raw|ConvertFrom-Json)){if((Get-FileHash (Join-Path C:\SoranixInput $e.path)).Hash -ne $e.sha256){throw 'Input hash mismatch'}}
  if (@(Get-ChildItem Env:|Where-Object Name -Match '(^|_)(TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|SSH_AUTH_SOCK|AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY)(_|$)').Count){throw 'Unexpected credential environment variable'}
  # Guest-only firewall. No host security or network setting is changed.
  Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True -DefaultOutboundAction Block -LogBlocked True -LogAllowed True -LogFileName "$out\firewall.log"
  Get-NetFirewallRule -Direction Outbound -Enabled True -Action Allow|Disable-NetFirewallRule
  $private=@('0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','169.254.0.0/16','172.16.0.0/12','192.168.0.0/16','224.0.0.0/4','240.0.0.0/4','::/128','fc00::/7','fe80::/10','ff00::/8')
  New-NetFirewallRule -DisplayName 'Soranix test block private TCP' -Direction Outbound -Action Block -Protocol TCP -RemoteAddress $private|Out-Null
  New-NetFirewallRule -DisplayName 'Soranix test block private UDP except DHCP' -Direction Outbound -Action Block -Protocol UDP -RemoteAddress $private -RemotePort '1-66','68-65535'|Out-Null
  New-NetFirewallRule -DisplayName 'Soranix test HTTPS only' -Direction Outbound -Action Allow -Protocol TCP -RemotePort 443|Out-Null
  New-NetFirewallRule -DisplayName 'Soranix test DNS UDP' -Direction Outbound -Action Allow -Protocol UDP -RemotePort 53 -RemoteAddress '1.1.1.1','1.0.0.1'|Out-Null
  New-NetFirewallRule -DisplayName 'Soranix test DNS TCP' -Direction Outbound -Action Allow -Protocol TCP -RemotePort 53 -RemoteAddress '1.1.1.1','1.0.0.1'|Out-Null
  New-NetFirewallRule -DisplayName 'Soranix test DHCP' -Direction Outbound -Action Allow -Protocol UDP -RemotePort 67 -Program "$env:WINDIR\System32\svchost.exe" -Service Dhcp|Out-Null
  New-NetFirewallRule -DisplayName 'Soranix test loopback UI' -Direction Outbound -Action Allow -Protocol TCP -RemoteAddress '127.0.0.1' -RemotePort 8888|Out-Null
  $adapters=@(Get-NetAdapter|Where-Object Status -eq 'Up')
  foreach($adapter in $adapters){Set-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -ServerAddresses '1.1.1.1','1.0.0.1'}
  if (@(Get-NetFirewallProfile|Where-Object {$_.DefaultOutboundAction -ne 'Block' -or $_.Enabled -ne 'True'}).Count -or (Get-Service MpsSvc).Status -ne 'Running'){throw 'Guest outbound default block not active'}
  $blocks=@(Get-NetFirewallRule|Where-Object {$_.DisplayName -like 'Soranix test block*' -and $_.Action -eq 'Block' -and $_.Enabled -eq 'True'})
  if($blocks.Count -ne 2 -or @(Get-NetFirewallRule -Direction Outbound -Enabled True -Action Allow).Count -ne 5){throw 'Unexpected guest firewall rules'}
  Resolve-DnsName accounts.spotify.com -Server 1.1.1.1 -ErrorAction Stop|Out-Null
  $tcp=New-Object Net.Sockets.TcpClient
  try {
    if (!$tcp.ConnectAsync('accounts.spotify.com',443).Wait(15000)) {throw 'Public HTTPS connection timed out'}
    $tls=New-Object Net.Security.SslStream($tcp.GetStream(),$false)
    try {if(!$tls.AuthenticateAsClientAsync('accounts.spotify.com').Wait(15000)){throw 'TLS validation timed out'}} finally {$tls.Dispose()}
  } finally {$tcp.Dispose()}
  Set-Content "$out\network-policy-ready.txt" 'Guest outbound defaults blocked; explicit public HTTPS and DNS rules; private TCP and non-DHCP UDP blocked. No host firewall changes.'
  Expand-Archive 'C:\SoranixInput\runtime\electron-v45.2.1+wvcus-win32-x64.zip' C:\SoranixOnline
  New-Item -ItemType Directory -Force C:\SoranixOnline\resources\app|Out-Null
  Get-ChildItem C:\SoranixInput\source -Force|Copy-Item -Destination C:\SoranixOnline\resources\app -Recurse -Force
  Remove-Item C:\SoranixOnline\resources\default_app.asar -Force
  $pkg='C:\SoranixOnline\resources\app\package.json';$p=Get-Content $pkg -Raw|ConvertFrom-Json;$p.main='tests/online-observer.cjs';$p|ConvertTo-Json -Depth 10|Set-Content $pkg
  if (!$PrepareOnly) { Start-Process C:\SoranixOnline\electron.exe -ArgumentList '--disable-gpu' -WorkingDirectory C:\SoranixOnline\resources\app }
  Set-Content "$out\online-ready.exit" '0'
} catch {$_|Out-String|Set-Content "$out\online-failure.txt";Set-Content "$out\online-ready.exit" '1';exit 1}
