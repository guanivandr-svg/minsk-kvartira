// Локальный сервер для проверки интерфейса без облака:
// node scripts/mock.mjs  → http://localhost:8765
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { matchFilter, sortItems, parseFilters } from "../netlify/lib/filter.mjs";

const ROOT = path.resolve(new URL("../web", import.meta.url).pathname);
const DATA = JSON.parse(fs.readFileSync(new URL("./seed-data.json", import.meta.url), "utf8"));
const mem = { sync: {}, watch: {} };
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml" };
const json = (res, data, status = 200) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(data));
};
function median(arr) {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost:8765");
    const p = url.pathname;
    if (p === "/api/listings") {
      const f = parseFilters(url.searchParams);
      const page = Math.max(1, Number(url.searchParams.get("page") || 1));
      const limit = Math.min(100, Number(url.searchParams.get("limit") || 30));
      const filtered = DATA.items.filter((it) => matchFilter(it, f));
      const sorted = sortItems(filtered, url.searchParams.get("sort") || "new");
      return json(res, { total: sorted.length, page, limit, updatedAt: DATA.meta.updatedAt, rateUsd: DATA.meta.rateUsd, items: sorted.slice((page - 1) * limit, page * limit) });
    }
    if (p === "/api/meta") return json(res, { updatedAt: DATA.meta.updatedAt, total: DATA.items.length, meta: DATA.meta });
    if (p === "/api/stats") {
      const ppm = (it) => (it.priceUsd && it.area >= 5 && it.area <= 400 ? it.priceUsd / it.area : null);
      const groups = { complexes: new Map(), towns: new Map(), districts: new Map() };
      const pm = [], po = [];
      let fresh24 = 0;
      const dayAgo = Date.now() - 24 * 3600 * 1000;
      for (const it of DATA.items) {
        const fresh = it.firstSeen && Date.parse(it.firstSeen) > dayAgo;
        if (fresh) fresh24++;
        const pr = ppm(it);
        const add = (map, name) => {
          if (!name) return;
          let g = map.get(name);
          if (!g) map.set(name, (g = { name, count: 0, p: [], new: 0 }));
          g.count++;
          if (pr) g.p.push(pr);
          if (fresh) g.new++;
        };
        if (pr) it.town === "Минск" ? pm.push(pr) : po.push(pr);
        if (it.complex) add(groups.complexes, it.complex);
        if (it.town && it.town !== "Минск") add(groups.towns, it.town);
        if (it.town === "Минск" && it.district) add(groups.districts, it.district);
      }
      const pack = (m) => [...m.values()].filter((g) => g.count >= 2).map((g) => ({ name: g.name, count: g.count, fresh: g.new, medPpm: g.p.length ? Math.round(median(g.p)) : null })).sort((a, b) => b.count - a.count);
      return json(res, { updatedAt: DATA.meta.updatedAt, meta: DATA.meta, total: DATA.items.length, fresh24, minskMedPpm: pm.length ? Math.round(median(pm)) : null, moMedPpm: po.length ? Math.round(median(po)) : null, complexes: pack(groups.complexes).slice(0, 40), towns: pack(groups.towns).slice(0, 40), districts: pack(groups.districts).slice(0, 20) });
    }
    if (p === "/api/sync") {
      const code = String(url.searchParams.get("code") || "").toUpperCase();
      if (req.method === "POST") {
        let body = "";
        for await (const c of req) body += c;
        try {
          mem.sync[code] = JSON.parse(body);
        } catch (e) {}
        return json(res, { ok: true });
      }
      return json(res, mem.sync[code] || null);
    }
    if (p === "/api/watch") {
      const topic = String(url.searchParams.get("topic") || "").toLowerCase();
      if (req.method === "POST") {
        let body = "";
        for await (const c of req) body += c;
        let b = {};
        try {
          b = JSON.parse(body);
        } catch (e) {}
        if (b.test) return json(res, { ok: true, tested: true });
        mem.watch[topic + ":" + b.id] = { ...b, topic };
        return json(res, { ok: true, watch: b });
      }
      if (req.method === "DELETE") return json(res, { ok: true });
      return json(res, Object.values(mem.watch).filter((w) => w.topic === topic));
    }
    // static
    let file = path.join(ROOT, p === "/" ? "index.html" : p.slice(1));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404);
      return res.end("not found");
    }
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(8765, () => console.log("mock server on http://localhost:8765"));
