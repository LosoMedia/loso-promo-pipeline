'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MemoryStore } = require('../lib/store');
const { ingestNewVideos, parseFeedXml } = require('../lib/watcher');
const { postAll } = require('../lib/autoPost');
const fs = require('fs');
const path = require('path');

const xml = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'feed.xml'), 'utf8');
const config = {
  dryRun: true,
  publicBaseUrl: 'https://promo.example',
  tokenEncryptionKey: 'test-key-please-change',
  tiktokDirectPost: false,
};

test('auto-post waits for a file unless forced still needs a file', async () => {
  const store = new MemoryStore();
  await ingestNewVideos(store, parseFeedXml(xml));
  const video = await store.getVideo('af3eoG6vh2A');
  const skipped = await postAll({ store, config, video, force: true, autoPost: true });
  assert.equal(skipped.skipped, true);
  assert.match(skipped.reason, /Drop the video file/);
});

test('Go posts every attached platform in DRY_RUN and leaves Spotify manual', async () => {
  const store = new MemoryStore();
  await ingestNewVideos(store, parseFeedXml(xml));
  let video = await store.getVideo('af3eoG6vh2A');
  await store.setVideoFile(video.id, { filePath: '/tmp/af3eoG6vh2A.mp4', fileName: 'smile.mp4', fileMime: 'video/mp4', fileSize: 10 });
  video = await store.getVideo(video.id);
  const off = await postAll({ store, config, video, force: false, autoPost: false });
  assert.equal(off.skipped, true);
  const out = await postAll({ store, config, video, force: true, autoPost: true });
  assert.equal(out.skipped, false);
  assert.equal(out.dryRun, true);
  assert.equal(out.results.tiktok.status, 'draft');
  assert.equal(out.results.instagram.status, 'draft');
  assert.equal(out.results.facebook.status, 'draft');
  assert.equal(out.results.spotify.status, 'manual');
  const posts = await store.getPosts(video.id);
  assert.equal(posts.find(p => p.platform === 'spotify').status, 'manual');
  assert.equal(posts.find(p => p.platform === 'tiktok').status, 'draft');
});
