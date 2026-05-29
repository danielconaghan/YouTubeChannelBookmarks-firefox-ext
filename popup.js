"use strict";

// ─── State ────────────────────────────────────────────────────────────────────

let folders     = {};
let channelInfo = {};  // persisted channel metadata, fallback for chips
let subs        = [];  // live subs from active tab (fresher, has avatars)

// ─── Storage ──────────────────────────────────────────────────────────────────

async function loadFolders() {
  const result = await browser.storage.local.get("folders");
  folders = result.folders || {};
}

async function loadChannelInfo() {
  const result = await browser.storage.local.get("channelInfo");
  channelInfo = result.channelInfo || {};
}

async function saveFolders() {
  await browser.storage.local.set({ folders });
  browser.runtime.sendMessage({ type: "FOLDERS_UPDATED" }).catch(() => {});
}

// ─── Tab communication (for chip avatars/names) ───────────────────────────────

async function getSubsFromTab() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tabs.length) return [];
  const tab = tabs[0];
  if (!tab.url?.includes("youtube.com")) return [];
  try {
    const response = await browser.tabs.sendMessage(tab.id, { type: "GET_SUBS" });
    return response?.subs || [];
  } catch {
    return [];
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function generateId() {
  return `folder_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function setStatus(msg, timeout = 2000) {
  const el = document.getElementById("status-badge");
  el.textContent = msg;
  if (timeout) setTimeout(() => { el.textContent = ""; }, timeout);
}

// ─── Folder list ──────────────────────────────────────────────────────────────

function renderFolderList() {
  const list  = document.getElementById("folder-list");
  const empty = document.getElementById("folders-empty");
  list.innerHTML = "";

  const entries = Object.entries(folders);
  if (!entries.length) {
    empty.style.display = "";
    return;
  }
  empty.style.display = "none";

  for (const [folderId, folder] of entries) {
    list.appendChild(buildFolderCard(folderId, folder));
  }
}

function buildFolderCard(folderId, folder) {
  const channelIds = folder.channelIds || [];

  const card = document.createElement("div");
  card.className = "folder-card";
  card.dataset.folderId = folderId;

  // ── Header ──
  const header = document.createElement("div");
  header.className = "folder-card-header";

  const arrow = document.createElement("span");
  arrow.className = "folder-arrow";
  arrow.textContent = "▸";

  const titleSpan = document.createElement("span");
  titleSpan.className = "folder-title";
  titleSpan.textContent = folder.name;

  const badge = document.createElement("span");
  badge.className = "folder-badge";
  badge.textContent = channelIds.length;

  const actions = document.createElement("div");
  actions.className = "folder-actions";

  const renameBtn = document.createElement("button");
  renameBtn.className = "icon-btn secondary";
  renameBtn.title = "Rename folder";
  renameBtn.textContent = "✏️";

  const deleteBtn = document.createElement("button");
  deleteBtn.className = "icon-btn secondary";
  deleteBtn.title = "Delete folder";
  deleteBtn.textContent = "🗑️";

  actions.appendChild(renameBtn);
  actions.appendChild(deleteBtn);
  header.appendChild(arrow);
  header.appendChild(titleSpan);
  header.appendChild(badge);
  header.appendChild(actions);
  card.appendChild(header);

  // ── Body (channel chips) ──
  const body = document.createElement("div");
  body.className = "folder-body";
  card.appendChild(body);

  const toggleBody = () => {
    body.classList.toggle("open");
    arrow.textContent = body.classList.contains("open") ? "▾" : "▸";
  };
  header.addEventListener("click", (e) => {
    if (e.target === renameBtn || e.target === deleteBtn) return;
    toggleBody();
  });

  renderChips(body, folderId, channelIds);

  // ── Rename ──
  renameBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!body.classList.contains("open")) toggleBody();

    const input = document.createElement("input");
    input.className = "rename-input";
    input.value = folder.name;
    input.maxLength = 60;
    titleSpan.replaceWith(input);
    input.focus();
    input.select();
    renameBtn.style.display = "none";

    const commit = async () => {
      const newName = input.value.trim();
      if (newName && newName !== folder.name) {
        folders[folderId].name = newName;
        await saveFolders();
      }
      renderFolderList();
    };
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (ke) => {
      if (ke.key === "Enter") commit();
      if (ke.key === "Escape") renderFolderList();
    });
  });

  // ── Delete ──
  deleteBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (!confirm(`Delete folder "${folder.name}"?\nChannels will move to Unorganised.`)) return;
    delete folders[folderId];
    await saveFolders();
    renderFolderList();
    setStatus("Folder deleted");
  });

  return card;
}

function renderChips(body, folderId, channelIds) {
  body.innerHTML = "";

  if (!channelIds.length) {
    const note = document.createElement("div");
    note.style.cssText = "color:var(--text-dim);font-size:12px;padding:4px 0;";
    note.textContent = "Drag channels from the sidebar into this folder.";
    body.appendChild(note);
    return;
  }

  const chips = document.createElement("div");
  chips.className = "channel-chips";

  for (const chId of channelIds) {
    const sub  = subs.find(s => s.id === chId)
      ?? (channelInfo[chId] ? { id: chId, ...channelInfo[chId] } : null);
    const chip = document.createElement("div");
    chip.className = "channel-chip";

    if (sub?.avatarUrl) {
      const img = document.createElement("img");
      img.src = sub.avatarUrl;
      img.alt = sub.name;
      chip.appendChild(img);
    } else {
      const ph = document.createElement("div");
      ph.className = "chip-avatar-placeholder";
      chip.appendChild(ph);
    }

    const nameSpan = document.createElement("span");
    nameSpan.textContent = sub ? sub.name : chId;
    chip.appendChild(nameSpan);

    const removeBtn = document.createElement("button");
    removeBtn.className = "chip-remove";
    removeBtn.title = "Remove from folder";
    removeBtn.textContent = "×";
    removeBtn.addEventListener("click", async () => {
      folders[folderId].channelIds = folders[folderId].channelIds.filter(id => id !== chId);
      await saveFolders();
      renderFolderList();
      setStatus("Removed from folder");
    });
    chip.appendChild(removeBtn);
    chips.appendChild(chip);
  }

  body.appendChild(chips);
}

// ── Add new folder ──
document.getElementById("btn-add-folder").addEventListener("click", async () => {
  const input = document.getElementById("new-folder-name");
  const name = input.value.trim();
  if (!name) return;
  const id = generateId();
  folders[id] = { name, channelIds: [] };
  await saveFolders();
  input.value = "";
  renderFolderList();
  setStatus(`Folder "${name}" created`);
});

document.getElementById("new-folder-name").addEventListener("keydown", (e) => {
  if (e.key === "Enter") document.getElementById("btn-add-folder").click();
});

// ─── Import / Export ──────────────────────────────────────────────────────────

document.getElementById("btn-export").addEventListener("click", () => {
  const json = JSON.stringify({ version: 1, folders }, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url;
  a.download = "ytsubs-folders.json";
  a.click();
  URL.revokeObjectURL(url);
  setStatus("Exported");
});

const importOverlay  = document.getElementById("import-overlay");
const importTextarea = document.getElementById("import-textarea");

document.getElementById("btn-import").addEventListener("click", () => {
  importTextarea.value = "";
  importOverlay.classList.add("open");
  importTextarea.focus();
});

document.getElementById("btn-import-cancel").addEventListener("click", () => {
  importOverlay.classList.remove("open");
});

document.getElementById("btn-import-apply").addEventListener("click", async () => {
  const text = importTextarea.value.trim();
  if (!text) return;
  try {
    const data = JSON.parse(text);
    if (data.folders && typeof data.folders === "object") {
      folders = data.folders;
      await saveFolders();
      importOverlay.classList.remove("open");
      renderFolderList();
      setStatus("Imported successfully");
    } else {
      setStatus('Invalid format — expected {"folders":{...}}');
    }
  } catch {
    setStatus("Could not parse JSON");
  }
});

// ─── Boot ─────────────────────────────────────────────────────────────────────

(async function init() {
  await loadFolders();
  await loadChannelInfo();
  subs = await getSubsFromTab();
  renderFolderList();
})();
