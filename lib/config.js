'use strict';

const path = require('path');

const ARTIST = 'Loso Jones';
const DEFAULT_CHANNEL_ID = 'UCf1nE42OEknmPd5wVXiiyaA';
const SPOTIFY_URL = 'https://open.spotify.com/artist/32WISuWgR93g29jcK6Ujqf';
const TIKTOK_HANDLE = '@loso_jones';

function truthy(value, defaultValue) {
  if (value === undefined || value === null || value === '') return defaultValue;
  const v = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return defaultValue;
}

function loadConfig(env = process.env) {
  const root = path.join(__dirname, '..');
  const dataDir = env.DATA_DIR || path.join(root, 'data');
  return {
    artist: ARTIST,
    channelId: env.YT_CHANNEL_ID || DEFAULT_CHANNEL_ID,
    spotifyUrl: SPOTIFY_URL,
    tiktokHandle: TIKTOK_HANDLE,
    feedUrl: env.YT_FEED_URL || `https://www.youtube.com/feeds/videos.xml?channel_id=${env.YT_CHANNEL_ID || DEFAULT_CHANNEL_ID}`,
    port: Number(env.PORT) || 8796,
    dryRun: truthy(env.DRY_RUN, true),
    autoPost: truthy(env.AUTO_POST, false),
    pollMs: Number(env.POLL_MS) || 15 * 60 * 1000,
    publicBaseUrl: (env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
    dataDir,
    mediaDir: path.join(dataDir, 'videos'),
    adminPassword: env.ADMIN_PASSWORD || '',
    sessionSecret: env.SESSION_SECRET || '',
    tokenEncryptionKey: env.TOKEN_ENCRYPTION_KEY || '',
    databaseUrl: env.DATABASE_URL || '',
    googleClientId: env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: env.GOOGLE_CLIENT_SECRET || '',
    metaAppId: env.META_APP_ID || '',
    metaAppSecret: env.META_APP_SECRET || '',
    tiktokClientKey: env.TIKTOK_CLIENT_KEY || '',
    tiktokClientSecret: env.TIKTOK_CLIENT_SECRET || '',
    // Direct Post is never used for unattended posting. Inbox draft is the automatic path.
    tiktokDirectPost: truthy(env.TIKTOK_DIRECT_POST, false),
    fileRetentionDays: Math.max(1, Number(env.FILE_RETENTION_DAYS) || 3),
  };
}

const ENV_NAMES = {
  database: 'DATABASE_URL',
  admin: 'ADMIN_PASSWORD',
  session: 'SESSION_SECRET',
  tokenKey: 'TOKEN_ENCRYPTION_KEY',
  publicBase: 'PUBLIC_BASE_URL',
  channel: 'YT_CHANNEL_ID',
  googleId: 'GOOGLE_CLIENT_ID',
  googleSecret: 'GOOGLE_CLIENT_SECRET',
  metaId: 'META_APP_ID',
  metaSecret: 'META_APP_SECRET',
  tiktokKey: 'TIKTOK_CLIENT_KEY',
  tiktokSecret: 'TIKTOK_CLIENT_SECRET',
  dryRun: 'DRY_RUN',
  autoPost: 'AUTO_POST',
  fileRetentionDays: 'FILE_RETENTION_DAYS',
};

module.exports = { ARTIST, DEFAULT_CHANNEL_ID, SPOTIFY_URL, TIKTOK_HANDLE, loadConfig, truthy, ENV_NAMES };
