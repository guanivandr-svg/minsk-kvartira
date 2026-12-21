// Сбор объявлений с kufar.by (API) и realt.by (__NEXT_DATA__) и приведение к общему виду.

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
const HEADERS = { "User-Agent": UA, "Accept-Language": "ru-RU,ru;q=0.9" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getText(url, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (e) {
      lastErr = e;
      await sleep(800 * (i + 1));
    }
  }
  throw lastErr;
}

function param(ad, p) {
  const x = (ad.ad_parameters || []).find((x) => x.p === p);
  if (!x) return undefined;
  const vl = x.vl;
  const ok =
    vl !== undefined &&
    vl !== null &&
    (typeof vl === "string" ? vl !== "" : Array.isArray(vl) ? vl.some((s) => s !== "" && s !== null && s !== undefined) : true);
  return ok ? vl : x.v;
}
function first(v) {
  return Array.isArray(v) ? v[0] : v;
}
function num(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = parseFloat(String(first(v)).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
function clean(s) {
  return String(s || "").replace(/\s+/g, " ").trim();
}

// ---------- KUFAR ----------
export function normalizeKufar(ad, now) {
  const coords = param(ad, "coordinates");
  let lat = null,
    lon = null;
  if (Array.isArray(coords) && coords.length >= 2 && coords[0] !== "" && coords[1] !== "") {
    const a = num(coords[0]),
      b = num(coords[1]);
    if (a !== null && b !== null) {
      lon = a; // kufar отдаёт [долгота, широта]
      lat = b;
    }
  }
  const area = num(param(ad, "size"));
  const roomsRaw = param(ad, "rooms");
  let rooms = num(roomsRaw);
  if (rooms === null) rooms = 0; // свободная планировка / не указано
  const floorArr = param(ad, "floor");
  const storeysArr = param(ad, "re_number_floors");
  const region = clean(param(ad, "region"));
  const areaVl = clean(param(ad, "area"));
  const town = region === "Минск" ? "Минск" : areaVl || "";
  const metro = Array.isArray(param(ad, "metro")) ? param(ad, "metro").join(", ") : clean(param(ad, "metro"));
  const subject = clean(ad.subject);
  const address = clean(param(ad, "address"));
  const isNew = clean(param(ad, "flat_new_building")) === "Да";
  const complex = clean(param(ad, "new_buildings_apartment_complex"));
  const img = ad.images && ad.images.length ? "https://rms.kufar.by/v1/gallery/" + ad.images[0].path : null;
  const sellerParams = ad.account_parameters || [];
  const sellerName = clean((sellerParams.find((x) => x.p === "contact_person") || {}).v);
  return {
    id: "k" + ad.ad_id,
    src: "kufar",
    url: ad.ad_link || "https://www.kufar.by/",
    title: subject,
    priceUsd: ad.price_usd ? Math.round(Number(ad.price_usd) / 100) : null,
    priceByn: ad.price_byn ? Math.round(Number(ad.price_byn) / 100) : null,
    rooms,
    area,
    floor: num(floorArr),
    storeys: num(storeysArr),
    year: num(param(ad, "year_built")),
    complex: complex || "",
    isNew,
    region,
    town,
    district: region === "Минск" ? areaVl : areaVl || "",
    micro: clean(param(ad, "re_district")) || "",
    metro,
    address,
    lat,
    lon,
    img,
    seller: sellerName || (ad.company_ad ? "Компания" : "Частное лицо"),
    company: !!ad.company_ad,
    created: ad.list_time || now,
    body: clean(ad.body || ad.body_short || "").slice(0, 400),
    seenAt: now,
  };
}

export async function fetchKufar({ rgn, pages = 1, size = 200 }) {
  const out = [];
  let cursor = null;
  for (let page = 1; page <= pages; page++) {
    let url = `https://api.kufar.by/search-api/v2/search/rendered-paginated?cat=1010&lang=ru&size=${size}&sort=lst.d&rgn=${rgn}`;
    if (cursor) url += `&cursor=${encodeURIComponent(cursor)}`;
    const data = JSON.parse(await getText(url));
    const ads = data.ads || [];
    for (const ad of ads) {
      if (!ad.ad_id) continue;
      const tp = (ad.ad_parameters || []).find((x) => x.p === "type");
      if (!tp || String(tp.v) !== "sell") continue;
      const it = normalizeKufar(ad, new Date().toISOString());
      if (!it.priceUsd || it.priceUsd < 5000) continue;
      out.push(it);
    }
    const next = ((data.pagination && data.pagination.pages) || []).find((p) => p.label === "next");
    cursor = next && next.token ? next.token : null;
    if (!cursor || ads.length === 0) break;
    await sleep(200);
  }
  return out;
}

// ---------- REALT ----------
export function normalizeRealt(o, now) {
  // Коды валют ISO: 840 = USD, 933 = BYN (не путать!)
  const cur = o.priceCurrency;
  const rates = o.priceRates || {};
  let byn = null;
  let usd = null;
  if (cur === 840 && o.price) usd = o.price;
  else if (rates["840"]) usd = rates["840"];
  if (cur === 933 && o.price) byn = o.price;
  else if (rates["933"]) byn = rates["933"];
  if (!usd && byn) usd = byn / 3.0; // запасной вариант, если банк не отдал курс USD
  usd = usd ? Math.round(usd) : null;

  const town = clean(o.townName);
  const region = town === "Минск" ? "Минск" : "Минская область";
  const isMinsk = town === "Минск";
  const headline = clean(o.headline || "");
  const address = clean(o.address || "");
  const year = o.buildingYear || null;
  const nowYear = new Date().getFullYear();
  // Признак новостройки: дом ещё не сдан (год >= следующего) или сдан недавно и в заголовке признаки новостройки
  const hlLC = headline.toLowerCase();
  const devWords = /новостройк|застройщик|жилой комплекс|жилой район|жилой дом|договор долевого|дду|квартал/.test(hlLC);
  const isNew = !!((year && year >= nowYear + 1) || (year && year >= nowYear - 1 && devWords));
  const img = o.images && o.images.length ? o.images[0] : null;
  const title =
    headline.slice(0, 140) ||
    `${o.rooms ? o.rooms + "-комн. " : ""}квартира, ${o.areaTotal || "?"} м², ${address || town}`;
  const district = isMinsk ? clean(o.townDistrictName || "") : clean(o.stateDistrictName === "Минский" ? "Минский район" : o.townDistrictName || o.stateDistrictName || "");
  return {
    id: "r" + o.uuid,
    src: "realt",
    url: `https://realt.by/sale-flats/object/${o.code}/`,
    title,
    priceUsd: usd,
    priceByn: byn ? Math.round(byn) : null,
    rooms: o.rooms || 0,
    area: o.areaTotal || null,
    floor: o.storey || null,
    storeys: o.storeys || null,
    year,
    complex: "",
    isNew,
    region,
    town: town || "Минская область",
    district,
    metro: clean(o.metroStationName || ""),
    address,
    lat: Array.isArray(o.location) && o.location.length === 2 ? o.location[1] : null,
    lon: Array.isArray(o.location) && o.location.length === 2 ? o.location[0] : null,
    img,
    seller: clean(o.agencyName || o.contactName || ""),
    company: !!o.agencyName,
    created: o.createdAt || now,
    body: clean(o.description || "").slice(0, 400),
    seenAt: now,
  };
}

export async function fetchRealt(urlPath, pages = 1) {
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const sep = urlPath.includes("?") ? "&" : "?";
    const url = `https://realt.by${urlPath}${sep}page=${page}`;
    const html = await getText(url);
    const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) throw new Error("realt: нет __NEXT_DATA__ на " + url);
    const data = JSON.parse(m[1]);
    const pp = data.props && data.props.pageProps ? data.props.pageProps : {};
    const objs = pp.objects || [];
    const now = new Date().toISOString();
    for (const o of objs) {
      if (o && o.uuid) out.push(normalizeRealt(o, now));
    }
    const totalCount = pp.totalCount || 0;
    if (objs.length === 0 || page * objs.length >= totalCount) break;
    await sleep(400);
  }
  return out;
}

export async function fetchRateUsd() {
  try {
    const res = await fetch("https://api.nbrb.by/exrates/rates/USD?parammode=2", {
      headers: { "User-Agent": UA },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const j = await res.json();
    const r = Number(j.Cur_OfficialRate);
    if (r > 1 && r < 10) return r;
  } catch (e) {
    // ignore
  }
  return null;
}

// ---------- TELEGRAM (публичные веб-превью t.me/s/<канал>) ----------
export const TG_CHANNELS = [
  { name: "realtbyofficial", title: "Realt.by", filter: false },
  { name: "domovitaby", title: "Domovita.by", filter: false },
  { name: "realt_news", title: "Новости недвижимости РБ", filter: false },
  { name: "statika_by", title: "STATIKA · аналитика Минска", filter: false },
  { name: "hatkatut", title: "hatkatut · аналитика", filter: false },
  { name: "Litovskaya_o_zhilje", title: "Литовская о жилье", filter: false },
  { name: "etagi_bel", title: "Этажи Беларусь", filter: false },
  { name: "minskiygorispolkom", title: "Мингорисполком", filter: true },
  { name: "minskstroybelarus", title: "ГПО «Минскстрой»", filter: true },
  { name: "EGazeta", title: "Экономическая газета", filter: true },
  { name: "belarusbank_channel", title: "Беларусбанк", filter: true },
  { name: "government_by", title: "Правительство Беларуси", filter: true },
  { name: "mjkx_by", title: "МЖКХ", filter: true },
  { name: "econ_gov_by", title: "Минэкономики", filter: true },
];

const REL_RE = /жил|квартир|новостройк|госзаказ|очередн|ипотек|льготн|субсиди|арендн|многодетн|недвижим|участк|укс|строитель|стройк|ввод[а-я]* в эксплуат|сдач[аи]|этаж|жспк|дольщик|коттедж|жк\s|жк «|жск|квартал|ввод[а-я]* дом|сметн/i;

function decodeEnt(s) {
  return String(s)
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&mdash;/g, "—")
    .replace(/&ndash;/g, "–")
    .replace(/&laquo;/g, "«")
    .replace(/&raquo;/g, "»")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

export function parseTgHtml(html, ch) {
  const out = [];
  const re = /data-post="([A-Za-z0-9_]+)\/(\d+)"/g;
  const marks = [];
  let m;
  while ((m = re.exec(html))) marks.push({ channel: m[1], id: m[2], start: m.index });
  for (let i = 0; i < marks.length; i++) {
    const start = marks[i].start;
    const end = i + 1 < marks.length ? marks[i + 1].start : Math.min(html.length, start + 30000);
    const block = html.slice(start, end);
    const ti = block.indexOf("tgme_widget_message_text");
    if (ti < 0) continue;
    const gt = block.indexOf(">", ti);
    if (gt < 0) continue;
    let close = block.indexOf("</div>", gt);
    if (close < 0) close = Math.min(block.length, gt + 4000);
    let inner = block.slice(gt + 1, close);
    // ссылки: первая внешняя
    let link = "";
    const am = inner.match(/<a href="([^"]+)"/);
    if (am) {
      const cand = decodeEnt(am[1]);
      if (/^https?:\/\//.test(cand) && !/^https?:\/\/(t\.me|telegram\.me|telegram\.org)/i.test(cand)) link = cand;
    }
    // текст
    let text = inner
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<a [^>]*>/gi, "")
      .replace(/<\/a>/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/[ \t]+\n/g, "\n");
    text = decodeEnt(text).replace(/\n{3,}/g, "\n\n").trim();
    if (!text) continue;
    const tm = block.match(/<time datetime="([^"]+)"/);
    const date = tm ? tm[1] : null;
    if (!date) continue;
    if (ch.filter && !REL_RE.test(text.toLowerCase())) continue;
    const im = block.match(/background-image:url\('([^']+)'\)/);
    const img = im ? decodeEnt(im[1]) : null;
    out.push({
      id: `t${marks[i].channel}/${marks[i].id}`,
      src: "tg",
      channel: ch.name,
      channelTitle: ch.title,
      url: `https://t.me/${marks[i].channel}/${marks[i].id}`,
      text: text.slice(0, 1100),
      link: link || `https://t.me/${marks[i].channel}/${marks[i].id}`,
      img,
      date,
    });
  }
  return out;
}

export async function fetchTelegram(days = 30) {
  const cutoff = Date.now() - days * 24 * 3600 * 1000;
  const out = [];
  for (const ch of TG_CHANNELS) {
    try {
      const html = await getText(`https://t.me/s/${ch.name}`, 2);
      for (const p of parseTgHtml(html, ch)) {
        const t = Date.parse(p.date);
        if (Number.isFinite(t) && t >= cutoff) out.push(p);
      }
    } catch (e) {
      // канал недоступен — пропускаем
    }
    await sleep(120);
  }
  return out;
}

// ---------- PROMETR.BY: каталог строящихся новостроек ----------
export function parsePrometrNewbuilds(html) {
  const out = [];
  const parts = html.split('<div class="newbuild-list__item map-point js-actions-item"');
  for (let i = 1; i < parts.length; i++) {
    const b = parts[i];
    const idm = b.match(/^ data-id="(\d+)"/);
    const href = (b.match(/<a href="(\/newbuild\/[^"]+)"/) || [])[1] || "";
    const nameRaw = ((b.match(/<div class="newbuild-list__name">([\s\S]*?)<\/div>/) || [])[1] || "").replace(/<[^>]+>/g, " ");
    const name = decodeEnt(nameRaw.replace(/\s+/g, " ").trim());
    const year = (((b.match(/<div class="newbuild-list__year">\s*([^<]+?)\s*<\/div>/) || [])[1]) || "").trim();
    const klass = (((b.match(/<div class="newbuild-list__status">\s*([^<]+?)\s*<\/div>/) || [])[1]) || "").trim();
    const img = (b.match(/<img\s+src="([^"]+)"/) || [])[1] || "";
    const geoM = b.match(/newbuild-list__info-row">[\s\S]*?<\/i>\s*([\s\S]*?)<\/div>/);
    const geo = geoM ? decodeEnt(geoM[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()) : "";
    const descM = b.match(/<div class="newbuild-list__description">\s*([\s\S]*?)<\/div>/);
    const desc = descM ? decodeEnt(descM[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()) : "";
    const rooms = [];
    const rre = /newbuild-list__rooms-label">\s*([^<]+?)\s*<\/div>[\s\S]*?newbuild-list__item-list-room-area"[^>]*>([\s\S]*?)<\/div>[\s\S]*?newbuild-list__rooms-cost-all">([\s\S]*?)<\/div>/g;
    let rm;
    while ((rm = rre.exec(b))) {
      const area = rm[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const cost = rm[3].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if ((area === "-" || !area) && (cost === "-" || !cost)) continue;
      rooms.push({ label: rm[1].trim(), area: area === "-" ? "" : area, cost: cost === "-" ? "" : cost });
    }
    const updated = ((b.match(/newbuild-list__date"><span>([^<]+)/) || [])[1] || "").trim();
    if (!name) continue;
    const ye = (year.match(/\d{4}/g) || []).map(Number);
    out.push({
      id: "p" + (idm ? idm[1] : String(i)),
      name,
      url: href ? "https://prometr.by" + href : "https://prometr.by/newbuild/",
      year,
      yearStart: ye.length ? ye[0] : null,
      yearEnd: ye.length ? ye[ye.length - 1] : null,
      klass,
      geo,
      desc,
      img: img ? (/^https?:/.test(img) ? img : "https://prometr.by" + img) : null,
      rooms,
      updated,
    });
  }
  return out;
}

export async function fetchPrometrProjects() {
  const html = await getText("https://prometr.by/newbuild/", 2);
  return parsePrometrNewbuilds(html);
}
