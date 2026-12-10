'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const detector = require('../live-detector.js');

/* ------------------------------------------------------------------ */
/* Fixture helpers                                                     */
/* ------------------------------------------------------------------ */

function htmlWithData(data, options = {}) {
  const marker = options.marker || 'var ytInitialData';
  const scripts = [`<script>${marker} = ${JSON.stringify(data)};</script>`];
  if (options.player !== undefined) {
    scripts.push(`<script>var ytInitialPlayerResponse = ${JSON.stringify(options.player)};</script>`);
  }
  return `<!doctype html><html><head><title>YouTube</title></head><body>${scripts.join('\n')}</body></html>`;
}

function playerResponse({ id, title = 'Live now', isLive = false, isLiveContent = false, liveNow = false }) {
  return {
    videoDetails: {
      videoId: id,
      title,
      isLive,
      isLiveContent,
      viewCount: '999999'
    },
    microformat: {
      playerMicroformatRenderer: {
        liveBroadcastDetails: { isLiveNow: liveNow }
      }
    },
    playabilityStatus: { status: 'OK' }
  };
}

function liveBadge({ text = 'LIVE', style = 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE', icon = 'LIVE', targetId, extra = {} } = {}) {
  return {
    thumbnailBadgeViewModel: {
      text,
      badgeStyle: style,
      icon: { sources: [{ clientResource: { imageName: icon } }] },
      ...(targetId ? { animationActivationTargetId: targetId } : {}),
      ...extra
    }
  };
}

function defaultBadge(text = '12:34') {
  return liveBadge({
    text,
    style: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
    icon: 'MUSIC'
  });
}

function lockup({
  id,
  title = 'A live stream',
  viewer = '348 watching',
  isLive = true,
  badgeText = 'LIVE',
  badgeStyle = 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE',
  badgeIcon = 'LIVE',
  includeWatchEndpoint = true,
  includeContentId = true,
  watchEndpointId,
  extraWatchEndpointId,
  animationId,
  thumbnailId,
  includeAddToPlaylist = false,
  hasViewer = true,
  metadataText
} = {}) {
  const primaryId = watchEndpointId || id;
  const badgeTarget = animationId === undefined ? (isLive ? id : undefined) : animationId;
  const thumbId = thumbnailId === undefined ? id : thumbnailId;
  const thumbnailOverlays = [
    {
      thumbnailBottomOverlayViewModel: {
        badges: [
          isLive
            ? liveBadge({ text: badgeText, style: badgeStyle, icon: badgeIcon, targetId: badgeTarget })
            : defaultBadge(badgeText)
        ]
      }
    }
  ];

  const lockupViewModel = {
    ...(includeContentId ? { contentId: id, contentType: 'LOCKUP_CONTENT_TYPE_VIDEO' } : {}),
    contentImage: {
      thumbnailViewModel: {
        image: { sources: [{ url: `https://i.ytimg.com/vi/${thumbId}/hqdefault.jpg` }] },
        overlays: thumbnailOverlays
      }
    },
    metadata: {
      lockupMetadataViewModel: {
        title: { content: title },
        metadata: {
          contentMetadataViewModel: {
            metadataRows: hasViewer
              ? [{ metadataParts: [{ text: { content: metadataText || viewer } }] }]
              : []
          }
        }
      }
    }
  };

  if (includeWatchEndpoint) {
    lockupViewModel.rendererContext = {
      commandContext: {
        onTap: {
          innertubeCommand: {
            watchEndpoint: { videoId: primaryId },
            commandMetadata: { webCommandMetadata: { url: `/watch?v=${primaryId}` } },
            ...(extraWatchEndpointId
              ? {
                  alternateWatchEndpoint: {
                    watchEndpoint: { videoId: extraWatchEndpointId },
                    commandMetadata: { webCommandMetadata: { url: `/watch?v=${extraWatchEndpointId}` } }
                  }
                }
              : {})
          }
        }
      }
    };
  }

  if (includeAddToPlaylist) {
    lockupViewModel.thumbnailHoverOverlayToggleActionsViewModel = {
      buttons: [
        {
          buttonViewModel: {
            command: {
              innertubeCommand: {
                addToPlaylistCommand: {
                  videoId: id,
                  videoCommand: { watchEndpoint: { videoId: id } }
                }
              }
            }
          }
        }
      ]
    };
  }

  return { lockupViewModel };
}

function richItem(content) {
  return { richItemRenderer: { content } };
}

function channelTab({ title = 'Live', selected = true, items = [] } = {}) {
  return {
    tabRenderer: {
      title,
      selected,
      content: {
        richGridRenderer: {
          contents: items
        }
      }
    }
  };
}

function channelData({ channelTitle = 'Lofi Girl', tabs = [] } = {}) {
  return {
    metadata: {
      channelMetadataRenderer: {
        title: channelTitle,
        externalId: 'UCAAAAAAAAAAAAAAAAAAAAAA'
      }
    },
    contents: {
      twoColumnBrowseResultsRenderer: { tabs }
    }
  };
}

function watchData({
  currentId,
  title = 'Live stream',
  isLive = true,
  viewer = '6,437',
  viewerIsLive = isLive,
  recommendations = [],
  channelTitle = 'Lofi Girl'
} = {}) {
  return {
    currentVideoEndpoint: {
      watchEndpoint: { videoId: currentId },
      commandMetadata: { webCommandMetadata: { url: `/watch?v=${currentId}` } }
    },
    contents: {
      twoColumnWatchNextResults: {
        results: {
          results: {
            contents: [
              {
                videoPrimaryInfoRenderer: {
                  title: { runs: [{ text: title }] },
                  viewCount: {
                    videoViewCountRenderer: {
                      ...(viewerIsLive ? { isLive: true } : {}),
                      originalViewCount: viewer.replace(/[^\d]/g, ''),
                      viewCount: {
                        runs: [
                          { text: viewer },
                          { text: viewerIsLive ? ' watching now' : ' lượt xem' }
                        ]
                      }
                    }
                  }
                }
              },
              {
                videoSecondaryInfoRenderer: {
                  owner: {
                    videoOwnerRenderer: {
                      title: { runs: [{ text: channelTitle }] },
                      navigationEndpoint: {
                        browseEndpoint: { browseId: 'UCAAAAAAAAAAAAAAAAAAAAAA' }
                      }
                    }
                  }
                }
              }
            ]
          }
        },
        secondaryResults: {
          secondaryResults: {
            results: recommendations.map((item) => ({ lockupViewModel: item.lockupViewModel }))
          }
        }
      }
    }
  };
}

/* ------------------------------------------------------------------ */
/* Tests                                                               */
/* ------------------------------------------------------------------ */

test('watch page reports the current live video and its exact viewer count', () => {
  const data = watchData({ currentId: '4t4AQ15yj1M', title: 'christmas lofi radio' });
  const result = detector.detectFromHtml(
    htmlWithData(data, { player: playerResponse({ id: '4t4AQ15yj1M', isLive: true }) }),
    { channel: 'LofiGirl' }
  );

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, '4t4AQ15yj1M');
  assert.equal(result.title, 'christmas lofi radio');
  assert.equal(result.viewerCount, 6437);
  assert.equal(result.status, 'LIVE');
  assert.equal(result.url, 'https://www.youtube.com/watch?v=4t4AQ15yj1M');
  assert.equal(result.streams.length, 1);
  assert.equal(result.channel, 'Lofi Girl');
  assert.ok(!Number.isNaN(Date.parse(result.checkedAt)));
});

test('watch page ignores recommended live videos when the current video is not live', () => {
  const recommended = lockup({ id: 'rFZHOHl-L8A', title: 'Recommended live', viewer: '11K watching' });
  const data = watchData({
    currentId: 'lZ95BY9YWbI',
    title: 'A finished live stream',
    isLive: false,
    viewer: '29.752 lượt xem',
    recommendations: [recommended]
  });
  const result = detector.detectFromHtml(
    htmlWithData(data, {
      player: playerResponse({
        id: 'lZ95BY9YWbI',
        isLive: false,
        isLiveContent: true,
        liveNow: false
      })
    })
  );

  assert.equal(result.isLive, false);
  assert.equal(result.videoId, null);
  assert.deepEqual(result.streams, []);
  assert.equal(result.channel, null);
});

test('watch page is not fooled by LIVE in the title or description', () => {
  const data = watchData({
    currentId: 'dQw4w9WgXcQ',
    title: 'LIVE reaction video (not a stream)',
    isLive: false,
    viewer: '1.2M lượt xem'
  });
  const result = detector.detectFromHtml(
    htmlWithData(data, {
      player: playerResponse({
        id: 'dQw4w9WgXcQ',
        title: 'LIVE reaction video (not a stream)',
        isLive: false,
        isLiveContent: false
      })
    })
  );

  assert.equal(result.isLive, false);
  assert.equal(result.streams.length, 0);
});

test('watch page works when the proxy strips the player response', () => {
  const data = watchData({ currentId: '4t4AQ15yj1M', title: 'christmas lofi radio' });
  const result = detector.detectFromHtml(
    htmlWithData(data, {
      player: { playabilityStatus: { status: 'LOGIN_REQUIRED' } }
    })
  );

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, '4t4AQ15yj1M');
  assert.equal(result.viewerCount, 6437);
});

test('channel live tab returns all live streams and skips past live videos', () => {
  const data = channelData({
    tabs: [
      channelTab({
        title: 'Live',
        selected: true,
        items: [
          richItem(lockup({ id: '4t4AQ15yj1M', title: 'Live one', viewer: '6,4 N người đang xem', badgeText: 'TRỰC TIẾP' })),
          richItem(lockup({ id: 'aaaaaaaaaaa', title: 'Past live', isLive: false, badgeText: '2:49:24' })),
          {
            richItemRenderer: {
              content: lockup({ id: 'bbbbbbbbbbb', title: 'Live two', viewer: '95 người đang xem' })
            }
          }
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data), { channel: 'sangtraan' });

  assert.equal(result.isLive, true);
  assert.equal(result.streams.length, 2);
  assert.deepEqual(result.streams.map((stream) => stream.videoId).sort(), ['4t4AQ15yj1M', 'bbbbbbbbbbb'].sort());
  assert.equal(result.streams.find((stream) => stream.videoId === '4t4AQ15yj1M').viewerCount, 6400);
  assert.equal(result.streams.find((stream) => stream.videoId === 'bbbbbbbbbbb').viewerCount, 95);
});

test('channel with no live streams returns the no-live shape', () => {
  const data = channelData({
    channelTitle: 'Sangtraan',
    tabs: [
      channelTab({
        title: 'Video phát trực tiếp',
        selected: true,
        items: [
          richItem(lockup({ id: 'lZ95BY9YWbI', title: 'Past live', isLive: false, badgeText: '2:49:24', metadataText: 'Phát trực tiếp 7 giờ trước' })),
          richItem(lockup({ id: 'ccccccccccc', title: 'Another past live', isLive: false, badgeText: '1:02:03', metadataText: 'Phát trực tiếp 1 ngày trước' }))
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data), { channel: 'sangtraan' });

  assert.equal(result.isLive, false);
  assert.equal(result.channel, null);
  assert.equal(result.videoId, null);
  assert.deepEqual(result.streams, []);
});

test('channel live item without viewer count returns null viewerCount', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [richItem(lockup({ id: 'ddddddddddd', title: 'Live without viewers', hasViewer: false }))]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, 'ddddddddddd');
  assert.equal(result.viewerCount, null);
});

test('channel live item resolves an ID with no watchEndpoint', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [
          richItem(
            lockup({
              id: 'eeeeeeeeeee',
              includeWatchEndpoint: false,
              includeContentId: false,
              animationId: 'eeeeeeeeeee',
              thumbnailId: 'eeeeeeeeeee'
            })
          )
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, 'eeeeeeeeeee');
});

test('channel live item resolves consistent IDs found in several fields', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [
          richItem(
            lockup({
              id: 'fffffffffff',
              includeAddToPlaylist: true,
              animationId: 'fffffffffff',
              thumbnailId: 'fffffffffff'
            })
          )
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, 'fffffffffff');
});

test('channel live item with conflicting watch endpoints is skipped instead of inventing an ID', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [
          richItem(
            lockup({
              id: 'ggggggggggg',
              extraWatchEndpointId: 'hhhhhhhhhhh',
              includeContentId: false,
              animationId: '',
              thumbnailId: ''
            })
          )
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, false);
  assert.deepEqual(result.streams, []);
});

test('multiple simultaneous live streams are returned once each', () => {
  const first = richItem(lockup({ id: 'iiiiiiiiiii', title: 'First', viewer: '11K watching' }));
  const second = richItem(lockup({ id: 'jjjjjjjjjjj', title: 'Second', viewer: '1.5K watching' }));
  const data = channelData({
    tabs: [
      channelTab({ title: 'Live', selected: true, items: [first, second] }),
      channelTab({ title: 'Streams', selected: false, items: [first] })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, true);
  assert.equal(result.streams.length, 2);
  assert.deepEqual(result.streams.map((stream) => stream.videoId).sort(), ['iiiiiiiiiii', 'jjjjjjjjjjj'].sort());
});

test('localized Vietnamese live badge and viewer count are parsed', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [
          richItem(
            lockup({
              id: 'kkkkkkkkkkk',
              badgeText: 'TRỰC TIẾP',
              viewer: '6,4 N người đang xem'
            })
          )
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, 'kkkkkkkkkkk');
  assert.equal(result.viewerCount, 6400);
});

test('upcoming badges and default thumbnail badges are not live', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [
          richItem(
            lockup({
              id: 'lllllllllll',
              isLive: false,
              badgeText: 'UPCOMING',
              badgeStyle: 'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
              badgeIcon: 'UPCOMING'
            })
          ),
          richItem(lockup({ id: 'mmmmmmmmmmm', isLive: false, badgeText: '15:20' }))
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, false);
  assert.deepEqual(result.streams, []);
});

test('malformed or missing ytInitialData never throws and never reports live', () => {
  const broken = '<html><script>var ytInitialData = {"contents":{"twoColumnBrowseResultsRenderer":{"tabs":[</script></html>';
  const missing = '<html><body>No JSON here</body></html>';

  assert.doesNotThrow(() => detector.detectFromHtml(broken));
  assert.equal(detector.detectFromHtml(broken).isLive, false);
  assert.doesNotThrow(() => detector.detectFromHtml(missing));
  assert.equal(detector.detectFromHtml(missing).isLive, false);
});

test('extracts ytInitialData from window bracket and dot assignments', () => {
  const data = { metadata: { channelMetadataRenderer: { title: 'Test' } } };
  const bracket = `window["ytInitialData"] = ${JSON.stringify(data)};`;
  const dot = `window.ytInitialData = ${JSON.stringify(data)};`;

  assert.deepEqual(detector.extractJson(bracket, 'ytInitialData'), data);
  assert.deepEqual(detector.extractJson(dot, 'ytInitialData'), data);
});

test('JSON extraction handles braces and escaped quotes inside strings', () => {
  const html = 'var ytInitialData = {"a":{"text":"brace } and quote \\" here"},"b":[1,2,3]};';
  assert.deepEqual(detector.extractJson(html, 'ytInitialData'), {
    a: { text: 'brace } and quote " here' },
    b: [1, 2, 3]
  });
});

test('player-response-only fallback can detect a live video', () => {
  const html = `<html><script>var ytInitialPlayerResponse = ${JSON.stringify(
    playerResponse({
      id: 'nnnnnnnnnnn',
      title: 'Player-only live',
      isLive: true,
      liveNow: true
    })
  )};</script></html>`;
  const result = detector.detectFromHtml(html);

  assert.equal(result.isLive, true);
  assert.equal(result.videoId, 'nnnnnnnnnnn');
  assert.equal(result.title, 'Player-only live');
  assert.equal(result.viewerCount, null);
});

test('viewer count parser handles localized suffixes and rejects dates', () => {
  assert.equal(detector.parseViewerCount('348 watching'), 348);
  assert.equal(detector.parseViewerCount('6,4 N người đang xem'), 6400);
  assert.equal(detector.parseViewerCount('11K watching'), 11000);
  assert.equal(detector.parseViewerCount('1.5K watching'), 1500);
  assert.equal(detector.parseViewerCount('1,5 N người đang xem'), 1500);
  assert.equal(detector.parseViewerCount('1.234.567 người đang xem'), 1234567);
  assert.equal(detector.parseViewerCount('2.5M watching'), 2500000);
  assert.equal(detector.parseViewerCount('1,2 Tr người đang xem'), 1200000);
  assert.equal(detector.parseViewerCount('7 giờ trước'), null);
  assert.equal(detector.parseViewerCount('2:49:24'), null);
  assert.equal(detector.parseViewerCount(''), null);
});

test('invalid video IDs are rejected', () => {
  const data = channelData({
    tabs: [
      channelTab({
        items: [
          richItem(lockup({ id: 'too-short', includeWatchEndpoint: true, includeContentId: false, animationId: '', thumbnailId: '' }))
        ]
      })
    ]
  });
  const result = detector.detectFromHtml(htmlWithData(data));

  assert.equal(result.isLive, false);
  assert.deepEqual(result.streams, []);
});

test('latest stream fallback uses the newest non-upcoming item from the stream tab', () => {
  const data = channelData({
    tabs: [
      channelTab({
        title: 'Home',
        selected: true,
        items: [
          richItem(lockup({ id: 'homevideos1', title: 'Home video', isLive: false, badgeText: '12:00' }))
        ]
      }),
      channelTab({
        title: 'Streams',
        selected: false,
        items: [
          richItem(lockup({ id: 'upcoming001', title: 'Scheduled stream', isLive: false, badgeText: 'UPCOMING' })),
          richItem(lockup({ id: 'newestid001', title: 'Newest stream', isLive: false, badgeText: '2:00:00' })),
          richItem(lockup({ id: 'olderid0001', title: 'Older stream', isLive: false, badgeText: '1:00:00' }))
        ]
      })
    ]
  });
  const result = detector.detectLatestStreamFromHtml(htmlWithData(data), { channel: 'sangtraan' });

  assert.equal(result.videoId, 'newestid001');
  assert.equal(result.title, 'Newest stream');
  assert.equal(result.url, 'https://www.youtube.com/watch?v=newestid001');
  assert.equal(result.isLive, false);
});

test('latest stream fallback never borrows a video from a non-stream tab', () => {
  const data = channelData({
    tabs: [
      channelTab({
        title: 'Home',
        selected: true,
        items: [
          richItem(lockup({ id: 'homevideos1', title: 'Home video', isLive: false, badgeText: '12:00' }))
        ]
      }),
      channelTab({
        title: 'Streams',
        selected: false,
        items: [
          richItem(lockup({ id: 'upcoming001', title: 'Scheduled stream', isLive: false, badgeText: 'UPCOMING' }))
        ]
      })
    ]
  });

  assert.equal(detector.detectLatestStreamFromHtml(htmlWithData(data)), null);
});

test('latest stream fallback returns null when the stream tab has no usable video', () => {
  const data = channelData({
    tabs: [
      channelTab({
        title: 'Streams',
        items: [
          {
            richItemRenderer: {
              content: {
                lockupViewModel: {
                  metadata: {
                    lockupMetadataViewModel: {
                      title: { content: 'Broken entry' }
                    }
                  }
                }
              }
            }
          }
        ]
      })
    ]
  });

  assert.equal(detector.detectLatestStreamFromHtml(htmlWithData(data)), null);
  assert.equal(detector.detectLatestStreamFromHtml('<html>no data</html>'), null);
});
