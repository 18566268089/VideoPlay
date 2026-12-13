# Configuration is local to the current PowerShell process. Shared BookReader tools are read only.
$projectRoot = Split-Path -Parent $PSScriptRoot
$jdkCandidates = @($env:VIDEOPLAY_JAVA_HOME, "$projectRoot\.tools\jdk-21", $env:JAVA_HOME, "$env:LOCALAPPDATA\AndroidTools\jdk-21", 'D:\zhouh\BookReader\.tools\jdk-21', "$env:ProgramFiles\Android\Android Studio\jbr")
$jdkPath = $jdkCandidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'bin\java.exe')) } | Select-Object -First 1
if (-not $jdkPath) { throw '未找到 JDK。请安装 JDK 17/21，或设置 VIDEOPLAY_JAVA_HOME。' }
$sdkCandidates = @($env:VIDEOPLAY_ANDROID_SDK, "$projectRoot\.tools\android-sdk", $env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "$env:LOCALAPPDATA\AndroidTools\android-sdk", 'D:\zhouh\BookReader\.tools\android-sdk', "$env:LOCALAPPDATA\Android\Sdk")
$sdkPath = $sdkCandidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'platforms\android-35\android.jar')) } | Select-Object -First 1
if (-not $sdkPath) { throw '未找到 Android SDK 35。请安装 platforms;android-35 和 build-tools;35.0.0，或设置 VIDEOPLAY_ANDROID_SDK。' }
$env:JAVA_HOME = $jdkPath
$env:ANDROID_HOME = $sdkPath
$env:ANDROID_SDK_ROOT = $sdkPath
$env:GRADLE_USER_HOME = Join-Path $projectRoot '.tools\gradle-home'
$env:PATH = "$jdkPath\bin;$sdkPath\platform-tools;$env:PATH"
