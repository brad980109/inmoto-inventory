# 伺服器第一次安裝：請在專案資料夾裡，用「系統管理員身分」開 PowerShell 執行
#   powershell -ExecutionPolicy Bypass -File scripts\install-server.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$port = 3000
$taskName = 'INMOTO 進銷存'

function Need($cmd, $hint) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Write-Host "找不到 $cmd，請先安裝：$hint" -ForegroundColor Red; exit 1 }
}
Need node 'https://nodejs.org （22.5 版以上）'
Need git 'https://git-scm.com/download/win'

$nodeVer = [version]((node -v).TrimStart('v'))
if ($nodeVer -lt [version]'22.5.0') { Write-Host "Node 版本 $nodeVer 太舊，需要 22.5 以上" -ForegroundColor Red; exit 1 }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Write-Host '請用「以系統管理員身分執行」開 PowerShell 再跑一次' -ForegroundColor Red; exit 1 }

Write-Host '1/4 安裝套件…' -ForegroundColor Cyan
npm install --no-audit --no-fund
if ($LASTEXITCODE) { exit 1 }

Write-Host '2/4 建置畫面…' -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE) { exit 1 }

Write-Host '3/4 開放防火牆連接埠…' -ForegroundColor Cyan
if (-not (Get-NetFirewallRule -DisplayName $taskName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $taskName -Direction Inbound -Protocol TCP -LocalPort $port -Action Allow -Profile Any | Out-Null
}

Write-Host '4/4 設定開機自動啟動…' -ForegroundColor Cyan
$node = (Get-Command node).Source
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$root\scripts\run-server.mjs`"" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtStartup
# S4U：不用登入 Windows 也會在背景執行，不需要存密碼
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $taskName

Start-Sleep -Seconds 4
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | Select-Object -ExpandProperty IPAddress
Write-Host ''
Write-Host '安裝完成！系統已在背景執行，之後開機也會自動啟動。' -ForegroundColor Green
foreach ($ip in $ips) { Write-Host "  同事連線：http://${ip}:$port" }
Write-Host "  執行紀錄：$root\logs\server.log"
