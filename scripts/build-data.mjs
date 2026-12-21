// Сборка статического сайта с данными: dist/ = web/ + dist/data/*.json
// Запускается локально и в GitHub Actions (по расписанию).
// Прежние данные берутся из dist/data (кэш) или с живого сайта (PREV_URL), чтобы
// сохранять firstSeen и историю цен между запусками.
import fs from "node:fs";
import path from "node:path";
import { fetchKufar, fetchRealt, fetchRateUsd, fetchTelegram, fetchPrometrProjects } from "./sources.mjs";

const ROOT = path.resolve(new URL("..", import.meta.url).pathname);
const WEB = path.join(ROOT, "web");
const DIST = path.join(ROOT, "dist");
const DATA = path.join(DIST, "data");
const PREV_URL = process.env.PREV_URL || "";
const CUTOFF = Date.now() - 45 * 24 * 3600 * 1000;

fs.mkdirSync(DATA, { recursive: true });

async function readPrev(name) {
  const local = path.join(DATA, name);
  if (fs.existsSync(local)) {
    try {
      return JSON.parse(fs.readFileSync(local, "utf8"));
    } catch (e) {}
  }
  if (PREV_URL) {
    try {
      const res = await fetch(PREV_URL + name, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(30000) });
      if (res.ok) return await res.json();
    } catch (e) {
      console.warn("prev " + name + ": " + (e.message || e));
    }
  }
  return null;
}

const t0 = Date.now();
const now = new Date().toISOString();

// ---------- объявления ----------
const prevDoc = (await readPrev("listings.json")) || { items: [] };
const prevMetaDoc = (await readPrev("meta.json")) || {};
const prevItems = prevDoc.items || [];

const jobs = [
  fetchKufar({ rgn: 7, pages: 8 }), // Минск
  fetchKufar({ rgn: 5, pages: 4 }), // Минская область
  fetchRealt("/sale/flats/", 5), // Минск
  fetchRealt("/sale/flats/minskij-rajon/", 12), // Минский район + пригород
];
const results = await Promise.allSettled(jobs);
const fetched = [];
const errors = [];
results.forEach((r) => {
  if (r.status === "fulfilled") fetched.push(...r.value);
  else errors.push(String((r.reason && r.reason.message) || r.reason));
});

const map = new Map(prevItems.map((it) => [it.id, it]));
let newCount = 0;
for (const it of fetched) {
  if (!it.priceUsd && !it.area && !it.title) continue;
  const old = map.get(it.id);
  if (old) {
    const merged = { ...old, ...it, firstSeen: old.firstSeen || old.seenAt || it.seenAt };
    if (old.priceUsd && it.priceUsd && old.priceUsd !== it.priceUsd) merged.prevPriceUsd = old.priceUsd;
    else if (old.prevPriceUsd) merged.prevPriceUsd = old.prevPriceUsd;
    map.set(it.id, merged);
  } else {
    it.firstSeen = it.seenAt;
    newCount++;
    map.set(it.id, it);
  }
}
let items = [...map.values()].filter((it) => {
  const t = Date.parse(it.seenAt || it.created || now);
  return !Number.isFinite(t) || t > CUTOFF;
});
if (items.length > 14000) {
  items.sort((a, b) => String(b.seenAt).localeCompare(String(a.seenAt)));
  items = items.slice(0, 14000);
}

const rateUsd = (await fetchRateUsd()) || prevMetaDoc.rateUsd || 3.3;

// компактная запись для клиента
function trim(it) {
  const o = {
    id: it.id,
    src: it.src,
    url: it.url,
    title: (it.title || "").slice(0, 160),
    priceUsd: it.priceUsd,
    rooms: it.rooms,
    area: it.area,
    floor: it.floor,
    storeys: it.storeys,
    year: it.year,
    complex: it.complex || "",
    isNew: !!it.isNew,
    region: it.region || "",
    town: it.town || "",
    district: it.district || "",
    micro: it.micro || "",
    metro: it.metro || "",
    address: it.address || "",
    img: it.img || "",
    seller: it.seller || "",
    created: it.created || "",
    body: (it.body || "").slice(0, 220),
    firstSeen: it.firstSeen || it.seenAt || "",
  };
  if (it.prevPriceUsd) o.prevPriceUsd = it.prevPriceUsd;
  return o;
}
const trimmed = items.map(trim).filter((it) => it.priceUsd);
const bySrc = {};
for (const it of trimmed) bySrc[it.src] = (bySrc[it.src] || 0) + 1;
const meta = {
  updatedAt: now,
  rateUsd,
  total: trimmed.length,
  bySrc,
  newCount,
  errors: errors.slice(0, 3),
};
fs.writeFileSync(path.join(DATA, "listings.json"), JSON.stringify({ items: trimmed }));
fs.writeFileSync(path.join(DATA, "meta.json"), JSON.stringify(meta));
console.log("listings:", trimmed.length, bySrc, "new:", newCount, "errors:", errors);

// ---------- новости ----------
let newsPrevDoc = (await readPrev("news.json")) || { items: [] };
let newsItems = newsPrevDoc.items || [];
let newsNew = 0;
try {
  const fetchedNews = await fetchTelegram(30);
  if (fetchedNews.length) {
    const nmap = new Map(newsItems.map((p) => [p.id, p]));
    for (const p of fetchedNews) {
      if (nmap.has(p.id)) {
        const old = nmap.get(p.id);
        nmap.set(p.id, { ...old, ...p, firstSeen: old.firstSeen || old.seenAt || now });
      } else {
        p.firstSeen = now;
        p.seenAt = now;
        newsNew++;
        nmap.set(p.id, p);
      }
    }
    newsItems = [...nmap.values()].filter((p) => {
      const t = Date.parse(p.date || "");
      return !Number.isFinite(t) || t >= CUTOFF;
    });
    newsItems.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
    if (newsItems.length > 500) newsItems = newsItems.slice(0, 500);
  }
} catch (e) {
  errors.push("news: " + (e.message || e));
  console.warn("news failed", e.message || e);
}
fs.writeFileSync(path.join(DATA, "news.json"), JSON.stringify({ items: newsItems, updatedAt: now }));
console.log("news:", newsItems.length, "new:", newsNew);

// ---------- новостройки (prometr) ----------
let projectsDoc = (await readPrev("projects.json")) || { items: [], updatedAt: null };
try {
  const pj = await fetchPrometrProjects();
  if (pj && pj.length) projectsDoc = { items: pj, updatedAt: now };
} catch (e) {
  errors.push("projects: " + (e.message || e));
  console.warn("projects failed", e.message || e);
}
fs.writeFileSync(path.join(DATA, "projects.json"), JSON.stringify(projectsDoc));
console.log("projects:", projectsDoc.items.length);

// ---------- статика ----------
fs.cpSync(WEB, DIST, { recursive: true, filter: (src) => !src.includes(path.sep + "data") });
console.log("site copied to dist/ in", Math.round((Date.now() - t0) / 1000), "s");
