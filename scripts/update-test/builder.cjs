// The production package with another name, another entry and no slow compression.
const { join } = require('node:path');
const production = require('../../apps/desktop/electron-builder.config.cjs');
const { version, ...updateTest } = JSON.parse(process.env.WADI_UPDATE_TEST);
module.exports = {
  ...production,
  appId: 'com.wadi.update-test', productName: 'Wadi Update Test', compression: 'store',
  directories: { output: join(updateTest.work, 'release', version) },
  files: [...production.files, { from: __dirname, to: 'update-test', filter: ['entry.mjs'] }],
  // A file that only this version has, to find out whether an update leaves old ones behind.
  extraResources: [...production.extraResources, { from: __dirname, to: `only-in-${version}`, filter: ['entry.mjs'] }],
  extraMetadata: { version, main: 'update-test/entry.mjs', updateTest },
  deb: { ...production.deb, compression: 'gz' },
  mac: { ...production.mac, target: ['zip'], extendInfo: updateTest.hidden ? { LSUIElement: true } : {} },
};
