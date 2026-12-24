param(
    [string]$ProfileDir = (Join-Path $env:USERPROFILE '.dsh\profiles\desktop'),
    [string]$CepDir = (Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.pschat.panel'),
    [string]$BridgeDir = (Join-Path $env:LOCALAPPDATA 'ps-chat\bridge'),
    [string]$SkillDir = (Join-Path $env:USERPROFILE '.dsh\skills\photoshop-bridge')
)

# Post-install checks. This script does not modify Photoshop documents.
$ErrorActionPreference = 'Stop'
$ok = $true
$root = Split-Path -Parent $PSScriptRoot
$plugin = Join-Path $root 'dsh-plugin'

function Report([string]$Name, [bool]$Pass, [string]$Detail) {
    if ($Pass) { Write-Output "PASS  $Name  $Detail" }
    else { Write-Output "FAIL  $Name  $Detail"; $script:ok = $false }
}

$cepFiles = (Join-Path $CepDir 'CSXS\manifest.xml'), (Join-Path $CepDir 'index.html'), (Join-Path $CepDir 'panel.js'), (Join-Path $CepDir 'styles.css')
Report 'CEP panel files' ((@($cepFiles | Where-Object { -not (Test-Path -LiteralPath $_) }).Count) -eq 0) $CepDir

$debug = (Get-ItemProperty -Path 'HKCU:\Software\Adobe\CSXS.12' -Name PlayerDebugMode -ErrorAction SilentlyContinue).PlayerDebugMode
Report 'PlayerDebugMode' ($debug -eq '1') "value=$debug"

$bridgeFiles = (Join-Path $BridgeDir 'ps.ps1'), (Join-Path $BridgeDir 'ps.cmd'), (Join-Path $BridgeDir 'lib\psbridge.jsxinc'), (Join-Path $BridgeDir 'actions\replace-background.jsx')
Report 'bridge files' ((@($bridgeFiles | Where-Object { -not (Test-Path -LiteralPath $_) }).Count) -eq 0) $BridgeDir
$bridgeEnv = [Environment]::GetEnvironmentVariable('PS_CHAT_BRIDGE', 'User')
Report 'PS_CHAT_BRIDGE' ($bridgeEnv -and (Test-Path -LiteralPath $bridgeEnv)) "value=$bridgeEnv"
Report 'DSH skill' (Test-Path -LiteralPath (Join-Path $SkillDir 'SKILL.md')) $SkillDir

$link = Join-Path $ProfileDir 'node_modules\dsh-ps-chat-host'
$linkOk = $false
if (Test-Path -LiteralPath $link) {
    $item = Get-Item -LiteralPath $link -Force
    $target = @($item.Target)[0]
    $linkOk = ($item.LinkType -eq 'Junction') -and $target -and ((Resolve-Path -LiteralPath $target).Path -eq (Resolve-Path -LiteralPath $plugin).Path)
}
Report 'profile junction' $linkOk $link

$profileJson = Join-Path $ProfileDir 'package.json'
if (Test-Path -LiteralPath $profileJson) {
    $pkg = Get-Content -LiteralPath $profileJson -Raw -Encoding UTF8 | ConvertFrom-Json
    $dep = $pkg.dependencies.'dsh-ps-chat-host'
    $bundle = @($pkg.dsh.profile.bundles) -contains 'dsh-ps-chat-host'
    Report 'profile dependency' ([bool]$dep -and $bundle) "bundle=$bundle spec=$dep"
} else {
    Report 'profile dependency' $false "missing $profileJson"
}

try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:17899/health' -TimeoutSec 5
    Report 'host backend' ($health.ok -eq $true) "version=$($health.version) busy=$($health.busy) hasSession=$($health.hasSession)"
} catch {
    Report 'host backend' $false "$($_.Exception.Message) -- restart DSH after installation"
}

if ($ok) { Write-Output 'RESULT: PASS' } else { Write-Output 'RESULT: FAIL'; exit 1 }
