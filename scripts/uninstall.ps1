param(
    [string]$ProfileDir = (Join-Path $env:USERPROFILE '.dsh\profiles\desktop'),
    [string]$CepDir = (Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.pschat.panel'),
    [string]$BridgeDir = (Join-Path $env:LOCALAPPDATA 'ps-chat\bridge'),
    [string]$SkillDir = (Join-Path $env:USERPROFILE '.dsh\skills\photoshop-bridge'),
    [switch]$RemoveDebugMode,
    [switch]$RemoveData
)

# Remove PS Chat from this user. Close Photoshop and DSH first. Source checkout stays untouched.
$ErrorActionPreference = 'Stop'

if (Test-Path -LiteralPath $CepDir) {
    Remove-Item -LiteralPath $CepDir -Recurse -Force
    Write-Output "removed CEP: $CepDir"
} else {
    Write-Output "CEP already absent: $CepDir"
}

if (Test-Path -LiteralPath $ProfileDir) {
    & node (Join-Path $PSScriptRoot 'remove-profile-dep.mjs') $ProfileDir
    if ($LASTEXITCODE -ne 0) { throw "remove-profile-dep failed with exit code $LASTEXITCODE" }

    $link = Join-Path $ProfileDir 'node_modules\dsh-ps-chat-host'
    if (Test-Path -LiteralPath $link) {
        $item = Get-Item -LiteralPath $link -Force
        if ($item.LinkType -eq 'Junction') {
            # rmdir removes the junction itself; Remove-Item -Recurse can follow it.
            & cmd.exe /c "rmdir `"$link`""
            if ($LASTEXITCODE -ne 0 -or (Test-Path -LiteralPath $link)) { throw "failed to remove junction: $link" }
        } else {
            Remove-Item -LiteralPath $link -Recurse -Force
        }
        Write-Output "removed profile entry: $link"
    }
} else {
    Write-Output "profile not found, skipped: $ProfileDir"
}

if (Test-Path -LiteralPath $BridgeDir) {
    Remove-Item -LiteralPath $BridgeDir -Recurse -Force
    Write-Output "removed bridge: $BridgeDir"
}
if (Test-Path -LiteralPath (Join-Path $SkillDir 'SKILL.md')) {
    Remove-Item -LiteralPath (Join-Path $SkillDir 'SKILL.md') -Force
    Write-Output "removed skill: $(Join-Path $SkillDir 'SKILL.md')"
}

$bridgeEnv = [Environment]::GetEnvironmentVariable('PS_CHAT_BRIDGE', 'User')
if ($bridgeEnv) {
    [Environment]::SetEnvironmentVariable('PS_CHAT_BRIDGE', $null, 'User')
    Write-Output 'removed user environment variable PS_CHAT_BRIDGE'
}

if ($RemoveDebugMode) {
    Remove-ItemProperty -Path 'HKCU:\Software\Adobe\CSXS.12' -Name PlayerDebugMode -ErrorAction SilentlyContinue
    Write-Output 'removed HKCU PlayerDebugMode'
}

if ($RemoveData) {
    # Only remove the two locations this project creates. Never accept an arbitrary
    # -DataDir here: a source checkout named "ps-chat" must not be deletable.
    foreach ($dir in @((Join-Path $env:USERPROFILE '.ps-chat'), (Join-Path $env:LOCALAPPDATA 'ps-chat'))) {
        $full = [System.IO.Path]::GetFullPath($dir)
        if (Test-Path -LiteralPath $full) {
            Remove-Item -LiteralPath $full -Recurse -Force
            Write-Output "removed data: $full"
        }
    }
} else {
    Write-Output 'kept history and token data in ~/.ps-chat and %LOCALAPPDATA%\ps-chat (use -RemoveData to delete).'
}

Write-Output 'Uninstalled. Restart DeepSeek Harness and Photoshop.'
