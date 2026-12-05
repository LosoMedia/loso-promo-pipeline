'use strict';

const { generatePack } = require('./captions');
const { postTikTok } = require('./adapters/tiktok');
const { postInstagram, postFacebook } = require('./adapters/meta');
const { postSpotify } = require('./adapters/spotify');
const { ensureFresh } = require('./tokens');

function hasFile(video) {
  if (!video) return false;
  if (video.overrideFileUrl || (video.captions && video.captions.overrideFileUrl)) return true;
  if (video.fileErasedAt) return false;
  return !!video.filePath;
}

async function postAll({ store, config, video, force = false, fetchFn = fetch, autoPost }) {
  const enabled = force || autoPost;
  if (!enabled) {
    return { skipped: true, reason: 'AUTO_POST is off. Use the Go button to post this video.' };
  }
  if (!hasFile(video)) {
    return { skipped: true, reason: 'Drop the video file on the dashboard first. YouTube does not give the file through its API.' };
  }
  let captions = video.captions;
  if (!captions) {
    captions = generatePack({ id: video.id, title: video.title, description: video.description, link: video.youtubeUrl });
    await store.upsertVideo({ ...video, captions });
  }
  const log = (entry) => store.addLog({ youtubeId: video.id, ...entry });

  const tiktokTokens = await ensureFresh(store, config, 'tiktok', fetchFn).catch(async (err) => {
    await log({ platform: 'tiktok', level: 'warn', message: `TikTok token refresh: ${err.message}` });
    return null;
  });
  const metaTokens = await ensureFresh(store, config, 'meta', fetchFn).catch(async (err) => {
    await log({ platform: 'meta', level: 'warn', message: `Meta token refresh: ${err.message}` });
    return null;
  });

  const results = {};
  const run = async (platform, fn) => {
    try {
      const out = await fn();
      await store.upsertPost({
        youtubeId: video.id,
        platform,
        status: out.status,
        caption: captions[platform] || '',
        result: out.result || null,
        error: out.error || null,
      });
      await log({
        platform,
        level: out.status === 'failed' ? 'error' : 'info',
        message: out.error || `${platform} status: ${out.status}${config.dryRun ? ' (DRY_RUN)' : ''}`,
        detail: out.result || null,
      });
      results[platform] = out;
    } catch (err) {
      await store.upsertPost({ youtubeId: video.id, platform, status: 'failed', error: err.message });
      await log({ platform, level: 'error', message: err.message });
      results[platform] = { status: 'failed', error: err.message };
    }
  };

  await run('tiktok', () => postTikTok({ video, captions, tokens: tiktokTokens, config, log }));
  await run('instagram', () => postInstagram({ video, captions, tokens: metaTokens, config, log }));
  await run('facebook', () => postFacebook({ video, captions, tokens: metaTokens, config, log }));
  await run('spotify', () => postSpotify({ captions, log }));

  return { skipped: false, dryRun: !!config.dryRun, results };
}

module.exports = { postAll, hasFile };
