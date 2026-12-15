# One-time setup so a Picking tablet installs release updates with NO Android prompts and
# reopens the app by itself afterwards (the in-app Update screen; see AppUpdater.kt).
#
# Without it the update still works, but Android asks the picker to confirm the install,
# Play Protect may stop it ("App scan recommended"), and the picker has to open the app
# again by hand. Android 11 and older always ask to confirm, provisioned or not.
#
# Needs adb access to the tablet ONCE - either:
#   USB:      plug it in, accept the debugging prompt        -> provision-update.ps1
#   Wireless: Settings > Developer options > Wireless debugging > Pair device with code,
#             then: provision-update.ps1 -DeviceHost 192.168.x.x -PairPort NNNNN -PairCode 123456 -ConnectPort NNNNN
#
# Safe to re-run. Settings survive app updates; a factory reset or an uninstall of the app
# needs it run again.

param(
    [string]$DeviceHost,        # wireless: tablet IP; omit for USB
    [int]$PairPort,             # wireless pairing port (from the pair dialog)
    [string]$PairCode,          # wireless 6-digit pairing code
    [int]$ConnectPort           # wireless debugging connect port (shown on the main page)
)

$ErrorActionPreference = "Stop"
$PKG = "com.globeweigh.globeweigh_picking"
$adb = "adb"

$serialArgs = @()
if ($DeviceHost) {
    if ($PairPort -and $PairCode) {
        & $adb pair "${DeviceHost}:${PairPort}" $PairCode
        if ($LASTEXITCODE -ne 0) { throw "adb pair failed" }
    }
    if ($ConnectPort) {
        & $adb connect "${DeviceHost}:${ConnectPort}"
        if ($LASTEXITCODE -ne 0) { throw "adb connect failed" }
        $serialArgs = @("-s", "${DeviceHost}:${ConnectPort}")
    }
}
& $adb @serialArgs wait-for-device

$model = (& $adb @serialArgs shell getprop ro.product.model).Trim()
$release = (& $adb @serialArgs shell getprop ro.build.version.release).Trim()
$sdk = [int](& $adb @serialArgs shell getprop ro.build.version.sdk).Trim()
Write-Host "==> $model, Android $release (API $sdk)"

$installed = & $adb @serialArgs shell pm list packages $PKG
if (-not ($installed -match [regex]::Escape($PKG))) {
    throw "Globeweigh Picking is not installed on this tablet - install it first."
}

# Let the app install its own updates (Settings > Apps > Special access > Install unknown
# apps), so the picker is never sent to that settings page.
& $adb @serialArgs shell appops set $PKG REQUEST_INSTALL_PACKAGES allow
if ($LASTEXITCODE -ne 0) { throw "could not allow REQUEST_INSTALL_PACKAGES" }

# "Display over other apps": lets the app reopen itself once an update has replaced it.
& $adb @serialArgs shell appops set $PKG SYSTEM_ALERT_WINDOW allow
if ($LASTEXITCODE -ne 0) { throw "could not allow SYSTEM_ALERT_WINDOW" }

# Switch off Google Play Protect app scanning. Left on, it stops in-app updates with
# "App scan recommended - Play Protect hasn't seen this app before" (each new build is new
# to Google). To switch scanning back on, set the first value to 1.
& $adb @serialArgs shell settings put global package_verifier_user_consent -1
& $adb @serialArgs shell settings put global verifier_verify_adb_installs 0

Write-Host ""
Write-Host "================ DONE ================" -ForegroundColor Green
if ($sdk -lt 31) {
    Write-Host "Android $release is older than 12: updates will still show Android's confirm prompt." -ForegroundColor Yellow
} else {
    Write-Host "Release updates on this tablet now install without prompts and restart the app."
    Write-Host "(Android may still ask once, on the first update after the app was installed from a PC.)"
}
