// content/content.js
// Injected into supported pages to detect and blur spoilers
// SECURITY: All content is treated as untrusted text. No innerHTML from user data.
'use strict';

// ─── Constants ─────────────────────────────────────────────────────────────
const CLASS_BLURRED   = 'sb-blurred';
const CLASS_REVEALED  = 'sb-revealed';
const CLASS_OVERLAY   = 'sb-overlay';
const CLASS_OVERLAY_LAYER = 'sb-overlay-layer';

// ─── Platform detection ────────────────────────────────────────────────────
const PLATFORM = (() => {
  const h = location.hostname;
  if (h.includes('youtube.com'))  return 'youtube';
  if (h.includes('reddit.com'))   return 'reddit';
  if (h.includes('x.com') || h.includes('twitter.com')) return 'twitter';
  return null;
})();

// ─── Platform-specific selectors ──────────────────────────────────────────
const SELECTORS = {
  youtube: [
    'ytd-comment-renderer #content-text',
    'ytd-video-renderer #video-title',
    'ytd-compact-video-renderer #video-title',
    'ytd-rich-item-renderer #video-title',
    'ytd-notification-renderer .message',
    'yt-formatted-string.content-preview-text',
    // Current ("lockup view model") YouTube redesign — replaces ytd-rich-item-renderer
    // titles on home/search/sidebar grids as of 2025-2026.
    'a.ytLockupMetadataViewModelTitle',
  ],
  reddit: [
    '[data-testid="post-container"] h3',
    '[data-testid="comment"] p',
    '.Post h3',
    '.Comment p',
    '.title a.title',
    '.usertext-body p',
  ],
  twitter: [
    '[data-testid="tweetText"]',
    '[data-testid="cellInnerDiv"] span',
  ],
};

// On YouTube, a matched title should blur the whole card (incl. thumbnail),
// not just the text node. Comments/notifications have no associated media.
const CARD_SELECTORS = {
  youtube: [
    'yt-lockup-view-model',
    'ytd-video-renderer',
    'ytd-compact-video-renderer',
    'ytd-rich-item-renderer',
  ],
};

// ─── State ─────────────────────────────────────────────────────────────────
let state = {
  keywords: [],
  isEnabled: true,
  blurStrength: 8,
  revealOnHover: false,
};
let observer = null;
let debounceTimer = null;

// target element -> { term, text, overlay, revealed, hoverHandlers }
const tracked = new WeakMap();
let rafHandle = null;

// ─── Utilities ─────────────────────────────────────────────────────────────
function buildKeywordRegex(term) {
  if (!term || typeof term !== 'string') return null;
  const trimmed = term.trim();
  if (trimmed.length === 0 || trimmed.length > 100) return null;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    return new RegExp(`(?<![\\w])${escaped}(?![\\w])`, 'iu');
  } catch {
    return null;
  }
}

function getTextContent(el) {
  return el.textContent || '';
}

function resolveBlurTarget(el) {
  const cardSelectors = CARD_SELECTORS[PLATFORM];
  if (!cardSelectors) return el;
  for (const sel of cardSelectors) {
    const card = el.closest(sel);
    if (card) return card;
  }
  return el;
}

// ─── Overlay layer (appended to body, never touches the host page's tree) ──
function getOverlayLayer() {
  let layer = document.getElementById('sb-overlay-layer-root');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'sb-overlay-layer-root';
    layer.className = CLASS_OVERLAY_LAYER;
    document.body.appendChild(layer);
  }
  return layer;
}

function createOverlay(matchedTerm) {
  const overlay = document.createElement('div');
  overlay.className = CLASS_OVERLAY;
  overlay.setAttribute('role', 'button');
  overlay.setAttribute('tabindex', '0');
  overlay.setAttribute('aria-label', 'Spoiler hidden. Click to reveal.');

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'sb-icon');
  svg.setAttribute('aria-hidden', 'true');

  const path1 = document.createElementNS(svgNS, 'path');
  path1.setAttribute('d', 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24');
  path1.setAttribute('stroke', 'white');
  path1.setAttribute('stroke-width', '2');
  path1.setAttribute('stroke-linecap', 'round');
  path1.setAttribute('fill', 'none');

  const path2 = document.createElementNS(svgNS, 'path');
  path2.setAttribute('d', 'M1 1l22 22');
  path2.setAttribute('stroke', 'white');
  path2.setAttribute('stroke-width', '2');
  path2.setAttribute('stroke-linecap', 'round');
  path2.setAttribute('fill', 'none');

  svg.appendChild(path1);
  svg.appendChild(path2);

  const label = document.createElement('span');
  label.className = 'sb-label';
  label.appendChild(document.createTextNode('Spoiler hidden'));

  const termHint = document.createElement('span');
  termHint.className = 'sb-matched-term';
  termHint.textContent = matchedTerm; // SAFE: textContent only

  const btn = document.createElement('button');
  btn.className = 'sb-reveal-btn';
  btn.type = 'button';
  btn.textContent = 'Reveal';

  label.appendChild(termHint);
  overlay.appendChild(svg);
  overlay.appendChild(label);
  overlay.appendChild(btn);

  return overlay;
}

function positionOverlay(target, overlay) {
  const rect = target.getBoundingClientRect();
  overlay.style.top    = `${rect.top}px`;
  overlay.style.left   = `${rect.left}px`;
  overlay.style.width  = `${rect.width}px`;
  overlay.style.height = `${rect.height}px`;
  // While hover-reveal is temporarily hiding the overlay, leave display alone —
  // otherwise this runs every animation frame and instantly undoes the hide.
  if (overlay.__sbHoverHidden) return;
  // hide entirely if target is off-screen/zero-sized (e.g. display:none ancestor)
  overlay.style.display = (rect.width === 0 && rect.height === 0) ? 'none' : '';
}

function syncOverlays() {
  rafHandle = null;
  let anyActive = false;
  document.querySelectorAll(`.${CLASS_OVERLAY}[data-sb-active="true"]`).forEach((overlay) => {
    const target = overlay.__sbTarget;
    if (!target || !document.contains(target)) {
      removeTracking(target);
      return;
    }
    positionOverlay(target, overlay);
    anyActive = true;
  });
  if (anyActive) scheduleSync();
}

function scheduleSync() {
  if (rafHandle !== null) return;
  rafHandle = requestAnimationFrame(syncOverlays);
}

function onViewportChange() {
  scheduleSync();
}

window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
window.addEventListener('resize', onViewportChange, { passive: true });

// ─── Tracking / blur lifecycle ──────────────────────────────────────────────
function removeTracking(target) {
  if (!target) return;
  const info = tracked.get(target);
  if (!info) return;
  if (info.overlay && info.overlay.parentNode) info.overlay.parentNode.removeChild(info.overlay);
  if (info.hoverHandlers) {
    if (info.overlay) info.overlay.removeEventListener('mouseenter', info.hoverHandlers.enter);
    target.removeEventListener('mouseleave', info.hoverHandlers.leave);
  }
  target.classList.remove(CLASS_BLURRED, CLASS_REVEALED);
  target.style.removeProperty('--sb-blur');
  tracked.delete(target);
}

function applyBlur(target, matchedTerm, matchedText) {
  target.classList.add(CLASS_BLURRED);
  target.style.setProperty('--sb-blur', `${state.blurStrength}px`);

  const overlay = createOverlay(matchedTerm);
  overlay.__sbTarget = target;
  overlay.setAttribute('data-sb-active', 'true');
  getOverlayLayer().appendChild(overlay);
  positionOverlay(target, overlay);
  scheduleSync();

  function revealSpoiler(e) {
    e.stopPropagation();
    target.classList.remove(CLASS_BLURRED);
    target.classList.add(CLASS_REVEALED);
    overlay.removeAttribute('data-sb-active');
    overlay.style.display = 'none';
    const info = tracked.get(target);
    if (info) info.revealed = true;
  }
  overlay.addEventListener('click', revealSpoiler, { once: true });
  overlay.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') revealSpoiler(e);
  }, { once: true });

  // Note: the overlay floats on top of `target` (max z-index, pointer-events: auto),
  // so `target` itself never receives mouse events while the overlay is showing.
  // Hover-reveal must therefore listen on the overlay (enter) and on `target`
  // (leave) — once the overlay is hidden, `target` becomes the topmost element
  // and will correctly receive the mouseleave when the cursor exits it.
  let hoverHandlers = null;
  if (state.revealOnHover) {
    const enter = () => {
      const info = tracked.get(target);
      if (info && info.revealed) return;
      target.classList.remove(CLASS_BLURRED);
      overlay.__sbHoverHidden = true;
      overlay.style.display = 'none';
    };
    const leave = () => {
      const info = tracked.get(target);
      if (info && info.revealed) return;
      target.classList.add(CLASS_BLURRED);
      overlay.__sbHoverHidden = false;
      overlay.style.display = '';
    };
    overlay.addEventListener('mouseenter', enter);
    target.addEventListener('mouseleave', leave);
    hoverHandlers = { enter, leave };
  }

  tracked.set(target, {
    term: matchedTerm,
    text: matchedText,
    overlay,
    revealed: false,
    hoverHandlers,
  });
}

// ─── Core Scanner ──────────────────────────────────────────────────────────
function scanPage() {
  if (!state.isEnabled || !PLATFORM) return;

  const activeKeywords = state.keywords
    .filter(k => k.enabled && k.term && k.term.trim().length > 0)
    .map(k => ({ ...k, regex: buildKeywordRegex(k.term) }))
    .filter(k => k.regex !== null);

  const selectors = SELECTORS[PLATFORM];
  if (!selectors || selectors.length === 0) return;

  let matchCount = 0;

  selectors.forEach(selector => {
    let elements;
    try {
      elements = document.querySelectorAll(selector);
    } catch {
      return;
    }
    elements.forEach(el => {
      const text = getTextContent(el);
      let matchedTerm = null;
      if (activeKeywords.length > 0 && text) {
        for (const kw of activeKeywords) {
          if (kw.regex.test(text)) {
            matchedTerm = kw.term.trim();
            break;
          }
        }
      }

      // Resolve once: for YouTube card selectors this walks up to the tile,
      // for everything else it's just `el` itself.
      const target = resolveBlurTarget(el);
      const info = tracked.get(target);

      if (matchedTerm) {
        if (info && info.revealed) {
          // User explicitly revealed this one — stay revealed until the page
          // is refreshed, even if the underlying node's text shifts slightly.
          info.text = text;
          matchCount++;
          return;
        }
        if (info && info.text === text && info.term === matchedTerm) {
          matchCount++;
          return; // already correctly tracked, nothing to do
        }
        // Either untracked, or tracked for stale/different content
        // (e.g. a recycled node reused for a different video) — reset & reapply.
        if (info) removeTracking(target);
        applyBlur(target, matchedTerm, text);
        matchCount++;
      } else if (info && info.text !== text) {
        // Was matched before but the live text changed and no longer matches
        // any keyword — node was recycled for unrelated content. Clear it.
        removeTracking(target);
      }
    });
  });

  if (matchCount > 0) {
    chrome.runtime.sendMessage({ type: 'SPOILERS_FOUND', count: matchCount }).catch(() => {});
  }
}

function clearAllTracking() {
  document.querySelectorAll(`.${CLASS_OVERLAY}[data-sb-active="true"]`).forEach((overlay) => {
    if (overlay.__sbTarget) removeTracking(overlay.__sbTarget);
  });
  // Safety net for any overlays left without an active flag.
  const layer = document.getElementById('sb-overlay-layer-root');
  if (layer) layer.textContent = '';
}

// ─── MutationObserver ──────────────────────────────────────────────────────
function startObserver() {
  if (observer) observer.disconnect();
  observer = new MutationObserver(() => {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(scanPage, 300);
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}

function stopObserver() {
  if (observer) {
    observer.disconnect();
    observer = null;
  }
  clearTimeout(debounceTimer);
}

// ─── Settings Sync ─────────────────────────────────────────────────────────
async function loadSettings() {
  const data = await chrome.storage.sync.get(['keywords', 'isEnabled', 'blurStrength', 'revealOnHover']);
  state.keywords      = Array.isArray(data.keywords)         ? data.keywords      : [];
  state.isEnabled     = typeof data.isEnabled === 'boolean'  ? data.isEnabled     : true;
  state.blurStrength  = typeof data.blurStrength === 'number'? data.blurStrength  : 8;
  state.revealOnHover = typeof data.revealOnHover === 'boolean' ? data.revealOnHover : false;
}

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== 'sync') return;

  let needsRescan = false;

  if ('keywords' in changes) {
    state.keywords = changes.keywords.newValue ?? [];
    needsRescan = true;
  }
  if ('isEnabled' in changes) {
    state.isEnabled = changes.isEnabled.newValue ?? true;
    needsRescan = true;
  }
  if ('blurStrength' in changes) {
    state.blurStrength = changes.blurStrength.newValue ?? 8;
    document.querySelectorAll(`.${CLASS_BLURRED}`).forEach(el => {
      el.style.setProperty('--sb-blur', `${state.blurStrength}px`);
    });
  }
  if ('revealOnHover' in changes) {
    state.revealOnHover = changes.revealOnHover.newValue ?? false;
    needsRescan = true;
  }

  if (!state.isEnabled) {
    stopObserver();
    clearAllTracking();
  } else if (needsRescan) {
    clearAllTracking();
    scanPage();
    startObserver();
  }
});

// ─── Init ──────────────────────────────────────────────────────────────────
async function init() {
  if (!PLATFORM) return;
  await loadSettings();
  if (state.isEnabled) {
    scanPage();
    startObserver();
  }
}

init().catch((err) => {
  console.warn('[SpoilerBlocker] Init error:', err);
});
