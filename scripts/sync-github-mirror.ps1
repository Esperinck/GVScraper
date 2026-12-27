param(
    [string]$Target = ""
)

$ErrorActionPreference = "Stop"
$source = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
if (-not $Target) {
    $Target = Join-Path (Split-Path $source -Parent) "gvscraper-github"
}
$target = $Target

if ([string]::IsNullOrWhiteSpace($target)) {
    throw "Target directory is empty"
}
$sourceFull = [System.IO.Path]::GetFullPath($source).TrimEnd('\')
$targetFull = [System.IO.Path]::GetFullPath($target).TrimEnd('\')
if ($sourceFull -ieq $targetFull) {
    throw "Target directory must not be the source directory"
}

$excludeDirs = @(
    (Join-Path $sourceFull "data"),
    (Join-Path $sourceFull "node_modules"),
    (Join-Path $sourceFull "tests\.tmp"),
    (Join-Path $sourceFull "dist"),
    (Join-Path $targetFull ".git")
)
$excludeFiles = @(
    (Join-Path $sourceFull ".gvscraper-tray.json"),
    (Join-Path $sourceFull "docs\screenshot-dashboard.png")
)

New-Item -ItemType Directory -Path $targetFull -Force | Out-Null
& robocopy $sourceFull $targetFull /MIR /XD @excludeDirs /XF @excludeFiles /NFL /NDL /NJH /NJS /NP | Out-Null
$code = $LASTEXITCODE
if ($code -ge 8) {
    throw "robocopy failed with exit code $code"
}

# Sanitize only the mirrored documents; never touch the source tree.
foreach ($relative in @("README.md", "docs\QA_REPORT.md")) {
    $file = Join-Path $targetFull $relative
    if (-not (Test-Path -LiteralPath $file)) { continue }
    $text = [System.IO.File]::ReadAllText($file, [System.Text.Encoding]::UTF8)
    if ($relative -eq "README.md") {
        $text = $text -replace '(?m)^!\[[^\]]*\]\(docs/screenshot-dashboard\.png\)\r?\n\r?\n', ""
    }
    $text = $text -replace 'cd E:\\Drive\\DSH\\gvscraper', "cd gvscraper"
    [System.IO.File]::WriteAllText($file, $text, (New-Object System.Text.UTF8Encoding($false)))
}

Write-Output "Synced GitHub mirror: $targetFull"
