// Builds src/data/games.json from public sources.
//
// Spec source order: Steam store -> PCGamingWiki -> System Requirements Lab.
// Fields are merged field by field: when an earlier source has no CPU or GPU score,
// a later source fills that field. Each requirement records fieldSources (which source
// supplied each field) and proseFields (values read by the legacy prose parser).
// Missing stays missing. The app does not estimate or invent specs.
//
// Other PC store links (Epic, GOG, Microsoft Store, itch.io) come from scripts/cache/stores.json.
//
// Popularity data (which games to include and their order) comes from SteamSpy and the Steam charts.
// Run: node scripts/fetch-games.mjs            (uses scripts/cache, fetches only what is missing)
//      node scripts/fetch-games.mjs --retry-failed
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'scripts/cache');
const p = (...x) => join(ROOT, ...x);
if (!existsSync(CACHE)) mkdirSync(CACHE, { recursive: true });

const RETRY_FAILED = process.argv.includes('--retry-failed');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (file, data) => writeFileSync(file, JSON.stringify(data));

const HW = readJson(p('src/data/hardware.json'), { gpus: [], cpus: [] });
const OLD_GAMES = readJson(p('src/data/games.json'), []);
// Games removed on purpose (for example: no listed minimum or recommended specs).
// Kept in a tracked file so a rebuild from the source ZIP removes the same games.
const EXCLUDED = new Set((readJson(p('scripts/excluded-appids.json'), []) || []).map(Number));

const NOISE_GENRES = new Set(['early access', 'free to play', 'utilities', 'animation & modeling', 'audio production', 'design & illustration', 'education', 'game development', 'photo editing', 'software training', 'video production', 'web publishing', 'accounting']);

// ---------------------------------------------------------------- text helpers

function baseNorm(s) {
  return s
    .toUpperCase()
    // Drop the "(R)" and "(TM)" marks from names like "Intel(R) Core(TM) i5".
    .replace(/\b(R|TM)\b/g, ' ')
    .replace(/\bCORE\s?2\b/g, 'CORE 2')
    .replace(/\b(RYZEN|FX|I3|I5|I7|I9)\s?(?=\d)/g, '$1 ')
    .replace(/(\d)\s?(TI|SUPER|XT|GRE)\b/g, '$1 $2')
    .replace(/\bGEFORCE\s?GTX\b/g, 'GTX')
    .replace(/\bGEFORCE\s?(\d{3,4})\b/g, 'GTX $1')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(s) {
  return baseNorm(s)
    .replace(/\b(NVIDIA|AMD|INTEL|GEFORCE|RADEON|CORE|PROCESSOR|CPU|GPU|GRAPHICS|VIDEO|CARD|SERIES|EDITION|GAMING|OR|BETTER|EQUIVALENT|AND|ABOVE|NEWER|RECOMMENDED|MINIMUM|THE|INTEGRATED)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normHw(name) {
  return baseNorm(name)
    .replace(/\b(NVIDIA|AMD|INTEL|GEFORCE|RADEON|CORE|PROCESSOR|CPU|GPU|GRAPHICS|LAPTOP)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const cpuKeys = HW.cpus.map((c) => ({ ...c, key: normHw(c.name) })).sort((a, b) => b.key.length - a.key.length);
const gpuKeys = HW.gpus.map((g) => ({ ...g, key: normHw(g.name) })).sort((a, b) => b.key.length - a.key.length);

/** Find one hardware item inside a single name string. */
function matchOne(text, keys) {
  const t = norm(text);
  let best = null;
  for (const k of keys) {
    const idx = t.indexOf(k.key);
    if (idx === -1) continue;
    const before = idx === 0 ? ' ' : t[idx - 1];
    const after = idx + k.key.length >= t.length ? ' ' : t[idx + k.key.length];
    if (before !== ' ') continue;
    if (after !== ' ' && after !== 'X' && after !== 'K' && after !== 'F' && after !== 'G' && after !== 'E') continue;
    // prefer the left-most, then longest match
    if (!best || idx < best.idx || (idx === best.idx && k.key.length > best.key.length)) {
      best = { ...k, idx };
    }
  }
  return best;
}

/**
 * A requirement line can list alternatives: "GTX 1060 / RX 580", "i5-8400 or Ryzen 5 2600".
 * Either part satisfies the requirement, so the weakest listed part is the real minimum.
 */
function matchHwAny(text, keys) {
  const parts = text
    .split(/\s+\/\s+|\s+OR\s+|,|;|\s+or\s+/i)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
  const hits = [];
  for (const part of parts.length > 1 ? parts : [text]) {
    const hit = matchOne(part, keys);
    if (hit) hits.push(hit);
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.score - b.score || a.vram - b.vram);
  return hits[0];
}

function decodeEntities(s) {
  return (s || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&reg;/g, '®')
    .replace(/&trade;/g, '™')
    .replace(/&copy;/g, '©')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

// Full-width digits and punctuation (for example ８ GB) become plain ASCII before parsing.
function normalizeWidth(s) {
  return String(s ?? '')
    .replace(/[\uff10-\uff19]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\uff0e/g, '.')
    .replace(/\uff0b/g, '+')
    .replace(/\uff0f/g, '/')
    .replace(/\uff1a/g, ':')
    .replace(/\u00a0/g, ' ');
}

function stripHtml(html) {
  return decodeEntities(
    (html || '')
      .replace(/<\/(li|p|div|br)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .split('\n')
    .map((l) => normalizeWidth(l).trim())
    .filter(Boolean);
}

function field(lines, label) {
  // Steam writes labels like "OS *:" or "OS:", so allow extra marks before the colon.
  const re = new RegExp('^' + label + '[^:]{0,12}:\\s*(.+)$', 'i');
  for (const l of lines) {
    const m = l.match(re);
    if (m) return m[1].replace(/[\s.]+$/, '').trim();
  }
  return undefined;
}

const unmatched = new Set();

/** Rough CPU score for vague or very old CPU lines ("Dual Core 2.4 GHz", "Intel Core i5 @ 3.3 GHz",
 *  "Core i7 or Ryzen 7"). Values follow the single-thread CPU scale (Core i5-8400 = 100).
 *  A line can name several options ("i5 or i7"): any one is enough, so the weakest option wins. */
function fallbackCpu(text) {
  const t = text.toUpperCase();
  const scores = [];
  const add = (re, score) => {
    if (re.test(t)) scores.push(score);
  };
  // Generic brand tiers. These cover lines with no model number, such as "Core i7 or above".
  add(/\bI3\b/, 72);
  add(/\bI5\b/, 85);
  add(/\bI7\b/, 100);
  add(/RYZEN\s*3/, 80);
  add(/RYZEN\s*5/, 90);
  add(/RYZEN\s*7/, 105);
  add(/HEXA CORE/, 80);
  add(/QUAD CORE 4\s?GHZ/, 90);
  add(/I7.*QUAD|QUAD CORE.*I7|I7.*4 CORES/, 95);
  add(/I5.*(HEXA|6 CORES)/, 100);
  add(/HASWELL/, 80);
  add(/SKYLAKE/, 95);
  add(/CORE 2 DUO|CORE2 DUO|CORE 2 QUAD|CORE2 QUAD/, 45);
  add(/PENTIUM 4/, 20);
  add(/ATHLON 64 X2|ATHLON II X2|ATHLON X2/, 32);
  add(/PHENOM II/, 50);
  add(/FX[-\s]?\d/, 60);
  add(/QUAD CORE\s?2\./, 40);
  add(/QUAD CORE\s?3|QUAD CORE\s?4/, 55);
  add(/DUAL CORE\s?3\./, 45);
  // "3.2 GHz" must not match as "2 GHz".
  add(/DUAL CORE|2\.4\s?GHZ|(^|[^.\d])2(\.0)?\s?GHZ/, 35);
  add(/SSE2|X64 ARCHITECTURE|X86_64|\bX64\b/, 45);
  return scores.length ? Math.min(...scores) : 55;
}

/** Rough GPU score for vague or very old graphics lines ("1GB VRAM / DirectX 10+", "128MB", "Intel HD 4000").
 *  Values follow the benchmark GPU scale (GeForce GTX 1060 = 100). */
function fallbackGpu(text, knownVram) {
  const t = text.toUpperCase();
  const mb = t.match(/(\d+)\s?MB/);
  const gb = t.match(/(\d+(?:\.\d+)?)\s?GB/);
  let vram = knownVram;
  if (!vram && gb) vram = Math.round(Number(gb[1]));
  if (!vram && mb) vram = Math.max(1, Math.round(Number(mb[1]) / 1024));
  let score;
  if (/OPENGL 2\.1/.test(t)) score = 5;
  else if (/OPENGL 3/.test(t)) score = 6;
  else if (/DIRECTX 11|DIRECTX 12|DX11|DX12|SHADER MODEL 5/.test(t)) score = 20;
  else if (/DIRECTX 10|DX10/.test(t)) score = (vram || 1) >= 2 ? 25 : 15;
  else if (/DEDICATED|DISCRET|INTEGRATED/.test(t)) score = /DEDICATED/.test(t) ? 20 : 5;
  else if (/256\s?MB|SHADER MODEL 3|512\s?MB|256MB|512MB/.test(t)) score = 4;
  else if (/128\s?MB/.test(t)) score = 2;
  else if (/INTEL/.test(t)) score = 3;
  else score = 25;
  vram = Math.max(1, vram || (score >= 30 ? 2 : 1));
  return { score, vram: Math.min(vram, 24) };
}

// Values like "TBD" or "Any" do not list a real requirement. Treat them as not listed.
const NOT_LISTED = /^(tbd|t\.?b\.?d\.?|tba|any|n\/?a|na|none|unknown|info|-|—|\?)$/i;
function cleanValue(v) {
  const s = normalizeWidth(String(v ?? '')).replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  if (NOT_LISTED.test(s) || NOT_LISTED.test(s.replace(/[.:\s]+$/g, '')) || /^(tbd|tba|any)\b/i.test(s)) return undefined;
  return s;
}

const MB_UNIT = /^(MB|MEGABYTES?)/i;
function unitToGb(m) {
  return MB_UNIT.test(m) ? 1 / 1024 : 1;
}

function ramNumber(txt) {
  const t = normalizeWidth(String(txt || '')).replace(/(\d),(\d{3})/g, '$1$2');
  const m = t.match(/(\d+(?:\.\d+)?)\s*\+?\s*([MG](?:B|IGABYTES?|EGABYTES?))/i);
  if (!m) return undefined;
  const v = Number(m[1]) * unitToGb(m[2]);
  return Math.max(1, Math.round(v));
}

function storageNumber(txt) {
  const t = normalizeWidth(String(txt || '')).replace(/(\d),(\d{3})/g, '$1$2');
  const m = t.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:[A-Za-z]+\s+)?([MG](?:B|IGABYTES?|EGABYTES?))/i);
  if (!m) return undefined;
  const v = Number(m[1]) * unitToGb(m[2]);
  return Math.max(1, Math.round(v * 10) / 10);
}

// Conservative prose parser for old Steam requirement blocks that have no line labels.
// A value is accepted only when the text states it next to a requirement word.
const PROSE_PATTERNS = {
  cpu: [
    /((?:Intel\s+)?(?:Pentium[®™]?(?:\s+[IVX]+|\s*\d+)?|Core\s*2\s*(?:Duo|Quad)|Celeron|AMD\s+Athlon(?:\s+XP)?|Athlon[®™]?(?:\s+XP)?|Phenom(?:\s+[IVX]+)?)[^,;()\n]{0,45}?\d+(?:\.\d+)?\s*(?:GHz|MHz))/i,
    /((?:\d+(?:\.\d+)?)\s*(?:GHz|MHz)\s*(?:Intel\s+)?(?:Pentium(?:\s+[IVX]+|\s*\d+)?|Core\s*2\s*(?:Duo|Quad)|P4(?:\s+processor)?|Athlon(?:\s+XP)?))/i,
    /((?:Intel\s+)?(?:Pentium\s*[IVX0-9]*|Athlon(?:\s+XP)?|Celeron|Core\s*2\s*Duo)[^,;()\n]{0,30}\(\s*\d+(?:\.\d+)?\s*(?:GHz|MHz)[^)]*\))/i,
    /((?:\d+(?:\.\d+)?)\s*\+?\s*(?:GHz|MHz)\s*(?:,\s*or\s+(?:better|faster|higher))?(?:\s+(?:Processor|CPU))?)/i,
  ],
  ram: [/((?:\d+(?:\.\d+)?)\s*(?:MB|GB)\s+(?:of\s+)?(?:system\s+|additional\s+)?(?:RAM|memory))/i],
  gpu: [
    /((?:DirectX|Direct\s*X)\s*[®™]?\s*\d+(?:\.\d+)?[a-z]?\s+(?:level\s+)?(?:Graphics?\s+Card|Video\s+Card|graphics|video|compatible|compliant)[^,;()\n]{0,40})/i,
    /((?:\d+(?:\.\d+)?)\s*(?:MB|GB)\s*(?:of\s+)?(?:Video\s+RAM|VRAM|Video\s+Memory))/i,
    /((?:\d+(?:\.\d+)?)\s*(?:MB|GB)\s+(?:DirectX[^,;()\n]{0,30}?\s*)?(?:AGP\s+|PCI\s+)?(?:Video\s+Card|Graphics\s+Card))/i,
  ],
  storage: [
    /((?:\d[\d,]*(?:\.\d+)?)\s*(?:MB|GB)\s+(?:of\s+)?(?:uncompressed\s+|free\s+|available\s+)?(?:hard\s*(?:drive|disk)|HDD|disk|drive)\s*(?:space)?[^,;()\n]*)/i,
  ],
};

function parseProse(text) {
  const t = String(text || '')
    .replace(/^(minimum|recommended)(\s+requirements?)?\s*:\s*/i, '')
    .replace(/\s+/g, ' ');
  const out = {};
  for (const k of ['cpu', 'ram', 'gpu', 'storage']) {
    for (const re of PROSE_PATTERNS[k]) {
      const m = t.match(re);
      if (m && m[1]) {
        // "DirectX 7 compatible sound card" is not a graphics requirement.
        if (k === 'gpu' && /\bsound\b/i.test(m[1])) continue;
        const v = cleanValue(m[1].replace(/[\s,.]+$/g, ''));
        if (v) {
          out[k + 'Text'] = v;
          break;
        }
      }
    }
  }
  return out;
}

/** Split a legacy block into its Minimum / Recommended sections when it labels them inline. */
function sectionLines(lines, label, requireMarker) {
  const marks = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(minimum|recommended|required for\b[^:]*)(?:\s+requirements?)?\s*:/i);
    if (m) marks.push({ i, kind: /^minimum/i.test(m[1]) ? 'min' : /^recommended/i.test(m[1]) ? 'rec' : 'other' });
  }
  if (!marks.length) return requireMarker ? null : lines;
  if (label === 'min') {
    const start = marks.find((m) => m.kind === 'min');
    if (!start) return null;
    const next = marks.find((m) => m.i > start.i);
    return lines.slice(start.i, next ? next.i : lines.length);
  }
  if (label === 'rec') {
    const start = marks.find((m) => m.kind === 'rec');
    if (!start) return null;
    const next = marks.find((m) => m.i > start.i);
    return lines.slice(start.i, next ? next.i : lines.length);
  }
  return lines;
}

function parseReq(raw, opts = {}) {
  const { label, source = 'steam', requireMarker = false } = opts;
  const html = typeof raw === 'string' ? raw : raw && typeof raw === 'object' ? raw.minimum || '' : '';
  const allLines = stripHtml(html);
  if (!allLines.join(' | ').trim()) return null;
  const lines = label ? sectionLines(allLines, label, requireMarker) : allLines;
  if (!lines || !lines.length) return null;
  const text = lines.join(' | ');
  if (!text.trim()) return null;
  const cpuLabel = cleanValue(field(lines, 'Processor') || field(lines, 'CPU'));
  const gpuLabel = cleanValue(field(lines, 'Graphics') || field(lines, 'Video Card') || field(lines, 'GPU') || field(lines, 'Video'));
  const ramLabel = cleanValue(field(lines, 'Memory') || field(lines, 'RAM') || field(lines, 'System Memory') || '');
  const stoLabel = cleanValue(
    field(lines, 'Storage') || field(lines, 'Hard Drive') || field(lines, 'Hard Disk Space') || field(lines, 'Hard Disk') || field(lines, 'HDD') || '',
  );
  const os = cleanValue(field(lines, 'OS') || field(lines, 'Operating System'));
  const notes = cleanValue(field(lines, 'Additional Notes'));
  // Fill only the fields the labels did not give, using one-line prose patterns.
  const prose = parseProse(text);
  const proseFields = [];
  const pick = (key, labelValue) => {
    if (labelValue) return labelValue;
    if (prose[key]) {
      proseFields.push(key.replace(/Text$/, ''));
      return prose[key];
    }
    return undefined;
  };
  const cpuTxt = pick('cpuText', cpuLabel);
  const gpuTxt = pick('gpuText', gpuLabel);
  const ramTxt = pick('ramText', ramLabel);
  const stoTxt = pick('storageText', stoLabel);
  return buildReq({ lines, os, cpuTxt, gpuTxt, ramTxt, stoTxt, notes, label, source, proseFields });
}

function buildReq({ lines, os, cpuTxt, gpuTxt, ramTxt, stoTxt, notes, label, source = 'steam', proseFields = [] }) {
  // Placeholder values (TBD, TBA, Any, Info, ...) are not listed requirements.
  cpuTxt = cleanValue(cpuTxt);
  gpuTxt = cleanValue(gpuTxt);
  ramTxt = cleanValue(ramTxt);
  stoTxt = cleanValue(stoTxt);
  os = cleanValue(os);
  notes = cleanValue(notes);
  const hasAny = os || cpuTxt || gpuTxt || ramTxt || stoTxt || notes;
  if (!hasAny) return null;
  const ram = ramNumber(ramTxt);
  const storage = storageNumber(stoTxt);

  const cpu = cpuTxt ? matchHwAny(cpuTxt, cpuKeys) : null;
  const gpu = gpuTxt ? matchHwAny(gpuTxt, gpuKeys) : null;

  let cpuScore = cpu ? cpu.score : undefined;
  let cpuKey = cpu ? cpu.name : undefined;
  if (cpuTxt && !cpu) {
    cpuScore = fallbackCpu(cpuTxt);
    unmatched.add('CPU fallback ' + cpuScore + ': ' + cpuTxt);
  }

  let gpuScore = gpu ? gpu.score : undefined;
  let gpuKey = gpu ? gpu.name : undefined;
  let vram;
  if (gpuTxt) {
    const vm = gpuTxt.match(/(\d+(?:\.\d+)?)\s*(?:GB|GIGABYTES?)/i);
    if (vm) vram = Math.round(Number(vm[1]));
    const mm = gpuTxt.match(/(\d+)\s*(?:MB|MEGABYTES?)/i);
    if (!vram && mm) vram = Math.max(1, Math.round(Number(mm[1]) / 1024));
  }
  if (!vram && gpu) vram = gpu.vram;
  if (gpuTxt && !gpu) {
    const fb = fallbackGpu(gpuTxt, vram);
    gpuScore = fb.score;
    vram = fb.vram;
    unmatched.add('GPU fallback ' + fb.score + ': ' + gpuTxt);
  }

  const fieldSources = {};
  if (cpuTxt) fieldSources.cpu = source;
  if (gpuTxt) fieldSources.gpu = source;
  if (vram !== undefined) fieldSources.vram = source;
  if (ramTxt) fieldSources.ram = source;
  if (stoTxt) fieldSources.storage = source;
  if (os) fieldSources.os = source;
  if (notes) fieldSources.notes = source;

  return {
    lines: (lines || []).filter((l) => l && !/^requires a 64-bit/i.test(l)),
    os: os || undefined,
    cpuText: cpuTxt || undefined,
    gpuText: gpuTxt || undefined,
    ramText: ramTxt || undefined,
    storageText: stoTxt || undefined,
    notes: notes || undefined,
    cpuKey,
    cpuScore,
    gpuKey,
    gpuScore,
    ram,
    storage,
    vram,
    fieldSources,
    ...(proseFields.length ? { proseFields: [...new Set(proseFields)] } : {}),
  };
}

/** Label every field of a cached PCGamingWiki / SRL block with the source that supplied that block. */
function withSources(req, name) {
  if (!req) return req;
  const fs = {};
  if (req.cpuScore !== undefined || req.cpuText) fs.cpu = name;
  if (req.gpuScore !== undefined || req.gpuText) fs.gpu = name;
  if (req.vram !== undefined) fs.vram = name;
  if (req.ram !== undefined || req.ramText) fs.ram = name;
  if (req.storage !== undefined || req.storageText) fs.storage = name;
  if (req.os) fs.os = name;
  if (req.notes) fs.notes = name;
  return { ...req, fieldSources: fs };
}

/** Field-by-field merge of Steam, PCGamingWiki, SRL and community sources for one slot (min or rec). */
function mergeSpec(slot, steamReq, wiki, srl, community = null) {
  const order = ['steam', 'pcgamingwiki', 'systemrequirementslab', 'community'];
  const cands = [
    ['steam', withSources(steamReq, 'steam')],
    ['pcgamingwiki', withSources(wiki ? wiki[slot] : null, 'pcgamingwiki')],
    ['systemrequirementslab', withSources(srl ? srl[slot] : null, 'systemrequirementslab')],
    ['community', withSources(community ? community[slot] : null, 'community')],
  ].filter(([, r]) => r);
  if (!cands.length) return { req: null, source: 'none' };
  const [baseName, base] = cands[0];
  const out = { ...base, lines: [...(base.lines || [])], fieldSources: { ...(base.fieldSources || {}) } };
  if (base.proseFields && base.proseFields.length) out.proseFields = [...base.proseFields];
  for (const [name, other] of cands.slice(1)) {
    let got = false;
    if (out.cpuScore === undefined && other.cpuScore !== undefined) {
      out.cpuText = other.cpuText;
      out.cpuKey = other.cpuKey;
      out.cpuScore = other.cpuScore;
      out.fieldSources.cpu = name;
      got = true;
    }
    if (out.gpuScore === undefined && other.gpuScore !== undefined) {
      out.gpuText = other.gpuText;
      out.gpuKey = other.gpuKey;
      out.gpuScore = other.gpuScore;
      out.fieldSources.gpu = name;
      if (out.vram === undefined) {
        out.vram = other.vram;
        if (out.vram !== undefined) out.fieldSources.vram = name;
      }
      got = true;
    }
    if (out.vram === undefined && other.vram !== undefined && other.gpuScore !== undefined) {
      out.vram = other.vram;
      out.fieldSources.vram = name;
      got = true;
    }
    if (out.ram === undefined && other.ram !== undefined) {
      out.ram = other.ram;
      out.ramText = other.ramText;
      out.fieldSources.ram = name;
      got = true;
    }
    if (out.storage === undefined && other.storage !== undefined) {
      out.storage = other.storage;
      out.storageText = other.storageText;
      out.fieldSources.storage = name;
      got = true;
    }
    if (!out.os && other.os) {
      out.os = other.os;
      out.fieldSources.os = name;
      got = true;
    }
    if (got) {
      for (const l of other.lines || []) if (!out.lines.includes(l)) out.lines.push(l);
    }
  }
  const scoring = order.filter((s) => out.fieldSources.cpu === s || out.fieldSources.gpu === s);
  return { req: out, source: scoring[0] || baseName };
}

async function getJson(url, tries = 4, headers = {}) {
  let limited = false;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (VaultCatalogDataFetch)', ...headers }, signal: AbortSignal.timeout(25000) });
      if (res.status === 429 || res.status === 503) {
        limited = true;
        const wait = 15000 * (attempt + 1);
        console.log('  rate limited (' + res.status + '), waiting ' + wait / 1000 + 's');
        await sleep(wait);
        continue;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    } catch (e) {
      if (attempt === tries - 1) throw e;
      await sleep(2000 * (attempt + 1));
    }
  }
  // Do not report a rate-limited lookup as "none"; the caller marks it for retry.
  if (limited) throw new Error('rate limited');
  return null;
}

function slugify(s) {
  return s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ---------------------------------------------------------------- 1. candidates

// The game list comes from Steam's own store search (games only, default relevance order = popular first).
// We take the top TOP_GAMES titles, then keep every game already in games.json at the end.
// Change the size with: TOP_GAMES=10000 npm run fetch:games
const TOP_GAMES = Number(process.env.TOP_GAMES || 5000);
const SEARCH_FILE = join(CACHE, 'search-candidates.json');
const PAGE = 100;
let searchCache = readJson(SEARCH_FILE, null);
if (searchCache && (!searchCache.list || !searchCache.list.length)) searchCache = null;
// Keep the games we already have. When TOP_GAMES grows, only fetch the new pages.
const haveSearch = searchCache ? searchCache.top || searchCache.list.length : 0;

if (!searchCache || haveSearch < TOP_GAMES) {
  const startTop = searchCache ? Math.max(0, Math.floor(haveSearch / PAGE) * PAGE) : 0;
  console.log('Collecting up to', TOP_GAMES, 'games from the Steam store search' + (startTop ? ' (from ' + startTop + ')' : '') + '…');
  const list = searchCache ? searchCache.list.slice() : [];
  const seen = new Set(list.map((c) => c.appId));
  for (let start = startTop; start < TOP_GAMES; start += PAGE) {
    const url = 'https://store.steampowered.com/search/results/?query&start=' + start + '&count=' + PAGE + '&category1=998&infinite=1&cc=us&l=en';
    const j = await getJson(url);
    const html = (j && j.results_html) || '';
    let added = 0;
    for (const row of html.split('search_result_row').slice(1)) {
      const m = row.match(/data-ds-appid="(\d+)"/);
      const t = row.match(/<span class="title">([^<]+)<\/span>/);
      if (!m || !t) continue;
      const appId = Number(m[1]);
      if (seen.has(appId)) continue;
      seen.add(appId);
      list.push({ appId, name: decodeEntities(t[1]) });
      added++;
    }
    if (start % 500 === 0) console.log('  search start', start, '- games so far:', list.length);
    if (!added) break;
    await sleep(1200);
  }
  searchCache = { top: Math.max(TOP_GAMES, haveSearch), list };
  writeJson(SEARCH_FILE, searchCache);
}

// Rank = position in the popular list. Old games that are not in the list go to the end.
let order = [];
const rankOf = new Map();
const haveApp = new Set();
for (const c of searchCache.list) {
  if (haveApp.has(c.appId)) continue;
  haveApp.add(c.appId);
  order.push({ appId: c.appId, name: c.name });
  rankOf.set(c.appId, order.length);
}
for (const g of OLD_GAMES) {
  if (haveApp.has(g.appId)) continue;
  haveApp.add(g.appId);
  order.push({ appId: g.appId, name: g.name });
  rankOf.set(g.appId, order.length);
}
// Games on the Steam most-played chart go first, in chart order. Search order can miss a big game.
// The chart answer is cached so a rebuild from cache keeps the same order without a live call.
const CHART_FILE = join(CACHE, 'chart.json');
let chart = readJson(CHART_FILE, null);
if (!chart) {
  try {
    chart = await getJson('https://api.steampowered.com/ISteamChartsService/GetMostPlayedGames/v1/');
    if (chart) writeJson(CHART_FILE, chart);
  } catch {}
}
try {
  const chartIds = ((chart && chart.response && chart.response.ranks) || []).map((r) => r.appid);
  const rest = new Map(order.map((o) => [o.appId, o]));
  const front = [];
  for (const id of chartIds) {
    const o = rest.get(id);
    if (o) {
      front.push(o);
      rest.delete(id);
    }
  }
  if (front.length) order = front.concat([...rest.values()]);
  console.log('Steam chart games moved to the front:', front.length);
} catch {}
const candidates = order.map((c, i) => ({ ...c, rank: i + 1 }));
// The chart step above moved games, so the rank table is built from the final order.
rankOf.clear();
for (const c of candidates) rankOf.set(c.appId, c.rank);
console.log('Candidates:', candidates.length);

// ---------------------------------------------------------------- 2. Steam appdetails

const APP_FILE = join(CACHE, 'appdetails.json');
const appCache = readJson(APP_FILE, {});
const pendingApps = candidates.filter((c) => !appCache[c.appId] || (RETRY_FAILED && appCache[c.appId].failed)).length;
console.log('Steam appdetails: need', pendingApps, 'new of', candidates.length, 'games');
let fetched = 0;
// PCGW_ONLY fills the PCGamingWiki cache and leaves the Steam step to the normal build.
const PCGW_ONLY = process.env.PCGW_ONLY === '1';
for (const c of PCGW_ONLY ? [] : candidates) {
  const hit = appCache[c.appId];
  if (hit && (!hit.failed || !RETRY_FAILED)) continue;
  const json = await getJson('https://store.steampowered.com/api/appdetails?appids=' + c.appId + '&cc=us&l=en');
  const d = json && json[c.appId];
  if (d && d.success && d.data) appCache[c.appId] = { data: d.data };
  else appCache[c.appId] = { failed: true };
  fetched++;
  if (fetched % 25 === 0) {
    writeJson(APP_FILE, appCache);
    const left = pendingApps - fetched;
    console.log('  appdetails', fetched + '/' + pendingApps, '- about', Math.round((left * 1.6) / 60), 'min left');
  }
  // Steam answers about 200 store requests per 5 minutes. 1.5 s between calls stays under that.
  await sleep(1500);
}
writeJson(APP_FILE, appCache);
console.log('Steam appdetails: fetched', fetched, 'new; cache size', Object.keys(appCache).length);

// ---------------------------------------------------------------- 3. PCGamingWiki fallback

const PGW_FILE = join(CACHE, 'pcgw.json');
const pcgwCache = readJson(PGW_FILE, {});

function cleanWiki(s) {
  return (s || '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2')
    .replace(/\[\[([^\]]*)\]\]/g, '$1')
    .replace(/\[https?:\/\/[^\s\]]+\s+([^\]]*)\]/g, '$1')
    .replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/'''?/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parse the {{System requirements ...}} template of a PCGamingWiki page. */
function parsePcgw(wikitext) {
  const start = wikitext.search(/\{\{\s*System requirements/i);
  if (start === -1) return null;
  const block = wikitext.slice(start);
  const params = {};
  for (const line of block.split('\n')) {
    if (/^\}\}/.test(line.trim()) && Object.keys(params).length > 0) break;
    const m = line.match(/^\|\s*([A-Za-z0-9]+)\s*=\s*(.*)$/);
    if (m) params[m[1]] = cleanWiki(m[2]);
  }
  const join = (...xs) => [...new Set(xs.map((x) => (x || '').trim()).filter(Boolean))].join(' / ') || undefined;
  const mk = (pre) => {
    if (!params[pre + 'CPU'] && !params[pre + 'GPU'] && !params[pre + 'RAM'] && !params[pre + 'OS'] && !params[pre + 'HD']) return null;
    const lines = [];
    if (params[pre + 'OS']) lines.push('OS: ' + params[pre + 'OS']);
    const cpu = join(params[pre + 'CPU'], params[pre + 'CPU2'], params[pre + 'CPU3']);
    if (cpu) lines.push('Processor: ' + cpu);
    if (params[pre + 'RAM']) lines.push('Memory: ' + params[pre + 'RAM']);
    const gpu = join(params[pre + 'GPU'], params[pre + 'GPU2'], params[pre + 'GPU3']) || '';
    if (gpu) lines.push('Graphics: ' + gpu + (params[pre + 'VRAM'] ? ' (' + params[pre + 'VRAM'] + ' VRAM)' : ''));
    if (params[pre + 'HD']) lines.push('Storage: ' + params[pre + 'HD']);
    const extra = [params[pre + 'TGT'], params[pre + 'DX'] ? 'DirectX ' + params[pre + 'DX'] : '', params[pre + 'Notes']].filter(Boolean);
    if (extra.length) lines.push('Additional Notes: ' + extra.join(' · '));
    const req = buildReq({
      lines,
      os: params[pre + 'OS'] || undefined,
      cpuTxt: cpu,
      gpuTxt: gpu,
      ramTxt: params[pre + 'RAM'],
      stoTxt: params[pre + 'HD'],
      notes: extra.join(' · ') || undefined,
      label: pre,
      source: 'pcgamingwiki',
    });
    if (req && params[pre + 'VRAM']) {
      const vm = params[pre + 'VRAM'].match(/(\d+)/);
      if (vm) req.vram = Math.min(24, Math.max(1, Number(vm[1])));
    }
    return req;
  };
  const min = mk('min');
  const rec = mk('rec');
  if (!min && !rec) return null;
  return { min, rec };
}

/** Use the real Steam app name, not the search-list title (which can sit next to the wrong appId). */
function actualName(game) {
  const a = appCache[game.appId];
  return String((a && a.data && a.data.name) || game.name || '');
}

async function fetchPcgw(game) {
  const name = actualName(game).replace(/[™®©]/g, '').replace(/\s+/g, ' ').trim();
  // One API call: search returns the page list and the wikitext together (fewer requests, less rate limiting).
  const url = 'https://www.pcgamingwiki.com/w/api.php?action=query&generator=search&gsrsearch=' + encodeURIComponent(name) + '&gsrlimit=4&prop=revisions&rvslots=main&rvprop=content&format=json&formatversion=2&redirects=1';
  const data = await getJson(url, 4, { 'User-Agent': 'VaultCatalogBot/1.0 (game spec lookup)' });
  const pages = ((data && data.query && data.query.pages) || []).slice().sort((a, b) => (a.index || 99) - (b.index || 99));
  const want = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  for (const page of pages) {
    const wt = page && page.revisions && page.revisions[0] && page.revisions[0].slots && page.revisions[0].slots.main && page.revisions[0].slots.main.content;
    if (!wt) continue;
    const sid = wt.match(/\|\s*steam appid\s*=\s*(\d+)/);
    if (process.env.PCGW_DEBUG === '1') console.log('PCGW debug:', game.appId, page.title, 'len', wt.length, 'sid', sid && sid[1]);
    const titleNorm = String(page.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    // Only trust a page that names the same Steam app, or has exactly our game's name and no other app id.
    if (sid) {
      if (Number(sid[1]) !== game.appId) continue;
    } else if (titleNorm !== want) {
      continue;
    }
    const reqs = parsePcgw(wt);
    if (process.env.PCGW_DEBUG === '1') console.log('PCGW debug reqs:', !!reqs, reqs && !!reqs.min, reqs && !!reqs.rec);
    if (reqs) return { status: 'ok', page: page.title, ...reqs };
  }
  return { status: 'none' };
}

// A Steam slot that has no CPU or GPU score (empty, unparsed or only other fields) needs a later source.
function steamSlotUsable(a, which) {
  const req = a.data.pc_requirements;
  if (!req || typeof req !== 'object') return false;
  const raw = which === 'min' ? req.minimum : req.recommended;
  let parsed = parseReq(raw, { label: which, source: 'steam' });
  if (!parsed && which === 'rec') parsed = parseReq(req.minimum, { label: 'rec', source: 'steam', requireMarker: true });
  return !!parsed && parsed.cpuScore !== undefined && parsed.gpuScore !== undefined;
}
function needsSpecLookup(a) {
  return !steamSlotUsable(a, 'min') || !steamSlotUsable(a, 'rec');
}
const OFFLINE = process.env.OFFLINE === '1';
const SRL_ONLY = process.env.SRL_ONLY === '1';

// Games whose Steam page lists no usable CPU/GPU score for a slot get one PCGamingWiki lookup.
const PCGW_MAX = Number(process.env.PCGW_MAX || 0);
const PCGW_GAP = Number(process.env.PCGW_GAP || 1500);
const PCGW_IDS = String(process.env.PCGW_IDS || '').split(',').map(Number).filter(Boolean);
let pendingPcgw = candidates.filter((c) => {
  const a = appCache[c.appId];
  if (!a || !a.data) return false;
  if (!needsSpecLookup(a)) return false;
  if (pcgwCache[c.appId] && pcgwCache[c.appId].status !== 'error') return false;
  return true;
});
if (PCGW_IDS.length) pendingPcgw = pendingPcgw.filter((c) => PCGW_IDS.includes(c.appId));
const pendingPcgwTotal = pendingPcgw.length;
if (PCGW_ONLY && PCGW_MAX > 0) pendingPcgw = pendingPcgw.slice(0, PCGW_MAX);
console.log('PCGamingWiki: need', pendingPcgw.length, 'lookups of', candidates.length, 'games' + (OFFLINE ? ' (OFFLINE: skipped)' : ''));
if (OFFLINE && pendingPcgw.length) for (const c of pendingPcgw) console.log('  OFFLINE cache miss (PCGamingWiki):', c.appId, c.name);
let pcgwFetched = 0;
let pcgwNext = 0;
// Four workers with a short pause each keep the wiki load light without waiting for one game at a time.
async function pcgwWorker() {
  while (pcgwNext < pendingPcgw.length) {
    const c = pendingPcgw[pcgwNext++];
    try {
      pcgwCache[c.appId] = await fetchPcgw(c);
    } catch {
      // A network timeout must not stop the whole run; this game gets retried next time.
      pcgwCache[c.appId] = { status: 'error' };
    }
    pcgwFetched++;
    if (pcgwFetched % 25 === 0) {
      writeJson(PGW_FILE, pcgwCache);
      console.log('  PCGamingWiki', pcgwFetched + '/' + pendingPcgw.length);
    }
    await sleep(120);
  }
}
if (!OFFLINE) {
  if (PCGW_ONLY) {
    // Slow fill: one request stream, save after every game, and stop on rate limits.
    for (const c of pendingPcgw) {
      try {
        pcgwCache[c.appId] = await fetchPcgw(c);
      } catch {
        pcgwCache[c.appId] = { status: 'error' };
      }
      pcgwFetched++;
      writeJson(PGW_FILE, pcgwCache);
      if (pcgwFetched % 10 === 0) console.log('  PCGamingWiki', pcgwFetched + '/' + pendingPcgw.length);
      await sleep(PCGW_GAP);
    }
  } else if (!SRL_ONLY) {
    await Promise.all([0, 1, 2, 3].map(() => pcgwWorker()));
  }
  writeJson(PGW_FILE, pcgwCache);
}
const pcgwOk = Object.values(pcgwCache).filter((x) => x.status === 'ok').length;
const pcgwErr = Object.values(pcgwCache).filter((x) => x.status === 'error').length;
console.log('PCGamingWiki: new lookups', pcgwFetched, '; found specs for', pcgwOk, 'of', Object.keys(pcgwCache).length, 'games checked; errors to retry:', pcgwErr, '; still missing:', pendingPcgwTotal - pcgwFetched);
if (PCGW_ONLY) process.exit(0);

// ---------------------------------------------------------------- 3b. System Requirements Lab fallback

// A second reputable source for games that Steam and PCGamingWiki do not list.
// We only use the values shown on the page. Nothing is guessed.
const SRL_FILE = join(CACHE, 'srl.json');
const srlCache = readJson(SRL_FILE, {});
const SRL_SITEMAP_FILE = join(CACHE, 'srl-sitemap.xml');

if (!existsSync(SRL_SITEMAP_FILE)) {
  console.log('Fetching System Requirements Lab sitemap…');
  const res = await fetch('https://www.systemrequirementslab.com/sitemap.xml', {
    headers: { 'User-Agent': 'VaultCatalogBot/1.0 (game spec lookup)' },
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error('SRL sitemap HTTP ' + res.status);
  writeFileSync(SRL_SITEMAP_FILE, await res.text());
}
const srlIndex = new Map();
for (const m of readFileSync(SRL_SITEMAP_FILE, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)) {
  const u = m[1];
  const mm = u.match(/\/cyri\/requirements\/([^/]+)\/(\d+)$/);
  if (!mm) continue;
  const arr = srlIndex.get(mm[1]) || [];
  arr.push({ url: u, id: Number(mm[2]) });
  srlIndex.set(mm[1], arr);
}
for (const arr of srlIndex.values()) arr.sort((a, b) => b.id - a.id);

function nameNorm(s) {
  return decodeEntities(String(s || '').replace(/<[^>]+>/g, ''))
    .replace(/[™®©]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseSrlList(html, h2) {
  const s = html.indexOf('<ul', h2.index + h2[0].length);
  if (s === -1) return null;
  const e = html.indexOf('</ul>', s);
  if (e === -1) return null;
  const items = {};
  for (const m of html.slice(s, e).matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
    const t = stripHtml(m[1]).join(' ').trim();
    const c = t.indexOf(':');
    if (c > 0) items[t.slice(0, c).trim().toUpperCase()] = t.slice(c + 1).trim();
  }
  return Object.keys(items).length ? items : null;
}

function srlReq(items, label) {
  if (!items) return null;
  const cpu = items.CPU;
  const gpu = items['VIDEO CARD'];
  const ram = items.RAM;
  const os = items.OS;
  const storage = items['FREE DISK SPACE'];
  if (!cpu && !gpu && !ram && !os && !storage) return null;
  const lines = [];
  if (os) lines.push('OS: ' + os);
  if (cpu) lines.push('Processor: ' + cpu);
  if (ram) lines.push('Memory: ' + ram);
  if (gpu) lines.push('Graphics: ' + gpu);
  if (storage) lines.push('Storage: ' + storage);
  const extra = [];
  if (items['DIRECTX VERSION']) extra.push('DirectX ' + items['DIRECTX VERSION']);
  if (items['SHADER MODEL VERSION']) extra.push('Shader model ' + items['SHADER MODEL VERSION']);
  if (extra.length) lines.push('Additional Notes: ' + extra.join(' · '));
  const req = buildReq({ lines, os, cpuTxt: cpu, gpuTxt: gpu, ramTxt: ram, stoTxt: storage, notes: extra.join(' · ') || undefined, label, source: 'systemrequirementslab' });
  if (req && items['DEDICATED VIDEO RAM']) {
    const mb = items['DEDICATED VIDEO RAM'].match(/(\d+)\s*MB/i);
    const gb = items['DEDICATED VIDEO RAM'].match(/(\d+(?:\.\d+)?)\s*GB/i);
    if (mb) req.vram = Math.max(1, Math.round(Number(mb[1]) / 1024));
    else if (gb) req.vram = Math.max(1, Math.round(Number(gb[1])));
  }
  return req;
}

async function fetchSrl(game) {
  const realName = actualName(game);
  const urls = srlIndex.get(slugify(realName)) || [];
  const want = nameNorm(realName);
  for (const { url } of urls.slice(0, 3)) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'VaultCatalogBot/1.0 (game spec lookup)' }, signal: AbortSignal.timeout(25000) });
      // On a rate limit, do not save "none": keep it for the next run.
      if (res.status === 429 || res.status === 503) throw new Error('HTTP ' + res.status);
      if (!res.ok) continue;
      const html = await res.text();
      const hs = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)];
      const minH = hs.find((h) => /System Requirements\s*\(Minimum\)/i.test(h[1]));
      if (!minH) continue;
      const titleHtml = (minH[1].match(/<em[^>]*>([\s\S]*?)<\/em>/i) || [])[1] || (html.match(/<title>([\s\S]*?)\s+system requirements/i) || [])[1] || '';
      // Only use a page that names exactly this game. A same-name game on SRL is not proof.
      if (nameNorm(titleHtml) !== want) continue;
      const recH = hs.find((h) => h.index > minH.index && /Recommended Requirements/i.test(h[1]));
      const min = srlReq(parseSrlList(html, minH), 'min');
      const rec = recH ? srlReq(parseSrlList(html, recH), 'rec') : null;
      if (min || rec) return { status: 'ok', url, min, rec };
    } catch {}
  }
  return { status: 'none' };
}

const pendingSrl = candidates.filter((c) => {
  const a = appCache[c.appId];
  if (!a || !a.data) return false;
  if (!needsSpecLookup(a)) return false;
  if (srlCache[c.appId] && srlCache[c.appId].status !== 'error') return false;
  return true;
});
console.log('System Requirements Lab: need', pendingSrl.length, 'lookups' + (OFFLINE ? ' (OFFLINE: skipped)' : ''));
if (OFFLINE && pendingSrl.length) for (const c of pendingSrl) console.log('  OFFLINE cache miss (SRL):', c.appId, c.name);
let srlFetched = 0;
let srlNext = 0;
async function srlWorker() {
  while (srlNext < pendingSrl.length) {
    const c = pendingSrl[srlNext++];
    try {
      srlCache[c.appId] = await fetchSrl(c);
    } catch {
      srlCache[c.appId] = { status: 'error' };
    }
    srlFetched++;
    if (srlFetched % 25 === 0) {
      writeJson(SRL_FILE, srlCache);
      console.log('  SRL', srlFetched + '/' + pendingSrl.length);
    }
    await sleep(350);
  }
}
if (!OFFLINE) {
  await Promise.all([0, 1].map(() => srlWorker()));
  writeJson(SRL_FILE, srlCache);
}
console.log('System Requirements Lab: found specs for', Object.values(srlCache).filter((x) => x.status === 'ok').length, 'of', Object.keys(srlCache).length, 'games checked');
if (SRL_ONLY) process.exit(0);

// ---------------------------------------------------------------- 3c. Community specs

// Only for games where Steam, PCGamingWiki and SRL list no usable CPU or GPU.
// Each value comes from the linked page text; the source URL and quoted text stay in the data.
const COMMUNITY_SPECS = {
  34330: {
    name: 'Total War: SHOGUN 2',
    page: 'Total War Wiki (official developer wiki)',
    url: 'https://wiki.totalwar.com/w/System_Requirements_(TWS2).html',
    min: {
      lines: [
        'OS: XP / Vista / Windows 7',
        'Processor: 2 GHz Intel Dual Core / 2.6 GHz Intel Single Core, or AMD equivalent (with SSE2)',
        'Memory: 2 GB RAM (Vista / Windows 7); 1 GB RAM (XP)',
        'Graphics: 256 MB DirectX 9.0c compatible card (shader model 3)',
        'Storage: 35 GB HD space',
        'Additional Notes: DirectX 9.0c · 1024 x 768 screen resolution · Source: https://wiki.totalwar.com/w/System_Requirements_(TWS2).html (checked 2026-12-19)',
      ],
      os: 'XP / Vista / Windows 7',
      cpuTxt: '2 GHz Intel Dual Core / 2.6 GHz Intel Single Core, or AMD equivalent (with SSE2)',
      gpuTxt: '256 MB DirectX 9.0c compatible card (shader model 3)',
      ramTxt: '2 GB RAM (Vista / Windows 7); 1 GB RAM (XP)',
      stoTxt: '35 GB HD space',
      notes: 'DirectX 9.0c · 1024 x 768 screen resolution · Source: https://wiki.totalwar.com/w/System_Requirements_(TWS2).html (checked 2026-12-19)',
      label: 'min',
      source: 'community',
    },
    rec: {
      lines: [
        'OS: XP / Vista / Windows 7',
        'Processor: 2nd Generation Intel Core i5 (or greater), or AMD equivalent',
        'Memory: 4 GB RAM (Vista / Windows 7); 2 GB RAM (XP)',
        'Graphics: AMD Radeon HD 5000 and 6000 series card or equivalent DirectX 11 compatible card',
        'Storage: 35 GB HD space',
        'Additional Notes: DirectX 9.0c · 1280 x 1024 screen resolution · Source: https://wiki.totalwar.com/w/System_Requirements_(TWS2).html (checked 2026-12-19)',
      ],
      os: 'XP / Vista / Windows 7',
      cpuTxt: '2nd Generation Intel Core i5 (or greater), or AMD equivalent',
      gpuTxt: 'AMD Radeon HD 5000 and 6000 series card or equivalent DirectX 11 compatible card',
      ramTxt: '4 GB RAM (Vista / Windows 7); 2 GB RAM (XP)',
      stoTxt: '35 GB HD space',
      notes: 'DirectX 9.0c · 1280 x 1024 screen resolution · Source: https://wiki.totalwar.com/w/System_Requirements_(TWS2).html (checked 2026-12-19)',
      label: 'rec',
      source: 'community',
    },
  },
  // Steam Community guide by a user (not the developer). The guide's own "Recommended
  // Requirements (1080p60fps on the High Preset)" section is quoted as shown.
  1286830: {
    name: 'STAR WARS: The Old Republic',
    page: 'Steam Community guide "SWTOR Graphics and Performance Explained" by Occam\'s Chainsaw (user guide, not the developer)',
    url: 'https://steamcommunity.com/sharedfiles/filedetails/?id=2301408368',
    rec: {
      lines: [
        'OS: Windows 10 / Windows 11',
        'Processor: Intel Core i5-3570 @ 3.4 GHz or AMD Ryzen 3 1200 @ 3.1 GHz',
        'Memory: 8GB RAM',
        'Graphics: Nvidia GeForce GTX 960 (2GB) or AMD Radeon R9 380 (3GB)',
        'Storage: 50GB available on an SSD',
        'Additional Notes: Steam Community user guide, recommended for 1080p60fps on the High preset (not the developer). Source: https://steamcommunity.com/sharedfiles/filedetails/?id=2301408368 (checked 2026-12-21)',
      ],
      os: 'Windows 10 / Windows 11',
      cpuTxt: 'Intel Core i5-3570 @ 3.4 GHz or AMD Ryzen 3 1200 @ 3.1 GHz',
      gpuTxt: 'Nvidia GeForce GTX 960 (2GB) or AMD Radeon R9 380 (3GB)',
      ramTxt: '8GB RAM',
      stoTxt: '50GB available on an SSD',
      notes: 'Steam Community user guide, recommended for 1080p60fps on the High preset (not the developer). Source: https://steamcommunity.com/sharedfiles/filedetails/?id=2301408368 (checked 2026-12-21)',
      label: 'rec',
      source: 'community',
    },
  },
  // Steam Community guide by a user (not the developer). The guide's own "My Grand Theft Auto IV
  // Recommended Specs" list is quoted as shown (1080p, 40-50fps at highest settings, per the guide).
  12210: {
    name: 'Grand Theft Auto IV: The Complete Edition',
    page: 'Steam Community guide "Why GTA IV runs so badly" by grubite (user guide, not the developer)',
    url: 'https://steamcommunity.com/sharedfiles/filedetails/?id=346058189',
    rec: {
      lines: [
        'Processor: Intel Core i5 2500k @ 3.2Ghz or AMD FX-8350 @4.0Ghz',
        'Memory: 4GB Minimum, 8GB Recomended',
        'Graphics: Nvidia GTX 570 or AMD Radeon 6950',
        'Hard Drive: 16GB of Hard Disc Space',
        'Additional Notes: Steam Community user guide, the author\'s own recommended list for 1080p at 40-50fps (not the developer). Source: https://steamcommunity.com/sharedfiles/filedetails/?id=346058189 (checked 2026-12-21)',
      ],
      cpuTxt: 'Intel Core i5 2500k @ 3.2Ghz or AMD FX-8350 @4.0Ghz',
      gpuTxt: 'Nvidia GTX 570 or AMD Radeon 6950',
      ramTxt: '8GB Recomended',
      stoTxt: '16GB of Hard Disc Space',
      notes: 'Steam Community user guide, the author\'s own recommended list for 1080p at 40-50fps (not the developer). Source: https://steamcommunity.com/sharedfiles/filedetails/?id=346058189 (checked 2026-12-21)',
      label: 'rec',
      source: 'community',
    },
  },
};
const communityCache = {};
for (const [id, spec] of Object.entries(COMMUNITY_SPECS)) {
  const min = spec.min ? buildReq(spec.min) : null;
  const rec = spec.rec ? buildReq(spec.rec) : null;
  communityCache[id] = { status: 'ok', page: spec.url, min, rec };
}

// Community pages fetched by new/scripts/fetch-community.mjs (PCGameBenchmark).
// Only the stated table values from the game's own page are used. The note keeps the URL and check date.
const COMMUNITY_FILE = join(CACHE, 'community.json');
const communityData = readJson(COMMUNITY_FILE, {});
function communityReq(slot, f, url, checked) {
  if (!f) return null;
  const os = cleanValue(f.os);
  const cpuTxt = cleanValue(f.cpu);
  const gpuTxt = cleanValue(f.gpu);
  const ramTxt = cleanValue(f.ram);
  const stoTxt = cleanValue(f.storage);
  if (!os && !cpuTxt && !gpuTxt && !ramTxt && !stoTxt) return null;
  const notes = 'PCGameBenchmark ' + (slot === 'min' ? 'minimum' : 'recommended') + ' specs (community website, not the developer). Source: ' + url + ' (checked ' + (checked || '') + ')';
  const lines = [];
  if (os) lines.push('OS: ' + os);
  if (cpuTxt) lines.push('Processor: ' + cpuTxt);
  if (ramTxt) lines.push('Memory: ' + ramTxt);
  if (gpuTxt) lines.push('Graphics: ' + gpuTxt);
  if (stoTxt) lines.push('Storage: ' + stoTxt);
  lines.push('Additional Notes: ' + notes);
  return buildReq({ lines, os, cpuTxt, gpuTxt, ramTxt, stoTxt, notes, label: slot, source: 'community' });
}
for (const [id, entry] of Object.entries(communityData)) {
  if (!entry || entry.status !== 'ok' || !entry.url) continue;
  const min = communityReq('min', entry.min, entry.url, entry.checked);
  const rec = communityReq('rec', entry.rec, entry.url, entry.checked);
  if (!min && !rec) continue;
  // A hand-checked entry (COMMUNITY_SPECS) wins over the bulk page cache.
  if (communityCache[id]) {
    communityCache[id] = { status: 'ok', page: entry.url, min: communityCache[id].min || min, rec: communityCache[id].rec || rec };
  } else {
    communityCache[id] = { status: 'ok', page: entry.url, min, rec };
  }
}

// ---------------------------------------------------------------- 4. build games.json

const STORE_FILE = join(CACHE, 'stores.json');
const storeCache = readJson(STORE_FILE, {});

const MAX_GAMES = Number(process.env.MAX_GAMES || 10000);
const games = [];
const seenApp = new Set();
const seenSlug = new Set();

for (const c of candidates) {
  // Removed games do not come back and do not use a place in the MAX_GAMES cap.
  if (EXCLUDED.has(Number(c.appId))) continue;
  // The catalog keeps the MAX_GAMES most popular games.
  if (games.length >= MAX_GAMES) break;
  const entry = appCache[c.appId];
  if (!entry || !entry.data) continue;
  const x = entry.data;
  if (x.type !== 'game') continue;
  if (x.release_date && x.release_date.coming_soon) continue;
  if (seenApp.has(x.steam_appid)) continue;
  const genres = (x.genres || []).map((g) => g.description).filter((g) => !NOISE_GENRES.has(g.toLowerCase()));
  const screens = (x.screenshots || []).slice(0, 6).map((s) => s.path_full || s.path_thumbnail);
  // A few store pages have no screenshots. Show the store header image instead of an empty card.
  if (!screens.length && x.header_image) screens.push(x.header_image);
  const req = x.pc_requirements && typeof x.pc_requirements === 'object' ? x.pc_requirements : {};
  const steamMin = parseReq(req.minimum, { label: 'min', source: 'steam' });
  let steamRec = parseReq(req.recommended, { label: 'rec', source: 'steam' });
  // Old Steam blocks sometimes put a "Recommended:" section inside the minimum text.
  if (!steamRec) steamRec = parseReq(req.minimum, { label: 'rec', source: 'steam', requireMarker: true });
  const pcgw = pcgwCache[c.appId];
  const wiki = pcgw && pcgw.status === 'ok' ? pcgw : null;
  const srlEntry = srlCache[c.appId];
  const srl = srlEntry && srlEntry.status === 'ok' ? srlEntry : null;
  const commEntry = communityCache[c.appId];
  const community = commEntry && commEntry.status === 'ok' ? commEntry : null;

  // Spec order: Steam store -> PCGamingWiki -> System Requirements Lab -> community.
  // Fields merge one by one when an earlier source has no CPU/GPU score. Missing stays missing.
  const mergedMin = mergeSpec('min', steamMin, wiki, srl, community);
  const mergedRec = mergeSpec('rec', steamRec, wiki, srl, community);
  const officialMin = mergedMin.req;
  const officialRec = mergedRec.req;
  const minSource = mergedMin.source;
  const recSource = mergedRec.source;
  const linked = storeCache[c.appId] || {};
  const storeLinks = {};
  for (const k of ['epic', 'gog', 'microsoft', 'itch']) {
    if (!linked[k]) continue;
    // itch.io has many fan re-uploads with the same title. Keep the link only when the page
    // belongs to the game's own developer or publisher, not a random creator name.
    if (k === 'itch') {
      let host = '';
      try {
        host = new URL(linked[k]).hostname.split('.')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
      } catch {}
      const names = [...(x.developers || []), ...(x.publishers || [])].map((n) => String(n).toLowerCase().replace(/[^a-z0-9]/g, ''));
      const ownPage = host.length >= 4 && names.some((n) => n.length >= 4 && (n === host || host.startsWith(n) || n.startsWith(host)));
      if (!ownPage) continue;
    }
    storeLinks[k] = linked[k];
  }

  // Keep the old collision slugs, but never leave the URL slug empty.
  // A name with no Latin letters or digits gets a stable slug from the appId.
  let slug = slugify(x.name);
  const baseSlug = slug;
  while (seenSlug.has(slug)) slug += '-' + x.steam_appid;
  if (!slug) slug = 'game-' + x.steam_appid;
  // Later games with a name that also slugifies to empty must keep their old "-appId" slugs.
  if (baseSlug === '') seenSlug.add('');

  const game = {
    appId: x.steam_appid,
    name: x.name,
    slug,
    rank: rankOf.get(x.steam_appid) ?? candidates.length + 1,
    shortDescription: decodeEntities((x.short_description || '').replace(/<[^>]+>/g, '')).trim(),
    about: decodeEntities((x.about_the_game || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 900),
    headerImage: x.header_image,
    capsuleImage: x.capsule_image || x.header_image,
    screenshots: screens,
    genres,
    releaseDate: x.release_date && x.release_date.date ? x.release_date.date : '',
    releaseYear: (() => {
      const m = ((x.release_date && x.release_date.date) || '').match(/(19|20)\d{2}/);
      return m ? Number(m[0]) : undefined;
    })(),
    developers: x.developers || [],
    publishers: x.publishers || [],
    metacritic: x.metacritic ? x.metacritic.score : undefined,
    isFree: !!x.is_free,
    price: x.is_free ? 'Free' : (x.price_overview && x.price_overview.final_formatted) || undefined,
    controllerSupport: x.controller_support || undefined,
    storeUrl: 'https://store.steampowered.com/app/' + x.steam_appid + '/',
    specSource: { min: minSource, rec: recSource },
    officialMin,
    officialRec,
    storeLinks: Object.keys(storeLinks).length ? storeLinks : undefined,
  };
  seenApp.add(x.steam_appid);
  seenSlug.add(slug);
  games.push(game);
}
games.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));

const noMin = games.filter((g) => !g.officialMin).length;
const noRec = games.filter((g) => !g.officialRec).length;
const fromWiki = games.filter((g) => g.specSource.min === 'pcgamingwiki' || g.specSource.rec === 'pcgamingwiki').length;
const fromCommunity = games.filter((g) => g.specSource.min === 'community' || g.specSource.rec === 'community').length;
const fromSrl = games.filter((g) => g.specSource.min === 'systemrequirementslab' || g.specSource.rec === 'systemrequirementslab').length;
console.log('\nBuilt games:', games.length, '(cap ' + MAX_GAMES + ') | from PCGamingWiki:', fromWiki, '| from SRL:', fromSrl, '| from community:', fromCommunity, '| no min:', noMin, '| no rec:', noRec);
console.log('Hardware lines that used a rough fallback score:', unmatched.size);

// Keep the old file when a partial run produced far fewer games than before.
if (games.length < Math.min(OLD_GAMES.length, 100) && !process.env.FORCE) {
  console.log(`Kept old games.json: built ${games.length}, old file has ${OLD_GAMES.length}. Run with FORCE=1 to overwrite.`);
} else {
  writeFileSync(p('src/data/games.json'), JSON.stringify(games, null, 1));
  writeFileSync(p('src/data/unmatched.txt'), [...unmatched].sort().join('\n') + '\n');
  console.log('Wrote src/data/games.json and src/data/unmatched.txt');
}
