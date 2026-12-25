// Electron fixes only its three newest stable majors. npm says which is newest, and a build needs npm anyway.
const SUPPORTED_MAJORS = 3;
const REGISTRY = 'https://registry.npmjs.org/-/package/electron/dist-tags';

/** What is wrong with the pinned Electron, or null when it still gets fixes. */
export function electronProblem(pinned, latest) {
  const major = Number(/^(\d+)\.\d+\.\d+$/.exec(pinned)?.[1]), newest = Number(/^(\d+)\.\d+\.\d+$/.exec(latest)?.[1]);
  if (!major) return `Pin one exact Electron version, not "${pinned}".`;
  if (!newest) throw new Error('npm did not name a stable Electron version');
  return major > newest - SUPPORTED_MAJORS ? null : `Electron ${pinned} no longer gets security fixes. Move to ${latest}, or at least to major ${newest - SUPPORTED_MAJORS + 1}.`;
}

/** The same, asking npm. A registry that cannot be reached is a warning, never a problem. */
export async function checkElectron(pinned, { request = fetch, warn = console.warn } = {}) {
  let latest;
  try {
    const response = await request(REGISTRY, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    ({ latest } = await response.json());
    return electronProblem(pinned, latest);
  } catch (error) {
    warn(`Could not check whether Electron ${pinned} is still supported: ${error.message}`);
    return null;
  }
}
