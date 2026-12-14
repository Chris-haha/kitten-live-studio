const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT_DIR, '.env');
const OUT_DIR = path.join(ROOT_DIR, 'generated', 'variants');

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const env = {};
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    let val = match[2].trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    env[match[1]] = val;
  }
  return env;
}

const VARIANTS = [
  {
    name: 'cat-2-calico',
    title: '招财小三花 · 深夜串串暖锅',
    prompt:
      'Vertical 9:16 smartphone livestream photograph, realistic candid front-facing medium shot with a completely locked static camera. In the center, an adorable fluffy Japanese calico cat (white, warm orange, and black patches) with bright expressive honey-brown eyes sits upright behind a wooden dining table, wearing a cute red-and-white striped neck ribbon with a tiny golden bell, looking straight into the camera with a curious sweet expression, both white front paws resting neatly on the table edge. In the lower foreground sits a steaming ceramic tabletop hotpot and oden tray filled with appetizing beef skewers, golden fish tofu, crab sticks, quail eggs, and lotus root slices with gentle rising steam; beside it are a small bowl of sesame dipping sauce, a matcha pudding cup, and a glass of iced orange soda. Softly blurred cozy warm Japanese izakaya home dining background with clean uncluttered upper-left space. Warm indoor lighting, authentic smartphone live-camera realism, crisp fur detail, zero text, no watermarks, no UI icons, no hands in frame.'
  },
  {
    name: 'cat-3-orange',
    title: '大橘为重胖橘猫 · 广式早茶点心宴',
    prompt:
      'Vertical 9:16 smartphone livestream photograph, realistic candid front-facing medium shot with a completely locked static camera. In the center, a delightfully chubby fluffy orange tabby cat with big round cheeks and bright amber eyes sits upright behind a dining table, wearing a cute mini blue denim apron strap over its chest, looking directly into the camera with a calm eager foodie expression, both chunky orange paws resting neatly on the table edge. In the lower foreground on the table are open bamboo dim sum steamer baskets filled with translucent shrimp dumplings (har gow), golden pork siu mai with crab roe, fluffy custard buns, flaky Portuguese egg tarts on a small plate, and a glass cup of Hong Kong milk tea with gentle wisps of warm steam. Softly blurred warm sunlit cozy tea-house home interior background with clean uncluttered upper-left corner. Natural warm indoor lighting, authentic smartphone live-camera look, sharp fur detail, zero text, no watermarks, no UI icons, no hands in frame.'
  },
  {
    name: 'cat-4-silver',
    title: '奶凶银渐层 · 芝士烤肉甜品桌',
    prompt:
      'Vertical 9:16 smartphone livestream photograph, realistic candid front-facing medium shot with a completely locked static camera. In the center, a super fluffy chubby silver-shaded British Shorthair cat (chinchilla silver) with big round emerald-green eyes and dark eyeliner sits upright behind a dining table, wearing a cute pastel lavender gingham bow tie, looking straight into the camera with an endearing slightly grumpy cute expression, both snowy silver front paws resting neatly on the table edge. In the lower foreground sits a sizzling tabletop cast-iron grill loaded with marbled grilled beef slices, melted mozzarella cheese dip, caramelized pineapple rings, and grilled asparagus with delicate steam; beside the grill are a fluffy jiggly strawberry souffle pancake on a white ceramic plate and a small glass of brown sugar boba milk tea. Softly blurred bright cozy cream-toned modern apartment background with clean uncluttered upper-left space. Soft warm indoor lighting, authentic smartphone live-camera realism, crisp fur details, zero text, no watermarks, no UI icons, no hands in frame.'
  },
  {
    name: 'cat-5-black',
    title: '金眼酷萌小黑猫 · 炸鸡芝士派对',
    prompt:
      'Vertical 9:16 smartphone livestream photograph, realistic candid front-facing medium shot with a completely locked static camera. In the center, an adorable fluffy round-faced pure black Bombay/British Shorthair cat with huge bright glowing golden-yellow eyes sits upright behind a dining table, wearing a bright mustard-yellow knitted mini scarf, looking directly into the camera with a wide-eyed adorable expression, both velvety black paws resting neatly on the table edge. In the lower foreground sits a sizzling dark platter piled with crispy golden honey-butter fried chicken drumsticks, melted cheese balls, wavy French fries, and rolled tamagoyaki omelette with light warm steam; beside it sit small bowls of creamy garlic sauce, pickled radish cubes, and a sparkling melon soda glass with ice. Softly blurred warm cozy night-time living room background with soft warm lamp bokeh and clean uncluttered upper-left space. Warm natural indoor lighting, authentic smartphone live-camera realism, crisp glossy black fur texture, zero text, no watermarks, no UI icons, no hands in frame.'
  }
];

async function generateOne(cfg, v) {
  const endpoint = cfg.baseUrl.endsWith('/images/generations')
    ? cfg.baseUrl
    : `${cfg.baseUrl}/images/generations`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify({
        model: cfg.model,
        prompt: v.prompt,
        size: cfg.size,
        n: 1
      }),
      signal: controller.signal
    });
    clearTimeout(timer);
    const raw = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${raw.slice(0, 200)}`);
    const data = JSON.parse(raw);
    const item = data?.data?.[0];
    let buf;
    if (item?.b64_json) {
      buf = Buffer.from(item.b64_json, 'base64');
    } else if (item?.url) {
      const r = await fetch(item.url);
      if (!r.ok) throw new Error(`Download HTTP ${r.status}`);
      buf = Buffer.from(await r.arrayBuffer());
    } else {
      throw new Error('No image data returned');
    }
    const outPath = path.join(OUT_DIR, `${v.name}.png`);
    fs.writeFileSync(outPath, buf);
    console.log(`✅ ${v.name}.png (${Math.round(buf.length / 1024)} KB) - ${v.title}`);
    return { ok: true, name: v.name, path: outPath };
  } catch (err) {
    clearTimeout(timer);
    console.error(`❌ ${v.name} 失败: ${err.message}`);
    return { ok: false, name: v.name, error: err.message };
  }
}

async function main() {
  const env = loadDotEnv(ENV_PATH);
  const cfg = {
    baseUrl: (process.env.IMAGE_RELAY_BASE_URL || env.IMAGE_RELAY_BASE_URL || '').replace(/\/+$/, ''),
    apiKey: process.env.IMAGE_RELAY_API_KEY || env.IMAGE_RELAY_API_KEY || '',
    model: process.env.IMAGE_RELAY_MODEL || env.IMAGE_RELAY_MODEL || 'gpt-image-2',
    size: process.env.IMAGE_RELAY_SIZE || env.IMAGE_RELAY_SIZE || '1024x1536',
    timeoutMs: Number(process.env.IMAGE_RELAY_TIMEOUT_MS || env.IMAGE_RELAY_TIMEOUT_MS || 180000)
  };
  fs.mkdirSync(OUT_DIR, { recursive: true });
  console.log(`🎨 开始并发生成 4 版不同猫设 (${cfg.model} · ${cfg.size})...`);
  const results = await Promise.all(VARIANTS.map((v) => generateOne(cfg, v)));
  const okCount = results.filter((r) => r.ok).length;
  console.log(`\n完成：成功 ${okCount} / ${VARIANTS.length}`);
}

main();
