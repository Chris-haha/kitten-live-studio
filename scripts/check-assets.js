const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const config = JSON.parse(fs.readFileSync(path.join(root, 'config', 'actions.json'), 'utf8'));
const assetsDir = path.join(root, 'public', 'assets');
const clipsDir = path.join(assetsDir, 'clips');

const anchorExists = fs.existsSync(path.join(assetsDir, 'anchor.png'));
const ambientExists = fs.existsSync(path.join(assetsDir, 'audio', 'ambient.mp3'));

console.log('\n📦 小红书 AI 直播素材检查报告');
console.log('====================================');
console.log(`基准底图 public/assets/anchor.png:      ${anchorExists ? '✅ 已就绪' : '⚠️ 未生成 (运行 npm run gen:anchor)'}`);
console.log(`环境底噪 public/assets/audio/ambient.mp3: ${ambientExists ? '✅ 已就绪' : 'ℹ️ 可选 (烤肉滋滋声循环)'}`);
console.log('------------------------------------');

const list = [config.idle, ...config.actions];
let ready = 0;
for (const item of list) {
  const full = path.join(clipsDir, item.clip);
  const ok = fs.existsSync(full);
  if (ok) ready++;
  console.log(
    `${ok ? '✅' : '⬜'} ${item.clip.padEnd(14)} | ${(item.triggerLabel || '待机').padEnd(8)} | ${item.label}`
  );
}
console.log('====================================');
console.log(`视频片段就绪进度: ${ready} / ${list.length}\n`);
