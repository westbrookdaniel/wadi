const { build } = require('./package.json');
const [owner, repo] = (process.env.WADI_RELEASE_REPOSITORY || 'westbrookdaniel/wadi').split('/');
module.exports = {
  ...build,
  // Ad-hoc signing seals the finished bundle without an Apple certificate.
  // Hardened library validation requires a Team ID that ad-hoc builds lack.
  mac: { ...build.mac, identity: '-', hardenedRuntime: false, notarize: false },
  // Writes the latest*.yml files that installed copies read. The release workflow uploads them; nothing here publishes.
  publish: { provider: 'github', owner, repo },
};
