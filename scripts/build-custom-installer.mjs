import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const productName = pkg.build?.productName || 'CrazyPulse';

const unpackedDir = path.join(root, 'release', 'win-unpacked');
if (!fs.existsSync(unpackedDir)) {
  throw new Error(`Missing unpacked Electron build at ${unpackedDir}. Run electron-builder --win --dir first.`);
}

const cscPath = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe';
if (!fs.existsSync(cscPath)) {
  throw new Error(`.NET Framework csc.exe not found at ${cscPath}`);
}

function findFileRecursive(dir, targetName, maxDepth = 4) {
  if (!dir || !fs.existsSync(dir) || maxDepth < 0) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === targetName.toLowerCase()) {
      return full;
    }
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, targetName, maxDepth - 1);
      if (found) return found;
    }
  }
  return null;
}

let makensisPath = '';
let makensisEnv = process.env;
try {
  const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows.js');
  const nsisInfo = await getMakeNsisPath();
  if (nsisInfo?.path && fs.existsSync(nsisInfo.path)) {
    makensisPath = nsisInfo.path;
    makensisEnv = { ...process.env, ...(nsisInfo.env || {}) };
  }
} catch {
  // fall through to local cache search
}

if (!makensisPath) {
  const cacheBase = path.join(
    process.env.LOCALAPPDATA || '',
    'electron-builder',
    'Cache'
  );
  const makensisCandidates = [
    path.join(cacheBase, 'nsis', 'nsis-3.0.4.1', 'makensis.exe'),
    path.join(cacheBase, 'nsis', 'nsis-3.0.4.1', 'Bin', 'makensis.exe'),
    'C:\\Program Files (x86)\\NSIS\\makensis.exe',
    'C:\\Program Files\\NSIS\\makensis.exe',
  ];
  makensisPath =
    makensisCandidates.find((p) => fs.existsSync(p)) ||
    findFileRecursive(cacheBase, 'makensis.exe', 4) ||
    '';
}

if (!makensisPath || !fs.existsSync(makensisPath)) {
  throw new Error('makensis.exe not found via app-builder-lib or local NSIS cache');
}

const workDir = path.join(os.tmpdir(), `crazypulse-custom-setup-${Date.now()}`);
fs.mkdirSync(workDir, { recursive: true });

const payloadZip = path.join(workDir, 'CrazyPulse-payload.zip');
const uiExe = path.join(workDir, 'CrazyPulse-Setup-UI.exe');
const nsiScript = path.join(workDir, 'installer.nsi');
const outSetupExe = path.join(root, 'release', `${productName}-${version}-Setup.exe`);

console.log('[custom-installer] 1/3 Creating compressed payload zip...');
const zipPs = `
Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path '${payloadZip.replace(/'/g, "''")}') { Remove-Item '${payloadZip.replace(/'/g, "''")}' -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory('${unpackedDir.replace(/'/g, "''")}', '${payloadZip.replace(/'/g, "''")}', [System.IO.Compression.CompressionLevel]::Optimal, $false)
`;
execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', zipPs], {
  stdio: 'inherit',
});

console.log('[custom-installer] 2/3 Compiling CrazyPulse WPF Installer UI...');
const wpfRefDir = 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\WPF';
const csFile = path.join(root, 'installer', 'CrazyPulseInstaller.cs');
const iconIco = path.join(root, 'build-resources', 'icon.ico');
const iconPng = path.join(root, 'build-resources', 'icon.png');
const heroPng = path.join(root, 'installer', 'menu-hero.png');

execFileSync(
  cscPath,
  [
    '/nologo',
    '/optimize+',
    '/target:winexe',
    `/out:${uiExe}`,
    `/win32icon:${iconIco}`,
    `/resource:${iconPng},icon.png`,
    `/resource:${heroPng},menu-hero.png`,
    `/r:${path.join(wpfRefDir, 'PresentationCore.dll')}`,
    `/r:${path.join(wpfRefDir, 'PresentationFramework.dll')}`,
    `/r:${path.join(wpfRefDir, 'WindowsBase.dll')}`,
    '/r:System.Xaml.dll',
    '/r:System.IO.Compression.dll',
    '/r:System.IO.Compression.FileSystem.dll',
    '/r:System.Windows.Forms.dll',
    csFile,
  ],
  { stdio: 'inherit' }
);

console.log('[custom-installer] 3/3 Packaging single-file Setup.exe via NSIS...');
const nsiContent = `
!include "FileFunc.nsh"
Unicode true
Name "${productName} ${version}"
OutFile "${outSetupExe}"
Icon "${iconIco}"
RequestExecutionLevel user
SilentInstall silent
CRCCheck on
SetCompressor /SOLID lzma

Section "Install"
  \${GetParameters} $R0
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${uiExe}"
  File "${payloadZip}"
  ExecWait '"$PLUGINSDIR\\CrazyPulse-Setup-UI.exe" --payload "$PLUGINSDIR\\CrazyPulse-payload.zip" $R0'
SectionEnd
`;
fs.writeFileSync(nsiScript, nsiContent, 'utf8');

execFileSync(makensisPath, ['/V2', nsiScript], { stdio: 'inherit', env: makensisEnv });

fs.rmSync(workDir, { recursive: true, force: true });
console.log(`[custom-installer] Built custom installer: ${outSetupExe}`);
