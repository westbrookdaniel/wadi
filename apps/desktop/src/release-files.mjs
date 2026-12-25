/** The files of one release. The updater takes only its own from these, and the release workflow requires exactly these.
 * Installed copies look for these names, so none may ever change. */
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
/**
 * The one file of a release that this copy needs, from the release's own description, or null.
 * Whatever else it names is ignored: a later release may well have files for more systems, and must still reach this copy.
 */
export function wantedFile(info, kind) {
  if (!parse(info?.version) || !Array.isArray(info.files)) return null;
  const name = releaseFiles(info.version)[kind];
  return info.files.find(file => file?.url === name && /^[A-Za-z0-9+/]{86}==$/.test(file.sha512) && file.size > 0) ?? null;
}
