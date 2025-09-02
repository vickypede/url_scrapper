1) Create the project
# macOS/Linux
mkdir -p ~/dev/url_scrapper && cd ~/dev/url_scrapper

# Windows (PowerShell)
mkdir $HOME\dev\url_scrapper
cd $HOME\dev\url_scrapper


Open the folder in VS Code:

code .

2) Initialize and install deps
npm init -y
npm i got cheerio

3) Replace package.json with this (ESM + handy scripts)
{
  "name": "url_scrapper",
  "version": "1.0.0",
  "type": "module",
  "description": "One-off tree discovery tool for club sub-links",
  "scripts": {
    "discover": "node discover-tree.js",
    "discover:sportwitness": "node discover-tree.js --seed=https://sportwitness.co.uk/category/premier-league/ --maxDepth=2 --out=sources.json --filterPL",
    "seed": "node seed-firebase.js sources.json"
  },
  "engines": {
    "node": ">=18"
  },
  "dependencies": {
    "cheerio": "^1.0.0",
    "got": "^14.0.0"
  }
}


Note: got@14 is ESM-only; the code below uses ESM import syntax.

Tool 1 — Discover club sub-links and output sources.json

Create a new file discover-tree.js and paste this full code:

#!/usr/bin/env node
/**
 * One-off “tree” discoverer.
 * Finds sub-links (e.g., /category/premier-league/chelsea/) under a seed path,
 * normalizes them, guesses the PL club, and writes sources.json.
 *
 * Usage example:
 *   node discover-tree.js --seed=https://sportwitness.co.uk/category/premier-league/ --maxDepth=2 --out=sources.json --filterPL
 */

import fs from "fs";
import cheerio from "cheerio";
import got from "got";

// ---- CLI args ----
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
const FETCH_DELAY_MS = Number(args.delay || 400);
const USER_AGENT = "Mozilla/5.0 (compatible; TreeGrabber/1.0; +https://example.com/bot)";

if (!SEED) {
  console.error("Error: --seed is required");
  process.exit(1);
}

// Current PL allow-list (adjust per season)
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

const seedUrl = new URL(SEED);
const SEED_PREFIX = normalize(SEED);
const ORIGIN = seedUrl.origin;
const TREE_RE = new RegExp("^" + escapeRegex(SEED_PREFIX) + "(.*)?$");

(async () => {
  try {
    const discovered = await discoverTree(SEED_PREFIX, MAX_DEPTH);
    let rows = Array.from(discovered)
      .filter(u => TREE_RE.test(u))
      .map(u => {
        const slug = lastMeaningfulSegment(u);
        const club = guessClub(slug, u);
        return {
          club,                 // nice label if recognized
          slug,                 // last path segment
          url: u,
          source: new URL(u).hostname
        };
      });

    if (FILTER_PL) {
      rows = rows.filter(r => r.club);
    }

    // de-dupe by URL
    const unique = [];
    const seen = new Set();
    for (const r of rows) {
      if (seen.has(r.url)) continue;
      seen.add(r.url);
      unique.push(r);
    }

    // sort by club then url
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
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
})();

// -------- helpers ----------
async function discoverTree(seed, maxDepth) {
  const toVisit = [{ url: seed, depth: 0 }];
  const visited = new Set();
  const outLinks = new Set();

  while (toVisit.length) {
    const { url, depth } = toVisit.shift();
    if (visited.has(url)) continue;
    visited.add(url);

    const $ = await fetchHtml(url);

    $("a[href]").each((_, a) => {
      const raw = ($(a).attribs?.href || "").split("#")[0];
      if (!raw) return;
      const abs = absolutize(url, raw);
      if (!abs) return;

      const n = normalize(abs);
      if (!n.startsWith(ORIGIN)) return;  // same site only
      if (!TREE_RE.test(n)) return;       // inside seed tree only

      outLinks.add(n);

      // Traverse deeper only if within budget and looks category-like
      if (depth < maxDepth && shouldDescend(n)) {
        toVisit.push({ url: n, depth: depth + 1 });
      }
    });

    await delay(FETCH_DELAY_MS);
  }

  outLinks.delete(seed);
  return outLinks;
}

function shouldDescend(candidate) {
  // Skip obvious article paths like /2025/09/...
  if (/\/\d{4}\/\d{2}\//.test(candidate)) return false;
  // Prefer “section-like” paths (trailing slash)
  if (!candidate.endsWith("/")) return false;
  return true;
}

async function fetchHtml(url) {
  const html = await got(url, {
    headers: { "user-agent": USER_AGENT, "accept-language": "en" },
    timeout: { request: 20000 },
    retry: { limit: 1 }
  }).text();
  return cheerio.load(html);
}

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

function absolutize(base, maybe) {
  try { return new URL(maybe, base).toString(); } catch { return null; }
}

function lastMeaningfulSegment(u) {
  try {
    const p = new URL(u).pathname.replace(/\/+$/, "");
    const parts = p.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  } catch { return ""; }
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

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

Run it for Sport Witness (example)
Option A — via npm script
npm run discover:sportwitness

Option B — direct
node discover-tree.js \
  --seed=https://sportwitness.co.uk/category/premier-league/ \
  --maxDepth=2 \
  --out=sources.json \
  --filterPL


This writes sources.json in the project root, e.g.

[
  {
    "name": "Arsenal",
    "club": "Arsenal",
    "slug": "arsenal",
    "url": "https://sportwitness.co.uk/category/premier-league/arsenal/",
    "source": "sportwitness.co.uk",
    "tags": ["Arsenal"]
  },
  {
    "name": "Chelsea",
    "club": "Chelsea",
    "slug": "chelsea",
    "url": "https://sportwitness.co.uk/category/premier-league/chelsea/",
    "source": "sportwitness.co.uk",
    "tags": ["Chelsea"]
  }
  // ...
]


You can run the same command for other seeds (your other websites), changing --seed=.

Tool 2 (optional) — Seed into Firebase

If you want to push the discovered entries into Firestore once:

Add Admin SDK

npm i firebase-admin


Create seed-firebase.js with full code:

#!/usr/bin/env node
/**
 * One-shot Firestore seeder for sources.json
 * Usage: node seed-firebase.js sources.json
 *
 * Expects GOOGLE_APPLICATION_CREDENTIALS to point to a service account key,
 * or that you run this where ADC works (e.g., gcloud auth application-default login).
 */

import fs from "fs";
import admin from "firebase-admin";

const file = process.argv[2] || "sources.json";
if (!fs.existsSync(file)) {
  console.error(`Cannot find file: ${file}`);
  process.exit(1);
}

if (!admin.apps.length) {
  admin.initializeApp({
    // Uses GOOGLE_APPLICATION_CREDENTIALS or default credentials.
  });
}
const db = admin.firestore();

(async () => {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));

  for (const s of data) {
    // Choose your own collection/doc scheme; here we use slug as doc id.
    await db.collection("sources").doc(s.slug).set(
      {
        name: s.name,
        club: s.club,
        slug: s.slug,
        url: s.url,
        source: s.source,
        tags: s.tags || [],
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      },
      { merge: true }
    );
    console.log("Upserted:", s.slug, "→", s.url);
  }
  console.log("Done.");
  process.exit(0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});


Auth to your Firebase project

Service account JSON (download from Firebase Console → Project Settings → Service accounts).

Set env var:

macOS/Linux

export GOOGLE_APPLICATION_CREDENTIALS="$HOME/Downloads/your-service-account.json"


Windows PowerShell

$env:GOOGLE_APPLICATION_CREDENTIALS="$HOME\Downloads\your-service-account.json"


Run the seeder

npm run seed
# or
node seed-firebase.js sources.json

Where this fits your workflow

Netlify: drop sources.json into your repo where your site expects it.

Firebase: run the seeder once to populate your sources collection.

Multiple sites: run discover-tree.js per site and either:

keep separate JSON files (e.g., sources_sportwitness.json) and merge later, or

append to a single sources.json (write a tiny merge script if you want—say the word, I’ll add one).

Common gotchas

If you see “Cannot use import statement outside a module”, your package.json is missing "type": "module". Use the one I provided.

If you get network/403 errors, you may be hitting rate limits. Re-run with a larger --delay (e.g., --delay=800).

If a site nests clubs one level deeper (e.g., /category/premier-league/clubs/chelsea/), bump --maxDepth to 3.

If you want, give me 2–3 more seed URLs you’ll use and I’ll pretest the best --maxDepth and tweak the club alias map for those sites.