const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

// This app's bundle is rooted here, independent of Distributor Desk. Only the plain helpers without packages
// (../../src/logic.ts: bill lines and product names; ../../src/scan.web.ts) are shared.
const config = getDefaultConfig(__dirname);
config.watchFolders = [...(config.watchFolders ?? []), path.resolve(__dirname, '../../src')];
module.exports = config;
