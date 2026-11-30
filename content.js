(() => {
  // 拡張機能の再読み込み後に入れ直された時は、古い方を止めて新しい方に任せる
  if (window.__dmeCleanup) window.__dmeCleanup();
  try { chrome.runtime.sendMessage({ type: "checkUpdate" }).catch(() => {}); } catch (e) {}
  const STYLE_ID = "dme-dark-style";
  const DEFAULTS = { enabled: true, autoDetect: true, brightness: 100, contrast: 90, sites: {} };
  const host = location.hostname;
  const browserDarkMQ = window.matchMedia("(prefers-color-scheme: dark)");
  let settings = null;
  let originallyDark = null; // null = まだ判定していない
  const CACHE_KEY = "detected"; // { host: true(暗い) / false(明るい) } を chrome.storage.local に保存
  const CACHE_MAX = 1000;
  // chrome.storage は非同期で、読み終わるまでの間に白い画面が一瞬描かれてしまう。
  // そこで「このサイトで前回暗くしたか」をページ側の localStorage にも控えておき、
  // 次回は最初の描画より前に同期で読んで反映する
  const HINT_KEY = "__dme_hint";
  // もともと暗いサイトでも、CSS を JS で後から読み込むサイト（ニコニコ動画など）は
  // それまで地が白く描かれる。前回暗かったサイトは、その間だけ地を暗く塗っておく
  const PRE_ID = "dme-predark-style";
  const PRE_DEFAULT_BG = "#121212";
  function readHint() {
    try { return JSON.parse(localStorage.getItem(HINT_KEY)); } catch (e) { return null; }
  }
  function writeHint(h) {
    try {
      const s = JSON.stringify(h);
      if (localStorage.getItem(HINT_KEY) !== s) localStorage.setItem(HINT_KEY, s);
    } catch (e) {}
  }

  function parseColor(str) {
    const m = str && str.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[\s,\/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  }
  const isDarkColor = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255 < 0.4;

  // 何も背景が指定されていない時の地の色
  // （color-scheme: dark に対応したサイトはブラウザがダークだと地が黒くなる）
  function canvasIsDark() {
    if (!browserDarkMQ.matches) return false;
    const cs = getComputedStyle(document.documentElement).colorScheme || "";
    const meta = document.querySelector('meta[name="color-scheme"]');
    return /dark/.test(cs) || (meta && /dark/.test(meta.content));
  }

  // ある座標で実際に見えている背景色が暗いか（背景を持つ要素が無ければ null）
  function pointIsDark(x, y) {
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      if (el.id === STYLE_ID) continue;
      const c = parseColor(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.5) return isDarkColor(c);
    }
    return null;
  }

  // 画面のいくつかの点を調べて多数決で「元々暗いページか」を判定
  function detectDark() {
    if (!document.body) return null;
    const w = window.innerWidth, h = window.innerHeight;
    if (!w || !h) return null;
    const points = [];
    for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.15, 0.5, 0.85]) points.push([w * fx, h * fy]);
    // 自分で入れたスタイル（暗い地、反転用の html の白い背景）で判定が狂わないよう、
    // 判定の間だけ外す（同期処理なので画面には出ない）
    const own = [document.getElementById(PRE_ID), document.getElementById(STYLE_ID)].filter(Boolean);
    own.forEach((s) => { s.disabled = true; });
    try {
      let dark = 0, light = 0, none = 0;
      for (const [x, y] of points) {
        const r = pointIsDark(x, y);
        if (r === null) none++;
        else if (r) dark++;
        else light++;
      }
      // 背景が何も付いていない所は、color-scheme: dark で地が黒い時だけ「暗い」と数える。
      // それ以外は判定に使わない。CSS を JS で後から読み込むサイト（ニコニコ動画など）は
      // readyState が complete になった後もしばらく背景が無く、そこで「白い＝明るい」と
      // 決めつけると暗いサイトを反転して明るくしてしまうため
      if (none && canvasIsDark()) { dark += none; none = 0; }
      if (none > points.length / 2) return null; // まだ判断できない（前の判定のまま）
      return dark > light;
    } finally {
      own.forEach((s) => { s.disabled = false; });
    }
  }

  // ページ自身の暗い背景色（無ければ既定の暗い色）
  function pageDarkBg() {
    for (const el of [document.body, document.documentElement]) {
      if (!el) continue;
      const c = parseColor(getComputedStyle(el).backgroundColor);
      if (c && c.a > 0.5 && isDarkColor(c)) return `rgb(${c.r}, ${c.g}, ${c.b})`;
    }
    return PRE_DEFAULT_BG;
  }
  function putPreDark(bg) {
    const safe = /^(#[0-9a-f]{3,8}|rgb\(\d{1,3}, \d{1,3}, \d{1,3}\))$/i.test(bg || "") ? bg : PRE_DEFAULT_BG;
    const css = `html { background-color: ${safe} !important; }`;
    let pre = document.getElementById(PRE_ID);
    if (!pre) {
      pre = document.createElement("style");
      pre.id = PRE_ID;
    }
    if (pre.textContent !== css) pre.textContent = css;
    // ページ側の html の背景指定に負けないよう、なるべく後ろに置く
    const parent = document.head || document.documentElement;
    if (pre.parentNode !== parent) parent.appendChild(pre);
  }
  function removePreDark() {
    const pre = document.getElementById(PRE_ID);
    pre && pre.remove();
  }

  function shouldApply() {
    if (!settings) return false;
    const site = settings.sites[host];
    if (site === "off") return false;
    if (site === "on") return true;
    if (!settings.enabled) return false;
    if (settings.autoDetect) {
      if (originallyDark === true) return false;
    }
    return true;
  }

  function buildCss(brightness, contrast) {
    const b = brightness / 100;
    const c = contrast / 100;
    return `
html {
  filter: invert(1) hue-rotate(180deg) brightness(${b}) contrast(${c}) !important;
  background-color: #fff !important;
}
/* 画像・動画などは元の色に戻す */
img, picture, video, canvas, iframe, embed, object,
svg image, [style*="background-image"], [style*="background: url"] {
  filter: invert(1) hue-rotate(180deg) !important;
}
/* 二重反転を防ぐ */
[style*="background-image"] img, [style*="background-image"] video,
picture img {
  filter: none !important;
}
/* フルスクリーン時は解除 */
html:has(:fullscreen) { filter: none !important; }
html:has(:fullscreen) :is(img, picture, video, canvas, iframe) { filter: none !important; }
`;
  }

  function putStyle(css) {
    let style = document.getElementById(STYLE_ID);
    if (!style) {
      style = document.createElement("style");
      style.id = STYLE_ID;
    }
    if (style.textContent !== css) style.textContent = css;
    const parent = document.head || document.documentElement;
    if (style.parentNode !== parent || style !== parent.lastElementChild) parent.appendChild(style);
  }

  function render() {
    if (!settings) return;
    const apply = shouldApply();    if (apply) {
      writeHint({ on: 1, b: settings.brightness, c: settings.contrast });
      removePreDark(); // 反転中に暗い地を残すと、反転されて白くなってしまう
      putStyle(buildCss(settings.brightness, settings.contrast));
      return;
    }
    const style = document.getElementById(STYLE_ID);
    style && style.remove();
    // もともと暗いと判定したサイトだけ、次回のために地の色を覚えておく
    // （自分でOFFにしたサイトや、まだ判定していない時は塗らない）
    if (originallyDark === true && settings.sites[host] !== "off") {
      const bg = document.body ? pageDarkBg() : (readHint() || {}).bg;
      writeHint({ on: 0, dark: 1, bg: bg || PRE_DEFAULT_BG });
      putPreDark(bg);
    } else {
      writeHint({ on: 0 });
      removePreDark();
    }
  }

  // 設定を読み終わるのを待たずに、前回の結果（初めてのサイトは初期設定）ですぐ反映しておく。
  // 設定を読み終わったら render() で正しい状態に合わせ直す
  const hint = readHint();
  if (!hint || hint.on) {
    putStyle(buildCss(hint && hint.b != null ? hint.b : DEFAULTS.brightness,
                      hint && hint.c != null ? hint.c : DEFAULTS.contrast));
  } else if (hint.dark) {
    putPreDark(hint.bg);
  }

  // 判定して反映（判定中は自分のスタイルを外すので、反転中でもページ本来の色で判定できる）
  function check() {
    if (!settings) return;
    const result = detectDark();    if (result === null) return;
    const changed = result !== originallyDark;
    originallyDark = result;
    render();
    if (changed) saveCache(result);
  }

  // 次に開いた時に最初から正しい状態にするため、判定結果を覚えておく
  function saveCache(result) {
    chrome.storage.local.get({ [CACHE_KEY]: {} }, (o) => {
      const cache = o[CACHE_KEY] || {};
      delete cache[host];
      cache[host] = result;
      const keys = Object.keys(cache);
      for (let i = 0; i < keys.length - CACHE_MAX; i++) delete cache[keys[i]];
      chrome.storage.local.set({ [CACHE_KEY]: cache });
    });
  }

  Promise.all([
    chrome.storage.sync.get(DEFAULTS),
    chrome.storage.local.get({ [CACHE_KEY]: {} })
  ]).then(([s, local]) => {
    settings = { ...DEFAULTS, ...s, sites: s.sites || {} };
    // 前に判定したサイトはその結果を使う。初めてのサイトは「明るい」とみなしてすぐ暗くする
    const cached = (local[CACHE_KEY] || {})[host];
    if (typeof cached === "boolean") originallyDark = cached;
    render();
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", check, { once: true });
    } else {
      check();
    }
    // CSSや後から描画される部分に備えて、読み込み完了後にもう一度確認
    // （CSS を後から読み込むサイトもあるので、何回かに分けて確認する）
    const later = () => { check(); for (const ms of [500, 1500, 3000]) setTimeout(check, ms); };
    if (document.readyState === "complete") later();
    else window.addEventListener("load", later, { once: true });
  });

  // ブラウザ/OSのテーマが切り替わったら判定し直す
  const onScheme = () => setTimeout(check, 100);
  browserDarkMQ.addEventListener("change", onScheme);

  // ページ自身がテーマを切り替えた時（時間帯で切り替わる、サイト内の切り替えボタンなど）も判定し直す。
  // 重くならないよう、見張るのはテーマ切り替えで書き換わりやすい所だけにする：
  //   ・<html> と <body> の属性（class、data-theme、style など）
  //   ・<head> に追加・削除されるスタイル（CSS ファイルの差し替え）
  // ページ全体の変化（スクロールや動画など）は見ない
  let recheckTimers = [];
  function scheduleCheck() {
    if (recheckTimers.length) return; // 立て続けの変化は1回の判定にまとめる
    // 色がふわっと切り替わるサイトもあるので、少し待ってから＋落ち着いた頃にもう一度
    recheckTimers = [setTimeout(check, 300), setTimeout(() => { recheckTimers = []; check(); }, 1200)];
  }
  const isOurs = (n) => n.id === STYLE_ID || n.id === PRE_ID;
  function isThemeRelated(m) {
    if (m.type === "attributes") return true;
    for (const n of [...m.addedNodes, ...m.removedNodes]) {
      // 自分のスタイルを入れ直した時の変化には反応しない（反応すると判定が止まらなくなる）
      if (n.nodeType === 1 && !isOurs(n) && (n.nodeName === "LINK" || n.nodeName === "STYLE")) return true;
    }
    return false;
  }
  const themeObserver = new MutationObserver((list) => {
    if (list.some(isThemeRelated)) scheduleCheck();
  });
  themeObserver.observe(document.documentElement, { attributes: true });
  function watchBodyAndHead() {
    if (document.body) themeObserver.observe(document.body, { attributes: true });
    if (document.head) themeObserver.observe(document.head, { childList: true });
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", watchBodyAndHead, { once: true });
  } else {
    watchBodyAndHead();
  }

  const onStorage = (changes, area) => {
    if (area !== "sync" || !settings) return;
    for (const [k, v] of Object.entries(changes)) settings[k] = v.newValue ?? DEFAULTS[k];
    render();
  };
  chrome.storage.onChanged.addListener(onStorage);

  const onMsg = (msg, _sender, reply) => {
    if (msg && msg.type === "getState") {
      reply({ host, applied: shouldApply(), originallyDark, browserDark: browserDarkMQ.matches });
    }
  };
  chrome.runtime.onMessage.addListener(onMsg);

  window.__dmeCleanup = () => {
    browserDarkMQ.removeEventListener("change", onScheme);
    themeObserver.disconnect();
    recheckTimers.forEach(clearTimeout);
    try { chrome.storage.onChanged.removeListener(onStorage); chrome.runtime.onMessage.removeListener(onMsg); } catch (e) {}
  };
})();
