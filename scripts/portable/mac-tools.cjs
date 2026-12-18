'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const digest = (file,alg='sha256',encoding='hex') => createHash(alg).update(fs.readFileSync(file)).digest(encoding);
const rgHashes = {
  arm64:'r3ktHSvbFycQNF6sl7sNDPocpsI7J+mEzh1IaZFkY0spm3k2Z9t8hPAeOK7+p0l6p6/swkQC14XWX01low+94Q==',
  x64:'25b4gWbL138dGuQU244ebCKKc0q05ULBMoFSz9oAEUHNeqK/lOJViDS7DRvbDazzAzSEdan391Znks/R5mkaTQ=='
};
function download(url,file) {
  execFileSync('/usr/bin/curl',['-fsSL','--proto','=https','--retry','2','--max-time','90','-o',file,url]);
}
function addMacTools(app,stage) {
  const arch=process.arch;
  const bin=path.join(app,'runtime/bin');
  fs.mkdirSync(bin,{recursive:true});
  const archive=path.join(stage,'rg.tgz');
  const pkg=`ripgrep-darwin-${arch}`;
  download(`https://registry.npmjs.org/@vscode/${pkg}/-/${pkg}-1.18.0.tgz`,archive);
  if(digest(archive,'sha512','base64')!==rgHashes[arch]) throw Error('Unexpected ripgrep archive');
  execFileSync('/usr/bin/tar',['-xzf',archive,'package/bin/rg','package/LICENSE'],{cwd:stage});
  fs.copyFileSync(path.join(stage,'package/bin/rg'),path.join(bin,'rg'));
  fs.copyFileSync(path.join(stage,'package/LICENSE'),path.join(bin,'vscode-ripgrep-license'));
  fs.cpSync(path.join(__dirname,'licenses'),bin,{recursive:true});
  // Reuse only the known standalone Pi fd 10.5.0 binary, never its parent directory.
  const local=path.join(os.homedir(),'.pi/agent/bin/fd');
  if(arch==='arm64' && fs.existsSync(local) && digest(local)==='cf3bde435da174f41cf9589a2efeaf03804df7c250fc15e8b8a1e9bfc66ebc9a') {
    fs.copyFileSync(local,path.join(bin,'fd'));
  } else {
    const dir=`fd-v10.5.2-${arch==='arm64'?'aarch64':'x86_64'}-apple-darwin`;
    const file=path.join(stage,'fd.tgz');
    download(`https://github.com/sharkdp/fd/releases/download/v10.5.2/${dir}.tar.gz`,file);
    const expected=arch==='arm64'?'81bf98a16d3d7230e4a9123fcede243d71ea31a577113476ed43f1cdf4773162':'0f02e6000a8c896cd254cf4dccc7da1e604e77a32c6783609eed5e4cb07785e3';
    if(digest(file)!==expected) throw Error('Unexpected fd archive');
    execFileSync('/usr/bin/tar',['-xzf',file,`${dir}/fd`,`${dir}/LICENSE-MIT`],{cwd:stage});
    fs.copyFileSync(path.join(stage,dir,'fd'),path.join(bin,'fd'));
    fs.copyFileSync(path.join(stage,dir,'LICENSE-MIT'),path.join(bin,'fd-license'));
  }
  for(const name of ['rg','fd']) {
    const tool=path.join(bin,name);
    fs.chmodSync(tool,0o755);
    if(/\/(opt\/homebrew|usr\/local)\//.test(execFileSync('otool',['-L',tool],{encoding:'utf8'}).split('\n').slice(1).join('\n'))) throw Error(`Nonportable ${name}`);
    console.log(execFileSync(tool,['--version'],{encoding:'utf8'}).split('\n')[0]);
  }
  fs.mkdirSync(path.join(app,'skills'),{recursive:true});
  fs.copyFileSync(path.join(__dirname,'../../skills/README.md'),path.join(app,'skills/README.md'));
}
module.exports={addMacTools};
