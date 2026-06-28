// popup/popup.js
// Handles all popup UI interaction and storage operations.
// SECURITY: all user input is sanitized; DOM is built via createElement/textContent.
'use strict';

const MAX_KEYWORDS    = 50;
const MAX_TERM_LENGTH = 100;
const MIN_TERM_LENGTH = 1;

let lastRenderedCount = null; // null = not yet rendered (skip bump animation on first paint)

async function getSettings() {
  return chrome.storage.sync.get(['keywords', 'isEnabled', 'blurStrength', 'revealOnHover']);
}

async function saveSettings(patch) {
  return chrome.storage.sync.set(patch);
}

function validateTerm(raw) {
  if (typeof raw !== 'string') return { ok: false, error: 'Invalid input.' };
  const term = raw.trim();
  if (term.length < MIN_TERM_LENGTH) {
    return { ok: false, error: 'Please enter a keyword.' };
  }
  if (term.length > MAX_TERM_LENGTH) {
    return { ok: false, error: `Keyword must be under ${MAX_TERM_LENGTH} characters.` };
  }
  if (/[\x00-\x1F\x7F]/.test(term)) {
    return { ok: false, error: 'Invalid characters in keyword.' };
  }
  return { ok: true, term };
}

function generateId() {
  return crypto.randomUUID();
}

// ─── Keyword item DOM ────────────────────────────────────────────────────
function createKeywordItem(kw) {
  const li = document.createElement('li');
  li.className = 'sb-keyword-item';
  li.setAttribute('data-id', kw.id);
  li.setAttribute('role', 'listitem');

  const toggle = document.createElement('input');
  toggle.type    = 'checkbox';
  toggle.checked = kw.enabled !== false;
  toggle.className = 'sb-kw-toggle';
  toggle.setAttribute('aria-label', `Toggle blocking for ${kw.term}`);
  toggle.addEventListener('change', () => toggleKeyword(kw.id, toggle.checked));

  const label = document.createElement('span');
  label.className   = 'sb-kw-label';
  label.textContent = kw.term; // SAFE: textContent only

  const del = document.createElement('button');
  del.type      = 'button';
  del.className = 'sb-kw-delete';
  del.setAttribute('aria-label', `Remove ${kw.term}`);
  del.textContent = '×';
  del.addEventListener('click', () => deleteKeyword(kw.id));

  li.appendChild(toggle);
  li.appendChild(label);
  li.appendChild(del);
  return li;
}

/**
 * Plays the shake/shrink exit animation on a keyword tag, then removes it
 * from the DOM. Resolves once the element is gone.
 */
function playExitAnimation(li) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      li.remove();
      resolve();
    };
    li.addEventListener('animationend', finish, { once: true });
    setTimeout(finish, 400); // fallback in case the animation event never fires
    li.classList.add('sb-kw-removing');
  });
}

/**
 * Incrementally syncs the <ul> with the current keyword list instead of
 * clearing and rebuilding it, so only newly-added tags play the entrance
 * animation and reordering/updates don't replay it.
 */
async function renderKeywordList() {
  const { keywords = [] } = await getSettings();
  const list   = document.getElementById('keywordList');
  const empty  = document.getElementById('emptyState');
  const countEl = document.getElementById('keywordCount');

  empty.style.display = keywords.length === 0 ? 'block' : 'none';
  list.style.display  = keywords.length === 0 ? 'none'  : 'block';

  const existing = new Map();
  list.querySelectorAll('.sb-keyword-item').forEach((li) => {
    existing.set(li.getAttribute('data-id'), li);
  });

  const seenIds = new Set();
  keywords.forEach((kw) => {
    seenIds.add(kw.id);
    let li = existing.get(kw.id);
    if (!li) {
      li = createKeywordItem(kw);
      li.classList.add('sb-kw-new');
      list.appendChild(li);
    } else {
      const toggle = li.querySelector('.sb-kw-toggle');
      const label  = li.querySelector('.sb-kw-label');
      const del    = li.querySelector('.sb-kw-delete');
      toggle.checked = kw.enabled !== false;
      toggle.setAttribute('aria-label', `Toggle blocking for ${kw.term}`);
      label.textContent = kw.term;
      del.setAttribute('aria-label', `Remove ${kw.term}`);
      list.appendChild(li); // re-append to fix ordering; moving a node doesn't replay CSS animations
    }
  });

  // Safety net: drop any stale tags not present in storage (e.g. settings synced from elsewhere)
  existing.forEach((li, id) => {
    if (!seenIds.has(id)) li.remove();
  });

  countEl.textContent = keywords.length.toString();
  if (lastRenderedCount !== null && keywords.length > lastRenderedCount) {
    countEl.classList.remove('sb-bump');
    void countEl.offsetWidth; // restart animation if it's already mid-bump
    countEl.classList.add('sb-bump');
  }
  lastRenderedCount = keywords.length;

  const clearAllBtn = document.getElementById('clearAllBtn');
  clearAllBtn.disabled = keywords.length === 0;
}

async function addKeyword(rawTerm) {
  const hint = document.getElementById('inputHint');
  hint.textContent = '';
  hint.className = 'sb-hint';

  const validation = validateTerm(rawTerm);
  if (!validation.ok) {
    hint.textContent = validation.error;
    hint.classList.add('sb-hint-error');
    return;
  }
  const { term } = validation;

  const { keywords = [] } = await getSettings();

  const duplicate = keywords.some(k => k.term.toLowerCase() === term.toLowerCase());
  if (duplicate) {
    hint.textContent = `"${term}" is already in your list.`;
    hint.classList.add('sb-hint-error');
    return;
  }

  if (keywords.length >= MAX_KEYWORDS) {
    hint.textContent = `You can add up to ${MAX_KEYWORDS} keywords.`;
    hint.classList.add('sb-hint-error');
    return;
  }

  const newKeyword = { id: generateId(), term, enabled: true };
  const updated = [...keywords, newKeyword];
  await saveSettings({ keywords: updated });

  document.getElementById('keywordInput').value = '';
  hint.textContent = `"${term}" added.`;
  hint.classList.add('sb-hint-success');

  await renderKeywordList();
}

async function deleteKeyword(id) {
  const list = document.getElementById('keywordList');
  const li = list.querySelector(`[data-id="${CSS.escape(id)}"]`);
  if (li) {
    await playExitAnimation(li);
  }
  const { keywords = [] } = await getSettings();
  const updated = keywords.filter(k => k.id !== id);
  await saveSettings({ keywords: updated });
  await renderKeywordList();
}

async function clearAllKeywords() {
  const list = document.getElementById('keywordList');
  const items = Array.from(list.querySelectorAll('.sb-keyword-item'));
  await Promise.all(items.map(playExitAnimation));
  await saveSettings({ keywords: [] });
  await renderKeywordList();
}

async function toggleKeyword(id, enabled) {
  const { keywords = [] } = await getSettings();
  const updated = keywords.map(k => k.id === id ? { ...k, enabled } : k);
  await saveSettings({ keywords: updated });
}

async function handleGlobalToggle(checked) {
  await saveSettings({ isEnabled: checked });
  document.querySelector('.sb-popup').classList.toggle('sb-disabled', !checked);
}

async function handleBlurStrength(value) {
  const num = parseInt(value, 10);
  if ([4, 8, 12].includes(num)) {
    await saveSettings({ blurStrength: num });
  }
}

async function handleRevealOnHover(checked) {
  await saveSettings({ revealOnHover: checked });
}

async function init() {
  const settings = await getSettings();

  document.querySelector('.sb-popup').classList.toggle('sb-disabled', settings.isEnabled === false);

  const globalToggle = document.getElementById('globalToggle');
  globalToggle.checked = settings.isEnabled !== false;
  globalToggle.addEventListener('change', () => handleGlobalToggle(globalToggle.checked));

  const blurSelect = document.getElementById('blurStrength');
  blurSelect.value = String(settings.blurStrength ?? 8);
  blurSelect.addEventListener('change', () => handleBlurStrength(blurSelect.value));

  const hoverToggle = document.getElementById('revealOnHover');
  hoverToggle.checked = settings.revealOnHover === true;
  hoverToggle.addEventListener('change', () => handleRevealOnHover(hoverToggle.checked));

  const input = document.getElementById('keywordInput');
  const addBtn = document.getElementById('addBtn');
  addBtn.addEventListener('click', () => addKeyword(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addKeyword(input.value);
  });

  const clearAllBtn = document.getElementById('clearAllBtn');
  clearAllBtn.addEventListener('click', () => clearAllKeywords());

  await renderKeywordList();
  input.focus();
}

document.addEventListener('DOMContentLoaded', () => {
  init().catch((err) => console.error('[SpoilerBlocker] Popup init error:', err));
});
