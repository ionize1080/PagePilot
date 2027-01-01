param([string]$BuildPython='python',[string]$OfficePiaPath='C:\Program Files (x86)\Microsoft Visual Studio\Shared\Visual Studio Tools for Office\PIA\Office14\Office.dll')
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot 'Build-Paths.ps1')
$buildState=Enter-PagePilotBuild $repo
try {
$temp=Join-Path $buildState.Root '.temp'
$dist=Join-Path $buildState.Root 'dist'
New-Item -ItemType Directory -Force $temp,$dist | Out-Null
function Fetch-Pinned($Url,$Name,$Sha) {
 $file=Join-Path $temp $Name
 if(-not(Test-Path -LiteralPath $file)){Invoke-WebRequest $Url -OutFile $file}
 if((Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $Sha){throw "Checksum mismatch: $Name"}
 return $file
}
& (Join-Path $repo 'build.ps1') -OfficePiaPath $OfficePiaPath
# Build the standalone, network-disabled Windows media tools from pinned sources.
Push-Location $repo
try {
 & wsl.exe --exec bash scripts/Build-Media.sh $buildState.Root
 if($LASTEXITCODE -ne 0){throw 'Media build failed. See scripts/Build-Media.sh for Ubuntu build requirements.'}
} finally { Pop-Location }
$py=Fetch-Pinned 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' 'python.zip' '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
Expand-Archive -LiteralPath $py -DestinationPath (Join-Path $dist 'Python') -Force
& $BuildPython -m pip install --only-binary=:all: --platform win_amd64 --python-version 3.12 --implementation cp --abi cp312 --target (Join-Path $dist 'Python\Lib\site-packages') -r (Join-Path $repo 'requirements-lock.txt')
if($LASTEXITCODE -ne 0){throw 'Python dependency preparation failed'}
@('python312.zip','.','Lib\site-packages','import site') | Set-Content (Join-Path $dist 'Python\python312._pth') -Encoding ASCII
$electron=Fetch-Pinned 'https://github.com/electron/electron/releases/download/v44.7.0/electron-v44.7.0-win32-x64.zip' 'electron.zip' 'EEE30DC8FA1F5EA95490E59F44E46EA68DD24C6E93D22FACF70FE5C2D4C2665C'
Expand-Archive -LiteralPath $electron -DestinationPath (Join-Path $dist 'Browser') -Force
$chatbox=Fetch-Pinned 'https://github.com/chatboxai/chatbox/releases/download/v1.20.3/Chatbox-1.20.3-Setup.exe' 'Chatbox-1.20.3-Setup.exe' '874171C6C7358FF3915F01412EB036154A5DED7A76C4663FB0F592D2C5C23B13'
$npm=Join-Path $temp 'chatbox-build'
New-Item -ItemType Directory -Force -Path $npm | Out-Null
foreach ($f in 'package.json','package-lock.json') { Copy-Item -LiteralPath (Join-Path $repo "chatbox/$f") -Destination $npm -Force }
& npm ci --prefix $npm --ignore-scripts --no-audit --no-fund
if($LASTEXITCODE -ne 0){throw 'Chatbox build dependency preparation failed'}
& node (Join-Path $repo 'chatbox\prepare.cjs') $chatbox (Join-Path $dist 'Chatbox') (Join-Path $npm 'node_modules')
if($LASTEXITCODE -ne 0){throw 'Chatbox extraction failed'}
foreach($name in @('bridge','vendor','scripts')) {Copy-Item (Join-Path $repo $name) $dist -Recurse -Force}
foreach($name in @('Enable.cmd','Disable.cmd','Enable-Machine.cmd','Disable-Machine.cmd','Rollback-Machine.cmd','Manager-Machine.cmd','Replace-Machine.cmd','README.md','LICENSE','THIRD-PARTY-NOTICES.md','runtime.example.json')) {Copy-Item (Join-Path $repo $name) $dist -Force}
if(-not (Get-Command cargo -ErrorAction SilentlyContinue)){throw 'Rust is required to build the portable OCR worker.'}
& cargo build --release --locked --manifest-path (Join-Path $repo 'native/pagepilot-ocr/Cargo.toml')
if($LASTEXITCODE -ne 0){throw 'Rust OCR worker build failed'}
& $BuildPython (Join-Path $repo 'scripts/Prepare-OCR.py') --root $dist --cache (Join-Path $temp 'ocr-models')
if($LASTEXITCODE -ne 0){throw 'OCR assets preparation failed'}
& $BuildPython (Join-Path $repo 'scripts/Build-Guide.py') --root $dist
if($LASTEXITCODE -ne 0){throw 'Guide preparation failed'}
Write-Output 'Portable runtime prepared. No installer was executed.'

& $BuildPython (Join-Path $repo "scripts\Manifest.py") --root $dist
if($LASTEXITCODE -ne 0){throw "Integrity manifest failed"}

} finally { Exit-PagePilotBuild $buildState }
