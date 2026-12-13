param([switch]$Install, [switch]$Offline, [switch]$CheckOnly, [string]$Proxy)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'android-env.ps1')
Set-Location -LiteralPath $projectRoot
Write-Host "JDK: $jdkPath"
Write-Host "Android SDK: $sdkPath"
$gradleCandidates = @($env:VIDEOPLAY_GRADLE, "$projectRoot\.tools\gradle-8.11.1\bin\gradle.bat", 'D:\zhouh\BookReader\.tools\gradle-8.11.1\bin\gradle.bat')
$gradlePath = $gradleCandidates | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
if ($CheckOnly) {
    if (-not $gradlePath) { Write-Host 'Gradle 8.11.1 将在首次构建时自动下载。' }
    Write-Host '环境检查通过。'
    exit 0
}
if (-not $gradlePath) {
    $toolsPath = Join-Path $projectRoot '.tools'
    New-Item -ItemType Directory -Force -Path $toolsPath | Out-Null
    $zipPath = Join-Path $toolsPath 'gradle-8.11.1-bin.zip'
    Write-Host '正在下载 Gradle 8.11.1...'
    Invoke-WebRequest 'https://services.gradle.org/distributions/gradle-8.11.1-bin.zip' -OutFile $zipPath
    $expected = (Invoke-RestMethod 'https://services.gradle.org/distributions/gradle-8.11.1-bin.zip.sha256').Trim()
    if ((Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expected.ToLowerInvariant()) { throw 'Gradle SHA256 校验失败，请重新下载。' }
    Expand-Archive -LiteralPath $zipPath -DestinationPath $toolsPath -Force
    $gradlePath = Join-Path $toolsPath 'gradle-8.11.1\bin\gradle.bat'
}
$sdkForProperties = $sdkPath.Replace('\', '/')
[System.IO.File]::WriteAllText((Join-Path $projectRoot 'local.properties'), "sdk.dir=$sdkForProperties`n", [System.Text.UTF8Encoding]::new($false))
# Reuse the existing dependency cache for reads; keep generated caches inside this project.
$sharedModules = 'D:\zhouh\BookReader\.tools\build-gradle-home\caches'
if (Test-Path -LiteralPath (Join-Path $sharedModules 'modules-2')) { $env:GRADLE_RO_DEP_CACHE = $sharedModules }
$buildArgs = @('--no-daemon', '--console=plain', '--max-workers=4', '-Pkotlin.compiler.execution.strategy=in-process', 'assembleDebug', 'lintDebug')
if ($Offline) { $buildArgs += '--offline' }
if ($Proxy) {
    $proxyUri = $null
    if (-not [Uri]::TryCreate($Proxy, [UriKind]::Absolute, [ref]$proxyUri) -or
        $proxyUri.Scheme -ne 'http' -or -not $proxyUri.Host -or $proxyUri.UserInfo -or
        $proxyUri.AbsolutePath -ne '/' -or $proxyUri.Query -or $proxyUri.Fragment) {
        throw 'Proxy must be an HTTP proxy URL without credentials, for example http://127.0.0.1:7890'
    }
    $buildArgs += @("-Dhttp.proxyHost=$($proxyUri.Host)", "-Dhttp.proxyPort=$($proxyUri.Port)",
        "-Dhttps.proxyHost=$($proxyUri.Host)", "-Dhttps.proxyPort=$($proxyUri.Port)")
}

# Launch in the matching JVM so --no-daemon does not require a loopback socket.
$gradleHome = Split-Path -Parent (Split-Path -Parent $gradlePath)
$launcher = Join-Path $gradleHome 'lib\gradle-launcher-8.11.1.jar'
$agent = Join-Path $gradleHome 'lib\agents\gradle-instrumentation-agent-8.11.1.jar'
$logDir = Join-Path $projectRoot '.tools\build-logs'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logPath = Join-Path $logDir 'build-latest.log'
Write-Host "Build log: $logPath"
$previousErrorAction = $ErrorActionPreference
try {
    # Windows PowerShell converts redirected native stderr into ErrorRecords.
    # Capture them without aborting before Gradle reports its actual failure.
    $ErrorActionPreference = 'Continue'
    if ((Test-Path -LiteralPath $launcher) -and (Test-Path -LiteralPath $agent)) {
        & (Join-Path $jdkPath 'bin\java.exe') '-Xmx2048m' '-Dfile.encoding=UTF-8' "-javaagent:$agent" '-classpath' $launcher 'org.gradle.launcher.GradleMain' @buildArgs 2>&1 | Tee-Object -FilePath $logPath
    } else {
        & $gradlePath @buildArgs 2>&1 | Tee-Object -FilePath $logPath
    }
    $gradleExitCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $previousErrorAction
}
if ($gradleExitCode -ne 0) { throw "APK 构建失败（Gradle 退出码 $gradleExitCode）。请查看上方的 What went wrong / 编译错误。完整日志：$logPath" }
$artifactDir = Join-Path $projectRoot 'artifacts'
New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
$apkPath = Join-Path $artifactDir 'VideoPlay-debug.apk'
Copy-Item -LiteralPath (Join-Path $projectRoot 'app\build\outputs\apk\debug\app-debug.apk') -Destination $apkPath -Force
Write-Host "APK 已生成: $apkPath"
if ($Install) {
    $adbPath = Join-Path $sdkPath 'platform-tools\adb.exe'
    & $adbPath install -r $apkPath
    if ($LASTEXITCODE -ne 0) { throw '安装失败：请连接设备并启用 USB 调试。' }
    & $adbPath shell am start -n com.videoplay.app/.MainActivity
    if ($LASTEXITCODE -ne 0) { throw '应用启动失败。' }
}
