/* Локальный API для статичного режима (GitHub Pages).
   Данные — в ./data/*.json, фильтрация, сортировка и статистика считаются в браузере.
   app.js вызывает MKVLocalApi(path, opts); возврат undefined = запрос идёт по сети как раньше. */
(function () {
  "use strict";

  const NEAR_TOWNS = [
    "минский район",
    "боровляны",
    "колодищи",
    "копище",
    "смолевичи",
    "фаниполь",
    "дзержинск",
    "заславль",
    "логойск",
    "мачулищи",
    "ратомка",
    "ждановичи",
    "прилуки",
    "ельница",
    "сеница",
    "цесино",
    "михановичи",
    "новый двор",
    "острошицкий городок",
    "зеленый бор",
    "боровая",
    "аксаковщина",
    "королев стан",
    "некрасово",
    "заказинец",
    "дубровка",
    "осиновщина",
    "слобода",
    "вишневка",
    "деревня",
  ];

  function isNearMinsk(it) {
    if (it.town === "Минск" && it.region === "Минск") return true;
    const town = String(it.town || "").toLowerCase();
    const dist = String(it.district || "").toLowerCase();
    if (dist.includes("минский район")) return true;
    return NEAR_TOWNS.indexOf(town) >= 0;
  }

  function matchFilter(it, f) {
    if (!f) return true;
    if (Array.isArray(f.rooms) && f.rooms.length) {
      if (f.rooms.indexOf(Number(it.rooms)) < 0) return false;
    }
    if (f.pmin != null && f.pmin !== "" && !(it.priceUsd >= Number(f.pmin))) return false;
    if (f.pmax != null && f.pmax !== "" && !(it.priceUsd <= Number(f.pmax))) return false;
    if (f.amin != null && f.amin !== "" && !(it.area >= Number(f.amin))) return false;
    if (f.amax != null && f.amax !== "" && !(it.area <= Number(f.amax))) return false;
    if (f.newOnly && !it.isNew) return false;
    if (f.src && f.src !== "all") {
      const arr = String(f.src).split(",");
      if (arr.indexOf(it.src) < 0) return false;
    }
    if (f.loc && f.loc !== "all") {
      const isMinsk = it.town === "Минск" && it.region === "Минск";
      if (f.loc === "minsk" && !isMinsk) return false;
      if (f.loc === "mo" && isMinsk) return false;
      if (f.loc === "near" && !isNearMinsk(it)) return false;
    }
    if (Array.isArray(f.districts) && f.districts.length) {
      if (f.districts.indexOf(it.district) < 0) return false;
    }
    const hay = (
      (it.title || "") +
      " " +
      (it.address || "") +
      " " +
      (it.complex || "") +
      " " +
      (it.town || "") +
      " " +
      (it.district || "") +
      " " +
      (it.metro || "") +
      " " +
      (it.micro || "") +
      " " +
      (it.body || "")
    ).toLowerCase();
    if (Array.isArray(f.tokens) && f.tokens.length) {
      const toks = f.tokens.map((t) => String(t).toLowerCase().trim()).filter(Boolean);
      if (toks.length && !toks.some((t) => hay.indexOf(t) >= 0)) return false;
    }
    if (Array.isArray(f.excl) && f.excl.length) {
      const ex = f.excl.map((t) => String(t).toLowerCase().trim()).filter(Boolean);
      if (ex.some((t) => hay.indexOf(t) >= 0)) return false;
    }
    if (f.q) {
      const words = String(f.q).toLowerCase().split(/\s+/).filter(Boolean);
      if (words.some((w) => hay.indexOf(w) < 0)) return false;
    }
    return true;
  }

  function sortItems(items, sort) {
    const a = items.slice();
    if (sort === "price") a.sort((x, y) => (x.priceUsd || 9e9) - (y.priceUsd || 9e9));
    else if (sort === "ppm") a.sort((x, y) => (x.area ? x.priceUsd / x.area : 9e9) - (y.area ? y.priceUsd / y.area : 9e9));
    else if (sort === "area") a.sort((x, y) => (y.area || 0) - (x.area || 0));
    else a.sort((x, y) => String(y.created || "").localeCompare(String(x.created || "")));
    return a;
  }

  function parseFilters(sp) {
    const g = (k) => sp.get(k);
    const numOrNull = (k) => (g(k) === null || g(k) === "" ? null : Number(g(k)));
    return {
      q: g("q") || "",
      rooms: g("rooms") ? g("rooms").split(",").map(Number).filter((n) => Number.isFinite(n)) : [],
      pmin: numOrNull("pmin"),
      pmax: numOrNull("pmax"),
      amin: numOrNull("amin"),
      amax: numOrNull("amax"),
      newOnly: g("new") === "1",
      src: g("src") || "all",
      loc: g("loc") || "all",
      districts: g("dist") ? g("dist").split(",").filter(Boolean) : [],
      tokens: g("tokens") ? g("tokens").split(",").filter(Boolean) : [],
      excl: g("excl") ? g("excl").split(",").filter(Boolean) : [],
    };
  }

  function median(arr) {
    if (!arr.length) return null;
    const a = arr.slice().sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
  }

  // ---------- загрузка данных ----------
  const cache = { items: null, meta: null, news: null, projects: null, at: { items: 0, news: 0, projects: 0 } };
  // Данные в памяти считаем свежими 5 минут; потом перечитываем с ревалидацией (ETag → 304, если файл не менялся).
  const TTL = 5 * 60 * 1000;

  async function getJson(name, mode) {
    // mode: "force" — скачать заново (no-store); "revalidate" — спросить сервер (no-cache, 304 если не менялось); иначе кэш браузера
    if (mode === "force") {
      const res = await fetch("data/" + name + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status + " data/" + name);
      return res.json();
    }
    const res = await fetch("data/" + name, { cache: mode === "revalidate" ? "no-cache" : "default" });
    if (!res.ok) throw new Error("HTTP " + res.status + " data/" + name);
    return res.json();
  }
  async function ensureListings(force) {
    const fresh = cache.items && Date.now() - cache.at.items < TTL;
    if (fresh && !force) return cache.items;
    const mode = force ? "force" : cache.items ? "revalidate" : undefined;
    const [doc, meta] = await Promise.all([
      getJson("listings.json", mode),
      getJson("meta.json", mode).catch(() => ({})),
    ]);
    cache.items = (doc && doc.items) || [];
    cache.meta = meta || {};
    cache.at.items = Date.now();
    return cache.items;
  }
  async function ensureMeta() {
    if (!cache.meta || Date.now() - cache.at.items > TTL) await ensureListings();
    return cache.meta || {};
  }
  async function ensureNews(force) {
    const fresh = cache.news && Date.now() - cache.at.news < TTL;
    if (fresh && !force) return cache.news;
    cache.news = (await getJson("news.json", force ? "force" : cache.news ? "revalidate" : undefined)) || { items: [], updatedAt: null };
    cache.at.news = Date.now();
    return cache.news;
  }
  async function ensureProjects(force) {
    const fresh = cache.projects && Date.now() - cache.at.projects < TTL;
    if (fresh && !force) return cache.projects;
    cache.projects = (await getJson("projects.json", force ? "force" : cache.projects ? "revalidate" : undefined)) || { items: [], updatedAt: null };
    cache.at.projects = Date.now();
    return cache.projects;
  }

  // ---------- обработчики ----------
  async function handleListings(url) {
    const items = await ensureListings();
    const meta = await ensureMeta();
    const sp = url.searchParams;
    const f = parseFilters(sp);
    const sort = sp.get("sort") || "new";
    const page = Math.max(1, Number(sp.get("page") || 1));
    const limit = Math.min(100, Math.max(1, Number(sp.get("limit") || 30)));
    const filtered = items.filter((it) => matchFilter(it, f));
    const sorted = sortItems(filtered, sort);
    const start = (page - 1) * limit;
    return {
      total: sorted.length,
      page,
      limit,
      updatedAt: meta.updatedAt || null,
      rateUsd: meta.rateUsd || 3.3,
      items: sorted.slice(start, start + limit),
    };
  }

  async function handleStats() {
    const items = await ensureListings();
    const meta = (await ensureMeta()) || {};
    const ppm = (it) => (it.priceUsd && it.area && it.area >= 5 && it.area <= 400 ? it.priceUsd / it.area : null);
    const groups = { complexes: new Map(), towns: new Map(), districts: new Map() };
    const ppmMinsk = [];
    const ppmMo = [];
    let fresh24 = 0;
    const dayAgo = Date.now() - 24 * 3600 * 1000;
    for (const it of items) {
      if (it.firstSeen && Date.parse(it.firstSeen) > dayAgo) fresh24++;
      const p = ppm(it);
      const add = (map, name) => {
        if (!name) return;
        let g = map.get(name);
        if (!g) {
          g = { name: name, count: 0, p: [], usd: [], new: 0 };
          map.set(name, g);
        }
        g.count++;
        if (p) g.p.push(p);
        if (it.priceUsd) g.usd.push(it.priceUsd);
        if (it.firstSeen && Date.parse(it.firstSeen) > dayAgo) g.new++;
      };
      if (p) {
        if (it.town === "Минск") ppmMinsk.push(p);
        else ppmMo.push(p);
      }
      if (it.complex) add(groups.complexes, it.complex);
      if (it.town && it.town !== "Минск") add(groups.towns, it.town);
      if (it.town === "Минск" && it.district) add(groups.districts, it.district);
    }
    const pack = (mp) =>
      Array.from(mp.values())
        .filter((g) => g.count >= 2)
        .map((g) => ({
          name: g.name,
          count: g.count,
          fresh: g.new,
          medPpm: g.p.length ? Math.round(median(g.p)) : null,
          medUsd: g.usd.length ? median(g.usd) : null,
        }))
        .sort((a, b) => b.count - a.count);
    return {
      updatedAt: meta.updatedAt || null,
      meta: meta,
      total: items.length,
      fresh24: fresh24,
      minskMedPpm: ppmMinsk.length ? Math.round(median(ppmMinsk)) : null,
      moMedPpm: ppmMo.length ? Math.round(median(ppmMo)) : null,
      complexes: pack(groups.complexes).slice(0, 40),
      towns: pack(groups.towns).slice(0, 40),
      districts: pack(groups.districts).slice(0, 20),
    };
  }

  async function handleNews(url) {
    const sp = url.searchParams;
    const limit = Math.min(60, Math.max(1, Number(sp.get("limit") || 20)));
    const offset = Math.max(0, Number(sp.get("offset") || 0));
    const q = (sp.get("q") || "").trim().toLowerCase();
    const ch = sp.get("ch") || "";
    const doc = await ensureNews();
    let items = doc.items || [];
    if (ch) items = items.filter((p) => p.channel === ch);
    const tag = sp.get("tag") || "";
    if (tag === "build") {
      const BUILD_RE = /новостройк|жилой район|жилой комплекс|жилой квартал|жк\s|жк «|жк "|микрорайон|многоэтаж|высотк|госзаказ|укс\b|ввод[а-я]* (в )?эксплуат|сдач[аи] дом|строительств[оа] жил|жилищн|застройк|домов на \d|дом на \d+ квартир|снос[а-я]* дом|очередник|квартир[аы] от застройщик/i;
      items = items.filter((p) => BUILD_RE.test((p.text || "") + " " + (p.channelTitle || "")));
    }
    if (q) {
      const words = q.split(/\s+/).filter(Boolean);
      items = items.filter((p) => {
        const hay = (p.text + " " + (p.channelTitle || "")).toLowerCase();
        return words.every((w) => hay.indexOf(w) >= 0);
      });
    }
    return { total: items.length, offset: offset, limit: limit, updatedAt: doc.updatedAt, items: items.slice(offset, offset + limit) };
  }

  async function handleProjects() {
    const doc = await ensureProjects();
    return { total: (doc.items || []).length, updatedAt: doc.updatedAt || null, items: doc.items || [] };
  }

  async function ntfyPublish(topic, payload) {
    try {
      const res = await fetch("https://ntfy.sh/" + encodeURIComponent(topic), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.assign({ topic: topic }, payload)),
      });
      return res.ok;
    } catch (e) {
      return false;
    }
  }

  async function handleWatch(url, opts) {
    const topic = (url.searchParams.get("topic") || "").toLowerCase();
    const method = (opts.method || "GET").toUpperCase();
    if (method === "GET") return [];
    if (method === "POST") {
      let body = {};
      try {
        body = JSON.parse(opts.body || "{}");
      } catch (e) {}
      if (body.test) {
        const ok = await ntfyPublish(topic, {
          title: "Проверка уведомлений · Квартира.Минск",
          message: "Если вы видите это сообщение — подписка работает. Сюда будут приходить новые объявления по вашему поиску.",
          tags: ["white_check_mark"],
        });
        return { ok: ok, tested: true };
      }
      return { ok: true, watch: body };
    }
    if (method === "DELETE") return { ok: true };
    return { ok: false };
  }

  async function handleNewsWatch(url, opts) {
    const topic = (url.searchParams.get("topic") || "").toLowerCase();
    const method = (opts.method || "GET").toUpperCase();
    if (method === "GET") return null;
    if (method === "POST") {
      let body = {};
      try {
        body = JSON.parse(opts.body || "{}");
      } catch (e) {}
      if (body.test) {
        const ok = await ntfyPublish(topic, {
          title: "Проверка новостей · Квартира.Минск",
          message: "Push о новостях из телеграм-каналов работает. Пришлём, когда выйдет что-то по вашим ключевым словам.",
          tags: ["newspaper"],
        });
        return { ok: ok, tested: true };
      }
      return { ok: true, watch: body };
    }
    return { ok: false };
  }

  function handleSync(url, opts) {
    const code = String(url.searchParams.get("code") || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!/^[A-Z0-9]{6}$/.test(code)) return { error: "code must be 6 chars A-Z0-9" };
    const key = "mkv-sync-" + code;
    const method = (opts.method || "GET").toUpperCase();
    if (method === "GET") {
      try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    }
    if (method === "POST") {
      try {
        localStorage.setItem(key, opts.body || "{}");
      } catch (e) {}
      return { ok: true };
    }
    return { error: "method" };
  }

  async function handleRefresh() {
    // «Обновить»: принудительно перечитываем статические JSON в обход кэша
    const prevTotal = (cache.items || []).length;
    const [doc, meta, news, projects] = await Promise.all([
      getJson("listings.json", "force"),
      getJson("meta.json", "force").catch(() => ({})),
      getJson("news.json", "force").catch(() => null),
      getJson("projects.json", "force").catch(() => null),
    ]);
    cache.items = (doc && doc.items) || [];
    cache.meta = meta || {};
    cache.at.items = Date.now();
    if (news) {
      cache.news = news;
      cache.at.news = Date.now();
    }
    if (projects) {
      cache.projects = projects;
      cache.at.projects = Date.now();
    }
    const newCount = Math.max(0, cache.items.length - prevTotal);
    return { ok: true, local: true, total: cache.items.length, newCount, updatedAt: cache.meta.updatedAt || null };
  }

  async function localApi(path, opts) {
    opts = opts || {};
    const url = new URL(path, location.href);
    const p = url.pathname.replace(/\/+$/, "");
    try {
      if (p.endsWith("/api/listings")) return await handleListings(url);
      if (p.endsWith("/api/stats")) return await handleStats();
      if (p.endsWith("/api/meta")) {
        const meta = await ensureMeta();
        await ensureListings();
        return { updatedAt: meta.updatedAt || null, total: (cache.items || []).length, meta: meta };
      }
      if (p.endsWith("/api/news")) return await handleNews(url);
      if (p.endsWith("/api/projects")) return await handleProjects();
      if (p.endsWith("/api/watch")) return await handleWatch(url, opts);
      if (p.endsWith("/api/newswatch")) return await handleNewsWatch(url, opts);
      if (p.endsWith("/api/sync")) return handleSync(url, opts);
      if (p.endsWith("/api/refresh")) return await handleRefresh();
    } catch (e) {
      throw new Error("local api: " + (e && e.message ? e.message : e));
    }
    return undefined;
  }

  window.MKVLocalApi = localApi;
})();
