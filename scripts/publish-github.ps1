param(
    [string]$RepoUrl = $env:GITHUB_REPO_URL,
    [string]$Message = "",
    [switch]$SkipSync
)

$ErrorActionPreference = "Stop"
$mirror = Join-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) "gvscraper-github"

if (-not $SkipSync) {
    $syncScript = Join-Path $PSScriptRoot "sync-github-mirror.ps1"
    & $syncScript -Target $mirror
}

if (-not (Test-Path -LiteralPath $mirror)) {
    throw "Mirror directory not found: $mirror"
}
if (-not (Test-Path -LiteralPath (Join-Path $mirror ".git"))) {
    & git -C $mirror init -b main | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "git init failed" }
}

$existingRemote = ""
$remotes = @(& git -C $mirror remote)
if ($remotes -contains "origin") {
    $existingRemote = (& git -C $mirror remote get-url origin)
}
if ($RepoUrl) {
    if ($existingRemote) {
        & git -C $mirror remote set-url origin $RepoUrl | Out-Null
    } else {
        & git -C $mirror remote add origin $RepoUrl | Out-Null
    }
    if ($LASTEXITCODE -ne 0) { throw "Unable to configure origin remote" }
} elseif (-not $existingRemote) {
    throw "No GitHub remote configured. Set GITHUB_REPO_URL or pass -RepoUrl <repository-url>."
}

$userName = (& git -C $mirror config --get user.name)
if (-not $userName) {
    & git -C $mirror config user.name "GVScraper"
}
$userEmail = (& git -C $mirror config --get user.email)
if (-not $userEmail) {
    & git -C $mirror config user.email "gvscraper@users.noreply.github.com"
}

& git -C $mirror add -A
if ($LASTEXITCODE -ne 0) { throw "git add failed" }
$pending = (& git -C $mirror status --porcelain)
if ($pending) {
    $commitMessage = if ($Message) { $Message } else { "chore: sync GVScraper source" }
    & git -C $mirror commit -m $commitMessage
    if ($LASTEXITCODE -ne 0) { throw "git commit failed" }
} else {
    Write-Output "No changes to commit."
}

$branch = (& git -C $mirror branch --show-current)
if (-not $branch) {
    & git -C $mirror checkout -B main | Out-Null
    $branch = "main"
}

$pushArgs = @("-C", $mirror)
if ($env:GITHUB_TOKEN -and $RepoUrl -match "^https://github\.com/") {
    $auth = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes("x-access-token:$($env:GITHUB_TOKEN)"))
    $pushArgs += @("-c", "http.https://github.com/.extraheader=AUTHORIZATION: basic $auth")
}
$pushArgs += @("push", "-u", "origin", $branch)
& git @pushArgs
if ($LASTEXITCODE -ne 0) { throw "git push failed" }
Write-Output "Published mirror to origin/$branch"
