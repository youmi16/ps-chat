[CmdletBinding()]
param(
    [string]$OutputDir,
    [string]$BridgeCmd = $env:PS_CHAT_BRIDGE
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

$RepoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot "..")).Path
$BridgeRoot = Join-Path $RepoRoot "bridge"
if (-not $OutputDir) {
    $OutputDir = Join-Path $RepoRoot "test-output"
}
if (-not $BridgeCmd) {
    $BridgeCmd = Join-Path $env:LOCALAPPDATA "ps-chat\bridge\ps.cmd"
}
if (-not (Test-Path -LiteralPath $BridgeCmd)) {
    throw "Bridge not found at $BridgeCmd. Run scripts\install.ps1 first, or pass -BridgeCmd."
}
$BridgePs1 = $BridgeCmd -replace '\.cmd$', '.ps1'
if (-not (Test-Path -LiteralPath $BridgePs1)) {
    throw "Bridge PowerShell script not found at $BridgePs1."
}

$OutDir = [IO.Path]::GetFullPath($OutputDir)
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$TempFiles = New-Object System.Collections.Generic.List[string]
$DocId = $null

function Save-Params {
    param([Parameter(Mandatory = $true)]$Value)
    $path = Join-Path $env:TEMP ("ps-chat-demo-" + [guid]::NewGuid().ToString("N") + ".json")
    $json = $Value | ConvertTo-Json -Depth 50 -Compress
    [IO.File]::WriteAllText($path, $json, $Utf8NoBom)
    $script:TempFiles.Add($path)
    return $path
}

function Invoke-Bridge {
    param([Parameter(Mandatory = $true)][string[]]$BridgeArguments)
    $lines = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $BridgePs1 @BridgeArguments 2>&1
    $code = $LASTEXITCODE
    $text = (($lines | ForEach-Object { "$_" }) -join "`n").Trim()
    if ($code -ne 0) {
        throw "Bridge command failed (exit $code): $text"
    }
    if (-not $text) {
        throw "Bridge command returned no output."
    }
    try {
        return ($text | ConvertFrom-Json)
    } catch {
        throw "Bridge returned invalid JSON: $text"
    }
}

try {
    Write-Output "[1/5] 连接 Photoshop（未启动时会尝试启动）..."
    $ping = Invoke-Bridge @("ping", "-LaunchIfNeeded", "-Pretty")
    if (-not $ping.ok) { throw "Photoshop ping failed: $(($ping | ConvertTo-Json -Compress))" }

    Write-Output "[2/5] 生成合成分层示例图..."
    $sampleName = "PS Bridge Sample"
    $createParams = Save-Params @{ directory = $OutDir; name = $sampleName }
    $created = Invoke-Bridge @(
        "jsx",
        "-ScriptPath", (Join-Path $BridgeRoot "tests\create-sample.jsx"),
        "-ParamsFile", $createParams,
        "-Pretty"
    )
    if (-not $created.ok -or -not $created.result.ok) {
        throw "create-sample failed: $(($created | ConvertTo-Json -Depth 20 -Compress))"
    }
    $DocId = [int]$created.result.documentId
    Write-Output ("      文档 id={0}，{1}x{2}，图层数={3}" -f $DocId, $created.result.width, $created.result.height, $created.result.layers)

    Write-Output "[3/5] 把背景换成白色..."
    $replaceFile = Join-Path $OutDir "replace-background.params.json"
    $replaceParams = @{
        expectedDocId = $DocId
        color = "#FFFFFF"
        mode = "layer"
        layerName = "背景"
    }
    [IO.File]::WriteAllText($replaceFile, ($replaceParams | ConvertTo-Json -Compress), $Utf8NoBom)
    $replaced = Invoke-Bridge @("run", "replace-background", "-ParamsFile", $replaceFile, "-Pretty")
    if (-not $replaced.ok -or -not $replaced.result.ok) {
        throw "replace-background failed: $(($replaced | ConvertTo-Json -Depth 20 -Compress))"
    }
    Write-Output ("      返回 ok，文档 id={0}" -f $replaced.result.state.id)

    Write-Output "[4/5] 导出 PNG 并另存分层 PSD..."
    $afterPng = Join-Path $OutDir "$sampleName-after.png"
    $afterPsd = Join-Path $OutDir "$sampleName-after.psd"
    $exportParams = Save-Params @{ expectedDocId = $DocId; path = $afterPng; format = "png"; overwrite = $true }
    $exported = Invoke-Bridge @("run", "export", "-ParamsFile", $exportParams, "-Pretty")
    if (-not $exported.ok -or -not $exported.result.ok) {
        throw "export failed: $(($exported | ConvertTo-Json -Depth 20 -Compress))"
    }
    $saveParams = Save-Params @{ expectedDocId = $DocId; path = $afterPsd; overwrite = $true }
    $saved = Invoke-Bridge @("run", "save-as", "-ParamsFile", $saveParams, "-Pretty")
    if (-not $saved.ok -or -not $saved.result.ok) {
        throw "save-as failed: $(($saved | ConvertTo-Json -Depth 20 -Compress))"
    }

    Write-Output "[5/5] 像素校验并关闭测试文档..."
    $verifyScript = Join-Path $BridgeRoot "tests\verify-sample.ps1"
    $verifyRaw = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $verifyScript -Dir $OutDir 2>&1
    $verifyCode = $LASTEXITCODE
    $verifyText = (($verifyRaw | ForEach-Object { "$_" }) -join "`n").Trim()
    if ($verifyCode -ne 0) {
        throw "Pixel verification failed (exit $verifyCode): $verifyText"
    }
    try { $verify = $verifyText | ConvertFrom-Json } catch { throw "Invalid verification JSON: $verifyText" }
    if (-not $verify.ok) { throw "Pixel verification reported a mismatch: $verifyText" }

    $closeParams = Save-Params @{ expectedDocId = $DocId; save = $false }
    $closed = Invoke-Bridge @("run", "close-document", "-ParamsFile", $closeParams, "-Pretty")
    if (-not $closed.ok -or -not $closed.result.ok) {
        throw "close-document failed: $(($closed | ConvertTo-Json -Depth 20 -Compress))"
    }
    $DocId = $null

    Write-Output ""
    Write-Output "RESULT: PASS"
    Write-Output ("输出目录: {0}" -f $OutDir)
    Write-Output ("修改前 PNG: {0}" -f (Join-Path $OutDir "$sampleName-before.png"))
    Write-Output ("修改后 PNG: {0}" -f $afterPng)
    Write-Output ("修改后 PSD: {0}" -f $afterPsd)
    Write-Output "Photoshop 保持打开；测试文档已关闭，主人原有文档未改动。"
} finally {
    if ($DocId) {
        try {
            $cleanup = Save-Params @{ expectedDocId = $DocId; save = $false }
            Invoke-Bridge @("run", "close-document", "-ParamsFile", $cleanup, "-Pretty") | Out-Null
        } catch {
            Write-Warning "清理测试文档失败（id=$DocId）：$($_.Exception.Message)"
        }
    }
    foreach ($temp in $TempFiles) {
        Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
    }
}
