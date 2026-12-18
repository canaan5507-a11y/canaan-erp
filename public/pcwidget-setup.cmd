@echo off
chcp 65001 >nul
set "ERPW_FILE=%~f0"
powershell -NoProfile -STA -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:ERPW_FILE,[Text.Encoding]::UTF8); $i=$s.IndexOf('#'+'PS-START'); Invoke-Expression $s.Substring($i)"
echo.
pause
exit /b
#PS-START
# ── 가나안ERP PC 위젯 설치 (v239) ──
# 이 파일을 두 번 누르면: 바탕화면과 「시작 프로그램」에 「가나안 위젯」 바로가기를 만들고 바로 엽니다.
# 컴퓨터를 켜면 위젯 창이 오른쪽 위에 저절로 뜹니다.
# 지우기: 바탕화면 「가나안 위젯」과 시작 프로그램(Win+R → shell:startup)의 「가나안 위젯」 삭제
$ErrorActionPreference = 'Stop'
try {
  $url = 'https://canaan-erp.canaan5507.workers.dev/pcwidget.html'
  $cands = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
    (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
    (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
    (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
  )
  $br = $cands | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
  if (-not $br) { throw '엣지나 크롬을 찾지 못했어요.' }
  Add-Type -AssemblyName System.Windows.Forms
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $w = 780; $h = 620
  if ($w -gt $wa.Width - 40) { $w = $wa.Width - 40 }
  if ($h -gt $wa.Height - 60) { $h = $wa.Height - 60 }
  $x = $wa.Right - $w - 16; $y = $wa.Top + 16
  # 위젯만 쓰는 따로 된 브라우저 칸 (로그인·창 위치를 기억, 평소 브라우저와 섞이지 않음)
  $prof = Join-Path $env:LOCALAPPDATA 'CanaanERP\widget-browser'
  New-Item -ItemType Directory -Force -Path $prof | Out-Null
  $barg = "--app=$url --user-data-dir=`"$prof`" --window-size=$w,$h --window-position=$x,$y --no-first-run --no-default-browser-check"
  $ws = New-Object -ComObject WScript.Shell
  $made = @()
  foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Startup'))) {
    $lnk = $ws.CreateShortcut((Join-Path $dir '가나안 위젯.lnk'))
    $lnk.TargetPath = $br
    $lnk.Arguments = $barg
    $lnk.WorkingDirectory = Split-Path $br
    $lnk.IconLocation = "$br,0"
    $lnk.Description = '가나안ERP 공유달력·오늘 가불 위젯'
    $lnk.Save()
    $made += $dir
  }
  Start-Process -FilePath $br -ArgumentList $barg
  Write-Host ''
  Write-Host '설치 끝! 「가나안 위젯」 창이 열렸어요.' -ForegroundColor Green
  Write-Host '- 바탕화면 바로가기 + 컴퓨터 켤 때 저절로 열림'
  Write-Host '- 처음 한 번만 이름·숫자 4자리로 로그인하세요.'
  Write-Host '- 창 크기·위치를 바꾸면 다음에도 그대로 열려요.'
} catch {
  Write-Host ''
  Write-Host ('설치 실패: ' + $_.Exception.Message) -ForegroundColor Red
}
