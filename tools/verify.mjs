#!/usr/bin/env node
/**
 * verify.mjs — integrity, security and determinism gates for FFHM.
 * Exits non-zero on failure.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];
let checks = 0;

function ok(name, condition, detail = '') {
  checks += 1;
  if (!condition) failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
}

function sha256(value) {
  return createHash('sha256').update(typeof value === 'string' ? value : Buffer.from(value)).digest('hex');
}

function cspHash(value) {
  return createHash('sha256').update(value, 'utf8').digest('base64');
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    Object.keys(value).sort().forEach((k) => { out[k] = canonical(value[k]); });
    return out;
  }
  return value;
}

function payloadHash(doc) {
  return sha256(JSON.stringify(canonical({ detachments: doc.detachments, datasheets: doc.datasheets })));
}

async function main() {
  const read = (p) => readFile(path.join(ROOT, p));
  const readText = async (p) => (await read(p)).toString('utf8');

  const required = [
    'index.html', 'data/rules.json', 'data/overrides.json',
    'manifest.webmanifest', 'sw.js', 'icons/icon-192.png', 'icons/icon-512.png',
    'src/template.html', 'src/styles.css', 'src/engine.js', 'src/app.js',
    'tools/build.mjs', 'tools/refresh.mjs', 'tools/verify.mjs',
    'README.md'
  ];
  for (const file of required) {
    let present = true;
    try { await read(file); } catch { present = false; }
    ok(`fichier ${file}`, present);
  }
  if (failures.length) throw new Error('fichiers requis manquants');

  const rules = JSON.parse(await readText('data/rules.json'));
  const overrides = JSON.parse(await readText('data/overrides.json'));
  const html = await readText('index.html');
  const sw = await readText('sw.js');
  const manifestRaw = await readText('manifest.webmanifest');
  const manifest = JSON.parse(manifestRaw);
  const checkedInIcon192 = await read('icons/icon-192.png');
  const checkedInIcon512 = await read('icons/icon-512.png');
  const template = await readText('src/template.html');
  const styles = await readText('src/styles.css');
  const engine = await readText('src/engine.js');
  const app = await readText('src/app.js');
  const ai = await readText('src/ai.js');
  const campaign = await readText('src/campaign.js');
  const appCode = `${engine}
${await readText('src/terrain.js')}
${ai}
${campaign}
${app}`;

  // rules
  ok('meta.hashSha256 format', /^[0-9a-f]{64}$/.test(rules.meta.hashSha256));
  ok('payload hash match', payloadHash(rules) === rules.meta.hashSha256,
    `${payloadHash(rules)} != ${rules.meta.hashSha256}`);
  ok('cost options unique without per add-ons', (rules.datasheets || []).every((ds) => {
    const seen = new Set();
    return (ds.costOptions || []).every((option) => {
      const models = String(option.models || '').trim();
      if (/^PER\b/i.test(models)) return false;
      const key = models.replace(/\s+/g, ' ').toLowerCase() + '|' + Number(option.cost);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }));
  ok('selectable datasheets have a positive unit cost', (rules.datasheets || []).filter((d) => d.faction === 'SM' || d.faction === 'TYR' || d.id === '000000856').every((ds) => (ds.costOptions || []).some((o) => Number(o.cost) > 0)));
  ok('app cost lookup uses costOptions (not legacy ds.costs)', app.includes('ds.costOptions') && app.includes('enhancementPoints('));
  ok('AI profiles define finite holdWeight', ai.includes('holdWeight:') && !ai.includes('prof.holdWeight +'));
  ok('AI decide resolves string profile ids (app aiWorld path)', (() => {
    try {
      const A = require(path.join(ROOT, 'src', 'ai.js'));
      const d = A.decide({
        unit: { id: 't', x: 0, y: 15, side: 'TYR' }, profile: 'GUN', move: 6,
        canShoot: false, canCharge: true,
        enemies: [{ id: 'e', x: 36, y: 15, hasLoS: true, inRange: false, dist: 36, wounds: 10, value: 5 }],
        objectives: [{ id: 'o', x: 22, y: 15, holder: 'TYR', dist: 22 }],
        rand: () => 0.99, difficulty: 'normal'
      });
      return d.profile === 'GUN' && d.kind === 'advance' && isFinite(d.score);
    } catch { return false; }
  })());
  ok('hive plan allocates forces across objectives (no passive units)', (() => {
    try {
      const A = require(path.join(ROOT, 'src', 'ai.js'));
      const plan = A.planHive({
        difficulty: 'normal', round: 1, roundsTotal: 5,
        units: [
          { id: 't1', side: 'TYR', profile: 'TERMAGANT', x: 10, y: 5 },
          { id: 'h1', side: 'TYR', profile: 'HORMAGAUNT', x: 12, y: 5 },
          { id: 'h2', side: 'TYR', profile: 'HORMAGAUNT', x: 30, y: 5 }
        ],
        objectives: [
          { id: 'o1', name: 'Arriere', x: 10, y: 8, holder: 'TYR', smNear: 0, tyrNear: 1, smNearest: 20, accessible: true },
          { id: 'o2', name: 'Centre', x: 22, y: 15, holder: null, smNear: 0, tyrNear: 0, smNearest: 9, accessible: true },
          { id: 'o3', name: 'Flanc', x: 34, y: 15, holder: 'SM', smNear: 5, tyrNear: 0, smNearest: 2, accessible: true }
        ]
      });
      const assigned = Object.keys(plan.assignments).length;
      const distinctTargets = new Set([plan.assignments.h1 && plan.assignments.h1.objectiveId, plan.assignments.h2 && plan.assignments.h2.objectiveId].filter(Boolean));
      return assigned === 3 && plan.assignments.t1 && plan.assignments.t1.objectiveId === 'o1' && distinctTargets.size === 2;
    } catch { return false; }
  })());
  ok('named profile decides proactive move without enemy in range', (() => {
    try {
      const A = require(path.join(ROOT, 'src', 'ai.js'));
      const dec = A.decide({
        unit: { id: 'lic1', x: 4, y: 5, side: 'TYR' }, profile: 'LICTOR', move: 8,
        canShoot: false, canCharge: true, canAdvance: true, table: { w: 44, h: 30 }, terrain: [],
        intent: { intent: 'ambush', targetId: 'smchar', group: 'infiltration' },
        enemies: [{ id: 'smchar', name: 'Capitaine', x: 34, y: 20, hasLoS: false, inRange: false, dist: 33, wounds: 6, value: 60, isCharacter: true, isolated: true, range: 12 }],
        objectives: [{ id: 'o2', name: 'Centre', x: 22, y: 15, holder: null, dist: 20, value: 28 }],
        rand: () => 0.99, difficulty: 'normal'
      });
      return (dec.kind === 'move-intent' || dec.kind === 'advance') && dec.intent && dec.intent.kind === 'ambush';
    } catch { return false; }
  })());
  ok('builder stacks SM above Tyranides in a single column', styles.includes('.builder-grid { display: grid; gap: 12px; grid-template-columns: 1fr; }') && !styles.includes('.builder-grid { grid-template-columns: 1fr 1fr; }'));
  ok('overrides leaders include Leader and Support mappings', (() => {
    const byId = new Map((rules.datasheets || []).map((d) => [String(d.id), d]));
    const leaders = (overrides.leaders || []);
    const hasLeader = leaders.some((m) => { const d = byId.get(String(m.leaderId)); return d && (d.abilities || []).some((a) => a.name === 'Leader'); });
    const hasSupport = leaders.some((m) => { const d = byId.get(String(m.leaderId)); return d && (d.abilities || []).some((a) => a.name === 'Support'); });
    return hasLeader && hasSupport;
  })());
  ok('sourceVersion present', typeof rules.meta.sourceVersion === 'string' && rules.meta.sourceVersion.length > 0);
  ok('missions present', Array.isArray(rules.missions) && rules.missions.length >= 1);
  ok('mission 1 exists', (rules.missions || []).some((m) => m.id === 'm1'));
  // 11e Detachment Points (Wahapedia Detachments.csv `dp`) + army-size budgets.
  const detachments = Array.isArray(rules.detachments) ? rules.detachments : [];
  const dpValues = detachments.map((d) => d.dp).filter((n) => Number.isFinite(Number(n)) && Number(n) > 0).map(Number);
  ok('detachment DP data present', dpValues.length > 0 && dpValues.includes(1) && dpValues.includes(2) && dpValues.includes(3), `DP count=${dpValues.length}`);
  ok('detachment DP range 1-3', dpValues.every((n) => n >= 1 && n <= 3));
  ok('regular detachment DP complete', detachments.filter((d) => d.type !== 'Boarding Actions').every((d) => Number.isFinite(Number(d.dp)) && Number(d.dp) >= 1 && Number(d.dp) <= 3));
  ok('Boarding Actions DP not invented', detachments.filter((d) => d.type === 'Boarding Actions').every((d) => d.dp === null || d.dp === 0 || Number.isFinite(Number(d.dp))));
  const dpByName = new Map(detachments.map((d) => [d.name, d.dp]));
  ok('Gladius Task Force DP=3', dpByName.get('Gladius Task Force') === 3);
  ok('Inner Circle Task Force DP=1', dpByName.get('Inner Circle Task Force') === 1);
  ok('Wrath of the Rock DP=2', dpByName.get('Wrath of the Rock') === 2);
  ok('Dark Angels detachments grouped source ids', detachments.some((d) => d.id === '000000835' && d.faction === 'SM') && detachments.some((d) => d.id === '000001059' && d.faction === 'SM'));
  ok('11e battle size DP limits', app.includes("id: 'incursion'") && app.includes('detachmentPoints: 2') && app.includes('enhancementLimit: 2') && app.includes("id: 'strike-force'") && app.includes('detachmentPoints: 3') && app.includes('enhancementLimit: 4'));
  ok('no detachment-level enhancement UI', !app.includes('det-enh-select') && !app.includes('applyEnhancementFromUI') && !app.includes("id: 'enh-' + side + '-' + det.id"));
  ok('Epic Hero then Character then original categories sorting', app.includes("renderRankSection(side + ':Epic Hero', 'Epic Hero', epic);") && app.includes("renderRankSection(side + ':Character', 'Character', character);") && app.includes('groupOrder.forEach') && !app.includes("renderRankSection(side + ':Reste', 'Reste', rest);"));
  // Terrain generated minimum per supported table size.
  const T = require(path.join(ROOT, 'src', 'terrain.js'));
  const supportedTables = [
    { id: '30x22', w: 30, h: 22 },
    { id: '44x30', w: 44, h: 30 },
    { id: '60x44', w: 60, h: 44 }
  ];
  supportedTables.forEach((table) => {
    const minimumCount = T.buildingRulesForTable(table).minimumCount || T.buildingRulesForTable(table).recommendedCount || 1;
    const generated = T.generate({ seed: 'verify-minimum-' + table.id, table, spec: { count: 1, types: ['building', 'ruin', 'barricade', 'forest'] } });
    ok(`terrain minimum ${table.id}`, generated.length >= minimumCount, `${generated.length}/${minimumCount}`);
  });
  ok('datasheets present', Array.isArray(rules.datasheets) && rules.datasheets.length >= 4);
  const sm = rules.datasheets.filter((d) => d.faction === 'SM');
  const tyr = rules.datasheets.filter((d) => d.faction === 'TYR');
  ok('SM roster present', sm.length >= 1);
  ok('TYR roster present', tyr.length >= 2);
  const horm = tyr.find((d) => /hormagaunt/i.test(d.name || '')) || tyr[0];
  ok('Hormagaunts/TYR unit present', !!horm);
  ok('TYR unit has AI', !!(horm && horm.ai && Array.isArray(horm.ai.priority)));
  ok('datasheets have weapons', rules.datasheets.every((d) => Array.isArray(d.weapons) && d.weapons.length > 0));
  ok('datasheets have models', rules.datasheets.every((d) => Array.isArray(d.models) && d.models.length > 0));

  // overrides binding
  ok('overrides.sourceHash matches', overrides.sourceHash === rules.meta.hashSha256);
  ok('overrides.sourceVersion matches', overrides.sourceVersion === rules.meta.sourceVersion);
  const dsIds = new Set((rules.datasheets || []).map((d) => String(d.id)));
  const badLeaderRefs = (overrides.leaders || []).filter((l) => !dsIds.has(String(l.leaderId)) || !dsIds.has(String(l.attachedId)));
  ok('override leader refs exist in datasheets', badLeaderRefs.length === 0, badLeaderRefs.slice(0,3).map((l)=>l.leaderId+'->'+l.attachedId).join(','));
  ok('melee weapons have WS', (rules.datasheets || []).every((d) => (d.weapons || []).filter((w) => w.type === 'Melee').every((w) => typeof w.WS === 'string' && w.WS.includes('+'))));
  ok('ranged weapons have BS', (rules.datasheets || []).every((d) => (d.weapons || []).filter((w) => w.type === 'Ranged').every((w) => typeof w.BS === 'string' && (w.BS.includes('+') || w.BS === '-'))));
  ok('datasheet points match min cost option', (rules.datasheets || []).every((d) => { const cs=(d.costOptions||[]).map((c)=>Number(c.cost)||0).filter((n)=>n>0); return !cs.length || d.points===Math.min(...cs); }));

  // HTML / CSP / security
  ok('template has tokens', ['__STYLES__', '__BOOT__', '__APP__', '__CSP__'].every((t) => template.includes(t)));
  ok('html has CSP meta', html.includes('Content-Security-Policy'));
  ok('CSP has base64 sha256', /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/.test(html));
  ok('CSP no unsafe-inline', !html.includes("'unsafe-inline'"));
  ok('no innerHTML in app', !/\binnerHTML\b/.test(appCode));
  ok('no outerHTML in app', !/\bouterHTML\b/.test(appCode));
  ok('no eval in app', !/\beval\s*\(/.test(appCode));
  ok('no document.write in app', !/\bdocument\.write\b/.test(appCode));
  ok('no external http in html', !/<script[^>]+src=["']https?:/i.test(html) && !/<link[^>]+href=["']https?:/i.test(html));
  ok('html references manifest', html.includes('manifest.webmanifest'));
  ok('html has boot data', html.includes('window.__BOOT__'));
  ok('html has app code', html.includes('bootApp'));

  // persistence
  ok('invalid dice expression throws (no silent fallback)', engine.includes("throw new Error(") && engine.includes("Expression de d") && !engine.includes("if (!m) return 1;"));
  ok('dice resolution blocks invalid expressions', app.includes('safeDiceEval') && app.includes("action bloqu"));
  ok('app saves to localStorage', app.includes("localStorage.setItem(") && app.includes("STORAGE_KEY"));
  ok('app loads from localStorage', app.includes("localStorage.getItem(") && app.includes("STORAGE_KEY"));
  ok('app has STORAGE_KEY', app.includes("STORAGE_KEY"));

  // functional markers (v0.1 + tour complet)
  ok('seeded dice present', appCode.includes('rollD6') && app.includes('_rngState'));
  ok('manual dice present', app.includes('manualDice') && appCode.includes('parseManualDice'));
  ok('hormagaunt AI present', app.includes('hormagaunt'));
  ok('tyranid phase simulation present', app.includes('runTyranidPhase'));
  ok('journal/log present', app.includes('logEvent'));
  ok('mission setup present', app.includes('newBattle'));
  ok('score/objectives present', app.includes('scoreObjectives'));
  ok('engine module present', appCode.includes('FFHMEngine'));
  ok('player steps present', app.includes("playerStep") && app.includes("'move'") && app.includes("'shoot'") && app.includes("'charge'") && app.includes("'fight'"));
  ok('moral/battleshock present', app.includes('battleshocked') && app.includes('moral'));
  ok('click/drag move present', app.includes('boardPosFromEvent') && (app.includes('finalizeMove') || app.includes('doMoveUnit')));
  ok('WYSIWYG drag drop uses previewed position', app.includes('var pos = { x: unit.pos.x, y: unit.pos.y };'));
  ok('map movement lock present', app.includes('mapLocked') && app.includes('Verrouiller la carte') && app.includes('Déverrouiller la carte') && app.includes('toggleMapLocked'));
  ok('map lock disables map movement only', app.includes('if (state.ui.drag) return;') && !app.includes('if (state.ui.mapLocked || state.ui.drag) return;') && app.includes('function zoomBy(factor) {\n    if (state.ui.mapLocked) return;') && app.includes('if (state.ui.mapLocked || !pan) return;') && !app.includes("if (!state.ui.mapLocked && (state.ui.drag || state.ui._pendingDrag))"));
  ok('map lock allows page scrolling', styles.includes('.board-viewport.map-locked') && styles.includes('touch-action: pan-y'));
  ok('charge roll present', (app.includes('startPlayerCharge') || app.includes('doPlayerCharge')) && app.includes('2D6'));
  ok('fight present', (app.includes('startPlayerAttack') || app.includes('doPlayerFight')) && app.includes('fight'));

  // distances socle-à-socle + IA tactique + ruche
  ok('edge-to-edge distance hook', engine.includes('setEdgeDistanceFn') && engine.includes('minBaseDistance') && app.includes('E.setEdgeDistanceFn(') && app.includes('unitEdgeInches('));
  ok('exact closest-base geometry', app.includes('E.minBaseDistance(unitModelsForEdge') && !app.includes('fa.halfW + fb.halfW'));
  ok('charge odds exact', ai.includes('function chargeChance') && ai.includes('ok / 36'));
  ok('AI objective kind matches app consumer', ai.includes("kind: 'move-objective'") && app.includes("decision.kind === 'move-objective'"));
  ok('hive mutations normalized in saves', app.includes('c.hive.mutations = Array.isArray') && campaign.includes('hive.mutations'));
  ok('hive reinforcements accumulate counts', campaign.includes('existing.count'));

  // manifest / sw
  ok('manifest name', manifest.name === 'FLAME BEARERS — HIVE MIND');
  ok('manifest start_url', manifest.start_url === './');
  ok('manifest icons', Array.isArray(manifest.icons) && manifest.icons.length >= 2);
  ok('sw has cache name', /const CACHE = 'ffh-mind-/.test(sw));
  ok('sw precaches index', sw.includes('./index.html'));
  ok('sw precaches rules', sw.includes('./data/rules.json'));
  ok('sw precaches overrides', sw.includes('./data/overrides.json'));
  ok('sw syntax valid', (() => { try { new Function(sw); return true; } catch { return false; } })());
  ok('sw registers clients.claim', sw.includes('self.clients.claim()'));
  ok('app registers service worker', app.includes("serviceWorker.register('./sw.js')"));

  // build determinism + checked-in generated outputs
  const built1 = execFileSync(process.execPath, [path.join(ROOT, 'tools/build.mjs')], { cwd: ROOT, encoding: 'utf8' });
  const html1 = await readText('index.html');
  const sw1 = await readText('sw.js');
  const manifest1 = await readText('manifest.webmanifest');
  const icon1921 = await read('icons/icon-192.png');
  const icon5121 = await read('icons/icon-512.png');
  execFileSync(process.execPath, [path.join(ROOT, 'tools/build.mjs')], { cwd: ROOT, encoding: 'utf8' });
  const html2 = await readText('index.html');
  const sw2 = await readText('sw.js');
  const manifest2 = await readText('manifest.webmanifest');
  const icon1922 = await read('icons/icon-192.png');
  const icon5122 = await read('icons/icon-512.png');
  ok('checked-in index.html fresh before rebuild', html === html1);
  ok('checked-in sw.js fresh before rebuild', sw === sw1);
  ok('checked-in manifest.webmanifest fresh before rebuild', manifestRaw === manifest1);
  ok('checked-in icon-192.png fresh before rebuild', checkedInIcon192.equals(icon1921));
  ok('checked-in icon-512.png fresh before rebuild', checkedInIcon512.equals(icon5121));
  ok('build deterministic (index.html)', html1 === html2);
  ok('build deterministic (sw.js)', sw1 === sw2);
  ok('build deterministic (manifest.webmanifest)', manifest1 === manifest2);
  ok('build deterministic (icon-192.png)', icon1921.equals(icon1922));
  ok('build deterministic (icon-512.png)', icon5121.equals(icon5122));
  ok('build output mentions OK', built1.includes('build OK'));

  if (failures.length) {
    console.error(`verify: ${failures.length}/${checks} échec(s)`);
    failures.forEach((f) => console.error(` - ${f}`));
    process.exitCode = 1;
    return;
  }
  console.log(`verify: ${checks}/${checks} OK`);
}

main().catch((err) => {
  console.error(`verify: ${err.stack || err}`);
  process.exitCode = 1;
});
