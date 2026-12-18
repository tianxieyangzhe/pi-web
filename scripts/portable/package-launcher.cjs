'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

// Build a launcher overlay only. No changes to the standalone release or user data.
const go = path.resolve(__dirname, '../../launcher');
const { GOOS, GOARCH } = JSON.parse(execFileSync('go', ['env', '-json', 'GOOS', 'GOARCH'], { cwd: go, encoding: 'utf8' }));
if (!['linux', 'darwin', 'windows'].includes(GOOS)) throw Error(`Unsupported platform: ${GOOS}`);
const windows = GOOS === 'windows', mac = GOOS === 'darwin';
const output = path.resolve(__dirname, '../../dist/launcher', `${GOOS}-${GOARCH}`, 'desktop');
const bundle = path.join(output, 'PiWeb.app');
const binary = mac ? path.join(bundle, 'Contents/MacOS/PiWeb') : path.join(output, windows ? 'PiWeb.exe' : 'PiWeb');
const tags = ['desktop', 'production'];
if (windows) tags.push('wv2runtime.error');
if (GOOS === 'linux' && process.env.PI_WEB_WEBKIT !== '4.0') tags.push('webkit2_41');
fs.mkdirSync(path.dirname(binary), { recursive: true });
execFileSync('go', ['build', '-tags', tags.join(','), '-trimpath', '-buildvcs=false',
  '-ldflags', windows ? '-s -w -H windowsgui' : '-s -w', '-o', binary, '.'], {
  cwd: go, env: { ...process.env, CGO_ENABLED: windows ? '0' : '1' }, stdio: 'inherit',
});
if (mac) {
  fs.copyFileSync(path.join(go, 'Info.plist'), path.join(bundle, 'Contents/Info.plist'));
  if (process.platform === 'darwin') execFileSync('codesign', ['--force', '--sign', '-', bundle], { stdio: 'inherit' });
}
const node = process.env.PI_WEB_NODE_BINARY;
if (node) {
  const target = path.join(output, 'runtime', 'node', windows ? 'node.exe' : 'node');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.resolve(node), target);
  if (!windows) fs.chmodSync(target, 0o755);
}
console.log(`Desktop launcher: ${mac ? bundle : binary}`);
console.log('Place beside server.js with matching runtime/node and production dependencies.');
