'use strict';

const crypto = require('crypto');
const { saveToken, loadToken } = require('./store');
const { ENV_NAMES } = require('./config');

function missingEnv(names) {
  return names.filter(Boolean);
}

function oauthUrls(config, publicOrigin) {
  const origin = (publicOrigin || config.publicBaseUrl || '').replace(/\/$/, '');
  return {
    google: {
      authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
      token: 'https://oauth2.googleapis.com/token',
      callback: `${origin}/auth/google/callback`,
      scopes: ['https://www.googleapis.com/auth/youtube.readonly'],
      env: [ENV_NAMES.googleId, ENV_NAMES.googleSecret],
      configured: !!(config.googleClientId && config.googleClientSecret),
    },
    meta: {
      authorize: 'https://www.facebook.com/v21.0/dialog/oauth',
      token: 'https://graph.facebook.com/v21.0/oauth/access_token',
      callback: `${origin}/auth/meta/callback`,
      // One Facebook Login consent covers the Page and the linked Instagram professional account.
      scopes: [
        'instagram_basic',
        'instagram_content_publish',
        'pages_show_list',
        'pages_manage_posts',
        'pages_read_engagement',
      ],
      env: [ENV_NAMES.metaId, ENV_NAMES.metaSecret],
      configured: !!(config.metaAppId && config.metaAppSecret),
    },
    tiktok: {
      authorize: 'https://www.tiktok.com/v2/auth/authorize/',
      token: 'https://open.tiktokapis.com/v2/oauth/token/',
      callback: `${origin}/auth/tiktok/callback`,
      scopes: ['user.info.basic', 'video.upload'],
      env: [ENV_NAMES.tiktokKey, ENV_NAMES.tiktokSecret],
      configured: !!(config.tiktokClientKey && config.tiktokClientSecret),
    },
  };
}

function buildAuthorizeUrl(platform, config, { origin, state }) {
  const urls = oauthUrls(config, origin);
  const spec = urls[platform];
  if (!spec) throw new Error('Unknown platform.');
  if (!spec.configured) {
    const err = new Error(`Set ${spec.env.join(' and ')} in the environment before connecting ${platform}.`);
    err.code = 'MISSING_ENV';
    err.env = spec.env;
    throw err;
  }
  if (platform === 'google') {
    const q = new URLSearchParams({
      client_id: config.googleClientId,
      redirect_uri: spec.callback,
      response_type: 'code',
      scope: spec.scopes.join(' '),
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
    });
    return `${spec.authorize}?${q}`;
  }
  if (platform === 'meta') {
    const q = new URLSearchParams({
      client_id: config.metaAppId,
      redirect_uri: spec.callback,
      response_type: 'code',
      scope: spec.scopes.join(','),
      state,
    });
    return `${spec.authorize}?${q}`;
  }
  const q = new URLSearchParams({
    client_key: config.tiktokClientKey,
    redirect_uri: spec.callback,
    response_type: 'code',
    scope: spec.scopes.join(','),
    state,
  });
  return `${spec.authorize}?${q}`;
}

function signState(secret, payload) {
  const body = Buffer.from(JSON.stringify({ ...payload, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function readState(secret, token) {
  const [body, sig] = String(token || '').split('.');
  if (!body || !sig) return null;
  const expect = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); }
  catch { return null; }
}

async function connectionStatus(store, config) {
  const platforms = ['google', 'meta', 'tiktok'];
  const out = {};
  for (const platform of platforms) {
    const row = await store.getEncryptedToken(platform);
    out[platform] = {
      connected: !!row,
      updatedAt: row ? row.updatedAt : null,
      configured: oauthUrls(config).oauth ? false : oauthUrls(config)[platform].configured,
    };
  }
  // fix configured lookup
  const urls = oauthUrls(config);
  for (const platform of platforms) out[platform].configured = urls[platform].configured;
  out.spotify = { connected: false, manual: true, reason: 'Spotify has no posting API.' };
  return out;
}

async function getTokens(store, secret, platform) {
  if (!secret) return null;
  try { return await loadToken(store, platform, secret); }
  catch { return null; }
}

async function putTokens(store, secret, platform, data, expiresAt) {
  await saveToken(store, platform, data, secret, expiresAt);
}

function expiryFromSeconds(seconds) {
  if (!seconds) return null;
  return new Date(Date.now() + Number(seconds) * 1000).toISOString();
}

async function exchangeGoogle(config, origin, code, fetchFn = fetch) {
  const urls = oauthUrls(config, origin);
  const body = new URLSearchParams({
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: urls.google.callback,
  });
  const res = await fetchFn(urls.google.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok || !data.refresh_token && !data.access_token) {
    throw new Error(data.error_description || data.error || 'Google token exchange failed.');
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || null,
    tokenType: data.token_type,
    scope: data.scope,
    expiresAt: expiryFromSeconds(data.expires_in),
  };
}

async function refreshGoogle(config, tokens, fetchFn = fetch) {
  if (!tokens.refreshToken) throw new Error('Google has no refresh token. Reconnect it on the Setup page.');
  const body = new URLSearchParams({
    client_id: config.googleClientId,
    client_secret: config.googleClientSecret,
    refresh_token: tokens.refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || data.error || 'Google refresh failed.');
  return {
    ...tokens,
    accessToken: data.access_token,
    expiresAt: expiryFromSeconds(data.expires_in),
  };
}

async function exchangeMeta(config, origin, code, fetchFn = fetch) {
  const urls = oauthUrls(config, origin);
  const q = new URLSearchParams({
    client_id: config.metaAppId,
    client_secret: config.metaAppSecret,
    redirect_uri: urls.meta.callback,
    code,
  });
  const shortRes = await fetchFn(`${urls.meta.token}?${q}`);
  const shortTok = await shortRes.json();
  if (!shortRes.ok || !shortTok.access_token) {
    throw new Error(shortTok.error?.message || 'Meta token exchange failed.');
  }
  const longQ = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: config.metaAppId,
    client_secret: config.metaAppSecret,
    fb_exchange_token: shortTok.access_token,
  });
  const longRes = await fetchFn(`https://graph.facebook.com/v21.0/oauth/access_token?${longQ}`);
  const longTok = await longRes.json();
  if (!longRes.ok || !longTok.access_token) {
    throw new Error(longTok.error?.message || 'Meta long-lived token exchange failed.');
  }
  const userToken = longTok.access_token;
  const pagesRes = await fetchFn(`https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account&access_token=${encodeURIComponent(userToken)}`);
  const pages = await pagesRes.json();
  if (!pagesRes.ok) throw new Error(pages.error?.message || 'Could not list Facebook Pages.');
  const page = (pages.data || []).find(p => p.instagram_business_account && p.instagram_business_account.id) || (pages.data || [])[0];
  if (!page) throw new Error('No Facebook Page was returned. Link Instagram to a Loso Jones Page in Meta Business Suite, then reconnect.');
  return {
    userAccessToken: userToken,
    pageId: page.id,
    pageName: page.name,
    pageAccessToken: page.access_token,
    igUserId: page.instagram_business_account ? page.instagram_business_account.id : null,
    expiresAt: expiryFromSeconds(longTok.expires_in) || new Date(Date.now() + 60 * 24 * 3600 * 1000).toISOString(),
  };
}

async function refreshMeta(config, tokens, fetchFn = fetch) {
  if (!tokens.userAccessToken) throw new Error('Meta has no user token. Reconnect it on the Setup page.');
  const longQ = new URLSearchParams({
    grant_type: 'fb_exchange_token',
    client_id: config.metaAppId,
    client_secret: config.metaAppSecret,
    fb_exchange_token: tokens.userAccessToken,
  });
  const longRes = await fetchFn(`https://graph.facebook.com/v21.0/oauth/access_token?${longQ}`);
  const longTok = await longRes.json();
  if (!longRes.ok || !longTok.access_token) {
    throw new Error(longTok.error?.message || 'Meta refresh failed.');
  }
  const userToken = longTok.access_token;
  const pagesRes = await fetchFn(`https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account&access_token=${encodeURIComponent(userToken)}`);
  const pages = await pagesRes.json();
  const page = (pages.data || []).find(p => p.id === tokens.pageId) || (pages.data || [])[0] || {};
  return {
    ...tokens,
    userAccessToken: userToken,
    pageAccessToken: page.access_token || tokens.pageAccessToken,
    pageId: page.id || tokens.pageId,
    igUserId: (page.instagram_business_account && page.instagram_business_account.id) || tokens.igUserId,
    expiresAt: expiryFromSeconds(longTok.expires_in) || tokens.expiresAt,
  };
}

async function exchangeTikTok(config, origin, code, fetchFn = fetch) {
  const urls = oauthUrls(config, origin);
  const body = new URLSearchParams({
    client_key: config.tiktokClientKey,
    client_secret: config.tiktokClientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: urls.tiktok.callback,
  });
  const res = await fetchFn(urls.tiktok.token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  const tok = data.data || data;
  if (!res.ok || !tok.access_token) {
    throw new Error(data.error_description || data.error || tok.error || 'TikTok token exchange failed.');
  }
  return {
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token,
    openId: tok.open_id,
    scope: tok.scope,
    expiresAt: expiryFromSeconds(tok.expires_in || 86400),
    refreshExpiresAt: expiryFromSeconds(tok.refresh_expires_in || 31536000),
  };
}

async function refreshTikTok(config, tokens, fetchFn = fetch) {
  if (!tokens.refreshToken) throw new Error('TikTok has no refresh token. Reconnect it on the Setup page.');
  const body = new URLSearchParams({
    client_key: config.tiktokClientKey,
    client_secret: config.tiktokClientSecret,
    grant_type: 'refresh_token',
    refresh_token: tokens.refreshToken,
  });
  const res = await fetchFn('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json();
  const tok = data.data || data;
  if (!res.ok || !tok.access_token) {
    throw new Error(data.error_description || data.error || 'TikTok refresh failed.');
  }
  return {
    ...tokens,
    accessToken: tok.access_token,
    refreshToken: tok.refresh_token || tokens.refreshToken,
    expiresAt: expiryFromSeconds(tok.expires_in || 86400),
    refreshExpiresAt: expiryFromSeconds(tok.refresh_expires_in) || tokens.refreshExpiresAt,
  };
}

async function ensureFresh(store, config, platform, fetchFn = fetch) {
  const secret = config.tokenEncryptionKey;
  const tokens = await getTokens(store, secret, platform);
  if (!tokens) return null;
  const exp = tokens.expiresAt ? new Date(tokens.expiresAt).getTime() : 0;
  const soon = Date.now() + 5 * 60 * 1000;
  if (exp && exp > soon) return tokens;
  let fresh;
  if (platform === 'google') fresh = await refreshGoogle(config, tokens, fetchFn);
  else if (platform === 'meta') fresh = await refreshMeta(config, tokens, fetchFn);
  else if (platform === 'tiktok') fresh = await refreshTikTok(config, tokens, fetchFn);
  else return tokens;
  await putTokens(store, secret, platform, fresh, fresh.expiresAt);
  return fresh;
}

module.exports = {
  missingEnv, oauthUrls, buildAuthorizeUrl, signState, readState,
  connectionStatus, getTokens, putTokens, ensureFresh,
  exchangeGoogle, exchangeMeta, exchangeTikTok,
  refreshGoogle, refreshMeta, refreshTikTok,
};
