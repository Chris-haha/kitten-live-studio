const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { LiveScheduler } = require('./src/scheduler');

const ROOT_DIR = __dirname;
const CONFIG_PATH = path.join(ROOT_DIR, 'config', 'actions.json');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const ASSETS_DIR = path.join(PUBLIC_DIR, 'assets');

const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const PORT = Number(process.env.PORT || config.server.port || 3000);
const HOST = process.env.HOST || config.server.host || '127.0.0.1';

const scheduler = new LiveScheduler(config, ASSETS_DIR);
const sseClients = new Set();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Private-Network': 'true'
  });
  res.end(body);
}

function broadcastSse(eventName, data) {
  const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

scheduler.on('state', (payload) => broadcastSse('state', payload));
scheduler.on('play', (payload) => broadcastSse('play', payload));
scheduler.on('preload', (payload) => broadcastSse('preload', payload));

// Heartbeat every 20s to keep SSE connections alive in OBS / browsers
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': ping\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 20000);

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 256) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(req, res, filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(resolved, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const range = req.headers.range;

    // Support HTTP Range requests so HTML5 <video> can seek/preload smoothly
    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
      if (isNaN(start) || isNaN(end) || start > end || end >= stat.size) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        res.end();
        return;
      }
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': contentType,
        'Cache-Control': 'no-cache'
      });
      fs.createReadStream(resolved, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Length': stat.size,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);
  const pathname = url.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true'
    });
    res.end();
    return;
  }

  // SSE stream
  if (req.method === 'GET' && pathname === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*'
    });
    sseClients.add(res);
    res.write(`event: init\ndata: ${JSON.stringify(scheduler.getState())}\n\n`);
    req.on('close', () => sseClients.delete(res));
    return;
  }

  // Current state snapshot
  if (req.method === 'GET' && pathname === '/api/state') {
    scheduler.refreshAssetStatus();
    sendJson(res, 200, scheduler.getState());
    return;
  }

  // Ingest danmaku / gift / like / manual trigger
  if (req.method === 'POST' && pathname === '/api/event') {
    try {
      const body = await readJsonBody(req);
      const result = scheduler.ingestEvent(body);
      sendJson(res, 200, { ok: true, ...result, queueLength: scheduler.queue.length });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  // Player notifies current clip finished -> advance state machine
  if (req.method === 'POST' && pathname === '/api/player/ended') {
    try {
      const body = await readJsonBody(req);
      // Guard against duplicate ended events for an old jobId
      if (body.jobId && scheduler.current && body.jobId !== scheduler.current.jobId) {
        sendJson(res, 200, { ok: true, ignored: true, current: scheduler.current });
        return;
      }
      const next = scheduler.advance('ended');
      sendJson(res, 200, { ok: true, current: next, nextPreload: scheduler.nextPreload });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  // Control commands from /control
  if (req.method === 'POST' && pathname === '/api/control') {
    try {
      const body = await readJsonBody(req);
      if (body.command === 'skip') {
        const next = scheduler.advance('manual_skip');
        sendJson(res, 200, { ok: true, current: next });
        return;
      }
      if (body.command === 'clear') {
        scheduler.clearQueue();
        sendJson(res, 200, { ok: true });
        return;
      }
      if (body.command === 'refresh_assets') {
        const assets = scheduler.refreshAssetStatus();
        scheduler.emitState('assets_refreshed');
        sendJson(res, 200, { ok: true, assets });
        return;
      }
      if (body.command === 'overlay') {
        const overlay = scheduler.updateOverlay(body.overlay || {});
        sendJson(res, 200, { ok: true, overlay });
        return;
      }
      sendJson(res, 400, { ok: false, error: 'Unknown control command' });
    } catch (err) {
      sendJson(res, 400, { ok: false, error: err.message });
    }
    return;
  }

  // Page routes
  if (req.method === 'GET' && (pathname === '/' || pathname === '/player')) {
    serveStaticFile(req, res, path.join(PUBLIC_DIR, 'player.html'));
    return;
  }
  if (req.method === 'GET' && pathname === '/control') {
    serveStaticFile(req, res, path.join(PUBLIC_DIR, 'control.html'));
    return;
  }
  if (req.method === 'GET' && pathname === '/collector/xhs-tampermonkey.user.js') {
    const scriptPath = path.join(ROOT_DIR, 'collector', 'xhs-tampermonkey.user.js');
    fs.readFile(scriptPath, 'utf8', (err, content) => {
      if (err) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      res.end(content);
    });
    return;
  }

  // Static files under public/
  if (req.method === 'GET') {
    const safeRel = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
    serveStaticFile(req, res, path.join(PUBLIC_DIR, safeRel));
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`\n🎬 小红书 AI 互动直播系统已启动`);
  console.log(`   OBS 播放器 (1080x1920): http://${HOST}:${PORT}/`);
  console.log(`   直播中控台 (测试/队列): http://${HOST}:${PORT}/control`);
  console.log(`   弹幕上报接口 (POST):    http://${HOST}:${PORT}/api/event\n`);
});
