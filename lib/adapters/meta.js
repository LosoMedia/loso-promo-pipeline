'use strict';

// Instagram Reels and Facebook Page videos through one Meta login.
// https://developers.facebook.com/documentation/instagram-platform/content-publishing
// https://developers.facebook.com/docs/graph-api/reference/page/videos/

function publicVideoUrl(video, config) {
  if (video.overrideFileUrl) return video.overrideFileUrl;
  if (!config.publicBaseUrl || !video.mediaToken) return null;
  return `${config.publicBaseUrl}/media/${video.mediaToken}`;
}

async function postInstagram({ video, captions, tokens, config, log }) {
  const videoUrl = publicVideoUrl(video, config);
  const payload = {
    endpoint: `/{ig-user-id}/media`,
    params: { media_type: 'REELS', video_url: videoUrl, caption: captions.instagram },
    then: 'POST /{ig-user-id}/media_publish?creation_id=...',
    connected: !!(tokens && tokens.pageAccessToken && tokens.igUserId),
  };
  if (config.dryRun) {
    if (log) await log({ platform: 'instagram', level: 'info', message: 'DRY_RUN: would publish Instagram Reel', detail: payload });
    return { status: 'draft', result: { dryRun: true, payload } };
  }
  if (!tokens || !tokens.pageAccessToken || !tokens.igUserId) {
    return { status: 'failed', error: 'Instagram is not connected. Attach Meta on the Setup page.' };
  }
  if (!videoUrl) return { status: 'failed', error: 'No public video URL. Drop the file on the dashboard first.' };
  const create = await fetch(`https://graph.facebook.com/v21.0/${tokens.igUserId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ media_type: 'REELS', video_url: videoUrl, caption: captions.instagram, access_token: tokens.pageAccessToken }),
  });
  const created = await create.json().catch(() => ({}));
  if (!create.ok || !created.id) {
    return { status: 'failed', error: created.error?.message || `Instagram container failed: ${create.status}`, result: created };
  }
  const publish = await fetch(`https://graph.facebook.com/v21.0/${tokens.igUserId}/media_publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ creation_id: created.id, access_token: tokens.pageAccessToken }),
  });
  const published = await publish.json().catch(() => ({}));
  if (!publish.ok) {
    return { status: 'failed', error: published.error?.message || `Instagram publish failed: ${publish.status}`, result: published };
  }
  return { status: 'posted', result: published };
}

async function postFacebook({ video, captions, tokens, config, log }) {
  const videoUrl = publicVideoUrl(video, config);
  const payload = {
    endpoint: `/{page-id}/videos`,
    params: { file_url: videoUrl, description: captions.facebook, title: captions.song || video.title },
    connected: !!(tokens && tokens.pageAccessToken && tokens.pageId),
  };
  if (config.dryRun) {
    if (log) await log({ platform: 'facebook', level: 'info', message: 'DRY_RUN: would publish Facebook Page video', detail: payload });
    return { status: 'draft', result: { dryRun: true, payload } };
  }
  if (!tokens || !tokens.pageAccessToken || !tokens.pageId) {
    return { status: 'failed', error: 'Facebook Page is not connected. Attach Meta on the Setup page.' };
  }
  if (!videoUrl) return { status: 'failed', error: 'No public video URL. Drop the file on the dashboard first.' };
  const res = await fetch(`https://graph.facebook.com/v21.0/${tokens.pageId}/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      file_url: videoUrl,
      description: captions.facebook,
      title: captions.song || video.title,
      access_token: tokens.pageAccessToken,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) return { status: 'failed', error: body.error?.message || `Facebook video failed: ${res.status}`, result: body };
  return { status: 'posted', result: body };
}

module.exports = { postInstagram, postFacebook, publicVideoUrl };
