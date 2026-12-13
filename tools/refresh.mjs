#!/usr/bin/env node
/**
 * refresh.mjs — snapshot Wahapedia wh40k11ed -> data/rules.json (Campagne40k shape).
 * Pattern copied from Ap40k: allowlisted URLs only, no CORS/browser fetch.
 * Factions: Space Marines (SM), Tyranids (TYR), Imperial Knights (QI).
 *
 * Usage:
 *   node tools/refresh.mjs
 *   node tools/refresh.mjs --selftest
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const AI = require('../src/ai.js');

const BASE_URL = 'https://wahapedia.ru/wh40k11ed/';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Filtre projet : on ne garde que les 19 fiches Flame Bearers (noms proxy
 * du chapitre) côté SM, plus toutes les fiches Tyranides et Impérial Knights.
 * Les autres fiches Space Marines du catalogue Wahapedia restent hors liste.
 */
const PROJECT_SM = {
  '000000218': "Shadriel (proxy Azrael, Maître de Chapitre / porteur de la Flamme Blanche)",
  '000002682': "Le Lion (proxy Lion El'Jonson)",
  '000000225': 'Arakiel (proxy Asmodai)',
  '000000135': 'Morthan (proxy Capitaine en armure Terminator)',
  '000000219': 'Michaël (proxy Belial, Maître du Dreadwing)',
  '000000060': 'Sorath (proxy Apothicaire Biologis)',
  '000002773': 'Apothicaire',
  '000001172': 'Capitaine Gravis',
  '000001174': 'Chapelain',
  '000002707': 'Judiciar',
  '000001606': "Intercessors d'assaut",
  '000004231': 'Eradicators (bolters lourds)',
  '000004249': 'Eradicators (fusils à fusion)',
  '000000231': 'Deathwing Knights',
  '000003698': 'Compagnons du Cercle Intérieur',
  '000002717': 'Dreadnought Redemptor',
  '000000071': 'Vétérans Bladeguard',
  '000001165': 'Bladeguard Ancient'
};

/** IA tyranide : profil calculé par src/ai.js (aucun id de datasheet en dur). */
function aiForSheet(sheet) {
  const pid = AI.profileFor(sheet);
  const prof = AI.PROFILES[pid];
  return {
    id: 'tyr-' + pid.toLowerCase(),
    name: prof.name,
    priority: [prof.desc, 'Profil : ' + pid],
    notes: 'Profil comportemental déduit des mots-clés Wahapedia (niveau Normal).'
  };
}
const BASE = new URL('https://wahapedia.ru/wh40k11ed/');
const MAX_BYTES = 16 * 1024 * 1024;
const TERMS_CHECKED_AT = '2026-11-26';
const TARGET_FACTIONS = new Set(['SM', 'TYR', 'QI']);

const ALLOWED_FILES = new Set([
  'Last_update.csv',
  'Source.csv',
  'Datasheets.csv',
  'Datasheets_models.csv',
  'Datasheets_wargear.csv',
  'Datasheets_abilities.csv',
  'Datasheets_keywords.csv',
  'Datasheets_options.csv',
  'Datasheets_models_cost.csv',
  'Datasheets_unit_composition.csv',
  'Datasheets_leader.csv',
  'Stratagems.csv',
  'Detachments.csv',
  'Detachment_abilities.csv',
  'Enhancements.csv',
  'Abilities.csv',
  'Factions.csv',
]);

function allowedNameFromUrl(input, base = BASE) {
  let u;
  try { u = new URL(input, base); } catch { throw new Error(`URL invalide: ${input}`); }
  if (u.protocol !== 'https:') throw new Error(`Protocole refusé: ${u.protocol}`);
  if (u.hostname.toLowerCase() !== 'wahapedia.ru') throw new Error(`Hôte refusé: ${u.hostname}`);
  if (u.port) throw new Error(`Port refusé: ${u.port}`);
  if (u.username || u.password) throw new Error('Userinfo refusé');
  if (u.search || u.hash) throw new Error('Query/fragment refusés');
  const prefix = BASE.pathname;
  if (!u.pathname.startsWith(prefix)) throw new Error(`Chemin refusé: ${u.pathname}`);
  const name = u.pathname.slice(prefix.length);
  if (!ALLOWED_FILES.has(name)) throw new Error(`Fichier hors allowlist: ${name}`);
  return name;
}

async function fetchCsv(name) {
  allowedNameFromUrl(name);
  let url = new URL(name, BASE).toString();
  for (let hop = 0; hop <= 3; hop += 1) {
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(45_000), headers: { Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.1' } });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location');
      if (!location) throw new Error(`Redirection sans Location pour ${name}`);
      allowedNameFromUrl(location, new URL(url));
      url = new URL(location, url).toString();
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} pour ${name}`);
    const chunks = [];
    let total = 0;
    if (res.body) {
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BYTES) { await reader.cancel(); throw new Error(`${name} dépasse ${MAX_BYTES} octets`); }
        chunks.push(Buffer.from(value));
      }
    }
    return { name, bytes: Buffer.concat(chunks), text: Buffer.concat(chunks).toString('utf8') };
  }
  throw new Error(`Trop de redirections pour ${name}`);
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i += 1; } else { quoted = false; } }
      else field += ch;
      continue;
    }
    // Wahapedia CSV quirk: quotes only open a quoted field at position 0
    if (ch === '"' && field.length === 0) { quoted = true; continue; }
    if (ch === '|') { row.push(field); field = ''; continue; }
    if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((c) => c !== '')) rows.push(row);
      row = [];
      continue;
    }
    field += ch;
  }
  if (field.length > 0 || row.length > 0) { row.push(field); if (row.some((c) => c !== '')) rows.push(row); }
  return rows;
}

function toRecords(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const rows = parseCsv(clean);
  if (rows.length === 0) return [];
  const columns = rows[0].map((c) => c.replace(/^\uFEFF/, '')).filter((c) => c !== '');
  return rows.slice(1).map((r) => { const obj = {}; columns.forEach((c, i) => { obj[c] = r[i] ?? ''; }); return obj; });
}

function htmlToText(html) {
  return String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/li>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/(p|div|ul|ol|h[1-6])>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') { const out = {}; Object.keys(value).sort().forEach((k) => { out[k] = canonical(value[k]); }); return out; }
  return value;
}
function sha256Json(value) { return createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex'); }
function uniqueBy(items, keyFn) { const seen = new Set(); return items.filter((item) => { const key = keyFn(item); if (seen.has(key)) return false; seen.add(key); return true; }); }

function normType(t) {
  const s = String(t || '').toLowerCase();
  if (s.includes('melee')) return 'Melee';
  return 'Ranged';
}
function normSkill(v) { const s = String(v || '').trim(); if (!s || s === '-') return '-'; return s.includes('+') ? s : (s + '+'); }
function normAP(v) { const s = String(v ?? '').trim(); if (!s || s === '-' || s === '–') return '0'; return s; }
function normInv(v) {
  const s = String(v || '').trim();
  if (!s || s === '-') return null;
  return s.includes('+') ? s : (s + '+');
}

const WEAPON_KEYWORDS = ["ASSAULT","LETHAL HITS","DEVASTATING WOUNDS","SUSTAINED HITS","TWIN-LINKED","TORRENT","BLAST","PISTOL","HEAVY","RAPID FIRE","MELTA","INDIRECT FIRE","PRECISION","CLOSE-QUARTERS","HAZARDOUS","EXTRA ATTACKS","FEEL NO PAIN","FEWER ATTACKS","LANCE","PSYCHIC","ANTI","DEADLY DEMISE","FIGHTS FIRST","SUPERCHARGE"];

function extractWeaponKeywords(r) {
  const hay = (String(r.name || '') + ' ' + String(r.description || '')).toUpperCase();
  const found = [];
  for (const k of WEAPON_KEYWORDS) {
    const esc = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp('(^|[^A-Z])' + esc + '([^A-Z]|$)');
    if (re.test(hay) && found.indexOf(k.toLowerCase()) === -1) found.push(k.toLowerCase());
  }
  return found;
}

function mapWeapon(r) {
  const type = normType(r.type);
  return {
    id: String(r.line || r.name || ''),
    name: r.name || '',
    type,
    range: type === 'Ranged' ? (r.range || null) : null,
    A: String(r.A || '1'),
    WS: type === 'Melee' ? normSkill(r.BS_WS) : undefined,
    BS: type === 'Ranged' ? normSkill(r.BS_WS) : undefined,
    S: String(r.S || '4'),
    AP: normAP(r.AP),
    D: String(r.D || '1'),
    keywords: extractWeaponKeywords(r)
  };
}

function buildRules(files, missionsDoc) {
  const rec = (name) => toRecords(files.get(name).text);
  const factionName = new Map(rec('Factions.csv').map((f) => [f.faction_id, f.name]));
  const TYR_FACTION = 'TYR';

  const mapBy = (rows, key) => {
    const m = new Map();
    for (const r of rows) { const k = r[key]; if (!m.has(k)) m.set(k, []); m.get(k).push(r); }
    return m;
  };

  // ---- datasheets ----
  const datasheetsRaw = rec('Datasheets.csv')
    .filter((r) => TARGET_FACTIONS.has(r.faction_id) && String(r.virtual || '').toLowerCase() !== 'true')
    .filter((r) => r.faction_id !== 'SM' || Object.prototype.hasOwnProperty.call(PROJECT_SM, r.id));

  const costsBySheet = mapBy(rec('Datasheets_models_cost.csv'), 'datasheet_id');
  const modelsBySheet = mapBy(rec('Datasheets_models.csv'), 'datasheet_id');
  const weaponsBySheet = mapBy(rec('Datasheets_wargear.csv'), 'datasheet_id');
  const abilitiesBySheet = mapBy(rec('Datasheets_abilities.csv'), 'datasheet_id');
  const keywordsBySheet = mapBy(rec('Datasheets_keywords.csv'), 'datasheet_id');
  const compBySheet = mapBy(rec('Datasheets_unit_composition.csv'), 'datasheet_id');
  const optionsBySheet = mapBy(rec('Datasheets_options.csv'), 'datasheet_id');
  const allAbilities = mapBy(rec('Abilities.csv'), 'id');

  const abilitiesMap = new Map();
  for (const [k, v] of allAbilities) abilitiesMap.set(k, v[0]);

  function sheetAbilities(id) {
    const out = [];
    for (const a of (abilitiesBySheet.get(id) || [])) {
      const src = abilitiesMap.get(a.ability_id) || a;
      const name = a.name || (src && src.name) || a.ability_id || '';
      const text = htmlToText(a.description || a.ability_text || (src && src.description) || a.text || '');
      out.push({ id: a.ability_id || a.id || '', name, text, phase: a.phase || (src && src.phase) || 'all' });
    }
    return uniqueBy(out, (x) => x.name + '|' + x.text);
  }

  const datasheets = datasheetsRaw.map((r) => {
    const costs = uniqueBy((costsBySheet.get(r.id) || []).map((c) => ({
      models: String(c.description || c.models || ''),
      cost: Number(c.cost)
    })).filter((c) => Number.isFinite(c.cost))
      .filter((c) => c.models.trim() !== '')
      .filter((c) => !/^YOUR\b/i.test(c.models))
      .filter((c) => !/^WARGEAR OPTIONS\b/i.test(c.models))
      .filter((c) => !/^PER\b/i.test(c.models.trim())), // surcoûts d'armement, pas option de taille d'unité
      (c) => c.models.trim().replace(/\s+/g, ' ').toLowerCase() + '|' + c.cost);
    const points = costs.length ? costs[0].cost : 0;
    const models = (modelsBySheet.get(r.id) || []).map((m) => ({
      name: m.name, M: m.M, T: m.T, SV: m.Sv || m.SV || '5+', W: m.W, LD: m.Ld || m.LD || '7+', OC: m.OC, INV: normInv(m.inv_sv || m.Inv || m.INV || m.inv) || null
    }));
    const weapons = uniqueBy((weaponsBySheet.get(r.id) || []).map(mapWeapon), (w) => w.name + '|' + w.type + '|' + w.range + '|' + w.A + '|' + w.S + '|' + w.AP + '|' + w.D);
    const keywords = uniqueBy((keywordsBySheet.get(r.id) || []).map((k) => k.keyword || k.name || '').filter(Boolean), (k) => k);
    const composition = (compBySheet.get(r.id) || []).map((c) => c.description || c.name || '').join(' ');
    const sheet = {
      id: r.id,
      name: r.faction_id === 'SM' ? (PROJECT_SM[r.id] || r.name) : r.name,
      faction: r.faction_id,
      factionName: factionName.get(r.faction_id) || r.faction_id,
      role: String(r.role || '').includes('Character') ? 'Character' : (String(r.role || '').toLowerCase().includes('battleline') ? 'Battleline' : 'Other'),
      roleLabel: r.role || '',
      points,
      costOptions: costs.length ? costs : [{ models: composition || '', cost: points }],
      models: models.length ? models : [{ name: r.name, M: '6"', T: 4, SV: '5+', W: 1, LD: '7+', OC: 1, INV: null }],
      weapons: weapons.length ? weapons : [{ id: 'unarmed', name: 'Unarmed', type: 'Melee', range: null, A: '1', WS: '5+', S: '3', AP: '0', D: '1', keywords: [] }],
      weaponOptions: [],
      optionsRaw: (optionsBySheet.get(r.id) || []).map((o) => ({ text: htmlToText(o.description || o.name || ''), type: o.type || '' })).filter((o) => o.text),
      abilities: sheetAbilities(r.id),
      keywords,
      composition,
      ai: null,
      sourceUrl: r.link || ''
    };
    if (r.faction_id === TYR_FACTION) sheet.ai = aiForSheet(sheet);
    return sheet;
  }).sort((a, b) => a.faction.localeCompare(b.faction) || a.name.localeCompare(b.name));

  // ---- detachments ----
  const detRows = rec('Detachments.csv').filter((d) => TARGET_FACTIONS.has(d.faction_id));
  const detAbilities = mapBy(rec('Detachment_abilities.csv'), 'detachment_id');
  const enhancementsByDet = mapBy(rec('Enhancements.csv'), 'detachment_id');
  const stratagemsByDet = mapBy(rec('Stratagems.csv'), 'detachment_id');

  const detachments = detRows.map((d) => {
    const id = d.id || d.detachment_id;
    const rules = (detAbilities.get(id) || []).map((a) => ({ name: a.name || '', text: htmlToText(a.description || a.text || '') })).filter((x) => x.name);
    const enhancements = (enhancementsByDet.get(id) || []).map((e) => ({
      id: e.id || e.enhancement_id || '',
      name: e.name || '',
      cost: Number(e.cost) || 0,
      eligible: [],
      effect: htmlToText(e.description || e.text || '')
    })).filter((e) => e.name);
    const stratagems = (stratagemsByDet.get(id) || []).map((st) => ({
      id: st.id || st.stratagem_id || '',
      name: st.name || '',
      cp: Number(st.cp_cost || st.cp || st.CP || 1) || 1,
      phase: st.phase || '',
      when: htmlToText(st.when || st.description || ''),
      target: htmlToText(st.target || ''),
      effect: htmlToText(st.effect || st.description || st.when || '')
    })).filter((s) => s.name);
    const dpRaw = String(d.dp || '').trim();
    const dpNumber = dpRaw === '' ? null : Number(dpRaw);
    return {
      id, name: d.name, faction: d.faction_id,
      factionName: factionName.get(d.faction_id) || d.faction_id,
      // 11e Detachment Points. Boarding Actions can have no DP in the
      // regular matched-play CSV; keep null rather than inventing a cost.
      dp: Number.isFinite(dpNumber) ? dpNumber : null,
      type: d.type || '',
      forceDisposition: d.force_disposition || '',
      rules, enhancements, stratagems
    };
  }).sort((a, b) => a.faction.localeCompare(b.faction) || a.name.localeCompare(b.name));

  const generatedAt = new Date(0).toISOString();
  const sourceVersion = rec('Last_update.csv')[0] ? Object.values(rec('Last_update.csv')[0])[0] : 'unknown';
  const meta = {
    app: 'FLAME BEARERS — HIVE MIND',
    edition: 'Warhammer 40,000 11e',
    source: BASE_URL,
    sourceVersion,
    lastUpdateSource: sourceVersion,
    sourceHash: '',
    license: 'Wahapedia snapshot; see PROVENANCE. Offline.',
    attribution: 'Données Wahapedia (wh40k11ed). Règles officielles 11e. Flame Bearers = proxys du chapitre.',
    generatedAt,
    hashSha256: '',
    countedFiles: files.size,
    factions: ['SM', 'TYR', 'QI']
  };

  const rules = {
    meta,
    sourceHashes: Object.fromEntries([...files.values()].map((f) => [f.name, { sha256: f.sha256, bytes: f.bytes.length }])),
    campaign: (missionsDoc && missionsDoc.campaign) || null,
    missions: (missionsDoc && missionsDoc.missions) || [],
    detachments,
    datasheets
  };
  rules.meta.hashSha256 = sha256Json({ detachments: rules.detachments, datasheets: rules.datasheets });
  return rules;
}

function extractLeaderAttachments(files, rules) {
  const datasheets = (rules && rules.datasheets) || [];
  const ids = new Set(datasheets.map((d) => String(d.id)));
  // 11e : Leader ET Support s'attachent à un garde du corps (Datasheets_leader.csv).
  const leaderCapable = new Set(datasheets.filter((d) => (d.abilities || []).some((a) => a.name === 'Leader' || a.name === 'Support')).map((d) => String(d.id)));
  const source = files && files.get ? (files.get('Datasheets_leader.csv') || {}) : {};
  const rows = source.text ? toRecords(source.text) : [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const leaderId = String(row.leader_id || '').trim();
    const attachedId = String(row.attached_id || '').trim();
    if (!leaderId || !attachedId || !ids.has(leaderId) || !ids.has(attachedId)) continue;
    if (!leaderCapable.has(leaderId)) continue; // Leader ou Support uniquement
    const key = leaderId + '->' + attachedId;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ leaderId, attachedId });
  }
  return out;
}

async function rebindOverrides(rules, overridesPath, leaders) {
  let cur = { version: 1, sourceHash: '', sourceVersion: '', leaders: [], options: {}, points: {}, capLimits: {} };
  try { cur = JSON.parse(await readFile(overridesPath, 'utf8')); } catch {}
  const next = { ...cur, sourceHash: rules.meta.hashSha256, sourceVersion: rules.meta.sourceVersion };
  if (leaders !== undefined) next.leaders = leaders;
  await writeFile(overridesPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
}

async function main() {
  const selftest = process.argv.includes('--selftest');
  if (selftest) {
    const sample = 'id|name|faction_id\n0001|Test|SM\n';
    const recs = toRecords(sample);
    if (recs.length !== 1 || recs[0].faction_id !== 'SM') throw new Error('parseCsv/toRecords failed');
    if (allowedNameFromUrl('Datasheets.csv') !== 'Datasheets.csv') throw new Error('allowlist failed');
    if (allowedNameFromUrl('Datasheets_leader.csv') !== 'Datasheets_leader.csv') throw new Error('leader allowlist failed');
    let bad = false; try { allowedNameFromUrl('https://evil.example.com/Datasheets.csv'); } catch { bad = true; }
    if (!bad) throw new Error('allowlist should reject external host');
    const leaderSampleFiles = new Map([['Datasheets_leader.csv', { text: 'leader_id|attached_id\n0001|0002\n0003|0004\n0001|0002\n' }]]);
    const leaderSampleRules = { datasheets: [
      { id: '0001', abilities: [{ name: 'Leader' }] }, { id: '0002', abilities: [] },
      { id: '0003', abilities: [{ name: 'Support' }] }, { id: '0004', abilities: [] }
    ] };
    const sampleLeaders = extractLeaderAttachments(leaderSampleFiles, leaderSampleRules);
    if (sampleLeaders.length !== 2 || !sampleLeaders.some((m) => m.leaderId === '0001' && m.attachedId === '0002') || !sampleLeaders.some((m) => m.leaderId === '0003' && m.attachedId === '0004')) throw new Error('LEADER+SUPPORT extraction failed');
    const missionsDoc = JSON.parse(await readFile(path.join(ROOT, 'data', 'missions.json'), 'utf8'));
    if (!Array.isArray(missionsDoc.missions) || missionsDoc.missions.length !== 6) throw new Error('missions.json: 6 missions attendues');
    if (AI.profileFor({ name: 'Hormagaunts', role: 'Battleline', keywords: ['Tyranids', 'Infantry'], weapons: [{ type: 'Melee' }] }) !== 'HORMAGAUNT') throw new Error('AI.profileFor(Hormagaunts) != HORMAGAUNT');
    if (AI.profileFor({ name: 'The Swarmlord', role: 'Character', keywords: ['Monster'], weapons: [{ type: 'Melee' }] }) !== 'SWARMLORD') throw new Error('AI.profileFor(Swarmlord) != SWARMLORD');
    if (AI.planHive({ units: [], objectives: [], difficulty: 'normal' }).planName !== 'Progression générale') throw new Error('AI.planHive empty world failed');
    const kwTest = extractWeaponKeywords({ name: 'X', description: 'ASSAULT, LETHAL HITS, Devastating Wounds, Torrent' });
    if (kwTest.indexOf('assault') === -1 || kwTest.indexOf('lethal hits') === -1 || kwTest.indexOf('devastating wounds') === -1 || kwTest.indexOf('torrent') === -1) throw new Error('extractWeaponKeywords failed: ' + JSON.stringify(kwTest));
    console.log('refresh --selftest: OK');
    return;
  }

  await mkdir(path.join(ROOT, 'data'), { recursive: true });
  const missionsDoc = JSON.parse(await readFile(path.join(ROOT, 'data', 'missions.json'), 'utf8'));
  if (!Array.isArray(missionsDoc.missions) || missionsDoc.missions.length < 6) throw new Error('data/missions.json: 6 missions attendues');

  const files = new Map();
  for (const name of [...ALLOWED_FILES].sort()) {
    const f = await fetchCsv(name);
    files.set(name, { name, bytes: f.bytes, text: f.text, sha256: createHash('sha256').update(f.bytes).digest('hex') });
    console.log('ok ' + name + ' (' + f.bytes.length + ' bytes)');
  }
  const rules = buildRules(files, missionsDoc);
  await writeFile(path.join(ROOT, 'data', 'rules.json'), JSON.stringify(rules, null, 2) + '\n', 'utf8');
  await rebindOverrides(rules, path.join(ROOT, 'data', 'overrides.json'), extractLeaderAttachments(files, rules));
  console.log('rules.json: ' + rules.datasheets.length + ' datasheets, ' + rules.detachments.length + ' detachments, factions=' + rules.meta.factions.join(','));
}

main().catch((err) => { console.error('refresh: ' + (err.stack || err)); process.exitCode = 1; });
