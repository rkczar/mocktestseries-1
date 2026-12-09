// Learn more: https://docs.expo.dev/guides/customizing-metro
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const contracts = path.resolve(__dirname, '../packages/api-contracts');

// Shared API contract lives outside the app root (types + one constant).
config.watchFolders = [...(config.watchFolders ?? []), contracts];
config.resolver.extraNodeModules = { ...(config.resolver.extraNodeModules ?? {}), '@mts/api-contracts': contracts };

module.exports = config;
