'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generatePack } = require('../lib/captions');
const { postTikTok, DIRECT_POST_UI_REQUIRED_URL } = require('../lib/adapters/tiktok');
const { postInstagram, postFacebook } = require('../lib/adapters/meta');
const { postSpotify } = require('../lib/adapters/spotify');

const video = {
  id: 'af3eoG6vh2A',
  title: 'Underneath This Smile - Loso Jones',
  mediaToken: 'tok',
  filePath: '/tmp/af3eoG6vh2A.mp4',
};
const captions = generatePack({ ...video, link: 'https://www.youtube.com/shorts/af3eoG6vh2A', description: 'Behind every smile is a story people never see.' });
const config = { dryRun: true, publicBaseUrl: 'https://promo.example', tiktokDirectPost: false };

test('DRY_RUN adapters log a payload and never call fetch', async () => {
  let liveCalls = 0;
  const orig = global.fetch;
  global.fetch = async () => { liveCalls += 1; throw new Error('network should not run in dry run'); };
  const logs = [];
  const log = async (e) => logs.push(e);
  try {
    const tiktok = await postTikTok({ video, captions, tokens: { accessToken: 'x' }, config, log });
    const ig = await postInstagram({ video, captions, tokens: { pageAccessToken: 'x', igUserId: '1' }, config, log });
    const fb = await postFacebook({ video, captions, tokens: { pageAccessToken: 'x', pageId: '2' }, config, log });
    const sp = await postSpotify({ captions, log });
    assert.equal(tiktok.status, 'draft');
    assert.equal(tiktok.result.dryRun, true);
    assert.equal(tiktok.result.mode, 'inbox');
    assert.equal(ig.status, 'draft');
    assert.equal(fb.status, 'draft');
    assert.equal(sp.status, 'manual');
    assert.equal(liveCalls, 0);
    assert.ok(logs.some(l => /DRY_RUN: would send TikTok inbox draft/.test(l.message)));
  } finally {
    global.fetch = orig;
  }
});

test('automatic Direct Post is refused and inbox draft is used instead', async () => {
  const logs = [];
  const out = await postTikTok({
    video, captions, tokens: { accessToken: 'x' },
    config: { ...config, tiktokDirectPost: true },
    log: async (e) => logs.push(e),
  });
  assert.equal(out.result.mode, 'inbox');
  assert.ok(logs.some(l => l.message.includes(DIRECT_POST_UI_REQUIRED_URL)));
  assert.match(logs[0].message, /not used for automatic posting/);
});
