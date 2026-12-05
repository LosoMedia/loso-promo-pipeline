'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generatePack, songName, pickHashtags } = require('../lib/captions');

const video = {
  id: 'af3eoG6vh2A',
  title: 'Underneath This Smile - Loso Jones',
  description: 'Behind every smile is a story people never see. A dark look at bottled-up anger.\n\n#LosoJones #UnderneathThisSmile #KingEmo #EmoRap #NewMusic',
  link: 'https://www.youtube.com/shorts/af3eoG6vh2A',
};

test('song name strips the artist suffix and keeps Loso Jones spelling elsewhere', () => {
  assert.equal(songName(video.title), 'Underneath This Smile');
  const pack = generatePack(video);
  assert.equal(pack.artist, 'Loso Jones');
  assert.match(pack.instagram, /Loso Jones/);
  assert.doesNotMatch(JSON.stringify(pack), /Luso|Lusso|Looso/);
});

test('TikTok caption stays under 150 characters with 3 to 5 hashtags', () => {
  const pack = generatePack(video);
  assert.ok(pack.tiktok.length <= 150, pack.tiktok);
  assert.ok(pack.hashtags.length >= 3 && pack.hashtags.length <= 5);
  assert.ok(pack.hashtags.includes('#LosoJones'));
  assert.ok(pack.tiktok.includes('#'));
});

test('pack includes Instagram, Facebook, YouTube, X and a Spotify checklist', () => {
  const pack = generatePack(video);
  for (const key of ['tiktok', 'instagram', 'facebook', 'youtube', 'x', 'spotify']) {
    assert.ok(pack[key] && pack[key].length > 20, key);
  }
  assert.match(pack.spotify, /artists\.spotify\.com/);
  assert.match(pack.instagram, /af3eoG6vh2A/);
  assert.match(pack.facebook, /Loso Jones just dropped/);
});

test('hashtag picker always includes #LosoJones and prefers the song tag', () => {
  const tags = pickHashtags(video.title, video.description, 5);
  assert.equal(tags[0], '#LosoJones');
  assert.ok(tags.includes('#UnderneathThisSmile'));
});
