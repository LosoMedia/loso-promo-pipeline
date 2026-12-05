'use strict';

const fs = require('fs');

const PENDING_STATUSES = new Set(['queued', 'in_progress', 'posting']);

function daysPhrase(days) {
  const n = Number(days) || 3;
  const words = {
    1: 'one day',
    2: 'two days',
    3: 'three days',
    4: 'four days',
    5: 'five days',
    6: 'six days',
    7: 'seven days',
  };
  if (n === 1) return words[1];
  return words[n] || `${n} days`;
}

function retentionNote(days) {
  return `Videos downloaded from this pipeline are auto-deleted from server storage ${daysPhrase(days)} after download to save space.`;
}

function retentionDisclaimer(days) {
  return `${retentionNote(days)} The timer resets if the video is used again. Captions and post history are kept.`;
}

function eraseLogMessage(days) {
  const n = Number(days) || 3;
  return `File erased after ${n} day${n === 1 ? '' : 's'} inactive (metadata kept)`;
}

const FILE_GONE_MESSAGE = 'This video file was erased from server storage after inactivity. Captions and post history are kept. Re-attach the file on the dashboard if you need it again.';

function hasPendingPosts(posts) {
  return (posts || []).some(p => PENDING_STATUSES.has(p.status));
}

function canErase(video, posts, { now = new Date(), retentionDays = 3 } = {}) {
  if (!video || video.fileErasedAt) return false;
  if (!video.filePath) return false;
  if (!video.downloadedAt) return false;
  const last = video.lastAccessedAt || video.downloadedAt;
  const lastMs = new Date(last).getTime();
  if (!Number.isFinite(lastMs)) return false;
  const cutoff = new Date(now).getTime() - Number(retentionDays) * 24 * 60 * 60 * 1000;
  if (lastMs > cutoff) return false;
  if (hasPendingPosts(posts)) return false;
  return true;
}

async function runCleanup(store, { now = new Date(), retentionDays = 3, fsModule = fs } = {}) {
  const erased = [];
  const videos = await store.listVideos();
  for (const video of videos) {
    const posts = await store.getPosts(video.id);
    if (!canErase(video, posts, { now, retentionDays })) continue;
    if (video.filePath) {
      try {
        if (fsModule.existsSync(video.filePath)) fsModule.unlinkSync(video.filePath);
      } catch (err) {
        console.error(`cleanup could not unlink ${video.filePath}:`, err.message);
      }
    }
    const updated = await store.eraseStoredFile(video.id, now);
    await store.addLog({
      youtubeId: video.id,
      level: 'info',
      message: eraseLogMessage(retentionDays),
    });
    erased.push(updated);
  }
  return erased;
}

function startCleanupJob(store, config, { intervalMs = 60 * 60 * 1000 } = {}) {
  const tick = () => runCleanup(store, { retentionDays: config.fileRetentionDays }).catch(err => {
    console.error('cleanup failed:', err.message);
  });
  tick();
  const timer = setInterval(tick, intervalMs);
  if (timer.unref) timer.unref();
  return { stop() { clearInterval(timer); } };
}

module.exports = {
  PENDING_STATUSES,
  daysPhrase,
  retentionNote,
  retentionDisclaimer,
  eraseLogMessage,
  FILE_GONE_MESSAGE,
  hasPendingPosts,
  canErase,
  runCleanup,
  startCleanupJob,
};
