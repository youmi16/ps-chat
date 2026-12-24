import fs from 'node:fs';
import path from 'node:path';

const profileDir = process.argv[2];
const profileJson = path.join(profileDir, 'package.json');
const profile = JSON.parse(fs.readFileSync(profileJson, 'utf8'));
const pluginName = 'dsh-ps-chat-host';
const pluginSpec = 'link:' + path.resolve(process.argv[3]).replace(/\\/g, '/');

const backup = path.join(profileDir, 'package.json.before-ps-chat');
if (!fs.existsSync(backup)) fs.copyFileSync(profileJson, backup);

profile.dependencies = profile.dependencies || {};
profile.dependencies[pluginName] = pluginSpec;
profile.dsh = profile.dsh || {};
profile.dsh.profile = profile.dsh.profile || {};
const bundles = profile.dsh.profile.bundles || [];
if (!bundles.includes(pluginName)) bundles.push(pluginName);
profile.dsh.profile.bundles = bundles;

fs.writeFileSync(profileJson, JSON.stringify(profile, null, 2) + '\n', 'utf8');
console.log('dependency=' + pluginName + ' ' + pluginSpec);
console.log('bundles=' + bundles.length);
