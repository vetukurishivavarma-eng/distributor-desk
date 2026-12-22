const { getDefaultConfig } = require('expo/metro-config');

// Keep this Expo app's bundle rooted here, independent of Distributor Desk.
module.exports = getDefaultConfig(__dirname);
