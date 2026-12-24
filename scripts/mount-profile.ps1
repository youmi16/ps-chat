param(
    [string]$ProfileDir = (Join-Path $env:USERPROFILE '.dsh\profiles\desktop')
)

# Point the profile's node_modules entry at this checkout through a junction.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$plugin = Join-Path $root 'dsh-plugin'
$link = Join-Path $ProfileDir 'node_modules\dsh-ps-chat-host'

if (-not (Test-Path -LiteralPath (Join-Path $plugin 'index.js'))) { throw 'Plugin source missing.' }
if (-not (Test-Path -LiteralPath $ProfileDir)) { throw "DSH profile not found: $ProfileDir" }
if (-not (Test-Path -LiteralPath (Split-Path -Parent $link))) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $link) -Force | Out-Null
}

if (Test-Path -LiteralPath $link) {
    $item = Get-Item -LiteralPath $link -Force
    if ($item.LinkType -eq 'Junction') {
        & cmd.exe /c "rmdir `"$link`""
        if ($LASTEXITCODE -ne 0 -or (Test-Path -LiteralPath $link)) { throw "Failed to remove old junction: $link" }
    } else {
        Remove-Item -LiteralPath $link -Recurse -Force
    }
}

New-Item -ItemType Junction -Path $link -Target $plugin | Out-Null
Write-Output "linked: $link -> $plugin"
