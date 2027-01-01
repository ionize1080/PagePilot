# Optional, checkout-local build volume. No system environment or source paths
# are modified. Junctions keep existing MSBuild, Cargo and test paths usable.
function Get-PagePilotBuildRoot([string]$Repository) {
    $config=Join-Path $Repository '.pagepilot-build-root'
    if (-not (Test-Path -LiteralPath $config -PathType Leaf)) { return $Repository }
    $location=(Get-Content -LiteralPath $config -Raw -Encoding UTF8).Trim()
    if ($location -notmatch '^[a-zA-Z]:[\\/]') {throw 'Use an absolute local build directory.'}
    $location=[IO.Path]::GetFullPath($location).TrimEnd('\')
    if ($location.Length -lt 4 -or ($location+'\').StartsWith(($Repository+'\'),[StringComparison]::OrdinalIgnoreCase) -or
        ($Repository+'\').StartsWith(($location+'\'),[StringComparison]::OrdinalIgnoreCase)) {
        throw 'Build directory must be separate from the checkout and the volume root.'
    }
    $directory=New-Item -ItemType Directory -Path $location -Force
    if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw 'Choose a physical build directory.'}
    $marker=Join-Path $location '.pagepilot-source'
    if (Test-Path -LiteralPath $marker) {
        if ((Get-Content -LiteralPath $marker -Raw -Encoding UTF8).Trim() -ne $Repository) { throw 'Build directory belongs to another checkout.' }
    } else {
        if (Get-ChildItem -LiteralPath $location -Force | Select-Object -First 1) {throw 'Choose an empty directory for a new build volume.'}
        Set-Content -LiteralPath $marker -Value $Repository -Encoding UTF8
    }
    foreach ($relative in 'dist','src\bin','src\obj','manager\bin','manager\obj','tests\bin','tests\obj','native\pagepilot-core\target','native\pagepilot-ocr\target') {
        $link=Join-Path $Repository $relative
        $path=Join-Path $location $relative
        $target=New-Item -ItemType Directory -Path $path -Force
        if ($target.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw "Unexpected junction at $path"}
        $entry=Get-Item -LiteralPath $link -Force -ErrorAction SilentlyContinue
        if (-not $entry) {
            $entry=New-Item -ItemType Junction -Path $link -Target $path
        }
        if ($entry.LinkType -ne 'Junction' -or @($entry.Target)[0] -ne $path) {
            throw "Preserving existing output at $link. Use an empty build path or migrate the existing output first."
        }
    }
    return $location
}

function Enter-PagePilotBuild([string]$Repository) {
    $root=Get-PagePilotBuildRoot $Repository
    $saved=@{}
    if ($root -ne $Repository) {
        $cache=Join-Path $root '.temp'
        $locations=@{TEMP='tmp';TMP='tmp';PIP_CACHE_DIR='pip';npm_config_cache='npm-cache';NUGET_HTTP_CACHE_PATH='nuget-http'}
        foreach ($name in $locations.Keys) {
            $saved[$name]=[Environment]::GetEnvironmentVariable($name,'Process')
            New-Item -ItemType Directory -Path (Join-Path $cache $locations[$name]) -Force | Out-Null
        }
        foreach ($name in $locations.Keys) {
            [Environment]::SetEnvironmentVariable($name,(Join-Path $cache $locations[$name]),'Process')
        }
    }
    return [PSCustomObject]@{Root=$root;Previous=$saved}
}

function Exit-PagePilotBuild($BuildState) {
    foreach ($name in $BuildState.Previous.Keys) {
        [Environment]::SetEnvironmentVariable($name,$BuildState.Previous[$name],'Process')
    }
}
