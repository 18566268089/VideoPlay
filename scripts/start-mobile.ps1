param([int]$Port = 4188, [switch]$NoOpen)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $projectRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '请安装 Node.js 20 或更新版本，然后重新启动。' }
$env:PORT = "$Port"
if (-not $NoOpen) {
    $url = "http://127.0.0.1:$Port/?mobile=1"
    $browserPaths = @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Google\Chrome\Application\chrome.exe")
    $browserPath = $browserPaths | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if ($browserPath) { Start-Process -FilePath $browserPath -ArgumentList "--app=$url", '--window-size=470,960' -WindowStyle Normal }
    else { Start-Process $url }
}
& node (Join-Path $PSScriptRoot 'preview.mjs')
exit $LASTEXITCODE
