importScripts("defaults.js");

// ---- 自動更新：フォルダのファイルが新しいバージョンに置き換わったら自分で再読み込み ----
let reloading = false;
async function checkForUpdate() {
  if (reloading) return;
  try {
    const res = await fetch(chrome.runtime.getURL("manifest.json"), { cache: "no-store" });
    const onDisk = await res.json();
    if (onDisk.version && onDisk.version !== chrome.runtime.getManifest().version) {
      reloading = true;
      // 展開の途中で読み込まないよう少し待つ
      setTimeout(() => chrome.runtime.reload(), 3000);
    }
  } catch (e) {
    // 書き換え途中などで読めない時は次の機会に
  }
}
chrome.alarms.create("update-check", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === "update-check") checkForUpdate(); });
chrome.tabs.onActivated.addListener(() => checkForUpdate());
chrome.runtime.onStartup.addListener(() => checkForUpdate());
chrome.runtime.onMessage.addListener((msg) => { if (msg && msg.type === "checkUpdate") checkForUpdate(); });

// 再読み込み後、開いているタブにも新しい処理を入れ直す
chrome.runtime.onInstalled.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*", "file:///*"] });
  for (const t of tabs) {
    chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["content.js"] }).catch(() => {});
  }
});

// Alt+Shift+D でこのサイトのON/OFFを切り替え
chrome.commands.onCommand.addListener(async (command) => {
  if (command !== "toggle-site") return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) return;
  let state;
  try {
    state = await chrome.tabs.sendMessage(tab.id, { type: "getState" });
  } catch (e) {
    return; // chrome:// など拡張機能が動かないページ
  }
  const { sites } = await chrome.storage.sync.get({ sites: {} });
  sites[state.host] = state.applied ? "off" : "on";
  await chrome.storage.sync.set({ sites });
});
