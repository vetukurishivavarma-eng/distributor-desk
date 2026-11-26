// Web build: expo-sqlite runs SQLite as WebAssembly in the browser.
const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push('wasm');
module.exports = config;
