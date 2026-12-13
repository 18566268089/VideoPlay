param([string]$Avd = '', [switch]$List)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'android-env.ps1')
$emulatorPath = Join-Path $sdkPath 'emulator\emulator.exe'
if (-not (Test-Path -LiteralPath $emulatorPath)) { throw '尚未安装 Android Emulator。请在 Android Studio 的 SDK Manager 安装 Emulator，再用 Device Manager 创建 Android 8.0+ 虚拟设备。无 SDK 预览请运行 start-mobile.cmd。' }
$avds = @(& $emulatorPath -list-avds)
if ($List) { $avds; exit 0 }
if (-not $avds.Count) { throw '没有可用 AVD，请先在 Android Studio Device Manager 创建虚拟设备。' }
if (-not $Avd) { $Avd = $avds[0] }
if ($Avd -notin $avds) { throw "未找到 AVD: $Avd。运行 start-emulator.cmd -List 查看可用设备。" }
Start-Process -FilePath $emulatorPath -ArgumentList @('-avd', $Avd) -WindowStyle Normal
Write-Host '模拟器已启动。完成开机后执行 build-apk.cmd -Install 安装并打开播放器。'
