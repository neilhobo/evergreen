<#
  Release notes: the deploy side.

  How a release gets its notes
  ----------------------------
  1. Before a deploy, the notes for it are written to release-notes\draft.json (by Claude, from
     the diff this script prints with -Diff; commit messages are not a source, they say nothing).
  2. deploy-to-evergreen.ps1 ships that draft beside the API as release-notes-pending.json,
     stamped with the build version. The API files it as a DRAFT release when it starts
     (Services/ReleaseDraftImporter.cs). Staff see nothing yet.
  3. Super Admin > Release notes: reword, choose who sees each line, Publish.
  4. After a successful deploy the draft is moved to release-notes\released\<version>.json and
     the exact tree that went out is recorded under the git ref refs/deployed/evergreen, so the
     next -Diff shows precisely what has changed since - committed or not.

  draft.json
  ----------
    { "notes": [ { "kind": "New|Improved|Fixed|Internal",
                   "title": "...", "body": "...", "area": "Admin > Staff",
                   "audience": "everyone|admins|hidden",
                   "feature": "LidlOrders" } ] }
  body, area, audience and feature are optional. audience defaults to everyone (hidden for
  Internal). feature is a staged-feature flag name (TauriAdmin src/api/features.ts FEATURE): the
  line is held until that flag is switched on in Staging.

  Usage
  -----
    powershell -File release-notes\release-notes.ps1 -Diff
        What has changed since the last deploy: a file list on screen, the full diff in a file
        whose path is printed last.

  Dot-sourced by the deploy script for Export-ReleaseDraft / Complete-ReleaseDeploy.
#>
param([switch]$Diff, [switch]$NumStat)

$script:RnRef = 'refs/deployed/evergreen'
# Left out of the diff: build output and lock files say nothing a reader of release notes needs.
$script:RnExclude = @(
    ':(exclude)Globeweigh.Api/wwwroot',
    ':(exclude)release-notes',
    ':(exclude)**/package-lock.json',
    ':(exclude)**/pubspec.lock',
    ':(exclude)**/Cargo.lock'
)

# git through cmd so its stderr chatter (CRLF warnings) never becomes a PowerShell error under
# $ErrorActionPreference = 'Stop' (PS 5.1 turns redirected native stderr into ErrorRecords).
function Invoke-RnGit([string]$Repo, [string]$GitArgs) {
    $out = cmd /c "git -C `"$Repo`" $GitArgs 2>nul"
    if ($LASTEXITCODE -ne 0) { throw "git $GitArgs failed ($LASTEXITCODE)." }
    $global:LASTEXITCODE = 0
    return $out
}

# The working tree as a git tree object - tracked, modified AND new files (.gitignore honoured) -
# without touching the real index or the working tree. A copy of the real index keeps git's
# stat cache, so only changed files are re-hashed.
function Get-RnWorkingTree([string]$Repo) {
    $realIndex = Join-Path $Repo '.git\index'
    $tmpIndex = Join-Path $env:TEMP "gw-release-notes-index-$PID"
    Copy-Item $realIndex $tmpIndex -Force
    $before = $env:GIT_INDEX_FILE
    $env:GIT_INDEX_FILE = $tmpIndex
    try {
        Invoke-RnGit $Repo 'add -A' | Out-Null
        return (Invoke-RnGit $Repo 'write-tree' | Select-Object -First 1).Trim()
    } finally {
        $env:GIT_INDEX_FILE = $before
        Remove-Item $tmpIndex -Force -ErrorAction SilentlyContinue
    }
}

# What the last deploy shipped, or $null if no deploy has recorded one yet.
function Get-RnDeployedCommit([string]$Repo) {
    $sha = cmd /c "git -C `"$Repo`" rev-parse --verify --quiet $script:RnRef 2>nul"
    $global:LASTEXITCODE = 0
    if ($sha) { return ($sha | Select-Object -First 1).Trim() }
    return $null
}

function Show-ReleaseDiff([string]$Repo) {
    $base = Get-RnDeployedCommit $Repo
    if ($base) {
        $when = (Invoke-RnGit $Repo "log -1 --format=%cd_%s --date=format:%Y-%m-%d_%H:%M $base" | Select-Object -First 1)
        Write-Host "Changes since the last deploy ($when):" -ForegroundColor Cyan
    } else {
        $base = 'HEAD'
        Write-Warning "No deploy has been recorded yet ($script:RnRef is missing), so this is only the UNCOMMITTED work against HEAD. Anything committed since the last deploy is not in it."
    }
    $tree = Get-RnWorkingTree $Repo
    $paths = '-- . ' + (($script:RnExclude | ForEach-Object { "`"$_`"" }) -join ' ')
    Invoke-RnGit $Repo "diff --stat=160 $base $tree $paths" | ForEach-Object { Write-Host $_ }
    $patch = Join-Path $env:TEMP 'evergreen-release-diff.patch'
    $lines = Invoke-RnGit $Repo "diff $base $tree $paths"
    [IO.File]::WriteAllLines($patch, [string[]]@($lines), (New-Object Text.UTF8Encoding $false))
    Write-Host "Full diff: $patch" -ForegroundColor Green
}

# Ship release-notes\draft.json with this publish, stamped with the version. Returns $true when
# a draft went in. A broken draft stops the deploy BEFORE the server is touched.
function Export-ReleaseDraft([string]$Repo, [string]$Stage, [string]$Version) {
    $draftPath = Join-Path $Repo 'release-notes\draft.json'
    if (-not (Test-Path $draftPath)) {
        Write-Warning "No release-notes\draft.json - this release goes out WITHOUT release notes (lines can still be added by hand in Super Admin > Release notes once any later draft exists)."
        return $false
    }
    $draft = Get-Content $draftPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $notes = @($draft.notes | Where-Object { $_ -and $_.title })
    if ($notes.Count -eq 0) { throw "release-notes\draft.json has no notes with a title. Fix it or delete it." }
    $pending = [ordered]@{ version = $Version; notes = $notes }
    $json = $pending | ConvertTo-Json -Depth 6
    [IO.File]::WriteAllText((Join-Path $Stage 'release-notes-pending.json'), $json, (New-Object Text.UTF8Encoding $false))
    Write-Host "Release notes: shipping a draft of $($notes.Count) lines as $Version." -ForegroundColor Cyan
    return $true
}

# After the server has the new build: file the draft away and record what went out. Never
# fails the deploy - the release is already live by now.
function Complete-ReleaseDeploy([string]$Repo, [string]$Version, [bool]$DraftShipped) {
    try {
        if ($DraftShipped) {
            $released = Join-Path $Repo 'release-notes\released'
            if (-not (Test-Path $released)) { New-Item -ItemType Directory -Force -Path $released | Out-Null }
            Move-Item (Join-Path $Repo 'release-notes\draft.json') (Join-Path $released "$Version.json") -Force
            Write-Host "Release notes: draft filed as release-notes\released\$Version.json. Review and publish it in Super Admin > Release notes." -ForegroundColor Green
        }
        $tree = Get-RnWorkingTree $Repo
        $parent = Get-RnDeployedCommit $Repo
        $parentArg = if ($parent) { "-p $parent" } else { '' }
        $commit = (Invoke-RnGit $Repo "commit-tree $tree $parentArg -m `"Deployed $Version`"" | Select-Object -First 1).Trim()
        Invoke-RnGit $Repo "update-ref $script:RnRef $commit" | Out-Null
        Write-Host "Release notes: recorded this deploy as $script:RnRef ($($commit.Substring(0, 7)))." -ForegroundColor DarkGray
    } catch {
        Write-Warning "Release notes: could not record this deploy ($($_.Exception.Message)). The deploy itself is fine; the next -Diff may show too much."
    }
}

# Machine-readable: nothing but the lines described in the header on stdout.
function Show-ReleaseNumStat([string]$Repo) {
    $base = Get-RnDeployedCommit $Repo
    $when = ''
    if ($base) {
        $when = (Invoke-RnGit $Repo "log -1 --format=%cd --date=format:%Y-%m-%dT%H:%M:%S $base" | Select-Object -First 1)
    } else {
        $base = 'HEAD'
    }
    $tree = Get-RnWorkingTree $Repo
    $paths = '-- . ' + (($script:RnExclude | ForEach-Object { "`"$_`"" }) -join ' ')
    Write-Output "BASE`t$when"
    Invoke-RnGit $Repo "-c core.quotepath=off diff --numstat $base $tree $paths" | ForEach-Object { Write-Output $_ }
}

if ($NumStat) {
    $ErrorActionPreference = 'Stop'
    Show-ReleaseNumStat (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
}

if ($Diff) {
    $ErrorActionPreference = 'Stop'
    Show-ReleaseDiff (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
}
