import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';

const root = process.cwd();
const srcPath = path.join(root, 'src', 'assets', 'avatar.png');
const outDir = path.join(root, 'build-resources');
const tmpDir = path.join(os.tmpdir(), 'crazypulse-icon-tmp');

if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(tmpDir, { recursive: true });

if (!fs.existsSync(srcPath)) {
  throw new Error(`Source artwork not found: ${srcPath}`);
}

const androidDensities = [
  { name: 'mdpi', launcher: 48, fg: 108 },
  { name: 'hdpi', launcher: 72, fg: 162 },
  { name: 'xhdpi', launcher: 96, fg: 216 },
  { name: 'xxhdpi', launcher: 144, fg: 324 },
  { name: 'xxxhdpi', launcher: 192, fg: 432 },
];

const psScript = `
Add-Type -AssemblyName System.Drawing

$srcImg = [System.Drawing.Image]::FromFile('${srcPath.replace(/'/g, "''")}')
$crop = [int]($srcImg.Width * 0.05)
$srcW = [int]($srcImg.Width - ($crop * 2))
$srcH = [int]($srcImg.Height - ($crop * 2))
$srcRect = New-Object System.Drawing.Rectangle($crop, $crop, $srcW, $srcH)

function New-RoundIcon {
  param([int]$Size, [string]$OutPath, [double]$InsetRatio = 0.025)

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $pad = [double][Math]::Max(1.0, $Size * $InsetRatio)
  $diam = [double]($Size - ($pad * 2.0))

  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddEllipse([float]$pad, [float]$pad, [float]$diam, [float]$diam)

  $state = $g.Save()
  $g.SetClip($path)
  $destRect = New-Object System.Drawing.RectangleF([float]$pad, [float]$pad, [float]$diam, [float]$diam)
  $g.DrawImage($srcImg, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Restore($state)

  $path.Dispose()
  $g.Dispose()

  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

function New-AdaptiveForeground {
  param([int]$Size, [string]$OutPath)
  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.Clear([System.Drawing.Color]::Transparent)

  $diam = [double]($Size * 0.68)
  $pad = [double](($Size - $diam) / 2.0)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddEllipse([float]$pad, [float]$pad, [float]$diam, [float]$diam)
  $state = $g.Save()
  $g.SetClip($path)
  $destRect = New-Object System.Drawing.RectangleF([float]$pad, [float]$pad, [float]$diam, [float]$diam)
  $g.DrawImage($srcImg, $destRect, $srcRect, [System.Drawing.GraphicsUnit]::Pixel)
  $g.Restore($state)
  $path.Dispose()
  $g.Dispose()
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
}

New-RoundIcon -Size 512 -OutPath '${path.join(outDir, 'icon.png').replace(/'/g, "''")}' -InsetRatio 0.025
New-RoundIcon -Size 128 -OutPath '${path.join(root, 'public', 'favicon.png').replace(/'/g, "''")}' -InsetRatio 0.025

foreach ($sz in @(256, 128, 64, 48, 32, 16)) {
  $outPng = Join-Path '${tmpDir.replace(/'/g, "''")}' "ico_$sz.png"
  New-RoundIcon -Size $sz -OutPath $outPng -InsetRatio 0.025
  if ($sz -lt 256) {
    # Export raw bottom-up BGRA bytes for classic DIB entries in .ico (100% NSIS/Win32 compatible)
    $b = New-Object System.Drawing.Bitmap($outPng)
    $rect = New-Object System.Drawing.Rectangle(0, 0, $sz, $sz)
    $bd = $b.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $bytes = New-Object byte[] ($sz * $sz * 4)
    [System.Runtime.InteropServices.Marshal]::Copy($bd.Scan0, $bytes, 0, $bytes.Length)
    $b.UnlockBits($bd)
    $b.Dispose()
    [System.IO.File]::WriteAllBytes((Join-Path '${tmpDir.replace(/'/g, "''")}' "ico_$sz.bgra"), $bytes)
  }
}

${androidDensities
  .map((d) => {
    const resDir = path.join(root, 'android', 'app', 'src', 'main', 'res', `mipmap-${d.name}`);
    if (!fs.existsSync(resDir)) return '';
    const p1 = path.join(resDir, 'ic_launcher.png').replace(/'/g, "''");
    const p2 = path.join(resDir, 'ic_launcher_round.png').replace(/'/g, "''");
    const p3 = path.join(resDir, 'ic_launcher_foreground.png').replace(/'/g, "''");
    return `
New-RoundIcon -Size ${d.launcher} -OutPath '${p1}' -InsetRatio 0.03
New-RoundIcon -Size ${d.launcher} -OutPath '${p2}' -InsetRatio 0.03
New-AdaptiveForeground -Size ${d.fg} -OutPath '${p3}'`;
  })
  .join('\n')}

$srcImg.Dispose()
`;

const psFile = path.join(tmpDir, 'render.ps1');
fs.writeFileSync(psFile, psScript, 'utf8');
execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile], {
  stdio: 'inherit',
});

function buildDibFromTopDownBgra(size, topDownBgra) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andStride = Math.ceil(size / 32) * 4;
  const andSize = andStride * size;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8); // height * 2 for XOR + AND
  buf.writeUInt16LE(1, 12); // planes
  buf.writeUInt16LE(32, 14); // bpp
  buf.writeUInt32LE(0, 16); // BI_RGB
  buf.writeUInt32LE(xorSize + andSize, 20);

  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * size * 4;
    const dstRow = headerSize + y * size * 4;
    topDownBgra.copy(buf, dstRow, srcRow, srcRow + size * 4);
    for (let x = 0; x < size; x++) {
      const a = topDownBgra[srcRow + x * 4 + 3];
      if (a < 128) {
        const andOffset = headerSize + xorSize + y * andStride + (x >> 3);
        buf[andOffset] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function buildMultiIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  let offset = 6 + count * 16;

  for (const { size, data } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.data)]);
}

const icoEntries = [256, 128, 64, 48, 32, 16].map((size) => {
  if (size >= 256) {
    return { size, data: fs.readFileSync(path.join(tmpDir, `ico_${size}.png`)) };
  }
  const bgra = fs.readFileSync(path.join(tmpDir, `ico_${size}.bgra`));
  return { size, data: buildDibFromTopDownBgra(size, bgra) };
});

fs.writeFileSync(path.join(outDir, 'icon.ico'), buildMultiIco(icoEntries));
fs.rmSync(tmpDir, { recursive: true, force: true });
console.log('[generate-icons] Generated circular icons: build-resources/icon.png, icon.ico, public/favicon.png & Android mipmaps');
