"use strict";

// ─── Selectors ────────────────────────────────────────────────────────────────

const SUBS_SECTION_SELECTOR    = "ytd-guide-subscriptions-section-renderer";
const SECTION_SELECTOR         = "ytd-guide-section-renderer";
const COLLAPSIBLE_SELECTOR     = "ytd-guide-collapsible-section-entry-renderer";
const COLLAPSIBLE_ALT_SELECTOR = "ytd-guide-collapsible-entry-renderer";
const ENTRY_SELECTOR           = "ytd-guide-entry-renderer";
const SIDEBAR_ID               = "guide-inner-content";
const OWNED_ATTR               = "data-ytsf-managed";

// ─── Locale strings for subscription section heading detection ────────────────

const SUB_SECTION_TITLES = [
  "subscriptions",
  "チャンネル登録", "구독", "订阅", "訂閱",
  "abonnements", "abonnamentos", "abonnementen",
  "suscripciones", "iscrizioni", "inscrições",
  "подписки", "abonelikler", "obserwowane",
];

// ─── State ────────────────────────────────────────────────────────────────────

let folders           = {};
let channelInfo       = {};   // persisted: channelId → { name, href, avatarUrl }
let subs              = [];   // [{ id, name, href, avatarUrl, element|null }]
let observer          = null;
let renderScheduled   = false;
let rendering         = false;
const avatarCache     = {};   // channelId → URL, populated from DOM parsing this session

// ─── Storage ──────────────────────────────────────────────────────────────────

async function loadFolders() {
  const result = await browser.storage.local.get("folders");
  folders = result.folders || {};
}

async function saveFolders() {
  await browser.storage.local.set({ folders });
}

async function loadChannelInfo() {
  const result = await browser.storage.local.get("channelInfo");
  channelInfo = result.channelInfo || {};
}

async function saveChannelInfo() {
  await browser.storage.local.set({ channelInfo });
}

function updateChannelInfoFromSubs(subsArray) {
  let changed = false;
  for (const sub of subsArray) {
    const avatarUrl = normaliseAvatarUrl(sub.avatarUrl || "") || avatarCache[sub.id] || "";
    const existing  = channelInfo[sub.id];
    if (!existing
      || existing.name !== sub.name
      || (avatarUrl && existing.avatarUrl !== avatarUrl)) {
      channelInfo[sub.id] = {
        name:      sub.name,
        href:      sub.href,
        avatarUrl: avatarUrl || existing?.avatarUrl || "",
      };
      changed = true;
    }
  }
  return changed;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function normaliseAvatarUrl(url) {
  if (!url || url.startsWith("data:")) return "";
  if (url.startsWith("//")) return "https:" + url;
  if (url.startsWith("http")) return url;
  return "";
}

function isChannelHref(href) {
  return typeof href === "string" && (
    href.startsWith("/@") ||
    href.includes("/channel/") ||
    href.includes("/user/")
  );
}

function isSubsTitle(text) {
  const lower = text.trim().toLowerCase();
  return SUB_SECTION_TITLES.some(t => lower.includes(t.toLowerCase()));
}

// ─── Data source 1: ytInitialGuideData ───────────────────────────────────────
// NOTE: content scripts run in an isolated sandbox; wrappedJSObject accesses
// the real page window where YouTube sets its globals.

function readSubsFromGuideData() {
  try {
    const pageWin   = window.wrappedJSObject ?? window;
    const guideData = pageWin.ytInitialGuideData;
    if (!guideData?.items) return null;

    const results = [];
    for (const item of guideData.items) {
      const section = item.guideSubscriptionsSectionRenderer;
      if (!section?.items) continue;

      for (const si of section.items) {
        if (si.guideEntryRenderer) {
          const parsed = parseGuideEntryRenderer(si.guideEntryRenderer);
          if (parsed) results.push(parsed);
        } else if (si.guideCollapsibleEntryRenderer) {
          for (const ei of (si.guideCollapsibleEntryRenderer.expandableItems || [])) {
            if (ei.guideEntryRenderer) {
              const parsed = parseGuideEntryRenderer(ei.guideEntryRenderer);
              if (parsed) results.push(parsed);
            }
          }
        }
      }
      if (results.length) break;
    }
    return results.length ? results : null;
  } catch {
    return null;
  }
}

function parseGuideEntryRenderer(renderer) {
  try {
    const id = renderer?.entryData?.guideEntryData?.guideEntryId;
    if (!id || !isChannelHref(id)) return null;

    const name = renderer.formattedTitle?.simpleText
      ?? renderer.formattedTitle?.runs?.[0]?.text
      ?? renderer.title
      ?? "";
    if (!name) return null;

    const avatarUrl = normaliseAvatarUrl(
      renderer.thumbnail?.thumbnails?.[0]?.url || ""
    );
    return { id: id.replace(/\/$/, ""), name, href: id, avatarUrl, element: null };
  } catch {
    return null;
  }
}

// ─── Data source 2: DOM scraping ─────────────────────────────────────────────

function findSubscriptionSection() {
  const dedicated = document.querySelector(SUBS_SECTION_SELECTOR);
  if (dedicated) return dedicated;

  for (const sel of [COLLAPSIBLE_SELECTOR, COLLAPSIBLE_ALT_SELECTOR]) {
    for (const el of document.querySelectorAll(sel)) {
      const t = el.querySelector("#expander-title, .title, yt-formatted-string");
      if (t && isSubsTitle(t.textContent)) {
        const parent = el.closest(SECTION_SELECTOR) || el.parentElement;
        if (parent) parent._ytsfCollapsibleHeader = el;
        return parent || el;
      }
    }
  }

  for (const section of document.querySelectorAll(SECTION_SELECTOR)) {
    const t = section.querySelector("yt-formatted-string.title, #title, h3, [slot='header']");
    if (t && isSubsTitle(t.textContent)) return section;
  }

  const feedAnchor = document.querySelector('a[href="/feed/subscriptions"]');
  if (feedAnchor) {
    let el = feedAnchor.parentElement;
    while (el && el !== document.body) {
      if (el.querySelectorAll(ENTRY_SELECTOR).length >= 2) return el;
      el = el.parentElement;
    }
  }

  return null;
}

function parseSubsFromDOM(section) {
  const results = [];
  for (const el of section.querySelectorAll(ENTRY_SELECTOR)) {
    const anchor = el.querySelector("a#endpoint, a");
    if (!anchor) continue;
    const href = anchor.getAttribute("href") || "";
    if (!isChannelHref(href)) continue;

    const id     = href.replace(/\/$/, "");
    const nameEl = el.querySelector("#title, yt-formatted-string.title, .title");
    const name   = nameEl?.textContent?.trim() || anchor.textContent.trim();
    if (!name) continue;

    const img   = el.querySelector("img, yt-img-shadow img");
    const ytImg = el.querySelector("yt-img-shadow");
    const candidates = [
      img?.src,
      img?.getAttribute("data-thumb"),
      img?.getAttribute("data-src"),
      ytImg?.data?.thumbnails?.[0]?.url,
      ytImg?.data?.thumbnail?.thumbnails?.[0]?.url,
      el.data?.thumbnail?.thumbnails?.[0]?.url,
      el.__data?.data?.thumbnail?.thumbnails?.[0]?.url,
    ];
    const avatarUrl = normaliseAvatarUrl(
      candidates.find(u => u && !u.startsWith("data:")) || ""
    );
    if (avatarUrl) avatarCache[id] = avatarUrl;

    results.push({ id, name, href, avatarUrl, element: el });
  }
  return results;
}

// ─── Rendering ────────────────────────────────────────────────────────────────

function buildEntryEl(sub) {
  const a = document.createElement("a");
  a.className = "ytsf-entry";
  a.href = sub.href;
  a.dataset.channelId = sub.id;

  const ph = document.createElement("div");
  ph.className = "ytsf-entry-avatar-ph";

  let avatarUrl = normaliseAvatarUrl(sub.avatarUrl || "")
    || channelInfo[sub.id]?.avatarUrl
    || avatarCache[sub.id]
    || "";

  if (!avatarUrl && sub.element) {
    const img   = sub.element.querySelector("img");
    const ytImg = sub.element.querySelector("yt-img-shadow");
    const candidates = [
      img?.src,
      img?.getAttribute("data-thumb"),
      img?.getAttribute("data-src"),
      ytImg?.data?.thumbnails?.[0]?.url,
      ytImg?.data?.thumbnail?.thumbnails?.[0]?.url,
      sub.element.data?.thumbnail?.thumbnails?.[0]?.url,
      sub.element.__data?.data?.thumbnail?.thumbnails?.[0]?.url,
    ];
    avatarUrl = normaliseAvatarUrl(
      candidates.find(u => u && !u.startsWith("data:")) || ""
    );
  }

  if (avatarUrl) {
    const img = document.createElement("img");
    img.src = avatarUrl;
    img.alt = "";
    img.width = 24;
    img.height = 24;
    img.onerror = () => img.replaceWith(ph.cloneNode());
    a.appendChild(img);
  } else {
    a.appendChild(ph);
  }

  const span = document.createElement("span");
  span.className = "ytsf-entry-name";
  span.textContent = sub.name;
  a.appendChild(span);

  a.draggable = true;
  a.addEventListener("dragstart", (e) => {
    e.dataTransfer.setData("text/plain", sub.id);
    e.dataTransfer.effectAllowed = "move";
    a.classList.add("ytsf-dragging");
  });
  a.addEventListener("dragend", () => a.classList.remove("ytsf-dragging"));

  return a;
}


async function dropChannelOnFolder(channelId, targetFolderId) {
  if (!channelId) return;
  for (const folder of Object.values(folders)) {
    folder.channelIds = (folder.channelIds || []).filter(id => id !== channelId);
  }
  if (targetFolderId !== "__unorganised__" && folders[targetFolderId]) {
    folders[targetFolderId].channelIds.push(channelId);
  }
  // Snapshot the channel's metadata now while we have it in live subs.
  const sub = subs.find(s => s.id === channelId);
  if (sub) {
    const avatarUrl = normaliseAvatarUrl(sub.avatarUrl || "") || avatarCache[channelId] || "";
    channelInfo[channelId] = { name: sub.name, href: sub.href, avatarUrl };
    saveChannelInfo().catch(() => {});
  }
  await saveFolders();
  browser.runtime.sendMessage({ type: "FOLDERS_UPDATED" }).catch(() => {});
  refresh();
}

function buildFolderGroup(folderId, name, folderSubs, startOpen = false) {
  const group = document.createElement("div");
  group.className = "ytsf-folder";
  group.dataset.folderId = folderId;

  const storageKey = `ytsf-collapsed-${folderId}`;
  const savedState = sessionStorage.getItem(storageKey);
  const isOpen = savedState !== null ? savedState !== "1" : startOpen;

  const header = document.createElement("div");
  header.className = "ytsf-folder-header";

  const arrow = document.createElement("span");
  arrow.className = "ytsf-arrow";
  arrow.textContent = isOpen ? "▾" : "▸";

  const label = document.createElement("span");
  label.className = "ytsf-folder-name";
  label.textContent = name;

  const count = document.createElement("span");
  count.className = "ytsf-folder-count";
  count.textContent = folderSubs.length;

  header.appendChild(arrow);
  header.appendChild(label);
  header.appendChild(count);
  group.appendChild(header);

  const list = document.createElement("div");
  list.className = "ytsf-folder-entries";
  list.style.display = isOpen ? "" : "none";
  for (const sub of folderSubs) list.appendChild(buildEntryEl(sub));
  group.appendChild(list);

  header.addEventListener("click", () => {
    const open = list.style.display !== "none";
    list.style.display = open ? "none" : "";
    arrow.textContent = open ? "▸" : "▾";
    sessionStorage.setItem(storageKey, open ? "1" : "0");
  });

  header.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    header.classList.add("ytsf-drag-over");
  });
  header.addEventListener("dragleave", (e) => {
    if (!header.contains(e.relatedTarget)) header.classList.remove("ytsf-drag-over");
  });
  header.addEventListener("drop", (e) => {
    e.preventDefault();
    header.classList.remove("ytsf-drag-over");
    dropChannelOnFolder(e.dataTransfer.getData("text/plain"), folderId);
  });

  return group;
}


function renderFolders(section) {
  document.querySelectorAll(`[${OWNED_ATTR}]`).forEach(el => el.remove());

  // Build lookup from stored channelInfo (available immediately, no DOM deps),
  // then overlay with live subs which carry element refs and fresher avatars.
  const subMap = {};
  for (const [id, info] of Object.entries(channelInfo)) {
    subMap[id] = { id, ...info, element: null };
  }
  for (const sub of subs) {
    subMap[sub.id] = sub;
  }
  const assignedIds = new Set(Object.values(folders).flatMap(f => f.channelIds || []));

  const collapsibleHeader = section._ytsfCollapsibleHeader || null;
  const innerCollapsible  = section.querySelector(COLLAPSIBLE_ALT_SELECTOR) || null;

  // Hide all channel entries in the section, but preserve the /feed/subscriptions
  // navigation link — we're replacing the channel list with folders, not the nav button.
  const feedEntryEl = section.querySelector('a[href="/feed/subscriptions"]')
    ?.closest(ENTRY_SELECTOR);

  for (const entry of section.querySelectorAll(ENTRY_SELECTOR)) {
    if (entry !== feedEntryEl) entry.style.display = "none";
  }
  if (collapsibleHeader) collapsibleHeader.style.display = "none";
  if (innerCollapsible)  innerCollapsible.style.display  = "none";
  // Re-show the feed entry and its ancestors if they were caught by the above
  if (feedEntryEl) {
    feedEntryEl.style.display = "";
    let el = feedEntryEl.parentElement;
    while (el && el !== section) {
      if (el.style.display === "none") el.style.display = "";
      el = el.parentElement;
    }
  }

  const folderEntries = Object.entries(folders);
  if (folderEntries.length === 0) {
    for (const entry of section.querySelectorAll(ENTRY_SELECTOR)) {
      entry.style.display = "";
    }
    if (collapsibleHeader) collapsibleHeader.style.display = "";
    if (innerCollapsible)  innerCollapsible.style.display  = "";
    return;
  }

  const wrapper = document.createElement("div");
  wrapper.setAttribute(OWNED_ATTR, "1");
  wrapper.className = "ytsf-wrapper";

  for (const [folderId, folder] of folderEntries) {
    const folderSubs = (folder.channelIds || []).map(id => {
      if (subMap[id]) return subMap[id];
      // Channel not yet in channelInfo — derive name from handle as placeholder.
      const name = id.startsWith("/@") ? id.slice(2)
        : (id.match(/\/([^/]+)\/?$/) || [])[1] || id;
      return { id, name, href: id, avatarUrl: "", element: null };
    });
    wrapper.appendChild(buildFolderGroup(folderId, folder.name, folderSubs));
  }

  const unorganised = subs.filter(s => !assignedIds.has(s.id));
  if (unorganised.length) {
    wrapper.appendChild(buildFolderGroup("__unorganised__", "Unorganised", unorganised, true));
  }

  const insertContainer = collapsibleHeader?.parentElement ?? section;
  const insertBefore    = collapsibleHeader ?? null;
  if (insertBefore) {
    insertContainer.insertBefore(wrapper, insertBefore);
  } else {
    const firstEntry = insertContainer.querySelector(ENTRY_SELECTOR);
    insertContainer.insertBefore(wrapper, firstEntry ?? null);
  }

}

// ─── "Add to folder" button — channel pages and video watch pages ─────────────

function isVideoPage() {
  return location.pathname === "/watch";
}

function getChannelDataFromPage() {
  if (isVideoPage()) {
    // Pull channel info from the video owner block
    const ownerLink = document.querySelector(
      "ytd-video-owner-renderer a.yt-simple-endpoint[href]"
    );
    const href = ownerLink?.getAttribute("href") || "";
    if (!isChannelHref(href)) return null;
    const id = href.replace(/\/$/, "");

    const nameEl = document.querySelector(
      "ytd-video-owner-renderer ytd-channel-name yt-formatted-string"
    );
    const name = nameEl?.textContent?.trim()
      || (id.startsWith("/@") ? id.slice(2) : id.replace(/.*\//, ""));

    const avatarImg = document.querySelector(
      "ytd-video-owner-renderer yt-img-shadow#avatar img"
    );
    const avatarUrl = normaliseAvatarUrl(avatarImg?.src || "");

    return { id, name, href: id, avatarUrl };
  }

  // Channel page — derive from URL
  const m = location.pathname.match(/^\/((@[^/?#]+)|(channel\/[^/?#]+)|(user\/[^/?#]+))/);
  if (!m) return null;
  const id = "/" + m[1];

  const name = document.title.replace(/\s*[-–]\s*YouTube\s*$/, "").trim()
    || (id.startsWith("/@") ? id.slice(2) : id.replace(/.*\//, ""));

  let avatarUrl = "";
  try {
    const pageWin = window.wrappedJSObject ?? window;
    const header  = pageWin.ytInitialData?.header;
    const thumbs  = header?.c4TabbedHeaderRenderer?.avatar?.thumbnails
                 ?? header?.pageHeaderRenderer?.content?.pageHeaderViewModel
                      ?.image?.decoratedAvatarViewModel?.avatar?.avatarViewModel
                      ?.image?.sources;
    if (thumbs?.length) avatarUrl = normaliseAvatarUrl(thumbs[0].url || "");
  } catch {}

  if (!avatarUrl) {
    const img = document.querySelector(
      "#channel-header-container img#img, #avatar-container img, #channel-icon img"
    );
    avatarUrl = normaliseAvatarUrl(img?.src || "");
  }

  return { id, name, href: id, avatarUrl };
}

function shouldShowButton() {
  if (isVideoPage()) return true;
  return /^\/((@[^/?#]+)|(channel\/[^/?#]+)|(user\/[^/?#]+))/.test(location.pathname);
}

function updateAddToFolderBtn() {
  const btn = document.getElementById("ytsf-add-btn");
  if (!btn) return;
  const data = getChannelDataFromPage();
  if (!data) return;
  const found = Object.entries(folders).find(([, f]) => (f.channelIds || []).includes(data.id));
  btn.textContent = found ? `📁 ${found[1].name}` : "+ Add to folder";
  btn.classList.toggle("ytsf-add-btn--active", !!found);
}

function showFolderPicker(anchor, channelData) {
  document.getElementById("ytsf-picker")?.remove();

  const picker = document.createElement("div");
  picker.id        = "ytsf-picker";
  picker.className = "ytsf-picker";

  const currentId = Object.entries(folders)
    .find(([, f]) => (f.channelIds || []).includes(channelData.id))?.[0];

  const entries = Object.entries(folders);
  if (!entries.length) {
    const msg = document.createElement("div");
    msg.className   = "ytsf-picker-empty";
    msg.textContent = "No folders yet — create one in the extension popup.";
    picker.appendChild(msg);
  } else {
    for (const [folderId, folder] of entries) {
      const item = document.createElement("button");
      item.className   = "ytsf-picker-item" + (folderId === currentId ? " active" : "");
      item.textContent = (folderId === currentId ? "✓ " : "") + folder.name;
      item.addEventListener("click", async () => {
        picker.remove();
        if (folderId === currentId) return;
        for (const f of Object.values(folders)) {
          f.channelIds = (f.channelIds || []).filter(cid => cid !== channelData.id);
        }
        folders[folderId].channelIds.push(channelData.id);
        channelInfo[channelData.id] = {
          name: channelData.name, href: channelData.href, avatarUrl: channelData.avatarUrl,
        };
        await saveFolders();
        await saveChannelInfo();
        browser.runtime.sendMessage({ type: "FOLDERS_UPDATED" }).catch(() => {});
        updateAddToFolderBtn();
      });
      picker.appendChild(item);
    }

    if (currentId) {
      const sep = document.createElement("hr");
      sep.className = "ytsf-picker-sep";
      picker.appendChild(sep);

      const removeBtn = document.createElement("button");
      removeBtn.className   = "ytsf-picker-item ytsf-picker-item--remove";
      removeBtn.textContent = "Remove from folders";
      removeBtn.addEventListener("click", async () => {
        picker.remove();
        for (const f of Object.values(folders)) {
          f.channelIds = (f.channelIds || []).filter(cid => cid !== channelData.id);
        }
        await saveFolders();
        browser.runtime.sendMessage({ type: "FOLDERS_UPDATED" }).catch(() => {});
        updateAddToFolderBtn();
      });
      picker.appendChild(removeBtn);
    }
  }

  document.body.appendChild(picker);
  const rect = anchor.getBoundingClientRect();
  picker.style.top  = `${rect.bottom + window.scrollY + 6}px`;
  picker.style.left = `${rect.left  + window.scrollX}px`;

  const onOutside = (e) => {
    if (!picker.contains(e.target) && e.target !== anchor) {
      picker.remove();
      document.removeEventListener("click", onOutside, true);
    }
  };
  setTimeout(() => document.addEventListener("click", onOutside, true), 0);
}

function injectAddToFolderButton() {
  if (!shouldShowButton()) return;
  if (document.getElementById("ytsf-add-btn")) { updateAddToFolderBtn(); return; }

  const data = getChannelDataFromPage();
  if (!data) return;

  const btn = document.createElement("button");
  btn.id        = "ytsf-add-btn";
  btn.className = "ytsf-add-btn";

  const found = Object.entries(folders).find(([, f]) => (f.channelIds || []).includes(data.id));
  btn.textContent = found ? `📁 ${found[1].name}` : "+ Add to folder";
  if (found) btn.classList.add("ytsf-add-btn--active");

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (document.getElementById("ytsf-picker")) {
      document.getElementById("ytsf-picker").remove();
      return;
    }
    showFolderPicker(btn, getChannelDataFromPage());
  });

  if (isVideoPage()) {
    // Video page: insert after #subscribe-button inside the #owner block
    const subscribeBtn = document.querySelector("#owner #subscribe-button");
    if (!subscribeBtn) return;
    subscribeBtn.insertAdjacentElement("afterend", btn);
  } else {
    // Channel page new layout: yt-flexible-actions-view-model action bar
    const subscribeEl = document.querySelector(
      "yt-subscribe-button-view-model, ytd-subscribe-button-renderer, #subscribe-button"
    );
    if (!subscribeEl) return;
    const actionBar = subscribeEl.closest("yt-flexible-actions-view-model");
    if (actionBar) {
      const wrapper = document.createElement("div");
      wrapper.className = "ytFlexibleActionsViewModelAction";
      wrapper.appendChild(btn);
      actionBar.appendChild(wrapper);
    } else {
      subscribeEl.insertAdjacentElement("afterend", btn);
    }
  }
}

async function tryInjectButton(retries = 10) {
  if (!shouldShowButton()) return;
  if (document.getElementById("ytsf-add-btn")) { updateAddToFolderBtn(); return; }

  const anchor = isVideoPage()
    ? document.querySelector("#owner #subscribe-button, ytd-video-owner-renderer")
    : document.querySelector(
        "yt-subscribe-button-view-model, yt-flexible-actions-view-model, " +
        "ytd-subscribe-button-renderer, #subscribe-button, #header-buttons"
      );

  if (anchor) {
    await loadFolders();
    await loadChannelInfo();
    injectAddToFolderButton();
  } else if (retries > 0) {
    setTimeout(() => tryInjectButton(retries - 1), 500);
  }
}

// ─── Main refresh flow ────────────────────────────────────────────────────────

async function refresh() {
  if (renderScheduled || rendering) return;
  renderScheduled = true;
  await new Promise(r => setTimeout(r, 400));
  renderScheduled = false;
  if (rendering) return;

  await loadFolders();
  await loadChannelInfo();

  const section = findSubscriptionSection();
  if (!section) return;

  // ── Phase 1: fast render from stored channelInfo ───────────────────────────
  // Named folders render immediately without any DOM/network dependency.
  // The Unorganised group is skipped here (subs is empty until phase 2).
  rendering = true;
  observer?.disconnect();
  try {
    renderFolders(section);
  } finally {
    rendering = false;
    startObserver();
  }

  // ── Phase 2: read live subs, update channelInfo cache, full re-render ──────
  const guideDataSubs = readSubsFromGuideData();
  const domSubs       = section ? parseSubsFromDOM(section) : [];

  let liveSubs;
  if (guideDataSubs?.length) {
    const domMap = Object.fromEntries(domSubs.map(s => [s.id, s]));
    liveSubs = guideDataSubs.map(gs => ({ ...gs, element: domMap[gs.id]?.element ?? null }));
  } else if (domSubs.length) {
    liveSubs = domSubs;
  }

  if (!liveSubs?.length) return;
  subs = liveSubs;

  const infoChanged = updateChannelInfoFromSubs(liveSubs);
  if (infoChanged) await saveChannelInfo();

  rendering = true;
  observer?.disconnect();
  try {
    renderFolders(section);
  } finally {
    rendering = false;
    startObserver();
  }
}

// ─── MutationObserver ─────────────────────────────────────────────────────────

function startObserver() {
  if (observer) observer.disconnect();

  const sidebar = document.getElementById(SIDEBAR_ID)
    || document.querySelector("ytd-guide-renderer")
    || document.querySelector("app-drawer-layout")
    || document.body;

  observer = new MutationObserver(() => {
    if (sidebar === document.body) {
      const real = document.getElementById(SIDEBAR_ID) || document.querySelector("ytd-guide-renderer");
      if (real) { startObserver(); return; }
    }
    refresh();
  });

  observer.observe(sidebar, { childList: true, subtree: true });
}

// ─── Message bus ──────────────────────────────────────────────────────────────

browser.runtime.onMessage.addListener((message) => {
  if (message.type === "FOLDERS_UPDATED") { refresh(); updateAddToFolderBtn(); return; }
  if (message.type === "GET_SUBS") {
    return Promise.resolve({ subs: subs.map(({ id, name, href, avatarUrl }) => ({ id, name, href, avatarUrl })) });
  }
});

// ─── Boot ─────────────────────────────────────────────────────────────────────

(function init() {
  document.addEventListener("yt-navigate-finish", () => { refresh(); tryInjectButton(); });
  startObserver();
  setTimeout(refresh, 500);
  setTimeout(tryInjectButton, 500);
})();
