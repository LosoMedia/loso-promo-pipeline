'use strict';

const crypto = require('crypto');
const { encryptJson, decryptJson } = require('./crypto');

const PLATFORMS = ['tiktok', 'instagram', 'facebook', 'spotify'];

function nowIso() { return new Date().toISOString(); }

function clone(obj) { return JSON.parse(JSON.stringify(obj)); }

class MemoryStore {
  constructor() {
    this.kind = 'memory';
    this.videos = new Map();
    this.posts = new Map(); // `${id}:${platform}`
    this.logs = [];
    this.tokens = new Map(); // platform -> { encrypted, updatedAt, expiresAt }
    this.settings = new Map();
  }
  async init() { return this; }
  async close() {}

  async listVideos() {
    return [...this.videos.values()].sort((a, b) => String(b.publishedAt).localeCompare(String(a.publishedAt)));
  }
  async getVideo(id) { return this.videos.has(id) ? clone(this.videos.get(id)) : null; }
  async upsertVideo(video) {
    const prev = this.videos.get(video.id) || {};
    const next = {
      id: video.id,
      title: video.title ?? prev.title ?? '',
      description: video.description ?? prev.description ?? '',
      publishedAt: video.publishedAt ?? prev.publishedAt ?? null,
      youtubeUrl: video.youtubeUrl ?? prev.youtubeUrl ?? '',
      isShort: video.isShort ?? prev.isShort ?? false,
      captions: video.captions ?? prev.captions ?? null,
      filePath: video.filePath ?? prev.filePath ?? null,
      fileName: video.fileName ?? prev.fileName ?? null,
      fileMime: video.fileMime ?? prev.fileMime ?? null,
      fileSize: video.fileSize ?? prev.fileSize ?? null,
      mediaToken: video.mediaToken ?? prev.mediaToken ?? crypto.randomBytes(18).toString('base64url'),
      downloadedAt: video.downloadedAt ?? prev.downloadedAt ?? null,
      lastAccessedAt: video.lastAccessedAt ?? prev.lastAccessedAt ?? null,
      fileErasedAt: video.fileErasedAt ?? prev.fileErasedAt ?? null,
      createdAt: prev.createdAt || nowIso(),
      updatedAt: nowIso(),
    };
    this.videos.set(video.id, next);
    return clone(next);
  }
  async setVideoFile(id, file) {
    const v = this.videos.get(id);
    if (!v) throw new Error('Video not found.');
    Object.assign(v, file, {
      updatedAt: nowIso(),
      lastAccessedAt: nowIso(),
      fileErasedAt: null,
      downloadedAt: null,
      mediaToken: crypto.randomBytes(18).toString('base64url'),
    });
    return clone(v);
  }
  async touchAccess(id, at = new Date()) {
    const v = this.videos.get(id);
    if (!v) return null;
    v.lastAccessedAt = new Date(at).toISOString();
    v.updatedAt = nowIso();
    return clone(v);
  }
  async markDownloaded(id, at = new Date()) {
    const v = this.videos.get(id);
    if (!v) return null;
    const iso = new Date(at).toISOString();
    if (!v.downloadedAt) v.downloadedAt = iso;
    v.lastAccessedAt = iso;
    v.updatedAt = nowIso();
    return clone(v);
  }
  async eraseStoredFile(id, at = new Date()) {
    const v = this.videos.get(id);
    if (!v) return null;
    v.filePath = null;
    v.mediaToken = null;
    v.fileErasedAt = new Date(at).toISOString();
    v.updatedAt = nowIso();
    return clone(v);
  }
  async getVideoByMediaToken(token) {
    for (const v of this.videos.values()) if (v.mediaToken === token) return clone(v);
    return null;
  }
  async upsertPost(row) {
    const key = `${row.youtubeId}:${row.platform}`;
    const prev = this.posts.get(key) || {};
    const next = {
      youtubeId: row.youtubeId,
      platform: row.platform,
      status: row.status ?? prev.status ?? 'queued',
      caption: row.caption ?? prev.caption ?? '',
      result: row.result ?? prev.result ?? null,
      error: row.error === undefined ? (prev.error ?? null) : row.error,
      updatedAt: nowIso(),
    };
    this.posts.set(key, next);
    return clone(next);
  }
  async getPosts(youtubeId) {
    return [...this.posts.values()].filter(p => p.youtubeId === youtubeId).map(clone);
  }
  async addLog({ youtubeId = null, platform = null, level = 'info', message, detail = null }) {
    const row = { id: this.logs.length + 1, youtubeId, platform, level, message, detail, createdAt: nowIso() };
    this.logs.push(row);
    return clone(row);
  }
  async listLogs({ youtubeId, limit = 100 } = {}) {
    let rows = this.logs;
    if (youtubeId) rows = rows.filter(l => l.youtubeId === youtubeId);
    return rows.slice(-limit).reverse().map(clone);
  }
  async setEncryptedToken(platform, encrypted, expiresAt = null) {
    this.tokens.set(platform, { encrypted, expiresAt, updatedAt: nowIso() });
  }
  async getEncryptedToken(platform) {
    const row = this.tokens.get(platform);
    return row ? { ...row } : null;
  }
  async deleteToken(platform) { this.tokens.delete(platform); }
  async listTokenPlatforms() { return [...this.tokens.keys()]; }
  async getSetting(key, fallback = null) {
    return this.settings.has(key) ? this.settings.get(key) : fallback;
  }
  async setSetting(key, value) { this.settings.set(key, value); return value; }
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS lpp_videos (
  id text PRIMARY KEY,
  title text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  published_at timestamptz,
  youtube_url text NOT NULL DEFAULT '',
  is_short boolean NOT NULL DEFAULT false,
  captions jsonb,
  file_path text,
  file_name text,
  file_mime text,
  file_size bigint,
  media_token text UNIQUE,
  downloaded_at timestamptz,
  last_accessed_at timestamptz,
  file_erased_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE lpp_videos ADD COLUMN IF NOT EXISTS downloaded_at timestamptz;
ALTER TABLE lpp_videos ADD COLUMN IF NOT EXISTS last_accessed_at timestamptz;
ALTER TABLE lpp_videos ADD COLUMN IF NOT EXISTS file_erased_at timestamptz;
CREATE TABLE IF NOT EXISTS lpp_posts (
  youtube_id text NOT NULL REFERENCES lpp_videos(id) ON DELETE CASCADE,
  platform text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  caption text NOT NULL DEFAULT '',
  result jsonb,
  error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (youtube_id, platform)
);
CREATE TABLE IF NOT EXISTS lpp_logs (
  id bigserial PRIMARY KEY,
  youtube_id text,
  platform text,
  level text NOT NULL DEFAULT 'info',
  message text NOT NULL,
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lpp_tokens (
  platform text PRIMARY KEY,
  encrypted text NOT NULL,
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lpp_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
`;

function rowVideo(r) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    publishedAt: r.published_at ? new Date(r.published_at).toISOString() : null,
    youtubeUrl: r.youtube_url,
    isShort: r.is_short,
    captions: r.captions,
    filePath: r.file_path,
    fileName: r.file_name,
    fileMime: r.file_mime,
    fileSize: r.file_size == null ? null : Number(r.file_size),
    mediaToken: r.media_token,
    downloadedAt: r.downloaded_at ? new Date(r.downloaded_at).toISOString() : null,
    lastAccessedAt: r.last_accessed_at ? new Date(r.last_accessed_at).toISOString() : null,
    fileErasedAt: r.file_erased_at ? new Date(r.file_erased_at).toISOString() : null,
    createdAt: r.created_at ? new Date(r.created_at).toISOString() : null,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}
function rowPost(r) {
  return {
    youtubeId: r.youtube_id,
    platform: r.platform,
    status: r.status,
    caption: r.caption,
    result: r.result,
    error: r.error,
    updatedAt: r.updated_at ? new Date(r.updated_at).toISOString() : null,
  };
}

class PostgresStore {
  constructor(url, { max = 3 } = {}) {
    const { Pool } = require('pg');
    const local = /@(localhost|127\.0\.0\.1)(:|\/)/.test(url);
    const cfg = { connectionString: url, max, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000, keepAlive: true };
    if (!/[?&]sslmode=/.test(url)) cfg.ssl = local ? false : { rejectUnauthorized: true };
    this.pool = new Pool(cfg);
    this.pool.on('error', e => console.error('postgres idle client error (will reconnect):', e.message));
    this.kind = 'postgres';
    this.ready = null;
  }
  init() {
    if (!this.ready) this.ready = this.pool.query(SCHEMA).catch(e => { this.ready = null; throw e; });
    return this.ready;
  }
  close() { return this.pool.end(); }

  async listVideos() {
    await this.init();
    const r = await this.pool.query('SELECT * FROM lpp_videos ORDER BY published_at DESC NULLS LAST');
    return r.rows.map(rowVideo);
  }
  async getVideo(id) {
    await this.init();
    const r = await this.pool.query('SELECT * FROM lpp_videos WHERE id = $1', [id]);
    return rowVideo(r.rows[0]);
  }
  async upsertVideo(video) {
    await this.init();
    const mediaToken = video.mediaToken || crypto.randomBytes(18).toString('base64url');
    const r = await this.pool.query(
      `INSERT INTO lpp_videos (id, title, description, published_at, youtube_url, is_short, captions, media_token, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8, now())
       ON CONFLICT (id) DO UPDATE SET
         title = COALESCE(EXCLUDED.title, lpp_videos.title),
         description = COALESCE(EXCLUDED.description, lpp_videos.description),
         published_at = COALESCE(EXCLUDED.published_at, lpp_videos.published_at),
         youtube_url = COALESCE(NULLIF(EXCLUDED.youtube_url, ''), lpp_videos.youtube_url),
         is_short = EXCLUDED.is_short,
         captions = COALESCE(EXCLUDED.captions, lpp_videos.captions),
         updated_at = now()
       RETURNING *`,
      [video.id, video.title || '', video.description || '', video.publishedAt || null, video.youtubeUrl || '', !!video.isShort, video.captions ? JSON.stringify(video.captions) : null, mediaToken]
    );
    return rowVideo(r.rows[0]);
  }
  async setVideoFile(id, file) {
    await this.init();
    const r = await this.pool.query(
      `UPDATE lpp_videos SET
         file_path = $2, file_name = $3, file_mime = $4, file_size = $5,
         media_token = $6, last_accessed_at = now(), file_erased_at = NULL, downloaded_at = NULL, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, file.filePath, file.fileName, file.fileMime, file.fileSize, crypto.randomBytes(18).toString('base64url')]
    );
    if (!r.rows[0]) throw new Error('Video not found.');
    return rowVideo(r.rows[0]);
  }
  async touchAccess(id, at = new Date()) {
    await this.init();
    const r = await this.pool.query(
      `UPDATE lpp_videos SET last_accessed_at = $2, updated_at = now() WHERE id = $1 RETURNING *`,
      [id, new Date(at).toISOString()]
    );
    return rowVideo(r.rows[0]);
  }
  async markDownloaded(id, at = new Date()) {
    await this.init();
    const iso = new Date(at).toISOString();
    const r = await this.pool.query(
      `UPDATE lpp_videos SET downloaded_at = COALESCE(downloaded_at, $2), last_accessed_at = $2, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, iso]
    );
    return rowVideo(r.rows[0]);
  }
  async eraseStoredFile(id, at = new Date()) {
    await this.init();
    const r = await this.pool.query(
      `UPDATE lpp_videos SET file_path = NULL, media_token = NULL, file_erased_at = $2, updated_at = now()
       WHERE id = $1 RETURNING *`,
      [id, new Date(at).toISOString()]
    );
    return rowVideo(r.rows[0]);
  }
  async getVideoByMediaToken(token) {
    await this.init();
    const r = await this.pool.query('SELECT * FROM lpp_videos WHERE media_token = $1', [token]);
    return rowVideo(r.rows[0]);
  }
  async upsertPost(row) {
    await this.init();
    const r = await this.pool.query(
      `INSERT INTO lpp_posts (youtube_id, platform, status, caption, result, error, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6, now())
       ON CONFLICT (youtube_id, platform) DO UPDATE SET
         status = EXCLUDED.status,
         caption = COALESCE(NULLIF(EXCLUDED.caption, ''), lpp_posts.caption),
         result = COALESCE(EXCLUDED.result, lpp_posts.result),
         error = EXCLUDED.error,
         updated_at = now()
       RETURNING *`,
      [row.youtubeId, row.platform, row.status || 'queued', row.caption || '', row.result ? JSON.stringify(row.result) : null, row.error ?? null]
    );
    return rowPost(r.rows[0]);
  }
  async getPosts(youtubeId) {
    await this.init();
    const r = await this.pool.query('SELECT * FROM lpp_posts WHERE youtube_id = $1', [youtubeId]);
    return r.rows.map(rowPost);
  }
  async addLog({ youtubeId = null, platform = null, level = 'info', message, detail = null }) {
    await this.init();
    const r = await this.pool.query(
      `INSERT INTO lpp_logs (youtube_id, platform, level, message, detail) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [youtubeId, platform, level, message, detail ? JSON.stringify(detail) : null]
    );
    const row = r.rows[0];
    return { id: Number(row.id), youtubeId: row.youtube_id, platform: row.platform, level: row.level, message: row.message, detail: row.detail, createdAt: new Date(row.created_at).toISOString() };
  }
  async listLogs({ youtubeId, limit = 100 } = {}) {
    await this.init();
    const r = youtubeId
      ? await this.pool.query('SELECT * FROM lpp_logs WHERE youtube_id = $1 ORDER BY id DESC LIMIT $2', [youtubeId, limit])
      : await this.pool.query('SELECT * FROM lpp_logs ORDER BY id DESC LIMIT $1', [limit]);
    return r.rows.map(row => ({
      id: Number(row.id), youtubeId: row.youtube_id, platform: row.platform, level: row.level,
      message: row.message, detail: row.detail, createdAt: new Date(row.created_at).toISOString(),
    }));
  }
  async setEncryptedToken(platform, encrypted, expiresAt = null) {
    await this.init();
    await this.pool.query(
      `INSERT INTO lpp_tokens (platform, encrypted, expires_at, updated_at) VALUES ($1,$2,$3, now())
       ON CONFLICT (platform) DO UPDATE SET encrypted = EXCLUDED.encrypted, expires_at = EXCLUDED.expires_at, updated_at = now()`,
      [platform, encrypted, expiresAt]
    );
  }
  async getEncryptedToken(platform) {
    await this.init();
    const r = await this.pool.query('SELECT * FROM lpp_tokens WHERE platform = $1', [platform]);
    const row = r.rows[0];
    return row ? { encrypted: row.encrypted, expiresAt: row.expires_at, updatedAt: row.updated_at } : null;
  }
  async deleteToken(platform) {
    await this.init();
    await this.pool.query('DELETE FROM lpp_tokens WHERE platform = $1', [platform]);
  }
  async listTokenPlatforms() {
    await this.init();
    const r = await this.pool.query('SELECT platform FROM lpp_tokens');
    return r.rows.map(x => x.platform);
  }
  async getSetting(key, fallback = null) {
    await this.init();
    const r = await this.pool.query('SELECT value FROM lpp_settings WHERE key = $1', [key]);
    return r.rows[0] ? r.rows[0].value : fallback;
  }
  async setSetting(key, value) {
    await this.init();
    await this.pool.query(
      `INSERT INTO lpp_settings (key, value, updated_at) VALUES ($1,$2::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [key, JSON.stringify(value)]
    );
    return value;
  }
}

function createStore(env = process.env) {
  if (env.DATABASE_URL) return new PostgresStore(env.DATABASE_URL);
  return new MemoryStore();
}

async function saveToken(store, platform, data, secret, expiresAt = null) {
  await store.setEncryptedToken(platform, encryptJson(data, secret), expiresAt);
}

async function loadToken(store, platform, secret) {
  const row = await store.getEncryptedToken(platform);
  if (!row) return null;
  return { ...decryptJson(row.encrypted, secret), expiresAt: row.expiresAt, updatedAt: row.updatedAt };
}

module.exports = {
  PLATFORMS, MemoryStore, PostgresStore, createStore, saveToken, loadToken,
};
