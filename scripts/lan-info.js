/**
 * 打印本机可用地址，方便在小程序「服务器设置」里填写
 *   npm run lan
 */
const os = require('os');

const port = process.env.PORT || '3000';

const nets = os.networkInterfaces();
const lan = [];
for (const name of Object.keys(nets)) {
  for (const net of nets[name] || []) {
    if (net.family !== 'IPv4' && net.family !== 4) continue;
    if (net.internal) continue;
    lan.push({ name, address: net.address });
  }
}

console.log('');
console.log('服务端默认监听 0.0.0.0:' + port + '，把下面地址填进小程序「服务器设置」：');
if (lan.length === 0) {
  console.log('  （未检测到局域网地址，请确认已连上 Wi-Fi / 有线网络）');
} else {
  for (const item of lan) {
    console.log(`  ${item.address}:${port}    ← ${item.name}`);
  }
}
console.log('');
console.log('注意：手机需与电脑处于同一 Wi-Fi；Windows 首次运行请允许 Node 通过防火墙，');
console.log('      macOS 在「系统设置 → 网络 → 防火墙」放行。');
console.log('');
