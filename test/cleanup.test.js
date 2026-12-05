'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { MemoryStore } = require('../lib/store');
const {
  daysPhrase,
  retentionNote,
  retentionDisclaimer,
  eraseLogMessage,
  canErase,
  runCleanup,
} = require('../lib/cleanup');

test('disclaimer text follows the retention days and names the inactivity rule', () => {
  assert.equal(daysPhrase(3), 'three days');
  assert.equal(daysPhrase(1), 'one day');
  const note = retentionNote(3);
  assert.equal(
    note,
    'Videos downloaded from this pipeline are auto-deleted from server storage three days after download to save space.'
  );
  const full = retentionDisclaimer(3);
  assert.match(full, /three days after download to save space/);
  assert.match(full, /The timer resets if the video is used again/);
  assert.match(full, /Captions and post history are kept/);
  assert.equal(eraseLogMessage(3), 'File erased after 3 days inactive (metadata kept)');
  assert.equal(eraseLogMessage(1), 'File erased after 1 day inactive (metadata kept)');
});

test('canErase requires a prior download, a stale last access, and no pending posts', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const stale = '2026-12-04T12:00:00Z';
  const base = { id: 'v1', filePath: '/tmp/v.mp4', downloadedAt: stale, lastAccessedAt: stale };
  assert.equal(canErase({ ...base, downloadedAt: null }, [], { now, retentionDays: 3 }), false);
  assert.equal(canErase({ ...base, lastAccessedAt: '2026-12-07T12:00:00Z' }, [], { now, retentionDays: 3 }), false);
  assert.equal(canErase({ ...base, fileErasedAt: stale }, [], { now, retentionDays: 3 }), false);
  assert.equal(canErase({ ...base, filePath: null }, [], { now, retentionDays: 3 }), false);
  assert.equal(canErase(base, [{ status: 'queued' }], { now, retentionDays: 3 }), false);
  assert.equal(canErase(base, [{ status: 'in_progress' }], { now, retentionDays: 3 }), false);
  assert.equal(canErase(base, [{ status: 'draft' }, { status: 'posted' }], { now, retentionDays: 3 }), true);
});

test('runCleanup unlinks the file, keeps metadata, and skips videos with a pending post', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lpp-clean-'));
  const keepPath = path.join(dir, 'keep.mp4');
  const dropPath = path.join(dir, 'drop.mp4');
  const pendingPath = path.join(dir, 'pending.mp4');
  for (const p of [keepPath, dropPath, pendingPath]) fs.writeFileSync(p, 'mp4');
  const store = new MemoryStore();
  const now = new Date('2026-12-08T12:00:00Z');
  const stale = '2026-12-04T12:00:00Z';
  const recent = '2026-12-07T12:00:00Z';

  await store.upsertVideo({
    id: 'fresh', title: 'Fresh', filePath: keepPath, fileName: 'keep.mp4',
    captions: { tiktok: 'keep caption' },
    downloadedAt: recent, lastAccessedAt: recent,
  });
  await store.upsertVideo({
    id: 'stale', title: 'Stale', filePath: dropPath, fileName: 'drop.mp4',
    captions: { tiktok: 'drop caption' },
    downloadedAt: stale, lastAccessedAt: stale,
  });
  await store.upsertVideo({
    id: 'busy', title: 'Busy', filePath: pendingPath, fileName: 'pending.mp4',
    captions: { tiktok: 'busy caption' },
    downloadedAt: stale, lastAccessedAt: stale,
  });
  await store.upsertPost({ youtubeId: 'busy', platform: 'tiktok', status: 'queued' });
  await store.upsertPost({ youtubeId: 'stale', platform: 'tiktok', status: 'draft' });

  const erased = await runCleanup(store, { now, retentionDays: 3 });
  assert.equal(erased.length, 1);
  assert.equal(erased[0].id, 'stale');
  assert.equal(fs.existsSync(dropPath), false);
  assert.equal(fs.existsSync(keepPath), true);
  assert.equal(fs.existsSync(pendingPath), true);

  const staleVideo = await store.getVideo('stale');
  assert.ok(staleVideo.fileErasedAt);
  assert.equal(staleVideo.filePath, null);
  assert.equal(staleVideo.mediaToken, null);
  assert.equal(staleVideo.captions.tiktok, 'drop caption');
  assert.equal((await store.getPosts('stale'))[0].status, 'draft');
  const logs = await store.listLogs();
  assert.ok(logs.some(l => /File erased after 3 days inactive \(metadata kept\)/.test(l.message)));
});
