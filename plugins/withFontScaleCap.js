// 1.39.5 (client 7-Dec-2026: "make compatible for older mobiles also like Galaxy F14"): a phone with a large system font
// (Samsung: Settings > Display > Font size) made every screen too crowded (the order screen's product list had no room).
// The app's text grows with the phone's font only up to 1.15x. Applied to MainActivity and MainApplication at prebuild.
const { withMainActivity, withMainApplication } = require('@expo/config-plugins');

const MAX = '1.15f';
const method = (indent) => `
${indent}override fun attachBaseContext(base: android.content.Context) {
${indent}  val c = android.content.res.Configuration(base.resources.configuration)
${indent}  if (c.fontScale > ${MAX}) { c.fontScale = ${MAX}; super.attachBaseContext(base.createConfigurationContext(c)) } else super.attachBaseContext(base)
${indent}}
`;
const add = (src, cls) => {
  if (src.includes('fontScale > ')) return src;
  const i = src.indexOf('{', src.indexOf(`class ${cls}`));
  return src.slice(0, i + 1) + method('  ') + src.slice(i + 1);
};

module.exports = (config) => {
  config = withMainActivity(config, (c) => { c.modResults.contents = add(c.modResults.contents, 'MainActivity'); return c; });
  config = withMainApplication(config, (c) => { c.modResults.contents = add(c.modResults.contents, 'MainApplication'); return c; });
  return config;
};
module.exports.add = add;
