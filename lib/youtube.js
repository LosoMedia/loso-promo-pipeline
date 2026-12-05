'use strict';

// Optional YouTube Data API enrichment (OAuth scope youtube.readonly).
// The RSS watcher does not need this. https://developers.google.com/youtube/v3/docs/videos/list

async function enrichVideo(video, tokens, fetchFn = fetch) {
  if (!tokens || !tokens.accessToken) return video;
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.searchParams.set('part', 'snippet,contentDetails,statistics');
  url.searchParams.set('id', video.id);
  const res = await fetchFn(url, { headers: { Authorization: `Bearer ${tokens.accessToken}` } });
  const data = await res.json();
  const item = data.items && data.items[0];
  if (!res.ok || !item) return video;
  const snippet = item.snippet || {};
  return {
    ...video,
    title: snippet.title || video.title,
    description: snippet.description || video.description,
    publishedAt: snippet.publishedAt || video.publishedAt,
    tags: snippet.tags || [],
    duration: item.contentDetails && item.contentDetails.duration,
    viewCount: item.statistics && item.statistics.viewCount,
  };
}

module.exports = { enrichVideo };
