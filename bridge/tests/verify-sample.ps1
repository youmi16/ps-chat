param(
    [string]$Dir = (Join-Path (Split-Path -Parent $PSScriptRoot) "test-output")
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing

function Get-PixelInfo {
    param([string]$Path, [int]$X, [int]$Y)
    $bmp = [System.Drawing.Bitmap]::new($Path)
    try {
        $c = $bmp.GetPixel($X, $Y)
        return [ordered]@{
            x = $X
            y = $Y
            rgb = "#{0:X2}{1:X2}{2:X2}" -f $c.R, $c.G, $c.B
            r = [int]$c.R
            g = [int]$c.G
            b = [int]$c.B
        }
    } finally {
        $bmp.Dispose()
    }
}

$before = Join-Path $Dir "PS Bridge Sample-before.png"
$after = Join-Path $Dir "PS Bridge Sample-after.png"
$checks = [ordered]@{}
$checks.beforeExists = Test-Path -LiteralPath $before -PathType Leaf
$checks.afterExists = Test-Path -LiteralPath $after -PathType Leaf

$out = [ordered]@{
    ok = $false
    checks = $checks
    samples = [ordered]@{}
}

if ($checks.beforeExists -and $checks.afterExists) {
    $bmpBefore = [System.Drawing.Bitmap]::new($before)
    $bmpAfter = [System.Drawing.Bitmap]::new($after)
    try {
        $checks.dimensions1200x800 = ($bmpBefore.Width -eq 1200 -and $bmpBefore.Height -eq 800 -and
                                     $bmpAfter.Width -eq 1200 -and $bmpAfter.Height -eq 800)
    } finally {
        $bmpBefore.Dispose()
        $bmpAfter.Dispose()
    }

    $points = @(
        @{ name = "background"; x = 10; y = 10 },
        @{ name = "balloonCenter"; x = 600; y = 320 },
        @{ name = "sunCenter"; x = 965; y = 165 },
        @{ name = "grass"; x = 600; y = 700 },
        @{ name = "cloud"; x = 250; y = 200 }
    )
    foreach ($p in $points) {
        $out.samples[$p.name] = [ordered]@{
            before = Get-PixelInfo -Path $before -X $p.x -Y $p.y
            after = Get-PixelInfo -Path $after -X $p.x -Y $p.y
        }
    }
    $checks.backgroundChangedToWhite = ($out.samples.background.after.rgb -eq "#FFFFFF")
    $checks.backgroundWasBlue = ($out.samples.background.before.rgb -eq "#9FD3F5")
    $checks.balloonPreserved = ($out.samples.balloonCenter.before.rgb -eq $out.samples.balloonCenter.after.rgb -and
                                $out.samples.balloonCenter.after.rgb -eq "#FFE0A6")
    $checks.sunPreserved = ($out.samples.sunCenter.before.rgb -eq $out.samples.sunCenter.after.rgb -and
                           $out.samples.sunCenter.after.rgb -eq "#FFE38A")
    $checks.grassPreserved = ($out.samples.grass.before.rgb -eq $out.samples.grass.after.rgb -and
                              $out.samples.grass.after.rgb -eq "#4F9A70")
    $checks.cloudPreserved = ($out.samples.cloud.before.rgb -eq $out.samples.cloud.after.rgb -and
                             $out.samples.cloud.after.rgb -eq "#F8FCFF")
}

$ok = $true
foreach ($key in $checks.Keys) { if (-not $checks[$key]) { $ok = $false } }
$out.ok = $ok
$out | ConvertTo-Json -Depth 10
if (-not $ok) { exit 1 }
