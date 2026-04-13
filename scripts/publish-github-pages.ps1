param(
    [Parameter(Mandatory = $true)]
    [string]$Repository
)

$ErrorActionPreference = "Stop"

$gitCandidates = @(
    "C:\Program Files\Git\cmd\git.exe",
    "C:\Program Files\Git\bin\git.exe"
)

$ghCandidates = @(
    "C:\Program Files\GitHub CLI\gh.exe"
)

$git = $gitCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
$gh = $ghCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1

if (-not $git) {
    throw "git.exe が見つかりません。Git をインストールしてください。"
}

if (-not $gh) {
    throw "gh.exe が見つかりません。GitHub CLI をインストールしてください。"
}

$repoRoot = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path (Join-Path $repoRoot ".git"))) {
    & $git -C $repoRoot init
    & $git -C $repoRoot branch -M main
}

& $git -C $repoRoot add .

$status = & $git -C $repoRoot status --short
if ($status) {
    & $git -C $repoRoot commit -m "Publish Ebina coupon map"
}

$remoteExists = (& $git -C $repoRoot remote) -contains "origin"
if (-not $remoteExists) {
    & $git -C $repoRoot remote add origin "https://github.com/$Repository.git"
}

& $git -C $repoRoot push -u origin main
& $gh repo edit $Repository --enable-pages --pages-branch main --pages-path /

Write-Host "Published: https://$($Repository.Split('/')[0]).github.io/$($Repository.Split('/')[1])/"
