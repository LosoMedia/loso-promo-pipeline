'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { loadConfig } = require('./lib/config');
const { createStore } = require('./lib/store');
const { generatePack } = require('./lib/captions');
const { pollOnce, startPoller, ingestNewVideos } = require('./lib/watcher');
const { postAll, hasFile } = require('./lib/autoPost');
const { enrichVideo } = require('./lib/youtube');
const tokens = require('./lib/tokens');
const cleanup = require('./lib/cleanup');

const PUB = path.join(__dirname, 'public');

function parseCookies(header = '') {
  return Object.fromEntries(
    header.split(';').map(c => c.trim().split('=')).filter(p => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])
  );
}

function safeEq(a, b) {
  a = Buffer.from(String(a));
  b = Buffer.from(String(b));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function originOf(req, config) {
  if (config.publicBaseUrl) return config.publicBaseUrl;
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  return `${proto}://${req.get('host')}`;
}

function createApp(opts = {}) {
  const config = opts.config || loadConfig(opts.env || process.env);
  const store = opts.store || createStore(opts.env || process.env);
  const fetchFn = opts.fetchFn || fetch;
  const app = express();
  const secret = config.sessionSecret || 'dev-session-secret-change-me';
  const adminPassword = config.adminPassword;
  const adminToken = () => crypto
    .createHmac('sha256', secret)
    .update('admin:' + crypto.createHash('sha256').update(adminPassword || '').digest('hex'))
    .digest('base64url');

  const isAdmin = (req) => !!adminPassword && safeEq(parseCookies(req.get('cookie')).lpp_admin || '', adminToken());

  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));
  app.use(express.json({ limit: '200kb' }));
  app.use('/static', express.static(PUB, { maxAge: 0 }));

  fs.mkdirSync(config.mediaDir, { recursive: true });
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, config.mediaDir),
      filename: (req, file, cb) => {
        const ext = path.extname(file.originalname || '') || '.mp4';
        cb(null, `${req.params.id}${ext}`);
      },
    }),
    limits: { fileSize: 512 * 1024 * 1024 },
  });

  const pageCache = {};
  function sendPage(name) {
    return (req, res) => {
      if (!pageCache[name]) {
        pageCache[name] = fs.readFileSync(path.join(PUB, name), 'utf8');
      }
      res.set('Cache-Control', 'no-cache').type('html').send(pageCache[name]);
    };
  }

  const requireAdminPage = (req, res, next) => {
    if (isAdmin(req)) return next();
    return res.redirect('/login');
  };
  const requireAdminApi = (req, res, next) => {
    if (isAdmin(req)) return next();
    const msg = adminPassword
      ? 'Sign in needed.'
      : 'Set the ADMIN_PASSWORD environment variable to use the dashboard.';
    return res.status(401).json({ error: msg });
  };

  const loginLimits = new Map();
  function limited(ip) {
    const now = Date.now();
    const e = loginLimits.get(ip) || { n: 0, reset: now + 15 * 60 * 1000 };
    if (now > e.reset) { e.n = 0; e.reset = now + 15 * 60 * 1000; }
    e.n++;
    loginLimits.set(ip, e);
    return e.n > 20;
  }

  app.get('/healthz', async (req, res) => {
    res.json({
      ok: true,
      store: store.kind,
      dryRun: !!config.dryRun,
      autoPost: !!(await currentAutoPost()),
      artist: 'Loso Jones',
    });
  });

  app.get('/login', (req, res) => {
    if (isAdmin(req)) return res.redirect('/');
    sendPage('login.html')(req, res);
  });

  app.post('/login', (req, res) => {
    if (!adminPassword) {
      return res.status(503).type('html').send('Set the ADMIN_PASSWORD environment variable first.');
    }
    if (limited(req.ip || req.socket.remoteAddress || 'x')) {
      return res.status(429).type('html').send('Too many sign-in attempts. Try again in a few minutes.');
    }
    const password = (req.body && req.body.password) || '';
    if (!safeEq(password, adminPassword)) {
      return res.status(401).type('html').send('Wrong password. <a href="/login">Try again</a>.');
    }
    res.cookie('lpp_admin', adminToken(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: (req.get('x-forwarded-proto') || req.protocol) === 'https',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/',
    });
    if (req.accepts('html') && !req.xhr && !(req.get('accept') || '').includes('application/json')) {
      return res.redirect('/');
    }
    res.json({ ok: true });
  });

  // Also accept JSON login.
  app.post('/api/login', express.json(), (req, res) => {
    if (!adminPassword) return res.status(503).json({ error: 'Set the ADMIN_PASSWORD environment variable first.' });
    if (limited(req.ip || 'x')) return res.status(429).json({ error: 'Too many sign-in attempts.' });
    const password = (req.body && req.body.password) || '';
    if (!safeEq(password, adminPassword)) return res.status(401).json({ error: 'Wrong password.' });
    res.cookie('lpp_admin', adminToken(), {
      httpOnly: true,
      sameSite: 'lax',
      secure: (req.get('x-forwarded-proto') || req.protocol) === 'https',
      maxAge: 30 * 24 * 60 * 60 * 1000,
      path: '/',
    });
    res.json({ ok: true });
  });

  app.post('/logout', (req, res) => {
    res.clearCookie('lpp_admin', { path: '/' });
    res.redirect('/login');
  });
  app.post('/api/logout', (req, res) => {
    res.clearCookie('lpp_admin', { path: '/' });
    res.json({ ok: true });
  });

  app.get('/', requireAdminPage, sendPage('dashboard.html'));
  app.get('/setup', requireAdminPage, sendPage('setup.html'));
  app.get('/app.js', (req, res) => res.sendFile(path.join(PUB, 'app.js')));
  app.get('/setup.js', (req, res) => res.sendFile(path.join(PUB, 'setup.js')));
  app.get('/styles.css', (req, res) => res.sendFile(path.join(PUB, 'styles.css')));

  // Public media URL for Meta video_url and TikTok PULL_FROM_URL.
  app.get('/media/:token', async (req, res) => {
    const video = await store.getVideoByMediaToken(req.params.token);
    if (!video) return res.status(404).type('text').send('Not found.');
    if (video.fileErasedAt || !video.filePath || !fs.existsSync(video.filePath)) {
      return res.status(410).type('text').send(cleanup.FILE_GONE_MESSAGE);
    }
    await store.touchAccess(video.id);
    res.set('Cache-Control', 'private, max-age=300');
    res.type(video.fileMime || 'video/mp4');
    fs.createReadStream(video.filePath).pipe(res);
  });

  async function currentAutoPost() {
    const stored = await store.getSetting('autoPost', null);
    if (stored === null || stored === undefined) return config.autoPost;
    if (typeof stored === 'object' && stored !== null && 'value' in stored) return !!stored.value;
    return !!stored;
  }

  async function snapshot() {
    const videos = await store.listVideos();
    const autoPost = await currentAutoPost();
    const connections = await tokens.connectionStatus(store, config);
    const withPosts = [];
    for (const v of videos) {
      const posts = await store.getPosts(v.id);
      const status = {};
      for (const p of posts) status[p.platform] = { status: p.status, error: p.error, updatedAt: p.updatedAt };
      withPosts.push({
        id: v.id,
        title: v.title,
        publishedAt: v.publishedAt,
        youtubeUrl: v.youtubeUrl,
        isShort: v.isShort,
        hasFile: hasFile(v),
        fileName: v.fileName,
        fileErased: !!v.fileErasedAt,
        downloadedAt: v.downloadedAt || null,
        lastAccessedAt: v.lastAccessedAt || null,
        mediaUrl: v.mediaToken && !v.fileErasedAt && config.publicBaseUrl ? `${config.publicBaseUrl}/media/${v.mediaToken}` : (v.mediaToken && !v.fileErasedAt ? `/media/${v.mediaToken}` : null),
        captions: v.captions,
        tiktokCaption: (v.captions && v.captions.tiktok) || '',
        posts: status,
      });
    }
    const logs = await store.listLogs({ limit: 80 });
    return {
      artist: 'Loso Jones',
      dryRun: !!config.dryRun,
      autoPost,
      store: store.kind,
      channelId: config.channelId,
      fileRetentionDays: config.fileRetentionDays,
      retentionNote: cleanup.retentionNote(config.fileRetentionDays),
      retentionDisclaimer: cleanup.retentionDisclaimer(config.fileRetentionDays),
      connections,
      videos: withPosts,
      logs,
    };
  }

  app.get('/api/state', requireAdminApi, async (req, res) => {
    res.json(await snapshot());
  });

  app.post('/api/settings', requireAdminApi, async (req, res) => {
    if (typeof req.body.autoPost === 'boolean') {
      await store.setSetting('autoPost', req.body.autoPost);
      await store.addLog({ level: 'info', message: `AUTO_POST ${req.body.autoPost ? 'on' : 'off'}` });
    }
    res.json(await snapshot());
  });

  app.post('/api/watch', requireAdminApi, async (req, res) => {
    try {
      const result = await runWatch();
      res.json({ ok: true, ...result, state: await snapshot() });
    } catch (err) {
      res.status(502).json({ error: err.message });
    }
  });

  app.post('/api/videos/:id/file', requireAdminApi, upload.single('file'), async (req, res) => {
    const video = await store.getVideo(req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    const fileUrl = (req.body && req.body.fileUrl) || '';
    if (req.file) {
      await store.setVideoFile(video.id, {
        filePath: req.file.path,
        fileName: req.file.originalname,
        fileMime: req.file.mimetype || 'video/mp4',
        fileSize: req.file.size,
      });
      await store.addLog({ youtubeId: video.id, level: 'info', message: `File attached: ${req.file.originalname}` });
    } else if (fileUrl) {
      await store.setVideoFile(video.id, {
        filePath: video.filePath,
        fileName: video.fileName || fileUrl,
        fileMime: video.fileMime,
        fileSize: video.fileSize,
        // Store the override on the video via upsert? Memory/Postgres don't have overrideFileUrl column.
      });
      // Keep a URL override in captions bag or a setting keyed by video.
      await store.upsertVideo({ ...video, captions: { ...(video.captions || {}), overrideFileUrl: fileUrl } });
      // Also stamp override on a side field used by adapters: we'll pass it at post time from captions.overrideFileUrl
      await store.addLog({ youtubeId: video.id, level: 'info', message: `File URL attached` });
    } else {
      return res.status(400).json({ error: 'Attach a file or a file URL.' });
    }
    const fresh = await store.getVideo(video.id);
    const autoPost = await currentAutoPost();
    let posted = null;
    if (autoPost) {
      posted = await postAll({
        store, config: configWithOrigin(req), video: withOverride(fresh), force: false, fetchFn, autoPost: true,
      });
    }
    res.json({ ok: true, posted, state: await snapshot() });
  });

  function downloadName(video) {
    const raw = String(video.fileName || video.id || 'video').replace(/[\r\n"]/g, '');
    return raw.includes('.') ? raw : `${raw}.mp4`;
  }

  app.get('/api/videos/:id/download', requireAdminApi, async (req, res) => {
    const video = await store.getVideo(req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    if (video.fileErasedAt || !video.filePath || !fs.existsSync(video.filePath)) {
      return res.status(410).json({ error: cleanup.FILE_GONE_MESSAGE });
    }
    await store.markDownloaded(video.id);
    res.set('Content-Disposition', `attachment; filename="${downloadName(video)}"`);
    res.type(video.fileMime || 'video/mp4');
    fs.createReadStream(video.filePath).pipe(res);
  });

  function withOverride(video) {
    const url = video.captions && video.captions.overrideFileUrl;
    return url ? { ...video, overrideFileUrl: url } : video;
  }

  function configWithOrigin(req) {
    if (config.publicBaseUrl) return config;
    return { ...config, publicBaseUrl: originOf(req, config) };
  }

  app.post('/api/videos/:id/go', requireAdminApi, async (req, res) => {
    const video = await store.getVideo(req.params.id);
    if (!video) return res.status(404).json({ error: 'Video not found.' });
    const ready = withOverride(video);
    if (!hasFile(ready) || (video.fileErasedAt && !ready.overrideFileUrl && !(ready.captions && ready.captions.overrideFileUrl))) {
      return res.status(410).json({ error: cleanup.FILE_GONE_MESSAGE, state: await snapshot() });
    }
    if (video.filePath) await store.touchAccess(video.id);
    const posted = await postAll({
      store, config: configWithOrigin(req), video: ready, force: true, fetchFn, autoPost: true,
    });
    res.json({ ok: true, posted, state: await snapshot() });
  });

  // ----- OAuth attach (env var names only; secrets stay in the environment) -----
  function startOAuth(platform) {
    return (req, res) => {
      if (!isAdmin(req)) return res.redirect('/login');
      if (!config.tokenEncryptionKey) {
        return res.redirect(`/setup?error=${encodeURIComponent('Set TOKEN_ENCRYPTION_KEY before attaching platforms.')}`);
      }
      try {
        const origin = originOf(req, config);
        const state = tokens.signState(secret, { platform, ts: Date.now() });
        const url = tokens.buildAuthorizeUrl(platform, config, { origin, state });
        res.redirect(url);
      } catch (err) {
        const msg = err.env ? err.message : (err.message || 'Could not start sign-in.');
        res.redirect(`/setup?error=${encodeURIComponent(msg)}`);
      }
    };
  }

  app.get('/auth/google', startOAuth('google'));
  app.get('/auth/meta', startOAuth('meta'));
  app.get('/auth/tiktok', startOAuth('tiktok'));

  async function finishOAuth(platform, exchanger) {
    return async (req, res) => {
      if (!isAdmin(req)) return res.redirect('/login');
      if (req.query.error) {
        return res.redirect(`/setup?error=${encodeURIComponent(String(req.query.error))}`);
      }
      const st = tokens.readState(secret, req.query.state);
      if (!st || st.platform !== platform) {
        return res.redirect(`/setup?error=${encodeURIComponent('Sign-in state was invalid. Try again.')}`);
      }
      const code = req.query.code;
      if (!code) return res.redirect(`/setup?error=${encodeURIComponent('No authorization code was returned.')}`);
      try {
        const origin = originOf(req, config);
        const data = await exchanger(config, origin, code, fetchFn);
        await tokens.putTokens(store, config.tokenEncryptionKey, platform, data, data.expiresAt);
        await store.addLog({ level: 'info', platform, message: `${platform} connected` });
        res.redirect(`/setup?connected=${platform}`);
      } catch (err) {
        await store.addLog({ level: 'error', platform, message: `Connect failed: ${err.message}` });
        res.redirect(`/setup?error=${encodeURIComponent(err.message)}`);
      }
    };
  }

  app.get('/auth/google/callback', awaitable(finishOAuth('google', tokens.exchangeGoogle)));
  app.get('/auth/meta/callback', awaitable(finishOAuth('meta', tokens.exchangeMeta)));
  app.get('/auth/tiktok/callback', awaitable(finishOAuth('tiktok', tokens.exchangeTikTok)));

  app.post('/api/connections/:platform/disconnect', requireAdminApi, async (req, res) => {
    const platform = req.params.platform;
    if (!['google', 'meta', 'tiktok'].includes(platform)) return res.status(400).json({ error: 'Unknown platform.' });
    await store.deleteToken(platform);
    await store.addLog({ platform, level: 'info', message: `${platform} disconnected` });
    res.json({ ok: true, state: await snapshot() });
  });

  function awaitable(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  }

  async function runWatch() {
    const result = await pollOnce({ store, feedUrl: config.feedUrl, fetchFn, logger: console.log });
    const google = await tokens.ensureFresh(store, config, 'google', fetchFn).catch(() => null);
    if (google) {
      for (const v of result.created) {
        try {
          const richer = await enrichVideo(v, google, fetchFn);
          const captions = generatePack({ ...richer, link: richer.youtubeUrl });
          await store.upsertVideo({ ...richer, captions });
        } catch (err) {
          await store.addLog({ youtubeId: v.id, level: 'warn', message: `YouTube enrich failed: ${err.message}` });
        }
      }
    }
    const autoPost = await currentAutoPost();
    const posted = [];
    if (autoPost) {
      for (const created of result.created) {
        const video = await store.getVideo(created.id);
        if (!hasFile(withOverride(video))) continue;
        posted.push(await postAll({ store, config, video: withOverride(video), force: false, fetchFn, autoPost: true }));
      }
    }
    return { ...result, posted };
  }

  let poller = null;
  let cleaner = null;
  if (opts.startCleanup !== false && (opts.startWatcher || opts.startCleanup)) {
    cleaner = cleanup.startCleanupJob(store, config);
  }
  if (opts.startWatcher) {
    poller = startPoller({
      store,
      feedUrl: config.feedUrl,
      fetchFn,
      pollMs: config.pollMs,
      logger: console.log,
      onTick: async (result) => {
        if (!result.newCount) return;
        const autoPost = await currentAutoPost();
        if (!autoPost) return;
        for (const created of result.created) {
          const video = await store.getVideo(created.id);
          if (!hasFile(withOverride(video))) {
            await store.addLog({ youtubeId: created.id, level: 'info', message: 'Waiting for a video file drop before posting.' });
            continue;
          }
          await postAll({ store, config, video: withOverride(video), force: false, fetchFn, autoPost: true });
        }
      },
    });
  }

  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'Something went wrong.' });
  });

  const server = http.createServer(app);
  return {
    app,
    server,
    store,
    config,
    runWatch,
    runCleanup: (opts) => cleanup.runCleanup(store, { retentionDays: config.fileRetentionDays, ...opts }),
    listen: (port) => new Promise(r => server.listen(port, () => r(server.address().port))),
    close: async () => {
      if (poller) poller.stop();
      if (cleaner) cleaner.stop();
      await new Promise(r => server.close(r));
      if (store.close) await store.close();
    },
  };
}

module.exports = { createApp };

if (require.main === module) {
  const config = loadConfig();
  if (!config.adminPassword) console.warn('ADMIN_PASSWORD is not set: the dashboard stays locked until you set it.');
  if (!config.sessionSecret) console.warn('SESSION_SECRET is not set: using a temporary dev secret. Set it in Render.');
  const inst = createApp({ config, startWatcher: true });
  inst.store.init && inst.store.init().catch(err => console.error('store init failed:', err));
  inst.listen(config.port).then(port => {
    console.log(`Loso Jones promo pipeline listening on ${port} (dryRun=${config.dryRun})`);
  });
}
