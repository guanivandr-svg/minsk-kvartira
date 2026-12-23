/* Квартира.Минск — клиент PWA */
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));
  const esc = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  const nf = new Intl.NumberFormat("ru-RU");
  const fmtMoney = (n) => (n == null || !isFinite(n) ? "—" : "$" + nf.format(Math.round(n)));
  const fmtRub = (n) => (n == null || !isFinite(n) ? "—" : nf.format(Math.round(n)) + " руб.");
  const fmtNum = (n) => (n == null || !isFinite(n) ? "" : nf.format(Math.round(n * 10) / 10));

  function toast(msg, ms) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => t.classList.remove("show"), ms || 2600);
  }
  async function api(path, opts) {
    if (path.indexOf("/api/") === 0 && window.MKVLocalApi) {
      const local = await window.MKVLocalApi(path, opts || {});
      if (local !== undefined) return local;
    }
    const res = await fetch(path, Object.assign({ cache: "no-store" }, opts || {}));
    if (!res.ok) throw new Error("HTTP " + res.status + " " + (await res.text()).slice(0, 200));
    const ct = res.headers.get("content-type") || "";
    return ct.includes("json") ? res.json() : res.text();
  }
  function timeAgo(iso) {
    if (!iso) return "";
    const t = Date.parse(iso);
    if (!isFinite(t)) return "";
    const d = Date.now() - t;
    const m = Math.round(d / 60000);
    if (m < 1) return "только что";
    if (m < 60) return m + " мин назад";
    const h = Math.round(m / 60);
    if (h < 24) return h + " ч назад";
    const days = Math.round(h / 24);
    if (days === 1) return "вчера";
    if (days < 30) return days + " дн назад";
    const mo = Math.round(days / 30);
    return mo + " мес назад";
  }
  function uid(n) {
    const abc = "abcdefghjkmnpqrstuvwxyz23456789";
    let s = "";
    const buf = new Uint8Array(n || 8);
    (window.crypto || window.msCrypto || {}).getRandomValues
      ? crypto.getRandomValues(buf)
      : buf.forEach((_, i) => (buf[i] = Math.floor(Math.random() * 256)));
    for (let i = 0; i < buf.length; i++) s += abc[buf[i] % abc.length];
    return s;
  }
  function debounce(fn, ms) {
    let t;
    return function () {
      clearTimeout(t);
      t = setTimeout(fn, ms);
    };
  }

  // ---------------- state ----------------
  const LS = "mkv-state-v1";
  const defaultFilters = () => ({
    q: "",
    rooms: [],
    pmin: null,
    pmax: null,
    amin: null,
    amax: null,
    newOnly: false,
    src: "all",
    loc: "near",
    districts: [],
    tokens: [],
    excl: [],
  });
  const defaultState = () => ({
    v: 1,
    filters: defaultFilters(),
    sort: "new",
    favorites: [],
    favItems: {},
    hidden: [],
    watches: [],
    settings: { topic: null, syncCode: null },
    lastVisit: null,
    calc: null,
    feedMode: "list",
    stroykaFilter: "actual",
    ui: { tab: "feed", scroll: {} },
    newsPush: { enabled: false, keywords: "очередн, госзаказ, льготн, субсиди, многодетн, арендн, УКС, Смолевичи, Боровая, Зеленый Бор, отделк, стройсбереж" },
  });
  let state = defaultState();
  function loadState() {
    try {
      const raw = localStorage.getItem(LS);
      if (raw) {
        const s = JSON.parse(raw);
        state = Object.assign(defaultState(), s);
        state.filters = Object.assign(defaultFilters(), s.filters || {});
        state.settings = Object.assign({ topic: null, syncCode: null }, s.settings || {});
        if (!Array.isArray(state.favorites)) state.favorites = [];
        if (!Array.isArray(state.hidden)) state.hidden = [];
        if (!Array.isArray(state.watches)) state.watches = [];
        if (!state.favItems || typeof state.favItems !== "object") state.favItems = {};
        state.ui = Object.assign({ tab: "feed", scroll: {} }, s.ui || {});
        if (!state.ui.scroll || typeof state.ui.scroll !== "object") state.ui.scroll = {};
        state.newsPush = Object.assign(
          { enabled: false, keywords: "очередн, госзаказ, льготн, субсиди, многодетн, арендн, УКС, Смолевичи, Боровая, Зеленый Бор, отделк, стройсбереж" },
          state.newsPush || {}
        );
      }
    } catch (e) {
      console.warn("state load failed", e);
    }
  }
  const saveState = debounce(function () {
    try {
      localStorage.setItem(LS, JSON.stringify(state));
    } catch (e) {}
    scheduleSync();
  }, 250);
  function saveNow() {
    try {
      localStorage.setItem(LS, JSON.stringify(state));
    } catch (e) {}
    scheduleSync();
  }

  const feed = { items: [], page: 1, total: 0, rateUsd: 3.3, updatedAt: null, loading: false, done: false, favOnly: false };

  // ---------------- память прокрутки и активной вкладки ----------------
  let pendingScroll = null;
  function saveScrollNow() {
    try {
      if (!state.ui || typeof state.ui !== "object") state.ui = { tab: activeTab, scroll: {} };
      state.ui.tab = activeTab;
      state.ui.scroll = state.ui.scroll || {};
      state.ui.scroll[activeTab] = Math.max(0, Math.round(window.scrollY || 0));
      localStorage.setItem(LS, JSON.stringify(state));
    } catch (e) {}
  }
  const saveScrollDebounced = debounce(saveScrollNow, 180);
  function applyPendingScroll() {
    if (pendingScroll == null) return;
    const y = pendingScroll;
    pendingScroll = null;
    try {
      window.scrollTo(0, y);
    } catch (e) {}
    setTimeout(() => {
      try {
        window.scrollTo(0, y);
      } catch (e) {}
    }, 80);
    setTimeout(() => {
      try {
        window.scrollTo(0, y);
      } catch (e) {}
    }, 350);
  }

  // ---------------- tabs ----------------
  let activeTab = "feed";
  const tabLoaded = {};
  function openTab(tab, opts) {
    const restore = !!(opts && opts.restore);
    activeTab = tab;
    $$(".tabbar button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    ["feed", "stroyka", "new", "kb", "me"].forEach((t) => $("#view-" + t).classList.toggle("hidden", t !== tab));
    if (state.ui) {
      state.ui.tab = tab;
      state.ui.scroll = state.ui.scroll || {};
    }
    if (restore) {
      pendingScroll = (state.ui && state.ui.scroll && state.ui.scroll[tab]) || 0;
      const y = pendingScroll;
      try {
        window.scrollTo(0, y);
      } catch (e) {}
      setTimeout(() => {
        if (pendingScroll != null) window.scrollTo(0, y);
      }, 120);
    } else {
      window.scrollTo({ top: 0 });
      if (state.ui) state.ui.scroll[tab] = 0;
    }
    saveScrollNow();
    fabLastY = Math.max(0, Math.round(window.scrollY || 0));
    setFilterFab(false);
    if (tab === "stroyka" && !tabLoaded.stroyka) loadStroykaTab();
    if (tab === "new" && !tabLoaded.new) loadNewTab();
    if (tab === "kb") initCalc();
    if (tab === "me") renderMe();
    if (restore && tab === "kb") applyPendingScroll();
  }

  // ---------------- filters ----------------
  function filterIsEmpty(f) {
    return !f.q && !f.rooms.length && f.pmin == null && f.pmax == null && f.amin == null && f.amax == null && !f.newOnly && f.src === "all" && (f.loc === "all" || f.loc === "near") && !f.districts.length && !f.tokens.length && !f.excl.length;
  }
  function activeFilterCount(f) {
    let n = 0;
    if (f.q) n++;
    if (f.rooms.length) n++;
    if (f.pmin != null || f.pmax != null) n++;
    if (f.amin != null || f.amax != null) n++;
    if (f.src !== "all") n++;
    if (f.loc !== "all" && f.loc !== "near") n++;
    if (f.districts.length) n++;
    if (f.tokens.length) n++;
    if (f.excl.length) n++;
    if (f.newOnly) n++;
    return n;
  }
  function filterQuery(f) {
    const qs = new URLSearchParams();
    if (f.q) qs.set("q", f.q);
    if (f.rooms.length) qs.set("rooms", f.rooms.join(","));
    if (f.pmin != null) qs.set("pmin", f.pmin);
    if (f.pmax != null) qs.set("pmax", f.pmax);
    if (f.amin != null) qs.set("amin", f.amin);
    if (f.amax != null) qs.set("amax", f.amax);
    if (f.newOnly) qs.set("new", "1");
    if (f.src !== "all") qs.set("src", f.src);
    if (f.loc !== "all") qs.set("loc", f.loc);
    if (f.districts.length) qs.set("dist", f.districts.join(","));
    if (f.tokens.length) qs.set("tokens", f.tokens.join(","));
    if (f.excl.length) qs.set("excl", f.excl.join(","));
    return qs;
  }
  const LOC_PRESETS = [
    { id: "all", label: "Минск и пригород" },
    { id: "minsk", label: "Только Минск" },
    { id: "mo", label: "Вся область" },
    { id: "borovaya", label: "Новая Боровая" },
    { id: "minsk-mir", label: "Минск-Мир" },
    { id: "severny", label: "Северный берег" },
    { id: "smolevichi", label: "Смолевичи" },
    { id: "new", label: "Новостройки" },
  ];
  function applyPreset(id) {
    const f = state.filters;
    const keepRooms = f.rooms;
    const keepPrice = { pmin: f.pmin, pmax: f.pmax, amin: f.amin, amax: f.amax, q: f.q };
    const fresh = defaultFilters();
    Object.assign(fresh, { rooms: keepRooms, pmin: keepPrice.pmin, pmax: keepPrice.pmax, amin: keepPrice.amin, amax: keepPrice.amax, q: keepPrice.q });
    if (id === "minsk") fresh.loc = "minsk";
    else if (id === "mo") fresh.loc = "mo";
    else if (id === "borovaya") fresh.tokens = ["Боровая"];
    else if (id === "minsk-mir") fresh.tokens = ["Минск-Мир", "Minsk World"];
    else if (id === "severny") fresh.tokens = ["Северный берег", "Северный Берег"];
    else if (id === "smolevichi") fresh.tokens = ["Смолевичи"];
    else if (id === "new") fresh.newOnly = true;
    state.filters = fresh;
    saveState();
    syncFilterUI();
    loadFeed(true);
  }
  function presetActive(id) {
    const f = state.filters;
    if (id === "all") return filterIsEmpty(f);
    if (id === "minsk") return f.loc === "minsk" && !f.tokens.length && !f.newOnly;
    if (id === "mo") return f.loc === "mo" && !f.tokens.length && !f.newOnly;
    if (id === "new") return f.newOnly;
    if (id === "borovaya") return f.tokens.length === 1 && f.tokens[0] === "Боровая";
    if (id === "minsk-mir") return f.tokens.includes("Минск-Мир");
    if (id === "severny") return f.tokens.some((t) => /северный берег/i.test(t));
    if (id === "smolevichi") return f.tokens.includes("Смолевичи");
    return false;
  }
  function renderLocChips() {
    const box = $("#locChips");
    box.innerHTML = LOC_PRESETS.map((p) => `<button class="chip ${presetActive(p.id) ? "on" : ""}" data-preset="${p.id}">${esc(p.label)}</button>`).join("");
  }
  function syncFilterUI() {
    const f = state.filters;
    // rooms seg
    const seg = $("#roomsSeg");
    $$("button", seg).forEach((b) => {
      const v = b.dataset.rooms;
      let on;
      if (v === "") on = f.rooms.length === 0;
      else if (v === "4") on = f.rooms.length > 0 && f.rooms.every((r) => r >= 4);
      else on = f.rooms.length === 1 && Number(f.rooms[0]) === Number(v);
      b.classList.toggle("on", on);
    });
    $("#newOnly").checked = !!f.newOnly;
    const cnt = activeFilterCount(f);
    const badge = $("#advCount");
    badge.textContent = cnt;
    badge.classList.toggle("hidden", cnt === 0);
    $("#advBtn").classList.toggle("active", cnt > 0);
    const fbadge = $("#advCountFab");
    if (fbadge) {
      fbadge.textContent = cnt;
      fbadge.classList.toggle("hidden", cnt === 0);
    }
    renderLocChips();
  }
  function describeFilters(f) {
    const p = [];
    if (f.rooms.length) p.push(f.rooms.every((r) => r >= 4) ? "4к+" : f.rooms.join(",") + "к");
    if (f.pmax != null) p.push("до $" + nf.format(f.pmax));
    if (f.pmin != null) p.push("от $" + nf.format(f.pmin));
    if (f.tokens.length) p.push(f.tokens.slice(0, 2).join("/"));
    if (f.newOnly) p.push("новостройки");
    if (f.loc === "minsk") p.push("Минск");
    if (f.loc === "mo") p.push("вся область");
    if (f.loc === "all") p.push("вся область");
    if (f.amin != null || f.amax != null) p.push((f.amin || "") + "–" + (f.amax || "") + " м²");
    if (f.districts.length) p.push(f.districts.join(","));
    if (f.q) p.push("«" + f.q + "»");
    return p.length ? p.join(" · ") : "Все объявления";
  }

  // плавающая кнопка «Фильтры» (видна при прокрутке вверх)
  let fabLastY = 0;
  function setFilterFab(show) {
    const el = $("#filterFab");
    if (!el) return;
    const avail = activeTab === "feed" && state.feedMode !== "news";
    el.classList.toggle("show", !!(show && avail));
  }
  function onMainScroll() {
    const y = Math.max(0, Math.round(window.scrollY || 0));
    if (y <= 160) setFilterFab(false);
    else if (y > fabLastY + 8) setFilterFab(false);
    else if (y < fabLastY - 8) setFilterFab(true);
    fabLastY = y;
  }

  // filters sheet
  function openSheet() {
    const f = state.filters;
    $("#fPmin").value = f.pmin != null ? f.pmin : "";
    $("#fPmax").value = f.pmax != null ? f.pmax : "";
    $("#fAmin").value = f.amin != null ? f.amin : "";
    $("#fAmax").value = f.amax != null ? f.amax : "";
    $("#fLoc").value = f.loc;
    $("#fSrc").value = f.src;
    $("#fTokens").value = f.tokens.join(", ");
    $("#fExcl").value = f.excl.join(", ");
    $("#fQ").value = f.q || "";
    $("#fNew").checked = !!f.newOnly;
    $$("#fRooms .chip").forEach((c) => {
      const v = Number(c.dataset.v);
      const on = v === 4 ? f.rooms.some((r) => r >= 4) : f.rooms.includes(v);
      c.classList.toggle("on", on);
    });
    // districts
    const dbox = $("#fDistricts");
    const dists = ["Центральный", "Советский", "Первомайский", "Партизанский", "Заводской", "Ленинский", "Октябрьский", "Московский", "Фрунзенский"];
    if (!dbox.childElementCount) {
      dbox.innerHTML = dists.map((d) => `<button class="chip" data-d="${esc(d)}">${esc(d)}</button>`).join("");
    }
    $$("#fDistricts .chip").forEach((c) => c.classList.toggle("on", f.districts.includes(c.dataset.d)));
    $("#sheetBackdrop").classList.remove("hidden");
    $("#sheet").classList.remove("hidden");
    requestAnimationFrame(() => $("#sheet").classList.remove("down"));
  }
  function closeSheet() {
    $("#sheet").classList.add("down");
    setTimeout(() => {
      $("#sheet").classList.add("hidden");
      $("#sheetBackdrop").classList.add("hidden");
    }, 220);
  }
  function applySheet() {
    const numOrNull = (v) => (v === "" || v == null ? null : Number(v));
    const rooms = $$("#fRooms .chip.on")
      .map((c) => Number(c.dataset.v))
      .flatMap((v) => (v === 4 ? [4, 5, 6] : [v]));
    const f = {
      q: $("#fQ").value.trim(),
      rooms,
      pmin: numOrNull($("#fPmin").value),
      pmax: numOrNull($("#fPmax").value),
      amin: numOrNull($("#fAmin").value),
      amax: numOrNull($("#fAmax").value),
      newOnly: $("#fNew").checked,
      src: $("#fSrc").value,
      loc: $("#fLoc").value,
      districts: $$("#fDistricts .chip.on").map((c) => c.dataset.d),
      tokens: $("#fTokens").value.split(",").map((s) => s.trim()).filter(Boolean),
      excl: $("#fExcl").value.split(",").map((s) => s.trim()).filter(Boolean),
    };
    state.filters = f;
    saveState();
    syncFilterUI();
    closeSheet();
    loadFeed(true);
  }

  // ---------------- feed ----------------
  async function loadFeed(reset) {
    if (feed.favOnly) {
      renderFavFeed();
      return;
    }
    if (feed.loading) return;
    feed.loading = true;
    if (reset) {
      feed.page = 1;
      feed.items = [];
      feed.done = false;
      $("#feedList").innerHTML = skeleton();
    }
    const qs = filterQuery(state.filters);
    qs.set("sort", state.sort);
    qs.set("page", feed.page);
    qs.set("limit", 30);
    try {
      const data = await api("/api/listings?" + qs.toString());
      feed.total = data.total;
      feed.rateUsd = data.rateUsd || feed.rateUsd;
      feed.updatedAt = data.updatedAt;
      feed.items = reset ? data.items : feed.items.concat(data.items);
      feed.done = feed.items.length >= data.total || data.items.length < 30;
      renderFeedMeta();
      renderFeed();
      $("#updText").textContent = "обновлено " + timeAgo(data.updatedAt) + " · " + nf.format(data.total ?? data.total) + " по фильтру";
      updateStatusBlock();
    } catch (e) {
      if (reset) $("#feedList").innerHTML = `<div class="empty">Не удалось загрузить ленту.<br><small>${esc(String(e.message || e))}</small></div>`;
      toast("Ошибка загрузки: " + (e.message || e));
    } finally {
      feed.loading = false;
    }
  }
  function skeleton() {
    return `<div class="card" style="height:230px;opacity:.55"></div><div class="card" style="height:230px;opacity:.4"></div>`;
  }
  function renderFeedMeta() {
    const f = state.filters;
    const hiddenCount = feed.items.filter((it) => state.hidden.includes(it.id)).length;
    const shown = feed.items.length - hiddenCount;
    $("#feedMeta").innerHTML = `<span>${esc(describeFilters(f))}</span><span>${nf.format(Math.max(0, feed.total - 0))} объявл.${feed.total ? "" : ""}</span>`;
  }
  function cardHtml(it) {
    const fav = state.favorites.includes(it.id);
    const fresh = it.firstSeen && state.lastVisit && Date.parse(it.firstSeen) > Date.parse(state.lastVisit);
    const ppm = it.priceUsd && it.area ? Math.round(it.priceUsd / it.area) : null;
    const specs = [
      it.rooms ? it.rooms + "-к" : it.rooms === 0 ? "Студия/своб." : "",
      it.area ? fmtNum(it.area) + " м²" : "",
      it.floor ? (it.storeys ? it.floor + "/" + it.storeys + " эт." : it.floor + " эт.") : "",
      it.year ? it.year + " г." : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const parts = [];
    if (it.town) parts.push(it.town);
    if (it.district && it.district !== it.town && it.district !== "Минский район") parts.push(it.district);
    if (it.micro && it.micro !== it.town) parts.push(it.micro);
    if (it.complex && /[А-Яа-яA-Za-z]/.test(it.complex)) parts.push(it.complex);
    if (it.metro) parts.push("м. " + it.metro);
    const loc = parts.join(" · ");
    let delta = "";
    if (it.prevPriceUsd && it.priceUsd && it.prevPriceUsd !== it.priceUsd) {
      delta =
        it.priceUsd < it.prevPriceUsd
          ? `<span class="price-down">↓ было ${fmtMoney(it.prevPriceUsd)}</span>`
          : `<span class="price-up">↑ было ${fmtMoney(it.prevPriceUsd)}</span>`;
    }
    const badges = [];
    if (it.isNew) badges.push(`<span class="tag new">Новостройка</span>`);
    if (fresh) badges.push(`<span class="tag fresh">новое</span>`);
    badges.push(`<span class="tag src">${it.src === "kufar" ? "kufar" : "realt"}</span>`);
    const byn = it.priceUsd ? Math.round(it.priceUsd * feed.rateUsd) : null;
    const img = it.img ? `<img loading="lazy" src="${esc(it.img)}" alt="" onerror="this.parentNode.classList.add('noimg')">` : "";
    return `<article class="card lcard" data-id="${esc(it.id)}">
  <div class="imgwrap">
    ${img}
    <div class="badges">${badges.join("")}</div>
    <button class="fav-btn ${fav ? "on" : ""}" data-act="fav" aria-label="В избранное">${fav ? "♥" : "♡"}</button>
  </div>
  <div class="body">
    <div class="price-row">
      <span class="price">${fmtMoney(it.priceUsd)}</span>
      ${ppm ? `<span class="ppm">$${nf.format(ppm)}/м²</span>` : ""}
      ${delta}
      ${byn ? `<span class="byn">≈ ${fmtRub(byn)} по курсу НБРБ</span>` : ""}
    </div>
    <div class="specs">${esc(specs || "—")}</div>
    ${loc ? `<div class="addr">${esc(loc)}</div>` : ""}
    <div class="title-line">${esc(it.title || "")}</div>
    <div class="card-foot">
      <span>${esc(timeAgo(it.created))}${it.seller ? " · " + esc(String(it.seller).slice(0, 28)) : ""}</span>
      <span><button class="hide-btn" data-act="hide">скрыть</button> · <a href="${esc(it.url)}" target="_blank" rel="noopener">Открыть →</a></span>
    </div>
  </div>
</article>`;
  }
  function renderFeed() {
    const items = feed.items.filter((it) => !state.hidden.includes(it.id));
    const box = $("#feedList");
    box.innerHTML = items.map(cardHtml).join("");
    $("#feedEmpty").classList.toggle("hidden", items.length > 0 || feed.loading);
    $("#moreBtn").classList.toggle("hidden", feed.done || feed.favOnly || items.length === 0);
    renderFeedMeta();
    applyPendingScroll();
  }
  async function loadMore() {
    if (feed.loading || feed.done) return;
    feed.page++;
    feed.loading = false;
    await loadFeed(false);
  }
  function renderFavFeed() {
    const items = state.favorites.map((id) => state.favItems[id]).filter(Boolean);
    $("#feedMeta").innerHTML = `<span>Избранное</span><span>${items.length} шт.</span>`;
    $("#feedList").innerHTML = items.length ? items.map(cardHtml).join("") : `<div class="empty">Пока пусто. Нажимайте ♡ на карточках — они появятся здесь.</div>`;
    $("#moreBtn").classList.add("hidden");
    $("#feedEmpty").classList.add("hidden");
  }

  // ---------------- новости (телеграм-каналы) ----------------
  const news = { items: [], offset: 0, total: 0, loading: false, done: false, q: "" };
  function setFeedMode(mode) {
    if (typeof setFilterFab === "function") setFilterFab(false);
    state.feedMode = mode === "news" ? "news" : "list";
    saveState();
    $("#feedPane").classList.toggle("hidden", state.feedMode !== "list");
    $("#newsPane").classList.toggle("hidden", state.feedMode !== "news");
    $$("#feedSeg button").forEach((b) => b.classList.toggle("on", b.dataset.feed === state.feedMode));
    if (state.feedMode === "news") loadNews(true);
    else if (!feed.items.length) loadFeed(true);
  }
  async function loadNews(reset) {
    if (news.loading) return;
    news.loading = true;
    if (reset) {
      news.offset = 0;
      news.items = [];
      news.done = false;
      $("#newsList").innerHTML = skeleton();
    }
    const qs = new URLSearchParams();
    qs.set("limit", "20");
    qs.set("offset", news.offset);
    if (news.q) qs.set("q", news.q);
    try {
      const data = await api("/api/news?" + qs.toString());
      news.total = data.total;
      news.items = reset ? data.items : news.items.concat(data.items);
      news.offset = news.items.length;
      news.done = news.offset >= data.total || data.items.length < 20;
      renderNews(data.updatedAt);
    } catch (e) {
      if (reset) $("#newsList").innerHTML = `<div class="empty">Не удалось загрузить новости.<br><small>${esc(String(e.message || e))}</small></div>`;
    } finally {
      news.loading = false;
    }
  }
  function renderNews(updatedAt) {
    const box = $("#newsList");
    box.innerHTML = news.items
      .map((p) => {
        const img = p.img ? `<img class="nimg" loading="lazy" src="${esc(p.img)}" alt="" onerror="this.remove()">` : "";
        const text = esc(p.text || "").replace(/\n/g, "<br>");
        return `<article class="card ncard">
  <div class="nhead"><span class="nch">${esc(p.channelTitle || p.channel || "Telegram")}</span><span class="ntime">${esc(timeAgo(p.date))}</span></div>
  ${img}
  <div class="ntext">${text}</div>
  <div class="card-foot"><span class="nsrc">Telegram</span><a href="${esc(p.url)}" target="_blank" rel="noopener">Открыть в Telegram →</a></div>
</article>`;
      })
      .join("");
    $("#newsMeta").innerHTML = `<span>${news.q ? "Поиск: «" + esc(news.q) + "»" : "Свежие посты из телеграм-каналов"}</span><span>${nf.format(news.total || 0)} постов</span>`;
    $("#newsMore").classList.toggle("hidden", news.done || news.items.length === 0);
    $("#newsEmpty").classList.toggle("hidden", news.items.length > 0 || news.loading);
    applyPendingScroll();
  }
  function loadMoreNews() {
    if (news.loading || news.done) return;
    loadNews(false);
  }

  // ---------------- favourites & hide ----------------
  function toggleFav(id) {
    const idx = state.favorites.indexOf(id);
    if (idx >= 0) {
      state.favorites.splice(idx, 1);
      delete state.favItems[id];
    } else {
      const it = feed.items.find((x) => x.id === id) || state.favItems[id];
      if (!it) return;
      state.favorites.unshift(id);
      state.favItems[id] = it;
    }
    saveNow();
    $$(`.lcard[data-id="${CSS.escape(id)}"] .fav-btn`).forEach((b) => {
      const on = state.favorites.includes(id);
      b.classList.toggle("on", on);
      b.textContent = on ? "♥" : "♡";
    });
    if (feed.favOnly) renderFavFeed();
    if (activeTab === "me") renderMe();
  }
  function hideItem(id) {
    if (!state.hidden.includes(id)) state.hidden.unshift(id);
    saveNow();
    if (feed.favOnly) renderFavFeed();
    else renderFeed();
    toast("Скрыто. Объявление больше не показывается");
  }

  // ---------------- watches ----------------
  function ensureTopic() {
    if (!state.settings.topic) {
      state.settings.topic = "mkv-" + uid(8);
      saveNow();
    }
    return state.settings.topic;
  }
  async function createWatch() {
    const topic = ensureTopic();
    const w = { id: uid(6), label: describeFilters(state.filters).slice(0, 80), filter: JSON.parse(JSON.stringify(state.filters)), enabled: true };
    try {
      await api("/api/watch?topic=" + encodeURIComponent(topic), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.assign({}, w, { topic: topic, appUrl: location.origin + location.pathname })),
      });
      state.watches.push(w);
      saveNow();
      toast("Подписка создана: «" + w.label + "». Уведомления придут в приложение ntfy", 3800);
      renderWatches();
    } catch (e) {
      toast("Не удалось создать подписку: " + (e.message || e));
    }
  }
  async function toggleWatch(id, enabled) {
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    w.enabled = enabled;
    saveNow();
    try {
      await api("/api/watch?topic=" + encodeURIComponent(ensureTopic()), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.assign({}, w, { topic: state.settings.topic, appUrl: location.origin + location.pathname })),
      });
    } catch (e) {
      toast("Не сохранилось на сервере");
    }
  }
  async function deleteWatch(id) {
    const w = state.watches.find((x) => x.id === id);
    if (!w) return;
    state.watches = state.watches.filter((x) => x.id !== id);
    saveNow();
    renderWatches();
    try {
      await api("/api/watch?topic=" + encodeURIComponent(ensureTopic()) + "&id=" + encodeURIComponent(id), { method: "DELETE" });
    } catch (e) {}
  }
  function renderWatches() {
    const box = $("#watchesList");
    if (!box) return;
    if (!state.watches.length) {
      box.innerHTML = `<div class="hint">Пока нет подписок. Задайте фильтр в «Ленте» и нажмите «🔔 Следить» — новые объявления под фильтр придут вам на iPhone.</div>`;
      return;
    }
    box.innerHTML = state.watches
      .map(
        (w) => `<div class="card watch" data-id="${esc(w.id)}">
  <div>
    <div class="wl">${esc(w.label)}</div>
    <div class="wf">${esc(describeFilters(Object.assign(defaultFilters(), w.filter || {})))}</div>
  </div>
  <div style="display:flex;align-items:center;gap:6px">
    <label class="switch"><input type="checkbox" data-act="wtoggle" ${w.enabled ? "checked" : ""}><span></span></label>
    <button class="del" data-act="wdel">✕</button>
  </div>
</div>`
      )
      .join("");
  }
  function renderNtfyBlock() {
    const topic = state.settings.topic;
    const el = $("#ntfyBlock");
    if (!el) return;
    if (!topic) {
      el.innerHTML = `<h4>Push-уведомления</h4><p class="p">Создайте подписку на поиск — и здесь появится тема для приложения ntfy.</p>`;
      return;
    }
    el.innerHTML = `<h4>Push-уведомления (ntfy)</h4>
<p class="p">1. Установите <a href="https://apps.apple.com/app/ntfy/id1625396347" target="_blank" rel="noopener">ntfy из App Store</a>.<br>2. В приложении нажмите «+» и подпишитесь на тему:</p>
<div class="code-row"><span class="mono" id="topicText">${esc(topic)}</span><button class="btn ghost small" id="copyTopic">Скопировать</button></div>
<div class="btn-row">
  <button class="btn ghost small" id="openNtfy">Открыть в ntfy</button>
  <button class="btn ghost small" id="testPush">Тестовое уведомление</button>
</div>
<div class="hint" style="padding-top:8px">Или откройте <a href="https://ntfy.sh/${esc(topic)}" target="_blank" rel="noopener">ntfy.sh/${esc(topic)}</a> в браузере — там видно все пришедшие сообщения.</div>`;
    const copyBtn = $("#copyTopic");
    if (copyBtn)
      copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(topic);
          toast("Тема скопирована");
        } catch (e) {
          toast("Скопируйте вручную: " + topic);
        }
      };
    const openBtn = $("#openNtfy");
    if (openBtn) openBtn.onclick = () => (location.href = "ntfy://ntfy.sh/" + topic);
    const testBtn = $("#testPush");
    if (testBtn)
      testBtn.onclick = async () => {
        try {
          testBtn.textContent = "Отправляю…";
          const r = await api("/api/watch?topic=" + encodeURIComponent(topic), {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ test: true }),
          });
          testBtn.textContent = "Тестовое уведомление";
          toast(r.ok ? "Отправлено — проверьте ntfy" : "Не отправилось (проверьте тему)");
        } catch (e) {
          testBtn.textContent = "Тестовое уведомление";
          toast("Ошибка: " + (e.message || e));
        }
      };
  }

  // ---------------- push о новостях ----------------
  function renderNewsPushBlock() {
    const el = $("#newsPushBlock");
    if (!el) return;
    const np = state.newsPush || { enabled: false, keywords: "" };
    el.innerHTML = `<h4>Push о новостях из телеграм-каналов</h4>
<p class="p">Пришлём уведомление, когда в отслеживаемых каналах выйдет пост с вашими ключевыми словами (Мингорисполком, Минскстрой, Экономическая газета, Беларусбанк, Правительство, МЖКХ, Realt, Domovita, Литовская о жилье и др.).</p>
<label class="check"><input type="checkbox" id="npEnabled" ${np.enabled ? "checked" : ""}><span>Присылать push о новостях</span></label>
<label class="flabel">Ключевые слова через запятую</label>
<textarea id="npKeywords" class="search-input" rows="2" placeholder="очередн, госзаказ, льготн…">${esc(np.keywords || "")}</textarea>
<div class="btn-row">
  <button class="btn ghost small" id="npSave">Сохранить</button>
  <button class="btn ghost small" id="npTest">Тестовое уведомление</button>
</div>`;
    const save = async (silent) => {
      state.newsPush = { enabled: $("#npEnabled").checked, keywords: $("#npKeywords").value.trim() };
      saveNow();
      const topic = ensureTopic();
      try {
        await api("/api/newswatch?topic=" + encodeURIComponent(topic), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ enabled: state.newsPush.enabled, keywords: state.newsPush.keywords }),
        });
        if (!silent) toast(state.newsPush.enabled ? "Сохранено — пуши о новостях включены" : "Сохранено — пуши о новостях выключены");
      } catch (e) {
        if (!silent) toast("Не сохранилось: " + (e.message || e));
      }
    };
    $("#npSave").onclick = () => save(false);
    $("#npEnabled").onchange = () => save(true);
    $("#npTest").onclick = async () => {
      try {
        const r = await api("/api/newswatch?topic=" + encodeURIComponent(ensureTopic()), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ test: true }),
        });
        toast(r.ok ? "Тестовый push отправлен — проверьте ntfy" : "Не отправилось");
      } catch (e) {
        toast("Ошибка: " + (e.message || e));
      }
    };
  }

  // ---------------- sync ----------------
  let syncTimer = null;
  function scheduleSync() {
    if (!state.settings.syncCode) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(pushSync, 1500);
  }
  function exportState() {
    return {
      v: 1,
      filters: state.filters,
      sort: state.sort,
      favorites: state.favorites,
      favItems: state.favItems,
      hidden: state.hidden,
      watches: state.watches,
      updatedAt: new Date().toISOString(),
    };
  }
  async function pushSync() {
    const code = state.settings.syncCode;
    if (!code) return;
    try {
      await api("/api/sync?code=" + encodeURIComponent(code), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(exportState()),
      });
    } catch (e) {
      console.warn("sync push failed", e);
    }
  }
  function mergeRemote(remote) {
    if (!remote || typeof remote !== "object") return;
    const union = (a, b) => Array.from(new Set([].concat(a || [], b || [])));
    state.favorites = union(state.favorites, remote.favorites);
    state.hidden = union(state.hidden, remote.hidden).slice(0, 2000);
    state.favItems = Object.assign({}, remote.favItems || {}, state.favItems || {});
    const map = new Map();
    [].concat(remote.watches || [], state.watches || []).forEach((w) => w && w.id && map.set(w.id, w));
    state.watches = Array.from(map.values());
    if (remote.sort && !state.sort) state.sort = remote.sort;
    saveNow();
  }
  async function pullSync(silent) {
    const code = state.settings.syncCode;
    if (!code) return;
    try {
      const remote = await api("/api/sync?code=" + encodeURIComponent(code));
      if (remote) mergeRemote(remote);
      await pushSync();
      if (!silent) toast("Синхронизировано");
      syncFilterUI();
      renderFeed();
      renderWatches();
      renderMe();
    } catch (e) {
      if (!silent) toast("Синхронизация не удалась: " + (e.message || e));
    }
  }
  function renderSyncBlock() {
    const el = $("#syncBlock");
    if (!el) return;
    const code = state.settings.syncCode;
    el.innerHTML = `<h4>Одно состояние на телефоне и компьютере</h4>
<p class="p">Избранное, скрытые объявления, фильтры и подписки можно синхронизировать по коду из 6 символов. Введите один и тот же код на обоих устройствах.</p>
<div class="code-row">
  <input class="code-input" id="syncCodeInput" maxlength="6" placeholder="КОД" value="${code ? esc(code) : ""}" autocapitalize="characters" autocomplete="off" spellcheck="false">
  <button class="btn ghost small" id="syncApply">${code ? "Обновить" : "Подключить"}</button>
</div>
<div class="btn-row">
  ${code ? '<button class="btn ghost small" id="syncOff">Отключить синхронизацию</button>' : '<button class="btn ghost small" id="syncNew">Создать новый код</button>'}
  <button class="btn ghost small" id="exportBtn">Экспорт файла</button>
  <button class="btn ghost small" id="importBtn">Импорт файла</button>
  <input type="file" id="importFile" accept="application/json" class="hidden">
</div>
${code ? `<div class="hint" style="padding-top:8px">Код: <b>${esc(code)}</b> · изменения уходят на сервер автоматически.</div>` : ""}`;
    const apply = $("#syncApply");
    if (apply)
      apply.onclick = async () => {
        const v = ($("#syncCodeInput").value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        if (!/^[A-Z0-9]{6}$/.test(v)) return toast("Код — 6 символов: буквы A–Z и цифры");
        state.settings.syncCode = v;
        saveNow();
        await pullSync(false);
        renderSyncBlock();
      };
    const off = $("#syncOff");
    if (off)
      off.onclick = () => {
        state.settings.syncCode = null;
        saveNow();
        renderSyncBlock();
        toast("Синхронизация отключена");
      };
    const nw = $("#syncNew");
    if (nw)
      nw.onclick = async () => {
        const code = Array.from({ length: 6 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 32)]).join("");
        state.settings.syncCode = code;
        saveNow();
        await pushSync();
        renderSyncBlock();
        toast("Код создан: " + code);
      };
    const exp = $("#exportBtn");
    if (exp)
      exp.onclick = () => {
        const blob = new Blob([JSON.stringify(exportState(), null, 2)], { type: "application/json" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "kvarтира-минск-backup.json".replace("kvarтира", "kvartira");
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
      };
    const imp = $("#importBtn");
    const file = $("#importFile");
    if (imp && file) {
      imp.onclick = () => file.click();
      file.onchange = () => {
        const f = file.files[0];
        if (!f) return;
        const r = new FileReader();
        r.onload = () => {
          try {
            mergeRemote(JSON.parse(r.result));
            saveNow();
            syncFilterUI();
            renderMe();
            toast("Импортировано");
            loadFeed(true);
          } catch (e) {
            toast("Не удалось прочитать файл");
          }
        };
        r.readAsText(f);
      };
    }
  }

  // ---------------- «Моё» ----------------
  function updateStatusBlock() {
    const el = $("#statusBlock");
    if (!el) return;
    const u = feed.updatedAt;
    el.innerHTML = `<h4>Данные</h4>
<p class="p">Найдено по фильтру: <b>${nf.format(feed.total || 0)}</b>, загружено на экран: <b>${nf.format(feed.items.length)}</b>. Обновлено: <b>${u ? new Date(u).toLocaleString("ru-RU") : "—"}</b>.<br>Курс НБРБ: <b>${feed.rateUsd} Br/$</b>. Источники: kufar.by, realt.by.</p>
<p class="p muted">Автообновление — каждые 15 минут в облаке (kufar, realt, телеграм-каналы, новостройки). Кнопка ниже перечитывает свежие данные с сайта.</p>`;
  }
  function renderMe() {
    updateStatusBlock();
    renderWatches();
    renderNtfyBlock();
    renderNewsPushBlock();
    renderSyncBlock();
    const favs = state.favorites.map((id) => state.favItems[id]).filter(Boolean);
    $("#favList").innerHTML = favs.length ? favs.map(cardHtml).join("") : `<div class="hint">Пусто. Нажимайте ♡ в ленте.</div>`;
    applyPendingScroll();
  }

  // ---------------- «Новостройки» ----------------
  const PROJECTS = [
    {
      name: "Новая Боровая",
      token: "Боровая",
      where: "Минский район, за МКАД (Боровляны / Новый Двор)",
      about: "Самый крупный жилой район пригорода: панель, монолит, клубные дома, парки и школы внутри кварталов. Застройщик — А-100 Девелопмент. Метро рядом нет: автобусы до Уручья, на машине 15–25 минут до МКАД.",
      price: "Ориентир: от $2318/м² (дом 1.5, «Арт-квартал», ноябрь 2026; сдача — I квартал 2028)",
      url: "https://newbor.by/",
      src: "4b.by 19.11.2026 · newbor.by",
    },
    {
      name: "Минск-Мир",
      token: "Минск-Мир",
      where: "Московский район, м. Аэродромная",
      about: "Крупный квартал в границах МКАД с метро «Аэродромная» и МФЦ; много новостроек от разных застройщиков и активная вторичка. Вариант для тех, кому нужен город, а не пригород.",
      price: "Цены — по объявлениям (см. список комплексов)",
      url: "",
      src: "данные kufar / realt",
    },
    {
      name: "Смолевичи — госзаказ для минских очередников",
      token: "Смолевичи",
      where: "город-спутник, ~25 км от Минска",
      about: "Дома УКС Мингорисполкома для минских очередников: панель серии М464, полная отделка, электроплита, металлическая дверь. Квартиры распределяют по направлениям исполкомов, часть — работникам бюджетных организаций по спискам.",
      price: "3205,87 и 3273,17 руб./м² с отделкой · ввод сентябрь–октябрь 2027",
      url: "https://4b.by/news/2026-11-16-smolevichi-dva-doma-420-kvartir",
      src: "4b.by 16.11.2026 · УКС Мингорисполкома",
    },
    {
      name: "Зелёный Бор",
      token: "Зеленый Бор,Зелёный Бор",
      where: "за МКАД, ул. Карвата",
      about: "Новый район для очередников: в 2026-м там уже строят жильё для нуждающихся, власти называют его главным резервом (потенциально до 4 млн м²). Старт продаж — шанс взять по цене госзаказа, пока локация не раскручена.",
      price: "Смотрите объявления по локации",
      url: "",
      src: "Мингорисполком · Onliner, 2025–2026",
    },
  ];
  async function loadNewTab() {
    tabLoaded.new = true;
    try {
      const [stats, newOnly] = await Promise.all([api("/api/stats"), api("/api/listings?new=1&limit=1")]);
      renderNewTab(stats, newOnly);
    } catch (e) {
      $("#projectsList").innerHTML = `<div class="empty">Не удалось загрузить статистику: ${esc(String(e.message || e))}</div>`;
    }
  }
  function renderNewTab(stats, newOnly) {
    const kpi = [
      { v: nf.format(stats.total || 0), l: "объявлений в базе" },
      { v: nf.format(stats.fresh24 || 0), l: "новых за сутки" },
      { v: stats.minskMedPpm ? "$" + nf.format(stats.minskMedPpm) : "—", l: "медиана $/м² · Минск" },
      { v: stats.moMedPpm ? "$" + nf.format(stats.moMedPpm) : "—", l: "медиана $/м² · пригород" },
    ];
    $("#newKpi").innerHTML = kpi.map((k) => `<div class="k"><div class="v">${esc(k.v)}</div><div class="l">${esc(k.l)}</div></div>`).join("");
    $("#projectsList").innerHTML = PROJECTS.map((p, i) => {
      const c = (stats.complexes || []).find((x) => new RegExp(p.token.split(",")[0].slice(0, 12), "i").test(x.name)) || null;
      return `<div class="card proj">
  <div class="name">${esc(p.name)}</div>
  <div class="where">${esc(p.where)}</div>
  <div class="about">${esc(p.about)}</div>
  <div class="price-tag">${esc(p.price)}${c ? " · в объявлениях: $" + nf.format(c.medPpm || 0) + "/м² (" + c.count + ")" : ""}</div>
  <div class="acts">
    <button class="btn primary small" data-token="${esc(p.token.split(",")[0])}">Смотреть объявления</button>
    ${p.url ? `<a class="btn ghost small" href="${esc(p.url)}" target="_blank" rel="noopener">Сайт</a>` : ""}
  </div>
  <div class="src">${esc(p.src)} · новостроек в базе: ${nf.format(newOnly.total || 0)}</div>
</div>`;
    }).join("");
    const complexes = (stats.complexes || []).filter((c) => !/^\d+$/.test(c.name));
    $("#complexList").innerHTML = complexes.length
      ? complexes
          .map(
            (c) => `<div class="complex-item" data-name="${esc(c.name)}">
  <div><div class="n">${esc(c.name)}</div><div class="c">${c.count} объявл.${c.fresh ? " · +" + c.fresh + " за сутки" : ""}</div></div>
  <div class="r"><div class="p">${c.medPpm ? "$" + nf.format(c.medPpm) + "/м²" : "—"}</div><div class="m">медиана</div></div>
</div>`
          )
          .join("")
      : `<div class="hint">Пока нет комплексов с 2+ объявлениями.</div>`;
    const towns = (stats.towns || []).filter((t) => t.count >= 3).slice(0, 14);
    const tbox = $("#townList");
    if (tbox) {
      tbox.innerHTML = towns
        .map(
          (t) => `<div class="complex-item" data-town="${esc(t.name)}">
  <div><div class="n">${esc(t.name)}</div><div class="c">${t.count} объявл.</div></div>
  <div class="r"><div class="p">${t.medPpm ? "$" + nf.format(t.medPpm) + "/м²" : "—"}</div><div class="m">медиана</div></div>
</div>`
        )
        .join("");
    }
    applyPendingScroll();
  }
  function feedByToken(token) {
    state.filters = Object.assign(defaultFilters(), { tokens: [token] });
    saveState();
    syncFilterUI();
    openTab("feed");
    loadFeed(true);
  }

  // ---------------- «Стройка»: что строится + планы + новости ----------------
  const PLANS = [
    {
      name: "Зелёный Бор (возле Колодищ)",
      when: "старт освоения — 2027",
      what: "Новый жилой район для минских очередников: первые дома уже строят, а с 2027 года начинают осваивать территорию рядом с Колодищами. Власти называют его главным резервом для нуждающихся (потенциально — миллионы квадратных метров).",
      src: "dolevoe.by 01.12.2026 · Мингорисполком",
      url: "https://www.dolevoe.by/lenta-novostei/minsk-zeleny-bor-kolodischi-2027-011226.html",
    },
    {
      name: "Лошица-10 и Лошица-5",
      when: "Лошица-10 — завершат в 2028 · Лошица-5 — старт в 2027",
      what: "Строительство микрорайона Лошица-10 полностью завершат в 2028 году, а новый квартал Лошица-5 начнут возводить в 2027-м. В планах — жильё, школы и поликлиники.",
      src: "npr.by 17.11.2026",
      url: "https://npr.by/loshitsu-10-dostroyat-v-2028-godu-a-loshitsu-5-nachnut-zastrayivat-v-2027/",
    },
    {
      name: "Планерная Гора (ул. Горецкого — Янковского)",
      when: "макет квартала — 09.2026",
      what: "Новый жилой квартал в границах улиц Горецкого и Янковского: обновлённый макет застройки представили осенью 2026 года.",
      src: "pro-n.by 18.09.2026",
      url: "https://pro-n.by/news/novostrojki/15434/",
    },
    {
      name: "Смолевичи: дома для минских очередников",
      when: "ввод — сентябрь–октябрь 2027",
      what: "Два панельных дома на 420 квартир от УКС Мингорисполкома по 3205,87 и 3273,17 руб./м² с полной отделкой. Квартиры — по направлениям исполкомов, часть — работникам бюджетных организаций. УКС прорабатывает ещё одну площадку в Смолевичах.",
      src: "4b.by 16.11.2026 · realt.by 16.11.2026",
      url: "https://4b.by/news/2026-11-16-smolevichi-dva-doma-420-kvartir",
    },
    {
      name: "УКС Мингорисполкома: 136 объектов",
      when: "план на 2026–2027",
      what: "Из 136 объектов УКСа 89 — в стадии проектирования и 47 — в строительстве: жильё для очередников, арендные дома, школы и поликлиники в Минске и Смолевичах.",
      src: "belta.by 16.11.2026",
      url: "https://belta.by/regions/view/uks-mingorispolkoma-ozvuchil-plany-zastrojki-stolitsy-i-smolevichej-811117-2026/",
    },
    {
      name: "Снос старого жилья под высотки",
      when: "обзор 07.10.2026",
      what: "В Минске под снос идут устаревшие малоэтажные дома — на их месте планируют новые высотки. Стоит следить, не попадёт ли в списки ваш район.",
      src: "tochka.by 07.10.2026",
      url: "https://tochka.by/articles/life/na_meste_starogo_zhilya_v_minske_postroyat_novye_vysotki_gde_i_kogda/",
    },
    {
      name: "Четыре новые площадки под дома в Минске",
      when: "07.2026",
      what: "В столице нашли четыре новые площадки под жилищное строительство — адреса и разбор в статье Onliner.",
      src: "realt.onliner.by 25.07.2026",
      url: "https://realt.onliner.by/2026/07/25/prosnulis-i-uznali",
    },
    {
      name: "«Великий камень»: новый жилой комплекс",
      when: "старт продаж — 11.2026",
      what: "В индустриальном парке строят ЖК с квартирами от 31 до 62 м² — цены и детали в статье.",
      src: "realt.onliner.by 09.11.2026",
      url: "http://realt.onliner.by/2026/11/09/v-velikom-kamne-postroyat-stilnyj-zhiloj-kompleks",
    },
  ];
  const STROYKA_FILTERS = [
    { id: "actual", label: "Актуальные (сдача 2026+)" },
    { id: "y2027", label: "Ввод в 2027" },
    { id: "y2028", label: "Ввод в 2028" },
    { id: "minsk", label: "Минск" },
    { id: "suburb", label: "Пригород" },
    { id: "priced", label: "С ценами" },
    { id: "all", label: "Все в каталоге" },
  ];
  const stroyka = { projects: [], news: [], updatedAt: null, loading: false };
  function tokenFromName(n) {
    return String(n || "")
      .replace(/^(ЖК|Жилой комплекс|Жилой квартал|МФК|Жилой дом)\s*/i, "")
      .replace(/[«»"']/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }
  function projectPass(p, f) {
    if (f === "minsk") return /^Минск[,.]/i.test(p.geo || "") && !/пригород/i.test(p.geo || "");
    if (f === "suburb") return !/^Минск[,.]/i.test(p.geo || "") || /пригород/i.test(p.geo || "");
    if (f === "priced") return (p.rooms || []).length > 0;
    if (f === "actual") return p.yearEnd == null || p.yearEnd >= 2026;
    if (f === "y2027") return p.yearEnd === 2027;
    if (f === "y2028") return p.yearEnd === 2028;
    return true;
  }
  function renderStroykaFilters() {
    const f = state.stroykaFilter || "actual";
    const box = $("#stroykaFilter");
    if (!box) return;
    box.innerHTML = STROYKA_FILTERS.map((x) => `<button class="chip ${f === x.id ? "on" : ""}" data-sf="${x.id}">${esc(x.label)}</button>`).join("");
  }
  function renderStroykaProjects() {
    const f = state.stroykaFilter || "actual";
    const list = stroyka.projects
      .filter((p) => projectPass(p, f))
      .sort((a, b) => (a.yearEnd || 9999) - (b.yearEnd || 9999) || (a.yearStart || 9999) - (b.yearStart || 9999));
    $("#stroykaProjects").innerHTML = list.length
      ? list
          .map((p) => {
            const img = p.img ? `<img class="pimg" loading="lazy" src="${esc(p.img)}" alt="" onerror="this.remove()">` : "";
            const rooms = (p.rooms || [])
              .map((r) => `<div class="room"><span>${esc(r.label)}${r.area ? " · " + esc(r.area) : ""}</span><b>${esc(r.cost || "—")}</b></div>`)
              .join("");
            return `<div class="card pcard">
  ${img}
  <div class="pbody">
    <div class="name">${esc(p.name)}</div>
    <div class="prow">
      ${p.year ? `<span class="pbadge">Сдача: ${esc(p.year)}</span>` : ""}
      ${p.klass ? `<span class="pbadge gray">${esc(p.klass)}</span>` : ""}
    </div>
    <div class="where" style="margin-top:6px">${esc(p.geo || "")}</div>
    ${rooms ? `<div class="rooms">${rooms}</div>` : p.klass || p.year ? "" : `<div class="about">Цены и комнатность уточняются на сайте проекта</div>`}
    ${p.desc ? `<div class="about">${esc(p.desc)}</div>` : ""}
    <div class="acts">
      <a class="btn ghost small" href="${esc(p.url)}" target="_blank" rel="noopener">Подробнее на Prometr →</a>
      <button class="btn ghost small" data-token="${esc(tokenFromName(p.name))}">Объявления в ленте</button>
    </div>
    ${p.updated ? `<div class="src" style="margin-top:8px">данные на ${esc(p.updated)}</div>` : ""}
  </div>
</div>`;
          })
          .join("")
      : `<div class="hint">Нет проектов под этот фильтр.</div>`;
    applyPendingScroll();
  }
  function renderStroykaPlans() {
    $("#stroykaPlans").innerHTML = PLANS.map(
      (x) => `<div class="card proj plan">
  <div class="name">${esc(x.name)}</div>
  <div class="when">${esc(x.when)}</div>
  <div class="about">${esc(x.what)}</div>
  <div class="src">${esc(x.src)} · <a href="${esc(x.url)}" target="_blank" rel="noopener">источник →</a></div>
</div>`
    ).join("");
  }
  function renderStroykaNews() {
    const box = $("#stroykaNews");
    if (!box) return;
    box.innerHTML = stroyka.news.length
      ? stroyka.news
          .map((p) => {
            const t = esc((p.text || "").slice(0, 420)).replace(/\n/g, "<br>");
            return `<article class="card ncard">
  <div class="nhead"><span class="nch">${esc(p.channelTitle || p.channel || "Telegram")}</span><span class="ntime">${esc(timeAgo(p.date))}</span></div>
  <div class="ntext">${t}</div>
  <div class="card-foot"><span class="nsrc">Telegram</span><a href="${esc(p.url)}" target="_blank" rel="noopener">Открыть →</a></div>
</article>`;
          })
          .join("")
      : `<div class="hint">Новостей стройки пока нет — подтянутся при следующем обновлении.</div>`;
  }
  async function loadStroykaTab() {
    tabLoaded.stroyka = true;
    renderStroykaFilters();
    renderStroykaPlans();
    $("#stroykaProjects").innerHTML = skeleton();
    try {
      const [pj, nw] = await Promise.all([api("/api/projects"), api("/api/news?tag=build&limit=8")]);
      stroyka.projects = pj.items || [];
      stroyka.updatedAt = pj.updatedAt;
      stroyka.news = nw.items || [];
      renderStroykaProjects();
      renderStroykaNews();
    } catch (e) {
      $("#stroykaProjects").innerHTML = `<div class="empty">Не удалось загрузить каталог: ${esc(String(e.message || e))}</div>`;
    }
  }

  // ---------------- knowledge base ----------------
  function renderKB() {
    const kb = window.KB;
    const box = $("#kbList");
    if (!kb || !box) return;
    box.innerHTML = kb.sections
      .map(
        (s, i) => `<details class="kb-section" ${i === 0 ? "open" : ""}>
  <summary><span class="t">${esc(s.title)}</span><span class="b">${esc(s.blurb || "")}</span></summary>
  <div class="kb-body">
    ${(s.items || []).map((it) => `<div class="kb-item"><h4>${esc(it.h)}</h4>${it.html}</div>`).join("")}
  </div>
</details>`
      )
      .join("");
    const foot = $("#verFoot");
    if (foot) foot.textContent = "данные на " + kb.updated;
  }

  // ---------------- calculator ----------------
  let calcInit = false;
  function initCalc() {
    if (calcInit) return;
    calcInit = true;
    const ids = ["cAdults", "cKids", "cCat", "cPrice", "cArea", "cRefi", "cBank", "cBankYears", "cMinsk"];
    ids.forEach((id) => {
      const el = $("#" + id);
      if (el) el.addEventListener("input", calc);
    });
    if (state.calc) {
      try {
        ids.forEach((id) => {
          if (state.calc[id] !== undefined && $("#" + id)) {
            if ($("#" + id).type === "checkbox") $("#" + id).checked = !!state.calc[id];
            else $("#" + id).value = state.calc[id];
          }
        });
      } catch (e) {}
    }
    calc();
    const sids = ["sProg", "sDep", "sOldShare", "sOldRate", "sOldYears", "sSum", "sPlan", "sShare", "sRefi"];
    sids.forEach((id) => {
      const el = $("#" + id);
      if (el) el.addEventListener("input", calcSjss);
    });
    if (state.sjss) {
      try {
        sids.forEach((id) => {
          if (state.sjss[id] !== undefined && $("#" + id)) $("#" + id).value = state.sjss[id];
        });
      } catch (e) {}
    }
    calcSjss();
    const pids = ["pAdults", "pKids", "pCat", "pPrice", "pArea", "pSjProg", "pSjSum", "pSjPlan", "pSjShare", "pRefi", "pBank", "pBankYears", "pMinsk"];
    pids.forEach((id) => {
      const el = $("#" + id);
      if (el) el.addEventListener("input", calcPlan);
    });
    if (state.plan) {
      try {
        pids.forEach((id) => {
          const el = $("#" + id);
          if (state.plan[id] !== undefined && el) {
            if (el.type === "checkbox") el.checked = !!state.plan[id];
            else el.value = state.plan[id];
          }
        });
      } catch (e) {}
    }
    calcPlan();
  }
  function calcPlan() {
    const out = $("#planOut");
    if (!out) return;
    const adults = Number($("#pAdults").value) || 1;
    const kids = Number($("#pKids").value) || 0;
    const cat = $("#pCat").value;
    const minsk = $("#pMinsk").checked;
    const priceUsd = Number(String($("#pPrice").value).replace(",", ".")) || 0;
    const areaInput = String($("#pArea").value).trim();
    const sjSum = Number(String($("#pSjSum").value).replace(",", ".")) || 0;
    const sjProg = $("#pSjProg") ? $("#pSjProg").value : "old";
    const isOld = sjProg === "old";
    const planParts = String($("#pSjPlan").value).split("|");
    const planM = Number(planParts[0]) || 38;
    const planY = Number(planParts[1]) || 10;
    const sjShare = Number($("#pSjShare").value) || 0.5;
    const refi = Number(String($("#pRefi").value).replace(",", ".")) || 9.25;
    const bank = Number(String($("#pBank").value).replace(",", ".")) || 14;
    const bankYears = Number($("#pBankYears").value) || 20;
    if ($("#pSjPlanLbl")) $("#pSjPlanLbl").style.display = isOld ? "none" : "";
    if ($("#pSjShareLbl")) $("#pSjShareLbl").style.display = isOld ? "none" : "";
    if ($("#pSjSumLbl")) $("#pSjSumLbl").firstChild && ($("#pSjSumLbl").childNodes[0].nodeValue = isOld ? "Накоплено на вкладе (старая система), руб. " : "Договорная сумма СЖСС, руб. ");
    state.plan = {
      pAdults: $("#pAdults").value, pKids: $("#pKids").value, pCat: cat, pPrice: $("#pPrice").value, pArea: areaInput,
      pSjProg: sjProg, pSjSum: $("#pSjSum").value, pSjPlan: $("#pSjPlan").value, pSjShare: $("#pSjShare").value, pRefi: $("#pRefi").value,
      pBank: $("#pBank").value, pBankYears: $("#pBankYears").value, pMinsk: minsk,
    };
    saveState();
    const rateUsd = feed.rateUsd || 3.02;
    const priceByn = priceUsd * rateUsd;
    const members = adults + kids;
    const cats = {
      none: null,
      other: { rate: 5, years: 20, share: 0.9 },
      young2: { rate: 5, years: 20, share: 0.9 },
      mil: { rate: 5, years: 20, share: 0.9 },
      small: { rate: Math.max(3, refi * 0.1), years: 20, share: 0.9 },
      many: { rate: 1, years: 40, share: 1.0 },
    };
    const c = cats[cat];
    const needKids = cat === "young2" ? 2 : cat === "many" ? 3 : 0;
    const kidsWarn = needKids && kids < needKids ? "⚠ Для категории «" + (cat === "young2" ? "молодая семья с двумя детьми" : "многодетная семья") + "» нужно несовершеннолетних детей не меньше " + needKids + " (сейчас указано " + kids + ") — на дату утверждения списков. Один ребёнок права на льготный кредит не добавляет. " : "";
    const normPer = cat === "many" ? 20 : minsk ? 15 : 20;
    const S = members * normPer;
    const factArea = areaInput ? Number(areaInput.replace(",", ".")) || S : S;
    const cost = factArea * priceByn;
    let lgCredit = 0, lgPay = 0, lgRate = 0, lgYears = 0;
    if (c) {
      lgCredit = S * priceByn * c.share;
      lgRate = c.rate;
      lgYears = c.years;
      lgPay = annuity(lgCredit, lgRate, lgYears);
    }
    let target, sjCredit, sjPay, sjRows = [];
    if (isOld) {
      // Старая система стройсбережений: вклад + кредит до 75% стоимости возведения (не более 3× вклада)
      target = sjSum;
      sjCredit = Math.min(0.75 * cost, 3 * sjSum, Math.max(0, cost - sjSum));
      sjPay = annuity(sjCredit, refi + 3, 20);
      sjRows.push([`Стройсбережения (старая система): вклад`, fmtRub(sjSum)]);
      sjRows.push([`Кредит СЖСС: до 75% стоимости (не более 3× вклада), ${(refi + 3).toFixed(2)}% на 20 лет`, `${fmtRub(sjCredit)} → ${fmtRub(sjPay)}/мес`]);
    } else {
      const n = planM - 2;
      target = sjSum * sjShare;
      const depPct = Math.max(0, refi - 2) + refi * 0.1;
      const rm = depPct / 100 / 12;
      const monthly = target > 0 && rm > 0 && n > 0 ? (target * rm) / (Math.pow(1 + rm, n) - 1) : 0;
      sjCredit = Math.max(0, sjSum - target);
      sjPay = annuity(sjCredit, refi + 1, planY);
      sjRows.push([`Стройсбережения: накоплено к концу ${planM} мес. (взнос ≈ ${fmtRub(monthly)}/мес × ${n})`, fmtRub(target)]);
      sjRows.push([`Кредит СЖСС (${Math.round(100 - sjShare * 100)}% договорной суммы)`, `${fmtRub(sjCredit)} под ${(refi + 1).toFixed(2)}% на ${planY} лет → ${fmtRub(sjPay)}/мес`]);
    }
    let rest = cost - lgCredit - target - sjCredit;
    const over = rest < -1;
    if (over) rest = 0;
    const bankPay = annuity(rest, bank, bankYears);
    const total = lgPay + sjPay + bankPay;
    const row = (k, v, bold) => `<div class="calc-row${bold ? " total" : ""}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`;
    const rows = [];
    rows.push(row(`Стоимость квартиры: ${fmtNum(factArea)} м² × $${nf.format(priceUsd)} (≈ ${fmtNum(priceByn)} руб./м²)`, fmtRub(cost)));
    if (c) {
      rows.push(row(`Льготный кредит по Указу № 95: норматив ${S} м² (${members} чел. × ${normPer} м²)`, `${fmtRub(lgCredit)} под ${lgRate.toFixed(2)}% на ${lgYears} лет → ${fmtRub(lgPay)}/мес`));
    } else {
      rows.push(row("Льготный кредит по Указу № 95", "не положен для выбранной категории"));
    }
    sjRows.forEach((r) => rows.push(row(r[0], r[1])));
    rows.push(row(`Остаток — банк для очередника под ${bank}% на ${bankYears} лет (или свои деньги)`, rest > 0 ? `${fmtRub(rest)} → ${fmtRub(bankPay)}/мес` : "0 — источников хватает"));
    rows.push(row("ИТОГО платежей в месяц", fmtRub(total), true));
    let note = kidsWarn;
    if (over) note += "⚠ Льготный кредит и стройсбережения вместе превышают стоимость квартиры — так не оформят: уменьшите использование СЖСС или льготного кредита, либо берите квартиру дороже/больше площадью. ";
    if (!c) {
      note += "Льготный кредит по Указу № 95 сейчас не положен (обычная категория). Право появится, если вы молодая семья (хотя бы одному супругу было до 31 года на дату постановки на учёт) и родится второй ребёнок — 5%, 90% норматива, 20 лет; или при третьем ребёнке — многодетные: 1%, 40 лет, 100% норматива, списание 75–100% долга. Один ребёнок права не добавляет. ";
    } else {
      note += "При рождении ребёнка условия не ухудшаются: молодой семье при рождении первого ребёнка списывается 10% долга, второго — 20%; при третьем ребёнке (многодетные) — ставка 1% на 40 лет, 100% норматива и списание 75–100% долга. ";
    }
    if (isOld) note += "Старая система: кредит до 75% стоимости возведения, накопить нужно от 25%; кредит можно взять в течение года после окончания сберегательного этапа; основной долг — с 13-го месяца. ";
    note += "Курс НБРБ в расчёте: " + rateUsd + " руб./$. ";
    if (lgCredit > 0) note += "По Указу № 95 свои средства — не менее 15% разницы между стоимостью норматива и кредитом. ";
    out.innerHTML = rows.join("") + `<div class="calc-note">${esc(note)}</div>`;
  }
  function calcSjss() {
    const el = $("#sjssOut");
    if (!el) return;
    const prog = $("#sProg") ? $("#sProg").value : "old";
    $$("#sjssCard .sold").forEach((l) => (l.style.display = prog === "old" ? "" : "none"));
    $$("#sjssCard .snew").forEach((l) => (l.style.display = prog === "old" ? "none" : ""));
    const refi = Number(String($("#sRefi").value).replace(",", ".")) || 9.25;
    state.sjss = {
      sProg: prog, sDep: $("#sDep").value, sOldShare: $("#sOldShare").value, sOldRate: $("#sOldRate").value, sOldYears: $("#sOldYears").value,
      sSum: $("#sSum").value, sPlan: $("#sPlan").value, sShare: $("#sShare").value, sRefi: $("#sRefi").value,
    };
    saveState();
    let rows = [];
    let note = "";
    if (prog === "old") {
      // Старая система стройсбережений: договоры по 21.09.2025
      const dep = Number(String($("#sDep").value).replace(",", ".")) || 0;
      const share = Number($("#sOldShare").value) || 0.25;
      const addPP = Number($("#sOldRate").value) || 3;
      const years = Math.max(1, Number($("#sOldYears").value) || 20);
      const rate = refi + addPP;
      const cost = dep / share;
      const credit = Math.max(0, cost - dep);
      const r = rate / 100 / 12;
      const nPay = Math.max(1, Math.round(years * 12) - 12);
      const d = credit / nPay;
      let bal = credit, totalInt = 0;
      for (let m = 0; m < 12; m++) totalInt += bal * r;
      const firstAfter = d + bal * r;
      for (let m = 0; m < nPay; m++) {
        totalInt += bal * r;
        bal -= d;
      }
      const lastAfter = d + d * r;
      rows = [
        ["Накоплено на вкладе", fmtRub(dep)],
        ["Стоимость возведения, которую покроет вклад + кредит", fmtRub(cost)],
        ["Кредит: до " + Math.round((1 - share) * 100) + "% стоимости (вклад — " + Math.round(share * 100) + "%)", fmtRub(credit)],
        ["Ставка и срок кредита", rate.toFixed(2) + "% (СР " + refi + "% + " + addPP + " п.п.) · до " + years + " лет"],
        ["Первые 12 месяцев — только проценты", fmtRub(credit * r) + " / мес"],
        ["С 13-го месяца: равные доли долга + проценты", fmtRub(firstAfter) + " → " + fmtRub(lastAfter) + " / мес"],
        ["Проценты за весь срок (оценка)", fmtRub(totalInt)],
        ["Всего выплат по кредиту", fmtRub(credit + totalInt)],
        ["Для сравнения: аннуитет под ту же ставку", fmtRub(annuity(credit, rate, years)) + " / мес"],
      ];
      note = "Старая система (договор по 21.09.2025): кредит до 75% стоимости возведения, накопить нужно не менее 25% стоимости. Кредит можно взять в течение года после окончания сберегательного этапа; право на кредит можно уступить близкому родственнику. Погашение равными долями, основной долг — с 13-го месяца после выдачи кредита. При доле 25% вклад 55 000 руб. даёт объект до 220 000 руб. и кредит до 165 000 руб.";
    } else {
      const D = Number(String($("#sSum").value).replace(",", ".")) || 0;
      const parts = String($("#sPlan").value).split("|");
      const planM = Number(parts[0]) || 38;
      const planY = Number(parts[1]) || 10;
      const share = Number($("#sShare").value) || 0.5;
      const n = planM - 2;
      const target = D * share;
      const depPercent = Math.max(0, refi - 2) + refi * 0.1;
      const r = depPercent / 100 / 12;
      const monthly = target > 0 && r > 0 ? (target * r) / (Math.pow(1 + r, n) - 1) : target / n;
      const paid = monthly * n;
      const income = target - paid;
      const credit = Math.max(0, D - target);
      const rate = refi + 1;
      const pay = annuity(credit, rate, planY);
      const over = pay * planY * 12 - credit;
      rows = [
        ["Договорная сумма", fmtRub(D)],
        ["Нужно накопить (" + Math.round(share * 100) + "% договорной суммы)", fmtRub(target)],
        ["Взнос в месяц (ориентир, с учётом % и премии)", fmtRub(monthly)],
        ["Ваши взносы за " + n + " мес.", fmtRub(paid)],
        ["Проценты по вкладу и премия государства (оценка)", fmtRub(income)],
        ["Кредит: " + Math.round((1 - share) * 100) + "% суммы", fmtRub(credit)],
        ["Ставка и срок кредита", rate.toFixed(2) + "% · до " + planY + " лет"],
        ["Платёж по кредиту (аннуитет)", fmtRub(pay) + " / мес"],
        ["Переплата по кредиту", fmtRub(over)],
        ["Для сравнения: та же сумма под 14% на " + planY + " лет", fmtRub(annuity(credit, 14, planY)) + " / мес"],
      ];
      note =
        (share < 0.5 ? "Доля 40/60 и 30/70 доступна для жилья вне Минска и Минского района. Для Минска — только 50/50. " : "") +
        "Кредит по СЖСС можно получить в течение 6 месяцев после окончания срока хранения. Вклад платит " +
        Math.max(0, refi - 2).toFixed(2) + "% + премия " + (refi * 0.1).toFixed(3) + "% (не облагаются налогом).";
    }
    el.innerHTML = rows.map((x) => `<div class="calc-row"><span>${esc(x[0])}</span><b>${esc(x[1])}</b></div>`).join("") + `<div class="calc-note">${esc(note)}</div>`;
  }
  function annuity(P, ratePct, years) {
    const r = ratePct / 100 / 12;
    const n = Math.max(1, Math.round(years * 12));
    if (!P || P <= 0) return 0;
    if (r <= 0) return P / n;
    return (P * r) / (1 - Math.pow(1 + r, -n));
  }
  function calc() {
    const adults = Number($("#cAdults").value) || 1;
    const kids = Number($("#cKids").value) || 0;
    const cat = $("#cCat").value;
    const minsk = $("#cMinsk").checked;
    const price = Number(String($("#cPrice").value).replace(",", ".")) || 0;
    const factAreaInput = String($("#cArea").value).trim();
    const refi = Number(String($("#cRefi").value).replace(",", ".")) || 9.25;
    const bankRate = Number(String($("#cBank").value).replace(",", ".")) || 14;
    const bankYears = Number($("#cBankYears").value) || 20;
    state.calc = { cAdults: $("#cAdults").value, cKids: $("#cKids").value, cCat: cat, cPrice: $("#cPrice").value, cArea: factAreaInput, cRefi: $("#cRefi").value, cBank: $("#cBank").value, cBankYears: $("#cBankYears").value, cMinsk: minsk };
    saveState();
    const cats = {
      many: { rate: 1, years: 40, share: 1.0, name: "многодетная семья" },
      young2: { rate: 5, years: 20, share: 0.9, name: "молодая семья с 2 детьми" },
      mil: { rate: 5, years: 20, share: 0.9, name: "военнослужащий" },
      small: { rate: Math.max(3, refi * 0.1), years: 20, share: 0.9, name: "малый город / спутник" },
      other: { rate: Math.max(5, refi * 0.2), years: 20, share: 0.9, name: "иные категории" },
    };
    const c = cats[cat] || cats.other;
    const needKids = cat === "young2" ? 2 : cat === "many" ? 3 : 0;
    const kidsWarn = needKids && kids < needKids ? "⚠ Для категории «" + (cat === "young2" ? "молодая семья с двумя детьми" : "многодетная семья") + "» нужно несовершеннолетних детей не меньше " + needKids + " (сейчас указано " + kids + "). " : "";
    const members = adults + kids;
    const normPer = cat === "many" ? 20 : minsk ? 15 : 20;
    const S = members * normPer;
    const factArea = factAreaInput ? Number(factAreaInput.replace(",", ".")) || S : S;
    const costNorm = S * price;
    const costFact = factArea * price;
    const credit = costNorm * c.share;
    const rest = Math.max(0, costFact - credit);
    const payLg = annuity(credit, c.rate, c.years);
    const payBankRest = annuity(rest, bankRate, bankYears);
    const payBankAll = annuity(costFact, bankRate, bankYears);
    const overLg = payLg * c.years * 12 - credit;
    const rows = [
      ["Норматив площади", `${S} м² (${members} чел. × ${normPer} м²)`],
      ["Стоимость норматива", fmtRub(costNorm)],
      [`Стоимость квартиры (${fmtNum(factArea)} м²)`, fmtRub(costFact)],
      ["Льготный кредит (" + Math.round(c.share * 100) + "% норматива)", fmtRub(credit)],
      ["Ставка и срок", `${c.rate.toFixed(2)}% · ${c.years} лет`],
      ["Платёж по льготному кредиту", fmtRub(payLg) + " / мес"],
      ["Переплата по льготному", fmtRub(overLg)],
      ["Остаток сверх кредита (свои или банк)", fmtRub(rest)],
      ["Если остаток взять в банке под " + bankRate + "%", fmtRub(payBankRest) + " / мес"],
      ["Для сравнения: вся сумма под " + bankRate + "%", fmtRub(payBankAll) + " / мес"],
    ];
    const totalMonthly = payLg + payBankRest;
    $("#calcOut").innerHTML =
      rows.map((r) => `<div class="calc-row"><span>${esc(r[0])}</span><b>${esc(r[1])}</b></div>`).join("") +
      `<div class="calc-row total"><span>Итого в месяц (льготный + банк на остаток)</span><b>${esc(fmtRub(totalMonthly))}</b></div>` +
      `<div class="calc-note">${esc(
        kidsWarn +
          (cat === "many"
            ? "Многодетным: кредит до 100% норматива, ставка 1%, срок 40 лет; при рождении детей долг списывается на 75–100% (условия — в разделе «Что вам даёт очередь»)."
            : "Кредит покрывает до 90% норматива; остальное — свои средства или банковский кредит (для очередников ставка банка ниже, см. «Схемы и лайфхаки»).")
      )}</div>`;
  }

  // ---------------- refresh ----------------
  async function triggerHardRefresh() {
    try {
      toast(window.MKVLocalApi ? "Перечитываю данные…" : "Обновляю данные из kufar и realt…", 4000);
      const r = await api("/api/refresh");
      await loadFeed(true);
      tabLoaded.new = false;
      if (activeTab === "new") loadNewTab();
      if (activeTab === "stroyka") {
        tabLoaded.stroyka = false;
        loadStroykaTab();
      }
      if (activeTab === "me") renderMe();
      toast(r && r.local ? "Данные перечитаны (архив обновляется в облаке каждые 15 минут)" : "Обновлено. Новых: " + (r.newCount != null ? r.newCount : 0), 3500);
    } catch (e) {
      toast("Не удалось обновить: " + (e.message || e), 4000);
    }
  }

  // ---------------- events ----------------
  function bind() {
    $$(".tabbar button").forEach((b) => (b.onclick = () => openTab(b.dataset.tab)));

    const sfb = $("#stroykaFilter");
    if (sfb)
      sfb.addEventListener("click", (e) => {
        const b = e.target.closest("[data-sf]");
        if (!b) return;
        state.stroykaFilter = b.dataset.sf;
        saveState();
        renderStroykaFilters();
        renderStroykaProjects();
      });
    $("#feedSeg").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-feed]");
      if (b) setFeedMode(b.dataset.feed);
    });
    const newsQ = $("#newsQ");
    if (newsQ) {
      newsQ.addEventListener(
        "input",
        debounce(() => {
          news.q = newsQ.value.trim();
          loadNews(true);
        }, 450)
      );
    }
    const newsMore = $("#newsMore");
    if (newsMore) newsMore.onclick = loadMoreNews;
    $("#locChips").addEventListener("click", (e) => {
      const b = e.target.closest("[data-preset]");
      if (b) applyPreset(b.dataset.preset);
    });
    $("#roomsSeg").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const v = b.dataset.rooms;
      if (v === "") state.filters.rooms = [];
      else if (v === "4") state.filters.rooms = [4, 5, 6];
      else state.filters.rooms = [Number(v)];
      saveState();
      syncFilterUI();
      loadFeed(true);
    });
    $("#newOnly").onchange = (e) => {
      state.filters.newOnly = e.target.checked;
      saveState();
      syncFilterUI();
      loadFeed(true);
    };
    $("#favOnly").onchange = (e) => {
      feed.favOnly = e.target.checked;
      loadFeed(true);
    };
    $("#sortSel").onchange = (e) => {
      state.sort = e.target.value;
      saveState();
      loadFeed(true);
    };
    $("#advBtn").onclick = openSheet;
    const fab = $("#filterFab");
    if (fab) fab.onclick = openSheet;
    $("#sheetBackdrop").onclick = closeSheet;
    $("#applyFilters").onclick = applySheet;
    $("#resetFilters").onclick = () => {
      state.filters = defaultFilters();
      saveState();
      syncFilterUI();
      closeSheet();
      loadFeed(true);
    };
    $("#fRooms").addEventListener("click", (e) => {
      const b = e.target.closest(".chip");
      if (b) b.classList.toggle("on");
    });
    $("#fDistricts").addEventListener("click", (e) => {
      const b = e.target.closest(".chip");
      if (b) b.classList.toggle("on");
    });
    $("#watchBtn").onclick = createWatch;
    $("#moreBtn").onclick = loadMore;
    $("#refreshBtn").onclick = async () => {
      const btn = $("#refreshBtn");
      if (btn.classList.contains("spin")) return;
      btn.classList.add("spin");
      try {
        const r = await api("/api/refresh");
        if (state.feedMode === "news") await loadNews(true);
        else await loadFeed(true);
        tabLoaded.new = false;
        if (activeTab === "new") loadNewTab();
        if (activeTab === "stroyka") {
          tabLoaded.stroyka = false;
          loadStroykaTab();
        }
        if (activeTab === "me") renderMe();
        const up = r && r.updatedAt ? new Date(r.updatedAt) : null;
        const hhmm = up ? up.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "";
        const added = r && r.newCount ? " (+" + r.newCount + " объявл.)" : "";
        toast(hhmm ? "Данные обновлены · " + hhmm + added : "Данные обновлены" + added);
      } catch (e) {
        toast("Не удалось обновить: " + (e.message || e));
      } finally {
        btn.classList.remove("spin");
      }
    };
    $("#hardRefresh").onclick = triggerHardRefresh;

    // delegated clicks
    document.addEventListener("click", (e) => {
      const fav = e.target.closest('[data-act="fav"]');
      if (fav) {
        const card = fav.closest(".lcard");
        if (card) toggleFav(card.dataset.id);
        return;
      }
      const hide = e.target.closest('[data-act="hide"]');
      if (hide) {
        const card = hide.closest(".lcard");
        if (card) hideItem(card.dataset.id);
        return;
      }
      const wt = e.target.closest('[data-act="wtoggle"]');
      if (wt) {
        const wrap = wt.closest(".watch");
        if (wrap) toggleWatch(wrap.dataset.id, wt.checked);
        return;
      }
      const wd = e.target.closest('[data-act="wdel"]');
      if (wd) {
        const wrap = wd.closest(".watch");
        if (wrap) deleteWatch(wrap.dataset.id);
        return;
      }
      const proj = e.target.closest("[data-token]");
      if (proj) {
        feedByToken(proj.dataset.token);
        return;
      }
      const cplx = e.target.closest(".complex-item");
      if (cplx) {
        const token = cplx.dataset.name || cplx.dataset.town;
        if (token) feedByToken(token);
        return;
      }
    });

    window.addEventListener(
      "scroll",
      () => {
        $("#topbar").classList.toggle("scrolled", window.scrollY > 4);
        saveScrollDebounced();
        onMainScroll();
      },
      { passive: true }
    );
    // перед переходом по ссылке сохраняем позицию, чтобы вернуться туда же
    document.addEventListener(
      "click",
      (e) => {
        const a = e.target && e.target.closest ? e.target.closest("a[href]") : null;
        if (a) saveScrollNow();
      },
      true
    );
    window.addEventListener("pagehide", saveScrollNow);
    window.addEventListener("beforeunload", saveScrollNow);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") {
        saveScrollNow();
        return;
      }
      if (state.settings.syncCode) pullSync(true);
      // возврат на вкладку: перезагружаем данные, но позицию не сбрасываем
      const y = Math.max(0, Math.round(window.scrollY || 0));
      if (activeTab === "feed") {
        if (!pendingScroll && y > 0) pendingScroll = y;
        if (state.feedMode === "news") loadNews(true);
        else if (feed.items.length) loadFeed(true);
        else applyPendingScroll();
      } else if (activeTab === "stroyka") {
        if (!pendingScroll && y > 0) pendingScroll = y;
        tabLoaded.stroyka = false;
        loadStroykaTab();
      } else if (activeTab === "new") {
        if (!pendingScroll && y > 0) pendingScroll = y;
        tabLoaded.new = false;
        loadNewTab();
      } else {
        applyPendingScroll();
      }
    });
  }

  // ---------------- init ----------------
  async function init() {
    loadState();
    bind();
    renderKB();
    $("#sortSel").value = state.sort || "new";
    syncFilterUI();
    renderWatches();
    renderNtfyBlock();
    renderNewsPushBlock();
    renderSyncBlock();
    if (!state.settings.topic) ensureTopic();
    try {
      const nw = await api("/api/newswatch?topic=" + encodeURIComponent(state.settings.topic));
      if (nw) state.newsPush = { enabled: nw.enabled !== false, keywords: nw.keywords || "" };
    } catch (e) {}
    if (state.feedMode === "news") setFeedMode("news");
    else $$("#feedSeg button").forEach((b) => b.classList.toggle("on", b.dataset.feed === "list"));
    if (state.settings.syncCode) {
      try {
        const remote = await api("/api/sync?code=" + encodeURIComponent(state.settings.syncCode));
        if (remote) mergeRemote(remote);
        syncFilterUI();
      } catch (e) {}
    }
    const st = state.ui && state.ui.tab && ["feed", "stroyka", "new", "kb", "me"].indexOf(state.ui.tab) >= 0 ? state.ui.tab : "feed";
    const savedY = (state.ui && state.ui.scroll && state.ui.scroll[st]) || 0;
    pendingScroll = savedY;
    await loadFeed(true);
    if (st !== "feed") {
      openTab(st, { restore: true });
    } else {
      applyPendingScroll();
    }
    state.lastVisit = new Date().toISOString();
    saveNow();
    if (state.settings.syncCode) pushSync();
    // service worker
    if ("serviceWorker" in navigator && location.protocol !== "file:") {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (hadController) location.reload();
      });
      navigator.serviceWorker
        .register("sw.js")
        .then((reg) => {
          const check = () => reg.update().catch(() => {});
          check();
          document.addEventListener("visibilitychange", () => {
            if (!document.hidden) check();
          });
          window.addEventListener("focus", check);
        })
        .catch(() => {});
    }
  }
  document.addEventListener("DOMContentLoaded", init);
})();
