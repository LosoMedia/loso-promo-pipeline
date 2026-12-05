'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { encryptJson, decryptJson } = require('../lib/crypto');
const { buildAuthorizeUrl, signState, readState, oauthUrls, exchangeMeta } = require('../lib/tokens');
const { loadConfig } = require('../lib/config');

test('token payloads round-trip through encryption', () => {
  const secret = 'unit-test-secret';
  const blob = encryptJson({ refreshToken: 'abc' }, secret);
  assert.notEqual(blob, 'abc');
  assert.deepEqual(decryptJson(blob, secret), { refreshToken: 'abc' });
});

test('OAuth authorize URLs use env var values and named callbacks', () => {
  const config = loadConfig({
    PUBLIC_BASE_URL: 'https://promo.example',
    GOOGLE_CLIENT_ID: 'g-id',
    GOOGLE_CLIENT_SECRET: 'g-secret',
    META_APP_ID: 'm-id',
    META_APP_SECRET: 'm-secret',
    TIKTOK_CLIENT_KEY: 't-key',
    TIKTOK_CLIENT_SECRET: 't-secret',
  });
  const urls = oauthUrls(config, 'https://promo.example');
  assert.deepEqual(urls.meta.scopes, [
    'instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_manage_posts', 'pages_read_engagement',
  ]);
  const google = buildAuthorizeUrl('google', config, { origin: 'https://promo.example', state: 'st' });
  assert.match(google, /client_id=g-id/);
  assert.match(google, /youtube\.readonly/);
  const meta = buildAuthorizeUrl('meta', config, { origin: 'https://promo.example', state: 'st' });
  assert.match(meta, /instagram_content_publish/);
  assert.match(meta, /pages_manage_posts/);
});

test('buildAuthorizeUrl names the missing env vars when keys are absent', () => {
  try {
    buildAuthorizeUrl('tiktok', loadConfig({}), { origin: 'https://x', state: 's' });
    assert.fail('should throw');
  } catch (err) {
    assert.equal(err.code, 'MISSING_ENV');
    assert.ok(err.env.includes('TIKTOK_CLIENT_KEY'));
    assert.ok(err.message.includes('TIKTOK_CLIENT_SECRET'));
  }
});

test('signed OAuth state rejects tampering', () => {
  const tok = signState('sec', { platform: 'meta' });
  assert.equal(readState('sec', tok).platform, 'meta');
  assert.equal(readState('sec', tok + 'x'), null);
  assert.equal(readState('other', tok), null);
});

test('Meta exchange turns a short-lived code into a Page token and IG user id', async () => {
  const config = loadConfig({
    PUBLIC_BASE_URL: 'https://promo.example',
    META_APP_ID: 'm-id',
    META_APP_SECRET: 'm-secret',
  });
  const calls = [];
  const fetchFn = async (url) => {
    calls.push(String(url));
    if (String(url).includes('fb_exchange_token')) {
      return { ok: true, json: async () => ({ access_token: 'LONG', expires_in: 5184000 }) };
    }
    if (String(url).includes('/me/accounts')) {
      return { ok: true, json: async () => ({ data: [{ id: 'page1', name: 'Loso Jones', access_token: 'PAGE', instagram_business_account: { id: 'ig1' } }] }) };
    }
    return { ok: true, json: async () => ({ access_token: 'SHORT', expires_in: 3600 }) };
  };
  const out = await exchangeMeta(config, 'https://promo.example', 'code-1', fetchFn);
  assert.equal(out.userAccessToken, 'LONG');
  assert.equal(out.pageAccessToken, 'PAGE');
  assert.equal(out.pageId, 'page1');
  assert.equal(out.igUserId, 'ig1');
  assert.ok(calls.some(u => u.includes('fb_exchange_token')));
});
