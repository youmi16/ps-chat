import fs from 'node:fs';
import path from 'node:path';

const profileDir = process.argv[2];
const profileJson = path.join(profileDir, 'package.json');
const profile = JSON.parse(fs.readFileSync(profileJson, 'utf8'));
const pluginName = 'dsh-ps-chat-host';

const backup = path.join(profileDir, 'package.json.before-ps-chat-uninstall');
if (!fs.existsSync(backup)) fs.copyFileSync(profileJson, backup);

if (profile.dependencies) delete profile.dependencies[pluginName];
if (profile.dsh && profile.dsh.profile && Array.isArray(profile.dsh.profile.bundles)) {
  profile.dsh.profile.bundles = profile.dsh.profile.bundles.filter((x) => x !== pluginName);
}

fs.writeFileSync(profileJson, JSON.stringify(profile, null, 2) + '\n', 'utf8');
console.log('removed dependency and bundle: ' + pluginName);
