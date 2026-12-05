'use strict';

const { generatePack } = require('./captions');

function decodeXml(text) {
  return String(text || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .trim();
}

function tag(block, names) {
  const list = Array.isArray(names) ? names : [names];
  for (const name of list) {
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
    const m = block.match(re);
    if (m) return decodeXml(m[1]);
  }
  return '';
}

function attr(block, el, name) {
  const re = new RegExp(`<${el}[^>]*\\b${name}="([^"]+)"[^>]*>`, 'i');
  const m = block.match(re);
  return m ? decodeXml(m[1]) : '';
}

function parseFeedXml(xml) {
  const chunks = String(xml).match(/<entry\b[^>]*>[\s\S]*?<\/entry>/gi) || [];
  const videos = [];
  for (const entry of chunks) {
    const id = tag(entry, ['yt:videoId', 'videoId']) || (tag(entry, 'id').match(/yt:video:(.+)/) || [])[1] || '';
    const title = tag(entry, 'title');
    const published = tag(entry, 'published');
    const link = attr(entry, 'link', 'href') || (id ? `https://www.youtube.com/watch?v=${id}` : '');
    const description = tag(entry, ['media:description', 'description']);
    if (!id) continue;
    videos.push({
      id,
      title,
      description,
      publishedAt: published || null,
      youtubeUrl: link,
      isShort: /\/shorts\//.test(link),
    });
  }
  return videos;
}

async function fetchFeed(url, fetchFn = fetch) {
  const res = await fetchFn(url, { headers: { 'user-agent': 'LosoPromoPipeline/1.0' } });
  if (!res.ok) throw new Error(`RSS fetch failed: ${res.status}`);
  return parseFeedXml(await res.text());
}

async function ingestNewVideos(store, videos, { logger } = {}) {
  const created = [];
  const ordered = [...videos].sort((a, b) => String(a.publishedAt || '').localeCompare(String(b.publishedAt || '')));
  for (const v of ordered) {
    const existing = await store.getVideo(v.id);
    if (existing) continue;
    const captions = generatePack(v);
    const saved = await store.upsertVideo({ ...v, captions });
    for (const platform of ['tiktok', 'instagram', 'facebook', 'spotify']) {
      await store.upsertPost({
        youtubeId: v.id,
        platform,
        status: platform === 'spotify' ? 'manual' : 'queued',
        caption: captions[platform] || '',
      });
    }
    await store.addLog({ youtubeId: v.id, level: 'info', message: `Detected new YouTube upload: ${v.title}` });
    if (logger) logger(`new video ${v.id} ${v.title}`);
    created.push(saved);
  }
  return created;
}

async function pollOnce({ store, feedUrl, fetchFn, logger }) {
  const videos = await fetchFeed(feedUrl, fetchFn);
  const created = await ingestNewVideos(store, videos, { logger });
  return { feedCount: videos.length, newCount: created.length, created };
}

function startPoller(opts) {
  const { pollMs } = opts;
  let stopped = false;
  let timer = null;
  const tick = async () => {
    if (stopped) return;
    try {
      const result = await pollOnce(opts);
      if (opts.onTick) await opts.onTick(result);
    } catch (err) {
      if (opts.store && opts.store.addLog) {
        await opts.store.addLog({ level: 'error', message: `Watcher failed: ${err.message}` });
      }
      if (opts.logger) opts.logger(`watcher error: ${err.message}`);
    }
    if (!stopped) timer = setTimeout(tick, pollMs).unref();
  };
  timer = setTimeout(tick, 0).unref();
  return { stop() { stopped = true; clearTimeout(timer); } };
}

module.exports = { parseFeedXml, fetchFeed, ingestNewVideos, pollOnce, startPoller, decodeXml };
