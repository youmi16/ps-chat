param(
    [string]$ProfileDir = (Join-Path $env:USERPROFILE '.dsh\profiles\desktop'),
    [string]$CepDir = (Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.pschat.panel'),
    [string]$BridgeDir = (Join-Path $env:LOCALAPPDATA 'ps-chat\bridge'),
    [string]$SkillDir = (Join-Path $env:USERPROFILE '.dsh\skills\photoshop-bridge'),
    [string]$Workspace = ''
)

# Install PS Chat for the current Windows user. No administrator rights are needed.
# Example:
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts\install.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$plugin = Join-Path $root 'dsh-plugin'
$cepSrc = Join-Path $root 'cep\com.pschat.panel'
$bridgeSrc = Join-Path $root 'bridge'
$skillSrc = Join-Path $root 'skills\photoshop-bridge\SKILL.md'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js was not found on PATH.' }
if (-not (Test-Path -LiteralPath $ProfileDir)) { throw "DSH profile not found: $ProfileDir (pass -ProfileDir)" }
if (-not (Test-Path -LiteralPath (Join-Path $plugin 'index.js'))) { throw 'Plugin source missing.' }
if (-not (Test-Path -LiteralPath (Join-Path $cepSrc 'CSXS\manifest.xml'))) { throw 'CEP panel source missing.' }
if (-not (Test-Path -LiteralPath (Join-Path $bridgeSrc 'ps.ps1'))) { throw 'Bridge source missing.' }
if (-not (Test-Path -LiteralPath $skillSrc)) { throw 'Skill source missing.' }

# 1. Copy the unsigned CEP panel into the per-user extension directory.
if (Test-Path -LiteralPath $CepDir) { Remove-Item -LiteralPath $CepDir -Recurse -Force }
New-Item -ItemType Directory -Path $CepDir -Force | Out-Null
Copy-Item -Path (Join-Path $cepSrc '*') -Destination $CepDir -Recurse -Force

# 2. Allow unsigned CEP extensions for the current user.
$csxs = 'HKCU:\Software\Adobe\CSXS.12'
if (-not (Test-Path $csxs)) { New-Item -Path $csxs -Force | Out-Null }
Set-ItemProperty -Path $csxs -Name PlayerDebugMode -Value '1' -Type String

# 3. Install a standalone copy of the Photoshop bridge and the DSH skill.
$bridgeLeaf = Split-Path -Leaf $BridgeDir
if ($bridgeLeaf -ne 'bridge') { throw "BridgeDir must end with a 'bridge' folder: $BridgeDir" }
if (Test-Path -LiteralPath $BridgeDir) { Remove-Item -LiteralPath $BridgeDir -Recurse -Force }
New-Item -ItemType Directory -Path $BridgeDir -Force | Out-Null
Copy-Item -Path (Join-Path $bridgeSrc 'ps.ps1'), (Join-Path $bridgeSrc 'ps.cmd') -Destination $BridgeDir -Force
Copy-Item -Path (Join-Path $bridgeSrc 'actions') -Destination $BridgeDir -Recurse -Force
Copy-Item -Path (Join-Path $bridgeSrc 'lib') -Destination $BridgeDir -Recurse -Force

New-Item -ItemType Directory -Path $SkillDir -Force | Out-Null
$skillDst = Join-Path $SkillDir 'SKILL.md'
if ((Test-Path -LiteralPath $skillDst) -and -not (Test-Path -LiteralPath ($skillDst + '.before-ps-chat'))) {
    Copy-Item -LiteralPath $skillDst -Destination ($skillDst + '.before-ps-chat')
}
Copy-Item -LiteralPath $skillSrc -Destination $skillDst -Force

$bridgeCmd = Join-Path $BridgeDir 'ps.cmd'
[Environment]::SetEnvironmentVariable('PS_CHAT_BRIDGE', $bridgeCmd, 'User')
$env:PS_CHAT_BRIDGE = $bridgeCmd
if ($Workspace) {
    if (-not (Test-Path -LiteralPath $Workspace)) { throw "Workspace folder not found: $Workspace" }
    [Environment]::SetEnvironmentVariable('PS_CHAT_WORKSPACE', $Workspace, 'User')
}

# 4. Link the host plugin into the DSH profile and enable its bundle.
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'mount-profile.ps1') -ProfileDir $ProfileDir
if ($LASTEXITCODE -ne 0) { throw "mount-profile failed with exit code $LASTEXITCODE" }
& node (Join-Path $PSScriptRoot 'add-profile-dep.mjs') $ProfileDir $plugin
if ($LASTEXITCODE -ne 0) { throw "add-profile-dep failed with exit code $LASTEXITCODE" }

Write-Output ''
Write-Output 'Installed.'
Write-Output '1) Restart DeepSeek Harness so it reloads the host plugin and the new user environment variables.'
Write-Output '2) Restart Photoshop 2025, then open Window > Extensions (Legacy) > PS Chat.'
Write-Output '3) Keep Photoshop open with a document; type an edit request in the panel.'
Write-Output '4) Run scripts\check.ps1 to verify the installation; backend: http://127.0.0.1:17899/health'
Write-Output "Bridge: $bridgeCmd"
Write-Output "Skill:  $skillDst"
