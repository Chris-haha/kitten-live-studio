const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const ARTIFACT_ENV_PATH = '/Users/chris/.gemini/antigravity/brain/84b09ab2-131a-4ba1-ba8a-9bac45eb0b33/env_config.md';
const DEFAULT_PROMPT_PATH = path.join(ROOT_DIR, 'prompts', 'anchor.txt');
const GENERATED_DIR = path.join(ROOT_DIR, 'generated');
const ANCHOR_TARGET = path.join(ROOT_DIR, 'public', 'assets', 'anchor.png');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const env = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('```') || line.startsWith('>')) continue;
    const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let val = match[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    env[key] = val;
  }
  return env;
}

function isPlaceholder(val) {
  return !val || val.includes('api.example.com') || val.includes('your-api-key');
}

function loadMergedEnv() {
  const localEnv = loadDotEnv(ENV_PATH);
  const artifactEnv = loadDotEnv(ARTIFACT_ENV_PATH);
  const merged = { ...localEnv };
  for (const [k, v] of Object.entries(artifactEnv)) {
    if (isPlaceholder(merged[k]) && !isPlaceholder(v)) {
      merged[k] = v;
    }
  }
  return merged;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function timestamp() {
  const d = new Date();
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

async function main() {
  const dotEnv = loadMergedEnv();
  const getCfg = (k, fallback = '') => process.env[k] || dotEnv[k] || fallback;

  const baseUrl = getCfg('IMAGE_RELAY_BASE_URL').replace(/\/+$/, '');
  const apiKey = getCfg('IMAGE_RELAY_API_KEY');
  const model = getCfg('IMAGE_RELAY_MODEL', 'gpt-image-2');
  const size = process.argv[3] || getCfg('IMAGE_RELAY_SIZE', '1024x1536');
  const timeoutMs = Number(getCfg('IMAGE_RELAY_TIMEOUT_MS', '180000')) || 180000;
  const promptPath = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_PROMPT_PATH;

  if (!baseUrl || baseUrl.includes('api.example.com')) {
    console.error('❌ 请先在 .env 中填写有效的 IMAGE_RELAY_BASE_URL');
    process.exit(1);
  }
  if (!apiKey || apiKey.includes('your-api-key')) {
    console.error('❌ 请先在 .env 中填写有效的 IMAGE_RELAY_API_KEY');
    process.exit(1);
  }
  if (!fs.existsSync(promptPath)) {
    console.error(`❌ 提示词文件不存在: ${promptPath}`);
    process.exit(1);
  }

  const prompt = fs.readFileSync(promptPath, 'utf8').trim();
  const endpoint = baseUrl.endsWith('/images/generations')
    ? baseUrl
    : `${baseUrl}/images/generations`;

  console.log(`🎨 正在通过中转站生成 9:16 基准底图...`);
  console.log(`   接口: ${endpoint}`);
  console.log(`   模型: ${model} | 尺寸: ${size}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        prompt,
        size,
        n: 1
      }),
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    console.error(`❌ 请求失败: ${err.message}`);
    process.exit(1);
  }
  clearTimeout(timer);

  const rawText = await response.text();
  if (!response.ok) {
    console.error(`❌ 中转站返回 HTTP ${response.status}:`);
    console.error(rawText.slice(0, 600));
    process.exit(1);
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    console.error('❌ 响应不是合法 JSON:', rawText.slice(0, 300));
    process.exit(1);
  }

  const item = data?.data?.[0];
  if (!item) {
    console.error('❌ 响应中未找到 data[0]:', JSON.stringify(data).slice(0, 400));
    process.exit(1);
  }

  let imgBuffer;
  if (item.b64_json) {
    imgBuffer = Buffer.from(item.b64_json, 'base64');
  } else if (item.url) {
    console.log('⬇️ 正在下载生成的图片...');
    const imgRes = await fetch(item.url);
    if (!imgRes.ok) {
      console.error(`❌ 图片下载失败: HTTP ${imgRes.status}`);
      process.exit(1);
    }
    imgBuffer = Buffer.from(await imgRes.arrayBuffer());
  } else {
    console.error('❌ 响应既无 b64_json 也无 url');
    process.exit(1);
  }

  fs.mkdirSync(GENERATED_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(ANCHOR_TARGET), { recursive: true });

  const fileName = `anchor-${timestamp()}-${size}.png`;
  const generatedPath = path.join(GENERATED_DIR, fileName);
  fs.writeFileSync(generatedPath, imgBuffer);
  fs.copyFileSync(generatedPath, ANCHOR_TARGET);

  const meta = {
    createdAt: new Date().toISOString(),
    endpoint,
    model,
    size,
    promptPath,
    outputPath: generatedPath,
    syncedTo: ANCHOR_TARGET,
    bytes: imgBuffer.length
  };
  fs.writeFileSync(`${generatedPath}.meta.json`, JSON.stringify(meta, null, 2));

  console.log(`✅ 生图成功 (${Math.round(imgBuffer.length / 1024)} KB)`);
  console.log(`   已保存: ${generatedPath}`);
  console.log(`   已同步: ${ANCHOR_TARGET}`);
}

main().catch((err) => {
  console.error('❌ 未预期错误:', err);
  process.exit(1);
});
