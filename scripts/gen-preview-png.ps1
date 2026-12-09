# Regenerates src-tauri/assets/preview.png: the static globe thumbnail painted into the
# Screen Saver Settings preview monitor (/p, see src-tauri/src/preview.rs).
# A 4:3 crop of docs/screenshot.jpg around the globe, scaled to 304x228; everything outside
# the globe (logo placeholder, callout, leader line) is masked to black.
#   pwsh scripts/gen-preview-png.ps1
# The crop rectangle and circle are tuned to the current docs/screenshot.jpg (2880x1800).
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force "$root\src-tauri\assets" | Out-Null
$src = [System.Drawing.Image]::FromFile("$root\docs\screenshot.jpg")
$W = 304; $H = 228
$bmp = New-Object System.Drawing.Bitmap $W, $H, ([System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
# Source crop: globe centre ~(1443, 898), radius ~772 px in the screenshot.
$g.DrawImage($src, (New-Object System.Drawing.Rectangle 0, 0, $W, $H),
    (New-Object System.Drawing.Rectangle 377, 98, 2133, 1600), [System.Drawing.GraphicsUnit]::Pixel)
$cx = 151.9; $cy = 114.0; $r = 112
$path = New-Object System.Drawing.Drawing2D.GraphicsPath
$path.AddRectangle((New-Object System.Drawing.RectangleF 0, 0, $W, $H))
$path.AddEllipse([single]($cx - $r), [single]($cy - $r), [single](2 * $r), [single](2 * $r))
$path.FillMode = [System.Drawing.Drawing2D.FillMode]::Alternate
$g.FillPath([System.Drawing.Brushes]::Black, $path)
$g.Dispose(); $src.Dispose()
$bmp.Save("$root\src-tauri\assets\preview.png", [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
