const $ = (id) => document.getElementById(id);
let settings;
let tab;
let host = null;

async function refreshStatus() {
  const el = $("status");
  if (!host) { el.textContent = "このページでは使えません"; el.className = "status"; return; }
  try {
    const state = await chrome.tabs.sendMessage(tab.id, { type: "getState" });
    el.textContent = state.applied ? "● ダークモード適用中"
      : state.originallyDark && settings.autoDetect && settings.enabled && !settings.sites[host] ? "○ 元々暗いサイトのため未適用"
      : "○ 未適用";
    el.className = "status" + (state.applied ? " on" : "");
  } catch {
    el.textContent = "ページを再読み込みすると有効になります";
    el.className = "status";
  }
}

function renderUI() {
  $("enabled").checked = settings.enabled;
  $("autoDetect").checked = settings.autoDetect;
  $("brightness").value = settings.brightness;
  $("contrast").value = settings.contrast;
  $("brightnessVal").textContent = settings.brightness + "%";
  $("contrastVal").textContent = settings.contrast + "%";
  const mode = (host && settings.sites[host]) || "auto";
  document.querySelectorAll("#siteMode button").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
    b.disabled = !host;
  });
}

async function save(patch) {
  Object.assign(settings, patch);
  await chrome.storage.sync.set(patch);
  renderUI();
  setTimeout(refreshStatus, 50);
}

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    const u = new URL(tab.url);
    if (/^https?:|^file:/.test(u.protocol)) host = u.hostname;
  } catch {}
  $("host").textContent = host || (tab && tab.url ? tab.url.split("/")[2] || tab.url : "—");

  settings = await chrome.storage.sync.get(DEFAULTS);
  settings.sites = settings.sites || {};
  renderUI();
  refreshStatus();

  $("enabled").onchange = (e) => save({ enabled: e.target.checked });
  $("autoDetect").onchange = (e) => save({ autoDetect: e.target.checked });
  for (const key of ["brightness", "contrast"]) {
    $(key).oninput = (e) => save({ [key]: Number(e.target.value) });
  }
  $("reset").onclick = () => save({ brightness: 100, contrast: 90 });
  document.querySelectorAll("#siteMode button").forEach((b) => {
    b.onclick = () => {
      const sites = { ...settings.sites };
      if (b.dataset.mode === "auto") delete sites[host];
      else sites[host] = b.dataset.mode;
      save({ sites });
    };
  });
})();
