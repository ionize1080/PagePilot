# Runs paid model calls using an isolated Chatbox copy and synthetic inputs.
[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][ValidateSet('ds','qw')][string]$Model,
    [string]$QwenKeyFile,
    [ValidateSet('agent-storm054','agent-storm055','agent-storm055b','agent-storm055c')][string]$Scenario='agent-storm054',
    [switch]$RealExcelRejection
)
$ErrorActionPreference='Stop'
$repo=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$auth=if($Model -eq 'ds'){'--deepseek-profile'}else{
    if(!$QwenKeyFile){throw 'Pass -QwenKeyFile pointing to a local key file.'}
    '"'+(Resolve-Path -LiteralPath $QwenKeyFile).Path+'"'
}
$originalEnvironment=@{}
foreach($variable in @('PYTHONUTF8','PAGEPILOT_QA_WINDOW','PAGEPILOT_QA_SIX','PAGEPILOT_QA_REAL_REJECT')){
    $originalEnvironment[$variable]=[Environment]::GetEnvironmentVariable($variable,'Process')
}
Push-Location -LiteralPath $repo
try {
    $env:PYTHONUTF8='1'
    $python=Join-Path $repo 'dist\Python\python.exe'
    $scenarioDir=Join-Path "$repo\.temp" $Scenario
    if(!(Test-Path -LiteralPath $scenarioDir)){
        & $python -X utf8 tests\agent_port.py $Scenario
        if($LASTEXITCODE){throw 'Fixture creation failed. Build agent-storm054 first to prepare identical inputs.'}
    }
    $dir=Join-Path $scenarioDir $Model
    if(!(Test-Path -LiteralPath "$dir\answers.json")){throw 'Incomplete inputs'}
    if((Test-Path -LiteralPath "$dir\Chatbox") -or (Test-Path -LiteralPath "$dir\progress.log")){
        throw 'This case has already been started. Use another scenario or a clean checkout.'
    }
    $bin=Join-Path $repo ".temp\storm-host-$Model"
    dotnet build tests\NativeChatboxIntegration.csproj -c Release -o $bin
    if($LASTEXITCODE){throw 'Build failed'}
    Copy-Item -LiteralPath "$repo\dist\Chatbox" -Destination $dir -Recurse
    $env:PAGEPILOT_QA_WINDOW='32768'
    $env:PAGEPILOT_QA_SIX='1'
    $env:PAGEPILOT_QA_REAL_REJECT=if($RealExcelRejection){'1'}else{'0'}
    $proc=Start-Process -FilePath "$bin\NativeChatboxIntegration.exe" -ArgumentList @(('"'+$repo+'"'),$auth,$Scenario) -WorkingDirectory $repo -WindowStyle Hidden -Wait -PassThru -RedirectStandardOutput "$dir\qa.log" -RedirectStandardError "$dir\qa.err"
    & $python -X utf8 tests\agent_storm_audit.py $Scenario $Model
    if($proc.ExitCode -or $LASTEXITCODE){throw "See $dir for partial progress and host logs"}
    $arguments=@($Scenario,'verify')
    if($Model -eq 'qw'){$arguments+='--qw'}
    & $python -X utf8 tests\agent_port.py @arguments
    if($LASTEXITCODE){throw 'Independent verification failed'}
} finally {
    foreach($variable in $originalEnvironment.Keys){
        [Environment]::SetEnvironmentVariable($variable,$originalEnvironment[$variable],'Process')
    }
    Pop-Location
}
