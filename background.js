/**
 * YTSubs Folders — background script
 *
 * Minimal background worker.  Its only job is to relay "FOLDERS_UPDATED"
 * messages from the popup to the active YouTube tab so the content script
 * can re-render without a page reload.
 */

"use strict";

browser.runtime.onMessage.addListener(async (message, sender) => {
  if (message.type !== "FOLDERS_UPDATED") return;

  // Find all YouTube tabs and notify them
  const tabs = await browser.tabs.query({ url: "*://www.youtube.com/*" });
  for (const tab of tabs) {
    browser.tabs.sendMessage(tab.id, { type: "FOLDERS_UPDATED" }).catch(() => {
      // Tab may not have the content script yet; ignore silently
    });
  }
});
