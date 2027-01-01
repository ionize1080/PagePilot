param([string]$OfficePiaPath='C:\Program Files (x86)\Microsoft Visual Studio\Shared\Visual Studio Tools for Office\PIA\Office14\Office.dll')
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'scripts/Build-Paths.ps1')
$buildState=Enter-PagePilotBuild $PSScriptRoot
try {
& dotnet build (Join-Path $PSScriptRoot 'src\PagePilot.csproj') -c Release "-p:OfficePiaPath=$OfficePiaPath"
if($LASTEXITCODE -ne 0){throw 'Build failed'}
New-Item -ItemType Directory -Force (Join-Path $buildState.Root 'dist') | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'src\bin\Release\net48\PagePilot.dll') (Join-Path $PSScriptRoot 'dist')

& dotnet build (Join-Path $PSScriptRoot "manager\PagePilot.Manager.csproj") -c Release
if($LASTEXITCODE -ne 0){throw "Manager build failed"}
Copy-Item (Join-Path $PSScriptRoot "manager\bin\Release\net48\PagePilot.Manager.exe") (Join-Path $PSScriptRoot "dist")

$cargo=Get-Command cargo -ErrorAction SilentlyContinue
if($cargo){
 $rustDir=Join-Path $PSScriptRoot 'native\pagepilot-core'
 if(Test-Path (Join-Path $rustDir 'Cargo.toml')){
  & cargo build --release --locked --offline --manifest-path (Join-Path $rustDir 'Cargo.toml')
  if($LASTEXITCODE -ne 0){throw 'Rust pagepilot-core build failed'}
  New-Item -ItemType Directory -Force (Join-Path $PSScriptRoot 'dist\native') | Out-Null
  Copy-Item (Join-Path $rustDir 'target\release\pagepilot_snapshot.dll') (Join-Path $PSScriptRoot 'dist\native\pagepilot_snapshot.dll') -Force
  Copy-Item (Join-Path $rustDir 'target\release\pagepilot-core.exe') (Join-Path $PSScriptRoot 'dist\native\pagepilot-core.exe') -Force
 }
} elseif(Test-Path -LiteralPath (Join-Path $PSScriptRoot 'dist\native\pagepilot-core.exe')){
 throw 'Missing Cargo and dist contains a stale accelerator. Rebuild with Cargo or start a clean Python-only build.'
}

} finally { Exit-PagePilotBuild $buildState }
