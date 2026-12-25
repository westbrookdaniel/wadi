import { readFileSync } from 'node:fs';
import { checkElectron } from './electron-support.mjs';
const origin = new URL(process.env.WADI_WEB_ORIGIN || 'http://missing.invalid');
if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password) throw new Error('Set the WADI_WEB_ORIGIN repository variable to the hosted HTTPS origin before releasing.');
if (process.env.WADI_UPDATE_FEED) throw new Error('WADI_UPDATE_FEED is only for the update test.');
const releaseTag = process.env.WADI_RELEASE_TAG || (process.env.GITHUB_REF?.startsWith('refs/tags/v') ? process.env.GITHUB_REF_NAME : null);
const release = Boolean(releaseTag);
const { version, devDependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
if (release) {
  if (releaseTag !== `v${version}`) throw new Error('The release tag must match apps/desktop/package.json version.');
}
const problem = await checkElectron(devDependencies.electron);
if (problem && release) throw new Error(problem);
if (problem) console.warn(problem);
