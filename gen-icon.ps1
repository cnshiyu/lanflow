Add-Type -AssemblyName System.Drawing

$srcPath = 'D:\71cc6f8cdfa06e661f785324753e2cae.png'
$baseDir = 'd:\测试工作台\工作台第三版'
$icoPath = Join-Path $baseDir 'icon.ico'
$releaseIcon = Join-Path $baseDir 'release8\制片工作台-win32-x64\resources\app\icon.ico'

$srcImg = [System.Drawing.Image]::FromFile($srcPath)
Write-Output "Source: $($srcImg.Width)x$($srcImg.Height)"

$sizes = @(256, 64, 48, 32, 16)
$imageData = @()

foreach ($size in $sizes) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    
    $g.DrawImage($srcImg, 0, 0, $size, $size)
    $g.Dispose()
    
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngBytes = $ms.ToArray()
    $ms.Dispose()
    $bmp.Dispose()
    
    $imageData += ,@($size, $pngBytes)
}

$srcImg.Dispose()

# 写入 ICO
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)

$bw.Write([UInt16]0)
$bw.Write([UInt16]1)
$bw.Write([UInt16]$imageData.Count)

$offset = 6 + $imageData.Count * 16
foreach ($item in $imageData) {
    $size = $item[0]
    $pngBytes = $item[1]
    if ($size -eq 256) { $w = 0 } else { $w = $size }
    if ($size -eq 256) { $h = 0 } else { $h = $size }
    $bw.Write([Byte]$w)
    $bw.Write([Byte]$h)
    $bw.Write([Byte]0)
    $bw.Write([Byte]0)
    $bw.Write([UInt16]1)
    $bw.Write([UInt16]32)
    $bw.Write([UInt32]$pngBytes.Length)
    $bw.Write([UInt32]$offset)
    $offset += $pngBytes.Length
}

foreach ($item in $imageData) {
    $bw.Write($item[1])
}

$bw.Dispose()
$fs.Dispose()

Write-Output "ICO: $((Get-Item $icoPath).Length) bytes"
Copy-Item $icoPath $releaseIcon -Force
Write-Output "Copied to release8"
