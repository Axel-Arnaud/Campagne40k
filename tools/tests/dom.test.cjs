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

  await test('tyranid phase through aiWorld really moves out-of-range units (string profile path)', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    clickByText(doc, 'Nouvelle bataille');
    await sleep(30);
    const sel = doc.querySelector('#first-turn-sel');
    if (sel) { sel.value = 'TYR'; sel.dispatchEvent(new win.Event('change', { bubbles: true })); }
    clickByText(doc, 'Lancer la bataille');
    await sleep(30);
    clickByText(doc, 'Valider le déploiement');
    await sleep(30);
    const readBattle = () => JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const before = readBattle();
    const posBefore = {};
    (before.units || []).filter((u) => u.side === 'TYR').forEach((u) => { posBefore[u.id] = { x: u.pos.x, y: u.pos.y }; });
    assert(Object.keys(posBefore).length >= 1, 'tyranid units deployed');
    const sim = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Simuler la phase Tyranide'));
    assert(sim, 'simulate button exists');
    sim.click();
    await sleep(60);
    const after = readBattle();
    const tw = (after.table && after.table.w) || 44;
    const th = (after.table && after.table.h) || 30;
    let maxMoved = 0;
    (after.units || []).filter((u) => u.side === 'TYR' && posBefore[u.id]).forEach((u) => {
      const b = posBefore[u.id];
      const dIn = Math.hypot((u.pos.x - b.x) / 100 * tw, (u.pos.y - b.y) / 100 * th);
      if (dIn > maxMoved) maxMoved = dIn;
    });
    assert(maxMoved > 4, 'at least one tyranid unit really moved >4" out of range, max=' + maxMoved.toFixed(1));
    const logText = (after.log || []).map((e) => e.text || e.message || '').join('\n');
    assert(!/NaN/.test(logText), 'no NaN scores in tyranid journal');
    assert(/Mouvement de|Avance de/.test(logText), 'movement journal entries present');
    dom.window.close();
  });

  await test('dense tyranid army: every unit moves or has an acceptable hold reason', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    clickByText(doc, 'Nouvelle bataille');
    await sleep(40);
    function checkUnitByName(name) {
      const wrap = Array.from(doc.querySelectorAll('.choice-block')).find((w) => {
        const lab = w.querySelector('.label');
        return lab && lab.textContent.includes(name + ' (');
      });
      assert(wrap, 'tyranid picker block: ' + name);
      const cb = wrap.querySelector('input[type="checkbox"]');
      if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new win.Event('change', { bubbles: true })); }
    }
    ['Hive Tyrant', 'Carnifexes', 'Exocrine', 'Gargoyles', 'Zoanthropes'].forEach(checkUnitByName);
    await sleep(60);
    const seedInput = doc.querySelector('#seed-input');
    if (seedInput) seedInput.value = 'ruche-42';
    const sel = doc.querySelector('#first-turn-sel');
    if (sel) { sel.value = 'TYR'; sel.dispatchEvent(new win.Event('change', { bubbles: true })); }
    clickByText(doc, 'Lancer la bataille');
    await sleep(50);
    clickByText(doc, 'Valider le déploiement');
    await sleep(50);
    const readBattle = () => JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const before = readBattle();
    const posBefore = {};
    (before.units || []).filter((u) => u.side === 'TYR').forEach((u) => { posBefore[u.id] = { x: u.pos.x, y: u.pos.y, name: u.name }; });
    const sim = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Simuler la phase Tyranide'));
    assert(sim, 'simulate button exists');
    sim.click();
    await sleep(120);
    const after = readBattle();
    const tw = (after.table && after.table.w) || 44;
    const th = (after.table && after.table.h) || 30;
    const logTextAll = (after.log || []).map((e) => e.text || '').join('\n');
    assert(logTextAll.includes('Plan de la Ruche'), 'hive plan logged at phase start');
    assert(after._tyrIntents && Object.keys(after._tyrIntents).length >= 1, 'tactical intentions persisted in saved battle');
    assert(!/NaN/.test(logTextAll), 'no NaN in journal');
    (after.units || []).filter((u) => u.side === 'TYR' && posBefore[u.id]).forEach((u) => {
      if (u.offTable) return; // en réserve : hors table, aucun déplacement attendu (règle 11e)
      const b0 = posBefore[u.id];
      const moved = Math.hypot((u.pos.x - b0.x) / 100 * tw, (u.pos.y - b0.y) / 100 * th);
      const holdsObjective = (after.objectives || []).some((o) => Math.hypot(u.pos.x / 100 * tw - o.x / 100 * tw, u.pos.y / 100 * th - o.y / 100 * th) <= 3);
      const firedForReal = logTextAll.includes(b0.name + ' attaque');
      const blockedByReality = logTextAll.includes(b0.name + ' : aucun déplacement légal');
      const acceptable = moved >= 0.5 || firedForReal || holdsObjective || blockedByReality;
      assert(acceptable, b0.name + ' moved more than token distance or has an acceptable hold reason (moved=' + moved.toFixed(1) + ', fired=' + firedForReal + ', holdsObjective=' + holdsObjective + ', blocked=' + blockedByReality + ')');
      if (b0.name === 'Gargoyles' && !u.offTable) assert(moved > 2, 'gargoyles escape dense deployment and really advance, moved=' + moved.toFixed(1));
    });
    dom.window.close();
  });

  await test('eligible leader can attach to a bodyguard and shares its position', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const boot = win.__BOOT__;
    const datasheets = boot.rules.datasheets || [];
    const leaderMapping = (boot.overrides.leaders || []).find((m) => m.leaderId === '000001172');
    assert(leaderMapping, 'Captain Gravis leader mapping exists in Wahapedia leader data');
    const leaderDs = datasheets.find((d) => d.id === leaderMapping.leaderId);
    const bodyguardDs = datasheets.find((d) => d.id === leaderMapping.attachedId);
    assert(leaderDs && bodyguardDs, 'leader and bodyguard datasheets exist');

    function checkboxFor(name) {
      const label = Array.from(doc.querySelectorAll('label.choice')).find((l) => l.textContent.includes(name + ' ('));
      assert(label, 'unit checkbox not found: ' + name);
      const cb = label.querySelector('input[type="checkbox"]');
      assert(cb, 'checkbox control not found: ' + name);
      return cb;
    }

    clickByText(doc, 'Nouvelle bataille');
    await sleep(30);

    let leaderCheckbox = checkboxFor(leaderDs.name);
    if (!leaderCheckbox.checked) { leaderCheckbox.click(); await sleep(20); }
    let bodyguardCheckbox = checkboxFor(bodyguardDs.name);
    if (!bodyguardCheckbox.checked) { bodyguardCheckbox.click(); await sleep(20); }

    const attachLabel = Array.from(doc.querySelectorAll('.field-label')).find((l) => l.textContent === 'Leader attaché à…');
    assert(attachLabel, 'leader attachment selector shown for eligible character');
    const attachSelect = attachLabel.parentElement.querySelector('select');
    assert(attachSelect, 'leader attachment select control');
    assert(Array.from(attachSelect.options).some((o) => o.value === leaderMapping.attachedId), 'eligible bodyguard listed');
    attachSelect.value = leaderMapping.attachedId;
    attachSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(20);

    const pickState = win.__ffhmPickerState && win.__ffhmPickerState.SM ? win.__ffhmPickerState.SM() : {};
    assert(pickState[leaderMapping.leaderId] && pickState[leaderMapping.leaderId].leaderAttachedTo === leaderMapping.attachedId, 'picker stores leader attachment');

    clickByText(doc, 'Lancer la bataille');
    await sleep(30);

    const saved = JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const leader = (saved.units || []).find((u) => u.side === 'SM' && u.datasheetId === leaderMapping.leaderId);
    const bodyguard = (saved.units || []).find((u) => u.side === 'SM' && u.datasheetId === leaderMapping.attachedId && !u.attachedTo);
    assert(leader, 'leader unit created');
    assert(bodyguard, 'bodyguard unit created');
    assert(leader.attachedTo === bodyguard.id, 'leader attached to selected bodyguard');
    assert(leader.pos && bodyguard.pos && leader.pos.x === bodyguard.pos.x && leader.pos.y === bodyguard.pos.y, 'leader and bodyguard share position');
    assert(!doc.querySelector('.marker-unit[data-unit-id="' + leader.id + '"]'), 'attached leader has no separate map marker');
    const listedNames = Array.from(doc.querySelectorAll('.unit-summary,.unit-name,.small')).map((n) => n.textContent).join('\n');
    assert(listedNames.includes('Leader'), 'leader shown as attached on bodyguard unit');
    dom.window.close();
  });

  await test('picker: real points, official names without proxy, per-instance rename', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    clickByText(doc, 'Nouvelle bataille');
    await sleep(40);
    const pickerLabels = Array.from(doc.querySelectorAll('.choice-block .label')).map((n) => n.textContent);
    assert(pickerLabels.some((t) => /^Azrael \(\d+ pts/.test(t)), 'official name Azrael displayed with real points: ' + pickerLabels.find((t) => /Azrael/.test(t)));
    assert(pickerLabels.some((t) => /^Asmodai \(\d+ pts/.test(t)), 'official name Asmodai displayed with real points');
    assert(!pickerLabels.some((t) => /\(proxy/i.test(t)), 'no proxy mention in picker labels');
    assert(!pickerLabels.some((t) => /\(0 pts/.test(t)), 'no zero-points picker label');
    function blockFor(name) {
      return Array.from(doc.querySelectorAll('.choice-block')).find((w) => {
        const lab = w.querySelector('.label');
        return lab && lab.textContent.includes(name + ' (');
      });
    }
    const budgetSel = doc.querySelector('#budget-sel');
    assert(budgetSel, 'budget selector exists');
    budgetSel.value = '2000';
    budgetSel.dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(30);
    let wrap = blockFor('Deathwing Knights');
    assert(wrap, 'Deathwing Knights block');
    const cb = wrap.querySelector('input[type="checkbox"]');
    if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new win.Event('change', { bubbles: true })); }
    await sleep(40);
    wrap = blockFor('Deathwing Knights');
    const countInput = wrap.querySelector('input[type="number"]');
    assert(countInput, 'instance count input');
    assert(countInput.max === '3', 'count capped by Strike Force limit (3), got max=' + countInput.max);
    countInput.value = '3';
    countInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    countInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(40);
    wrap = blockFor('Deathwing Knights');
    const nameInputs = Array.from(wrap.querySelectorAll('input[type="text"]')).filter((i) => String(i.placeholder || '').includes('Nom officiel'));
    assert(nameInputs.length === 3, 'one rename field per instance, got ' + nameInputs.length);
    nameInputs[1].value = 'Garde Alpha';
    nameInputs[1].dispatchEvent(new win.Event('input', { bubbles: true }));
    nameInputs[1].dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(20);
    clickByText(doc, 'Lancer la bataille');
    await sleep(50);
    const saved = JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const copies = (saved.units || []).filter((u) => u.datasheetId === '000000231');
    assert(copies.length === 3, 'three distinct Deathwing instances created, got ' + copies.length);
    assert(new Set(copies.map((u) => u.id)).size === 3, 'instances have distinct ids');
    assert(copies.every((u) => Number(u.pointsCost) > 0), 'each instance carries real points: ' + copies.map((u) => u.pointsCost).join(','));
    assert(copies[1].customName === 'Garde Alpha' && copies[1].displayName === 'Garde Alpha', 'per-instance rename persisted into battle');
    assert(copies[0].displayName !== copies[2].displayName, 'unnamed copies are distinguishable in battle');
    dom.window.close();
  });

  await test('builder stacks Flame Bearers above Tyranides in a single column', async () => {
    const stylesCss = fs.readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
    assert(stylesCss.includes('.builder-grid { display: grid; gap: 12px; grid-template-columns: 1fr; }'), 'builder grid is single-column in CSS');
    assert(!stylesCss.includes('.builder-grid { grid-template-columns: 1fr 1fr; }'), 'no two-column builder rule remains');
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const doc = dom.window.document;
    clickByText(doc, 'Nouvelle bataille');
    await new Promise((r) => setTimeout(r, 40));
    const headings = Array.from(doc.querySelectorAll('h2')).map((h) => h.textContent);
    const smIdx = headings.findIndex((t) => t.includes('Flame Bearers (SM'));
    const tyrIdx = headings.findIndex((t) => t.includes('Ruche Tyranide (IA)'));
    assert(smIdx !== -1 && tyrIdx !== -1 && smIdx < tyrIdx, 'SM card appears before Tyranide card: ' + headings.join(' | '));
    dom.window.close();
  });

  await test('picker count updates rename fields live on input without blur', async () => {
    const stylesCss = fs.readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
    assert(stylesCss.includes('.choice input[type="checkbox"]'), 'checkbox-only 20px rule in CSS');
    assert(!/^\.choice input \{/m.test(stylesCss), 'no bare .choice input width rule crushing text/number fields');
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    clickByText(doc, 'Nouvelle bataille');
    await sleep(40);
    const budgetSel = doc.querySelector('#budget-sel');
    if (budgetSel) { budgetSel.value = '2000'; budgetSel.dispatchEvent(new win.Event('change', { bubbles: true })); }
    await sleep(30);
    function dwBlock() {
      return Array.from(doc.querySelectorAll('.choice-block')).find((w) => {
        const lab = w.querySelector('.label');
        return lab && lab.textContent.includes('Deathwing Knights (');
      });
    }
    function renameFields(wrap) {
      return Array.from(wrap.querySelectorAll('input')).filter((i) => String(i.placeholder || '').includes('Nom officiel'));
    }
    let wrap = dwBlock();
    assert(wrap, 'Deathwing block');
    assert(!wrap.classList.contains('choice'), 'unit row no longer carries the flex .choice class crushing its fields');
    const cb = wrap.querySelector('input[type="checkbox"]');
    if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new win.Event('change', { bubbles: true })); }
    await sleep(40);
    wrap = dwBlock();
    assert(renameFields(wrap).length === 1, 'one rename field at count 1');
    const countInput = wrap.querySelector('input[type="number"]');
    assert(countInput && countInput.classList.contains('input-count'), 'count input has dedicated width class');
    countInput.value = '3';
    countInput.dispatchEvent(new win.Event('input', { bubbles: true })); // aucun blur/change
    await sleep(40);
    wrap = dwBlock();
    assert(renameFields(wrap).length === 3, 'rename fields follow count on input alone, got ' + renameFields(wrap).length);
    const minusBtn = Array.from(wrap.querySelectorAll('button')).find((b) => b.textContent === '−');
    assert(minusBtn, 'minus stepper present');
    minusBtn.click();
    await sleep(40);
    wrap = dwBlock();
    assert(renameFields(wrap).length === 2, 'stepper down reduces rename fields live, got ' + renameFields(wrap).length);
    dom.window.close();
  });

  await test('support character can attach to a bodyguard like a leader', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const boot = win.__BOOT__;
    const datasheets = boot.rules.datasheets || [];
    const byId = {};
    datasheets.forEach((d) => { byId[d.id] = d; });
    const abilityNames = (d) => ((d && d.abilities) || []).map((a) => a.name);
    const mapping = (boot.overrides.leaders || []).find((m) => {
      const leader = byId[m.leaderId];
      const body = byId[m.attachedId];
      return leader && body && leader.faction === 'SM' && body.faction === 'SM'
        && abilityNames(leader).includes('Support') && !abilityNames(leader).includes('Leader')
        && !/\(proxy/i.test(leader.name) && !/\(proxy/i.test(body.name);
    });
    assert(mapping, 'Support mapping present in Wahapedia leader data');
    const leaderDs = byId[mapping.leaderId];
    const bodyDs = byId[mapping.attachedId];
    function checkboxFor(name) {
      const label = Array.from(doc.querySelectorAll('label.choice')).find((l) => l.textContent.includes(name + ' ('));
      assert(label, 'unit checkbox not found: ' + name);
      const elCb = label.querySelector('input[type="checkbox"]');
      assert(elCb, 'checkbox control not found: ' + name);
      return elCb;
    }
    clickByText(doc, 'Nouvelle bataille');
    await sleep(30);
    let bodyCheckbox = checkboxFor(bodyDs.name);
    if (!bodyCheckbox.checked) { bodyCheckbox.click(); await sleep(20); }
    let leaderCheckbox = checkboxFor(leaderDs.name);
    if (!leaderCheckbox.checked) { leaderCheckbox.click(); await sleep(20); }
    const attachLabel = Array.from(doc.querySelectorAll('.field-label')).find((l) => l.textContent === 'Support attaché à…');
    assert(attachLabel, 'support attachment selector shown');
    const attachSelect = attachLabel.parentElement.querySelector('select');
    assert(attachSelect, 'support attachment select control');
    assert(Array.from(attachSelect.options).some((o) => o.value === mapping.attachedId), 'eligible bodyguard listed for support');
    attachSelect.value = mapping.attachedId;
    attachSelect.dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(20);
    clickByText(doc, 'Lancer la bataille');
    await sleep(40);
    const saved = JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const support = (saved.units || []).find((u) => u.datasheetId === mapping.leaderId);
    const bodyguard = (saved.units || []).find((u) => u.datasheetId === mapping.attachedId && !u.attachedTo);
    assert(support && bodyguard, 'support and bodyguard created');
    assert(support.attachedTo === bodyguard.id, 'support attached to selected bodyguard');
    assert(support.leaderRole === 'Support', 'attached role recorded as Support, got ' + support.leaderRole);
    assert(doc.body.textContent.includes('Support :'), 'roster flag shows the Support role (not Leader)');
    dom.window.close();
  });

  await test('campaign pool name preloads in picker and can be cleared back to official name', async () => {
    const seededCampaign = {
      version: 2, campaignId: 'ruche-de-cendre', missionIndex: 1, requisition: 0, results: {},
      pool: [{
        datasheetId: '000000231', instanceId: 'unit-000000231#1', name: 'Deathwing Knights',
        displayName: 'Garde Vet', customName: 'Garde Vet', xp: 10, rank: 'recrue',
        woundsBonus: 0, kills: 0, missions: 1, honours: [], casualty: false
      }, {
        datasheetId: '000000231', instanceId: 'unit-000000231#2', name: 'Deathwing Knights',
        displayName: 'Garde Beta', customName: 'Garde Beta', xp: 4, rank: 'recrue',
        woundsBonus: 0, kills: 0, missions: 1, honours: [], casualty: false
      }],
      hive: { threatLevel: 0, adaptations: [], losses: 0, survivors: 0, reinforcements: [], mutations: [], history: [] }
    };
    const dom = new JSDOM(html, {
      runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/',
      beforeParse(w) { w.localStorage.setItem('ffh-mind.campaign.v1', JSON.stringify(seededCampaign)); }
    });
    await new Promise((r) => setTimeout(r, 80));
    const win = dom.window;
    const doc = win.document;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    clickByText(doc, 'Nouvelle bataille');
    await sleep(40);
    function dwBlock() {
      return Array.from(doc.querySelectorAll('.choice-block')).find((w) => {
        const lab = w.querySelector('.label');
        return lab && lab.textContent.includes('Deathwing Knights (');
      });
    }
    let wrap = dwBlock();
    assert(wrap, 'Deathwing Knights picker block');
    const cb = wrap.querySelector('input[type="checkbox"]');
    if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new win.Event('change', { bubbles: true })); }
    await sleep(40);
    wrap = dwBlock();
    let nameInputs = Array.from(wrap.querySelectorAll('input[type="text"]')).filter((i) => String(i.placeholder || '').includes('Nom officiel'));
    assert(nameInputs.length === 1, 'one rename field at count 1, got ' + nameInputs.length);
    assert(nameInputs[0].value === 'Garde Vet', 'pool custom name preloaded into picker, got "' + nameInputs[0].value + '"');
    // Expansion après préchargement : le nouveau slot doit être préchargé depuis le pool (pas effacé au lancement).
    const countInput = wrap.querySelector('input[type="number"]');
    assert(countInput, 'count input in campaign picker');
    countInput.value = '2';
    countInput.dispatchEvent(new win.Event('input', { bubbles: true }));
    countInput.dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(40);
    wrap = dwBlock();
    nameInputs = Array.from(wrap.querySelectorAll('input[type="text"]')).filter((i) => String(i.placeholder || '').includes('Nom officiel'));
    assert(nameInputs.length === 2, 'two rename fields at count 2, got ' + nameInputs.length);
    assert(nameInputs[1].value === 'Garde Beta', 'second pool name preloaded on expansion, got "' + nameInputs[1].value + '"');
    nameInputs[0].value = '';
    nameInputs[0].dispatchEvent(new win.Event('input', { bubbles: true }));
    nameInputs[0].dispatchEvent(new win.Event('change', { bubbles: true }));
    await sleep(20);
    clickByText(doc, 'Lancer la bataille');
    await sleep(50);
    const saved = JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
    const copies = (saved.units || []).filter((u) => u.datasheetId === '000000231');
    assert(copies.length === 2, 'two Deathwing copies fielded, got ' + copies.length);
    assert(!copies[0].customName, 'cleared picker name removes custom name in battle, got "' + copies[0].customName + '"');
    assert(String(copies[0].displayName || '').indexOf('Garde Vet') === -1, 'official name restored after clearing');
    assert(copies[1].customName === 'Garde Beta', 'expanded copy keeps its preloaded pool name, got "' + copies[1].customName + '"');
    const savedCamp = JSON.parse(win.localStorage.getItem('ffh-mind.campaign.v1') || '{}');
    const entry = (savedCamp.pool || []).find((e) => e.instanceId === 'unit-000000231#1');
    assert(entry, 'pool entry still present');
    assert(!entry.customName, 'pool custom name cleared by picker, got "' + entry.customName + '"');
    const entry2 = (savedCamp.pool || []).find((e) => e.instanceId === 'unit-000000231#2');
    assert(entry2 && entry2.customName === 'Garde Beta', 'second pool name preserved on expansion launch, got "' + (entry2 && entry2.customName) + '"');
    dom.window.close();
  });

  await test('wounds hit bodyguard models before attached leader', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 20));
    dom.window.__BOOT__ = { rules: { datasheets: [], detachments: [], missions: [], meta: {} }, overrides: { leaders: [] } };
    const engineSrc = fs.readFileSync(path.join(ROOT, 'src', 'engine.js'), 'utf8');
    const terrainSrc = fs.readFileSync(path.join(ROOT, 'src', 'terrain.js'), 'utf8');
    const aiSrc = fs.readFileSync(path.join(ROOT, 'src', 'ai.js'), 'utf8');
    const campaignSrc = fs.readFileSync(path.join(ROOT, 'src', 'campaign.js'), 'utf8');
    const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8')
      .replace(/\}\)\(\);\s*$/, 'window.__applyDamageWithAttached = applyDamageWithAttached;\n})();');
    dom.window.eval(engineSrc + '\n' + terrainSrc + '\n' + aiSrc + '\n' + campaignSrc + '\n' + appSrc);
    const applyDamage = dom.window.__applyDamageWithAttached;
    assert(typeof applyDamage === 'function', 'internal damage resolver available in isolated test');
    function unit(id, name, wounds) {
      return { id, name, side: 'SM', datasheetId: id, woundsRemaining: wounds, woundsPerModel: 1, modelsStart: wounds, modelCount: wounds, status: 'active', pos: { x: 50, y: 50 } };
    }
    function battleWith(bodyguardWounds, leaderWounds) {
      const bodyguard = unit('bodyguard', 'Garde', bodyguardWounds);
      const leader = unit('leader', 'Capitaine', leaderWounds);
      leader.attachedTo = bodyguard.id;
      return { units: [bodyguard, leader], log: [], campaignMission: false };
    }

    let battle = battleWith(4, 1);
    assert(applyDamage(battle, battle.units[0], 3, null) === 3, 'three wounds applied');
    assert(battle.units[0].woundsRemaining === 1, 'bodyguard keeps one wound first');
    assert(battle.units[1].woundsRemaining === 1, 'leader untouched until bodyguard has no wounds');
    assert(battle.units[1].attachedTo === 'bodyguard', 'leader remains attached while bodyguard alive');

    battle = battleWith(4, 1);
    applyDamage(battle, battle.units[0], 4, null);
    assert(battle.units[0].woundsRemaining === 0 && battle.units[0].status === 'destroyed', 'bodyguard destroyed first');
    assert(battle.units[1].woundsRemaining === 1, 'leader not hit before bodyguard destruction');
    assert(!battle.units[1].attachedTo, 'surviving leader separated after bodyguard destruction');

    battle = battleWith(4, 1);
    applyDamage(battle, battle.units[0], 5, null);
    assert(battle.units[0].woundsRemaining === 0 && battle.units[1].woundsRemaining === 0, 'overflow wound allocated to leader after bodyguard');
    assert(battle.units[1].status === 'destroyed', 'leader destroyed only after bodyguard wounds');
    dom.window.close();
  });

  await test('movement contours scenery, supports bends, preserves maximum, and Fly ignores terrain', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 20));
    dom.window.__BOOT__ = {
      rules: { datasheets: [
        { id: 'walker', name: 'Walker', models: [{ M: '12"' }], keywords: [] },
        { id: 'flyer', name: 'Flyer', models: [{ M: '12"' }], keywords: ['Fly'] }
      ], detachments: [], missions: [], meta: {} },
      overrides: { leaders: [] }
    };
    const src = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
    const appSrc = src('app.js').replace(/\}\)\(\);\s*$/, 'window.__state = state; window.__finalizeMove = finalizeMove;\n})();');
    dom.window.eval(src('engine.js') + '\n' + src('terrain.js') + '\n' + src('ai.js') + '\n' + src('campaign.js') + '\n' + appSrc);
    const finalizeMove = dom.window.__finalizeMove;
    const state = dom.window.__state;
    assert(typeof finalizeMove === 'function' && state, 'movement test internals');
    const table = { w: 30, h: 30 };
    const terrain = [{ id: 'wall', type: 'building', cx: 7, cy: 15, w: 4, h: 4, rot: 0 }];
    function freshUnit(datasheetId) {
      return { id: 'unit', side: 'SM', datasheetId, name: 'Unit', status: 'active', woundsRemaining: 1, woundsPerModel: 1, modelsStart: 1, pos: { x: 2 / table.w * 100, y: 15 / table.h * 100 }, turn: { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, action: '', movedInches: 0, advanceRoll: 0, moveHistory: [] } };
    }
    function freshBattle(unit) { return { table, terrain, units: [unit], log: [], round: 1, phase: 'player', playerStep: 'move' }; }

    let unit = freshUnit('walker');
    let battle = freshBattle(unit);
    state.battle = battle;
    state.ui.lastMove = null;
    terrain[0].w = 2; terrain[0].h = 2; // scénario détour strictement dans le budget
    const destinationAround = { x: 12 / table.w * 100, y: 15 / table.h * 100 };
    const start = { x: unit.pos.x, y: unit.pos.y };
    let result = finalizeMove(battle, unit, start, destinationAround, 'move');
    assert(result.ok, 'unit contours obstacle: ' + (result.error || ''));
    const history = unit.turn.moveHistory[unit.turn.moveHistory.length - 1];
    assert(history.dist > 10, 'detour has bends / longer curved route rather than blocked straight line');
    assert(history.dist <= 12, 'detour preserves maximum movement');
    assert(unit.turn.movedInches === history.dist, 'actual travelled length counts against maximum, not straight-line shortcut');

    // Un trajet multi-segments reste autorisé tant que la distance totale reste <= maximum.
    unit = freshUnit('walker');
    battle = freshBattle(unit); battle.terrain = []; state.battle = battle; state.ui.lastMove = null;
    const original = { x: unit.pos.x, y: unit.pos.y };
    const firstTarget = { x: original.x + (2 / table.w * 100), y: original.y };
    result = finalizeMove(battle, unit, original, firstTarget, 'move');
    assert(result.ok, 'first curve/elbow segment');
    const mid = { x: unit.pos.x, y: unit.pos.y };
    const secondTarget = { x: mid.x, y: mid.y + (2 / table.h * 100) };
    result = finalizeMove(battle, unit, mid, secondTarget, 'move');
    assert(result.ok, 'second curve/elbow segment');
    assert(unit.turn.moveHistory.length === 2, 'multiple movement segments stored');
    assert(Math.abs(unit.turn.movedInches - 4) < 0.05, 'segments share total movement budget');
    const tooFarTarget = { x: unit.pos.x + ((12 / table.w * 100)), y: unit.pos.y };
    result = finalizeMove(battle, unit, { x: unit.pos.x, y: unit.pos.y }, tooFarTarget, 'move');
    assert(result.ok, 'a move past the remaining budget is truncated, never cancelled: ' + (result.error || ''));
    assert(unit.turn.movedInches <= 12 + 0.05, 'truncation never exceeds the total maximum');
    assert(Math.abs(unit.turn.movedInches - 12) < 0.1, 'truncated exactly at the remaining budget');

    // Fly ignore le décor infranchissable en chemin, mais ne peut pas terminer dans un obstacle.
    unit = freshUnit('flyer');
    battle = freshBattle(unit); state.battle = battle; state.ui.lastMove = null;
    const acrossObstacle = { x: 12 / table.w * 100, y: 15 / table.h * 100 };
    result = finalizeMove(battle, unit, { x: unit.pos.x, y: unit.pos.y }, acrossObstacle, 'move');
    assert(result.ok, 'Fly can move through scenery without needing a detour: ' + (result.error || ''));

    unit = freshUnit('flyer');
    battle = freshBattle(unit); state.battle = battle; state.ui.lastMove = null;
    const insideObstacle = { x: 7 / table.w * 100, y: 15 / table.h * 100 };
    result = finalizeMove(battle, unit, { x: unit.pos.x, y: unit.pos.y }, insideObstacle, 'move');
    assert(!result.ok, 'Fly cannot end inside blocking scenery');
    dom.window.close();
  });

  await test('Tyranid pathfinding contours obstacles, avoids stacking, honors Fly', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 20));
    dom.window.__BOOT__ = {
      rules: { datasheets: [
        { id: 'walker', name: 'Walker', models: [{ M: '12"' }], keywords: [], composition: '1 model' },
        { id: 'flyer', name: 'Flyer', models: [{ M: '12"' }], keywords: ['Fly'], composition: '1 model' }
      ], detachments: [], missions: [], meta: {} },
      overrides: { leaders: [] }
    };
    const src = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
    const appSrc = src('app.js').replace(/\}\)\(\);\s*$/, 'window.__state=state; window.__aiMoveUnit=aiMoveUnit; window.__unitOverlapsOther=unitOverlapsOther; window.__repairTyranidSeparation=repairTyranidSeparation;\n})();');
    dom.window.eval(src('engine.js') + '\n' + src('terrain.js') + '\n' + src('ai.js') + '\n' + src('campaign.js') + '\n' + appSrc);
    const aiMoveUnit = dom.window.__aiMoveUnit;
    const unitOverlapsOther = dom.window.__unitOverlapsOther;
    const repairTyranidSeparation = dom.window.__repairTyranidSeparation;
    const state = dom.window.__state;
    assert(typeof aiMoveUnit === 'function' && typeof unitOverlapsOther === 'function' && typeof repairTyranidSeparation === 'function' && state, 'Tyranid test internals');
    const table = { w: 30, h: 30 };
    const terrain = [{ id: 'wall', type: 'building', cx: 7, cy: 15, w: 4, h: 4, rot: 0 }];
    function tyr(id, x, y, datasheetId) {
      return { id, name: id, side: 'TYR', datasheetId: datasheetId || 'walker', woundsRemaining: 1, woundsPerModel: 1, modelsStart: 1, modelCount: 1, status: 'active', pos: { x: x / table.w * 100, y: y / table.h * 100 }, turn: { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, action: '', movedInches: 0, advanceRoll: 0, moveHistory: [] } };
    }
    function runWith(unit, obstacleTerrain) {
      const battle = { table, terrain: obstacleTerrain, units: [unit], objectives: [{ id: 'obj', name: 'Goal', x: 12 / table.w * 100, y: 15 / table.h * 100 }], log: [], round: 1, phase: 'tyranid' };
      state.battle = battle;
      aiMoveUnit(battle, unit, { kind: 'move-objective', objId: 'obj', profile: 'SWARM' });
      return battle;
    }

    const blockedUnit = tyr('walker-unit', 2, 15);
    runWith(blockedUnit, terrain);
    assert(blockedUnit.pos.x > 2 / table.w * 100, 'blocked unit advances');
    assert(dom.window.FFHMTerrain.movementBlocked({ x: 2, y: 15 }, { x: 12, y: 15 }, terrain, { flying: false }).blocked, 'obstacle really blocks direct route');
    const noOverlap = (b, u) => !unitOverlapsOther(u, u.pos, b, (o) => o.side === 'TYR');
    assert(noOverlap({ units: [blockedUnit] }, blockedUnit), 'no scenery/unit overlap invariant helper');

    const flyUnit = tyr('fly-unit', 2, 15, 'flyer');
    runWith(flyUnit, terrain);
    assert(flyUnit.pos.x > 2 / table.w * 100, 'Fly unit advances');
    assert(!dom.window.FFHMTerrain.movementBlocked({ x: 2, y: 15 }, { x: 12, y: 15 }, terrain, { flying: true }).blocked, 'Fly ignores terrain obstruction');
    assert(dom.window.FFHMTerrain.movementBlocked({ x: 2, y: 15 }, { x: 12, y: 15 }, terrain, { flying: false }).blocked, 'non-flying remains blocked');

    const a = tyr('a', 10, 10); const b = tyr('b', 10, 10);
    const separationBattle = { table, terrain: [], units: [a, b], log: [] }; state.battle = separationBattle;
    assert(unitOverlapsOther(a, a.pos, separationBattle, (o) => o.side === 'TYR'), 'stacked Tyranids detected');
    repairTyranidSeparation(separationBattle);
    assert(!unitOverlapsOther(a, a.pos, separationBattle, (o) => o.side === 'TYR'), 'unit A no longer stacked');
    assert(!unitOverlapsOther(b, b.pos, separationBattle, (o) => o.side === 'TYR'), 'unit B no longer stacked');
    dom.window.close();
  });

  await test('rendered bases place attached leader without stacking inside or outside unit', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    await new Promise((r) => setTimeout(r, 20));
    dom.window.__BOOT__ = { rules: { datasheets: [], detachments: [], missions: [], meta: {} }, overrides: { leaders: [] } };
    const src = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
    const appSrc = src('app.js').replace(/\}\)\(\);\s*$/, 'window.__renderUnitBases=renderUnitBases; window.__modelsOverlap=modelsOverlap;\n})();');
    dom.window.eval(src('engine.js') + '\n' + src('terrain.js') + '\n' + src('ai.js') + '\n' + src('campaign.js') + '\n' + appSrc);
    const renderUnitBases = dom.window.__renderUnitBases;
    const modelsOverlap = dom.window.__modelsOverlap;
    assert(typeof renderUnitBases === 'function' && typeof modelsOverlap === 'function', 'render test internals');
    function unit(id, side, attachedTo) { return { id, name: id, side, datasheetId: id, status: 'active', woundsRemaining: 1, woundsPerModel: 1, modelsStart: 1, modelCount: 1, pos: { x: 50, y: 50 }, attachedTo: attachedTo || null }; }
    const bodyguard = unit('bodyguard', 'SM');
    const leader = unit('leader', 'SM', 'bodyguard');
    const svg = docSvg(dom);
    renderUnitBases({ units: [bodyguard, leader] }, svg, 30, 30, null);
    const bases = Array.from(svg.querySelectorAll('.unit-base')).map((shape) => ({ cx: Number(shape.getAttribute('cx')), cy: Number(shape.getAttribute('cy')), r: Number(shape.getAttribute('r')) }));
    assert(bases.length === 2, 'bodyguard + leader bases rendered once each');
    for (let i = 0; i < bases.length; i += 1) for (let j = i + 1; j < bases.length; j += 1) assert(!modelsOverlap(bases[i], bases[j]), 'rendered bases do not overlap');
    assert(svg.querySelectorAll('[data-base-for="leader"]').length === 0, 'no separate leader cluster');
    dom.window.close();
  });

  function docSvg(dom) { return dom.window.document.createElementNS('http://www.w3.org/2000/svg', 'svg'); }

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
    assert(data.version === 6 || data.version === 5, 'v6 save (or migrated v5)');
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

  await test('map lock still permits dragging units', async () => {
    const dom = await newDeployDom(html);
    const win = dom.window;
    const doc = win.document;
    const originalGetRect = win.HTMLElement.prototype.getBoundingClientRect;
    win.HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.id === 'game-board') return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON() { return {}; } };
      return originalGetRect.call(this);
    };
    try {
      clickByText(doc, 'Verrouiller la carte');
      const mark = doc.querySelector('.marker-unit.draggable');
      assert(mark, 'draggable unit while map locked');
      const unitId = mark.dataset.unitId;
      const readUnit = () => {
        const saved = JSON.parse(win.localStorage.getItem('ffh-mind.battle.v5') || '{}');
        return (saved.units || []).find((u) => u.id === unitId);
      };
      const originalPos = { ...(readUnit() ? readUnit().pos : { x: 0, y: 0 }) };
      const currentX = parseFloat(mark.style.left) || originalPos.x;
      const currentY = parseFloat(mark.style.top) || originalPos.y;
      firePointer(win, mark, 'pointerdown', currentX, currentY);
      firePointer(win, win, 'pointermove', currentX + 8, currentY);
      firePointer(win, win, 'pointerup', currentX + 8, currentY);
      const movedPos = readUnit() ? readUnit().pos : originalPos;
      assert(movedPos.x !== originalPos.x || movedPos.y !== originalPos.y, 'unit moved while map locked');
    } finally {
      win.HTMLElement.prototype.getBoundingClientRect = originalGetRect;
      dom.window.close();
    }
  });

  await test('view scroll is preserved when selecting units', async () => {
    const dom = new JSDOM(html, { runScripts: 'dangerously', resources: 'usable', url: 'http://localhost/' });
    const win = dom.window;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    await sleep(80);
    const doc = win.document;
    clickByText(doc, 'Nouvelle bataille');
    await sleep(30);

    let scrollToCall = null;
    win.scrollTo = (x, y) => { scrollToCall = [x, y]; };
    for (const [name, value] of [['pageXOffset', 0], ['pageYOffset', 240], ['scrollX', 0], ['scrollY', 240]]) {
      Object.defineProperty(win, name, { value, configurable: true });
    }

    const unitCheckbox = doc.querySelector('.choice-block input[type="checkbox"]');
    assert(unitCheckbox, 'unit checkbox in roster');
    unitCheckbox.checked = true;
    unitCheckbox.dispatchEvent(new win.Event('change', { bubbles: true }));
    assert(scrollToCall, 'scroll restored after roster rebuild');
    assert(scrollToCall[0] === 0 && scrollToCall[1] === 240, 'roster selection keeps scroll position');

    const domBattle = await newDeployDom(html);
    const battleDoc = domBattle.window.document;
    let battleScrollToCall = null;
    domBattle.window.scrollTo = (x, y) => { battleScrollToCall = [x, y]; };
    for (const [name, value] of [['pageXOffset', 0], ['pageYOffset', 240], ['scrollX', 0], ['scrollY', 240]]) {
      Object.defineProperty(domBattle.window, name, { value, configurable: true });
    }
    const detailsBtn = Array.from(battleDoc.querySelectorAll('button')).find((b) => b.textContent.includes('Détails'));
    assert(detailsBtn, 'unit details button');
    detailsBtn.click();
    assert(battleScrollToCall, 'scroll restored after full render');
    assert(battleScrollToCall[0] === 0 && battleScrollToCall[1] === 240, 'unit details keeps scroll position');
    dom.window.close();
    domBattle.window.close();
  });

  await test('map lock blocks map movement without blocking unit interaction', async () => {
    const dom = await newDeployDom(html);
    const doc = dom.window.document;
    assert(Array.from(doc.querySelectorAll('.marker-unit.draggable')).length > 0, 'draggable units before lock');
    clickByText(doc, 'Verrouiller la carte');
    const viewport = doc.querySelector('#board-viewport');
    assert(viewport, 'board viewport');
    assert(viewport.classList.contains('map-locked'), 'locked class');
    assert(Array.from(doc.querySelectorAll('.marker-unit.draggable')).length > 0, 'draggable units while map locked');
    const lockBtn = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Déverrouiller la carte'));
    assert(lockBtn, 'unlock button');
    assert(lockBtn.getAttribute('aria-pressed') === 'true', 'aria-pressed true');
    const zoomIn = Array.from(doc.querySelectorAll('button')).find((b) => b.title === 'Zoomer');
    const zoomOut = Array.from(doc.querySelectorAll('button')).find((b) => b.title === 'Dézoomer');
    const recenter = Array.from(doc.querySelectorAll('button')).find((b) => b.textContent.includes('Recentrer'));
    assert(zoomIn && zoomIn.disabled, 'zoom in disabled');
    assert(zoomOut && zoomOut.disabled, 'zoom out disabled');
    assert(recenter && recenter.disabled, 'recenter disabled');

    const marker = doc.querySelector('.marker-unit');
    assert(marker, 'unit marker while locked');
    const unitId = marker.dataset.unitId;
    marker.click();
    const selected = Array.from(doc.querySelectorAll('.marker-unit.selected-marker')).find((m) => m.dataset.unitId === unitId);
    assert(selected, 'unit selection while map locked');

    const uiRaw = dom.window.localStorage.getItem('ffh-mind.ui.v1') || '{}';
    assert(!Object.prototype.hasOwnProperty.call(JSON.parse(uiRaw), 'mapLocked'), 'mapLocked not persisted');
    clickByText(doc, 'Déverrouiller la carte');
    assert(!doc.querySelector('#board-viewport').classList.contains('map-locked'), 'unlocked class removed');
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

  await test('hive progression: threat, mutations, reinforcements, old-save normalization', async () => {
    const C = require(path.join(ROOT, 'src', 'campaign.js'));
    const camp = C.newCampaign();
    delete camp.hive.mutations; // simulate an old save
    camp.hive.threatLevel = 4;
    const mk = (side, dsId, alive) => ({ side, datasheetId: dsId, name: dsId, woundsRemaining: alive ? 1 : 0, modelsStart: 1, woundsPerModel: 1 });
    const battle = {
      missionId: 'm1', round: 3, missionIndex: 1,
      score: { SM: 30, TYR: 10 },
      units: [mk('SM', 'sm1', true), mk('TYR', 'tyr1', true), mk('TYR', 'tyr2', false), mk('TYR', 'tyr3', false)]
    };
    const summary = C.endMission(camp, battle, { outcome: 'win', objectivesHeld: 1 });
    assert(summary.hiveThreat === 5, 'threat +1 (win): ' + summary.hiveThreat);
    assert(Array.isArray(camp.hive.mutations) && camp.hive.mutations.length === 1, 'mutation unlocked at threat 5');
    assert(camp.hive.reinforcements.length === 2, 'two destroyed datasheets reinforced');
    assert(camp.hive.reinforcements.every((r) => r.count === 1), 'reinforcement count starts at 1');
    const battle2 = { missionId: 'm2', round: 2, missionIndex: 2, score: { SM: 10, TYR: 0 }, units: [mk('SM', 'sm1', true), mk('TYR', 'tyr2', false)] };
    C.endMission(camp, battle2, { outcome: 'win', objectivesHeld: 0 });
    const r2 = camp.hive.reinforcements.find((r) => r.datasheetId === 'tyr2');
    assert(r2 && r2.count === 2, 'reinforcement count increments: ' + JSON.stringify(camp.hive.reinforcements));
    const s3 = C.endMission(camp, battle2, { outcome: 'draw', objectivesHeld: 0 });
    s3.hiveReinforcements[0].count = 999;
    assert(camp.hive.reinforcements[0].count !== 999, 'returned reinforcements are copies');
  });

  await test('engine edge-to-edge distance hook drives engagement checks', async () => {
    const E = require(path.join(ROOT, 'src', 'engine.js'));
    const table = { w: 44, h: 30 };
    const a = { side: 'SM', pos: { x: 50, y: 50 }, woundsRemaining: 2, woundsPerModel: 2, status: 'active' };
    // 10" de distance centre à centre sur la table 44x30 (1% x = 0.44", 1% y = 0.3")
    const b = { side: 'TYR', pos: { x: 50 + 10 / 0.44, y: 50 }, woundsRemaining: 2, woundsPerModel: 2, status: 'active' };
    const battle = { table, units: [a, b] };
    E.setEdgeDistanceFn(null);
    assert(!E.isEngaged(a, battle), 'not engaged at 10" center-to-center');
    E.setEdgeDistanceFn(() => 1.5);
    assert(E.isEngaged(a, battle), 'engaged when edge distance is 1.5"');
    assert(E.engagedWith(a, battle).length === 1, 'engagedWith uses the hook');
    E.setEdgeDistanceFn(null);
    assert(!E.isEngaged(a, battle), 'hook reset restores center distance');
    // Géométrie exacte socle-à-socle : jamais plus courte que la vraie distance entre cercles.
    const two32 = E.minBaseDistance([{ cx: 0, cy: 0, r: 0.63 }], [{ cx: 3, cy: 3, r: 0.63 }]);
    assert(Math.abs(two32 - (Math.sqrt(18) - 1.26)) < 1e-9, 'exact closest-circle distance, got ' + two32);
    assert(E.minBaseDistance([{ cx: 0, cy: 0, r: 1 }], [{ cx: 1, cy: 0, r: 1 }]) === 0, 'overlap clamps to 0');
    assert(E.minBaseDistance([], []) === Infinity, 'no models = Infinity');
  });

  await test('tyranid AI: charge odds and objective decisions are wired', async () => {
    const AI = require(path.join(ROOT, 'src', 'ai.js'));
    assert(Math.abs(AI.chargeChance(7) - 21 / 36) < 1e-9, 'charge 7" = 21/36');
    assert(AI.chargeChance(2) === 1, 'charge 2" always succeeds');
    assert(AI.chargeChance(13) === 0, 'charge 13" impossible');
    const w = {
      unit: { id: 'u1', x: 0, y: 0, side: 'TYR' }, profile: AI.PROFILES.SWARM, move: 6,
      canShoot: false, canCharge: false, enemies: [],
      objectives: [{ id: 'o1', name: 'Obj 1', x: 10, y: 0, holder: 'SM', dist: 5 }],
      allies: [], synapseNearby: true, difficulty: 'normal', rand: () => 0.99
    };
    const dec = AI.decide(w);
    // Refonte proactive : l'objectif peut être servi par move-objective (legacy) ou move-intent vers l'objectif.
    assert(dec.kind === 'move-objective' && dec.objId === 'o1' || dec.kind === 'move-intent' && dec.dest && Math.hypot(dec.dest.x - 10, dec.dest.y - 0) <= 1, 'objective decision matches the app consumer: ' + dec.kind + ' dest=' + JSON.stringify(dec.dest || null));
    assert(Array.isArray(dec.candidates) && dec.candidates.length >= 1, 'candidates are explained');
    const dec2 = AI.decide(Object.assign({}, w, { canCharge: true, enemies: [{ id: 'e1', name: 'Ennemi', x: 1, y: 0, dist: 7, wounds: 5, value: 3, distToFriends: 10 }] }));
    assert(dec2.profile && dec2.difficulty, 'decision metadata');
    assert(['charge', 'move-objective', 'move-intent', 'hold', 'advance', 'shoot'].indexOf(dec2.kind) !== -1, 'known kind: ' + dec2.kind);
    // Hors portée de tir : tous les profils doivent progresser (jamais hold, jamais NaN).
    Object.keys(AI.PROFILES).forEach((pid) => {
      const far = {
        unit: { id: 't', x: 0, y: 15, side: 'TYR' }, profile: AI.PROFILES[pid], move: 6,
        canShoot: false, canCharge: true, canAdvance: true,
        enemies: [{ id: 'e', name: 'SM', x: 36, y: 15, hasLoS: true, inRange: false, dist: 36, wounds: 10, value: 5 }],
        objectives: [{ id: 'o', name: 'Obj', x: 22, y: 15, holder: 'TYR', dist: 22 }],
        rand: () => 0.99, difficulty: 'normal'
      };
      const dfar = AI.decide(far);
      assert(dfar.candidates.every((c) => isFinite(c.score)), pid + ': finite scores, got ' + dfar.candidates.map((c) => c.score).join(','));
      assert(dfar.kind === 'advance' || dfar.kind === 'move-objective' || dfar.kind === 'move-intent', pid + ' advances out of range, got ' + dfar.kind);
    });
    // Phase de charge : chargeOnly doit déclarer la charge à 8".
    const chargeWorld = {
      unit: { id: 't', x: 0, y: 0, side: 'TYR' }, profile: AI.PROFILES.SWARM, move: 6,
      canShoot: false, canCharge: true, chargeOnly: true,
      enemies: [{ id: 'e', name: 'SM', x: 8, y: 0, hasLoS: true, inRange: false, dist: 8, wounds: 5, value: 3 }],
      objectives: [{ id: 'o', name: 'Obj', x: 2, y: 0, holder: 'SM', dist: 2 }],
      rand: () => 0.99, difficulty: 'normal'
    };
    assert(AI.decide(chargeWorld).kind === 'charge', 'chargeOnly declares charge at 8"');
    // Refonte Ruche : plan collectif — répartition des forces, pas d'envoi massif sur un seul objectif.
    const hiveWorld = {
      difficulty: 'normal', round: 1, roundsTotal: 5,
      units: [
        { id: 't1', side: 'TYR', profile: 'TERMAGANT', x: 10, y: 5 },
        { id: 'h1', side: 'TYR', profile: 'HORMAGAUNT', x: 12, y: 5 },
        { id: 'h2', side: 'TYR', profile: 'HORMAGAUNT', x: 30, y: 5 },
        { id: 'sm1', side: 'SM', profile: 'SWARM', x: 22, y: 25, wounds: 8, models: 5, value: 40 }
      ],
      objectives: [
        { id: 'o1', name: 'Arriere', x: 10, y: 8, holder: 'TYR', smNear: 0, tyrNear: 1, smNearest: 20, tyrNearest: 3, accessible: true },
        { id: 'o2', name: 'Centre', x: 22, y: 15, holder: null, smNear: 0, tyrNear: 0, smNearest: 9, accessible: true },
        { id: 'o3', name: 'Flanc', x: 34, y: 15, holder: 'SM', smNear: 5, tyrNear: 0, smNearest: 2, accessible: true }
      ]
    };
    const hivePlan = AI.planHive(hiveWorld);
    assert(hivePlan.assignments.t1 && hivePlan.assignments.t1.objectiveId === 'o1', 'termagant guards the rear objective: ' + JSON.stringify(hivePlan.assignments.t1));
    const hormaObjectives = new Set([hivePlan.assignments.h1 && hivePlan.assignments.h1.objectiveId, hivePlan.assignments.h2 && hivePlan.assignments.h2.objectiveId].filter(Boolean));
    assert(hormaObjectives.size === 2, 'hormagaunts split across two objectives, got ' + Array.from(hormaObjectives).join(','));
    assert(hivePlan.groups.length >= 2, 'tactical groups formed: ' + hivePlan.groups.map((g) => g.id).join(','));
    // Déplacement proactif d'un profil nommé sans cible à portée (Lictor vers un personnage isolé).
    const lictorWorld = {
      unit: { id: 'lic1', x: 4, y: 5, side: 'TYR' }, profile: 'LICTOR', move: 8,
      canShoot: false, canCharge: true, canAdvance: true, table: { w: 44, h: 30 }, terrain: [],
      intent: { intent: 'ambush', targetId: 'smchar', group: 'infiltration' },
      enemies: [{ id: 'smchar', name: 'Capitaine', x: 34, y: 20, hasLoS: false, inRange: false, dist: 33, wounds: 6, value: 60, isCharacter: true, isolated: true, range: 12 }],
      objectives: [{ id: 'o2', name: 'Centre', x: 22, y: 15, holder: null, dist: 20, value: 28 }],
      rand: () => 0.99, difficulty: 'normal'
    };
    const lictorDec = AI.decide(lictorWorld);
    assert(lictorDec.kind === 'move-intent' || lictorDec.kind === 'advance', 'lictor moves proactively out of range, got ' + lictorDec.kind);
    assert(lictorDec.intent && lictorDec.intent.kind === 'ambush', 'lictor decision carries its infiltration intent');
    // Concentration ordonnée par le plan : la cible d'intention est priorisée au tir.
    const focusWorld = {
      unit: { id: 'tf1', x: 10, y: 10, side: 'TYR' }, profile: 'GUN', move: 6, maxRange: 24,
      canShoot: true, canCharge: false, canAdvance: true, table: { w: 44, h: 30 }, terrain: [],
      intent: { intent: 'shoot-position', targetId: 'designated', group: 'soutien' },
      enemies: [
        { id: 'designated', name: 'Cible designée', x: 30, y: 10, hasLoS: true, inRange: true, dist: 20, wounds: 10, value: 20, range: 24 },
        { id: 'other', name: 'Autre cible', x: 16, y: 10, hasLoS: true, inRange: true, dist: 6, wounds: 4, value: 20, range: 12 }
      ],
      objectives: [], rand: () => 0.99, difficulty: 'normal'
    };
    assert(AI.decide(focusWorld).targetId === 'designated', 'intent target prioritized in shooting choice');
    // Garde de poste : un Norn Emissary déjà sur son objectif ne court pas après l'ennemi.
    const nornWorld = {
      unit: { id: 'norn1', x: 22, y: 15, side: 'TYR' }, profile: 'NORN-EMISSARY', move: 8, maxRange: 12,
      canShoot: false, canCharge: true, canAdvance: true, table: { w: 44, h: 30 }, terrain: [],
      intent: { intent: 'guard', objectiveId: 'o1', group: 'défense' },
      enemies: [{ id: 'sm1', name: 'Intercessors', x: 22, y: 27, hasLoS: true, inRange: false, dist: 12, wounds: 10, value: 80, range: 24 }],
      objectives: [{ id: 'o1', name: 'Centre', x: 22, y: 15, holder: 'TYR', dist: 0, state: 'tyr', value: 20 }],
      rand: () => 0.99, difficulty: 'normal'
    };
    assert(AI.decide(nornWorld).kind !== 'advance', 'norn emissary holds its assigned objective instead of chasing');
    // Apprentissage observé appliqué aussi aux profils génériques.
    function swarmLearnedWorld(learned) {
      return {
        unit: { id: 'u1', x: 0, y: 0, side: 'TYR' }, profile: 'SWARM', move: 6,
        canShoot: true, canCharge: false, table: { w: 44, h: 30 }, terrain: [], maxRange: 18,
        enemies: [{ id: 'e1', name: 'Cible', x: 10, y: 0, hasLoS: true, inRange: true, dist: 10, wounds: 5, value: 10, learned: learned }],
        objectives: [], rand: () => 0.99, difficulty: 'normal'
      };
    }
    const learned0 = AI.decide(swarmLearnedWorld(0)).candidates.find((c) => c.kind === 'shoot');
    const learned5 = AI.decide(swarmLearnedWorld(5)).candidates.find((c) => c.kind === 'shoot');
    assert(learned5 && learned0 && learned5.score > learned0.score, 'learned bonus applies to generic profiles too');
    // Destination : le score ajusté du danger prime sur le score brut.
    const dangerWorld = {
      unit: { id: 'z1', x: 22, y: 15, side: 'TYR' }, profile: 'ZOANTHROPE', move: 6, maxRange: 24,
      canShoot: false, canCharge: false, canAdvance: true, table: { w: 44, h: 30 }, terrain: [],
      intent: { intent: 'objective', objectiveId: 'oe', group: 'assaut' },
      enemies: [{ id: 'eh', name: 'Dreadnought', x: 38, y: 15, hasLoS: true, inRange: false, dist: 16, wounds: 12, value: 120, range: 12, isVehicle: true, heavy: true }],
      objectives: [
        { id: 'oe', name: 'Est dangeureux', x: 38, y: 15, holder: null, dist: 16, value: 25 },
        { id: 'ow', name: 'Ouest sûr', x: 10, y: 15, holder: null, dist: 12, value: 25 }
      ],
      rand: () => 0.99, difficulty: 'normal'
    };
    const dangerDec = AI.decide(dangerWorld);
    assert(dangerDec.kind === 'move-intent' && String(dangerDec.destLabel || '').includes('Ouest'), 'danger-adjusted destination beats raw-score dangerous destination, got ' + dangerDec.kind + ' ' + (dangerDec.destLabel || ''));
    // Protection d'un organisme synaptique menacé + nettoyage des intentions d'une unité détruite.
    const protectPlan = AI.planHive({
      difficulty: 'normal', round: 1, roundsTotal: 5,
      units: [
        { id: 'nt1', side: 'TYR', profile: 'NEUROTYRANT', x: 20, y: 15, isSynapse: true, name: 'Neurotyrant' },
        { id: 'tg1', side: 'TYR', profile: 'TERMAGANT', x: 18, y: 12, name: 'Termagants' },
        { id: 'er1', side: 'SM', profile: 'SWARM', x: 28, y: 15, range: 24, heavy: true, value: 90, name: 'Eradicators' }
      ],
      objectives: []
    });
    assert(protectPlan.assignments.tg1 && protectPlan.assignments.tg1.intent === 'guard' && protectPlan.assignments.tg1.targetId === 'nt1', 'nearest gaunt assigned to protect threatened synapse: ' + JSON.stringify(protectPlan.assignments.tg1));
    // Protecteur quand le plus proche est DÉJÀ assigné à un objectif : le suivant non assigné prend le relais.
    const protectorPlan2 = AI.planHive({
      difficulty: 'normal', round: 1, roundsTotal: 5,
      units: [
        { id: 'nt1', side: 'TYR', profile: 'NEUROTYRANT', x: 20, y: 15, isSynapse: true, name: 'Neurotyrant' },
        { id: 'tg1', side: 'TYR', profile: 'TERMAGANT', x: 18, y: 12, name: 'Termagants proches' },
        { id: 'tg2', side: 'TYR', profile: 'TERMAGANT', x: 24, y: 18, name: 'Termagants suivants' },
        { id: 'er1', side: 'SM', profile: 'SWARM', x: 28, y: 15, range: 24, heavy: true, value: 90, name: 'Eradicators' }
      ],
      objectives: [{ id: 'o1', name: 'Relique', x: 18, y: 14, holder: null, smNear: 0, tyrNear: 0, smNearest: 15, accessible: true }]
    });
    assert(protectorPlan2.assignments.tg1 && protectorPlan2.assignments.tg1.objectiveId === 'o1', 'nearest gaunt keeps its objective assignment: ' + JSON.stringify(protectorPlan2.assignments.tg1));
    assert(protectorPlan2.assignments.tg2 && protectorPlan2.assignments.tg2.intent === 'guard' && protectorPlan2.assignments.tg2.targetId === 'nt1', 'next free gaunt becomes synapse protector: ' + JSON.stringify(protectorPlan2.assignments.tg2));
    // Objectif abandonné : plus aucun chemin de décision ne doit y envoyer l'unité.
    const abandonedWorld = {
      unit: { id: 'tg9', x: 22, y: 15, side: 'TYR' }, profile: 'TERMAGANT', move: 6, maxRange: 18,
      canShoot: false, canCharge: false, canAdvance: true, table: { w: 44, h: 30 }, terrain: [],
      enemies: [],
      objectives: [{ id: 'o1', name: 'Centre perdu', x: 22, y: 15, holder: 'SM', dist: 0, state: 'abandoned', value: 4 }],
      rand: () => 0.99, difficulty: 'normal'
    };
    assert(AI.decide(abandonedWorld).kind === 'hold', 'abandoned objective is never re-entered by legacy move-objective path');
    const cleanPlan = AI.planHive({ difficulty: 'normal', round: 2, roundsTotal: 5, units: [{ id: 'tg1', side: 'TYR', profile: 'TERMAGANT', x: 18, y: 12 }], objectives: [], previous: protectPlan.assignments });
    assert(!cleanPlan.assignments.nt1, 'destroyed unit intent cleaned at next plan');
    // État abandonné : objectif tenu écrasé par une force très supérieure.
    const abandonedPlan = AI.planHive({
      difficulty: 'normal', round: 1, roundsTotal: 5,
      units: [{ id: 'tg1', side: 'TYR', profile: 'TERMAGANT', x: 22, y: 15 }],
      objectives: [{ id: 'o1', name: 'Centre', x: 22, y: 15, holder: 'TYR', smNear: 12, tyrNear: 1, smNearest: 4, accessible: true }]
    });
    assert(abandonedPlan.objectives[0].state === 'abandoned' && abandonedPlan.objectives[0].slots === 0, 'overwhelmed objective marked abandoned: ' + abandonedPlan.objectives[0].state);
    // Coordination du Swarmlord : une unité d'assaut rejoint son objectif.
    function swarmWorld(withSwarm) {
      const units = [
        { id: 'h1', side: 'TYR', profile: 'HORMAGAUNT', x: 10, y: 5 },
        { id: 'h2', side: 'TYR', profile: 'HORMAGAUNT', x: 12, y: 5 }
      ];
      if (withSwarm) units.push({ id: 'sw1', side: 'TYR', profile: 'SWARMLORD', x: 20, y: 4 });
      return {
        difficulty: 'implacable', round: 1, roundsTotal: 5, units: units,
        objectives: [
          { id: 'o1', name: 'Centre', x: 22, y: 15, holder: null, smNear: 0, tyrNear: 0, smNearest: 9, accessible: true },
          { id: 'o2', name: 'Flanc', x: 36, y: 15, holder: null, smNear: 0, tyrNear: 0, smNearest: 12, accessible: true }
        ]
      };
    }
    const planNoSw = AI.planHive(swarmWorld(false));
    const planSw = AI.planHive(swarmWorld(true));
    const swObj = planSw.assignments.sw1 && planSw.assignments.sw1.objectiveId;
    const hormaOnSw = [planSw.assignments.h1, planSw.assignments.h2].filter((a) => a && a.objectiveId === swObj).length;
    const hormaOnSwNoCoord = !swObj || [planNoSw.assignments.h1, planNoSw.assignments.h2].filter((a) => a && a.objectiveId === swObj).length === 0;
    assert(swObj && hormaOnSw >= 1 && hormaOnSwNoCoord, 'swarmlord coordination concentrates an assault unit on its objective (sw=' + swObj + ', with=' + hormaOnSw + ')');
  });

  await test('campaign pool keeps distinct instances of the same datasheet', async () => {
    const C = require(path.join(ROOT, 'src', 'campaign.js'));
    const camp = C.newCampaign();
    const legacy = C.ensureEntry(camp, 'dsA', 'Unité A');
    assert(legacy && legacy.instanceId, 'new entry gets an instanceId');
    delete legacy.instanceId; // simulate a raw pre-migration save entry
    const adopted = C.ensureEntry(camp, 'dsA', 'Unité A', 'unit-dsA#1');
    assert(adopted === legacy && adopted.instanceId === 'unit-dsA#1', 'legacy entry adopted, not duplicated');
    const second = C.ensureEntry(camp, 'dsA', 'Unité A', 'unit-dsA#2');
    assert(second !== legacy, 'second instance is a distinct entry');
    assert(camp.pool.filter((e) => e.datasheetId === 'dsA').length === 2, 'two pool entries');
    C.gainXp(camp, 'dsA', 10, 'test', 'unit-dsA#2');
    assert((C.entryOf(camp, 'dsA', 'unit-dsA#2') || {}).xp === 10, 'XP credited to the right instance');
    assert((C.entryOf(camp, 'dsA', 'unit-dsA#1') || {}).xp === 0, 'other instance untouched');
    // Fin de mission : deux unités du même datasheet avec poolInstanceId distincts.
    const mk = (inst) => ({ side: 'SM', datasheetId: 'dsA', name: 'Unité A', poolInstanceId: inst, woundsRemaining: 2, modelsStart: 1, woundsPerModel: 2 });
    const battle = { missionId: 'm1', round: 3, missionIndex: 1, score: { SM: 20, TYR: 5 }, units: [mk('unit-dsA#1'), mk('unit-dsA#2')] };
    C.endMission(camp, battle, { outcome: 'win', objectivesHeld: 0 });
    const x1 = (C.entryOf(camp, 'dsA', 'unit-dsA#1') || {}).xp || 0;
    const x2 = (C.entryOf(camp, 'dsA', 'unit-dsA#2') || {}).xp || 0;
    assert(x1 > 0 && x2 > x1, 'endMission credits each instance: ' + x1 + '/' + x2);
  });

  await test('reserves 11e: budget, arrival validation, reposition, teleport, deadline, movement truncation', async () => {
    const E = require(path.join(ROOT, 'src', 'engine.js'));
    // 1-4 budget 50%
    assert(E.reserveBudgetFor(1000) === 500, '1000 => 500');
    assert(E.reserveBudgetFor(2000) === 1000, '2000 => 1000');
    assert(E.reserveLimitViolations({ totalPoints: 1000, reservedPoints: 500 }).length === 0, '500/1000 ok');
    assert(E.reserveLimitViolations({ totalPoints: 1000, reservedPoints: 501 }).length > 0, '501/1000 refused');
    assert(E.reserveLimitViolations({ totalPoints: 2000, reservedPoints: 1000 }).length === 0, '1000/2000 ok');
    assert(E.reserveLimitViolations({ totalPoints: 2000, reservedPoints: 1001 }).length > 0, '1001/2000 refused');

    // 5 Deep Strike round 2 anywhere >8"
    const okDeep = E.arrivalViolations({ round:2, mode:'deepstrike', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:8.1, inEnemyZone:true, enemyZoneForbidden:false, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(okDeep.length === 0, 'deep strike round 2 ok: ' + okDeep.join('|'));
    // 6 Ingress not on edge
    const badEdge = E.arrivalViolations({ round:2, mode:'ingress', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:9, edgeDistance:7, maxEdgeDistance:6, inEnemyZone:false, enemyZoneForbidden:true, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(badEdge.some((r) => /bord/.test(r)), 'ingress edge refused');
    // 7 exact 8" refused
    const exact8 = E.arrivalViolations({ round:2, mode:'ingress', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:8.0, edgeDistance:3, maxEdgeDistance:6, inEnemyZone:false, enemyZoneForbidden:true, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(exact8.some((r) => /8/.test(r)), '8.0" is not allowed');
    // 8 round 1 refused
    const r1 = E.arrivalViolations({ round:1, mode:'deepstrike', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:12, inEnemyZone:false, enemyZoneForbidden:true, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(r1.some((r) => /Trop t/.test(r)), 'round 1 refused');
    // 9 round 3 enemy zone ok (ingress)
    const r3zone = E.arrivalViolations({ round:3, mode:'ingress', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:10, edgeDistance:2, maxEdgeDistance:6, inEnemyZone:true, enemyZoneForbidden:false, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(r3zone.length === 0, 'round 3 enemy zone ok for ingress: ' + r3zone.join('|'));
    // 9b repositioned reserve (maxRound null) may arrive after round 3
    const reproRound4 = E.arrivalViolations({ round:4, mode:'ingress', minRound:4, maxRound:null, minEnemyDistance:8, distanceToNearestEnemy:10, edgeDistance:2, maxEdgeDistance:6, inEnemyZone:true, enemyZoneForbidden:false, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(reproRound4.length === 0, 'repositioned reserve can arrive after round 3: ' + reproRound4.join('|'));
    // 10 round 2 enemy zone refused for ingress
    const r2zone = E.arrivalViolations({ round:2, mode:'ingress', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:10, edgeDistance:2, maxEdgeDistance:6, inEnemyZone:true, enemyZoneForbidden:true, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(r2zone.some((r) => /adverse/.test(r)), 'round 2 enemy zone refused');

    // 11/12/16 traits from real datasheets
    const rules = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'rules.json'), 'utf8'));
    const lion = rules.datasheets.find((d) => d.name === "Le Lion (proxy Lion El'Jonson)");
    const red = rules.datasheets.find((d) => d.name === 'The Red Terror');
    const dwk = rules.datasheets.find((d) => d.name === 'Deathwing Knights');
    const tyr = rules.datasheets.find((d) => d.name === 'Tyrannocyte');
    assert(lion && red && dwk && tyr, 'datasheets present');
    const trLion = E.reserveTraits(lion);
    const trRed = E.reserveTraits(red);
    const trDWK = E.reserveTraits(dwk);
    const trTyr = E.reserveTraits(tyr);
    assert(trLion.deepStrike && trLion.reposition && trLion.repositionPhase === 'command', 'Lion deep strike + reposition command phase');
    assert(trLion.repositionIncludesFirstTurn === true, 'Lion can return including first turn');
    assert(trRed.reposition && trRed.repositionPhase === 'fight', 'Red Terror reposition end of fight');
    assert(trDWK.teleportHomer === true && trDWK.deepStrike === true, 'Deathwing Knights teleport homer + deep strike');
    assert(trTyr.aerialSeeding === true && trTyr.countsAgainstLimit === false && trTyr.arrivalMinRound === 1, 'Tyrannocyte aerial seeding');

    // 13 reserve deadline round 3 destroys initial reserves
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    dom.window.__BOOT__ = { rules: { datasheets: [{ id:'sm1', name:'SM', models:[{M:'6"',T:'4',W:'2',Ld:'6+',Sv:'3+'}], weapons:[], abilities:[], keywords:[], points:100, pointsOptions:[{models:5,points:100}] }], detachments: [], missions: [{ id:'m1', name:'M1', rounds:5, table:{default:'44x30'}, deployment:{sm:{yMin:70,yMax:100},tyr:{yMin:0,yMax:30}}, objectives:[], primary:[] }], meta: {} }, overrides: { leaders: [] } };
    const src = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
    const appSrc = src('app.js').replace(/\}\)\(\);\s*$/, 'window.__state=state; window.__enforceReserveDeadline=enforceReserveDeadline;\n})();');
    dom.window.eval(src('engine.js') + '\n' + src('terrain.js') + '\n' + src('ai.js') + '\n' + src('campaign.js') + '\n' + appSrc);
    const st = dom.window.__state;
    const battle = { round: 3, log: [], table: {w:44,h:30}, terrain:[], objectives:[], reserveTokens:[], units: [ { id:'u1', side:'SM', name:'U1', datasheetId:'sm1', pointsCost:100, status:'active', woundsRemaining:2, modelsStart:1, modelCount:1, woundsPerModel:2, offTable:true, reserve:{kind:'initial', countsAgainstLimit:true, minRound:2, maxRound:3} } ] };
    st.battle = battle;
    const destroyed = dom.window.__enforceReserveDeadline(battle);
    assert(destroyed === 1, 'deadline destroys initial reserve');
    assert(battle.units[0].status === 'destroyed', 'unit destroyed after round 3');

    // 15 Deep Strike invalid cases + Teleport Homer distance
    const badTerrain = E.arrivalViolations({ round:2, mode:'deepstrike', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:12, inEnemyZone:false, enemyZoneForbidden:false, offBoard:false, blockedTerrain:true, overlaps:false });
    assert(badTerrain.some((r) => /obstacle/.test(r)), 'impassable terrain refused');
    const badOverlap = E.arrivalViolations({ round:2, mode:'deepstrike', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:12, inEnemyZone:false, enemyZoneForbidden:false, offBoard:false, blockedTerrain:false, overlaps:true });
    assert(badOverlap.some((r) => /Chevauche/.test(r)), 'overlap refused');
    const badOff = E.arrivalViolations({ round:2, mode:'deepstrike', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:12, inEnemyZone:false, enemyZoneForbidden:false, offBoard:true, blockedTerrain:false, overlaps:false });
    assert(badOff.some((r) => /hors de la table/.test(r)), 'outside table refused');
    const teleOk = E.arrivalViolations({ round:2, mode:'teleport', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:9, teleportDistance:2.5, teleportRange:3, inEnemyZone:false, enemyZoneForbidden:false, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(teleOk.length === 0, 'teleport homer <=3 ok');
    const teleBad = E.arrivalViolations({ round:2, mode:'teleport', minRound:2, maxRound:3, minEnemyDistance:8, distanceToNearestEnemy:9, teleportDistance:3.2, teleportRange:3, inEnemyZone:false, enemyZoneForbidden:false, offBoard:false, blockedTerrain:false, overlaps:false });
    assert(teleBad.some((r) => /Teleport Homer/.test(r)), 'teleport homer >3 refused');

    // 14 offTable cannot move/charge (engine)
    const off = { status:'active', woundsRemaining:2, offTable:true, turn:{} };
    E.beginTurnFlags(off);
    assert(E.canMove(off, { units:[off] }) === false, 'offTable unit cannot move');
    assert(E.canCharge(off, { units:[off] }) === false, 'offTable unit cannot charge');

    // 18-20 truncatePath
    const tr = E.truncatePath([{x:0,y:0},{x:10,y:0}], 6);
    assert(Math.abs(tr.length - 6) < 0.001, 'truncated to 6');
    assert(Math.abs(tr.end.x - 6) < 0.001 && Math.abs(tr.end.y) < 0.001, 'endpoint at 6');
    assert(tr.truncated === true, 'marked truncated');
    const near = E.truncatePath([{x:0,y:0},{x:6.08,y:0}], 6.0);
    assert(Math.abs(near.length - 6.0) < 0.001, 'small overrun truncated to budget');
    const under = E.truncatePath([{x:0,y:0},{x:5.9,y:0}], 6.0);
    assert(Math.abs(under.length - 5.9) < 0.001 && under.truncated === false, 'under budget untouched');
    dom.window.close();
  });


  await test('teleport homer token (percent coords) does not crash reserve arrival suggestion', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    dom.window.__BOOT__ = { rules: { datasheets: [
      { id:'dwk', name:'Deathwing Knights', faction:'SM', keywords:['Infantry'], models:[{M:'5"',T:'5',W:'3',Ld:'6+',Sv:'2+'}], weapons:[], points:250, pointsOptions:[{models:5,points:250}],
        abilities:[{name:'Deep Strike', text:'Deep Strike'},{name:'Teleport Homer', text:"At the start of the battle, you can set up one Teleport Homer token for this unit on the battlefield. If you do, until the end of the battle, you can target this unit with the Rapid Ingress Stratagem for 0CP, but when resolving that Stratagem, you must set this unit up within 3 of that token and not within 9 of any enemy models. That token is then removed."}] },
      { id:'enemy', name:'Enemy', faction:'TYR', keywords:['Infantry'], models:[{M:'6"',T:'4',W:'2',Ld:'6+',Sv:'5+'}], weapons:[], points:100, pointsOptions:[{models:10,points:100}], abilities:[] }
    ], detachments: [], missions: [{ id:'m1', name:'M1', rounds:5, points:500, table:{default:'44x30'}, deployment:{sm:{yMin:70,yMax:100},tyr:{yMin:0,yMax:30}}, objectives:[{id:'o1',name:'Obj',x:50,y:50}], primary:[] }], meta: {} }, overrides: { leaders: [] } };
    const src = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
    const appSrc = src('app.js').replace(/\}\)\(\);\s*$/, "window.__state=state; window.__startReserveArrival=startReserveArrival; window.__reserveArrivalMode=reserveArrivalMode; window.__validateReserveArrival=validateReserveArrival;\n})();");
    dom.window.eval(src('engine.js') + '\n' + src('terrain.js') + '\n' + src('ai.js') + '\n' + src('campaign.js') + '\n' + appSrc);
    const st = dom.window.__state;
    const battle = { missionId:'m1', round:2, phase:'player', playerStep:'move', log:[], terrain:[], objectives:[{id:'o1',name:'Obj',x:50,y:50}], reserveTokens:[{id:'tk1', unitId:'u1', x:20, y:80, round:0, used:false}], units:[
      { id:'u1', side:'SM', name:'Deathwing Knights', datasheetId:'dwk', status:'active', woundsRemaining:15, modelsStart:5, modelCount:5, woundsPerModel:3, offTable:true, pos:{x:0,y:0}, turn:{}, pointsCost:250, reserve:{kind:'initial', deepStrike:true, teleport:true, minRound:2, countsAgainstLimit:true} },
      { id:'e1', side:'TYR', name:'Enemy', datasheetId:'enemy', status:'active', woundsRemaining:10, modelsStart:10, modelCount:10, woundsPerModel:1, offTable:false, pos:{x:70,y:20}, turn:{}, pointsCost:100 }
    ] };
    st.battle = battle;
    // Should not throw (this used to crash on token.pos undefined)
    dom.window.__startReserveArrival(battle, 'u1', {});
    const arr = st.ui.reserveArrival;
    assert(arr && arr.unitId === 'u1', 'reserve arrival state created');
    assert(arr.mode === 'teleport', 'teleport homer mode selected when token exists');
    assert(arr.pos && isFinite(arr.pos.x) && isFinite(arr.pos.y), 'suggested position found');
    const v = dom.window.__validateReserveArrival(battle, battle.units[0], arr.pos, 'teleport');
    assert(v.ok, 'suggested teleport position is legal: ' + (v.reasons||[]).join('|'));
    assert(v.facts.teleportDistance <= 3.0001, 'within 3 inches of token: ' + v.facts.teleportDistance);
    assert(v.facts.distanceToNearestEnemy > 8.0001, '>8 inches from enemy');
    dom.window.close();
  });

  await test('riposte TYR en phase joueur puis combat TYR dans sa phase (meme round)', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { runScripts: 'dangerously', url: 'http://localhost/' });
    dom.window.__BOOT__ = { rules: { datasheets: [
      { id:'sm1', name:'SM Blade', faction:'SM', keywords:['Infantry'], models:[{M:'6"',T:'4',SV:'3+',W:'2',Ld:'6+'}], weapons:[{id:'sw',name:'Sword',type:'Melee',A:'2',WS:'3+',S:'5',AP:'-1',D:'1',keywords:[]}], points:100, pointsOptions:[{models:5,points:100}], abilities:[] },
      { id:'ty1', name:'TYR Claws', faction:'TYR', keywords:['Infantry'], models:[{M:'6"',T:'4',SV:'5+',W:'2',Ld:'7+'}], weapons:[{id:'tw',name:'Claws',type:'Melee',A:'2',WS:'4+',S:'4',AP:'0',D:'1',keywords:[]}], points:100, pointsOptions:[{models:5,points:100}], abilities:[] }
    ], detachments: [], missions: [{ id:'m1', name:'M1', rounds:5, pointsBudget:500, table:{default:'44x30'}, deployment:{sm:{yMin:70,yMax:100},tyr:{yMin:0,yMax:30}}, objectives:[], primary:[] }], meta: {} }, overrides: { leaders: [] } };
    const src = (name) => fs.readFileSync(path.join(ROOT, 'src', name), 'utf8');
    const appSrc = src('app.js').replace(/\}\)\(\);\s*$/, "window.__state=state; window.__startPlayerAttack=startPlayerAttack; window.__resolveHitRoll=resolveHitRoll; window.__resolveWoundRoll=resolveWoundRoll; window.__resolveSaveRoll=resolveSaveRoll; window.__endPlayerTurn=endPlayerTurn; window.__runTyranidPhase=runTyranidPhase; window.__continueTyranidPhase=continueTyranidPhase;\n})();");
    dom.window.eval(src('engine.js') + '\n' + src('terrain.js') + '\n' + src('ai.js') + '\n' + src('campaign.js') + '\n' + appSrc);
    const st = dom.window.__state;
    const E = dom.window.FFHMEngine;
    function turn(){ return {moved:false,advanced:false,fellBack:false,shot:false,charged:false,fought:false,chargeBlocked:false,action:'',movedInches:0,advanceRoll:0,moveHistory:[]}; }
    const battle = { missionId:'m1', round:1, phase:'player', playerStep:'fight', firstTurn:'SM', seed:'rip', _rngState:E.hashSeed('rip'), table:{w:44,h:30}, terrain:[], objectives:[], log:[], score:{SM:0,TYR:0}, cp:{SM:0,TYR:0}, reserveTokens:[], _acted:{}, units:[
      { id:'a', side:'SM', name:'SM Blade', datasheetId:'sm1', status:'active', pos:{x:50,y:50}, woundsRemaining:10, woundsPerModel:2, modelsStart:5, offTable:false, turn:turn(), pointsCost:100 },
      { id:'d', side:'TYR', name:'TYR Claws', datasheetId:'ty1', status:'active', pos:{x:50,y:54}, woundsRemaining:10, woundsPerModel:2, modelsStart:5, offTable:false, turn:turn(), pointsCost:100 }
    ]};
    st.battle = battle;
    // Player fight: SM attacks TYR
    const res = dom.window.__startPlayerAttack(battle,'a','d',0);
    assert(res && res.ok, 'player attack starts');
    let p = battle.pending; assert(p && p.kind==='hit', 'hit pending');
    dom.window.__resolveHitRoll(battle,p,Array(p.count).fill(6));
    p = battle.pending; assert(p && p.kind==='wound', 'wound pending');
    dom.window.__resolveWoundRoll(battle,p,Array(p.count).fill(6));
    // TYR saves auto-resolved by app; TYR should have riposted (or logged reason)
    const logs = () => (battle.log||[]).map(e=>e.text||'');
    const riposteLogs = logs().filter(t=>/riposte/i.test(t));
    assert(riposteLogs.length > 0, 'riposte TYR d?clench?e');
    // Resolve SM save from TYR riposte if pending
    if (battle.pending && battle.pending.kind === 'save') {
      const s2 = battle.pending; dom.window.__resolveSaveRoll(battle,s2,Array(s2.count).fill(6));
    }
    assert(!battle.pending, 'no pending after riposte resolved');
    // Transition to TYR turn (real flow) then TYR fight phase should still let TYR fight in its own phase
    battle.playerStep = 'done';
    dom.window.__endPlayerTurn(battle);
    assert(battle.phase === 'tyranid', 'tyranid phase after player turn');
    dom.window.__runTyranidPhase(battle);
    // if SM save pending from TYR phase attacks, resolve it
    let guard=0;
    while (battle.pending && guard++ < 10) {
      const p3=battle.pending; if (p3.kind==='save') dom.window.__resolveSaveRoll(battle,p3,Array(p3.count).fill(1)); else break;
      if (battle._fightResponse) { battle._fightResponse=null; } // do not block test
      dom.window.__continueTyranidPhase(battle);
    }
    const foughtLog = logs().filter(t=>/TYR Claws attaque/i.test(t));
    assert(foughtLog.length >= 2, 'TYR attacked in riposte and in its own fight phase (count='+foughtLog.length+')');
    dom.window.close();
  });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
