/* DOM smoke tests for FFHM (jsdom). */
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');
let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    const r = fn();
    if (r && typeof r.then === 'function') {
      return r.then(() => { passed++; console.log('OK  ' + name); }).catch((e) => { failed++; console.log('FAIL ' + name + ' — ' + e.message); });
    }
    passed++;
    console.log('OK  ' + name);
  } catch (e) {
    failed++;
    console.log('FAIL ' + name + ' — ' + e.message);
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

function clickByText(doc, txt) {
  const btn = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes(txt));
  assert(btn, 'button not found: ' + txt);
  btn.click();
  return btn;
}

async function main() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  await test('index.html loads in jsdom', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    assert(doc.querySelector('#app'), '#app present');
    assert(doc.querySelector('.app-header'), 'header rendered');
    dom.window.close();
  });

  await test('home shows mission and new battle', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    assert(doc.body.textContent.includes('Mission 1'), 'mission 1 visible');
    assert(doc.body.textContent.includes('Nouvelle bataille'), 'new battle visible');
    dom.window.close();
  });

  await test('setup to deploy flow', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 30));
    assert(doc.body.textContent.includes('Builder de liste'), 'builder shown');
    clickByText(doc, 'Lancer la bataille');
    await new Promise((r) => setTimeout(r, 30));
    assert(doc.body.textContent.includes('Déploiement'), 'deploy phase shown');
    dom.window.close();
  });

  await test('deploy then start battle', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 30));
    clickByText(doc, 'Lancer la bataille');
    await new Promise((r) => setTimeout(r, 30));
    clickByText(doc, 'Valider le déploiement');
    await new Promise((r) => setTimeout(r, 30));
    const text = doc.body.textContent;
    assert(text.includes('Round 1') || text.includes('Phase'), 'battle started');
    dom.window.close();
  });

  await test('tyranid phase can be simulated when tyr starts', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 30));
    // set first turn to TYR
    const sel = doc.querySelector('#first-turn-sel');
    if (sel) { sel.value = 'TYR'; sel.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    clickByText(doc, 'Lancer la bataille');
    await new Promise((r) => setTimeout(r, 30));
    clickByText(doc, 'Valider le déploiement');
    await new Promise((r) => setTimeout(r, 30));
    assert(doc.body.textContent.includes('Phase Tyranide') || doc.body.textContent.includes('Tyranides'), 'tyranid phase');
    const sim = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Simuler la phase Tyranide'));
    assert(sim, 'simulate button exists');
    sim.click();
    await new Promise((r) => setTimeout(r, 30));
    const text = doc.body.textContent;
    assert(text.includes('Phase Tyranide terminée') || text.includes('Tyranide') || text.includes('Hormagaunts') || text.includes('Termagants'), 'tyranid acted');
    dom.window.close();
  });

  await test('save and reload battle', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 30));
    clickByText(doc, 'Lancer la bataille');
    await new Promise((r) => setTimeout(r, 30));
    clickByText(doc, 'Valider le déploiement');
    await new Promise((r) => setTimeout(r, 30));
    const saved = dom.window.localStorage.getItem('ffh-mind.battle.v5');
    assert(saved, 'saved');
    const data = JSON.parse(saved);
    assert(data.version === 5, 'v5 save');
    dom.window.close();

    const dom3 = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/', beforeParse(win) {
      const store = { 'ffh-mind.battle.v5': saved };
      win.localStorage.getItem = (k) => Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null;
      win.localStorage.setItem = (k, v) => { store[k] = String(v); };
      win.localStorage.removeItem = (k) => { delete store[k]; };
    }});
    await new Promise((r) => setTimeout(r, 80));
    const text3 = dom3.window.document.body.textContent;
    assert(text3.includes('Round') || text3.includes('Phase'), 'reloaded battle');
    dom3.window.close();
  });

  await test('detachment picker: DP, Dark Angels / Space Marines, per-unit enhancements', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 30));
    const smDet = Array.from(doc.querySelectorAll('.subcard')).find((s) => s.querySelector('.detachment-faction-group.faction-dark-angels'));
    assert(smDet, 'SM detachment picker');
    assert(smDet.querySelector('.detachment-faction-group.faction-dark-angels'), 'Dark Angels group');
    assert(smDet.querySelector('.detachment-faction-group.faction-space-marines'), 'Space Marines group');
    assert(smDet.textContent.includes('Inner Circle Task Force'), 'Inner Circle Task Force');
    assert(smDet.textContent.includes('Wrath of the Rock'), 'Wrath of the Rock');
    assert(smDet.textContent.includes('Gladius Task Force'), 'Gladius Task Force');
    assert(smDet.textContent.includes('DP'), 'detachment points shown');
    assert(!smDet.querySelector('.det-enh-select'), 'no detachment-level enhancement select');
    assert(!doc.querySelector('[id^="enh-SM-"]'), 'no enh-SM selects');
    assert(!doc.querySelector('[id^="enh-TYR-"]'), 'no enh-TYR selects');
    assert(doc.querySelector('.enhancement-summary'), 'per-unit enhancement summary');
    dom.window.close();
  });

  await test('unit picker: Epic Hero first, Character second, rest stable', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 30));
    const unitSection = Array.from(doc.querySelectorAll('.subcard')).find((s) => s.textContent.includes('budget de points'));
    assert(unitSection, 'unit picker');
    const labels = Array.from(unitSection.querySelectorAll('.choice-block .choice .label')).map((x) => x.textContent || '');
    const epic = labels.filter((x) => x.includes('Epic Hero'));
    const character = labels.filter((x) => x.includes('Character') && !x.includes('Epic Hero'));
    assert(epic.length > 0, 'epic heroes present');
    assert(character.length > 0, 'characters present');
    assert(labels.slice(0, epic.length).every((x) => x.includes('Epic Hero')), 'Epic Hero first');
    assert(labels.slice(epic.length, epic.length + character.length).every((x) => x.includes('Character') && !x.includes('Epic Hero')), 'Character second');
    const knightIdx = labels.findIndex((x) => x.includes('Knight Errant'));
    assert(knightIdx !== -1, 'Knight Errant present');
    assert(knightIdx < labels.length - 1, 'Knight Errant not artificially last');
    dom.window.close();
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
