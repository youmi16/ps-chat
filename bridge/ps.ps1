#requires -Version 5.1
<#
Photoshop Bridge CLI.

Talks to the already-running Photoshop through COM and executes a JSX action
inside that instance. Every call prints one JSON object.
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Command = "ping",

    [Parameter(Position = 1)]
    [string]$Action,

    [string]$ParamsJson,
    [string]$ParamsFile,
    [string]$ScriptPath,
    [switch]$LaunchIfNeeded,
    [switch]$Pretty,
    [int]$RetryCount = 40,
    [int]$RetryDelayMs = 500
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}

$BridgeRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$ActionsDir = Join-Path $BridgeRoot "actions"
$StateBase = if ($env:PS_CHAT_DATA_DIR) {
    $env:PS_CHAT_DATA_DIR
} elseif ($env:LOCALAPPDATA) {
    Join-Path $env:LOCALAPPDATA "ps-chat"
} else {
    Join-Path $HOME ".ps-chat"
}
$StateDir = Join-Path $StateBase "bridge"
$LastRunPath = Join-Path $StateDir "last-run.json"
$HistoryPath = Join-Path $StateDir "history.jsonl"
$StartedAt = Get-Date
$CommandName = if ($Command) { $Command.ToLowerInvariant() } else { "ping" }

function ConvertTo-JsStringLiteral {
    param([Parameter(Mandatory = $true)][AllowEmptyString()][string]$Text)
    $sb = [System.Text.StringBuilder]::new()
    [void]$sb.Append('"')
    foreach ($ch in $Text.ToCharArray()) {
        $code = [int]$ch
        switch ($code) {
            34 { [void]$sb.Append('\"'); continue }
            92 { [void]$sb.Append('\\'); continue }
            10 { [void]$sb.Append('\n'); continue }
            13 { [void]$sb.Append('\r'); continue }
            9  { [void]$sb.Append('\t'); continue }
            default {
                if ($code -lt 32 -or $code -gt 126) {
                    [void]$sb.Append('\u').Append($code.ToString('x4'))
                } else {
                    [void]$sb.Append($ch)
                }
            }
        }
    }
    [void]$sb.Append('"')
    return $sb.ToString()
}

function ConvertTo-PosixPath {
    param([string]$Path)
    return ($Path -replace '\\', '/')
}

function Get-ParamsJson {
    if ($ParamsJson) {
        $parsed = $ParamsJson | ConvertFrom-Json
        return ($parsed | ConvertTo-Json -Depth 50 -Compress)
    }
    if ($ParamsFile) {
        $resolved = (Resolve-Path -LiteralPath $ParamsFile).Path
        $raw = Get-Content -LiteralPath $resolved -Raw -Encoding UTF8
        $parsed = $raw | ConvertFrom-Json
        return ($parsed | ConvertTo-Json -Depth 50 -Compress)
    }
    return "{}"
}

function Get-ActionPath {
    param([string]$Name)
    if ([string]::IsNullOrWhiteSpace($Name)) {
        throw "Missing action name. Run 'ps.ps1 actions' to list available actions."
    }
    $leaf = [System.IO.Path]::GetFileName($Name)
    if ($leaf -ne $Name) { throw "Action must be a plain action name, not a path." }
    if (-not $leaf.EndsWith(".jsx", [System.StringComparison]::OrdinalIgnoreCase)) { $leaf += ".jsx" }
    $full = Join-Path $ActionsDir $leaf
    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
        throw "Unknown action '$Name'. Run 'ps.ps1 actions' to list available actions."
    }
    return (Resolve-Path -LiteralPath $full).Path
}

function Get-ActionsCatalog {
    $items = @()
    if (Test-Path -LiteralPath $ActionsDir) {
        Get-ChildItem -LiteralPath $ActionsDir -Filter "*.jsx" -File |
            Where-Object { $_.Name -notmatch '^_' } |
            Sort-Object Name |
            ForEach-Object {
                $description = ""
                $head = Get-Content -LiteralPath $_.FullName -TotalCount 8 -Encoding UTF8 -ErrorAction SilentlyContinue
                foreach ($line in $head) {
                    if ($line -match '^\s*//\s*description:\s*(.+)$') {
                        $description = $Matches[1].Trim()
                        break
                    }
                }
                $items += [ordered]@{
                    name = [System.IO.Path]::GetFileNameWithoutExtension($_.Name)
                    file = $_.FullName
                    description = $description
                }
            }
    }
    return $items
}

function Write-JsonOut {
    param([Parameter(Mandatory = $true)]$Object, [int]$ExitCode = 0, [switch]$PrettyOutput)
    $json = if ($PrettyOutput) { $Object | ConvertTo-Json -Depth 100 } else { $Object | ConvertTo-Json -Depth 100 -Compress }
    [Console]::Out.WriteLine($json)
    exit $ExitCode
}

function Write-LastRun {
    param($Record)
    try {
        if (-not (Test-Path -LiteralPath $StateDir)) {
            New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
        }
        $json = $Record | ConvertTo-Json -Depth 100 -Compress
        [System.IO.File]::WriteAllText($LastRunPath, $json, [System.Text.UTF8Encoding]::new($false))
        [System.IO.File]::AppendAllText($HistoryPath, $json + [Environment]::NewLine, [System.Text.UTF8Encoding]::new($false))
        # Keep the JSONL log bounded so it never grows without limit.
        $lines = [System.IO.File]::ReadAllLines($HistoryPath, [System.Text.UTF8Encoding]::new($false))
        if ($lines.Length -gt 500) {
            $tail = $lines[($lines.Length - 500)..($lines.Length - 1)]
            [System.IO.File]::WriteAllLines($HistoryPath, $tail, [System.Text.UTF8Encoding]::new($false))
        }
    } catch {}
}

try {
    $startedUnix = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $baseOut = [ordered]@{
        ok = $false
        command = $CommandName
        action = $null
        elapsedMs = 0
    }

    if ($CommandName -in @("actions", "list")) {
        $baseOut.ok = $true
        $baseOut.action = "list"
        $baseOut.result = [ordered]@{ actions = @(Get-ActionsCatalog) }
        $baseOut.elapsedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $startedUnix
        Write-JsonOut -Object $baseOut -PrettyOutput:$Pretty
    }

    if ($CommandName -in @("help", "-h", "--help")) {
        $baseOut.ok = $true
        $baseOut.action = "help"
        $baseOut.result = [ordered]@{
            usage = @(
                "ps.ps1 ping",
                "ps.ps1 state [-ParamsJson '{""expectedDocId"":123}']",
                "ps.ps1 actions",
                "ps.ps1 run <action> [-ParamsJson '{...}'] [-ParamsFile path.json]",
                "ps.ps1 jsx -ScriptPath <absolute-or-relative.jsx> [-ParamsJson '{...}']",
                "ps.ps1 last",
                "optional switches: -Pretty -LaunchIfNeeded -RetryCount 40 -RetryDelayMs 500"
            )
            examples = @(
                "Write params JSON to a UTF-8 file, then: ps.ps1 run replace-background -ParamsFile params.json",
                "ps.ps1 run export -ParamsFile export-params.json"
            )
        }
        $baseOut.elapsedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $startedUnix
        Write-JsonOut -Object $baseOut -PrettyOutput:$Pretty
    }

    if ($CommandName -eq "last") {
        if (-not (Test-Path -LiteralPath $LastRunPath)) {
            $baseOut.action = "last"
            $baseOut.error = "No bridge call has been recorded yet."
            Write-JsonOut -Object $baseOut -ExitCode 1 -PrettyOutput:$Pretty
        }
        $rawLast = Get-Content -LiteralPath $LastRunPath -Raw -Encoding UTF8
        [Console]::Out.WriteLine($rawLast)
        exit 0
    }

    if ($CommandName -eq "ping") {
        $actionName = "ping"
        $scriptFull = Get-ActionPath -Name $actionName
    }
    elseif ($CommandName -eq "state") {
        $actionName = "state"
        $scriptFull = Get-ActionPath -Name $actionName
    }
    elseif ($CommandName -eq "run") {
        if (-not $Action) { throw "Usage: ps.ps1 run <action> [-ParamsJson '{...}']" }
        $actionName = $Action
        $scriptFull = Get-ActionPath -Name $Action
    }
    elseif ($CommandName -eq "jsx") {
        if (-not $ScriptPath) { throw "Usage: ps.ps1 jsx -ScriptPath <file.jsx> [-ParamsJson '{...}']" }
        $scriptFull = (Resolve-Path -LiteralPath $ScriptPath).Path
        $actionName = Split-Path -Leaf $scriptFull
    }
    else {
        throw "Unknown command '$Command'. Use ping, state, actions, run, jsx, last, or help."
    }

    $baseOut.action = $actionName
    $params = Get-ParamsJson

    $ps = $null
    try {
        $ps = [Runtime.InteropServices.Marshal]::GetActiveObject("Photoshop.Application")
    } catch {
        if ($LaunchIfNeeded) {
            $ps = New-Object -ComObject Photoshop.Application
        } else {
            throw "Photoshop COM is not reachable. Open Photoshop and run 'ps.ps1 ping' again. ($($_.Exception.Message))"
        }
    }
    if ($null -eq $ps) { throw "Photoshop COM returned no application object." }

    $tempArgs = Join-Path $env:TEMP ("psbridge-args-" + [Guid]::NewGuid().ToString("N") + ".json")
    [System.IO.File]::WriteAllText($tempArgs, $params, [System.Text.UTF8Encoding]::new($false))
    $jsScriptPath = ConvertTo-JsStringLiteral (ConvertTo-PosixPath $scriptFull)
    $jsArgsPath = ConvertTo-JsStringLiteral (ConvertTo-PosixPath $tempArgs)

    $prelude = @"
(function(){
    function __q(s){
        s = String(s);
        var o = '"';
        for (var i=0;i<s.length;i++){
            var c=s.charCodeAt(i);
            if (c===34) o += '\\"';
            else if (c===92) o += '\\\\';
            else if (c===8) o += '\\b';
            else if (c===9) o += '\\t';
            else if (c===10) o += '\\n';
            else if (c===12) o += '\\f';
            else if (c===13) o += '\\r';
            else if (c<32 || c>126) {
                var h=c.toString(16);
                while(h.length<4) h='0'+h;
                o += '\\u'+h;
            } else o += s.charAt(i);
        }
        return o + '"';
    }
    try {
        var __af = new File($jsArgsPath);
        __af.encoding = 'UTF-8';
        if (!__af.open('r')) throw new Error('Cannot open bridge arguments file.');
        var __raw = __af.read();
        __af.close();
        if (__raw.charCodeAt(0) === 0xFEFF) __raw = __raw.substring(1);
        $.global.PSB_ARGS = __raw.length ? eval('(' + __raw + ')') : {};
        var __result = $.evalFile(new File($jsScriptPath));
        if (typeof __result === 'string') return __result;
        return (typeof __result === 'undefined') ? 'null' : String(__result);
    } catch (e) {
        return '{"ok":false,"stage":"jsx","error":' + __q(String(e.message || e)) + ',"line":' + Number(e.line || 0) + '}';
    }
})()
"@

    $rawResult = $null
    $lastComError = $null
    try {
        for ($attempt = 1; $attempt -le [Math]::Max(1, $RetryCount); $attempt++) {
            try {
                $rawResult = $ps.DoJavaScript($prelude)
                $lastComError = $null
                break
            } catch {
                $lastComError = $_
                $hr = 0
                try { $hr = [int]$_.Exception.HResult } catch {}
                $retryable = ($_.Exception -is [System.Runtime.InteropServices.COMException]) -and ($hr -in @(-2147417846, -2147418111))
                if (-not $retryable -or $attempt -ge [Math]::Max(1, $RetryCount)) { break }
                Start-Sleep -Milliseconds $RetryDelayMs
            }
        }
    } finally {
        Remove-Item -LiteralPath $tempArgs -Force -ErrorAction SilentlyContinue
    }
    if ($lastComError) { throw $lastComError }

    $rawText = [string]$rawResult
    $inner = $null
    try {
        $inner = $rawText | ConvertFrom-Json -ErrorAction Stop
    } catch {
        $baseOut.ok = $false
        $baseOut.error = "Photoshop returned non-JSON output."
        $baseOut.raw = $rawText
        $baseOut.elapsedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $startedUnix
        Write-LastRun -Record ([ordered]@{ time = (Get-Date).ToString("o"); ok = $false; command = $CommandName; action = $actionName; error = $baseOut.error; raw = $rawText })
        Write-JsonOut -Object $baseOut -ExitCode 1 -PrettyOutput:$Pretty
    }

    $innerOk = $true
    try {
        if ($null -ne $inner.PSObject.Properties["ok"]) { $innerOk = [bool]$inner.ok }
    } catch {}
    $baseOut.ok = $innerOk
    $baseOut.result = $inner
    if (-not $innerOk) {
        try { if ($inner.PSObject.Properties["error"]) { $baseOut.error = [string]$inner.error } } catch {}
    }
    $baseOut.elapsedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $startedUnix
    Write-LastRun -Record ([ordered]@{
        time = (Get-Date).ToString("o")
        ok = [bool]$baseOut.ok
        command = $CommandName
        action = $actionName
        elapsedMs = $baseOut.elapsedMs
        result = $inner
    })
    if ($baseOut.Contains("elapsedMs")) { $baseOut.elapsedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $startedUnix }
    Write-JsonOut -Object $baseOut -ExitCode $(if ($innerOk) { 0 } else { 1 }) -PrettyOutput:$Pretty
}
catch {
    $message = $_.Exception.Message
    if ($_.Exception.InnerException) { $message = $message + " :: " + $_.Exception.InnerException.Message }
    $errorOut = [ordered]@{
        ok = $false
        command = $CommandName
        action = $Action
        error = $message
        errorType = $_.Exception.GetType().FullName
        elapsedMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $startedUnix
    }
    try { if ($_.Exception.HResult) { $errorOut.hresult = [int]$_.Exception.HResult } } catch {}
    Write-LastRun -Record ([ordered]@{
        time = (Get-Date).ToString("o")
        ok = $false
        command = $CommandName
        action = $Action
        elapsedMs = $errorOut.elapsedMs
        error = $message
        errorType = $errorOut.errorType
    })
    Write-JsonOut -Object $errorOut -ExitCode 1 -PrettyOutput:$Pretty
}
