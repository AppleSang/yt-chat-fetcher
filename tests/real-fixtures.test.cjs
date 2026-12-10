'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const detector = require('../live-detector.js');

function fixture(name) {
  const file = path.join(os.tmpdir(), name);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

function skipUnless(name) {
  return { skip: fixture(name) === null };
}

test('real Lofi /live watch page detects the current live stream', skipUnless('yt-live-lofi.html'), () => {
  const result = detector.detectFromHtml(fixture('yt-live-lofi.html'), { channel: 'LofiGirl' });

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, '4t4AQ15yj1M');
  assert.equal(result.viewerCount, 6437);
  assert.match(result.title, /christmas lofi radio/i);
  assert.equal(result.streams.length, 1);
});

test('real proxy watch page uses ytInitialData when the player response is stripped', skipUnless('yt-live-proxy.html'), () => {
  const result = detector.detectFromHtml(fixture('yt-live-proxy.html'), { channel: 'LofiGirl' });

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, '4t4AQ15yj1M');
  assert.equal(result.viewerCount, 6437);
  assert.equal(result.streams.length, 1);
});

test('real channel /live page with only past streams is not live', skipUnless('yt-live-direct.html'), () => {
  const result = detector.detectFromHtml(fixture('yt-live-direct.html'), { channel: 'sangtraan' });

  assert.equal(result.isLive, false);
  assert.deepEqual(result.streams, []);
});

test('real ended livestream is not reported as live', skipUnless('yt-ended-direct.html'), () => {
  const result = detector.detectFromHtml(fixture('yt-ended-direct.html'));

  assert.equal(result.isLive, false);
  assert.deepEqual(result.streams, []);
});

test('real normal video is not reported as live', skipUnless('yt-normal-direct.html'), () => {
  const result = detector.detectFromHtml(fixture('yt-normal-direct.html'));

  assert.equal(result.isLive, false);
  assert.deepEqual(result.streams, []);
});

test('real channel /streams tab returns multiple unique live streams', skipUnless('yt-streams-lofi.html'), () => {
  const result = detector.detectFromHtml(fixture('yt-streams-lofi.html'), { channel: 'LofiGirl' });
  const ids = result.streams.map((stream) => stream.videoId);

  assert.equal(result.isLive, true);
  assert.ok(result.streams.length >= 12, `expected multiple streams, got ${result.streams.length}`);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.includes('4t4AQ15yj1M'));
  assert.ok(result.streams.every((stream) => /^[A-Za-z0-9_-]{11}$/.test(stream.videoId)));
});

test('real channel /streams tab exposes the newest stream for the retry fallback', skipUnless('yt-streams-lofi.html'), () => {
  const result = detector.detectLatestStreamFromHtml(fixture('yt-streams-lofi.html'), { channel: 'LofiGirl' });

  assert.equal(result.videoId, '4t4AQ15yj1M');
  assert.match(result.title, /christmas lofi radio/i);
  assert.equal(result.url, 'https://www.youtube.com/watch?v=4t4AQ15yj1M');
  assert.equal(result.channel, 'Lofi Girl');
});
