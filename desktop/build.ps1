# Builds desktop\release\Yaya.exe and desktop\release\version.json.
# Needs nothing but Windows: the C# compiler of .NET Framework 4 and the WebView2 libraries in lib\.
# A new version for the shop computers: raise version.txt, run this, push (the server hands
# version.json and Yaya.exe out; the apps show "Yangilash").
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $here
$version = (Get-Content version.txt -Raw).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "version.txt: 1.2.3 ko'rinishida bo'lsin" }

# the app icon: the panel's Yaya logo (logo.png, the one in Sozlamalar) at 16-256 px, PNG frames in one .ico;
# delete yaya.ico to make it again after logo.png changes
if (-not (Test-Path yaya.ico)) {
  Add-Type -AssemblyName System.Drawing
  $src = [System.Drawing.Image]::FromFile((Resolve-Path logo.png))
  $frames = @()
  foreach ($n in 16, 24, 32, 48, 64, 128, 256) {
    $bmp = New-Object System.Drawing.Bitmap $n, $n
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = 'HighQualityBicubic'; $g.SmoothingMode = 'HighQuality'; $g.PixelOffsetMode = 'HighQuality'
    $g.DrawImage($src, 0, 0, $n, $n); $g.Dispose()
    $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    $frames += , @($n, $ms.ToArray())
  }
  $src.Dispose()
  $out = New-Object System.IO.MemoryStream; $w = New-Object System.IO.BinaryWriter $out
  $w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$frames.Count)
  $offset = 6 + 16 * $frames.Count
  foreach ($f in $frames) {
    $n = $f[0]; $b = $f[1]
    $w.Write([byte]($n % 256)); $w.Write([byte]($n % 256)); $w.Write([byte]0); $w.Write([byte]0)
    $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$b.Length); $w.Write([uint32]$offset)
    $offset += $b.Length
  }
  foreach ($f in $frames) { $w.Write([byte[]]$f[1]) }
  $w.Flush(); [System.IO.File]::WriteAllBytes((Join-Path $here 'yaya.ico'), $out.ToArray())
}

New-Item -ItemType Directory -Force obj, release | Out-Null
Set-Content obj\AssemblyVersion.cs -Encoding UTF8 -Value @"
[assembly: System.Reflection.AssemblyVersion("$version.0")]
[assembly: System.Reflection.AssemblyFileVersion("$version.0")]
[assembly: System.Reflection.AssemblyInformationalVersion("$version")]
"@

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
$fw = Split-Path $csc
$args = @(
  '/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/codepage:65001', '/warn:0',
  '/win32icon:yaya.ico', '/out:release\Yaya.exe',
  "/reference:$fw\System.Windows.Forms.dll", "/reference:$fw\System.Drawing.dll",
  '/reference:lib\Microsoft.Web.WebView2.Core.dll', '/reference:lib\Microsoft.Web.WebView2.WinForms.dll',
  '/resource:lib\Microsoft.Web.WebView2.Core.dll,Microsoft.Web.WebView2.Core.dll',
  '/resource:lib\Microsoft.Web.WebView2.WinForms.dll,Microsoft.Web.WebView2.WinForms.dll',
  '/resource:lib\WebView2Loader.x64.dll,WebView2Loader.x64.dll',
  '/resource:lib\WebView2Loader.x86.dll,WebView2Loader.x86.dll',
  'src\Program.cs', 'src\MainForm.cs', 'obj\AssemblyVersion.cs'
)
& $csc @args
if ($LASTEXITCODE -ne 0) { throw "csc xatosi ($LASTEXITCODE)" }

$file = Get-Item release\Yaya.exe
$sha = (Get-FileHash $file.FullName -Algorithm SHA256).Hash.ToLower()
$json = '{"version":"' + $version + '","sha256":"' + $sha + '","size":' + $file.Length + ',"date":"' + (Get-Date -Format 'yyyy-MM-dd') + '"}'
[System.IO.File]::WriteAllText((Join-Path $here 'release\version.json'), $json)
"Yaya.exe $version  $([math]::Round($file.Length / 1KB)) KB  sha256 $sha"
