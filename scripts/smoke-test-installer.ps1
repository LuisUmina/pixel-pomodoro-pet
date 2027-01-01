# Installs the app from its installer, checks that the widget really opens, and
# uninstalls it. Meant for the throwaway machine the release workflow runs on:
# it would replace, and then remove, a copy you have installed.
param([Parameter(Mandatory)] [string] $Installer)

$ErrorActionPreference = "Stop"

if (-not $env:CI) {
    throw "This uninstalls Pixel Pomodoro Pet when it finishes. Only run it in CI."
}

$folder = Join-Path $env:LOCALAPPDATA "Pixel Pomodoro Pet"
$exe = Join-Path $folder "pixel-pomodoro-pet.exe"
$port = 9222

Write-Host "Installing $Installer"
$setup = Start-Process $Installer -ArgumentList "/S" -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "The installer exited with code $($setup.ExitCode)." }
if (-not (Test-Path $exe)) { throw "The installer did not leave $exe." }

# A build that cannot find its frontend still opens a window, just an empty
# one, so a live process proves little. The page itself has to answer.
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-port=$port"
$app = Start-Process $exe -PassThru
$page = $null
for ($try = 0; $try -lt 30 -and -not $page; $try++) {
    Start-Sleep -Seconds 1
    if ($app.HasExited) { throw "The app closed on its own with code $($app.ExitCode)." }
    try {
        $page = Invoke-RestMethod "http://127.0.0.1:$port/json" |
            Where-Object { $_.type -eq "page" -and $_.title -eq "Pixel Pomodoro Pet" -and $_.url -like "*tauri.localhost*" }
    } catch {
        # Not listening yet.
    }
}
if (-not $page) { throw "The app opened, but its page never loaded." }
Write-Host "The widget opened: $($page.title) at $($page.url), version $((Get-Item $exe).VersionInfo.ProductVersion)"

Stop-Process -Id $app.Id -Force
Start-Sleep -Seconds 2

Start-Process (Join-Path $folder "uninstall.exe") -ArgumentList "/S" -Wait
# The uninstaller hands over to a copy of itself, so it returns early.
for ($try = 0; $try -lt 20 -and (Test-Path $exe); $try++) { Start-Sleep -Seconds 1 }
if (Test-Path $exe) { throw "The uninstaller left the app behind." }
Write-Host "Uninstalled cleanly"
