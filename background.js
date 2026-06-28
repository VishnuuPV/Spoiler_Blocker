// background.js
// Service worker — Manifest V3
// NO network requests, NO external calls
'use strict';

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    await chrome.storage.sync.set({
      keywords: [],
      isEnabled: true,
      blurStrength: 8,
      revealOnHover: false,
    });
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!sender.tab) return false;
  if (message.type === 'SPOILERS_FOUND') {
    const count = Math.min(message.count, 99);
    const text = count > 0 ? String(count) : '';
    chrome.action.setBadgeText({ text, tabId: sender.tab.id });
    chrome.action.setBadgeBackgroundColor({ color: '#E53E3E', tabId: sender.tab.id });
    sendResponse({ ok: true });
  }
  return false;
});
