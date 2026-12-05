'use strict';

async function postSpotify({ captions, log }) {
  if (log) await log({ platform: 'spotify', level: 'info', message: 'Spotify stays manual. Checklist written into the promo pack.' });
  return { status: 'manual', result: { checklist: captions.spotify } };
}

module.exports = { postSpotify };
