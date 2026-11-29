// Windows: sets the .exe icon and version info without needing Wine (pure-JS resource editor).
// macOS: when no Developer ID certificate is configured, ad-hoc signs the app so the arm64 build launches
// (Apple Silicon refuses completely unsigned binaries). Real signing (CSC_LINK / CSC_NAME) replaces this.
const fs = require('fs'); const path = require('path');
exports.default = async function (ctx) {
  if (ctx.electronPlatformName === 'darwin') {
    if (process.env.CSC_LINK || process.env.CSC_NAME) return; // electron-builder signs with the real identity
    const appPath = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
    require('child_process').execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
    console.log('  • ad-hoc signed', appPath);
    return;
  }
  if (ctx.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const R = ResEdit.default || ResEdit;
  const pkg = require('../package.json');
  const exe = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.exe`);
  const data = fs.readFileSync(exe);
  const res = R.NtExecutableResource.from(R.NtExecutable.from(data, { ignoreCert: true }));
  const exeObj = R.NtExecutable.from(data, { ignoreCert: true });
  const resource = R.NtExecutableResource.from(exeObj);
  const ico = R.Data.IconFile.from(fs.readFileSync(path.join(__dirname, 'icon.ico')));
  const groups = R.Resource.IconGroupEntry.fromEntries(resource.entries);
  const groupId = groups.length ? groups[0].id : 1, lang = groups.length ? groups[0].lang : 1033;
  R.Resource.IconGroupEntry.replaceIconsForResource(resource.entries, groupId, lang, ico.icons.map(i => i.data));
  const [vi] = R.Resource.VersionInfo.fromEntries(resource.entries);
  const v = pkg.version.split('.').map(Number);
  vi.setFileVersion(v[0], v[1], v[2], 0, 1033); vi.setProductVersion(v[0], v[1], v[2], 0, 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: 'ClipNote screen recorder', ProductName: 'ClipNote', CompanyName: 'ClipNote',
    LegalCopyright: 'MIT License', OriginalFilename: 'ClipNote.exe', InternalName: 'ClipNote',
    FileVersion: pkg.version, ProductVersion: pkg.version
  });
  vi.outputToResourceEntries(resource.entries);
  resource.outputResource(exeObj);
  fs.writeFileSync(exe, Buffer.from(exeObj.generate()));
  console.log('  • exe resources updated', exe);
};
