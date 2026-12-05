'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parseFeedXml, ingestNewVideos, pollOnce } = require('../lib/watcher');
const { MemoryStore } = require('../lib/store');

const xml = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'feed.xml'), 'utf8');

test('parses the YouTube RSS fixture', () => {
  const videos = parseFeedXml(xml);
  assert.equal(videos.length, 2);
  assert.equal(videos[0].id, 'af3eoG6vh2A');
  assert.equal(videos[0].isShort, true);
  assert.equal(videos[1].id, 'zx8puh3hUXY');
  assert.ok(videos[0].description.includes('Behind every smile'));
});

test('ingest writes captions and queued posts only for new videos', async () => {
  const store = new MemoryStore();
  const first = await ingestNewVideos(store, parseFeedXml(xml));
  assert.equal(first.length, 2);
  const v = await store.getVideo('af3eoG6vh2A');
  assert.ok(v.captions.tiktok);
  const posts = await store.getPosts('af3eoG6vh2A');
  assert.equal(posts.find(p => p.platform === 'spotify').status, 'manual');
  assert.equal(posts.find(p => p.platform === 'tiktok').status, 'queued');
  const second = await ingestNewVideos(store, parseFeedXml(xml));
  assert.equal(second.length, 0);
  assert.equal((await store.listVideos()).length, 2);
});

test('pollOnce uses the injected feed fetch', async () => {
  const store = new MemoryStore();
  const fetchFn = async () => ({ ok: true, text: async () => xml });
  const result = await pollOnce({ store, feedUrl: 'https://example.test/feed', fetchFn });
  assert.equal(result.feedCount, 2);
  assert.equal(result.newCount, 2);
});
