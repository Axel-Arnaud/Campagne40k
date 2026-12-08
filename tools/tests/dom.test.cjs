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

function firePointer(win, target, type, x, y, pointerId = 1) {
  const evt = new win.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y
  });
  Object.defineProperty(evt, 'pointerId', { value: pointerId });
  Object.defineProperty(evt, 'pointerType', { value: 'touch' });
  target.dispatchEvent(evt);
  return evt;
}

async function newDeployDom(html) {
  const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
  await new Promise((r) => setTimeout(r, 80));
  const doc = dom.window.document;
  clickByText(doc, 'Nouvelle bataille');
  await new Promise((r) => setTimeout(r, 30));
  clickByText(doc, 'Lancer la bataille');
  await new Promise((r) => setTimeout(r, 30));
  return dom;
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

  await test('round advances after second side when player starts; turn state is reset', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const readBattle = () => JSON.parse(dom.window.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const findButton = (txt) => Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes(txt));
    const clickStep = async (txt) => { clickByText(doc, txt); await sleep(30); };
    const submitPendingDice = async () => {
      const p = readBattle().pending;
      const count = Math.max(1, Number(p && p.count) || 1);
      const input = doc.querySelector('.pending-card input');
      assert(input, 'pending dice input');
      input.value = Array.from({ length: count }, () => '3').join(' ');
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      clickByText(doc, 'Valider les dés');
      await sleep(30);
    };

    clickByText(doc, 'Nouvelle bataille');
    await sleep(30);
    const sel = doc.querySelector('#first-turn-sel');
    if (sel) { sel.value = 'SM'; sel.dispatchEvent(new dom.window.Event('change', { bubbles: true })); }
    clickByText(doc, 'Lancer la bataille');
    await sleep(30);
    clickByText(doc, 'Valider le déploiement');
    await sleep(30);

    const start = readBattle();
    assert(start.round === 1, 'round starts at 1');
    assert(start.phase === 'player', 'player (SM) starts');
    assert((start.firstTurn || 'SM') === 'SM', 'SM has initiative');
    assert(start.playerStep === 'move', 'starts in movement');

    await clickStep('Passer au Tir');
    await clickStep('Passer aux Charges');
    await clickStep('Passer au Combat');
    await clickStep('Passer au Moral / Fin du tour');

    let guard = 0;
    while (readBattle().pending && guard < 50) { await submitPendingDice(); guard++; }
    assert(!readBattle().pending, 'no pending player moral rolls');
    assert(readBattle().phase === 'tyranid', 'second side (TYR) turn after first side');
    assert(readBattle().round === 1, 'round not advanced before second side');

    clickByText(doc, 'Simuler la phase Tyranide');
    await sleep(30);

    guard = 0;
    while (readBattle().pending && guard < 50) { await submitPendingDice(); guard++; }
    assert(!readBattle().pending, 'no pending Tyranid dice');
    const beforeAdvance = readBattle();
    assert(beforeAdvance.phase === 'tyranid', 'still in second side phase');
    assert(beforeAdvance.tyrPhaseResolvedRound === beforeAdvance.round, 'second side phase resolved');
    const advanceBtn = findButton('Passer à la phase Joueur');
    assert(advanceBtn && !advanceBtn.disabled, 'can finish second side');
    advanceBtn.click();
    await sleep(30);

    const after = readBattle();
    assert(after.round === 2, 'round advances to 2 after both sides, not back to round 1');
    assert(after.phase === 'player', 'next round starts with player when SM had initiative');
    assert(after.playerStep === 'move', 'next round starts in movement');
    assert(!after.pending, 'no stale pending rolls');
    assert(after._tyrQueue == null, 'no stale Tyranid queue');
    assert((after.tyrMoveTrails || []).length === 0, 'previous movement trails cleared');
    (after.units || []).forEach((u) => {
      assert(u.turn, 'turn flags exist');
      assert(!u.turn.moved && !u.turn.advanced && !u.turn.fellBack && !u.turn.shot && !u.turn.charged && !u.turn.fought, 'unit turn flags reset');
      assert((u.turn.moveHistory || []).length === 0, 'unit move history reset');
      assert((u.turn.movedInches || 0) === 0, 'unit moved inches reset');
    });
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

  await test('map lock freezes map controls without persistence', async () => {
    const dom = await newDeployDom(html);
    const doc = dom.window.document;
    assert(Array.from(doc.querySelectorAll('.marker-unit.draggable')).length > 0, 'draggable units before lock');
    clickByText(doc, 'Verrouiller la carte');
    const viewport = doc.querySelector('#board-viewport');
    assert(viewport, 'board viewport');
    assert(viewport.classList.contains('map-locked'), 'locked class');
    assert(Array.from(doc.querySelectorAll('.marker-unit.draggable')).length === 0, 'no draggable units while locked');
    const lockBtn = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Déverrouiller la carte'));
    assert(lockBtn, 'unlock button');
    assert(lockBtn.getAttribute('aria-pressed') === 'true', 'aria-pressed true');
    const zoomIn = Array.from(doc.querySelectorAll('button')).find((b) => b.title === 'Zoomer');
    const zoomOut = Array.from(doc.querySelectorAll('button')).find((b) => b.title === 'Dézoomer');
    const recenter = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Recentrer'));
    assert(zoomIn && zoomIn.disabled, 'zoom in disabled');
    assert(zoomOut && zoomOut.disabled, 'zoom out disabled');
    assert(recenter && recenter.disabled, 'recenter disabled');
    const uiRaw = dom.window.localStorage.getItem('ffh-mind.ui.v1') || '{}';
    assert(!Object.prototype.hasOwnProperty.call(JSON.parse(uiRaw), 'mapLocked'), 'mapLocked not persisted');
    clickByText(doc, 'Déverrouiller la carte');
    assert(!doc.querySelector('#board-viewport').classList.contains('map-locked'), 'unlocked class removed');
    assert(Array.from(doc.querySelectorAll('.marker-unit.draggable')).length > 0, 'draggable units restored');
    dom.window.close();
  });

  await test('global app fullscreen button works on phone and other screens without persistence', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    win.innerWidth = 390;
    win.innerHeight = 844;
    const app = doc.querySelector('#app');
    assert(app, 'app root');
    const firstBtn = doc.querySelector('.app-header .app-fullscreen-btn');
    assert(firstBtn, 'global fullscreen button in header');
    assert(firstBtn.type === 'button', 'native type button');
    assert(firstBtn.getAttribute('aria-pressed') === 'false', 'initial aria-pressed');
    assert(firstBtn.textContent.includes('Plein '), 'fullscreen label');
    assert(!app.classList.contains('app-fullscreen-active'), 'not fullscreen initially');

    firstBtn.click();
    let activeBtn = doc.querySelector('.app-header .app-fullscreen-btn');
    assert(app.classList.contains('app-fullscreen-active'), 'app fullscreen class added');
    assert(!app.classList.contains('map-fullscreen-active'), 'map-specific fullscreen not forced');
    assert(activeBtn.getAttribute('aria-pressed') === 'true', 'aria-pressed true');
    assert(activeBtn.textContent.includes('Quitter le plein '), 'exit label shown');
    assert(doc.body.textContent.includes('Poste de commandement'), 'home remains rendered');

    clickByText(doc, 'Nouvelle bataille');
    assert(app.classList.contains('app-fullscreen-active'), 'app fullscreen persists on setup');
    assert(!app.classList.contains('map-fullscreen-active'), 'map-specific fullscreen not applied');
    assert(doc.querySelector('.app-header .app-fullscreen-btn').getAttribute('aria-pressed') === 'true', 'pressed on other screen');

    const uiRaw = win.localStorage.getItem('ffh-mind.ui.v1') || '{}';
    const ui = JSON.parse(uiRaw);
    assert(!Object.prototype.hasOwnProperty.call(ui, 'mapFullscreen'), 'mapFullscreen not persisted');
    assert(!Object.prototype.hasOwnProperty.call(ui, 'appFullscreen'), 'appFullscreen not persisted');

    doc.querySelector('.app-header .app-fullscreen-btn').click();
    assert(!app.classList.contains('app-fullscreen-active'), 'app fullscreen class removed');
    assert(doc.querySelector('.app-header .app-fullscreen-btn').getAttribute('aria-pressed') === 'false', 'aria-pressed false');
    dom.window.close();
  });

  await test('fullscreen map toggles layout without persistence', async () => {
    const dom = await newDeployDom(html);
    const doc = dom.window.document;
    const app = doc.querySelector('#app');
    assert(app, 'app root');
    assert(!app.classList.contains('map-fullscreen-active'), 'not fullscreen initially');
    const fullscreenBtn = doc.querySelector('.map-fullscreen-btn');
    assert(fullscreenBtn, 'map fullscreen button');
    fullscreenBtn.click();
    assert(app.classList.contains('map-fullscreen-active'), 'fullscreen class added');
    assert(doc.querySelector('.map-card'), 'map card present');
    assert(doc.querySelector('.board-stage > #board-viewport'), 'fullscreen board stage');
    const activeBtn = doc.querySelector('.map-fullscreen-btn');
    assert(activeBtn, 'fullscreen button');
    assert(activeBtn.textContent.includes('Quitter le plein écran'), 'exit label shown');
    assert(activeBtn.getAttribute('aria-pressed') === 'true', 'aria-pressed true');
    assert(fullscreenBtn !== activeBtn, 'button re-rendered after toggle');
    const uiRaw = dom.window.localStorage.getItem('ffh-mind.ui.v1') || '{}';
    assert(!Object.prototype.hasOwnProperty.call(JSON.parse(uiRaw), 'mapFullscreen'), 'mapFullscreen not persisted');
    doc.querySelector('.map-fullscreen-btn').click();
    assert(!app.classList.contains('map-fullscreen-active'), 'fullscreen class removed');
    assert(!doc.querySelector('.board-stage'), 'fullscreen stage removed');
    assert(doc.querySelector('.map-fullscreen-btn').getAttribute('aria-pressed') === 'false', 'aria-pressed false');
    dom.window.close();
  });

  await test('native fullscreenchange synchronizes map controls', async () => {
    const dom = await newDeployDom(html);
    const doc = dom.window.document;
    const win = dom.window;
    const app = doc.querySelector('#app');
    let fullscreenNode = null;
    Object.defineProperty(doc, 'fullscreenElement', { configurable: true, get() { return fullscreenNode; } });
    fullscreenNode = app;
    doc.dispatchEvent(new win.Event('fullscreenchange'));
    assert(app.classList.contains('map-fullscreen-active'), 'native fullscreen class added');
    assert(doc.querySelector('.board-stage > #board-viewport'), 'native fullscreen board stage');
    assert(doc.querySelector('.map-fullscreen-btn').getAttribute('aria-pressed') === 'true', 'native fullscreen pressed');
    assert(doc.querySelector('.map-fullscreen-btn').textContent.includes('Quitter le plein écran'), 'native fullscreen label');
    fullscreenNode = null;
    doc.dispatchEvent(new win.Event('fullscreenchange'));
    assert(!app.classList.contains('map-fullscreen-active'), 'native fullscreen class removed');
    assert(!doc.querySelector('.board-stage'), 'native fullscreen stage removed');
    assert(doc.querySelector('.map-fullscreen-btn').getAttribute('aria-pressed') === 'false', 'native fullscreen unpressed');
    dom.window.close();
  });

  await test('mobile drag drop keeps last preview, not pointerup coordinates', async () => {
    const dom = await newDeployDom(html);
    const win = dom.window;
    const doc = win.document;
    const originalGetRect = win.HTMLElement.prototype.getBoundingClientRect;
    win.HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.id === 'game-board') {
        return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON() { return {}; } };
      }
      return originalGetRect.call(this);
    };

    function findMarker(unitId) {
      return Array.from(doc.querySelectorAll('.marker-unit')).find((m) => m.dataset.unitId === unitId) || null;
    }
    function renderedLog() {
      return Array.from(doc.querySelectorAll('.log-text')).map((x) => x.textContent || '').join('\n');
    }

    try {
      const first = doc.querySelector('.marker-unit.draggable');
      assert(first, 'draggable unit');
      const unitId = first.dataset.unitId;
      const mark = findMarker(unitId);
      const currentX = parseFloat(mark.style.left) || 50;
      const currentY = parseFloat(mark.style.top) || 90;

      firePointer(win, mark, 'pointerdown', Math.max(0, currentX - 30), currentY, 1);
      // Le rendu au seuil recrée le marqueur ; on relance le move sur la nouvelle cible.
      firePointer(win, win, 'pointermove', currentX, currentY, 1);
      const previewMark = findMarker(unitId);
      assert(previewMark, 'marker after preview render');
      const previewX = parseFloat(previewMark.style.left);
      const previewY = parseFloat(previewMark.style.top);
      assert(Number.isFinite(previewX) && Number.isFinite(previewY), 'numeric preview');
      assert(!renderedLog().includes('Déploiement refusé'), 'no refusal before drop');

      // Release loin du dernier pointeur réellement prévisualisé : le drop ne doit pas s'y appliquer.
      firePointer(win, win, 'pointerup', 99, 99, 1);
      const droppedMark = findMarker(unitId);
      assert(droppedMark, 'marker after drop');
      const dropX = parseFloat(droppedMark.style.left);
      const dropY = parseFloat(droppedMark.style.top);
      assert(Math.abs(dropX - previewX) < 0.001, `drop X ${dropX} != preview X ${previewX}`);
      assert(Math.abs(dropY - previewY) < 0.001, `drop Y ${dropY} != preview Y ${previewY}`);
      assert(!renderedLog().includes('Déploiement refusé'), 'no refusal for previewed drop; log=' + renderedLog().slice(-1200));
    } finally {
      win.HTMLElement.prototype.getBoundingClientRect = originalGetRect;
      win.close();
    }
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
