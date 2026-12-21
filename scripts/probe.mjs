import { fetchKufar, fetchRealt, fetchRateUsd } from "../netlify/lib/sources.mjs";

const t0 = Date.now();
const k1 = await fetchKufar({ rgn: 7, pages: 1 });
console.log("kufar Minsk:", k1.length, "in", Date.now() - t0, "ms");
console.log("sample:", JSON.stringify(k1[0], null, 1).slice(0, 900));
console.log("sample2:", JSON.stringify(k1.find((x) => x.isNew) || {}, null, 1).slice(0, 900));
const k5 = await fetchKufar({ rgn: 5, pages: 1 });
console.log("kufar MO:", k5.length, "towns:", [...new Set(k5.map((x) => x.town))].slice(0, 20).join(" | "));
console.log("new complexes:", [...new Set(k1.concat(k5).map((x) => x.complex).filter(Boolean))].slice(0, 20).join(" | "));
console.log("isNew kufar:", k1.filter((x) => x.isNew).length, "/", k1.length);

const t1 = Date.now();
const r1 = await fetchRealt("/sale/flats/", 1);
console.log("realt Minsk:", r1.length, "in", Date.now() - t1, "ms");
console.log("sample:", JSON.stringify(r1[0], null, 1).slice(0, 900));
console.log("realt isNew:", r1.filter((x) => x.isNew).length, "/", r1.length);
const r2 = await fetchRealt("/sale/flats/minskij-rajon/", 2);
console.log("realt MO:", r2.length, "towns:", [...new Set(r2.map((x) => x.town))].join(" | "));
console.log("realt MO districts:", [...new Set(r2.map((x) => x.district))].join(" | "));
console.log("rate:", await fetchRateUsd());
const all = k1.concat(k5, r1, r2);
console.log("kufar isNew:", k1.concat(k5).filter(x=>x.isNew).length, "/", k1.length+k5.length, "complexes:", [...new Set(k1.concat(k5).map(x=>x.complex).filter(Boolean))].join(" | ").slice(0,400));
console.log("kufar micro:", [...new Set(k1.map(x=>x.micro).filter(Boolean))].slice(0,25).join(" | "));
console.log("realt years:", Object.entries(r1.reduce((a,x)=>{a[x.year]=(a[x.year]||0)+1;return a},{})).sort().slice(-8));
const hl = r1.filter(x=>/новостройк|застройщик|жилой комплекс|жилой район|договор долевого|дду/i.test(x.title)).length;
console.log("realt headline new-ish:", hl, "year>=2027:", r1.filter(x=>x.year>=2027).length, "year>=2026:", r1.filter(x=>x.year>=2026).length);
console.log("realt sample new:", JSON.stringify(r1.filter(x=>x.isNew).slice(0,2).map(x=>[x.title.slice(0,90), x.year])));
console.log("price range usd:", Math.min(...all.map(x=>x.priceUsd||9e9)), Math.max(...all.map(x=>x.priceUsd||0)));
console.log("kufar towns MO:", [...new Set(k5.map(x=>x.town))].slice(0,30).join(" | "));
// качество данных
const bad = k1.concat(k5, r1, r2).filter((x) => !x.priceUsd || !x.area || !x.rooms);
console.log("incomplete:", bad.length, JSON.stringify(bad.slice(0, 3).map((x) => [x.src, x.title.slice(0, 50), x.priceUsd, x.area, x.rooms])));
console.log("no img:", k1.concat(k5, r1, r2).filter((x) => !x.img).length);
console.log("kufar lat/lon present:", k1.filter((x) => x.lat).length, "realt:", r1.filter((x) => x.lat).length);
