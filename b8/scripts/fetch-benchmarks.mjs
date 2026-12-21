// Rebuilds hardware scores from real benchmark data.
//
// Sources:
//   GPU: Tom's Hardware GPU Benchmarks Hierarchy (1440p Ultra raster FPS, 11-game geometric mean)
//        for the desktop cards on that list. Score source: measured.
//        PassMark G3D Mark (videocardbenchmark.net) for all other cards, mapped to the same
//        1440p FPS scale with a log-log fit over the cards that appear in both sources.
//        Score source: estimated.
//   CPU: Tom's Hardware CPU Benchmarks Hierarchy (1080p gaming score, 17-game geometric mean)
//        for the desktop CPUs on that list. Score source: measured.
//        PassMark Single Thread rating (cpubenchmark.net/single-thread) for all other CPUs,
//        scaled so Core i5-8400 = 100. Games need fast single-core work, so this fits games
//        better than the old multi-core CPU Mark. Score source: estimated.
//   New GPU VRAM: PassMark GPU page ("Max Memory Size").
//
// Scores keep the same anchors as before: GeForce GTX 1060 = 100 (GPU), Intel Core i5-8400 = 100 (CPU).
//
// Run: node scripts/fetch-benchmarks.mjs
//      node scripts/fetch-benchmarks.mjs --refresh   (download the source pages again)
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts/cache/bench');
if (!existsSync(CACHE)) mkdirSync(CACHE, { recursive: true });
const p = (...x) => join(ROOT, ...x);
const REFRESH = process.argv.includes('--refresh');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (file, data) => writeFileSync(file, JSON.stringify(data));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const URLS = {
  pmGpus: 'https://www.videocardbenchmark.net/gpu_list.php',
  pmCpuAmd: 'https://www.cpubenchmark.net/cpu-list/amd/',
  pmCpuIntel: 'https://www.cpubenchmark.net/cpu-list/intel/',
  tomsGpu: 'https://www.tomshardware.com/reviews/gpu-hierarchy,4388.html',
  tomsCpu: 'https://www.tomshardware.com/reviews/cpu-hierarchy,4312.html',
  // PassMark lists single-thread ratings on 8 ranked pages (about 5,800 CPUs).
  pmCpuSt: (page) => 'https://www.cpubenchmark.net/single-thread/page' + page,
};

async function fetchText(url, cacheFile, tries = 3) {
  const file = join(CACHE, cacheFile);
  if (!REFRESH && existsSync(file)) return readFileSync(file, 'utf8');
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      if (text.length < 5000) throw new Error('short response');
      writeFileSync(file, text);
      return text;
    } catch (e) {
      console.log('  retry', cacheFile, String(e).slice(0, 80));
      await sleep(2000 * (attempt + 1));
    }
  }
  throw new Error('Could not download ' + url);
}

const decode = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));

const normGpu = (s) => s.toUpperCase().replace(/\(R\)|\(TM\)|®|™/g, '').replace(/\s+/g, ' ').trim();
const normCpu = (s) =>
  s
    .toUpperCase()
    .replace(/\s*@\s*[\d.]+GHZ/, '')
    .replace(/\bCORE ?2\b/g, 'CORE 2')
    .replace(/\s+(EIGHT|SIX|QUAD|DUAL|TRIPLE|SINGLE)[- ]CORE\b/g, '')
    .replace(/\s+BLACK EDITION\b/g, '')
    .replace(/\s+(APU|CPU|PROCESSOR)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

// ---------------------------------------------------------------- 1. download sources
console.log('Reading benchmark sources…');
const pmGpuHtml = await fetchText(URLS.pmGpus, 'pm_gpus.html');
const pmCpuAmdHtml = await fetchText(URLS.pmCpuAmd, 'pm_cpu_amd.html');
const pmCpuIntelHtml = await fetchText(URLS.pmCpuIntel, 'pm_cpu_intel.html');
const tomsHtml = await fetchText(URLS.tomsGpu, 'toms_gpu.html');
const tomsCpuHtml = await fetchText(URLS.tomsCpu, 'toms_cpu.html');
const pmCpuStHtmls = [];
for (let page = 1; page <= 8; page++) pmCpuStHtmls.push(await fetchText(URLS.pmCpuSt(page), 'pm_cpu_st_' + page + '.html'));

// ---------------------------------------------------------------- 2. parse
// PassMark GPU list: <TR id="gpu5602"><TD><A ...>GeForce RTX 5060</A></TD><TD>G3D</TD>...
const pmGpus = new Map(); // norm name -> { name, g3d, id }
for (const m of pmGpuHtml.matchAll(/<TR id="gpu(\d+)"><TD><A HREF="[^"]*">([^<]+)<\/A><\/TD><TD>(\d+)/g)) {
  const name = decode(m[2]).replace(/\s+/g, ' ').trim();
  pmGpus.set(normGpu(name), { name, g3d: Number(m[3]), id: m[1] });
}
console.log('PassMark GPUs:', pmGpus.size);

// PassMark CPU lists: <tr id="cpu6344"><td><a ...>AMD Ryzen 7 9800X3D</a></td><td>39,914</td>...
const pmCpus = new Map(); // norm name -> { name, mark }
for (const html of [pmCpuAmdHtml, pmCpuIntelHtml]) {
  for (const m of html.matchAll(/<tr id="cpu\d+"><td><a [^>]*>([^<]+)<\/a><\/td><td>([\d,]+)<\/td>/g)) {
    const name = decode(m[1]).replace(/\s+/g, ' ').trim();
    const mark = Number(m[2].replace(/,/g, ''));
    const key = normCpu(name);
    if (mark > 0 && (!pmCpus.has(key) || pmCpus.get(key).mark < mark)) pmCpus.set(key, { name, mark });
  }
}
console.log('PassMark CPUs:', pmCpus.size);

// PassMark single-thread ratings: <span class="prdname">AMD Ryzen 7 9800X3D</span> ... <span class="count">4,420</span>
const pmCpuSt = new Map(); // norm name -> { name, st }
for (const html of pmCpuStHtmls) {
  for (const m of html.matchAll(/<span class="prdname">([^<]+)<\/span>[\s\S]*?<span class="count">([\d,]+)<\/span>/g)) {
    const name = decode(m[1]).replace(/\s+/g, ' ').trim();
    const st = Number(m[2].replace(/,/g, ''));
    const key = normCpu(name);
    if (st > 0 && (!pmCpuSt.has(key) || pmCpuSt.get(key).st < st)) pmCpuSt.set(key, { name, st });
  }
}
console.log('PassMark single-thread CPUs:', pmCpuSt.size);

// Tom's Hardware raster table: GPU name + 1080p / 1440p / 4K average FPS.
const toms = new Map(); // norm name -> { name, fps: [1080, 1440, 4k] }
{
  const table = (tomsHtml.match(/<table[\s\S]*?<\/table>/) || [''])[0];
  for (const row of table.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const nm = row[0].match(/<strong>([^<]+)<\/strong>/);
    if (!nm) continue;
    const cells = [...row[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => decode(c[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
    const fps = [...cells.join(' ').matchAll(/\(([\d.]+)\)/g)].map((x) => Number(x[1]));
    if (fps.length === 3) toms.set(normGpu(decode(nm[1])), { name: decode(nm[1]), fps });
  }
}
console.log("Tom's Hardware GPUs:", toms.size);

// Tom's Hardware CPU gaming table: CPU name, 1080p gaming score (%). Example: Ryzen 7 9800X3D ($480) | ... | 97% | ...
const tomsCpu = new Map(); // norm name -> { name, gaming }
{
  const table = (tomsCpuHtml.match(/<table[\s\S]*?<\/table>/) || [''])[0];
  for (const row of table.matchAll(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...row[0].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => decode(c[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
    if (cells.length < 4) continue;
    const rawName = cells[0].replace(/\s*\(\$[\d,]+(?:\.\d+)?\)\s*$/, '').trim();
    const gaming = Number(cells[2].replace('%', ''));
    if (!rawName || !Number.isFinite(gaming) || gaming <= 0) continue;
    // Tom's drops the brand: "Ryzen 7 9800X3D" and "Core i9-14900K".
    const name = /^Ryzen/i.test(rawName) ? 'AMD ' + rawName : /^Core/i.test(rawName) ? 'Intel ' + rawName : rawName;
    tomsCpu.set(normCpu(name), { name, gaming });
  }
}
console.log("Tom's Hardware CPUs (gaming table):", tomsCpu.size);

// ---------------------------------------------------------------- 3. aliases (our name -> source name)
const GPU_ALIAS = {
  // Name differences between our list and PassMark / Tom's.
  'GEFORCE RTX 5060 TI': 'GEFORCE RTX 5060 TI 16GB',
  'RADEON RX 9060 XT': 'RADEON RX 9060 XT 16GB',
  'GEFORCE RTX 3050': 'GEFORCE RTX 3050 8GB',
  'RADEON RX 580 4GB': 'RADEON RX 580',
  'RADEON RX 570': 'RADEON RX 470/570',
  'RADEON RX 470': 'RADEON RX 470/570',
  'RADEON HD 7950': 'RADEON HD 7950 / R9 280',
  'RADEON HD 7970': 'RADEON HD 7970 / R9 280X',
  'INTEL IRIS XE GRAPHICS': 'INTEL IRIS XE',
  'INTEL ARC 140V': 'INTEL ARC 140V GPU',
  'INTEL ARC 130V': 'INTEL ARC 130V GPU',
  'GEFORCE GTX 1660 TI LAPTOP GPU': 'GEFORCE GTX 1660 TI (MOBILE)',
  'GEFORCE GTX 1650 LAPTOP GPU': 'GEFORCE GTX 1650 (MOBILE)',
  'GEFORCE GTX 1050 TI LAPTOP GPU': 'GEFORCE GTX 1050 TI (MOBILE)',
  'GEFORCE GTX 1050 LAPTOP GPU': 'GEFORCE GTX 1050 (MOBILE)',
  'INTEL HD GRAPHICS 630': 'INTEL HD 630',
  'INTEL HD GRAPHICS 530': 'INTEL HD 530',
  'INTEL HD GRAPHICS 4600': 'INTEL HD 4600',
  'INTEL HD GRAPHICS 4000': 'INTEL HD 4000',
  'INTEL HD GRAPHICS 3000': 'INTEL HD 3000',
  'INTEL HD GRAPHICS 2000': 'INTEL HD 2000',
};

/** Try several keys for a GPU name until one is in the map. */
function lookup(map, name, alias = {}) {
  const k = normGpu(name);
  const tries = [
    k,
    alias[k],
    k.replace(/^ARC /, 'INTEL ARC '),
    k.replace(/^INTEL ARC /, 'ARC '),
    k.replace(/ LAPTOP GPU$/, ' (MOBILE)'),
    (k.replace(/^ARC /, 'INTEL ARC ') + ' GPU'),
    k.replace(/^INTEL HD GRAPHICS /, 'INTEL HD '),
    k.replace(/^INTEL UHD GRAPHICS /, 'INTEL UHD '),
    k.replace(/^INTEL IRIS XE GRAPHICS$/, 'INTEL IRIS XE'),
  ].filter(Boolean);
  for (const t of tries) if (map.has(t)) return map.get(t);
  return undefined;
}

// Tom's table: map names such as "GeForce RTX 5070 Ti" and try VRAM variants for the rest.
function lookupToms(name) {
  const k = normGpu(name);
  const base = GPU_ALIAS[k] && toms.has(GPU_ALIAS[k]) ? GPU_ALIAS[k] : k;
  const tries = [base, k, k.replace(/^ARC /, 'INTEL ARC ')];
  for (const t of tries) if (toms.has(t)) return toms.get(t);
  // "GeForce RTX 5070" might only be listed with a memory size such as "12GB".
  const prefix = base.replace(/ (8GB|12GB|16GB)$/, '');
  for (const suffix of [' 16GB', ' 12GB', ' 8GB']) {
    if (toms.has(prefix + suffix)) return toms.get(prefix + suffix);
  }
  return undefined;
}

// ---------------------------------------------------------------- 4. calibrate PassMark -> Tom's scale
// Pair every Tom's card with its PassMark G3D Mark.
const pairs = [];
for (const [key, t] of toms) {
  const pm = lookup(pmGpus, key, GPU_ALIAS);
  if (pm) pairs.push({ name: t.name, g3d: pm.g3d, fps: t.fps[1], fps1080: t.fps[0] });
}
{
  // Tom's uses "GeForce RTX 4060 Ti 8GB" and "GeForce RTX 3050? no"; add aliases where spelling differs.
  for (const extra of [
    ['GEFORCE RTX 4060 TI 8GB', 'GEFORCE RTX 4060 TI 8GB'],
    ['RADEON RX 470/570', undefined],
  ]) {
    void extra;
  }
}
// Some PassMark names have no memory suffix: "GeForce RTX 4060 TI" for Tom's "GeForce RTX 4060 Ti 8GB".
for (const t of toms.values()) {
  if (pairs.some((x) => x.name === t.name)) continue;
  const pm = lookup(pmGpus, t.name, {}) || lookup(pmGpus, t.name.replace(/ 8GB$/, ''), {}) || lookup(pmGpus, t.name.replace(/ 16GB$/, ''), {});
  if (pm) pairs.push({ name: t.name, g3d: pm.g3d, fps: t.fps[1], fps1080: t.fps[0] });
}
const nP = pairs.length;
const lx = pairs.map((x) => Math.log(x.g3d));
const ly = pairs.map((x) => Math.log(x.fps));
const mx = lx.reduce((a, b) => a + b, 0) / nP;
const my = ly.reduce((a, b) => a + b, 0) / nP;
const slope = lx.reduce((a, x, i) => a + (x - mx) * (ly[i] - my), 0) / lx.reduce((a, x) => a + (x - mx) ** 2, 0);
const intercept = my - slope * mx;
const A = Math.exp(intercept);
const B = slope;
const ssRes = pairs.reduce((a, x) => a + (Math.log(x.fps) - (intercept + slope * Math.log(x.g3d))) ** 2, 0);
const ssTot = ly.reduce((a, y) => a + (y - my) ** 2, 0);
const r2 = 1 - ssRes / ssTot;
console.log(`Calibration: ${nP} cards, FPS(1440p) = ${A.toFixed(6)} * G3D^${B.toFixed(4)}, R2 = ${r2.toFixed(3)}`);

const ANCHOR_GPU_PM = 'GEFORCE GTX 1060'; // PassMark lists the 6 GB card as "GeForce GTX 1060"
const anchorG3d = pmGpus.get(ANCHOR_GPU_PM)?.g3d;
if (!anchorG3d) throw new Error('GTX 1060 anchor missing from PassMark list');
const predFps = (g3d) => A * g3d ** B;
const g1060 = predFps(anchorG3d);
console.log('GTX 1060 predicted 1440p FPS:', g1060.toFixed(1));
function gpuScoreFrom(g3d) {
  return Math.max(1, Math.round((predFps(g3d) / g1060) * 100));
}

// ---------------------------------------------------------------- 5. existing hardware + coverage expansion
const HW_FILE = p('src/data/hardware.json');
const hw = readJson(HW_FILE, { gpus: [], cpus: [] });
const oldGpus = new Map(hw.gpus.map((g) => [g.name, g]));
const oldCpus = new Map(hw.cpus.map((c) => [c.name, c]));

// Consumer GPU candidates from PassMark that are not in our list yet.
const BAD_GPU = /Quadro|Tesla|FirePro|FireGL|Radeon Pro|Arc Pro|Pro WX|NVS|GRID|Barco|Matrox|3Dfx|Voodoo|XGI|MOD|Dual|SLI|Crossfire|\+|\/|OEM|Embedded|Mobile PCI|Apple|Microsoft|Dell|HP |Lenovo|Professional|Workstation|Server|RTX A\d|RTX \d+ Ada|IncrediblE|manual-gen|Ryzen|Athlon|with Radeon|RadeonT|Intel Arc$/i;
const GOOD_GPU = /^(NVIDIA )?GeForce (RTX|GTX|MX|GTS|GT) |^Radeon (RX|HD|R[579]|Vega|X\d|Graphics)|^Radeon Vega|^Radeon RX Vega|^Intel (Arc|Iris|UHD|HD Graphics)|^AMD Radeon/i;
const MIN_NEW_G3D = 1000; // about GTX 750 Ti level and faster: cards people still game on

// Junk, duplicate or unverifiable PassMark entries that we do not want in the picker.
const DROP_NEW_GPU = new Set([
  'GeForce GTX 680M KY_Bullet Edition', 'GeForce GTX 970XM FORCE', 'Arc GPU', 'Arc A380E', 'Arc 130V GPU RI', 'Arc 140V GPU RI',
  'Radeon HD 7700-serie', 'Radeon HD 7800-serie', 'Radeon HD 6850 X2', 'Radeon HD 4870 X2', 'Radeon HD 4850 X2', 'Radeon R9 295X2',
  'Radeon RX Vega 11 PRD', 'Radeon RX Vega 11 Processor', 'Radeon R7 Opteron X3421', 'Intel Iris Plus', 'Intel UHD Graphics',
  'Intel UHD 620 Belle Delphine Bathwater Edition', 'Radeon RX 780', 'Radeon RX 9050',
]);
const DROP_NEW_VEGA = /^(Radeon RX )?Vega \d+( Mobile)?$/;
// VRAM for new cards whose PassMark page has no "Max Memory Size" (well-known values; integrated chips use shared memory).
const VRAM_FIX = {
  'GeForce RTX 2080 Super with Max-Q Design': 8, 'GeForce RTX 2070 Super with Max-Q Design': 8, 'GeForce RTX 2080 with Max-Q Design': 8,
  'GeForce RTX 2070 with Max-Q Design': 8, 'GeForce RTX 2060 with Max-Q Design': 6, 'GeForce GTX 1660 Ti with Max-Q Design': 6,
  'GeForce GTX 1080 with Max-Q Design': 8, 'GeForce GTX 1070 with Max-Q Design': 8, 'GeForce GTX 1060 with Max-Q Design': 6,
  'GeForce GTX 1650 Ti with Max-Q Design': 4, 'GeForce GTX 1650 with Max-Q Design': 4, 'GeForce GTX 1050 Ti with Max-Q Design': 4,
  'GeForce GTX 1050 with Max-Q Design': 4,
  'Intel Iris 540': 2, 'Intel Iris 550': 2, 'Intel Iris 650': 2, 'Intel Iris P555': 2, 'Intel Iris Plus 640': 2, 'Intel Iris Plus 645': 2,
  'Intel Iris Plus 650': 2, 'Intel Iris Plus 655': 2, 'Intel Iris Pro 5200': 2, 'Intel Iris Pro 580': 2, 'Intel Iris Pro Graphics 6200': 2,
  'Intel Iris Pro P580': 2, 'Intel Iris Pro P6300': 2, 'Intel UHD Graphics 620': 2, 'Intel UHD Graphics 710': 2, 'Intel UHD Graphics 750': 2,
  'Intel UHD Graphics P630': 2, 'Intel UHD Graphics P750': 2, 'Arc 130T': 2, 'Arc 140T': 2, 'Intel Iris Xe MAX': 4, 'Intel Iris Xe MAX 100': 4,
  'GeForce GT 545': 2, 'Radeon HD 7670A': 1, 'Radeon HD8970M': 4, 'Radeon R7 M370': 2, 'Radeon R7 M380': 4, 'Radeon R7 M460': 2,
  'Radeon R9 M275': 2, 'Radeon R9 M275X': 2, 'Radeon R9 M360': 2, 'Radeon R9 270': 2, 'Radeon R9 Fury X': 4, 'Radeon RX 9050 4GB': 4,
};

/** Convert a PassMark GPU name to the naming style of our list. */
function cleanNewGpuName(pmName) {
  let n = pmName;
  n = n.replace(/^Intel Arc /, 'Arc ');
  n = n.replace(/^(Arc \d+T) GPU$/, '$1');
  n = n.replace(/^Intel HD (\d+)$/, 'Intel HD Graphics $1');
  n = n.replace(/^Intel UHD (\d+)$/, 'Intel UHD Graphics $1');
  n = n.replace(/^Intel Iris Xe$/, 'Intel Iris Xe Graphics');
  n = n.replace(/^(GeForce .+) \(Mobile\)$/, '$1 Laptop GPU');
  n = n.replace(/^(Radeon .+) \(Mobile\)$/, '$1 Laptop GPU');
  return n.replace(/\s+/g, ' ').trim();
}

// Existing names that are already covered by a PassMark key (so we do not add them twice).
const usedPmKeys = new Set();
for (const g of hw.gpus) {
  const pm = lookup(pmGpus, g.name, GPU_ALIAS);
  if (pm) usedPmKeys.add(normGpu(pm.name));
}

const newGpuPm = [];
for (const [key, pm] of pmGpus) {
  if (usedPmKeys.has(key)) continue;
  if (pm.g3d < MIN_NEW_G3D) continue;
  if (!GOOD_GPU.test(pm.name) || BAD_GPU.test(pm.name)) continue;
  const name = cleanNewGpuName(pm.name);
  if (oldGpus.has(name)) continue;
  if (DROP_NEW_GPU.has(name) || DROP_NEW_VEGA.test(name)) continue;
  newGpuPm.push({ ...pm, cleanName: name });
}
// Dedupe after name cleanup (keep the higher score).
{
  const byName = new Map();
  for (const g of newGpuPm) if (!byName.has(g.cleanName) || byName.get(g.cleanName).g3d < g.g3d) byName.set(g.cleanName, g);
  newGpuPm.length = 0;
  newGpuPm.push(...byName.values());
}
console.log('New GPU candidates:', newGpuPm.length);

// VRAM for new GPUs from their PassMark page ("Max Memory Size: 8192 MB").
const vramCache = readJson(join(CACHE, 'gpu_vram.json'), {});
let vramFetched = 0;
async function fetchVram(pm) {
  const key = String(pm.id);
  if (vramCache[key] !== undefined) return vramCache[key];
  const url = 'https://www.videocardbenchmark.net/gpu.php?gpu=' + encodeURIComponent(pm.name) + '&id=' + pm.id;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const html = await res.text();
      const m = html.match(/Max Memory Size:\s*<\/strong>\s*([\d,]+)\s*MB/i) || html.match(/Max Memory Size:\s*([\d,]+)\s*MB/i);
      const gb = m ? Math.max(1, Math.round(Number(m[1].replace(/,/g, '')) / 1024)) : 0;
      vramCache[key] = gb;
      vramFetched++;
      if (vramFetched % 25 === 0) {
        console.log('  VRAM pages fetched:', vramFetched);
        writeJson(join(CACHE, 'gpu_vram.json'), vramCache);
      }
      return gb;
    } catch (e) {
      await sleep(1500 * (attempt + 1));
    }
  }
  vramCache[key] = 0;
  return 0;
}
// Fetch in small parallel batches to keep the site load low.
for (let i = 0; i < newGpuPm.length; i += 3) {
  const batch = newGpuPm.slice(i, i + 3);
  const vals = await Promise.all(batch.map(fetchVram));
  batch.forEach((g, j) => (g.vram = vals[j]));
  await sleep(120);
}
writeJson(join(CACHE, 'gpu_vram.json'), vramCache);

function fallbackVram(name) {
  if (/Iris|UHD|HD Graphics|Radeon Vega|Radeon Graphics|GMA|Radeon R\d|Arc \d+V/.test(name)) return 2;
  if (/Laptop|\(Mobile\)|Mobile/.test(name)) return 4;
  return 4;
}

// ---------------------------------------------------------------- 6. build GPU list
const report = { gpus: {}, unmatchedGpus: [], unmatchedCpus: [], vramMissing: 0 };
const gpuOut = [];

// Old -> new scale factor for very old cards that are in neither source.
function median(arr) {
  if (!arr.length) return 1;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
const ratioProbe = [];
for (const g of hw.gpus) {
  const tom = lookupToms(g.name);
  const pm = lookup(pmGpus, g.name, GPU_ALIAS);
  let newScore, method;
  if (tom) {
    newScore = Math.max(1, Math.round((tom.fps[1] / g1060) * 100));
    method = 'tomshardware';
  } else if (pm) {
    newScore = gpuScoreFrom(pm.g3d);
    method = 'passmark-fit';
  } else {
    continue;
  }
  ratioProbe.push(newScore / Math.max(1, g.score));
  gpuOut.push({ name: g.name, score: newScore, vram: g.vram, source: tom ? 'measured' : 'estimated' });
  report.gpus[g.name] = { method, old: g.score, score: newScore, source: tom ? `Tom's 1440p ${tom.fps[1]} FPS` : `PassMark G3D ${pm.g3d}` };
}
const gpuFallbackRatio = median(ratioProbe);
for (const g of hw.gpus) {
  if (gpuOut.some((x) => x.name === g.name)) continue;
  const score = Math.max(1, Math.round(g.score * gpuFallbackRatio));
  gpuOut.push({ name: g.name, score, vram: g.vram, source: 'fallback' });
  report.unmatchedGpus.push(g.name);
  report.gpus[g.name] = { method: 'fallback', old: g.score, score };
}
for (const g of newGpuPm) {
  let vram = g.vram || 0;
  let vramKnown = vram > 0;
  if (!vramKnown) {
    vram = fallbackVram(g.cleanName);
    report.vramMissing++;
  }
  const tom = lookupToms(g.cleanName) || lookupToms(g.name) || toms.get(normGpu(g.name));
  let score, method;
  if (tom) {
    score = Math.max(1, Math.round((tom.fps[1] / g1060) * 100));
    method = 'tomshardware';
  } else {
    score = gpuScoreFrom(g.g3d);
    method = 'passmark-fit';
  }
  gpuOut.push({ name: g.cleanName, score, vram: vramKnown ? vram : vram, source: tom ? 'measured' : 'estimated', vramEstimated: !vramKnown ? true : undefined });
  report.gpus[g.cleanName] = { method, score, source: tom ? `Tom's 1440p ${tom.fps[1]} FPS` : `PassMark G3D ${g.g3d}` };
}
// Known VRAM values for new cards where the PassMark page has no memory size.
for (const g of gpuOut) {
  if (VRAM_FIX[g.name] !== undefined && !oldGpus.has(g.name)) g.vram = VRAM_FIX[g.name];
}
// Drop helper field before writing.
for (const g of gpuOut) delete g.vramEstimated;
gpuOut.sort((a, b) => b.score - a.score || b.vram - a.vram || a.name.localeCompare(b.name));

// ---------------------------------------------------------------- 7. build CPU list
// Games mostly need fast single-core work. The old score used PassMark CPU Mark (multi-core),
// which over-rated many-core chips for games. The base score is now the PassMark Single Thread
// rating, scaled so Core i5-8400 = 100. CPUs on Tom's Hardware gaming table (1080p gaming score,
// RTX 5090, 17-game geometric mean) use that measured score instead, mapped onto the same scale.
// Score source: measured = Tom's game tests; estimated = PassMark single-thread fit; fallback = scaled old score.
const CPU_ALIAS = { 'AMD RYZEN 7 7520U': 'AMD RYZEN 5 7520U' };
const ANCHOR_CPU_KEY = normCpu('Intel Core i5-8400');
const anchorCpuMark = pmCpus.get(ANCHOR_CPU_KEY)?.mark ?? 0;
const anchorCpuSt = pmCpuSt.get(ANCHOR_CPU_KEY)?.st;
if (!anchorCpuSt) throw new Error('i5-8400 anchor missing from PassMark single-thread list');
console.log('i5-8400 single-thread rating:', anchorCpuSt);
const cpuBaseFromSt = (st) => Math.max(1, Math.round((st / anchorCpuSt) * 100));

// Match Tom's gaming rows to PassMark single-thread rows, then find the scale factor between
// Tom's 1080p gaming % and our score (geometric mean of the pairs).
const measuredCpus = new Map(); // norm name -> { name, gaming, base }
for (const [key, t] of tomsCpu) {
  const st = pmCpuSt.get(key) || pmCpuSt.get(CPU_ALIAS[key]);
  if (st) measuredCpus.set(key, { name: t.name, gaming: t.gaming, base: (st.st / anchorCpuSt) * 100 });
}
if (measuredCpus.size < 10) throw new Error("Tom's CPU gaming table did not match PassMark single-thread names");
const cpuGamingFactor = Math.exp(
  [...measuredCpus.values()].reduce((a, x) => a + Math.log(x.base / x.gaming), 0) / measuredCpus.size,
);
const cpuGamingScore = (gaming) => Math.max(1, Math.round(gaming * cpuGamingFactor));
console.log(`CPU gaming scale: ${measuredCpus.size} measured CPUs, Tom's gaming % x ${cpuGamingFactor.toFixed(3)} = score`);

const cpuOut = [];
const cpuProbe = [];
report.cpus = {};
for (const c of hw.cpus) {
  const ck = normCpu(c.name);
  const measured = measuredCpus.get(ck);
  const st = pmCpuSt.get(ck) || pmCpuSt.get(CPU_ALIAS[ck]);
  if (measured) {
    const score = cpuGamingScore(measured.gaming);
    cpuOut.push({ name: c.name, score, source: 'measured' });
    cpuProbe.push(score / Math.max(1, c.score));
    report.cpus[c.name] = { method: 'tomshardware', old: c.score, score, source: `Tom's 1080p gaming ${measured.gaming}%` };
  } else if (st) {
    const score = cpuBaseFromSt(st.st);
    cpuOut.push({ name: c.name, score, source: 'estimated' });
    cpuProbe.push(score / Math.max(1, c.score));
    report.cpus[c.name] = { method: 'passmark-single-thread', old: c.score, score, st: st.st };
  } else {
    cpuOut.push({ name: c.name, score: c.score, _fallback: true });
    report.unmatchedCpus.push(c.name);
  }
}
const cpuFallbackRatio = median(cpuProbe);
for (const c of cpuOut) {
  if (c._fallback) {
    c.score = Math.max(1, Math.round(c.score * cpuFallbackRatio));
    c.source = 'fallback';
    delete c._fallback;
    report.cpus[c.name] = { method: 'fallback', old: report.cpus[c.name]?.old, score: c.score };
  }
}

// Consumer CPUs from the PassMark single-thread list that are not in our list yet (desktop + laptop).
const BAD_CPU = /Threadripper|EPYC|Xeon|Itanium|Atom|Embedded|Mobile /i;
const GOOD_CPU = /^(AMD (Ryzen|FX-|Phenom II|Athlon|A\d|E\d|Sempron)|Intel (Core|Pentium|Celeron|Processor))/;
const MIN_NEW_CPU_ST = 400; // about Pentium D / Athlon 64 level and faster
const usedCpuKeys = new Set();
for (const c of hw.cpus) {
  const k = normCpu(c.name);
  usedCpuKeys.add(k);
  if (CPU_ALIAS[k]) usedCpuKeys.add(CPU_ALIAS[k]);
}
const existingCpuNames = new Set(cpuOut.map((c) => c.name));
const newCpus = [];
for (const [key, pm] of pmCpuSt) {
  if (usedCpuKeys.has(key)) continue;
  if (pm.st < MIN_NEW_CPU_ST) continue;
  if (!GOOD_CPU.test(pm.name) || BAD_CPU.test(pm.name)) continue;
  if (/Mobile$|with Radeon .* Graphics$|Engineering Sample|Confidential/i.test(pm.name)) continue;
  // Clean the display name: drop clock suffix, core-count words and "APU"/"CPU".
  let name = pm.name
    .replace(/\s*@\s*[\d.]+\s*GHz\s*$/i, '')
    .replace(/\s+(Eight|Six|Quad|Dual|Triple|Single)[- ]Core\b/gi, '')
    .replace(/\s+Black Edition\b/gi, '')
    .replace(/\s+(APU|CPU|Processor)\b\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || existingCpuNames.has(name)) continue;
  const measured = measuredCpus.get(normCpu(name));
  const score = measured ? cpuGamingScore(measured.gaming) : cpuBaseFromSt(pm.st);
  existingCpuNames.add(name);
  newCpus.push({ name, score, source: measured ? 'measured' : 'estimated' });
}
for (const c of newCpus) cpuOut.push(c);
cpuOut.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

// ---------------------------------------------------------------- 8. write files
// Count from the final output arrays, so the method totals always match the item counts.
const methodCount = { tomshardware: 0, 'passmark-fit': 0, fallback: 0 };
for (const g of gpuOut) {
  if (g.source === 'measured') methodCount.tomshardware++;
  else if (g.source === 'fallback') methodCount.fallback++;
  else methodCount['passmark-fit']++;
}
const cpuMethodCount = { tomshardware: 0, 'passmark-single-thread': 0, fallback: 0 };
for (const c of cpuOut) {
  if (c.source === 'measured') cpuMethodCount.tomshardware++;
  else if (c.source === 'fallback') cpuMethodCount.fallback++;
  else cpuMethodCount['passmark-single-thread']++;
}
const meta = {
  generatedAt: new Date().toISOString().slice(0, 10),
  gpuCount: gpuOut.length,
  cpuCount: cpuOut.length,
  anchors: {
    gpu: 'GeForce GTX 1060 6GB = 100',
    cpu: 'Intel Core i5-8400 = 100',
    cpuMarkI5_8400: anchorCpuMark,
    cpuSingleThreadI5_8400: anchorCpuSt,
    gtx1060G3D: anchorG3d,
    gtx1060Predicted1440pFps: Number(g1060.toFixed(1)),
  },
  gpuMethods: methodCount,
  cpuMethods: cpuMethodCount,
  fit: { pairs: nP, A: Number(A.toFixed(6)), B: Number(B.toFixed(4)), r2: Number(r2.toFixed(3)) },
  cpuGamingScale: { pairs: measuredCpus.size, factor: Number(cpuGamingFactor.toFixed(4)) },
  sources: {
    gpuMeasured: "Tom's Hardware GPU Benchmarks Hierarchy (raster, 1440p Ultra, geometric mean of 11 games, updated Nov 18, 2026)",
    gpuExtended: 'PassMark G3D Mark (videocardbenchmark.net) mapped to the 1440p FPS scale with a log-log fit on the overlapping GPUs: FPS = ' + A.toFixed(6) + ' x G3D^' + B.toFixed(4),
    gpuVram: 'PassMark GPU database pages (Max Memory Size); existing entries keep their earlier curated VRAM values',
    cpuMeasured: "Tom's Hardware CPU Benchmarks Hierarchy (1080p gaming score, RTX 5090, geometric mean of 17 games, updated Nov 2026); gaming % x " + cpuGamingFactor.toFixed(4) + ' = score',
    cpu: 'PassMark Single Thread rating (cpubenchmark.net/single-thread) scaled so Core i5-8400 = 100',
  },
};
writeFileSync(
  join(CACHE, 'build-report.json'),
  JSON.stringify({ meta, report, newGpuCount: newGpuPm.length, newCpuCount: newCpus.length }, null, 1),
);
writeFileSync(p('src/data/hardware-meta.json'), JSON.stringify(meta, null, 1) + '\n');
writeJson(HW_FILE, {
  note:
    "Scores come from benchmark data. GPUs: Tom's Hardware GPU hierarchy (1440p raster, measured) and PassMark G3D Mark (mapped, estimated). " +
    "CPUs: Tom's Hardware CPU hierarchy (1080p gaming, measured) and PassMark Single Thread rating (estimated). " +
    'Anchors: GeForce GTX 1060 6GB = 100, Core i5-8400 = 100.',
  gpus: gpuOut,
  cpus: cpuOut,
});
console.log('Wrote hardware.json:', gpuOut.length, 'GPUs,', cpuOut.length, 'CPUs');
console.log('GPU methods:', methodCount);
console.log('CPU methods:', cpuMethodCount);
console.log('Unmatched existing GPUs (scaled fallback):', report.unmatchedGpus.join(', ') || 'none');
console.log('Unmatched existing CPUs:', report.unmatchedCpus.join(', ') || 'none');
console.log('New GPUs:', newGpuPm.length, '| new CPUs:', newCpus.length, '| new GPUs without PassMark VRAM:', report.vramMissing);
for (const n of ['GeForce GTX 1060', 'GeForce RTX 3060 12GB', 'GeForce RTX 4060', 'GeForce RTX 4090', 'GeForce RTX 5090', 'Radeon RX 9070 XT', 'GeForce RTX 4060 Laptop GPU']) {
  const g = gpuOut.find((x) => x.name === n);
  if (g) console.log('  GPU', n, '->', g.score, g.vram + 'GB', g.source);
}
for (const n of ['Intel Core i5-8400', 'AMD Ryzen 5 5600', 'AMD Ryzen 7 9800X3D', 'AMD Ryzen 7 7800X3D', 'Intel Core i7-14700K', 'Intel Core i5-2500K']) {
  const c = cpuOut.find((x) => x.name === n);
  if (c) console.log('  CPU', n, '->', c.score, c.source);
}
