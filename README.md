# 小红书 AI 互动直播自动化系统

基于「**首尾帧对齐 AI 预制素材库 + 弹幕/礼物 DOM 采集 + 优先级队列调度 + 双 `<video>` 零黑屏无缝播放器**」方案实现，零外部 npm 依赖，开箱即用。

## 目录结构

```text
xiaohongshu/
├── server.js                      # 调度与静态/SSE 服务端（Node.js 零依赖）
├── config/actions.json            # 弹幕指令、礼物映射、优先级与冷却配置
├── src/scheduler.js               # 优先级队列、防刷屏冷却、点赞累计与状态机
├── public/
│   ├── player.html / .js / .css   # OBS 浏览器源（1080x1920 双 <video> 无缝切换）
│   ├── control.html               # 直播中控台（实时预览、快捷键测试、队列/贴纸控制）
│   └── assets/
│       ├── anchor.png             # 9:16 基准底图（由 IMG Switch 生成）
│       ├── clips/                 # 首尾帧对齐的 .mp4 动作视频片段
│       └── audio/ambient.mp3      # 可选：常驻烤肉滋滋声环境底噪
├── collector/
│   └── xhs-tampermonkey.user.js   # 小红书直播间/中控台弹幕礼物采集油猴脚本
├── prompts/anchor.txt             # 基准底图生图提示词
├── scripts/
│   ├── generate-anchor.sh         # 调用 IMG Switch 中转生图并同步到 anchor.png
│   └── check-assets.js            # 检查当前素材就绪进度
└── docs/video-prompts.md          # 各动作首尾帧对齐视频生成提示词库
```

## 快速开始

### 1. 生成 9:16 基准底图（走 IMG Switch 中转生图）
先确认 **IMG Switch** 中的中转源 API Key 有效，然后运行：

```bash
npm run gen:anchor
```

生成成功后会自动复制到 `public/assets/anchor.png`。

### 2. 制作首尾帧对齐视频素材
打开 [docs/video-prompts.md](docs/video-prompts.md)，使用同一张 `public/assets/anchor.png` 同时作为**首帧与尾帧**，在可灵 / 即梦 / 海螺 / Wan2.2 中批量生成 `idle.mp4`、`feed.mp4`、`water.mp4`、`cake.mp4`、`kimchi.mp4`、`dance.mp4` 等片段，放入 `public/assets/clips/`。

可随时运行以下命令检查素材进度：
```bash
npm run check:assets
```

> 即使尚未放入任何 `.mp4`，系统也会自动以**演示模式**运行，方便你先验证整套触发与排队流程。

### 3. 启动本地服务并测试
```bash
npm start
```
- **直播中控台**：打开 `http://127.0.0.1:3000/control`，可按键盘 `1-9` 或输入 `666/777/888` 测试队列插队、防刷屏和画面切换。
- **纯净播放器（OBS 源）**：`http://127.0.0.1:3000/`

### 4. 接入小红书弹幕/礼物采集
1. 浏览器安装 **Tampermonkey（油猴）** 扩展。
2. 新建脚本，粘贴 [collector/xhs-tampermonkey.user.js](collector/xhs-tampermonkey.user.js) 并保存。
3. 打开小红书网页直播间或主播中控台，左下角出现绿色状态条「监听评论区中」即接通。

### 5. 配置 OBS 推流到小红书直播伴侣
1. 在 OBS 中新建 **浏览器源（Browser Source）**：
   - URL：`http://127.0.0.1:3000/`
   - 宽：`1080`，高：`1920`
   - 勾选 **「通过 OBS 控制音频」**
2. 通过 OBS 虚拟摄像头或直接推流接入小红书直播伴侣。
3. **合规提醒**：开播时务必在小红书直播设置中勾选官方的 **「AI 虚拟演绎」** 声明，并在中控台保持开启「动态感谢浮层」和「右下角 AI 演绎声明」。
