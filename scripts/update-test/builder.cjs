// The production package with another name, another entry and no slow compression.
const { join } = require('node:path');
const production = require('../../apps/desktop/electron-builder.config.cjs');
const { WADI_UPDATE_TEST_WORK: work, WADI_UPDATE_TEST_VERSION: version, WADI_UPDATE_TEST_HIDDEN: hidden } = process.env;
module.exports = {
  ...production,
  appId: 'com.wadi.update-test', productName: 'Wadi Update Test', compression: 'store',
  directories: { output: join(work, 'release', version) },
  files: [...production.files, { from: __dirname, to: 'update-test', filter: ['entry.mjs'] }, { from: join(work, 'entry'), to: 'update-test' }],
  extraMetadata: { version, main: 'update-test/entry.mjs' },
  mac: { ...production.mac, target: ['zip'], extendInfo: hidden ? { LSUIElement: true } : {} },
};
