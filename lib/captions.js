'use strict';

const { ARTIST, SPOTIFY_URL, TIKTOK_HANDLE } = require('./config');

const DEFAULT_TAGS = ['#LosoJones', '#NewMusic', '#IndependentArtist'];
const LOW_PRIORITY = new Set([
  '#shorts', '#youtube', '#youtubemusic', '#supportindependentartists',
  '#thenetwork', '#loudmanlive', '#musicvideo',
]);

function songName(title) {
  let name = String(title || '').trim();
  name = name.replace(new RegExp(`\\s*[-|–—]\\s*${escapeReg(ARTIST)}\\s*$`, 'i'), '');
  name = name.replace(new RegExp(`\\s+${escapeReg(ARTIST)}\\s*$`, 'i'), '');
  name = name.replace(/(?:\s+#\w+)+$/, '').trim();
  name = name.replace(/^[\W_]+/, '').replace(/\s{2,}/g, ' ').trim();
  return name || String(title || '').trim();
}

function escapeReg(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hashtagFromWords(text) {
  const words = String(text || '').match(/[A-Za-z0-9]+/g) || [];
  if (!words.length || words.join('').length > 28) return null;
  const tag = '#' + words.map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join('');
  return tag.length >= 3 ? tag : null;
}

function tagsFromDescription(description) {
  const seen = new Set();
  const tags = [];
  const re = /#([A-Za-z0-9_]+)/g;
  let m;
  const text = description || '';
  while ((m = re.exec(text))) {
    const tag = '#' + m[1];
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
  }
  return tags;
}

function pickHashtags(title, description, count = 5) {
  count = Math.max(3, Math.min(5, count));
  const picked = [];
  const seen = new Set();
  const add = (tag) => {
    if (!tag) return false;
    if (!tag.startsWith('#')) tag = '#' + tag;
    const key = tag.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    picked.push(tag);
    return true;
  };
  add('#LosoJones');
  add(hashtagFromWords(songName(title)));
  const descTags = tagsFromDescription(description);
  const primary = descTags.filter(t => !LOW_PRIORITY.has(t.toLowerCase()) && t.toLowerCase() !== '#losojones');
  const secondary = descTags.filter(t => LOW_PRIORITY.has(t.toLowerCase()));
  for (const tag of [...primary, ...DEFAULT_TAGS.slice(1), ...secondary]) {
    if (picked.length >= count) break;
    add(tag);
  }
  for (const tag of ['#NewMusic', '#IndependentArtist', '#Music']) {
    if (picked.length >= 3) break;
    add(tag);
  }
  return picked.slice(0, count);
}

function cleanText(text) {
  return String(text || '')
    .replace(/[*_`]+/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"');
}

function hookFromDescription(title, description, maxLen = 180) {
  const name = songName(title);
  const lines = [];
  for (const raw of cleanText(description).split(/\r?\n/)) {
    let line = raw.replace(/https?:\/\/\S+/gi, '').trim();
    if (!line) continue;
    const low = line.toLowerCase();
    if (line.startsWith('#') || /^(?:#\w+\s*)+$/.test(line)) continue;
    if (/^[\W_]+$/.test(line)) continue;
    if (low === name.toLowerCase() || low === String(title).toLowerCase() || low === ARTIST.toLowerCase()) continue;
    if (low.startsWith(name.toLowerCase() + ' |') || low.startsWith(name.toLowerCase() + ' –')) continue;
    if (low.includes('loso jones') && line.length < 40) continue;
    const cta = ['make sure to', 'subscribe', 'follow loso', 'shout-out', 'shout out', "if you're rocking", 'huge shout'];
    if (cta.some(n => low.includes(n)) && line.length < 80 && !line.endsWith('.')) continue;
    lines.push(line);
  }
  for (const line of lines) {
    if (/^[🎧👑🔥]/.test(line)) continue;
    if (line.length < 28) continue;
    let sentence = line.split(/(?<=[.!?])\s+/, 1)[0].trim().replace(/^"|"$/g, '');
    if (sentence.length >= 24) {
      if (sentence.length > maxLen) sentence = sentence.slice(0, maxLen - 1).replace(/\s+\S*$/, '') + '…';
      return sentence;
    }
  }
  if (lines[0]) {
    let fallback = lines[0].replace(/^"|"$/g, '');
    if (fallback.length > maxLen) fallback = fallback.slice(0, maxLen - 1).replace(/\s+\S*$/, '') + '…';
    return fallback;
  }
  return `New from ${ARTIST}: ${name}.`;
}

function fitTikTok(hook, name, tags, limit = 150) {
  const tagStr = tags.join(' ');
  const candidates = [
    `${hook} New from ${ARTIST}: ${name}. ${tagStr}`,
    `${hook} — ${name} by ${ARTIST}. ${tagStr}`,
    `${hook} ${tagStr}`,
    `${name} by ${ARTIST}. ${tagStr}`,
  ];
  for (const text of candidates) if (text.length <= limit) return text;
  const frames = [
    ` New from ${ARTIST}: ${name}. ${tagStr}`,
    ` — ${name}. ${tagStr}`,
    ` ${tagStr}`,
  ];
  for (const suffix of frames) {
    const budget = limit - suffix.length;
    if (budget < 20) continue;
    let trimmed = hook;
    if (trimmed.length > budget) trimmed = trimmed.slice(0, budget).replace(/\s+\S*$/, '').replace(/[.,;:]+$/, '') + '…';
    const text = `${trimmed}${suffix}`;
    if (text.length <= limit) return text;
  }
  const compact = `${name} — ${ARTIST} ${tagStr}`;
  if (compact.length <= limit) return compact;
  return `${ARTIST} ${tagStr}`.slice(0, limit).trim();
}

function generatePack(video) {
  const title = video.title || '';
  const name = songName(title);
  const link = video.link || video.youtubeUrl || (video.id ? `https://www.youtube.com/watch?v=${video.id}` : '');
  const description = video.description || '';
  const isShort = /\/shorts\//.test(link);
  const tags = pickHashtags(title, description, 5);
  const hook = hookFromDescription(title, description);
  const tiktok = fitTikTok(hook, name, tags, 150);
  if (tiktok.length > 150) throw new Error(`TikTok caption is ${tiktok.length} characters`);
  if (tags.length < 3 || tags.length > 5) throw new Error('Need 3 to 5 hashtags');
  const igTags = tags.join(' ');
  const ytKind = isShort ? 'Short' : 'video';
  const youtube = `${hook}\n\nNew ${ytKind} from ${ARTIST}: ${name}.\nWatch: ${link}\nSpotify: ${SPOTIFY_URL}\n\n${igTags}`;
  const instagram = `${hook}\n\n${name} is out now from ${ARTIST}. Watch the ${ytKind.toLowerCase()} and stream it everywhere.\n\nWatch: ${link}\nSpotify: ${SPOTIFY_URL}\nTikTok: ${TIKTOK_HANDLE}\n\n${igTags}`;
  const facebook = `${hook}\n\n${ARTIST} just dropped ${name}. Hit play, share it with someone who needs it, and catch the ${ytKind.toLowerCase()} here:\n${link}\n\nStream on Spotify: ${SPOTIFY_URL}`;
  let x = `${hook} New from ${ARTIST}: ${name}. Watch: ${link} ${tags[0]} ${tags[1] || '#NewMusic'}`;
  if (x.length > 280) x = `${name} by ${ARTIST} is out now. Watch: ${link} ${tags[0]}`.slice(0, 280);
  const instagramX = `${hook}\n\nNew from ${ARTIST}: ${name}.\n${link}\n\n${igTags}`;
  const spotify = [
    'Manual step in Spotify for Artists (there is no public API for this):',
    `- Canvas: if this promotes a track, log in at https://artists.spotify.com/ as Admin or Editor, open the track, and add a 3–8 second vertical loop (you must be the first main artist).`,
    `- New Clips uploads were discontinued on June 17, 2026. Existing Clips stay live.`,
    `- Countdown videos (under 30 seconds, vertical, with audio) can still be added on an eligible Countdown Page for a new album or EP if you have at least 3,000 monthly active listeners. Singles are not eligible.`,
    `- Full-length official videos are rolling out gradually in Spotify for Artists.`,
    `- Artist page: ${SPOTIFY_URL}`,
    `- Promo hook: ${hook}`,
  ].join('\n');
  return {
    artist: ARTIST,
    song: name,
    videoId: video.id,
    link,
    isShort,
    hashtags: tags,
    hook,
    tiktok,
    tiktokLength: tiktok.length,
    youtube,
    instagram,
    facebook,
    instagramX,
    x,
    spotify,
  };
}

module.exports = {
  songName, pickHashtags, hookFromDescription, fitTikTok, generatePack, ARTIST,
};
