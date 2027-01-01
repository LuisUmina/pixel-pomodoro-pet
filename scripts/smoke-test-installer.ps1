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
$storage = Join-Path $env:LOCALAPPDATA "dev.luisumina.pixel-pomodoro-pet\EBWebView\Default\Local Storage\leveldb"

Write-Host "Installing $Installer"
$setup = Start-Process $Installer -ArgumentList "/S" -Wait -PassThru
if ($setup.ExitCode -ne 0) { throw "The installer exited with code $($setup.ExitCode)." }
if (-not (Test-Path $exe)) { throw "The installer did not leave $exe." }

# A build that cannot find its frontend still opens a window, just an empty
# one, so a live process proves little. The timer is saved as soon as the app
# is up, which only happens once the page has loaded and its code has run.
function Test-TimerSaved {
    foreach ($file in Get-ChildItem $storage -Filter "*.log" -ErrorAction SilentlyContinue) {
        # The browser keeps it open, so it has to be shared for writing too.
        $stream = [IO.File]::Open($file.FullName, "Open", "Read", "ReadWrite, Delete")
        $reader = [IO.StreamReader]::new($stream, [Text.Encoding]::GetEncoding("iso-8859-1"))
        try { if ($reader.ReadToEnd().Contains("pixel-pomodoro-pet:session")) { return $true } }
        finally { $reader.Dispose() }
    }
    return $false
}

$app = Start-Process $exe -PassThru
$opened = $false
for ($try = 0; $try -lt 60 -and -not $opened; $try++) {
    Start-Sleep -Seconds 1
    if ($app.HasExited) { throw "The app closed on its own with code $($app.ExitCode)." }
    $opened = Test-TimerSaved
}
if (-not $opened) { throw "The app opened, but its page never ran." }
Write-Host "The widget opened after $try s, version $((Get-Item $exe).VersionInfo.ProductVersion)"

Stop-Process -Id $app.Id -Force
Start-Sleep -Seconds 2

# As if "open with Windows" were on: uninstalling has to take that along too.
$run = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
Set-ItemProperty $run -Name "Pixel Pomodoro Pet" -Value "`"$exe`""

Start-Process (Join-Path $folder "uninstall.exe") -ArgumentList "/S" -Wait
# The uninstaller hands over to a copy of itself, so it returns early.
for ($try = 0; $try -lt 20 -and (Test-Path $exe); $try++) { Start-Sleep -Seconds 1 }
if (Test-Path $exe) { throw "The uninstaller left the app behind." }
if ((Get-Item $run).Property -contains "Pixel Pomodoro Pet") { throw "The uninstaller left the autostart entry behind." }
Write-Host "Uninstalled cleanly"
