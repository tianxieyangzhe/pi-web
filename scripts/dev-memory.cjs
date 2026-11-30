'use strict';

// Read RSS only. Never attach an inspector, collect a heap, or signal a process.
const { execFileSync } = require('node:child_process');
const path = require('node:path');

if (process.platform === 'win32') {
  console.error('此命令支持 macOS/Linux；Windows 请在任务管理器查看开发服务进程。');
  process.exitCode = 1;
} else {
  const root = path.resolve(__dirname, '..');
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,args='], { encoding: 'utf8' })
    .split('\n').flatMap(line => {
      const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
      return match ? [{ pid: Number(match[1]), parent: Number(match[2]), rss: Number(match[3]), command: match[4] }] : [];
    });
  const launchers = rows.filter(row => [path.join(root, 'node_modules/.bin/next'), path.join(root, 'node_modules/next/dist/bin/next')]
    .some(cli => row.command.includes(cli + ' dev')));
  const selected = new Set(launchers.map(row => row.pid));
  for (const launcher of launchers) {
    const parent = rows.find(row => row.pid === launcher.parent);
    if (parent && /\bnpm run dev\b/.test(parent.command)) selected.add(parent.pid);
  }
  let changed;
  do {
    changed = false;
    for (const row of rows) if (selected.has(row.parent) && !selected.has(row.pid)) { selected.add(row.pid); changed = true; }
  } while (changed);
  const processes = rows.filter(row => selected.has(row.pid) && row.pid !== process.pid);
  if (!processes.length) console.log('未发现本项目 npm run dev 进程。');
  else {
    console.log('本项目开发服务进程（RSS，包含共享内存页；不是 JS 堆大小）');
    let total = 0;
    for (const row of processes) {
      total += row.rss;
      const label = launchers.some(launcher => launcher.pid === row.pid) ? 'Next CLI' : /\bnpm run dev\b/.test(row.command) ? 'npm run dev' : row.command.startsWith('next-server') ? 'Next server' : '开发服务子进程';
      console.log(`PID ${row.pid}: ${(row.rss / 1024).toFixed(1)} MiB  ${label}`);
    }
    console.log(`RSS 合计：${(total / 1024).toFixed(1)} MiB（${(total / 1024 / 1024).toFixed(2)} GiB）`);
    console.log('不包含浏览器。请在相同页面和操作下比较编译结束后的稳定值与峰值。');
  }
}
