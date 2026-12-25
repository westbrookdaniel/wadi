/** The files of one release. The updater accepts no others, and the release workflow requires exactly these. */
export const releaseFiles = version => ({
  dmg: `Wadi-${version}-mac-arm64.dmg`,
  mac: `Wadi-${version}-mac-arm64.zip`,
  windows: `Wadi-${version}-win-x64.exe`,
  deb: `Wadi-${version}-linux-amd64.deb`,
  // No version, so the file keeps its name when it is updated. Its old name also ended in x86_64: up to 0.3.0
  // Wadi offered that file to people who had installed the .deb, and without it opens the release page.
  appimage: 'Wadi-linux-x64.AppImage',
});
const parse = value => /^(\d+)\.(\d+)\.(\d+)$/.exec(value)?.slice(1).map(Number);
export function newerVersion(candidate, current) {
  const a = parse(candidate), b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}
/** Whether a release's own description names a newer version and only the files such a release has. */
export function acceptable(info, current) {
  const names = Object.values(releaseFiles(info?.version));
  return newerVersion(info?.version, current) && Array.isArray(info.files) && info.files.length > 0
    && info.files.every(file => names.includes(file.url) && /^[A-Za-z0-9+/]{86}==$/.test(file.sha512) && file.size > 0);
}
