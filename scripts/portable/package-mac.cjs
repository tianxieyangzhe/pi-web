'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const {release} = require('../release.cjs');

const root = path.resolve(__dirname, '../..');
const arch = process.arch;
const goArch = {arm64:'arm64', x64:'amd64'}[arch];
const output = path.join(root, 'dist', `mac-${arch}`);
const name = `node-${process.version}-darwin-${arch}`;
const archive = `${name}.tar.gz`;
const run = (file,args,options={}) => execFileSync(file,args,{encoding:'utf8',...options});

function officialNode(stage) {
  const download = file => run('/usr/bin/curl', ['--fail','--silent','--show-error','--location','--proto','=https','--retry','2','--max-time','180','-o',path.join(stage,file),`https://nodejs.org/dist/${process.version}/${file}`]);
  download('SHASUMS256.txt');
  const sums = fs.readFileSync(path.join(stage,'SHASUMS256.txt'),'utf8').split(/\r?\n/).map(line=>line.split(/\s+/));
  const hash = sums.find(([,file])=>file===archive)?.[0];
  if (!hash) throw Error(`No official Node.js archive for ${name}`);
  download(archive);
  if (createHash('sha256').update(fs.readFileSync(path.join(stage,archive))).digest('hex')!==hash) throw Error('Node.js archive checksum mismatch');
  run('/usr/bin/tar',['-xzf',archive,`${name}/bin/node`,`${name}/LICENSE`],{cwd:stage});
  const dir = path.join(stage,'node');
  fs.mkdirSync(dir);
  fs.renameSync(path.join(stage,name,'bin/node'),path.join(dir,'node'));
  fs.renameSync(path.join(stage,name,'LICENSE'),path.join(dir,'LICENSE'));
  const binary = path.join(dir,'node');
  const info = run(binary,['-p','[process.version,process.arch,process.versions.modules].join(":")'],{env:{PATH:'/usr/bin:/bin'}}).trim();
  if (info!==[process.version,arch,process.versions.modules].join(':')) throw Error('Incompatible Node.js runtime');
  if (/\/(opt\/homebrew|usr\/local)\//.test(run('/usr/bin/otool',['-L',binary]).split('\n').slice(1).join('\n'))) throw Error('Node.js has nonportable dependencies');
  return dir;
}

function packageMac() {
  if (process.platform!=='darwin'||!goArch) throw Error('Build on macOS arm64 or x64');
  const runtimeOnly = process.argv[2]==='--runtime-only';
  if (process.argv.length!==(runtimeOnly?3:2)) throw Error('Usage: npm run package:mac -- [--runtime-only]');
  fs.mkdirSync(output,{recursive:true});
  const stage = fs.mkdtempSync(path.join(output,'.stage-'));
  try {
    const runtime = officialNode(stage);
    if (runtimeOnly) {
      const target = path.join(output,name);
      if (!fs.existsSync(target)) fs.renameSync(runtime,target);
      else for (const file of ['node','LICENSE']) {
        if (!fs.readFileSync(path.join(target,file)).equals(fs.readFileSync(path.join(runtime,file)))) throw Error('Existing runtime differs from official distribution');
      }
      return console.log('Node.js runtime:',target);
    }
    const app = path.join(stage,'PiWeb');
    run(process.execPath,[path.join(__dirname,'package-launcher.cjs')],{env:{...process.env,GOOS:'darwin',GOARCH:goArch,PI_WEB_NODE_BINARY:''},stdio:'inherit'});
    release([app]);
    const bundle = path.join(app,'PiWeb.app');
    run('/usr/bin/ditto',[path.join(root,'dist/launcher',`darwin-${goArch}`,'desktop/PiWeb.app'),bundle]);
    run('/usr/bin/codesign',['--verify','--strict',bundle]);
    fs.renameSync(runtime,path.join(app,'runtime/node'));
    require('./mac-tools.cjs').addMacTools(app,stage);
    for (const file of ['node_modules/next/package.json','node_modules/better-sqlite3/package.json','runtime/node/node','runtime/node/LICENSE','server.js']) fs.accessSync(path.join(app,file));
    const {buildId} = JSON.parse(fs.readFileSync(path.join(app,'release.json'),'utf8'));
    if (!/^[\w-]+$/.test(buildId)) throw Error('Invalid release ID');
    fs.writeFileSync(path.join(app,'RUN.txt'),'解压整个 PiWeb 文件夹到可写位置，双击 PiWeb.app。无需安装，请勿单独移动应用。关闭窗口退出。\n');
    const zip = path.join(output,`PiWeb-mac-${arch}-${buildId}.zip`);
    if (fs.existsSync(zip)) throw Error('Archive already exists: '+zip);
    run('/usr/bin/ditto',['-c','-k','--norsrc','--keepParent',app,path.join(stage,'package.zip')]);
    fs.renameSync(path.join(stage,'package.zip'),zip);
    console.log('Portable Mac ZIP:',zip);
  } finally { fs.rmSync(stage,{recursive:true,force:true}); }
}
packageMac();
