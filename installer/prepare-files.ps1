param([Parameter(Mandatory=$true)][string]$Path)
$ErrorActionPreference='Stop'
# Per-user components require HKCU key paths (ICE38) and folder cleanup (ICE64).
[xml]$xml=Get-Content -LiteralPath $Path -Raw
$uri='http://schemas.microsoft.com/wix/2006/wi'
$ns=New-Object Xml.XmlNamespaceManager($xml.NameTable);$ns.AddNamespace('w',$uri)
$components=@($xml.SelectNodes('//w:Component',$ns))
if(!$components.Count){throw 'Empty harvested payload'}
foreach($component in $components){
  $component.SetAttribute('Win64','yes')
  # WiX 3 cannot infer a GUID for file + registry-key-path components.
  # A fork-specific stable name keeps the component identity across upgrades.
  $hash=[Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes('SoranixHardened:perUser:v1:'+$component.Id))
  $bytes=[byte[]]$hash[0..15];$bytes[7]=($bytes[7] -band 15) -bor 80;$bytes[8]=($bytes[8] -band 63) -bor 128
  $component.SetAttribute('Guid',([Guid]::new($bytes)).ToString())
  foreach($file in $component.SelectNodes('w:File',$ns)){$file.SetAttribute('KeyPath','no')}
  $key=$xml.CreateElement('RegistryValue',$uri)
  foreach($pair in @{Root='HKCU';Key='Software\SoranixHardened\Components';Name=$component.Id;Type='integer';Value='1';KeyPath='yes'}.GetEnumerator()){$key.SetAttribute($pair.Key,$pair.Value)}
  [void]$component.AppendChild($key)
}
foreach($directory in $xml.SelectNodes('//w:Directory',$ns)){
  $component=$directory.SelectSingleNode('.//w:Component',$ns)
  if(!$component){$component=$components[0]}
  $remove=$xml.CreateElement('RemoveFolder',$uri)
  $remove.SetAttribute('Id','rm_'+$directory.Id);$remove.SetAttribute('Directory',$directory.Id);$remove.SetAttribute('On','uninstall')
  [void]$component.AppendChild($remove)
}
$xml.Save($Path)
