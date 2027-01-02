# Package a labelled test build and publish it as a GitHub pre-release.
# One command, no AI session needed:
#   powershell -ExecutionPolicy Bypass -File scripts/package-test-build.ps1
# Optional: -Label native-overlay -Tag test-native-overlay-20261111 -Backend native
#
# Mirrors the manual test-build procedure: full build + keyhook + presenter,
# a scratch electron-builder config derived from package.json (zip only, no
# ffmpeg — auto-clipping is unavailable in test builds), testBuildLabel and
# overlayBackend stamped into the packaged package.json so the app
# identifies itself and selects the overlay backend, then gh release.
#
# The installer (One.Trick.Setup.<version>.exe) is built and published next to
# the zip. Zip-only betas never replaced the installed copy, so the Start-menu
# and desktop shortcuts kept launching an old build (on the League PC every game
# from 2026-12-02 ran 1.7.1-test.17 while 1.8.0-beta.6 was "current").
# CI path: pushing a tag vX.Y.Z-beta.N runs .github/workflows/release-beta.yml, which builds the
# same thing and publishes the pre-release with no manual step; this script is the fallback.
# -ZipOnly restores the old zip-only behaviour.
param(
    [string]$Label = 'native-overlay',
    [string]$Tag = 'test-native-overlay-20261111',
    [string]$Backend = 'native',
    [string]$Version = '',
    [string]$NotesFile = '',
    [switch]$NoPublish,
    [switch]$ZipOnly
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')

function Step([string]$Name, [scriptblock]$Run) {
    Write-Host "== $Name"
    & $Run
    if ($LASTEXITCODE -ne 0) { throw "$Name failed with exit code $LASTEXITCODE" }
}

Step 'app build (tsc + vite)' { npm run build }
Step 'electron build' { npm run electron:build }
Step 'keyhook build' { npm run build:keyhook }
Step 'presenter build' { npm run build:presenter }

# Scratch builder config: package.json's build, zip only, minus ffmpeg, with
# the test-build label and overlay backend merged into the packaged
# package.json via extraMetadata (the same mechanism as the earlier test
# builds — the source file is untouched).
try {
    node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));const b={...p.build};b.win={...b.win,target:$(if ($ZipOnly) { "['zip']" } else { "['zip','nsis']" })};b.extraResources=(b.extraResources||[]).filter(r=>!(r.from||'').includes('ffmpeg'));b.extraMetadata={testBuildLabel:'$Label',overlayBackend:'$Backend'};if('$Version')b.extraMetadata.version='$Version';fs.writeFileSync('build-scratch.json',JSON.stringify(b,null,2))"
    if ($LASTEXITCODE -ne 0) { throw 'scratch config failed' }

    if ($ZipOnly) {
        Step 'electron-builder (zip, no ffmpeg)' { npx electron-builder --config build-scratch.json --win zip }
    } else {
        Step 'electron-builder (zip + installer, no ffmpeg)' { npx electron-builder --config build-scratch.json --win zip nsis }
    }
} finally {
    Remove-Item 'build-scratch.json' -ErrorAction SilentlyContinue
}

$version = if ($Version) { $Version } else { (Get-Content 'package.json' -Raw | ConvertFrom-Json).version }
$zip = "release/One.Trick.$version.zip"
if (-not (Test-Path $zip)) { throw "expected artifact missing: $zip" }
$assets = @($zip)
if (-not $ZipOnly) {
    $setup = "release/One.Trick.Setup.$version.exe"
    if (-not (Test-Path $setup)) { throw "expected artifact missing: $setup" }
    $assets += $setup
}

$notes = @"
Test build: native overlay remake. The HUD is rendered offscreen by Chromium and presented by onetrick-presenter.exe, a plain Win32 layered window — Chromium no longer owns an on-screen window, so the DWM/MPO presentation path is out of the picture. Locked mode uses the native presenter; unlocked/align still use the Electron window.

Status: implemented and gate-verified off-device (full verify suite, lint, typechecks). NOT yet verified in a real match — that is what this build is for.

Acceptance: kill every OneTrick.exe first, run this build (title must read "One Trick · TEST BUILD $Label"), play one full match.
Pass = overlay visible at match end, and %APPDATA%\One Trick\logs\presenter.log shows exactly ONE 'created' line between match-start and match-end, with no 'destroy' line in between and frames flowing.
Auto-clipping unavailable in this build (no ffmpeg). Recorder unchanged, not included.

Compliance caveat: Riot Developer Portal registration/audit is documented in docs/compliance/ but NOT submitted; live Mayhem OCR/current-roll reading is disabled in public builds. The pending status is also shown in Profile → About, the Mayhem guide and the website. Not a Riot-approved release.

Windows smoke caveat: UNVERIFIED — node scripts/smoke-mayhem-e2e.mjs was not run for this build (no Windows host in the build environment). Before publishing, run it on Windows with the screen on and confirm the ranked section and the Mayhem static-only checks pass: no augment panel/names and no live OCR/pick log lines when the roll fixture is displayed. See docs/verification-windows-smoke-static-mayhem.md.
"@

if ($NotesFile -and (Test-Path $NotesFile)) { $notes = Get-Content $NotesFile -Raw }
if ($NoPublish) { Write-Host "Built $($assets -join ', ') (not published)"; return }
Step 'publish pre-release' { gh release create $Tag --prerelease --title "Test build $Tag" --notes $notes @assets }
Write-Host "Done: pre-release $Tag published with $($assets -join ', ')"
