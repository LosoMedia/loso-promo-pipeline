'use strict';

// Inbox draft (scope video.upload) is the automatic path.
// Direct Post (video.publish) requires a per-post confirmation UI under TikTok's
// Content Sharing Guidelines, so unattended Direct Post is refused.
// https://developers.tiktok.com/docs/en/content-sharing-guidelines
// https://developers.tiktok.com/docs/en/content-posting-api-get-started-upload-content

const DIRECT_POST_UI_REQUIRED_URL = 'https://developers.tiktok.com/docs/en/content-sharing-guidelines';
const INBOX_DOCS_URL = 'https://developers.tiktok.com/docs/en/content-posting-api-get-started-upload-content';

function publicVideoUrl(video, config) {
  if (video.overrideFileUrl) return video.overrideFileUrl;
  if (!config.publicBaseUrl || !video.mediaToken) return null;
  return `${config.publicBaseUrl}/media/${video.mediaToken}`;
}

async function postTikTok({ video, captions, tokens, config, log }) {
  const caption = captions.tiktok;
  const videoUrl = publicVideoUrl(video, config);
  if (config.tiktokDirectPost) {
    const message = `TikTok Direct Post is not used for automatic posting. TikTok's Content Sharing Guidelines require a confirmation UI (creator info, a privacy level the user picks with no default, and commercial-content toggles) before every Direct Post. See ${DIRECT_POST_UI_REQUIRED_URL}. Falling back to an inbox draft (video.upload).`;
    if (log) await log({ platform: 'tiktok', level: 'warn', message });
  }
  const payload = {
    endpoint: 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
    scope: 'video.upload',
    source_info: videoUrl
      ? { source: 'PULL_FROM_URL', video_url: videoUrl }
      : { source: 'FILE_UPLOAD', filePath: video.filePath },
    caption,
    note: `Inbox draft. The creator finishes the post in TikTok. ${INBOX_DOCS_URL}`,
    connected: !!(tokens && tokens.accessToken),
  };
  if (config.dryRun) {
    if (log) await log({ platform: 'tiktok', level: 'info', message: 'DRY_RUN: would send TikTok inbox draft', detail: payload });
    return { status: 'draft', result: { dryRun: true, mode: 'inbox', payload } };
  }
  if (!tokens || !tokens.accessToken) {
    return { status: 'failed', error: 'TikTok is not connected. Attach it on the Setup page.' };
  }
  if (!videoUrl && !video.filePath) {
    return { status: 'failed', error: 'No video file URL. Drop the file on the dashboard first.' };
  }
  // Live posting is implemented but not used while DRY_RUN is the default.
  const res = await fetch(payload.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${tokens.accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({ source_info: payload.source_info }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || (body.error && body.error.code && body.error.code !== 'ok')) {
    const err = (body.error && body.error.message) || `TikTok inbox init failed: ${res.status}`;
    return { status: 'failed', error: err, result: body };
  }
  return { status: 'draft', result: { mode: 'inbox', body } };
}

module.exports = { postTikTok, publicVideoUrl, DIRECT_POST_UI_REQUIRED_URL, INBOX_DOCS_URL };
