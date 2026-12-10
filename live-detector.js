(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.YTLiveDetector = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
  var LIVE_BADGE_STYLE = 'THUMBNAIL_OVERLAY_BADGE_STYLE_LIVE';
  var LIVE_TEXT_HINTS = [
    'live',
    'live now',
    'trực tiếp',
    'truc tiep',
    'direct',
    'en direct',
    'ao vivo',
    'directo',
    'en vivo',
    'ライブ',
    '实况',
    '실시간',
    'लाइव'
  ];
  var WATCHING_RE = /(watching|viewers?|người đang xem|đang xem|spectateurs|espectadores|視聴者|观看|시청|penonton|ผู้ชม|en direct)/i;
  var BARE_VIEWER_RE = /^\s*\d[\d\s.,]*(?:k|m|b|n|tr|triệu|tỷ|tỉ|thousand|million|billion)?\s*$/i;
  var MULTIPLIERS = {
    k: 1e3,
    m: 1e6,
    b: 1e9,
    n: 1e3,
    tr: 1e6,
    'triệu': 1e6,
    'tỷ': 1e9,
    'tỉ': 1e9,
    thousand: 1e3,
    million: 1e6,
    billion: 1e9
  };
  var LIVE_TAB_HINTS = ['live', 'stream', 'trực tiếp', 'truc tiep', 'direct', 'ao vivo', '実況', 'ライブ', '实况', '실시간'];
  var UPCOMING_RE = /upcoming|sắp diễn ra|sap dien ra|premiere|scheduled|đã lên lịch|da len lich/i;

  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function isValidVideoId(value) {
    return typeof value === 'string' && VIDEO_ID_RE.test(value);
  }

  function normalizeSpace(value) {
    return String(value == null ? '' : value)
      .replace(/[\u00a0\u2007\u2009\u202f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeChannel(value) {
    if (typeof value !== 'string') return null;
    var result = value.trim();
    if (result.charAt(0) === '@') result = result.slice(1);
    result = normalizeSpace(result);
    return result || null;
  }

  function getPath(value, path) {
    var current = value;
    for (var i = 0; i < path.length; i++) {
      if (current == null) return undefined;
      current = current[path[i]];
    }
    return current;
  }

  /**
   * Flatten the many text shapes YouTube uses into a plain string.
   * Handles: string, simpleText, runs[].text, content, title wrappers.
   */
  function textOf(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map(textOf).join('');
    if (!isRecord(value)) return '';

    if (typeof value.content === 'string') return value.content;
    if (typeof value.content === 'number') return String(value.content);
    if (isRecord(value.content)) {
      var nestedContent = textOf(value.content);
      if (nestedContent) return nestedContent;
    }
    if (typeof value.simpleText === 'string') return value.simpleText;
    if (typeof value.text === 'string') return value.text;
    if (Array.isArray(value.runs)) return value.runs.map(textOf).join('');
    if (value.title && value.title !== value) {
      var nestedTitle = textOf(value.title);
      if (nestedTitle) return nestedTitle;
    }
    return '';
  }

  function findBalancedObjectEnd(text, start) {
    var depth = 0;
    var inString = false;
    var quote = '';
    var escaped = false;

    for (var i = start; i < text.length; i++) {
      var char = text.charAt(i);

      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === '\\') {
          escaped = true;
        } else if (char === quote) {
          inString = false;
        }
        continue;
      }

      if (char === '"' || char === "'") {
        inString = true;
        quote = char;
      } else if (char === '{') {
        depth++;
      } else if (char === '}') {
        depth--;
        if (depth === 0) return i;
      }
    }

    return -1;
  }

  /**
   * Extract a top-level JSON object assigned to a global such as
   * `var ytInitialData = {...}` or `window["ytInitialData"] = {...}`.
   * Uses balanced braces and never scans the whole HTML for video IDs.
   */
  function extractJson(html, name) {
    if (typeof html !== 'string' || !name) return null;

    var escapedName = JSON.stringify(name);
    var markers = [
      'var ' + name,
      'let ' + name,
      'const ' + name,
      'window[' + escapedName + ']',
      "window['" + name + "']",
      'window.' + name,
      name
    ];

    for (var m = 0; m < markers.length; m++) {
      var marker = markers[m];
      var from = 0;

      while (from < html.length) {
        var index = html.indexOf(marker, from);
        if (index === -1) break;

        var before = index > 0 ? html.charAt(index - 1) : '';
        if (/[A-Za-z0-9_$]/.test(before)) {
          from = index + marker.length;
          continue;
        }

        var cursor = index + marker.length;
        while (cursor < html.length && /\s/.test(html.charAt(cursor))) cursor++;
        if (html.charAt(cursor) !== '=') {
          from = index + marker.length;
          continue;
        }

        cursor++;
        while (cursor < html.length && /\s/.test(html.charAt(cursor))) cursor++;
        if (html.charAt(cursor) !== '{') {
          from = index + marker.length;
          continue;
        }

        var end = findBalancedObjectEnd(html, cursor);
        if (end === -1) {
          from = cursor + 1;
          continue;
        }

        try {
          return JSON.parse(html.slice(cursor, end + 1));
        } catch (error) {
          from = cursor + 1;
        }
      }
    }

    return null;
  }

  /**
   * Breadth-first collection of values stored under a specific key.
   * Iterative so large ytInitialData trees do not overflow the call stack.
   */
  function collectNodesByKey(root, key) {
    var found = [];
    var stack = [root];
    var seen = typeof WeakSet === 'function' ? new WeakSet() : null;

    while (stack.length) {
      var node = stack.pop();
      if (node == null || typeof node !== 'object') continue;
      if (seen) {
        if (seen.has(node)) continue;
        seen.add(node);
      }

      if (Array.isArray(node)) {
        for (var i = node.length - 1; i >= 0; i--) stack.push(node[i]);
        continue;
      }

      if (Object.prototype.hasOwnProperty.call(node, key)) found.push(node[key]);
      var keys = Object.keys(node);
      for (var k = keys.length - 1; k >= 0; k--) stack.push(node[keys[k]]);
    }

    return found;
  }

  function extractVideoIdFromUrl(url) {
    if (typeof url !== 'string') return null;
    var match = url.match(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/live\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/);
    return match && isValidVideoId(match[1]) ? match[1] : null;
  }

  function extractThumbnailVideoId(url) {
    if (typeof url !== 'string') return null;
    var match = url.match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/i);
    return match && isValidVideoId(match[1]) ? match[1] : null;
  }

  function parseCountNumber(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
    if (typeof value !== 'string') return null;
    var cleaned = value.replace(/[\s\u00a0\u202f]/g, '');
    if (!/^\d+$/.test(cleaned)) return null;
    var number = Number(cleaned);
    return Number.isFinite(number) ? number : null;
  }

  function hasViewerKeyword(text) {
    return WATCHING_RE.test(text);
  }

  /**
   * Parse "348 watching", "6,4 N người đang xem", "1.5K watching",
   * "1.234.567 người đang xem", etc. Return null for dates and titles.
   */
  function parseViewerCount(input) {
    if (typeof input !== 'string') return null;
    var text = normalizeSpace(input);
    if (!text) return null;

    var hasKeyword = hasViewerKeyword(text);
    if (!hasKeyword && !BARE_VIEWER_RE.test(text)) return null;

    var match = text.match(/(\d[\d.,]*(?:\s+\d{3})*)\s*(thousand|million|billion|triệu|tỷ|tỉ|tr|n|k|m|b)?/i);
    if (!match) return null;

    var raw = match[1].replace(/\s+/g, '');
    var suffix = (match[2] || '').toLowerCase();
    if (!raw) return null;

    // Do not treat the first letter of a word such as "người" as the
    // Vietnamese "n" (nghìn) suffix. The suffix must be a separate token.
    if (suffix) {
      var nextChar = text.charAt(match.index + match[0].length);
      if (/[A-Za-z\u00c0-\u1ef9]/.test(nextChar)) suffix = '';
    }

    if (suffix) {
      // With an abbreviated suffix the last dot/comma is the decimal mark.
      var lastSeparator = Math.max(raw.lastIndexOf('.'), raw.lastIndexOf(','));
      if (lastSeparator !== -1) {
        var integerPart = raw.slice(0, lastSeparator).replace(/[.,]/g, '');
        var fractionPart = raw.slice(lastSeparator + 1).replace(/[.,]/g, '');
        raw = integerPart + (fractionPart ? '.' + fractionPart : '');
      }
    } else {
      var dots = (raw.match(/\./g) || []).length;
      var commas = (raw.match(/,/g) || []).length;

      if (dots > 0 && commas > 0) {
        if (raw.lastIndexOf('.') > raw.lastIndexOf(',')) {
          raw = raw.replace(/,/g, '');
        } else {
          var lastComma = raw.lastIndexOf(',');
          raw = raw.slice(0, lastComma).replace(/[.,]/g, '') + '.' + raw.slice(lastComma + 1).replace(/[.,]/g, '');
        }
      } else if (dots === 1) {
        var dotParts = raw.split('.');
        if (dotParts[1].length === 3) raw = raw.replace('.', '');
      } else if (commas === 1) {
        var commaParts = raw.split(',');
        if (commaParts[1].length === 3) raw = raw.replace(',', '');
        else raw = raw.replace(',', '.');
      } else if (dots > 1) {
        raw = raw.replace(/\./g, '');
      } else if (commas > 1) {
        raw = raw.replace(/,/g, '');
      }
    }

    var value = parseFloat(raw);
    if (!Number.isFinite(value)) return null;
    if (suffix && MULTIPLIERS[suffix]) value *= MULTIPLIERS[suffix];
    return Math.max(0, Math.round(value));
  }

  function normalizeStyle(value) {
    return String(value == null ? '' : value).trim().toUpperCase();
  }

  function getIconName(icon) {
    if (!icon || typeof icon !== 'object') return '';
    if (typeof icon.iconType === 'string') return icon.iconType.toUpperCase();
    var sources = icon.sources;
    if (Array.isArray(sources)) {
      for (var i = 0; i < sources.length; i++) {
        var source = sources[i];
        var name = source && source.clientResource && source.clientResource.imageName;
        if (!name && source) name = source.imageName;
        if (name) return String(name).toUpperCase();
      }
    }
    return '';
  }

  function isLiveText(text) {
    var normalized = normalizeSpace(text).toLowerCase();
    if (!normalized || normalized.length > 60) return false;
    for (var i = 0; i < LIVE_TEXT_HINTS.length; i++) {
      if (normalized.indexOf(LIVE_TEXT_HINTS[i]) !== -1) return true;
    }
    return false;
  }

  function isLiveBadge(badge) {
    if (!isRecord(badge)) return false;

    var text = normalizeSpace(textOf(badge.text));
    if (/upcoming|sắp diễn ra|sap dien ra|premiere/i.test(text)) return false;

    var style = normalizeStyle(badge.badgeStyle || badge.style);
    if (style === LIVE_BADGE_STYLE || style === 'LIVE' || style === 'BADGE_STYLE_TYPE_LIVE_NOW') {
      return true;
    }

    var icon = getIconName(badge.icon);
    return icon === 'LIVE' && isLiveText(text);
  }

  function itemIsLive(item) {
    var lockup = item && item.lockupViewModel ? item.lockupViewModel : item;
    if (!isRecord(lockup)) return false;

    var overlays = [];
    var thumbnailViewModel = getPath(lockup, ['contentImage', 'thumbnailViewModel']);
    if (thumbnailViewModel && Array.isArray(thumbnailViewModel.overlays)) {
      overlays = overlays.concat(thumbnailViewModel.overlays);
    }
    if (Array.isArray(lockup.thumbnailOverlays)) {
      overlays = overlays.concat(lockup.thumbnailOverlays);
    }

    for (var i = 0; i < overlays.length; i++) {
      var overlay = overlays[i];
      if (!isRecord(overlay)) continue;

      var bottom = overlay.thumbnailBottomOverlayViewModel;
      if (bottom && Array.isArray(bottom.badges)) {
        for (var b = 0; b < bottom.badges.length; b++) {
          var badge = bottom.badges[b];
          var viewModel = badge && badge.thumbnailBadgeViewModel ? badge.thumbnailBadgeViewModel : badge;
          if (isLiveBadge(viewModel)) return true;
        }
      }

      var directBadge = overlay.thumbnailOverlayBadgeViewModel;
      if (directBadge) {
        var directViewModel = directBadge.thumbnailBadgeViewModel || directBadge;
        if (isLiveBadge(directViewModel)) return true;
      }

      // Legacy grid/video renderer shapes.
      var timeStatus = overlay.thumbnailOverlayTimeStatusRenderer;
      if (timeStatus && normalizeStyle(timeStatus.style) === 'LIVE') return true;

      var legacyBadge = overlay.thumbnailOverlayBadgeRenderer;
      if (legacyBadge && isLiveBadge({
        text: legacyBadge.text,
        style: legacyBadge.style,
        icon: legacyBadge.icon
      })) return true;
    }

    if (Array.isArray(lockup.badges)) {
      for (var j = 0; j < lockup.badges.length; j++) {
        var metadataBadge = lockup.badges[j] && lockup.badges[j].metadataBadgeRenderer;
        if (!metadataBadge) continue;
        if (normalizeStyle(metadataBadge.style) === 'BADGE_STYLE_TYPE_LIVE_NOW') return true;
        if (getIconName(metadataBadge.icon) === 'LIVE' && isLiveText(textOf(metadataBadge.label))) return true;
      }
    }

    return false;
  }

  function collectIdCandidates(root) {
    var candidates = [];
    var stack = [{ node: root, path: [] }];
    var seen = typeof WeakSet === 'function' ? new WeakSet() : null;

    while (stack.length) {
      var entry = stack.pop();
      var node = entry.node;
      var path = entry.path;

      if (node == null || typeof node !== 'object') continue;
      if (seen) {
        if (seen.has(node)) continue;
        seen.add(node);
      }

      if (Array.isArray(node)) {
        for (var i = node.length - 1; i >= 0; i--) {
          stack.push({ node: node[i], path: path.concat(String(i)) });
        }
        continue;
      }

      var pathText = path.join('.');

      if (isValidVideoId(node.contentId)) {
        if (node.contentType == null || node.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
          candidates.push({ id: node.contentId, priority: 95, path: pathText + '.contentId' });
        }
      }

      if (isRecord(node.watchEndpoint) && isValidVideoId(node.watchEndpoint.videoId)) {
        var watchPriority = 80;
        if (/rendererContext\.commandContext\.onTap/.test(pathText)) watchPriority = 100;
        else if (/videoCommand/.test(pathText)) watchPriority = 90;
        candidates.push({ id: node.watchEndpoint.videoId, priority: watchPriority, path: pathText + '.watchEndpoint.videoId' });
      }

      if (isValidVideoId(node.videoId)) {
        var videoPriority = path.length === 0 ? 85 : 30;
        if (/addToPlaylistCommand/.test(pathText)) videoPriority = 70;
        candidates.push({ id: node.videoId, priority: videoPriority, path: pathText + '.videoId' });
      }

      if (isValidVideoId(node.animationActivationTargetId)) {
        candidates.push({ id: node.animationActivationTargetId, priority: 60, path: pathText + '.animationActivationTargetId' });
      }

      var commandUrl = getPath(node, ['commandMetadata', 'webCommandMetadata', 'url']);
      var commandUrlId = extractVideoIdFromUrl(commandUrl);
      if (commandUrlId) {
        candidates.push({ id: commandUrlId, priority: 40, path: pathText + '.commandMetadata.webCommandMetadata.url' });
      }

      var thumbnailUrlId = extractThumbnailVideoId(node.url);
      if (thumbnailUrlId) {
        candidates.push({ id: thumbnailUrlId, priority: 50, path: pathText + '.url' });
      }

      var keys = Object.keys(node);
      for (var k = keys.length - 1; k >= 0; k--) {
        var child = node[keys[k]];
        if (child && typeof child === 'object') {
          stack.push({ node: child, path: path.concat(keys[k]) });
        }
      }
    }

    return candidates;
  }

  function chooseVideoId(item) {
    var candidates = collectIdCandidates(item);
    if (!candidates.length) return null;

    var byPriority = {};
    for (var i = 0; i < candidates.length; i++) {
      var candidate = candidates[i];
      if (!byPriority[candidate.priority]) byPriority[candidate.priority] = {};
      byPriority[candidate.priority][candidate.id] = (byPriority[candidate.priority][candidate.id] || 0) + 1;
    }

    var priorities = Object.keys(byPriority)
      .map(Number)
      .sort(function (a, b) { return b - a; });

    for (var p = 0; p < priorities.length; p++) {
      var group = byPriority[priorities[p]];
      var ids = Object.keys(group);

      if (ids.length === 1) return ids[0];

      // Conflicting IDs at this priority: lower-priority corroboration may
      // resolve the conflict. If it cannot, skip this item rather than guess.
      var votes = {};
      for (var q = p + 1; q < priorities.length; q++) {
        var lower = byPriority[priorities[q]];
        var lowerIds = Object.keys(lower);
        for (var l = 0; l < lowerIds.length; l++) {
          votes[lowerIds[l]] = (votes[lowerIds[l]] || 0) + lower[lowerIds[l]];
        }
      }

      var bestId = null;
      var bestVotes = -1;
      var tied = false;
      for (var v = 0; v < ids.length; v++) {
        var id = ids[v];
        var count = votes[id] || 0;
        if (count > bestVotes) {
          bestId = id;
          bestVotes = count;
          tied = false;
        } else if (count === bestVotes) {
          tied = true;
        }
      }

      if (bestId && bestVotes > 0 && !tied) return bestId;
      return null;
    }

    return null;
  }

  function collectItemsFromNode(node, output) {
    if (node == null || typeof node !== 'object' || output.length > 500) return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) collectItemsFromNode(node[i], output);
      return;
    }

    if (node.richItemRenderer && node.richItemRenderer.content) {
      output.push(node.richItemRenderer.content);
      return;
    }
    if (node.lockupViewModel) {
      output.push(node);
      return;
    }
    if (node.videoRenderer) {
      output.push(node);
      return;
    }
    if (node.gridVideoRenderer) {
      output.push(node);
      return;
    }

    var containers = ['contents', 'items', 'richGridRenderer', 'gridRenderer', 'richSectionRenderer'];
    for (var c = 0; c < containers.length; c++) {
      if (node[containers[c]]) collectItemsFromNode(node[containers[c]], output);
    }
  }

  function getTitleFromItem(item) {
    var lockup = item && item.lockupViewModel ? item.lockupViewModel : item;
    if (!isRecord(lockup)) return null;

    var title = normalizeSpace(textOf(getPath(lockup, ['metadata', 'lockupMetadataViewModel', 'title'])));
    if (!title) title = normalizeSpace(textOf(lockup.title));
    if (!title) title = normalizeSpace(textOf(lockup.headline));
    return title || null;
  }

  function getViewerCountFromItem(item) {
    var lockup = item && item.lockupViewModel ? item.lockupViewModel : item;
    if (!isRecord(lockup)) return null;

    var rows = getPath(lockup, ['metadata', 'lockupMetadataViewModel', 'metadata', 'contentMetadataViewModel', 'metadataRows']);
    if (Array.isArray(rows)) {
      for (var r = 0; r < rows.length; r++) {
        var row = rows[r];
        var parts = row && row.metadataParts;
        if (!Array.isArray(parts)) continue;
        for (var p = 0; p < parts.length; p++) {
          var part = parts[p];
          var text = normalizeSpace(textOf(part && part.text));
          var count = parseViewerCount(text);
          if (count != null) return count;
        }
      }
    }

    var legacyTexts = [
      textOf(getPath(lockup, ['viewCountText'])),
      textOf(getPath(lockup, ['shortViewCountText'])),
      textOf(getPath(lockup, ['videoInfo', 'headline']))
    ];
    for (var i = 0; i < legacyTexts.length; i++) {
      var legacyCount = parseViewerCount(legacyTexts[i]);
      if (legacyCount != null) return legacyCount;
    }

    return null;
  }

  function getChannelTitle(data) {
    var candidates = [
      getPath(data, ['metadata', 'channelMetadataRenderer', 'title']),
      getPath(data, ['header', 'c4TabbedHeaderRenderer', 'title']),
      getPath(data, ['header', 'pageHeaderRenderer', 'pageTitle'])
    ];
    for (var i = 0; i < candidates.length; i++) {
      var title = normalizeSpace(textOf(candidates[i]));
      if (title) return title;
    }
    return null;
  }

  function tabScore(tab) {
    var score = tab && tab.selected === true ? 100 : 0;
    var title = normalizeSpace(textOf(tab && tab.title)).toLowerCase();
    for (var i = 0; i < LIVE_TAB_HINTS.length; i++) {
      if (title.indexOf(LIVE_TAB_HINTS[i]) !== -1) {
        score += 50;
        break;
      }
    }
    return score;
  }

  function getTabRenderers(data) {
    var tabs = collectNodesByKey(data, 'tabRenderer');
    return tabs
      .filter(function (tab) {
        if (!isRecord(tab)) return false;
        return Boolean(getPath(tab, ['content', 'richGridRenderer']) || getPath(tab, ['content', 'gridRenderer']));
      })
      .sort(function (a, b) { return tabScore(b) - tabScore(a); });
  }

  function streamTabScore(tab) {
    var score = 0;
    var title = normalizeSpace(textOf(tab && tab.title)).toLowerCase();
    for (var i = 0; i < LIVE_TAB_HINTS.length; i++) {
      if (title.indexOf(LIVE_TAB_HINTS[i]) !== -1) {
        score += 100;
        break;
      }
    }
    if (tab && tab.selected === true) score += 10;
    return score;
  }

  function itemIsUpcoming(item) {
    var lockup = item && item.lockupViewModel ? item.lockupViewModel : item;
    if (!isRecord(lockup)) return false;

    var overlays = [];
    var thumbnailViewModel = getPath(lockup, ['contentImage', 'thumbnailViewModel']);
    if (thumbnailViewModel && Array.isArray(thumbnailViewModel.overlays)) {
      overlays = overlays.concat(thumbnailViewModel.overlays);
    }
    if (Array.isArray(lockup.thumbnailOverlays)) overlays = overlays.concat(lockup.thumbnailOverlays);

    for (var i = 0; i < overlays.length; i++) {
      var overlay = overlays[i];
      if (!isRecord(overlay)) continue;

      var bottom = overlay.thumbnailBottomOverlayViewModel;
      if (bottom && Array.isArray(bottom.badges)) {
        for (var b = 0; b < bottom.badges.length; b++) {
          var badge = bottom.badges[b];
          var viewModel = badge && badge.thumbnailBadgeViewModel ? badge.thumbnailBadgeViewModel : badge;
          if (isRecord(viewModel) && UPCOMING_RE.test(textOf(viewModel.text))) return true;
        }
      }

      var directBadge = overlay.thumbnailOverlayBadgeViewModel;
      if (directBadge) {
        var directViewModel = directBadge.thumbnailBadgeViewModel || directBadge;
        if (isRecord(directViewModel) && UPCOMING_RE.test(textOf(directViewModel.text))) return true;
      }
    }

    var rows = getPath(lockup, ['metadata', 'lockupMetadataViewModel', 'metadata', 'contentMetadataViewModel', 'metadataRows']);
    if (Array.isArray(rows)) {
      for (var r = 0; r < rows.length; r++) {
        var parts = rows[r] && rows[r].metadataParts;
        if (!Array.isArray(parts)) continue;
        for (var p = 0; p < parts.length; p++) {
          if (UPCOMING_RE.test(textOf(parts[p] && parts[p].text))) return true;
        }
      }
    }

    return false;
  }

  /**
   * Newest entry in the channel's Streams/Live tab. This is used only as a
   * last-resort fallback when /live cannot be confirmed after many retries.
   * It deliberately does not require a LIVE badge because the newest item may
   * be a recently ended stream.
   */
  function detectLatestStream(data, fallbackChannel) {
    if (!isRecord(data)) return null;

    var channel = getChannelTitle(data) || fallbackChannel || null;
    var tabs = getTabRenderers(data).filter(function (tab) {
      return streamTabScore(tab) >= 100;
    }).sort(function (a, b) {
      return streamTabScore(b) - streamTabScore(a);
    });

    for (var t = 0; t < tabs.length; t++) {
      var items = [];
      collectItemsFromNode(tabs[t].content, items);

      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (itemIsUpcoming(item)) continue;

        var videoId = chooseVideoId(item);
        if (!videoId) continue;

        var isLive = itemIsLive(item);
        return {
          channel: channel,
          videoId: videoId,
          title: getTitleFromItem(item) || null,
          viewerCount: getViewerCountFromItem(item),
          isLive: isLive,
          status: isLive ? 'LIVE' : 'STREAM',
          url: 'https://www.youtube.com/watch?v=' + videoId
        };
      }
    }

    return null;
  }

  function makeStream(videoId, title, viewerCount, channel) {
    return {
      videoId: videoId,
      title: title || null,
      viewerCount: viewerCount == null ? null : viewerCount,
      status: 'LIVE',
      url: 'https://www.youtube.com/watch?v=' + videoId,
      channel: channel || null
    };
  }

  function findPrimaryRenderer(data) {
    var contents = getPath(data, ['contents', 'twoColumnWatchNextResults', 'results', 'results', 'contents']);
    if (Array.isArray(contents)) {
      for (var i = 0; i < contents.length; i++) {
        if (isRecord(contents[i] && contents[i].videoPrimaryInfoRenderer)) {
          return contents[i].videoPrimaryInfoRenderer;
        }
      }
    }
    var candidates = collectNodesByKey(data, 'videoPrimaryInfoRenderer');
    return candidates.find(isRecord) || null;
  }

  function findOwnerRenderer(data) {
    var contents = getPath(data, ['contents', 'twoColumnWatchNextResults', 'results', 'results', 'contents']);
    if (Array.isArray(contents)) {
      for (var i = 0; i < contents.length; i++) {
        var secondary = contents[i] && contents[i].videoSecondaryInfoRenderer;
        var owner = secondary && secondary.owner && secondary.owner.videoOwnerRenderer;
        if (isRecord(owner)) return owner;
      }
    }
    var secondaries = collectNodesByKey(data, 'videoSecondaryInfoRenderer');
    for (var s = 0; s < secondaries.length; s++) {
      var candidate = secondaries[s] && secondaries[s].owner && secondaries[s].owner.videoOwnerRenderer;
      if (isRecord(candidate)) return candidate;
    }
    return null;
  }

  function detectWatch(data, player, fallbackChannel) {
    var endpointId = getPath(data, ['currentVideoEndpoint', 'watchEndpoint', 'videoId']);
    var endpointUrlId = extractVideoIdFromUrl(getPath(data, ['currentVideoEndpoint', 'commandMetadata', 'webCommandMetadata', 'url']));
    var playerId = getPath(player, ['videoDetails', 'videoId']);
    var videoId = [endpointId, endpointUrlId, playerId].find(isValidVideoId);
    if (!videoId) return { streams: [], channel: null };

    var primary = findPrimaryRenderer(data);
    var viewCountRenderer = getPath(primary, ['viewCount', 'videoViewCountRenderer']);
    var playerIsLive = getPath(player, ['videoDetails', 'isLive']) === true;
    var playerLiveNow = getPath(player, ['microformat', 'playerMicroformatRenderer', 'liveBroadcastDetails', 'isLiveNow']) === true;
    var isLive = getPath(viewCountRenderer, ['isLive']) === true || playerIsLive || playerLiveNow;
    if (!isLive) return { streams: [], channel: null };

    var title = normalizeSpace(textOf(getPath(primary, ['title'])));
    if (!title) title = normalizeSpace(textOf(getPath(player, ['videoDetails', 'title'])));
    if (!title) title = normalizeSpace(textOf(getPath(data, ['videoDetails', 'title'])));

    var viewerCount = parseCountNumber(getPath(viewCountRenderer, ['originalViewCount']));
    if (viewerCount == null) viewerCount = parseViewerCount(textOf(getPath(viewCountRenderer, ['viewCount'])));
    if (viewerCount == null) viewerCount = parseViewerCount(textOf(getPath(viewCountRenderer, ['originalViewCount'])));

    var owner = findOwnerRenderer(data);
    var channel = normalizeSpace(textOf(owner && owner.title));
    if (!channel) channel = normalizeSpace(textOf(getPath(data, ['metadata', 'channelMetadataRenderer', 'title'])));
    if (!channel) channel = fallbackChannel;

    var stream = makeStream(videoId, title || null, viewerCount, channel);
    return { streams: [stream], channel: stream.channel };
  }

  function detectBrowse(data, fallbackChannel) {
    var channel = getChannelTitle(data) || fallbackChannel;
    var tabs = getTabRenderers(data);
    var streamsById = {};
    var order = [];

    for (var t = 0; t < tabs.length; t++) {
      var items = [];
      collectItemsFromNode(tabs[t].content, items);

      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        if (!itemIsLive(item)) continue;

        var videoId = chooseVideoId(item);
        if (!videoId) continue;

        var title = getTitleFromItem(item);
        var viewerCount = getViewerCountFromItem(item);

        if (!streamsById[videoId]) {
          streamsById[videoId] = makeStream(videoId, title, viewerCount, channel);
          order.push(videoId);
        } else {
          var existing = streamsById[videoId];
          if (!existing.title && title) existing.title = title;
          if (existing.viewerCount == null && viewerCount != null) existing.viewerCount = viewerCount;
          if (!existing.channel && channel) existing.channel = channel;
        }
      }
    }

    return {
      streams: order.map(function (id) { return streamsById[id]; }),
      channel: order.length ? streamsById[order[0]].channel : null
    };
  }

  function detectFromPlayerOnly(player, fallbackChannel) {
    if (!isRecord(player)) return { streams: [], channel: null };

    var videoId = getPath(player, ['videoDetails', 'videoId']);
    if (!isValidVideoId(videoId)) return { streams: [], channel: null };

    var isLive = getPath(player, ['videoDetails', 'isLive']) === true ||
      getPath(player, ['microformat', 'playerMicroformatRenderer', 'liveBroadcastDetails', 'isLiveNow']) === true;
    if (!isLive) return { streams: [], channel: null };

    var title = normalizeSpace(textOf(getPath(player, ['videoDetails', 'title']))) || null;
    var channel = normalizeSpace(textOf(getPath(player, ['microformat', 'playerMicroformatRenderer', 'ownerChannelName']))) || fallbackChannel;
    var stream = makeStream(videoId, title, null, channel);
    return { streams: [stream], channel: stream.channel };
  }

  function detectFromData(data, player, fallbackChannel) {
    var watchContents = getPath(data, ['contents', 'twoColumnWatchNextResults']) ||
      getPath(data, ['contents', 'singleColumnWatchNextResults']);
    var endpoint = getPath(data, ['currentVideoEndpoint']);

    if (watchContents || endpoint) {
      return detectWatch(data, player, fallbackChannel);
    }

    return detectBrowse(data, fallbackChannel);
  }

  function noLiveResult(checkedAt) {
    return {
      isLive: false,
      channel: null,
      videoId: null,
      title: null,
      viewerCount: null,
      status: null,
      url: null,
      streams: [],
      checkedAt: checkedAt
    };
  }

  function detectLatestStreamFromHtml(html, options) {
    var checkedAt = new Date().toISOString();
    var opts = isRecord(options) ? options : {};
    var fallbackChannel = normalizeChannel(opts.channel || opts.channelId || opts.identifier || null);

    try {
      var data = extractJson(html, 'ytInitialData');
      if (!data) return null;

      // /streams normally renders the channel tabs. If YouTube redirects it
      // to a watch page for a current live, expose that current video too.
      var player = extractJson(html, 'ytInitialPlayerResponse');
      var watch = detectWatch(data, player, fallbackChannel);
      if (watch.streams.length) {
        var liveStream = watch.streams[0];
        return {
          channel: liveStream.channel,
          videoId: liveStream.videoId,
          title: liveStream.title,
          viewerCount: liveStream.viewerCount,
          isLive: true,
          status: 'LIVE',
          url: liveStream.url,
          checkedAt: checkedAt
        };
      }

      var latest = detectLatestStream(data, fallbackChannel);
      if (!latest) return null;
      latest.checkedAt = checkedAt;
      return latest;
    } catch (error) {
      return null;
    }
  }

  function detectFromHtml(html, options) {
    var checkedAt = new Date().toISOString();
    var opts = isRecord(options) ? options : {};
    var fallbackChannel = normalizeChannel(opts.channel || opts.channelId || opts.identifier || null);
    var detected = { streams: [], channel: null };

    try {
      var data = extractJson(html, 'ytInitialData');
      var player = extractJson(html, 'ytInitialPlayerResponse');

      if (data) detected = detectFromData(data, player, fallbackChannel);
      else if (player) detected = detectFromPlayerOnly(player, fallbackChannel);
    } catch (error) {
      detected = { streams: [], channel: null };
    }

    var streams = Array.isArray(detected.streams) ? detected.streams.filter(function (stream) {
      return stream && isValidVideoId(stream.videoId);
    }) : [];

    if (!streams.length) return noLiveResult(checkedAt);

    var primary = streams[0];
    return {
      isLive: true,
      channel: primary.channel || detected.channel || fallbackChannel || null,
      videoId: primary.videoId,
      title: primary.title || null,
      viewerCount: primary.viewerCount == null ? null : primary.viewerCount,
      status: 'LIVE',
      url: primary.url,
      streams: streams,
      checkedAt: checkedAt
    };
  }

  return {
    detectFromHtml: detectFromHtml,
    detectLatestStreamFromHtml: detectLatestStreamFromHtml,
    extractJson: extractJson,
    parseViewerCount: parseViewerCount
  };
});
