#!/usr/bin/env node

import fs from "fs";
import { load } from "cheerio";
import got from "got";

// ...existing code...
const args = Object.fromEntries(
  process.argv.slice(2).map(x => {
    const [k, ...rest] = x.split("=");
    if (k.startsWith("--")) return [k.replace(/^--/, ""), rest.join("=") || true];
    return [k, true];
  })
);

const SEED = String(args.seed || "");
const MAX_DEPTH = Number(args.maxDepth || 2);
const OUT = String(args.out || "sources.json");
const FILTER_PL = Boolean(args.filterPL || false);
const CLUB_ROOTS_ONLY = Boolean(args.clubRootsOnly || false);
const FETCH_DELAY_MS = Number(args.delay || 400);
const DEBUG = Boolean(args.debug || false);

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

if (!SEED) {
  console.error("Error: --seed is required");
  process.exit(1);
}

// ...existing code...
const PL_ALLOW = new Map(Object.entries({
  "arsenal": "Arsenal",
  "aston-villa": "Aston Villa",
  "bournemouth": "AFC Bournemouth",
  "brentford": "Brentford",
  "brighton": "Brighton & Hove Albion",
  "brighton-hove-albion": "Brighton & Hove Albion",
  "chelsea": "Chelsea",
  "crystal-palace": "Crystal Palace",
  "everton": "Everton",
  "fulham": "Fulham",
  "ipswich": "Ipswich Town",
  "leicester": "Leicester City",
  "liverpool": "Liverpool",
  "manchester-city": "Manchester City",
  "man-city": "Manchester City",
  "manchester-united": "Manchester United",
  "man-utd": "Manchester United",
  "newcastle": "Newcastle United",
  "newcastle-united": "Newcastle United",
  "nottingham-forest": "Nottingham Forest",
  "southampton": "Southampton",
  "tottenham": "Tottenham Hotspur",
  "spurs": "Tottenham Hotspur",
  "west-ham": "West Ham United",
  "wolves": "Wolverhampton Wanderers",
  "wolverhampton": "Wolverhampton Wanderers"
}));

// ...existing code...
const seedUrl = new URL(SEED);
const HOST = seedUrl.hostname;
const SEED_PATH = ensureTrailingSlash(seedUrl.pathname || "/");
if (DEBUG) console.log({ HOST, SEED_PATH, MAX_DEPTH, OUT, FILTER_PL, CLUB_ROOTS_ONLY, FETCH_DELAY_MS });

(async () => {
  try {
    const discovered = await discoverTree(SEED, MAX_DEPTH);
    let rows = Array.from(discovered).map(u => {
      const urlObj = new URL(u);
      const slug = lastMeaningfulSegment(urlObj.pathname);
      const club = guessClub(slug, u);
      return {
        club,
        slug,
        url: normalize(u),
        source: urlObj.hostname
      };
    });

    if (FILTER_PL) rows = rows.filter(r => r.club);

  // ...existing code...
    const unique = [];
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      unique.push(r);
    }

  // ...existing code...
    unique.sort((a, b) => (a.club || "").localeCompare(b.club || "") || a.url.localeCompare(b.url));

    const output = unique.map(r => ({
      name: r.club || r.slug,
      club: r.club || null,
      slug: r.slug,
      url: r.url,
      source: r.source,
      tags: r.club ? [r.club] : []
    }));

    fs.writeFileSync(OUT, JSON.stringify(output, null, 2));
    console.log(`Discovered ${output.length} sub-links under tree.\nSaved to ${OUT}`);
    if (DEBUG) console.log("Sample:", output.slice(0, Math.min(5, output.length)));
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
})();

// ...existing code...
async function discoverTree(seed, maxDepth) {
  const toVisit = [{ url: normalize(seed), depth: 0 }];
  const visited = new Set();
  const outLinks = new Set();

  while (toVisit.length) {
    const { url, depth } = toVisit.shift();
    if (visited.has(url)) continue;
    visited.add(url);

    const $ = await fetchHtml(url);
    if (!$) {
      if (DEBUG) console.log(`Skip (bad fetch): ${url}`);
      continue;
    }

    const pageLinks = [];
    $("a[href]").each((_, a) => {
      const raw = ($(a).attr("href") || "").split("#")[0];
      if (!raw) return;

      const abs = absolutize(url, raw);
      if (!abs) return;

      let obj;
      try { obj = new URL(abs); } catch { return; }

  // ...existing code...
      if (obj.hostname !== HOST) return;
      if (!startsWithPath(obj.pathname, SEED_PATH)) return;

  // ...existing code...
      const n = normalize(abs);

  // ...existing code...
      if (CLUB_ROOTS_ONLY) {
  if (!isClubRootPath(obj.pathname)) return;
      }

  // ...existing code...
      if (isJunkPath(obj.pathname)) return;

      pageLinks.push(n);
      outLinks.add(n);

  // ...existing code...
      if (!CLUB_ROOTS_ONLY && depth < maxDepth && shouldDescend(obj)) {
        toVisit.push({ url: n, depth: depth + 1 });
      }
    });

    if (DEBUG) console.log(`Scanned: ${url} | depth=${depth} | kept=${pageLinks.length}`);
    await delay(FETCH_DELAY_MS);
  }

  // ...existing code...
  outLinks.delete(normalize(seed));
  return outLinks;
}

function shouldDescend(urlObj) {
  const p = ensureTrailingSlash(urlObj.pathname);
  // ...existing code...
  if (/\/\d{4}\/\d{2}\//.test(p)) return false;
  // Skip '/page/<n>/' pagers
  if (/\/page\/\d+\/?$/.test(p)) return false;
  // ...existing code...
  if (!p.endsWith("/")) return false;
  return true;
}

function isJunkPath(p) {
  return (
    /\/page\/\d+\/?$/.test(p) ||
    /\/news\/author\//.test(p) ||
    /\/tag\//.test(p) ||
    /\/privacy|\/terms|\/contact|\/about/.test(p)
  );
}

function isClubRootPath(pathname) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length !== 1) return false;
  const seg = parts[0].toLowerCase();

  // ...existing code...
  if (PL_ALLOW.has(seg)) return true;

  const alt = seg
    .replace(/-fc$/, "")
    .replace(/^the-/, "")
    .replace(/-football-club$/, "");
  return PL_ALLOW.has(alt) || seg === "spurs" || seg === "wolves";
}

// -------- fetch ----------
async function fetchHtml(url) {
  try {
    const res = await got(url, {
      headers: {
        "user-agent": USER_AGENT,
        "accept-language": "en-US,en;q=0.9",
        "accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
      },
      timeout: { request: 20000 },
      retry: { limit: 2 },
      throwHttpErrors: false   // <-- don't crash on 404/410 etc.
    });

    if (res.statusCode < 200 || res.statusCode >= 300 || !res.body) {
      return null; // skip this URL
    }
    return load(res.body);
  } catch (e) {
    return null; // network / TLS issue, just skip
  }
}

// -------- utils ----------
function normalize(u) {
  try {
    const x = new URL(u);
    x.hash = "";
    x.search = "";
    let s = x.toString();
    if (!/\.\w{2,4}$/.test(s) && !s.endsWith("/")) s += "/";
    return s;
  } catch { return u; }
}

function ensureTrailingSlash(p) {
  return p.endsWith("/") ? p : (p + "/");
}

function startsWithPath(pathname, seedPath) {
  return ensureTrailingSlash(pathname).toLowerCase().startsWith(seedPath.toLowerCase());
}

function absolutize(base, maybe) {
  try { return new URL(maybe, base).toString(); } catch { return null; }
}

function lastMeaningfulSegment(pathname) {
  const p = pathname.replace(/\/+$/, "");
  const parts = p.split("/").filter(Boolean);
  return parts[parts.length - 1] || "";
}

function guessClub(slug, url) {
  if (PL_ALLOW.has(slug)) return PL_ALLOW.get(slug);
  const alt = slug
    .replace(/-fc$/, "")
    .replace(/^the-/, "")
    .replace(/-football-club$/, "");
  if (PL_ALLOW.has(alt)) return PL_ALLOW.get(alt);
  if (slug === "spurs") return PL_ALLOW.get("spurs");
  if (slug === "wolves") return PL_ALLOW.get("wolves");
  for (const [k, v] of PL_ALLOW.entries()) {
    if (url.includes(`/${k}/`)) return v;
  }
  return null;
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }
