(function () {
  'use strict';

  var E = window.FFHMEngine;
  var T = window.FFHMTerrain;
  var AI = window.FFHMAI;
  var C = window.FFHMCampaign;
  var boot = window.__BOOT__ || {};
  var rules = boot.rules || { detachments: [], datasheets: [], missions: [], meta: {} };
  var overrides = boot.overrides || { leaders: [], options: {}, points: {}, capLimits: {} };

  var STORAGE_KEY = 'ffh-mind.battle.v5'; // legacy key kept to avoid data loss
  var UI_KEY = 'ffh-mind.ui.v1';
  var CAMPAIGN_KEY = 'ffh-mind.campaign.v1';
  var BACKUP_KEY = 'ffh-mind.backups.v1';
  var SAVE_VERSION = 6;
  var CAMPAIGN_VERSION = 2;
  var MAX_BACKUPS = 8;
  var SNAP = 0.5; // inches
  var _activeDragListeners = null;
  var _pendingScrollKey = null;

  var state = {
    screen: 'home',
    battle: null,
    campaign: null,
    ui: {
      tab: 'setup',
      manualDice: true, // player rolls manual by design
      moveUnitId: null,
      drag: null,
      lastMove: null,
      selectedUnitId: null,
      diceInput: '',
      pendingInput: '',
      zoom: 1,
      panX: 0,
      panY: 0,
      mapLocked: false,
      mapFullscreen: false,
      selectedMissionId: null,
      tableSize: '44x30',
      terrainSeed: '',
      editTerrain: false,
      pickedTerrainId: null,
      helpOpen: false,
      editWoundsId: null,
      collapsedUnits: {},
      collapsedSections: {},
      budget: 1000,
      difficulty: 'normal',
      saveError: '',
      saveErrorAt: null,
      saveNotice: ''
    }
  };

  function el(tag, opts, children) {
    var node = document.createElement(tag);
    var o = opts || {};
    if (o.className) node.className = o.className;
    if (o.text !== undefined && o.text !== null) node.textContent = String(o.text);
    if (o.title) node.title = o.title;
    if (o.id) node.id = o.id;
    if (o.type) node.type = o.type;
    if (o.value !== undefined && o.value !== null) node.value = String(o.value);
    if (o.placeholder) node.placeholder = o.placeholder;
    if (o.disabled) node.disabled = true;
    if (o.checked) node.checked = true;
    if (o.role) node.setAttribute('role', o.role);
    if (o.ariaLabel) node.setAttribute('aria-label', o.ariaLabel);
    if (o.min !== undefined && o.min !== null) node.setAttribute('min', String(o.min));
    if (o.max !== undefined && o.max !== null) node.setAttribute('max', String(o.max));
    if (o.step !== undefined && o.step !== null) node.setAttribute('step', String(o.step));
    if (o.accept) node.setAttribute('accept', String(o.accept));
    if (o.style) {
      if (typeof o.style === 'string') { node.style.cssText = o.style; }
      else if (Array.isArray(o.style)) { /* tableau invalide : ignoré (pas de setter indexé CSSStyleProperties) */ }
      else if (typeof o.style.cssText !== 'undefined') { node.style.cssText = o.style.cssText; }
      else {
        Object.keys(o.style).forEach(function (k) {
          if (!k || /^\d+$/.test(k)) return; // clés numériques : interdites sur CSSStyleProperties
          var v = o.style[k];
          if (v === null || v === undefined) return;
          if (k.indexOf('-') !== -1) { node.style.setProperty(k, String(v)); }
          else if (/^[a-zA-Z][a-zA-Z0-9]*$/.test(k)) { try { node.style[k] = v; } catch (e) { /* propriété inconnue ignorée */ } }
        });
      }
    }
    if (o.on) { Object.keys(o.on).forEach(function (evt) { node.addEventListener(evt, o.on[evt]); }); }
    var list = children === undefined ? [] : (Array.isArray(children) ? children : [children]);
    list.forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      if (child && child.nodeType) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    });
    return node;
  }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function btn(label, opts) {
  var o = opts || {};
  var node = el('button', { className: o.className || '', text: label, type: 'button', disabled: !!o.disabled, on: { click: o.onClick || function () {} }, title: o.title || '' });
  if (o.ariaLabel) node.setAttribute('aria-label', o.ariaLabel);
  return node;
}
  function uid(prefix) { return prefix + '-' + Math.random().toString(36).slice(2, 8) + '-' + Date.now().toString(36).slice(-4); }
  function nowText() { var d = new Date(); function p(n) { return n < 10 ? '0' + n : String(n); } return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()); }
  function getDatasheet(id) { return (rules.datasheets || []).find(function (d) { return d.id === id; }) || null; }
  function missionList() { return rules.missions || []; }
  function getMission(id) { var ms = missionList(); return ms.find(function (m) { return m.id === id; }) || ms[0] || null; }
  function currentMission() { return getMission(state.battle && state.battle.missionId) || getMission(state.ui.selectedMissionId) || getMission('m1'); }
  function getDetachment(id) {
  var list = rules.detachments || [];
  return list.find(function (d) { return d.id === id; }) || null;
}
  function getModelStat(unit, stat, fallback) { var ds = getDatasheet(unit.datasheetId); if (!ds || !ds.models || !ds.models[0]) return fallback; var v = ds.models[0][stat]; return v === undefined || v === null ? fallback : v; }
  function pickWeapon(ds, type) { if (!ds || !ds.weapons) return null; return ds.weapons.find(function (w) { return w.type === type; }) || null; }
  function modelsAlive(unit) { return E.modelsAlive(unit); }
  function isAlive(unit) { return E.isAlive(unit); }
  function TW() { var t = state.battle && state.battle.table; return (t && Number(t.w)) || E.TABLE_W; }
  function TH() { var t = state.battle && state.battle.table; return (t && Number(t.h)) || E.TABLE_H; }
  /* NOTE: TW()/TH() are the only place allowed to read E.TABLE_W/H directly.
     Everywhere else in this file must use TW()/TH() so variable table sizes
     (30x22 / 44x30 / 60x44) work. */
  function tableOf() { return { w: TW(), h: TH() }; }
  function terrainOf() { return (state.battle && state.battle.terrain) || []; }
  function distInches(a, b) { return E.distInches(a, b, tableOf()); }
  /** Distance en pouces entre deux points en coordonnées % de table. */
  function distPctInches(a, b) {
    var t = tableOf();
    if (!a || !b || !isFinite(a.x) || !isFinite(a.y) || !isFinite(b.x) || !isFinite(b.y)) return Infinity;
    var dx = (a.x - b.x) / 100 * t.w;
    var dy = (a.y - b.y) / 100 * t.h;
    return Math.sqrt(dx * dx + dy * dy);
  }
  // Règles (engagement, portée, charge, synapse) : socle-à-socle via l'empreinte d'unité.
  E.setEdgeDistanceFn(function (a, b, table) { return unitEdgeInches(a, b, table); });
  function distToPointInches(u, pt) { return E.distToPointInches(u, pt, tableOf()); }
  function getMove(unit) { return E.parseMoveInches(getModelStat(unit, 'M', '6"')); }
  function getLd(unit) { return getModelStat(unit, 'LD', '7+'); }
  function officialUnitName(name) {
    var txt = String(name || '').trim();
    var lower = txt.toLowerCase();
    var idx = lower.indexOf('(proxy');
    if (idx !== -1) {
      var close = txt.indexOf(')', idx);
      if (close !== -1 && txt.slice(close + 1).trim() === '') {
        // Normal unit name = the official 40k unit being proxied (e.g. "Asmodai").
        // The campaign/flavour name remains available via custom rename.
        var spaceAt = txt.indexOf(' ', idx);
        var inner = (spaceAt !== -1 && spaceAt < close ? txt.slice(spaceAt + 1, close) : txt.slice(idx + 6, close)).trim();
        var cut = inner.split(',')[0].trim();
        if (cut) return cut;
        var before = txt.slice(0, idx).trim();
        if (before) return before;
      }
    }
    return txt;
  }
  function shortName(name) { return String(officialUnitName(name)).replace('Escouade ', '').replace('Guerrier ', 'G.').replace('Capitaine Intercessor', 'Capitaine'); }
  function unitDisplayName(unit) {
    if (!unit) return '';
    return String(unit.customName || unit.displayName || unit.name || '').trim();
  }
  function uName(unit) { return unitDisplayName(unit) || (unit && unit.name) || 'Unité'; }

  /* ---------- Socles exacts + simulation d'effectif ----------
   * Tailles de socle officielles Warhammer 40k 11e / Warhammer Community / Games Workshop
   * (Event Companion "Base Size Guide", Wahapedia mirrors, GW site). Diamètre en mm.
   * Conversion : mm -> pouces (÷25.4) -> unités du plan (×100 / TW ou TH).
   * SM = blanc, Tyranide = violet. Fallback si une unité n'est pas listée.
   */
  var MM_PER_INCH = 25.4;
  var MODEL_GAP_IN = 1 / 25.4; // espacement minimal (1 mm) pour garder la cohésion d'unité
  var BASE_COLOR = { SM: '#ffffff', TYR: '#a855f7' };

  // Taille de socle officielle par nom d'unité normalisé. Rond = diamètre mm.
  var BASE_MM = {
    // Tyranides (Event Companion p.92-93, Warhammer Community)
    'barbgaunts': 40,
    'biovores': 80,
    'broodlord': 75, // 75x42 ovale : diamètre max conservé (rendu plein)
    'carnifexes': 105, // 105x70 ovale : diamètre max conservé
    'deathleaper': 60,
    'dimachaeron': 120, // approx. 120x92 + socle imprimé ; fallback figurine
    'exocrine': 120,
    'gargoyles': 30, // small flying base
    'genestealers': 32,
    'harpy': 120,
    'harridan': 120,
    'haruspex': 120,
    'hierophant': 100, // hull -> fallback représentation ; pas de socle officielle
    'hive crone': 120,
    'hive guard': 50,
    'hive tyrant': 60,
    'hormagaunts': 28.5,
    'hyperadapted raveners': 40,
    'lictor': 50,
    'malanthrope': 60,
    'maleceptor': 120,
    'mawloc': 120,
    'mucolid spores': 40,
    'neurogaunts': 25,
    'neurolictor': 50,
    'neurotyrant': 50,
    'norn assimilator': 100,
    'norn emissary': 100,
    'old one eye': 105,
    'parasite of mortrex': 40,
    'psychophage': 120,
    'pyrovores': 80,
    'raveners': 40,
    'ripper swarms': 40,
    'screamer-killer': 90,
    'scythed hierodule': 127, // approx 127mm ; hull imprimé
    'barbed hierodule': 127,
    'sky-slasher swarms': 30, // small flying base
    'spore mines': 25,
    'sporocyst': 100, // hull -> fallback
    'termagants': 28.5,
    'tervigon': 120,
    'the red terror': 100,
    'the swarmlord': 60,
    'toxicrene': 120,
    'trygon': 120,
    'tyranid prime with lash whip': 50,
    'tyranid warriors with melee bio-weapons': 50,
    'tyranid warriors with ranged bio-weapons': 50,
    'tyrannocyte': 100,
    'tyrannofex': 120,
    'tyrant guard': 50,
    'venomthropes': 40,
    'von ryan’s leapers': 40,
    'von ryan\'s leapers': 40,
    'winged hive tyrant': 60,
    'winged tyranid prime': 50,
    'zoanthropes': 40,
    // Space Marines / proxys PROJECT_SM (11e : 32mm standard, 40mm Terminator, etc.)
    'apothicaire': 40,
    'sorath': 40,
    'sorath (proxy apothicaire biologis)': 40,
    'arakiel': 32,
    'arakiel (proxy asmodai)': 32,
    'bladeguard ancient': 40,
    'vétérans bladeguard': 32,
    'vetérans bladeguard': 32,
    'veterans bladeguard': 32,
    'capitaine gravis': 40,
    'chapelain': 40,
    'compagnons du cercle intérieur': 32,
    'deathwing knights': 40,
    'dreadnought redemptor': 90,
    'eradicators': 32,
    'eradicators (bolters lourds)': 32,
    'eradicators (fusils à fusion)': 32,
    'intercessors d\'assaut': 32,
    'judiciar': 40,
    'le lion': 60,
    'le lion (proxy lion el\'jonson)': 60,
    'michaël': 32,
    'michaël (proxy belial, maître du dreadwing)': 32,
    'morthan': 40,
    'morthan (proxy capitaine en armure terminator)': 40,
    'shadriel': 32,
    'shadriel (proxy azrael, maître de chapitre / porteur de la flamme blanche)': 32,
    // Imperial Knights — Knight Errant littéral 000000856 ; bases officielles IK.
    'knight errant': 170, // officiel Warhammer Community / Wahapedia : socle ovale 170x109mm ; diamètre max conservé (rendu plein)
    // SM fallback explicite pour proxys
    'bladeguard veterans': 32
  };

  function normName(s) { return String(s || '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim(); }

  function baseMmFor(u) {
    var ds = getDatasheet(u.datasheetId);
    var name = normName(ds ? ds.name : u.name);
    if (BASE_MM.hasOwnProperty(name)) return BASE_MM[name];
    // correspondance partielle pour noms proxys / FR
    var keys = Object.keys(BASE_MM);
    for (var i = 0; i < keys.length; i++) {
      if (name.indexOf(keys[i]) !== -1 || keys[i].indexOf(name) !== -1) return BASE_MM[keys[i]];
    }
    var role = String((ds && (ds.roleLabel || ds.role)) || '').toLowerCase();
    // Knight Errant est une unité QI mais rejoint les unités SM ; base officielle par nom.
    if (name === 'knight errant') return 170; // socle ovale 170x109mm ; diamètre max pour le spacing
    if (/knight/.test(name)) return 170;
    if (/titanic|monster|vehicle/.test(role)) return 60;
    if (u.side === 'TYR') return 28.5;
    return 32; // Space Marine standard
  }

  function baseRadiusInches(u) { return baseMmFor(u) / MM_PER_INCH / 2; }

  /* ---------- Icônes de carte (placeholders d'image par type d'unité) ----------
   * Une image par type pourra être apportée plus tard : renseigner `src`
   * (chemin local, offline) ou `placeholder`. Icône indicative, pas une figurine.
   */
  var UNIT_ICON_TYPES = {
    infantry: { kind: 'infantry', label: 'Infanterie', src: null, placeholder: 'infantry' },
    character: { kind: 'character', label: 'Personnage', src: null, placeholder: 'character' },
    swarm: { kind: 'swarm', label: 'Essaim', src: null, placeholder: 'swarm' },
    beast: { kind: 'beast', label: 'Bête', src: null, placeholder: 'beast' },
    monster: { kind: 'monster', label: 'Monstre', src: null, placeholder: 'monster' },
    vehicle: { kind: 'vehicle', label: 'Véhicule', src: null, placeholder: 'vehicle' },
    knight: { kind: 'knight', label: 'Knight', src: null, placeholder: 'knight' },
    flying: { kind: 'flying', label: 'Volant', src: null, placeholder: 'flying' },
    walker: { kind: 'walker', label: 'Walker', src: null, placeholder: 'walker' },
    artillery: { kind: 'artillery', label: 'Artillerie', src: null, placeholder: 'artillery' }
  };
  var UNIT_ICON_GLYPH = {
    infantry: '⬢', character: '★', swarm: '✳', beast: '◆', monster: '▲',
    vehicle: '▮', knight: '♜', flying: '✈', walker: '⬣', artillery: '✹'
  };

  function unitIconType(u) {
    var ds = getDatasheet(u.datasheetId);
    var name = normName(ds ? ds.name : u.name);
    var role = String((ds && (ds.roleLabel || ds.role)) || '').toLowerCase();
    var kw = ((ds && ds.keywords) || []).join(' ').toLowerCase();
    if (u.side === 'QI' || /knight/.test(name)) return 'knight';
    if (/flying|winged|harpy|gargoyles|sky-slasher|screamer-killer|hive crone/.test(name + ' ' + kw)) return 'flying';
    if (/swarm|ripper|spore mines|sky-slasher|gargoyles/.test(name)) return 'swarm';
    if (/vehicle|titanic/.test(role) || /hull/.test(name)) return 'vehicle';
    if (/walker|dreadnought|hierodule|carnifex|tyrannofex|tervigon|hierophant/.test(name + ' ' + role)) return 'walker';
    if (/monster|great caster|hive tyrant|swarmlord|old one eye|mawloc|trygon|maleceptor|norn|psychophage|exocrine|toxicrene|haruspex|harpy|screamer|malanthrope|neurotyrant/.test(name + ' ' + role + ' ' + kw)) return 'monster';
    if (role.indexOf('character') !== -1) return 'character';
    if (/biovores|pyrovores|mucolid|sporocyst|screamer-killer/.test(name)) return 'artillery';
    if (u.side === 'TYR') return 'beast';
    return 'infantry';
  }

  function renderUnitIcon(u, dx, dy) {
    var type = unitIconType(u);
    var info = UNIT_ICON_TYPES[type] || UNIT_ICON_TYPES.infantry;
    var icon = el('span', { className: 'unit-icon unit-icon-' + type, title: info.label });
    icon.style.setProperty('--icon-dx', (dx || 0) + 'px');
    icon.style.setProperty('--icon-dy', (dy || 0) + 'px');
    if (info.src) {
      var img = document.createElement('img');
      img.setAttribute('src', info.src);
      img.setAttribute('alt', info.label);
      img.className = 'unit-icon-img';
      icon.appendChild(img);
    } else {
      icon.textContent = UNIT_ICON_GLYPH[type] || '⬢';
      icon.setAttribute('data-placeholder', info.placeholder || type);
    }
    return icon;
  }

  /* ---------- Rendu des socles (cercle plein + icône libre) ---------- */
  function modelPositions(u, tw, th) {
    var cx0 = (u.pos.x / 100) * tw;
    var cy0 = (u.pos.y / 100) * th;
    var r = baseRadiusInches(u);
    var n = Math.max(1, Math.floor(modelsAlive(u)) || 1);
    if (n === 1) return [{ cx: cx0, cy: cy0, r: r }];
    var perRow = Math.ceil(n / 2); // unités populaires : 2 rangées, moitié chacune
    var colSpacing = 2 * r + MODEL_GAP_IN;
    var rowSpacing = 2 * r + MODEL_GAP_IN;
    var out = [];
    for (var i = 0; i < n; i++) {
      var row = i < perRow ? 0 : 1;
      var col = row === 0 ? i : i - perRow;
      var colsInRow = row === 0 ? perRow : (n - perRow);
      var rowStartX = cx0 - ((colsInRow - 1) * colSpacing) / 2;
      out.push({ cx: rowStartX + col * colSpacing, cy: cy0 + (row === 0 ? -rowSpacing / 2 : rowSpacing / 2), r: r });
    }
    return out;
  }

  function unitFootprint(u, tw, th) {
    var models = modelPositions(u, tw, th);
    var cx0 = (u.pos.x / 100) * tw, cy0 = (u.pos.y / 100) * th;
    var halfW = 0, halfH = 0;
    models.forEach(function (m) {
      halfW = Math.max(halfW, Math.abs(m.cx - cx0) + m.r);
      halfH = Math.max(halfH, Math.abs(m.cy - cy0) + m.r);
    });
    return { cx: cx0, cy: cy0, halfW: halfW, halfH: halfH };
  }

  // Socles réellement placés (unité + Leaders attachés) pour une mesure socle-à-socle.
  function unitModelsForEdge(u, tw, th) {
    var base = modelPositions(u, tw, th);
    var battle = state.battle;
    if (!battle) return base;
    var leaders = attachedLeadersOf(battle, u.id, false);
    if (!leaders.length) return base;
    return modelPositionsWithAttached(u, battle, tw, th);
  }

  // Distance socle-à-socle exacte (paire de socles la plus proche), en pouces.
  function unitEdgeInches(a, b, table) {
    if (!a || !b || !isAlive(a) || !isAlive(b)) return Infinity;
    var tw = (table && Number(table.w)) || TW();
    var th = (table && Number(table.h)) || TH();
    return E.minBaseDistance(unitModelsForEdge(a, tw, th), unitModelsForEdge(b, tw, th));
  }

  function modelsOverlap(a, b) {
    var dx = a.cx - b.cx, dy = a.cy - b.cy;
    var rr = a.r + b.r + 0.02;
    return dx * dx + dy * dy < rr * rr;
  }

  // Icône dans une zone libre collée à l'unité, du côté qui ne masque aucun socle.
  function iconSideFor(u, allUnits, tw, th) {
    var own = unitFootprint(u, tw, th);
    var ownModels = modelPositions(u, tw, th);
    var gap = 0.35;
    var others = [];
    (allUnits || []).forEach(function (v) {
      if (v.id === u.id || !isAlive(v)) return;
      modelPositions(v, tw, th).forEach(function (m) { others.push(m); });
    });
    var cands = [
      { dx: 0, dy: -1 }, { dx: 0, dy: 1 }, { dx: -1, dy: 0 }, { dx: 1, dy: 0 }
    ];
    // ordre selon le bord le plus proche d'une sortie / zone libre
    for (var k = 0; k < cands.length; k++) {
      var c = cands[k];
      var px = own.cx + c.dx * (own.halfW + gap);
      var py = own.cy + c.dy * (own.halfH + gap);
      if (px < 0.3 || py < 0.3 || px > tw - 0.3 || py > th - 0.3) continue;
      var probe = { cx: px, cy: py, r: 0.18 };
      var hit = false;
      for (var i = 0; i < ownModels.length; i++) if (modelsOverlap(probe, ownModels[i])) { hit = true; break; }
      if (hit) continue;
      for (var j = 0; j < others.length; j++) if (modelsOverlap(probe, others[j])) { hit = true; break; }
      if (!hit) return c;
    }
    // décalage vers l'extérieur du côté opposé si tout est occupé
    return { dx: 0, dy: -1 };
  }

  /** Bases unité + Leader(s), placement interne sans superposition ; une seule cluster rendu. */
  function modelPositionsWithAttached(u, battle, tw, th) {
    var out = modelPositions(u, tw, th);
    var cx0 = (u.pos.x / 100) * tw, cy0 = (u.pos.y / 100) * th;
    var originX = cx0, originY = cy0;
    var leaders = attachedLeadersOf(battle, u.id, false);
    function reserve(r) {
      var maxRadius = Math.max(4, originX, originY, tw - originX, th - originY);
      for (var radius = r + MODEL_GAP_IN; radius <= maxRadius; radius += r + MODEL_GAP_IN) {
        for (var angle = 0; angle < 360; angle += 30) {
          var rad = angle * Math.PI / 180;
          var m = { cx: originX + Math.cos(rad) * radius, cy: originY + Math.sin(rad) * radius, r: r };
          if (m.cx - r < 0 || m.cy - r < 0 || m.cx + r > tw || m.cy + r > th) continue;
          if (!out.some(function (other) { return modelsOverlap(other, m); })) { out.push(m); return; }
        }
      }
      // Fallback grille table.
      for (var x = r; x < tw - r; x += r + MODEL_GAP_IN) {
        for (var y = r; y < th - r; y += r + MODEL_GAP_IN) {
          var candidate = { cx: x + r / 2, cy: y + r / 2, r: r };
          if (!out.some(function (other) { return modelsOverlap(other, candidate); })) { out.push(candidate); return; }
        }
      }
      out.push({ cx: originX, cy: originY, r: r }); // aucune place ; ne masquer jamais le Leader
    }
    leaders.forEach(function (leader) {
      var r = baseRadiusInches(leader);
      var n = Math.max(1, Math.floor(modelsAlive(leader)) || 1);
      for (var i = 0; i < n; i += 1) reserve(r);
    });
    return out;
  }

  function renderUnitBases(b, svg, tw, th, board) {
    var live = (b.units || []).filter(function (u) { return isAlive(u) && !u.offTable; });
    var offsets = {};
    var z = (typeof state !== 'undefined' && state.ui && state.ui.zoom) || 1;
    var rect = null;
    try { rect = board ? board.getBoundingClientRect() : null; } catch (e) { rect = null; }
    var bw = (rect && rect.width) || (board && board.clientWidth) || (tw * 12);
    var bh = (rect && rect.height) || (board && board.clientHeight) || (th * 12);
    var pxPerInchX = (bw / (tw * z)) || 12; // px local (avant zoom) par pouce
    var pxPerInchY = (bh / (th * z)) || 12;
    var iconHalf = 11; // demi .unit-icon (22px)
    var iconGap = 4;
    var renderLive = live.filter(function (u) { return !isAttachedLeader(u); });
    renderLive.forEach(function (u) {
      var color = BASE_COLOR[u.side] || BASE_COLOR.SM;
      var side = iconSideFor(u, live, tw, th);
      var own = unitFootprint(u, tw, th);
      // offset rendu en px locaux, calé sur footprint + demi-icône + échelle + zoom
      var dx = side.dx * (own.halfW * pxPerInchX + iconHalf + iconGap);
      var dy = side.dy * (own.halfH * pxPerInchY + iconHalf + iconGap);
      offsets[u.id] = { dx: dx, dy: dy };
      var group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      group.setAttribute('class', 'unit-base-group ' + (u.side === 'SM' ? 'base-sm' : 'base-tyr'));
      group.setAttribute('data-base-for', u.id);
      group.setAttribute('data-cx', String((u.pos.x / 100) * tw));
      group.setAttribute('data-cy', String((u.pos.y / 100) * th));
      var ds = getDatasheet(u.datasheetId);
      var dname = normName(ds ? ds.name : u.name);
      var isKnightErrant = dname === 'knight errant' || (ds && ds.id === '000000856');
      modelPositionsWithAttached(u, b, tw, th).forEach(function (m) {
        var shape;
        if (isKnightErrant && m.r) {
          shape = document.createElementNS('http://www.w3.org/2000/svg', 'ellipse');
          shape.setAttribute('cx', m.cx);
          shape.setAttribute('cy', m.cy);
          shape.setAttribute('rx', 170 / MM_PER_INCH / 2);
          shape.setAttribute('ry', 109 / MM_PER_INCH / 2);
        } else {
          shape = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          shape.setAttribute('cx', m.cx);
          shape.setAttribute('cy', m.cy);
          shape.setAttribute('r', m.r);
        }
        shape.setAttribute('class', 'unit-base unit-base-' + u.side.toLowerCase());
        shape.setAttribute('fill', color);
        shape.setAttribute('stroke', u.side === 'SM' ? '#0b0f14' : '#1a0b2e');
        shape.setAttribute('stroke-width', '0.02');
        group.appendChild(shape);
      });
      svg.appendChild(group);
    });
    return offsets; // ne pas muter l'unité pendant le rendu
  }
  function snapInches(v) { return Math.round(v / SNAP) * SNAP; }
  function boardToInches(pos) { return { x: pos.x / 100 * TW(), y: pos.y / 100 * TH() }; }
  function inchesToBoard(ix, iy) { return { x: E.clamp(ix / TW() * 100, 0, 100), y: E.clamp(iy / TH() * 100, 0, 100) }; }
  /** Positions en pouces d'un marqueur (repère table : origine haut-gauche). */
  function unitInches(u) { return { x: u.pos.x / 100 * TW(), y: u.pos.y / 100 * TH() }; }
  function hasKeyword(unit, kw) {
    var ds = getDatasheet(unit.datasheetId);
    if (!ds) return false;
    var k = String(kw).toLowerCase();
    return (ds.keywords || []).some(function (x) { return String(x).toLowerCase() === k; });
  }
  function unitIsFlying(unit) { return hasKeyword(unit, 'Fly'); }
  function unitProfile(unit) { return AI.profileFor(getDatasheet(unit.datasheetId)); }
  /** Ligne de vue officielle (trait de 1 mm) entre deux marqueurs. */
  function hasLoS(attacker, target) {
    return T.lineOfSight(unitInches(attacker), unitInches(target), terrainOf(), { flying: unitIsFlying(attacker) });
  }

  /* ---------- Réserves 11e : état, validation, placement ----------
   * Un seul champ optionnel par unité : u.reserve = { kind, deepStrike,
   * teleport, source, sinceRound, origin, minRound, arrivedRound, ... } et
   * u.offTable = true tant que l'unité n'est pas sur la table. Les vagues de
   * mission (spawnReserves / u.isReserve) restent un mécanisme séparé.
   * Aucun nom d'unité n'est codé en dur : tout vient des aptitudes de fiche.
   */
  function reserveTraitsOf(unit) { return E.reserveTraits(getDatasheet(unit && unit.datasheetId)); }
  function unitInReserve(unit) { return !!(unit && unit.offTable && unit.reserve); }
  function onTableUnits(b) { return ((b && b.units) || []).filter(function (u) { return isAlive(u) && !u.offTable; }); }

  function abilitySourceName(unit, re) {
    var ds = getDatasheet(unit && unit.datasheetId);
    var list = (ds && ds.abilities) || [];
    for (var i = 0; i < list.length; i += 1) {
      var a = list[i];
      var name = typeof a === 'string' ? '' : String(a.name || '');
      var text = typeof a === 'string' ? a : String(a.text || '');
      if (re.test(name + ' ' + text)) return name || 'Aptitude de fiche';
    }
    return 'Aptitude de fiche';
  }

  function unitPointsValue(unit) {
    if (!unit) return 0;
    var c = Number(unit.pointsCost);
    if (isFinite(c) && c > 0) return c;
    var ds = getDatasheet(unit.datasheetId);
    var base = ds ? (Number(costFor(ds, unit.pickerSpec || {}).cost) || 0) : 0;
    return base + (unit.enhancement ? enhancementPoints(unit.enhancement) : 0);
  }
  function armyPointsValue(b, side) {
    return ((b && b.units) || []).filter(function (u) { return u.side === side; })
      .reduce(function (sum, u) { return sum + unitPointsValue(u); }, 0);
  }
  function reservePointsOf(b, side) {
    return ((b && b.units) || []).filter(function (u) {
      return u.side === side && unitInReserve(u) && u.reserve.kind === 'initial' && u.reserve.countsAgainstLimit !== false;
    }).reduce(function (sum, u) { return sum + unitPointsValue(u); }, 0);
  }
  /** Budget permanent : total d'armée, points réservés, plafond et restant. */
  function reserveBudgetState(b, side) {
    var total = armyPointsValue(b, side);
    var limit = E.reserveBudgetFor(total);
    var reserved = reservePointsOf(b, side);
    return { total: total, limit: limit, reserved: reserved, free: Math.max(0, limit - reserved), ok: reserved <= limit + 0.0001 };
  }

  function candidateUnitAt(unit, pos) { return Object.assign({}, unit, { pos: { x: pos.x, y: pos.y } }); }

  /** Pire distance d'un modèle au bord de table (règle « entièrement à 6" »). */
  function unitIngressEdgeInches(b, unit, pos) {
    var t = b.table || tableOf();
    var tw = Number(t.w) || TW(), th = Number(t.h) || TH();
    var models = modelPositions(candidateUnitAt(unit, pos), tw, th);
    var worst = 0;
    models.forEach(function (m) {
      var d = Math.min(m.cx - m.r, tw - (m.cx + m.r), m.cy - m.r, th - (m.cy + m.r));
      if (!isFinite(d)) d = 0;
      if (d > worst) worst = d;
    });
    return Math.max(0, worst);
  }

  /** Distance bord de socle -> bord de socle de l'ennemi le plus proche. */
  function nearestEnemyEdgeInches(b, unit, pos) {
    var cand = candidateUnitAt(unit, pos);
    var best = Infinity;
    ((b && b.units) || []).forEach(function (o) {
      if (o.side === unit.side || !isAlive(o) || o.offTable) return;
      var d = unitEdgeInches(cand, o);
      if (isFinite(d) && d < best) best = d;
    });
    return isFinite(best) ? best : null;
  }

  function inEnemyDeploymentZone(b, unit, pos) {
    var mission = getMission(b.missionId);
    var zone = mission && mission.deployment ? (unit.side === 'SM' ? mission.deployment.tyr : mission.deployment.sm) : null;
    if (!zone) return false;
    if (pos.y < zone.yMin || pos.y > zone.yMax) return false;
    if (zone.xMin !== undefined && (pos.x < zone.xMin || pos.x > zone.xMax)) return false;
    return true;
  }

  function teleportTokenFor(b, unitId) {
    return ((b && b.reserveTokens) || []).find(function (tk) { return String(tk.unitId) === String(unitId) && !tk.used; }) || null;
  }

  /** Mode d'arrivée par défaut d'une unité (Teleport Homer > Deep Strike > Ingress). */
  function reserveArrivalMode(b, unit) {
    var tr = reserveTraitsOf(unit);
    if (tr.teleportHomer && teleportTokenFor(b, unit.id)) return 'teleport';
    if (tr.deepStrike) return 'deepstrike';
    return 'ingress';
  }

  function arrivalFactsFor(b, unit, pos, mode) {
    var tr = reserveTraitsOf(unit);
    var chosen = mode || reserveArrivalMode(b, unit);
    if (chosen !== 'teleport' && chosen !== 'deepstrike') chosen = 'ingress';
    var token = chosen === 'teleport' ? teleportTokenFor(b, unit.id) : null;
    var rsv = unit.reserve || {};
    var explicitMax = Object.prototype.hasOwnProperty.call(rsv, 'maxRound') ? rsv.maxRound : undefined;
    var maxRound;
    if (explicitMax === null) maxRound = null; // repositionné : pas de deadline round 3
    else if (explicitMax === undefined) maxRound = tr.arrivalMaxRound;
    else maxRound = Number(explicitMax);
    var facts = {
      round: b.round,
      mode: chosen,
      minRound: rsv.minRound !== undefined && rsv.minRound !== null ? Number(rsv.minRound) : tr.arrivalMinRound,
      maxRound: maxRound,
      minEnemyDistance: chosen === 'deepstrike' ? (tr.deepStrikeMin || E.RESERVE.minEnemyDistance) : E.RESERVE.minEnemyDistance,
      distanceToNearestEnemy: nearestEnemyEdgeInches(b, unit, pos),
      // La zone de déploiement adverse n'est interdite qu'aux arrivées en Ingress
      // (Deep Strike / Teleport Homer autorisent explicitement n'importe où).
      enemyZoneForbidden: chosen === 'ingress' && Number(b.round) < E.RESERVE.enemyZoneFreeFromRound,
      inEnemyZone: inEnemyDeploymentZone(b, unit, pos),
      offBoard: !pos || !isFinite(pos.x) || !isFinite(pos.y) || pos.x < 0 || pos.x > 100 || pos.y < 0 || pos.y > 100
    };
    if (chosen === 'ingress') {
      facts.edgeDistance = unitIngressEdgeInches(b, unit, pos);
      facts.maxEdgeDistance = E.RESERVE.ingressEdge;
    }
    if (chosen === 'teleport') {
      facts.teleportDistance = token ? distPctInches(token, pos) : null;
      facts.teleportRange = E.RESERVE.teleportRange;
    }
    var t = b.table || tableOf();
    var inside = pos && isFinite(pos.x) && isFinite(pos.y) ? T.insideTerrain({ x: pos.x / 100 * t.w, y: pos.y / 100 * t.h }, b.terrain || []) : null;
    facts.blockedTerrain = !!(inside && (T.TYPES[inside.type] || {}).blocksMovement);
    facts.overlaps = pos ? unitOverlapsOther(unit, pos, b) : false;
    return facts;
  }

  function validateReserveArrival(b, unit, pos, mode) {
    var facts = arrivalFactsFor(b, unit, pos, mode);
    var reasons = E.arrivalViolations(facts);
    return { ok: reasons.length === 0, reasons: reasons, facts: facts, mode: facts.mode };
  }

  /** Recherche déterministe d'une position légale (1" de pas), proche d'un objectif. */
  function suggestReserveArrival(b, unit, mode) {
    var t = b.table || tableOf();
    var tw = Number(t.w) || TW(), th = Number(t.h) || TH();
    var objectives = (b.objectives || []).map(function (o) { return { x: o.x / 100 * tw, y: o.y / 100 * th }; });
    var chosen = mode || reserveArrivalMode(b, unit);
    var best = null, bestScore = Infinity;
    // Pas de 2" (1" pour un token Teleport Homer) : assez fin pour rester légal,
    // assez grossier pour rester instantané sur une table 60x44.
    var step = chosen === 'teleport' ? 1 : 2;
    for (var y = 1; y <= th - 1; y += step) {
      for (var x = 1; x <= tw - 1; x += step) {
        var pos = inchesToBoard(x, y);
        var res = validateReserveArrival(b, unit, pos, chosen);
        if (!res.ok) continue;
        var score = 0;
        if (objectives.length) {
          var bestD = Infinity;
          objectives.forEach(function (o) {
            var d = E.distPointsInches({ x: x, y: y }, o, t);
            if (d < bestD) bestD = d;
          });
          score = bestD;
        }
        var enemyD = res.facts.distanceToNearestEnemy;
        if (isFinite(enemyD)) score -= Math.min(6, enemyD) * 0.5;
        if (score < bestScore) { bestScore = score; best = pos; }
      }
    }
    return best;
  }

  /** Place une unité en réserve sur la table (validation incluse). */
  function placeReserveOnTable(b, unit, pos, mode) {
    var res = validateReserveArrival(b, unit, pos, mode);
    if (!res.ok) return res;
    var rsv = unit.reserve || {};
    unit.pos = { x: pos.x, y: pos.y };
    unit.offTable = false;
    E.ensureTurnFlags(unit);
    unit.turn.moved = true;
    unit.turn.movedInches = getMove(unit); // l'ingress compte comme le mouvement de l'unité
    unit.turn.action = 'ingress';
    // 11e : une unité qui arrive des réserves ne peut pas faire de mouvement
    // normal/avance/repli après l'ingress (déjà modélisé par moved=true) ;
    // la charge reste possible au tour d'arrivée, sauf aptitude explicite
    // de la fiche l'interdisant (ex. Trygon Subterranean Tunnels / tunnel).
    var arrivalTraits = reserveTraitsOf(unit);
    if (!arrivalTraits.chargeOnArrival) unit.turn.chargeBlocked = true;
    if (res.mode === 'teleport') {
      var tk = teleportTokenFor(b, unit.id);
      if (tk) { tk.used = true; logEvent(b, 'Teleport Homer utilisé par ' + uName(unit) + ' (retiré de la table).'); }
    }
    var kind = rsv.kind || 'initial';
    unit.reserve = Object.assign({}, rsv, { arrivedRound: b.round, arrivalMode: res.mode, kind: kind });
    unit.arrivedFromReserve = { round: b.round, mode: res.mode, kind: kind };
    (b.reserveTokens || []).forEach(function (t2) { if (t2.used) t2.removedRound = b.round; });
    b.reserveTokens = (b.reserveTokens || []).filter(function (t2) { return !t2.used; });
    // Le personnage attaché arrive avec son garde du corps (même unité).
    attachedLeadersOf(b, unit.id, true).forEach(function (leader) {
      if (!leader.offTable) return;
      leader.offTable = false;
      leader.reserve = Object.assign({}, unit.reserve);
      E.ensureTurnFlags(leader);
      leader.turn.moved = true;
      leader.turn.movedInches = getMove(leader);
      leader.turn.action = 'ingress';
      if (unit.turn.chargeBlocked) leader.turn.chargeBlocked = true;
    });
    syncAttachedLeaders(b, unit);
    if (unit.side === 'TYR') repairTyranidSeparation(b, unit.id);
    var modeLabel = res.mode === 'deepstrike' ? 'Deep Strike' : (res.mode === 'teleport' ? 'Teleport Homer' : 'Ingress');
    var origin = kind === 'repositioned' ? ' (repositionnée)' : '';
    logEvent(b, 'Réserve : ' + uName(unit) + ' arrive en jeu — ' + modeLabel + origin + ' au round ' + b.round + '.');
    return res;
  }

  /** Retour en réserves depuis la table, uniquement si la fiche l'autorise. */
  function sendUnitToReserve(b, unit, opts) {
    var o = opts || {};
    var tr = reserveTraitsOf(unit);
    if (!tr.reposition && !o.force) {
      return { ok: false, reason: 'Aucune aptitude de repositionnement sur cette fiche.' };
    }
    if (E.isEngaged(unit, b)) return { ok: false, reason: 'Unité engagée : repositionnement impossible.' };
    var source = o.source || abilitySourceName(unit, /strategic reserves/i);
    unit.offTable = true;
    unit.reserve = {
      kind: 'repositioned',
      deepStrike: !!tr.deepStrike,
      teleport: !!tr.teleportHomer,
      source: source,
      sinceRound: b.round,
      origin: { x: unit.pos.x, y: unit.pos.y },
      minRound: tr.repositionIncludesFirstTurn ? b.round : b.round + 1,
      maxRound: null,
      countsAgainstLimit: false,
      arrivedRound: null
    };
    // Personnage attaché = même unité : il quitte la table avec son garde du corps.
    attachedLeadersOf(b, unit.id, true).forEach(function (leader) {
      if (!isAlive(leader)) return;
      leader.offTable = true;
      leader.reserve = Object.assign({}, unit.reserve);
    });
    logEvent(b, uName(unit) + ' retourne en réserves (' + source + ') — arrivée à partir du round ' + unit.reserve.minRound + '.');
    return { ok: true };
  }

  /** Distance minimale (bord de socle) d'une unité à un point en %. */
  function minModelDistanceToPoint(b, unit, pt) {
    var t = b.table || tableOf();
    var tw = Number(t.w) || TW(), th = Number(t.h) || TH();
    var models = modelPositions(unit, tw, th);
    var best = Infinity;
    models.forEach(function (m) {
      var dx = m.cx - pt.x / 100 * tw;
      var dy = m.cy - pt.y / 100 * th;
      var d = Math.sqrt(dx * dx + dy * dy) - m.r;
      if (d < best) best = d;
    });
    return Math.max(0, isFinite(best) ? best : 0);
  }

  /** Retire les tokens Teleport Homer survolés par un ennemi (fin de mouvement). */
  function pruneTeleportTokens(b) {
    var tokens = b.reserveTokens || [];
    if (!tokens.length) return 0;
    var removed = 0;
    tokens.forEach(function (tk) {
      if (tk.used) return;
      var owner = (b.units || []).find(function (x) { return x.id === tk.unitId; });
      var ownerSide = owner ? owner.side : 'SM';
      var hit = (b.units || []).some(function (o) {
        if (!isAlive(o) || o.offTable || o.side === ownerSide) return false;
        return minModelDistanceToPoint(b, o, tk) <= E.RESERVE.teleportDeny + 1e-9;
      });
      if (hit) {
        tk.used = true;
        removed += 1;
        logEvent(b, 'Teleport Homer retiré : un ennemi a terminé un mouvement à 1" ou moins du token.');
      }
    });
    b.reserveTokens = tokens.filter(function (tk) { return !tk.used; });
    return removed;
  }

  /** Fin de round 3 : les réserves initiales non arrivées sont détruites. */
  function enforceReserveDeadline(b) {
    if (Number(b.round) !== E.RESERVE.maxRound) return 0;
    var destroyed = 0;
    (b.units || []).forEach(function (u) {
      if (!unitInReserve(u)) return;
      if (u.reserve.kind !== 'initial') return;
      if (u.reserve.countsAgainstLimit === false) return;
      var tr = reserveTraitsOf(u);
      if (tr.transport) return;
      u.offTable = false;
      u.status = 'destroyed';
      u.woundsRemaining = 0;
      destroyed += 1;
      logEvent(b, 'Réserve non arrivée au round 3 : ' + uName(u) + ' est détruite (règle des réserves).');
    });
    return destroyed;
  }

  /* ---------- Interface de placement des réserves (pas de PC géré) ---------- */

  function startReserveArrival(b, unitId, opts) {
    var unit = (b.units || []).find(function (u) { return u.id === unitId; });
    if (!unit || !unitInReserve(unit)) return;
    var o = opts || {};
    var mode = o.mode || reserveArrivalMode(b, unit);
    var suggested = suggestReserveArrival(b, unit, mode);
    state.ui.reserveArrival = { unitId: unit.id, mode: mode, pos: suggested, rapid: !!o.rapid, reasons: [] };
    if (suggested) {
      var res = validateReserveArrival(b, unit, suggested, mode);
      state.ui.reserveArrival.reasons = res.reasons;
    } else {
      state.ui.reserveArrival.reasons = ['Aucune position légale trouvée automatiquement (bord, distance >8", zone, terrain ou superposition). Cliquez sur la table pour tester un point.'];
      logEvent(b, 'Aucune position d\'arrivée légale trouvée pour ' + uName(unit) + ' (mode ' + mode + ').');
    }
    render();
  }

  function setReserveArrivalMode(mode) {
    var b = state.battle;
    var st = state.ui.reserveArrival;
    if (!b || !st) return;
    var unit = b.units.find(function (u) { return u.id === st.unitId; });
    if (!unit) return;
    st.mode = mode;
    var suggested = suggestReserveArrival(b, unit, mode);
    st.pos = suggested;
    if (suggested) {
      st.reasons = validateReserveArrival(b, unit, suggested, mode).reasons;
    } else {
      st.reasons = ['Aucune position légale trouvée automatiquement pour le mode ' + mode + '. Cliquez sur la table pour tester un point.'];
    }
    render();
  }

  function previewReserveArrival(b, pos) {
    var st = state.ui.reserveArrival;
    if (!st) return;
    st.pos = pos;
    var unit = b.units.find(function (u) { return u.id === st.unitId; });
    if (unit) {
      var res = validateReserveArrival(b, unit, pos, st.mode);
      st.reasons = res.reasons;
      if (!res.ok) logEvent(b, 'Arrivée refusée en (' + Math.round(pos.x) + ',' + Math.round(pos.y) + ') : ' + res.reasons.join(' '));
    }
    save(); render();
  }

  function confirmReserveArrival() {
    var b = state.battle;
    var st = state.ui.reserveArrival;
    if (!b || !st) return;
    var unit = b.units.find(function (u) { return u.id === st.unitId; });
    if (!unit || !st.pos) { state.ui.reserveArrival = null; render(); return; }
    var res = placeReserveOnTable(b, unit, st.pos, st.mode);
    if (!res.ok) {
      st.reasons = res.reasons;
      logEvent(b, 'Arrivée impossible : ' + res.reasons.join(' '));
      save(); render(); return;
    }
    var rapid = !!st.rapid;
    state.ui.reserveArrival = null;
    if (rapid) { b._tyrRapidIngressRound = b.round; b._tyrAwaitRapid = false; }
    pruneTeleportTokens(b);
    save();
    if (rapid) continueTyranidPhase();
    else render();
  }

  function cancelReserveArrival(continueTyranid) {
    var b = state.battle;
    var st = state.ui.reserveArrival;
    state.ui.reserveArrival = null;
    if (b && st && st.rapid && continueTyranid) {
      b._tyrRapidIngressRound = b.round;
      b._tyrAwaitRapid = false;
      continueTyranidPhase();
      return;
    }
    render();
  }

  function placeTeleportToken(b, unitId, pos) {
    var unit = (b.units || []).find(function (u) { return u.id === unitId; });
    if (!unit) return;
    b.reserveTokens = b.reserveTokens || [];
    var existing = b.reserveTokens.find(function (tk) { return tk.unitId === unitId; });
    if (existing) { existing.x = pos.x; existing.y = pos.y; }
    else b.reserveTokens.push({ id: uid('token'), unitId: unitId, x: pos.x, y: pos.y, round: 0, used: false });
    state.ui.tokenPlacementUnitId = null;
    logEvent(b, 'Teleport Homer posé pour ' + uName(unit) + ' en (' + Math.round(pos.x) + ',' + Math.round(pos.y) + ').');
    save(); render();
  }

  function startTokenPlacement(b, unitId) {
    state.ui.tokenPlacementUnitId = unitId;
    state.ui.reserveArrival = null;
    logEvent(b, 'Cliquez sur la table pour poser le token Teleport Homer (déploiement uniquement).');
    render();
  }

  /** Conditions de repositionnement lues dans la fiche (aucun nom en dur). */
  function canRepositionNow(b, unit) {
    if (!unit || unit.offTable || !isAlive(unit)) return false;
    if (isAttachedLeader(unit)) return false;
    var tr = reserveTraitsOf(unit);
    if (!tr.reposition) return false;
    // L'aptitude est utilisable à chaque phase indiquée, pas une fois par bataille.
    if (Number(unit.repositionRound) === Number(b.round)) return false;
    if (E.isEngaged(unit, b)) return false;
    if (b.phase === 'deploy') return false;
    // « In your Command phase » : notre tour joueur commence par le Mouvement.
    if (tr.repositionPhase === 'command') return b.phase === 'player' && b.playerStep === 'move';
    // « At the end of the Fight phase » (Subterranean Hunter).
    if (tr.repositionPhase === 'fight') return b.phase === 'player' && b.playerStep === 'fight';
    return false;
  }

  /** Panneau Réserves permanent : budget, limite, restant et actions contextuelles. */
  function renderReservePanel(b) {
    var card = el('div', { className: 'card reserve-card' });
    card.appendChild(el('h2', { text: 'Réserves' }));

    ['SM', 'TYR'].forEach(function (side) {
      var budget = reserveBudgetState(b, side);
      var label = side === 'SM' ? 'Flame Bearers' : 'Tyranides';
      var line = el('div', { className: 'reserve-budget ' + (budget.ok ? 'ok' : 'bad') });
      line.appendChild(el('div', { className: 'small', text: label + ' — réserves initiales : ' + budget.reserved + ' / ' + budget.limit + ' pts (plafond 50 % de ' + budget.total + ' pts) · restant ' + budget.free + ' pts' }));
      var barWrap = el('div', { className: 'reserve-bar' });
      var pct = budget.limit > 0 ? Math.min(100, (budget.reserved / budget.limit) * 100) : 0;
      var bar = el('div', { className: 'reserve-bar-fill' + (budget.ok ? '' : ' over') });
      bar.style.width = pct + '%';
      barWrap.appendChild(bar);
      line.appendChild(barWrap);
      card.appendChild(line);
    });

    // Fenêtre Rapid Ingress : offerte une fois par round pendant la phase tyranide.
    if (b._tyrAwaitRapid && !state.ui.reserveArrival) {
      var rapids = rapidIngressCandidates(b);
      if (rapids.length) {
        var rapidBox = el('div', { className: 'subcard reserve-rapid' });
        rapidBox.appendChild(el('h3', { text: 'Rapid Ingress (round ' + b.round + ')' }));
        rapidBox.appendChild(el('div', { className: 'small', text: "Avant la suite de la phase tyranide, une unité SM en réserve peut arriver (arrivée légale vérifiée, PC non gérés par l'app)." }));
        rapids.forEach(function (ru) {
          var rrow = el('div', { className: 'row wrap' });
          rrow.appendChild(el('span', { className: 'small', text: uName(ru) + ' — ' + (reserveTraitsOf(ru).deepStrike ? 'Deep Strike' : 'Ingress') + (teleportTokenFor(b, ru.id) ? ' / Teleport Homer' : '') }));
          rrow.appendChild(btn('Faire arriver', {
            className: 'primary small-btn',
            onClick: function () { startReserveArrival(b, ru.id, { rapid: true }); }
          }));
          rapidBox.appendChild(rrow);
        });
        var rapidRow = el('div', { className: 'row wrap' });
        rapidRow.appendChild(btn('Continuer la phase tyranide', { className: 'small-btn ghost', onClick: function () { skipRapidIngress(); } }));
        rapidBox.appendChild(rapidRow);
        card.appendChild(rapidBox);
      }
    }

    var smReserve = (b.units || []).filter(function (u) { return u.side === 'SM' && unitInReserve(u); });
    var tyrReserve = (b.units || []).filter(function (u) { return u.side === 'TYR' && unitInReserve(u); });

    // Mode d'arrivée en cours : une seule unité à la fois, position au clic.
    var st = state.ui.reserveArrival;
    if (st) {
      var stUnit = (b.units || []).find(function (u) { return u.id === st.unitId; });
      var box = el('div', { className: 'subcard reserve-placement' });
      box.appendChild(el('h3', { text: 'Arrivée : ' + (stUnit ? uName(stUnit) : 'unité') }));
      var stTr = stUnit ? reserveTraitsOf(stUnit) : {};
      var hasToken = stUnit && stTr.teleportHomer && teleportTokenFor(b, stUnit.id);
      var modeLabel = st.mode === 'deepstrike' ? 'Deep Strike' : (st.mode === 'teleport' ? 'Teleport Homer' : 'Ingress');
      if (hasToken && stTr.deepStrike) {
        box.appendChild(el('div', { className: 'small', text: "Mode d'arrivée" + (st.rapid ? ' (Rapid Ingress)' : '') + ' : choisissez puis cliquez sur la table.' }));
        var modeRow = el('div', { className: 'row wrap' });
        modeRow.appendChild(btn('Teleport Homer', {
          className: 'small-btn' + (st.mode === 'teleport' ? ' primary' : ''),
          onClick: function () { setReserveArrivalMode('teleport'); }
        }));
        modeRow.appendChild(btn('Deep Strike', {
          className: 'small-btn' + (st.mode === 'deepstrike' ? ' primary' : ''),
          onClick: function () { setReserveArrivalMode('deepstrike'); }
        }));
        box.appendChild(modeRow);
      } else {
        box.appendChild(el('div', { className: 'small', text: 'Mode : ' + modeLabel + (st.rapid ? ' (Rapid Ingress)' : '') + ' — cliquez sur la table pour choisir la position.' }));
      }
      if (st.pos) box.appendChild(el('div', { className: 'small muted', text: 'Position proposée : (' + Math.round(st.pos.x) + ', ' + Math.round(st.pos.y) + ').' }));
      else box.appendChild(el('div', { className: 'small error', text: 'Aucune position légale trouvée automatiquement. Cliquez sur la table pour tester un point.' }));
      if (st.reasons && st.reasons.length) st.reasons.forEach(function (r) { box.appendChild(el('div', { className: 'small error', text: 'X ' + r })); });
      else if (st.pos) box.appendChild(el('div', { className: 'small', text: 'Position légale.' }));
      var row = el('div', { className: 'row wrap' });
      row.appendChild(btn("Confirmer l'arrivée", {
        className: 'primary small-btn',
        disabled: !st.pos || !!(st.reasons && st.reasons.length),
        onClick: function () { confirmReserveArrival(); }
      }));
      row.appendChild(btn('Annuler', { className: 'small-btn ghost', onClick: function () { cancelReserveArrival(false); } }));
      box.appendChild(row);
      card.appendChild(box);
    }

    if (state.ui.tokenPlacementUnitId) {
      var tkUnit = (b.units || []).find(function (u) { return u.id === state.ui.tokenPlacementUnitId; });
      var tkBox = el('div', { className: 'subcard' });
      tkBox.appendChild(el('div', { className: 'small', text: 'Pose du token Teleport Homer de ' + (tkUnit ? uName(tkUnit) : 'l\'unité') + ' : cliquez sur la table.' }));
      tkBox.appendChild(btn('Annuler', { className: 'small-btn ghost', onClick: function () { state.ui.tokenPlacementUnitId = null; render(); } }));
      card.appendChild(tkBox);
    }

    function reserveEntry(u, side) {
      var entry = el('div', { className: 'reserve-entry' });
      var tr = reserveTraitsOf(u);
      var kind = u.reserve && u.reserve.kind === 'repositioned' ? 'repositionnée' : 'initiale';
      var modeText = tr.teleportHomer && teleportTokenFor(b, u.id) ? 'Teleport Homer' : (tr.deepStrike ? 'Deep Strike' : 'Ingress');
      entry.appendChild(el('div', { className: 'small', text: uName(u) + ' — ' + unitPointsValue(u) + ' pts · réserve ' + kind + ' · ' + modeText + (u.reserve && u.reserve.sinceRound !== null && u.reserve.sinceRound !== undefined ? ' · depuis le round ' + (u.reserve.sinceRound === 0 ? 'déploiement' : u.reserve.sinceRound) : '') }));
      var minR = u.reserve && u.reserve.minRound !== null && u.reserve.minRound !== undefined ? Number(u.reserve.minRound) : tr.arrivalMinRound;
      var maxR = u.reserve && u.reserve.maxRound !== null && u.reserve.maxRound !== undefined ? Number(u.reserve.maxRound) : tr.arrivalMaxRound;
      entry.appendChild(el('div', { className: 'small muted', text: 'Fenêtre d\'arrivée : round ' + minR + (maxR ? ' à ' + maxR : '') + (u.reserve && u.reserve.countsAgainstLimit === false ? ' · hors limite des 50 %' : '') }));

      var row = el('div', { className: 'row wrap' });
      var rapidWindow = !!(b._tyrAwaitRapid && side === 'SM' && b.phase === 'tyranid');
      var canArriveNow = (side === 'SM' && ((b.phase === 'player' && b.playerStep === 'move') || rapidWindow))
        || (side === 'TYR' && b.phase === 'tyranid');
      if (side === 'SM') {
        row.appendChild(btn('Faire arriver', {
          className: 'small-btn primary',
          disabled: !canArriveNow || !!b.pending || !!state.ui.reserveArrival,
          title: canArriveNow ? 'Choisir la position d\'arrivée sur la table' : 'Les réserves arrivent à l\'étape Renforts de votre phase de Mouvement (ou via Rapid Ingress).',
          onClick: function () { startReserveArrival(b, u.id, { rapid: rapidWindow }); }
        }));
        if (tr.teleportHomer && b.phase === 'deploy' && !teleportTokenFor(b, u.id) && !u.reserveTokenPlaced) {
          row.appendChild(btn('Poser le token', {
            className: 'small-btn',
            onClick: function () { startTokenPlacement(b, u.id); }
          }));
        }
        if (u.reserve && u.reserve.kind === 'initial' && b.phase === 'deploy') {
          row.appendChild(btn('Retirer de la réserve', {
            className: 'small-btn ghost',
            onClick: function () {
              if (!window.confirm('Remettre ' + uName(u) + ' sur la table au déploiement ?')) return;
              var origin = u.reserve && u.reserve.origin ? { x: u.reserve.origin.x, y: u.reserve.origin.y } : null;
              var zone = getMission(b.missionId).deployment.sm;
              var placed = null;
              function trySpot(p) {
                if (!p) return false;
                if (!canDeployAt(b, u, p).ok) return false;
                if (unitOverlapsOther(u, p, b)) return false;
                placed = p; return true;
              }
              trySpot(origin);
              var zy = zone ? (zone.yMin + zone.yMax) / 2 : 88;
              var zx0 = zone && zone.xMin !== undefined ? zone.xMin + 2 : 12;
              var zx1 = zone && zone.xMax !== undefined ? zone.xMax - 2 : 88;
              if (!placed) {
                var t = b.table || tableOf();
                for (var sy = (zone ? zone.yMin + 1 : 70); sy <= (zone ? zone.yMax - 1 : 96) && !placed; sy += 1) {
                  for (var sx = zx0; sx <= zx1 && !placed; sx += 1) trySpot(inchesToBoard(sx, sy));
                }
              }
              if (!placed) placed = { x: 50, y: E.clamp(zy, 3, 97) };
              u.offTable = false;
              u.reserve = null;
              u.pos = { x: placed.x, y: placed.y };
              attachedLeadersOf(b, u.id, true).forEach(function (leader) {
                if (!leader.offTable) return;
                leader.offTable = false;
                leader.reserve = null;
                leader.pos = { x: placed.x, y: placed.y };
              });
              syncAttachedLeaders(b, u);
              logEvent(b, uName(u) + ' replacé sur la table au déploiement.');
              save(); render();
            }
          }));
        }
      } else {
        row.appendChild(el('span', { className: 'small muted', text: 'Décidée par l\'IA tyranide (arrivée automatique).' }));
      }
      entry.appendChild(row);
      return entry;
    }

    if (smReserve.length) {
      card.appendChild(el('h3', { text: 'Flame Bearers hors table' }));
      smReserve.forEach(function (u) { card.appendChild(reserveEntry(u, 'SM')); });
    }
    if (tyrReserve.length) {
      card.appendChild(el('h3', { text: 'Tyranides hors table' }));
      tyrReserve.forEach(function (u) { card.appendChild(reserveEntry(u, 'TYR')); });
    }
    if (!smReserve.length && !tyrReserve.length) {
      card.appendChild(el('p', { className: 'small muted', text: 'Aucune unité en réserve actuellement.' }));
    }

    // Repositionnement : uniquement les unités dont la fiche l'autorise.
    if (b.phase === 'player' && !b.pending) {
      var candidates = (b.units || []).filter(function (u) { return u.side === 'SM' && canRepositionNow(b, u); });
      if (candidates.length) {
        card.appendChild(el('h3', { text: 'Retour en réserves (aptitude de fiche)' }));
        candidates.forEach(function (u) {
          var row = el('div', { className: 'row wrap reserve-entry' });
          row.appendChild(el('span', { className: 'small', text: uName(u) + ' — ' + (reserveTraitsOf(u).repositionPhase === 'fight' ? 'fin de phase de Combat' : 'début de tour') }));
          row.appendChild(btn('Repositionner', {
            className: 'small-btn',
            onClick: function () {
              var r = sendUnitToReserve(b, u, {});
              if (!r.ok) { logEvent(b, 'Repositionnement refusé : ' + r.reason); save(); render(); return; }
              u.repositionRound = b.round;
              save(); render();
            }
          }));
          card.appendChild(row);
        });
      }
    }

    card.appendChild(el('p', { className: 'small muted', text: 'Rappel 11e : arrivée dès le round 2 (Ingress à 6" d\'un bord, strictement plus de 8" d\'un ennemi ; Deep Strike n\'importe où). Les réserves initiales non arrivées sont détruites à la fin du round 3. PC non gérés par l\'app.' }));
    return card;
  }

  function setSaveError(msg) {
    state.ui.saveError = msg ? String(msg) : '';
    state.ui.saveErrorAt = msg ? nowText() : null;
  }
  function clearSaveError() { state.ui.saveError = ''; state.ui.saveErrorAt = null; }
  function safeGetItem(key) {
    try { return localStorage.getItem(key); } catch (e) { setSaveError('Lecture stockage impossible (' + key + '): ' + ((e && e.message) || e)); return null; }
  }
  function safeSetItem(key, value) {
    try { localStorage.setItem(key, value); clearSaveError(); return { ok: true }; }
    catch (e) { var msg = 'Sauvegarde impossible (' + key + '): ' + ((e && e.message) || e); setSaveError(msg); return { ok: false, error: msg }; }
  }
  function safeRemoveItem(key) {
    try { localStorage.removeItem(key); return { ok: true }; }
    catch (e) { var msg = 'Suppression stockage impossible (' + key + '): ' + ((e && e.message) || e); setSaveError(msg); return { ok: false, error: msg }; }
  }
  function readJsonKey(key) {
    var raw = safeGetItem(key);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch (e) { setSaveError('Données corrompues (' + key + '): ' + ((e && e.message) || e)); return null; }
  }
  function writeJsonKey(key, value) {
    try { return safeSetItem(key, JSON.stringify(value)); }
    catch (e) { var msg = 'Sérialisation impossible (' + key + '): ' + ((e && e.message) || e); setSaveError(msg); return { ok: false, error: msg }; }
  }

  function cloneData(value) { return JSON.parse(JSON.stringify(value)); }
  function migrateBattleSave(data) {
    if (!data || typeof data !== 'object') return null;
    var b = cloneData(data);
    var v = Number(b.version || 0);
    if (v !== 5 && v !== 6) return null;
    if (!b.missionId || !Array.isArray(b.units) || !Array.isArray(b.objectives) || !b.score) return null;
    b.version = SAVE_VERSION;
    b.saveSchema = 'ffh-mind.battle';
    b.savedAt = b.savedAt || nowText();
    b.units = b.units.map(function (u, idx) {
      var n = Object.assign({}, u);
      n.id = String(n.id || ('u-' + idx));
      n.pos = n.pos && typeof n.pos.x === 'number' && typeof n.pos.y === 'number' ? { x: n.pos.x, y: n.pos.y } : { x: 50, y: 50 };
      n.name = String(n.name || n.datasheetName || n.datasheetId || 'Unité');
      n.displayName = String(n.displayName || n.name);
      // Anciennes sauvegardes : retirer le suffixe « (proxy …) » des noms (sauf nom propre ou suffixe #n).
      if (!n.customName) {
        var officialName = officialUnitName(n.name);
        if (officialName !== n.name) {
          n.name = officialName;
          if (n.displayName.indexOf('#') === -1) n.displayName = officialName;
        }
      }
      n.instanceId = String(n.instanceId || n.id);
      n.turn = n.turn && typeof n.turn === 'object' ? n.turn : { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, action: '' };
      // Réserves (11e) : champs optionnels, jamais inventés sur une vieille partie.
      n.reserve = n.reserve && typeof n.reserve === 'object' ? n.reserve : null;
      n.offTable = !!(n.offTable && n.reserve);
      if (!Array.isArray(n.modelPositions)) n.modelPositions = undefined;
      if (n.side !== 'SM' && n.side !== 'TYR') n.side = /tyr/i.test(String(n.faction || '')) ? 'TYR' : n.side;
      return n;
    });
    b.objectives = b.objectives.map(function (o, idx) { return Object.assign({ id: o && o.id || ('obj-' + idx), name: o && o.name || ('Objectif ' + (idx + 1)), x: o && o.x || 50, y: o && o.y || 50, holder: o ? o.holder : null }, o || {}); });
    b.score = b.score && typeof b.score === 'object' ? { SM: Number(b.score.SM) || 0, TYR: Number(b.score.TYR) || 0 } : { SM: 0, TYR: 0 };
    b.cp = b.cp && typeof b.cp === 'object' ? { SM: Number(b.cp.SM) || 0, TYR: Number(b.cp.TYR) || 0 } : { SM: 0, TYR: 0 };
    b.log = Array.isArray(b.log) ? b.log : [];
    b.tyrMoveTrails = Array.isArray(b.tyrMoveTrails) ? b.tyrMoveTrails : [];
    b.reservesArrived = Array.isArray(b.reservesArrived) ? b.reservesArrived : [];
    b.reserveTokens = Array.isArray(b.reserveTokens) ? b.reserveTokens.filter(function (tk) { return tk && typeof tk.x === 'number' && typeof tk.y === 'number'; }) : [];
    if (b._tyrRapidIngressRound === undefined) b._tyrRapidIngressRound = 0;
    if (b._tyrAwaitRapid === undefined) b._tyrAwaitRapid = false;
    // Tyranids AI-only: keep legacy fields but do not require them.
    if (b.tyrDetachmentIds === undefined) b.tyrDetachmentIds = [];
    if (b.tyrDetachmentId === undefined) b.tyrDetachmentId = null;
    if (b.smDetachmentIds === undefined && b.smDetachmentId) b.smDetachmentIds = [b.smDetachmentId];
    if (b.smDetachmentIds === undefined) b.smDetachmentIds = [];
    return b;
  }
  function isValidBattle(data) {
    var b = migrateBattleSave(data);
    if (!b) return false;
    return b.units.every(function (u) { return u && typeof u.id === 'string' && u.pos && typeof u.pos.x === 'number' && typeof u.pos.y === 'number'; });
  }
  function loadSaved() {
    var data = readJsonKey(STORAGE_KEY);
    if (!data) return null;
    var migrated = migrateBattleSave(data);
    if (!migrated) { setSaveError('Sauvegarde de bataille invalide ou version non supportée. Aucune donnée écrasée.'); return null; }
    if (Number(data.version) !== SAVE_VERSION) {
      // migrate in place after successful validation
      logEvent(migrated, 'Sauvegarde migrée vers v' + SAVE_VERSION + '.');
      writeJsonKey(STORAGE_KEY, migrated);
    }
    return migrated;
  }
  function pushBackup(kind, payload) {
    try {
      var raw = safeGetItem(BACKUP_KEY);
      var list = [];
      if (raw) {
        try { var parsed = JSON.parse(raw); if (Array.isArray(parsed)) list = parsed; else { setSaveError('Backup impossible: stockage backup corrompu.'); return false; } }
        catch (e) { setSaveError('Backup impossible: stockage backup corrompu.'); return false; }
      }
      list.unshift({ kind: kind, at: nowText(), payload: cloneData(payload) });
      if (list.length > MAX_BACKUPS) list = list.slice(0, MAX_BACKUPS);
      var wr = writeJsonKey(BACKUP_KEY, list);
      if (!wr.ok) { setSaveError('Backup impossible: ' + (wr.error || 'écriture impossible')); return false; }
      return true;
    } catch (e) { setSaveError('Backup impossible: ' + ((e && e.message) || e)); return false; }
  }
  function listBackups() {
    var list = readJsonKey(BACKUP_KEY);
    return Array.isArray(list) ? list : [];
  }
  function save() {
    if (!state.battle) { return safeRemoveItem(STORAGE_KEY); }
    state.battle.version = SAVE_VERSION;
    state.battle.savedAt = nowText();
    return writeJsonKey(STORAGE_KEY, state.battle);
  }
  function saveUi() {
    writeJsonKey(UI_KEY, { manualDice: !!state.ui.manualDice, zoom: state.ui.zoom, difficulty: state.ui.difficulty || 'normal' });
  }
  function loadUi() {
    var ui = readJsonKey(UI_KEY);
    if (!ui || typeof ui !== 'object') return;
    if (typeof ui.manualDice === 'boolean') state.ui.manualDice = ui.manualDice;
    if (typeof ui.zoom === 'number') state.ui.zoom = ui.zoom;
    if (typeof ui.difficulty === 'string') state.ui.difficulty = ui.difficulty;
  }
  function migrateCampaignSave(data) {
    if (!data || typeof data !== 'object') return null;
    var c = cloneData(data);
    if (c.version !== 1 && c.version !== CAMPAIGN_VERSION) return null;
    if (!Array.isArray(c.pool)) return null;
    c.version = CAMPAIGN_VERSION;
    c.saveSchema = 'ffh-mind.campaign';
    c.savedAt = c.savedAt || nowText();
    c.hive = c.hive && typeof c.hive === 'object' ? c.hive : { threatLevel: 0, adaptations: [], losses: 0, survivors: 0, reinforcements: [], mutations: [], history: [] };
    c.hive.threatLevel = Math.max(0, Math.min(10, Number(c.hive.threatLevel) || 0));
    c.hive.adaptations = Array.isArray(c.hive.adaptations) ? c.hive.adaptations : [];
    c.hive.history = Array.isArray(c.hive.history) ? c.hive.history : [];
    c.hive.reinforcements = Array.isArray(c.hive.reinforcements) ? c.hive.reinforcements : [];
    c.hive.mutations = Array.isArray(c.hive.mutations) ? c.hive.mutations : [];
    c.pool = c.pool.map(function (e, idx) {
      var n = Object.assign({}, e);
      n.instanceId = String(n.instanceId || (n.datasheetId || 'unit') + '#c' + (idx + 1));
      n.displayName = String(n.displayName || n.name || n.datasheetId || 'Unité');
      n.name = String(n.name || n.displayName);
      return n;
    });
    c.results = c.results && typeof c.results === 'object' ? c.results : {};
    return c;
  }
  function loadCampaign() {
    var data = readJsonKey(CAMPAIGN_KEY);
    if (!data) return null;
    var c = migrateCampaignSave(data);
    if (!c) { setSaveError('Sauvegarde de campagne invalide. Aucune donnée écrasée.'); return null; }
    if (Number(data.version) !== CAMPAIGN_VERSION) writeJsonKey(CAMPAIGN_KEY, c);
    return c;
  }
  function saveCampaign() {
    if (!state.campaign) { return safeRemoveItem(CAMPAIGN_KEY); }
    state.campaign.version = CAMPAIGN_VERSION;
    state.campaign.savedAt = nowText();
    return writeJsonKey(CAMPAIGN_KEY, state.campaign);
  }
  function resetCampaign() { state.campaign = null; safeRemoveItem(CAMPAIGN_KEY); }

  function exportSaveBundle() {
    var bundle = {
      schema: 'ffh-mind.save-bundle',
      exportedAt: nowText(),
      app: { name: 'FLAME BEARERS - HIVE MIND', saveVersion: SAVE_VERSION, campaignVersion: CAMPAIGN_VERSION },
      battle: state.battle ? migrateBattleSave(state.battle) : null,
      campaign: state.campaign ? migrateCampaignSave(state.campaign) : null,
      ui: { manualDice: !!state.ui.manualDice, zoom: state.ui.zoom || 1, difficulty: state.ui.difficulty || 'normal' }
    };
    return JSON.stringify(bundle, null, 2);
  }
  function downloadExport() {
    try {
      var json = exportSaveBundle();
      var blob = new Blob([json], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'ffh-mind-save-' + String(nowText()).replace(/[: ]/g, '-') + '.json';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setSaveError('');
      state.ui.saveNotice = 'Export JSON créé.';
    } catch (e) { setSaveError('Export impossible: ' + ((e && e.message) || e)); }
  }
  function importSaveBundle(text) {
    var data;
    try { data = JSON.parse(String(text || '')); } catch (e) { setSaveError('Import impossible: JSON invalide.'); return false; }
    var battle = data && data.battle ? migrateBattleSave(data.battle) : null;
    var campaign = data && data.campaign ? migrateCampaignSave(data.campaign) : null;
    if (data && data.battle && !battle) { setSaveError('Import refusé: bataille invalide/incompatible.'); return false; }
    if (data && data.campaign && !campaign) { setSaveError('Import refusé: campagne invalide/incompatible.'); return false; }
    if (!battle && !campaign && !(data && data.ui)) { setSaveError('Import refusé: fichier sans données reconnues.'); return false; }
    var backupOk = pushBackup('before-import', { battle: state.battle, campaign: state.campaign, ui: { manualDice: state.ui.manualDice, zoom: state.ui.zoom } });
    if (!backupOk) { setSaveError('Import annulé: backup préalable impossible (' + (state.ui.saveError || 'erreur stockage') + ').'); return false; }
    var prevBattle = state.battle ? cloneData(state.battle) : null;
    var prevCampaign = state.campaign ? cloneData(state.campaign) : null;
    if (battle) { state.battle = battle; var sb = writeJsonKey(STORAGE_KEY, migrateBattleSave(state.battle)); if (!sb.ok) { state.battle = prevBattle; if (prevBattle) writeJsonKey(STORAGE_KEY, prevBattle); else safeRemoveItem(STORAGE_KEY); setSaveError('Import bataille échoué: ' + (sb.error || 'écriture impossible') + '. État précédent conservé.'); return false; } }
    if (campaign) { state.campaign = campaign; var sc = writeJsonKey(CAMPAIGN_KEY, migrateCampaignSave(state.campaign)); if (!sc.ok) { state.campaign = prevCampaign; if (prevCampaign) writeJsonKey(CAMPAIGN_KEY, prevCampaign); else safeRemoveItem(CAMPAIGN_KEY); if (battle) { state.battle = prevBattle; if (prevBattle) writeJsonKey(STORAGE_KEY, prevBattle); else safeRemoveItem(STORAGE_KEY); } setSaveError('Import campagne échoué: ' + (sc.error || 'écriture impossible') + '. État précédent conservé.'); return false; } }
    if (data && data.ui && typeof data.ui === 'object') {
      if (typeof data.ui.manualDice === 'boolean') state.ui.manualDice = data.ui.manualDice;
      if (typeof data.ui.zoom === 'number') state.ui.zoom = data.ui.zoom;
      if (typeof data.ui.difficulty === 'string') state.ui.difficulty = data.ui.difficulty;
      saveUi();
    }
    state.ui.saveNotice = 'Import terminé.';
    clearSaveError();
    return true;
  }


  /* ---------- battle model ---------- */

  function parseModelCount(comp) { var m = String(comp || '').match(/(\d+)/); return m ? parseInt(m[1], 10) : 1; }

  function isAttachedLeader(u) { return !!(u && u.attachedTo); }
  function bodyguardOf(battle, leader) {
    if (!leader || !leader.attachedTo) return null;
    return (battle.units || []).find(function (u) { return u.id === leader.attachedTo; }) || null;
  }
  function attachedLeadersOf(battle, bodyguardId, includeDead) {
    return (battle.units || []).filter(function (u) {
      return u.attachedTo === bodyguardId && (includeDead || isAlive(u));
    });
  }
  function releaseAttachedLeaders(battle, bodyguard) {
    if (!battle || !bodyguard) return;
    attachedLeadersOf(battle, bodyguard.id, true).forEach(function (leader) { leader.attachedTo = null; });
  }
  function normalizeAttachedLeaders(battle) {
    if (!battle || !Array.isArray(battle.units)) return;
    battle.units.forEach(function (u) {
      if (!isAttachedLeader(u)) return;
      var bodyguard = bodyguardOf(battle, u);
      if (!bodyguard || !isAlive(bodyguard)) u.attachedTo = null;
      else u.pos = { x: bodyguard.pos.x, y: bodyguard.pos.y };
    });
    battle.units.forEach(function (u) { if (!isAttachedLeader(u)) syncAttachedLeaders(battle, u); });
  }
  function syncAttachedLeaders(battle, bodyguard) {
    if (!battle || !bodyguard || isAttachedLeader(bodyguard)) return;
    var pos = bodyguard.pos && isFinite(bodyguard.pos.x) && isFinite(bodyguard.pos.y) ? bodyguard.pos : { x: 50, y: 50 };
    attachedLeadersOf(battle, bodyguard.id, true).forEach(function (leader) {
      leader.pos = { x: pos.x, y: pos.y };
    });
  }
  function leaderMappings() { return (overrides && overrides.leaders) || []; }
  function canLeaderAttach(leaderDatasheetId, attachedDatasheetId) {
    return leaderMappings().some(function (m) {
      return String(m.leaderId) === String(leaderDatasheetId) && String(m.attachedId) === String(attachedDatasheetId);
    });
  }
  function leaderOptions(leaderDatasheetId) {
    var ids = [];
    leaderMappings().forEach(function (m) {
      if (String(m.leaderId) !== String(leaderDatasheetId)) return;
      if (ids.indexOf(String(m.attachedId)) === -1) ids.push(String(m.attachedId));
    });
    return ids;
  }
  function costFor(ds, sel) {
    // Source réelle (refresh.mjs) : ds.costOptions [{models, cost}], repli ds.points.
    var costs = Array.isArray(ds && ds.costOptions) ? ds.costOptions : (Array.isArray(ds && ds.costs) ? ds.costs : []);
    if (!costs.length) return { models: '', cost: Number(ds && ds.points) || 0 };
    var i = Math.max(0, Math.min(costs.length - 1, Number(sel && sel.costIndex) || 0));
    var chosen = costs[i] || costs[0] || { models: '', cost: 0 };
    var chosenCost = chosen.cost !== undefined && chosen.cost !== null ? Number(chosen.cost) : (Number(ds && ds.points) || 0);
    return { models: chosen.models || '', cost: isFinite(chosenCost) ? chosenCost : 0 };
  }
  function enhancementPoints(e) {
    if (!e) return 0;
    var v = e.cost !== undefined && e.cost !== null ? Number(e.cost) : Number(e.points);
    return isFinite(v) ? v : 0;
  }
  function isKnightErrantUnit(ds) {
    if (!ds) return false;
    var name = String(ds.name || '').toLowerCase();
    return ds.faction === 'QI' && (name.indexOf('knight errant') !== -1 || name.indexOf('chevalier errant') !== -1);
  }
  function isEpicHeroUnit(ds) {
    var kws = Array.isArray(ds && ds.keywords) ? ds.keywords : [];
    return kws.some(function (k) { return String(k).toLowerCase() === 'epic hero'; }) || /epic hero/i.test(String(ds && ds.roleLabel || ''));
  }
  function isCharacterUnit(ds) {
    var kws = Array.isArray(ds && ds.keywords) ? ds.keywords : [];
    return kws.some(function (k) { return String(k).toLowerCase() === 'character'; }) || /character/i.test(String(ds && ds.roleLabel || ''));
  }
  function eligibleEnhancementsFor(ds, side) {
    if (!ds || side !== 'SM') return [];
    var detIds = (window.__ffhmDets && typeof window.__ffhmDets.SM === 'function') ? window.__ffhmDets.SM() : [];
    if (!detIds || !detIds.length) {
      var fallback = (state.battle && state.battle.smDetachmentIds) || [];
      detIds = fallback;
    }
    if (!detIds || !detIds.length) return [];
    var out = [];
    detIds.forEach(function (detId) {
      var det = getDetachment(detId);
      if (!det) return;
      (det.enhancements || []).forEach(function (e) {
        var ok = true;
        if (Array.isArray(e.eligibleKeywords) && e.eligibleKeywords.length) {
          var kws = (ds.keywords || []).map(function (k) { return String(k).toLowerCase(); });
          ok = e.eligibleKeywords.some(function (need) { return kws.indexOf(String(need).toLowerCase()) !== -1; });
        }
        if (ok) out.push({ detachmentId: det.id, detachmentName: det.name, enhancement: e });
      });
    });
    return out;
  }
  function enhancementCostFor(side, sel, enhancementId) {
    if (!enhancementId || side !== 'SM') return 0;
    var ds = sel && sel._ds ? sel._ds : null;
    // fallback: find by looking through current dets
    var detIds = (window.__ffhmDets && typeof window.__ffhmDets.SM === 'function') ? window.__ffhmDets.SM() : ((state.battle && state.battle.smDetachmentIds) || []);
    var found = 0;
    (detIds || []).forEach(function (detId) {
      var det = getDetachment(detId); if (!det) return;
      (det.enhancements || []).forEach(function (e) { if (String(e.id) === String(enhancementId)) found = enhancementPoints(e); });
    });
    return found;
  }
  function attachRoleFor(ds) {
    if (!ds || !Array.isArray(ds.abilities)) return '';
    var names = ds.abilities.map(function (a) { return a && a.name; });
    if (names.indexOf('Leader') !== -1) return 'Leader';
    if (names.indexOf('Support') !== -1) return 'Support';
    return '';
  }
  function isAttachableUnit(ds) {
    return !!attachRoleFor(ds);
  }
  function unitByOccurrence(battle, side, datasheetId, occurrence) {
    var list = (battle.units || []).filter(function (u) { return u.side === side && String(u.datasheetId) === String(datasheetId); });
    var idx = occurrence === undefined || occurrence === null ? 0 : Math.max(0, Number(occurrence) || 0);
    return list[idx] || null;
  }
  function attachLeaders(battle, leaderAttachments) {
    // Formes acceptées : carte {leaderId: attachedId} (legacy) ou tableau d'entrées
    // {leaderId, leaderOccurrence, attachedId, attachedOccurrence} (instances du builder).
    var entries = [];
    if (Array.isArray(leaderAttachments)) {
      leaderAttachments.forEach(function (en) {
        if (!en) return;
        entries.push({
          leaderId: String(en.leaderId || ''),
          leaderOccurrence: en.leaderOccurrence,
          attachedId: String(en.attachedId || ''),
          attachedOccurrence: en.attachedOccurrence
        });
      });
    } else {
      var map = leaderAttachments || {};
      Object.keys(map).forEach(function (leaderDatasheetId) {
        entries.push({ leaderId: String(leaderDatasheetId), leaderOccurrence: 0, attachedId: String(map[leaderDatasheetId] || ''), attachedOccurrence: 0 });
      });
    }
    entries.forEach(function (en) {
      if (!en.attachedId || !canLeaderAttach(en.leaderId, en.attachedId)) return;
      var leader = unitByOccurrence(battle, 'SM', en.leaderId, en.leaderOccurrence);
      var bodyguard = unitByOccurrence(battle, 'SM', en.attachedId, en.attachedOccurrence);
      if (!leader || !bodyguard || leader === bodyguard || leader.attachedTo) return;
      if (attachedLeadersOf(battle, bodyguard.id, true).length > 0) return; // un garde du corps ne peut avoir qu’un personnage attaché
      leader.attachedTo = bodyguard.id;
      leader.leaderRole = attachRoleFor(getDatasheet(leader.datasheetId)) || 'Leader';
      leader.pos = { x: bodyguard.pos.x, y: bodyguard.pos.y };
    });
  }

  function makeUnit(datasheetId, side, woundsBonus) {
    var ds = getDatasheet(datasheetId);
    if (!ds) return null;
    var modelCount = parseModelCount(ds.composition) || 1;
    var baseW = (ds.models && ds.models[0] && ds.models[0].W) ? Number(ds.models[0].W) : 1;
      var wb = Number(woundsBonus) || 0;
      var wpm = baseW + wb;
    var baseName = officialUnitName(ds.name);
    var _uid = uid(side);
    return {
      id: _uid,
      instanceId: _uid,
      datasheetId: ds.id,
      side: side,
      name: baseName,
      displayName: baseName,
      customName: '',
      modelCount: modelCount,
      modelsStart: modelCount,
      woundsPerModel: wpm, woundsBonus: wb,
      woundsRemaining: modelCount * wpm,
      pos: { x: 50, y: side === 'SM' ? 88 : 12 },
      status: 'active',
      battleshocked: false,
      enhancement: null,
      selectedWeaponIds: (ds.weapons || []).map(function (w) { return w.id || w.name; }),
      turn: { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, action: '' }
    };
  }

  function zoneRect(zone, table) {
    if (!zone) return null;
    var w = table.w, h = table.h;
    var xMin = zone.xMin === undefined ? 0 : zone.xMin;
    var xMax = zone.xMax === undefined ? 100 : zone.xMax;
    return { x0: xMin / 100 * w, y0: zone.yMin / 100 * h, x1: xMax / 100 * w, y1: zone.yMax / 100 * h };
  }

  /** Terrain automatique, déterministe, régénérable (seed de bataille). */
  function generateTerrain(battle) {
    var mission = getMission(battle.missionId);
    var spec = (mission && mission.terrain) || { count: 7, types: ['building', 'ruin', 'barricade', 'forest'] };
    var zones = [];
    if (mission && mission.deployment) {
      [mission.deployment.sm, mission.deployment.tyr].forEach(function (z) {
        var r = zoneRect(z, battle.table);
        if (r) zones.push(r);
      });
    }
    var points = (battle.objectives || []).map(function (o) {
      return { x: o.x / 100 * battle.table.w, y: o.y / 100 * battle.table.h, r: 4 };
    });
    battle.terrain = T.generate({
      seed: battle.terrainSeed || battle.seed,
      table: battle.table,
      spec: spec,
      avoidZones: zones,
      avoidPoints: points
    });
    return battle.terrain;
  }

  /** L'IA tyranide décide elle-même qui commence en réserve (plafond 50 %). */
  function chooseTyranidReserves(battle) {
    var tyr = (battle.units || []).filter(function (u) { return u.side === 'TYR' && isAlive(u); });
    if (!tyr.length) return;
    var descriptors = tyr.map(function (u) {
      var tr = reserveTraitsOf(u);
      var ds = getDatasheet(u.datasheetId);
      var kws = ((ds && ds.keywords) || []).map(function (k) { return String(k).toLowerCase(); });
      return {
        id: u.id, name: uName(u), points: unitPointsValue(u),
        deepStrike: !!tr.deepStrike,
        reposition: !!tr.reposition,
        synapse: kws.indexOf('synapse') !== -1,
        countsAgainstLimit: tr.countsAgainstLimit !== false,
        aerialOnly: !!tr.aerialSeeding
      };
    });
    var plan = AI.reservePlan(descriptors, { targetRatio: 0.35 });
    var plannedIds = plan.ids.slice();
    var reservedIds = {};
    function canReserveId(id) {
      var next = tyr.filter(function (u) { return !reservedIds[u.id] && String(u.id) !== String(id); });
      if (next.length < 2) return false;
      var hasSynapse = next.some(function (u) { return descriptors.find(function (d) { return String(d.id) === String(u.id); }) && (descriptors.find(function (d) { return String(d.id) === String(u.id); }) || {}).synapse; });
      var totalSynapse = descriptors.some(function (d) { return d.synapse; });
      if (totalSynapse && !hasSynapse) return false;
      return true;
    }
    (battle.units || []).forEach(function (u) {
      if (u.side !== 'TYR') return;
      var tr = reserveTraitsOf(u);
      var forced = !!tr.aerialSeeding;
      if (!forced && plannedIds.indexOf(u.id) === -1) return;
      if (!forced && !canReserveId(u.id)) return;
      if (forced && !canReserveId(u.id)) {
        logEvent(battle, uName(u) + ' doit démarrer en réserve (aptitude de fiche), mais aucune unité relais sûre ne reste : réserve forcée, garde minimale impossible.');
      }
      reservedIds[u.id] = true;
      u.offTable = true;
      u.reserve = {
        kind: 'initial',
        deepStrike: !!tr.deepStrike,
        teleport: !!tr.teleportHomer,
        source: forced ? abilitySourceName(u, /aerial seeding/i) : 'Plan de la Ruche',
        sinceRound: 0,
        origin: { x: u.pos.x, y: u.pos.y },
        minRound: tr.arrivalMinRound,
        maxRound: tr.arrivalMaxRound,
        countsAgainstLimit: tr.countsAgainstLimit !== false,
        arrivedRound: null
      };
    });
    var actual = descriptors.filter(function (d) { return !!reservedIds[d.id]; });
    var actualPts = actual.reduce(function (s, d) { return s + (Number(d.points) || 0); }, 0);
    if (actual.length) {
      var reasons = actual.map(function (d) { return d.name + ' en réserve (' + (Number(d.points) || 0) + ' pts' + (d.deepStrike ? ', Deep Strike' : '') + (d.aerialOnly ? ', Aerial Seeding' : '') + ')'; });
      logEvent(battle, 'Réserves tyranides (' + actualPts + ' / ' + plan.limit + ' pts max) : ' + reasons.join(' ; ') + '.');
    } else if (plan.reasons.length) {
      logEvent(battle, 'Réserves tyranides : aucune réserve sûre (garde minimale sur table).');
    }
  }

  function newBattle(config) {
    var mission = getMission(config.missionId);
    var sizeId = config.tableSize || (mission && mission.table && mission.table.default) || '44x30';
    var size = T.TABLE_SIZES.find(function (s) { return s.id === sizeId; }) || T.TABLE_SIZES[1];
    var battle = {
      version: SAVE_VERSION,
      seed: String(config.seed || ('seed-' + Math.floor(Math.random() * 100000))),
      difficulty: String(config.difficulty || state.ui.difficulty || 'normal'),
      missionId: mission ? mission.id : 'm1',
      tableSize: size.id,
      table: { w: size.w, h: size.h },
      terrainSeed: String(config.terrainSeed || ('terrain-' + (mission ? mission.id : 'm1') + '-' + size.id)),
      terrain: [],
      campaignMission: !!config.campaignMission,
      missionIndex: Number(config.missionIndex) || 1,
      missionName: String(config.missionName || ''),
      budget: Number(config.budget) || 0,
      _missionRewards: (mission && mission.rewards) ? mission.rewards : null,
      round: 1,
      phase: 'deploy',
      playerStep: 'move',
      activeSide: 'SM',
      firstTurn: config.firstTurn || 'SM',
      smDetachmentId: config.smDetachmentId || (rules.detachments.find(function(d){return d.faction==='SM';})||{}).id || '000000750',
      smDetachmentIds: config.smDetachmentIds || [config.smDetachmentId || (rules.detachments.find(function(d){return d.faction==='SM';})||{}).id || '000000750'],
      // Tyranides pilotés par l'IA : pas de détachement sélectionné par le joueur.
      tyrDetachmentId: null,
      tyrDetachmentIds: [],
      units: [],
      objectives: (mission ? mission.objectives : []).map(function (o) { return { id: o.id, name: o.name, x: o.x, y: o.y, holder: null }; }),
      score: { SM: 0, TYR: 0 },
      cp: { SM: 0, TYR: 0 },
      log: [],
      _rngState: E.hashSeed(String(config.seed || 'seed')),
      tyrPhaseResolvedRound: 0,
      pending: null,
      lastMove: null,
      tyrMoveTrails: [],
      reservesArrived: [],
      reserveTokens: []
    };
    var _poolUse = {};
    var _smSpecIdx = 0, _tyrSpecIdx = 0;
    var _copySeen = {};
    (config.smIds || []).forEach(function (id) {
      var wb = 0, poolInst = '', poolCustomName = '';
      if (window.FFHMCampaign && state.campaign) {
        var matches = (state.campaign.pool || []).filter(function (e) { return e.datasheetId === id; });
        var k = _poolUse[id] || 0;
        var entry = matches[k] || null;
        if (!entry) entry = window.FFHMCampaign.ensureEntry(state.campaign, id, (getDatasheet(id) || {}).name || id, 'unit-' + id + '#' + (k + 1));
        if (entry) { wb = entry.woundsBonus || 0; poolInst = entry.instanceId || ''; poolCustomName = String(entry.customName || '').trim(); _poolUse[id] = k + 1; }
      }
      var u = makeUnit(id, 'SM', wb);
      if (u) {
        if (poolInst) u.poolInstanceId = poolInst;
        if (poolCustomName) { u.customName = poolCustomName; u.displayName = poolCustomName; }
        u.copyIndex = _copySeen[id] || 0; _copySeen[id] = u.copyIndex + 1;
        if (Array.isArray(config.smSpecs)) {
          var smSpecFound = config.smSpecs.find(function (sp) { return sp && String(sp.datasheetId) === String(id) && Number(sp.occurrence) === u.copyIndex; });
          if (smSpecFound) u.pickerSpec = smSpecFound;
        }
        _smSpecIdx += 1;
        battle.units.push(u);
      }
    });
    _copySeen = {};
    (config.tyrIds || []).forEach(function (id) {
      var u = makeUnit(id, 'TYR');
      if (u) {
        u.copyIndex = _copySeen[id] || 0; _copySeen[id] = u.copyIndex + 1;
        if (Array.isArray(config.tyrSpecs)) {
          var tyrSpecFound = config.tyrSpecs.find(function (sp) { return sp && String(sp.datasheetId) === String(id) && Number(sp.occurrence) === u.copyIndex; });
          if (tyrSpecFound) u.pickerSpec = tyrSpecFound;
        }
        _tyrSpecIdx += 1;
        battle.units.push(u);
      }
    });
    chooseTyranidReserves(battle);
    placeDefaults(battle);
    attachLeaders(battle, config.leaderAttachments);
    (battle.units || []).forEach(function (u) { if (!isAttachedLeader(u)) syncAttachedLeaders(battle, u); });
    generateTerrain(battle);
    logEvent(battle, 'Bataille créée — ' + (mission ? mission.name : 'Mission 1') + '. Seed: ' + battle.seed);
    logEvent(battle, 'Table ' + battle.table.w + '" x ' + battle.table.h + '" — terrain auto: ' + battle.terrain.length + ' pièce(s) (seed ' + battle.terrainSeed + ').');
    logEvent(battle, 'Initiative: ' + (battle.firstTurn === 'SM' ? 'Flame Bearers' : 'Tyranides') + ' commencent.');
    logEvent(battle, 'Déploiement: placez vos unités SM dans la zone sud, puis validez.');
    return battle;
  }

  function placeDefaults(battle) {
    var mission = getMission(battle.missionId);
    var smZone = mission && mission.deployment ? mission.deployment.sm : null;
    var tyrZone = mission && mission.deployment ? mission.deployment.tyr : null;
    var sm = battle.units.filter(function (u) { return u.side === 'SM' && !u.offTable; });
    var tyr = battle.units.filter(function (u) { return u.side === 'TYR' && !u.offTable; });
    var smY = smZone ? (smZone.yMin + smZone.yMax) / 2 : 88;
    var tyrY = tyrZone ? (tyrZone.yMin + tyrZone.yMax) / 2 : 12;
    var smX0 = smZone && smZone.xMin !== undefined ? smZone.xMin : 15;
    var smX1 = smZone && smZone.xMax !== undefined ? smZone.xMax : 85;
    var tyrX0 = tyrZone && tyrZone.xMin !== undefined ? tyrZone.xMin : 15;
    var tyrX1 = tyrZone && tyrZone.xMax !== undefined ? tyrZone.xMax : 85;
    sm.forEach(function (u, i) {
      var span = smX1 - smX0;
      var x = sm.length > 1 ? smX0 + (span * i) / (sm.length - 1) : (smX0 + smX1) / 2;
      u.pos = { x: E.clamp(x, 3, 97), y: E.clamp(smY, 3, 97) };
    });
    // Déploiement TYR organique (pas ligne droite) : scatter seedé dans la zone, clampé.
    var split = tyrZone && tyrZone.split;
    var rng = makeSeededRng(String(battle.seed || 'seed') + '|tyr-deploy');
    var tableW = battle.table.w, tableH = battle.table.h;
    var zoneYMin = tyrZone ? tyrZone.yMin : 3;
    var zoneYMax = tyrZone ? tyrZone.yMax : 97;
    // split : deux flancs. m3 n'a pas xMin/xMax ; officiel x 0-30 + x 70-100.
    var hasExplicitX = tyrZone && tyrZone.xMin !== undefined && tyrZone.xMax !== undefined;
    var fullX0 = hasExplicitX ? tyrZone.xMin : (split ? 0 : tyrX0);
    var fullX1 = hasExplicitX ? tyrZone.xMax : (split ? 100 : tyrX1);
    var nTYR = tyr.length;
    var halfCount = Math.max(1, Math.ceil(nTYR / 2));
    tyr.forEach(function (u, i) {
      var baseRPctX = (baseRadiusInches(u) + 0.4) / tableW * 100;
      var baseRPctY = (baseRadiusInches(u) + 0.4) / tableH * 100;
      var xLo = fullX0 + baseRPctX, xHi = fullX1 - baseRPctX;
      var yLo = zoneYMin + baseRPctY, yHi = zoneYMax - baseRPctY;
      var col = i, ncols = Math.max(1, nTYR);
      if (split) {
        var span = xHi - xLo;
        var leftGroup = i < halfCount;
        var groupIdx = leftGroup ? i : i - halfCount;
        var groupCount = leftGroup ? halfCount : Math.max(1, nTYR - halfCount);
        var leftX1 = xLo + span * 0.3;
        var rightX0 = xLo + span * 0.7;
        xLo = leftGroup ? xLo : rightX0;
        xHi = leftGroup ? leftX1 : xHi;
        col = groupIdx; ncols = groupCount;
      }
      if (xHi < xLo) { var mx = (xLo + xHi) / 2; xLo = mx; xHi = mx; }
      if (yHi < yLo) { var my = (yLo + yHi) / 2; yLo = my; yHi = my; }
      // organic jitter : pas une ligne droite, mais reste dans la zone.
      var nx = xLo + rng() * (xHi - xLo);
      var ny = yLo + rng() * (yHi - yLo);
      var centerX = xLo + ((col + 0.5) / ncols) * (xHi - xLo);
      nx = (nx * 0.55) + (centerX * 0.45) + (rng() - 0.5) * Math.max(1.5, (xHi - xLo) / (ncols + 1));
      ny = ny + (rng() - 0.5) * Math.max(1.5, (yHi - yLo) * 0.5);
      // clamp final au zone, pas seulement à la table.
      nx = E.clamp(nx, xLo, xHi);
      ny = E.clamp(ny, yLo, yHi);
      u.pos = { x: nx, y: ny };
    });
    repairTyranidSeparation(battle);
  }

  function repairTyranidSeparation(battle, onlyUnitId) {
    var table = battle.table || { w: TW(), h: TH() };
    var tyr = (battle.units || []).filter(function (u) { return u.side === 'TYR' && isAlive(u) && !u.offTable && (!onlyUnitId || u.id === onlyUnitId); });
    function tyrOverlap(u) { return unitOverlapsOther(u, u.pos, battle, function (o) { return o.side === 'TYR'; }); }
    function tryCandidate(u, candidate) {
      u.pos = candidate;
      if (tyrOverlap(u)) return false;
      // Ne jamais garer une unité au sol à l'intérieur d'un décor bloquant (sinon départ bloqué à chaque activation).
      if (!unitIsFlying(u)) {
        var inside = T.insideTerrain({ x: candidate.x / 100 * table.w, y: candidate.y / 100 * table.h }, battle.terrain || []);
        if (inside && (T.TYPES[inside.type] || {}).blocksMovement) return false;
      }
      return true;
    }
    var ok = true;
    tyr.forEach(function (u) {
      if (!tyrOverlap(u)) return;
      var original = { x: u.pos.x, y: u.pos.y };
      var maxRadius = Math.max(table.w, table.h) / 2;
      var found = false;
      for (var radius = 0.5; radius <= maxRadius && !found; radius += 0.5) {
        for (var angle = 0; angle < 360; angle += 30) {
          var rad = angle * Math.PI / 180;
          var candidate = {
            x: E.clamp(original.x + (Math.cos(rad) * radius / table.w) * 100, 2, 98),
            y: E.clamp(original.y + (Math.sin(rad) * radius / table.h) * 100, 2, 98)
          };
          if (tryCandidate(u, candidate)) { found = true; break; }
        }
      }
      // Fallback grille exhaustive si les anneaux 30° n’ont pas trouvé de place.
      for (var gx = 2; gx <= 98 && !found; gx += 1) {
        for (var gy = 2; gy <= 98 && !found; gy += 1) {
          if (tryCandidate(u, { x: gx, y: gy })) { found = true; break; }
        }
      }
      if (!found) { u.pos = original; ok = false; }
    });
    return ok;
  }

  function makeSeededRng(seed) {
    var h = E.hashSeed(String(seed || 'seed'));
    return function () {
      h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
      return h / 4294967296;
    };
  }

  function logEvent(battle, text, meta) {
    var entry = { t: nowText(), text: String(text) };
    if (meta && typeof meta === 'object') entry.meta = meta;
    battle.log.unshift(entry);
    if (battle.log.length > 200) battle.log.length = 200;
  }


  /** Réserves : unités listées dans mission.reserves arrivent au début du round indiqué. */
  function spawnReserves(battle) {
    var mission = getMission(battle.missionId);
    if (!mission || !mission.reserves || !mission.reserves.length) return 0;
    battle.reservesArrived = battle.reservesArrived || [];
    var added = 0;
    mission.reserves.forEach(function (r) {
      if (!r || !r.ids) return;
      if (Number(r.round) !== Number(battle.round)) return;
      var side = r.side || 'TYR';
      var n = (r.ids || []).length;
      (r.ids || []).forEach(function (id, idx) {
        var key = 'R' + r.round + '-' + side + '-' + id + '-' + idx;
        if (battle.reservesArrived.indexOf(key) !== -1) return;
        var u = makeUnit(id, side);
        if (!u) return;
        u.isReserve = true;
        u.reserveRound = Number(r.round);
        if (side === 'TYR' && battle._tyrPlan && Array.isArray(battle._tyrPlan.reserves)) {
          var reserveAssign = battle._tyrPlan.reserves.find(function (ra) { return String(ra.datasheetId) === String(id) && Number(ra.round) === Number(r.round); });
          if (reserveAssign && reserveAssign.objectiveId) {
            u._reserveObjectiveId = reserveAssign.objectiveId;
            // Amorcer la mémoire tactique : l'hystérésis du prochain plan favorisera cet objectif.
            battle._tyrIntents = battle._tyrIntents || {};
            if (!battle._tyrIntents[u.id]) battle._tyrIntents[u.id] = { intent: 'objective', objectiveId: reserveAssign.objectiveId, group: 'assaut', reason: 'Réserve : objectif assigné par le plan de Ruche.' };
          }
        }
        var span = n > 1 ? idx * (60 / (n - 1)) : 30;
        u.pos = { x: E.clamp(20 + span, 3, 97), y: side === 'SM' ? 90 : 8 };
        u.turn = { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, action: '', movedInches: 0, advanceRoll: 0, moveHistory: [] };
        battle.units.push(u);
        if (u.side === 'TYR') repairTyranidSeparation(battle, u.id);
        battle.reservesArrived.push(key);
        added += 1;
        logEvent(battle, 'Réserve : ' + uName(u) + ' entre en jeu (' + (r.note || 'round ' + r.round) + ').');
      });
    });
    return added;
  }

  function beginSideTurn(battle, side) {
    battle.units.forEach(function (u) {
      if (u.side === side) {
        u.turn = { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, chargeBlocked: false, action: '', movedInches: 0, advanceRoll: 0, moveHistory: [] };
      } else {
        E.ensureTurnFlags(u);
        // La phase de combat du camp actif peut déclencher une riposte adverse (1 attaque = 1 riposte).
        u.turn.fought = false;
      }
    });
  }

  function resetBattle() {
    state.battle = null;
    state.ui.selectedUnitId = null;
    state.ui.moveUnitId = null;
    state.ui.drag = null;
    state.ui.lastMove = null;
    save();
    render();
  }


  /* ---------- geometry / drag ---------- */

  function boardPosFromEvent(evt, boardEl) {
    var rect = boardEl.getBoundingClientRect();
    var clientX = evt ? evt.clientX : NaN;
    var clientY = evt ? evt.clientY : NaN;
    if (!rect || !isFinite(clientX) || !isFinite(clientY)) return null;
    if (!isFinite(rect.left) || !isFinite(rect.top) || !isFinite(rect.width) || !isFinite(rect.height) || !(rect.width > 0) || !(rect.height > 0)) return null;
    var x = ((clientX - rect.left) / rect.width) * 100;
    var y = ((clientY - rect.top) / rect.height) * 100;
    if (!isFinite(x) || !isFinite(y)) return null;
    return { x: E.clamp(x, 0, 100), y: E.clamp(y, 0, 100) };
  }

  function snapPos(pos) {
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) return null;
    var ix = snapInches(pos.x / 100 * TW());
    var iy = snapInches(pos.y / 100 * TH());
    if (!isFinite(ix) || !isFinite(iy)) return null;
    return inchesToBoard(ix, iy);
  }

  function clampDragPosition(battle, unit, drag, rawPos) {
    if (!battle || !unit || !rawPos || !isFinite(rawPos.x) || !isFinite(rawPos.y)) return null;
    var pos = { x: rawPos.x, y: rawPos.y };

    if (battle.phase === 'player' && battle.playerStep === 'move') {
      pos.x = E.clamp(pos.x, 2, 98);
      pos.y = E.clamp(pos.y, 2, 98);
      var baseM = getMove(unit);
      var modeNow = (drag && drag.mode) || 'move';
      var maxTotal = baseM;
      if (modeNow === 'advance') {
        var advRoll = (unit.turn && (unit.turn._advanceRoll || unit.turn.advanceRoll)) || 0;
        maxTotal = advRoll ? (baseM + advRoll) : 0;
      }
      var remaining = Math.max(0, maxTotal - ((unit.turn && unit.turn.movedInches) || 0));
      var startP = (drag && drag.startPos) || { x: unit.pos.x, y: unit.pos.y };
      var plan = planMoveRoute(battle, unit, startP, pos, modeNow, remaining);
      if (!plan.ok) {
        state.ui._plan = { ok: false, error: plan.error, distance: 0, remaining: remaining };
        return { x: startP.x, y: startP.y };
      }
      // Aperçu = destination réellement validée (même trajet, même budget).
      pos = plan.endPos;
      state.ui._plan = { ok: true, distance: plan.distance, remaining: remaining, truncated: plan.truncated, routed: plan.routed };
      pos.x = E.clamp(pos.x, 2, 98);
      pos.y = E.clamp(pos.y, 2, 98);
    }

    if (battle.phase === 'deploy') {
      var mission = getMission(battle.missionId);
      var zone = mission && mission.deployment && mission.deployment.sm;
      if (zone) {
        pos.y = E.clamp(pos.y, zone.yMin, zone.yMax);
        if (zone.xMin !== undefined) pos.x = E.clamp(pos.x, zone.xMin, zone.xMax);
      }
    }
    if (!isFinite(pos.x) || !isFinite(pos.y)) return null;
    return pos;
  }

  function canDeployAt(battle, unit, pos) {
    if (!pos || !isFinite(pos.x) || !isFinite(pos.y)) return { ok: false, reason: 'Position invalide.' };
    var mission = getMission(battle.missionId);
    var dep = mission && mission.deployment ? mission.deployment.sm : null;
    if (dep) {
      if (pos.y < dep.yMin || pos.y > dep.yMax) return { ok: false, reason: 'Hors zone de déploiement SM (y ' + dep.yMin + '-' + dep.yMax + ').' };
      if (dep.xMin !== undefined && (pos.x < dep.xMin || pos.x > dep.xMax)) return { ok: false, reason: 'Hors zone de déploiement SM (x ' + dep.xMin + '-' + dep.xMax + ').' };
    }
    var t = battle.table || { w: TW(), h: TH() };
    var p = { x: pos.x / 100 * t.w, y: pos.y / 100 * t.h };
    var inside = T.insideTerrain(p, battle.terrain || []);
    if (inside && (T.TYPES[inside.type] || {}).blocksMovement) {
      return { ok: false, reason: 'Déploiement impossible dans un obstacle infranchissable (' + T.TYPES[inside.type].label + ').' };
    }
    return { ok: true };
  }

  function movementLimit(unit, mode) {
    var base = getMove(unit);
    if (mode === 'advance') return base + 6; // max possible shown; actual requires roll
    return base;
  }

  function startDrag(unitId, pointerId, boardEl) {
    var b = state.battle;
    if (!b) return;
    var unit = b.units.find(function (u) { return u.id === unitId; });
    if (!unit || !isAlive(unit)) return;
    state.ui.drag = {
      unitId: unitId,
      pointerId: pointerId,
      startPos: { x: unit.pos.x, y: unit.pos.y },
      boardEl: boardEl,
      mode: state.ui.moveMode || 'move',
      phase: b.phase,
      step: b.playerStep
    };
    state.ui._plan = null;
  }

  function endDrag(evt) {
    var drag = state.ui.drag;
    var b = state.battle;
    if (!drag || !b) { state.ui.drag = null; return; }
    var unit = b.units.find(function (u) { return u.id === drag.unitId; });
    if (!unit) { state.ui.drag = null; render(); return; }

    state.ui.drag = null;

    // Drop WYSIWYG : le relâchement conserve la dernière position prévisualisée.
    // Ne pas recalculer depuis pointerup : les coordonnées mobiles sont capricieuses
    // et le render() de départ a recréé le marqueur qui détenait la capture.
    var pos = { x: unit.pos.x, y: unit.pos.y };
    if (!isFinite(pos.x) || !isFinite(pos.y)) {
      unit.pos = { x: drag.startPos.x, y: drag.startPos.y };
      syncAttachedLeaders(b, unit);
      render(); return;
    }
    if (b.phase === 'deploy') {
      var dep = canDeployAt(b, unit, pos);
      if (!dep.ok) {
        unit.pos = { x: drag.startPos.x, y: drag.startPos.y };
        syncAttachedLeaders(b, unit);
        logEvent(b, 'Déploiement refusé: ' + dep.reason);
        save(); render(); return;
      }
      unit.pos = { x: pos.x, y: pos.y };
      syncAttachedLeaders(b, unit);
      logEvent(b, uName(unit) + ' déployé en (' + Math.round(unit.pos.x) + ',' + Math.round(unit.pos.y) + ').');
      save(); render(); return;
    }

    if (b.phase === 'player' && b.playerStep === 'move') {
      // apply move validation
      var res = finalizeMove(b, unit, drag.startPos, pos, drag.mode);
      if (!res.ok) {
        unit.pos = { x: drag.startPos.x, y: drag.startPos.y };
        syncAttachedLeaders(b, unit);
        logEvent(b, 'Déplacement refusé: ' + res.error);
      }
      save(); render(); return;
    }

    // other phases: revert
    unit.pos = { x: drag.startPos.x, y: drag.startPos.y };
    syncAttachedLeaders(b, unit);
    render();
  }


  function handleBoardClick(evt, boardEl) {
    var b = state.battle;
    if (!b) return;
    var rawEventPos = boardPosFromEvent(evt, boardEl);
    if (!rawEventPos) return;
    var pos = snapPos(rawEventPos);
    if (!pos) return;
    if (state.ui.tokenPlacementUnitId) {
      placeTeleportToken(b, state.ui.tokenPlacementUnitId, pos);
      return;
    }
    if (state.ui.reserveArrival) {
      previewReserveArrival(b, pos);
      return;
    }
    if (b.phase === 'deploy') {
      var unit = b.units.find(function (u) { return u.id === state.ui.selectedUnitId && u.side === 'SM' && !u.offTable; });
      if (!unit) { logEvent(b, 'Sélectionnez une unité SM puis cliquez sur la zone sud.'); save(); render(); return; }
      var dep = canDeployAt(b, unit, pos);
      if (!dep.ok) { logEvent(b, dep.reason); save(); render(); return; }
      var zone = getMission(b.missionId).deployment.sm;
      pos.y = E.clamp(pos.y, zone.yMin, zone.yMax);
      unit.pos = { x: pos.x, y: pos.y };
      syncAttachedLeaders(b, unit);
      logEvent(b, uName(unit) + ' déployé en (' + Math.round(unit.pos.x) + ',' + Math.round(unit.pos.y) + ').');
      save(); render(); return;
    }
    if (b.phase === 'player' && b.playerStep === 'move') {
      var unit2 = b.units.find(function (u) { return u.id === (state.ui.moveUnitId || state.ui.selectedUnitId) && u.side === 'SM'; });
      if (!unit2) return;
      var mode = state.ui.moveMode || 'move';
      var startPos = { x: unit2.pos.x, y: unit2.pos.y };
      var res = finalizeMove(b, unit2, startPos, pos, mode);
      if (!res.ok) { logEvent(b, 'Déplacement refusé: ' + res.error); }
      save(); render();
    }
  }
  function releaseDragListeners() {
    var listeners = _activeDragListeners;
    if (!listeners) return;
    _activeDragListeners = null;
    window.removeEventListener('pointermove', listeners.move);
    window.removeEventListener('pointerup', listeners.up);
    window.removeEventListener('pointercancel', listeners.cancel);
    window.removeEventListener('mousemove', listeners.move);
    window.removeEventListener('mouseup', listeners.up);
    document.removeEventListener('pointermove', listeners.move);
    document.removeEventListener('pointerup', listeners.up);
    document.removeEventListener('pointercancel', listeners.cancel);
    document.removeEventListener('mousemove', listeners.move);
    document.removeEventListener('mouseup', listeners.up);
  }

  function abortDrag() {
    var drag = state.ui.drag;
    var b = state.battle;
    if (drag && b) {
      var unit = (b.units || []).find(function (u) { return u.id === drag.unitId; });
      if (unit && drag.startPos) { unit.pos = { x: drag.startPos.x, y: drag.startPos.y }; syncAttachedLeaders(b, unit); }
    }
    state.ui.drag = null;
    state.ui._pendingDrag = null;
    state.ui._dragStarted = false;
    state.ui._didDrag = false;
    state.ui._suppressBoardClickUntil = 0;
    releaseDragListeners();
  }

  function cancelDrag() {
    abortDrag();
    render();
  }

  function toggleMapLocked() {
    state.ui.mapLocked = !state.ui.mapLocked;
    render();
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function isMapFullscreen() {
    var app = document.getElementById('app');
    var fs = fullscreenElement();
    if (fs) return !!app && fs === app;
    return !!state.ui.mapFullscreen;
  }

  function requestAppFullscreen(app) {
    if (app.requestFullscreen) return app.requestFullscreen.call(app);
    if (app.webkitRequestFullscreen) return app.webkitRequestFullscreen.call(app);
    return null;
  }

  function exitAppFullscreen() {
    try {
      if (document.exitFullscreen) return document.exitFullscreen.call(document);
      if (document.webkitExitFullscreen) return document.webkitExitFullscreen.call(document);
    } catch (e) {}
    return null;
  }

  function canRequestAppFullscreen(app) { return !!(app.requestFullscreen || app.webkitRequestFullscreen); }

  function useCssMapFullscreen() {
    if (fullscreenElement()) return;
    if (state.ui.mapFullscreen) return;
    abortDrag();
    state.ui.mapFullscreen = true;
    render();
  }

  function syncMapFullscreen() {
    var app = document.getElementById('app');
    abortDrag();
    state.ui.mapFullscreen = !!app && fullscreenElement() === app;
    render();
  }

  function handleMapFullscreenError() {
    var app = document.getElementById('app');
    if (!app) return;
    abortDrag();
    if (fullscreenElement() === app) { render(); return; }
    if (!fullscreenElement()) useCssMapFullscreen();
  }

  function toggleMapFullscreen() {
    var app = document.getElementById('app');
    if (!app) return;

    if (fullscreenElement() === app) {
      abortDrag();
      var leaving = exitAppFullscreen();
      if (leaving && typeof leaving.catch === 'function') leaving.catch(function () { syncMapFullscreen(); });
      return;
    }

    if (fullscreenElement()) return;

    if (state.ui.mapFullscreen) {
      abortDrag();
      state.ui.mapFullscreen = false;
      render();
      return;
    }

    if (!canRequestAppFullscreen(app)) { useCssMapFullscreen(); return; }

    var entering = null;
    try {
      entering = requestAppFullscreen(app);
    } catch (e) {
      if (!fullscreenElement()) useCssMapFullscreen();
      return;
    }

    if (entering && typeof entering.catch === 'function') {
      entering.catch(function () {
        if (!fullscreenElement()) useCssMapFullscreen();
      });
    }
  }

  function routeLength(points) {
    var total = 0;
    for (var i = 1; i < (points || []).length; i += 1) {
      var a = points[i - 1], b = points[i];
      var dx = b.x - a.x, dy = b.y - a.y;
      total += Math.sqrt(dx * dx + dy * dy);
    }
    return total;
  }

  function routeClear(points, terrain, flying) {
    if (flying) return true;
    for (var i = 1; i < (points || []).length; i += 1) {
      if (T.movementBlocked(points[i - 1], points[i], terrain, { flying: false }).blocked) return false;
    }
    return true;
  }

  /** Longueur du plus court trajet en décor (ligne, coudes ou courbe lissée), ou null. */
  function routeDistanceAroundTerrain(fromIn, toIn, flying, remaining) {
    var directDistance = E.distPointsInches(fromIn, toIn, tableOf());
    var terrain = terrainOf();
    var landed = !flying && T.insideTerrain(toIn, terrain);
    var destinationBlocked = !!(landed && (T.TYPES[landed.type] || {}).blocksMovement);
    var directBlocked = !flying && T.movementBlocked(fromIn, toIn, terrain, { flying: false }).blocked;
    if (!directBlocked && !destinationBlocked) return directDistance;
    if (flying) return directDistance;

    var raw = T.findPath(fromIn, toIn, tableOf(), terrain, { flying: false, cell: 1 });
    if (!raw || !raw.length) return null;
    var points = raw.slice();
    points[0] = { x: fromIn.x, y: fromIn.y };
    points[points.length - 1] = { x: toIn.x, y: toIn.y };
    if (!routeClear(points, terrain, flying)) return null;
    if (destinationBlocked) return null;
    return routeLength(points);
  }

  /**
   * Trajet réel (pouces) d'un déplacement : ligne droite quand elle est libre,
   * détour quand le terrain bloque, tronqué au budget restant. Utilisé à
   * l'identique par l'aperçu (glisser) et la validation (relâcher), pour que
   * la distance affichée soit exactement celle qui est validée.
   */
  function planMoveRoute(battle, unit, startPos, destPos, mode, remaining) {
    var t = battle.table || tableOf();
    var tw = Number(t.w) > 0 ? Number(t.w) : TW();
    var th = Number(t.h) > 0 ? Number(t.h) : TH();
    var fromIn = { x: startPos.x / 100 * tw, y: startPos.y / 100 * th };
    var toIn = { x: destPos.x / 100 * tw, y: destPos.y / 100 * th };
    var flying = hasKeyword(unit, 'Fly');
    var terrain = battle.terrain || [];
    var budget = Math.max(0, Number(remaining) || 0);
    var directBlocked = !flying && T.movementBlocked(fromIn, toIn, terrain, { flying: false }).blocked;
    var route = [fromIn, toIn];
    if (directBlocked) {
      var raw = T.findPath(fromIn, toIn, t, terrain, { flying: false, cell: 1 });
      if (!raw || !raw.length) return { ok: false, error: 'Chemin bloqué : aucun contournement valide.' };
      route = raw.slice();
      route[0] = fromIn;
      route[route.length - 1] = toIn;
      if (!routeClear(route, terrain, flying)) return { ok: false, error: 'Chemin bloqué : contournement invalide.' };
    }
    var directLen = E.distPointsInches(fromIn, toIn, t);
    var routeLen = routeLength(route);
    var endIn = toIn;
    var truncated = false;
    var distance = routeLen;
    if (routeLen > budget + 1e-6) {
      if (budget <= 0.01) return { ok: false, error: 'Aucun mouvement restant.' };
      var cut = E.truncatePath(route, budget);
      endIn = cut.end || fromIn;
      distance = cut.length;
      truncated = true;
      if (E.distPointsInches(fromIn, endIn, t) <= 0.01) return { ok: false, error: 'Aucun mouvement restant.' };
    }
    // Fly ignore le décor pour le trajet, mais ne peut pas terminer dans un
    // obstacle infranchissable (aucune figurine ne peut s'y arrêter).
    var landed = T.insideTerrain(endIn, terrain);
    if (landed && (T.TYPES[landed.type] || {}).blocksMovement) {
      return { ok: false, error: 'Destination dans un obstacle infranchissable (' + ((T.TYPES[landed.type] || {}).label || 'terrain') + ').' };
    }
    return {
      ok: true,
      endPos: inchesToBoard(endIn.x, endIn.y),
      endIn: endIn,
      distance: distance,
      directDistance: directLen,
      routed: routeLen > directLen + 0.01,
      truncated: truncated,
      route: route
    };
  }

  function finalizeMove(battle, unit, startPos, destPos, mode) {
    E.ensureTurnFlags(unit);
    if (!isAlive(unit)) return { ok: false, error: 'Unité détruite.' };
    if (!startPos || !destPos || !isFinite(startPos.x) || !isFinite(startPos.y) || !isFinite(destPos.x) || !isFinite(destPos.y)) return { ok: false, error: 'Position invalide.' };
    destPos = { x: E.clamp(destPos.x, 2, 98), y: E.clamp(destPos.y, 2, 98) };
    var unitAtStart = Object.assign({}, unit, { pos: { x: startPos.x, y: startPos.y } });
    var engaged = E.isEngaged(unitAtStart, battle);
    if (mode === 'fallback' && !engaged) return { ok: false, error: 'Repli impossible: unité non engagée.' };
    if (mode !== 'fallback' && engaged) return { ok: false, error: 'Unité engagée: Repli uniquement (ou rester sur place).' };
    if (mode === 'advance' && (unit.turn.movedInches || 0) > 0 && !unit.turn.advanced) return { ok: false, error: 'Cette unité a déjà fait un mouvement normal.' };
    if (mode === 'move' && unit.turn.advanced) return { ok: false, error: 'Cette unité a déjà avancé.' };
    if (mode !== 'fallback' && unit.turn.fellBack) return { ok: false, error: 'Cette unité s\'est repliée.' };
    if (unit.turn.charged) return { ok: false, error: 'Unité déjà chargée.' };

    var base = getMove(unit);
    var maxTotal = base;
    if (mode === 'advance') {
      var adv = unit.turn._advanceRoll || unit.turn.advanceRoll;
      if (!adv) return { ok: false, error: "Lancez d'abord le D6 d'avance." };
      unit.turn.advanceRoll = adv;
      maxTotal = base + adv;
    }
    var remaining = Math.max(0, maxTotal - (unit.turn.movedInches || 0));
    if (remaining <= 0.01) return { ok: false, error: 'Aucun mouvement restant.' };

    // Un seul et même trajet pour l'aperçu et la validation ; à la limite on
    // tronque au budget restant au lieu d'annuler un mouvement légal.
    var plan = planMoveRoute(battle, unit, startPos, destPos, mode, remaining);
    if (!plan.ok) return { ok: false, error: plan.error };
    if (plan.distance <= 0.05) return { ok: false, error: 'Aucun déplacement.' };
    var endPos = plan.endPos;

    var wouldEnd = Object.assign({}, unit, { pos: { x: endPos.x, y: endPos.y } });
    var tooClose = battle.units.some(function (other) {
      return other.id !== unit.id && other.side !== unit.side && isAlive(other) && !other.offTable && unitEdgeInches(wouldEnd, other) <= E.RULES.engagementHorizontal;
    });
    if (tooClose) {
      if (mode === 'fallback') return { ok: false, error: 'Repli invalide: finirait à 2\" d\'un ennemi.' };
      return { ok: false, error: 'Mouvement invalide: finirait à 2\" d\'un ennemi (déclarez une charge).' };
    }
    if (unit.side === 'TYR' && unitOverlapsOther(unit, endPos, battle, function (o) { return o.side === 'TYR'; })) {
      return { ok: false, error: 'Mouvement invalide: destination superposée avec une unité Tyranide.' };
    }

    var routeDistance = plan.distance;
    unit.pos = { x: endPos.x, y: endPos.y };
    syncAttachedLeaders(battle, unit);
    unit.turn.moved = true;
    unit.turn.advanced = (mode === 'advance');
    unit.turn.fellBack = (mode === 'fallback');
    unit.turn.action = mode;
    unit.turn.movedInches = (unit.turn.movedInches || 0) + routeDistance;
    if (!Array.isArray(unit.turn.moveHistory)) unit.turn.moveHistory = [];
    unit.turn.moveHistory.push({ from: { x: startPos.x, y: startPos.y }, to: { x: unit.pos.x, y: unit.pos.y }, dist: routeDistance, mode: mode, round: battle.round, phase: battle.phase, step: battle.playerStep });
    state.ui.lastMove = { unitId: unit.id, from: { x: startPos.x, y: startPos.y }, to: { x: unit.pos.x, y: unit.pos.y }, mode: mode, advanceRoll: unit.turn._advanceRoll || unit.turn.advanceRoll || 0, round: battle.round, phase: battle.phase, step: battle.playerStep };
    state.ui._plan = null;
    if (unit.side === 'SM') pruneTeleportTokens(battle);
    var rem = Math.max(0, maxTotal - unit.turn.movedInches);
    var label = mode === 'advance' ? 'Avance' : (mode === 'fallback' ? 'Repli' : 'Mouvement');
    logEvent(battle, uName(unit) + ' : ' + label + ' de ' + routeDistance.toFixed(1) + '" (reste ' + rem.toFixed(1) + '")' + (plan.truncated ? ' — trajectoire tronquée au budget restant' : '') + '.');
    return { ok: true };
  }

  function undoLastMoveForUnit(unitId) {
    var b = state.battle;
    if (!b || b.phase !== 'player' || b.playerStep !== 'move') { logEvent(b, 'Annulation impossible hors de l\'étape Mouvement.'); save(); render(); return; }
    var unit = b.units.find(function (u) { return u.id === unitId; });
    if (!unit) return;
    E.ensureTurnFlags(unit);
    var hist = unit.turn.moveHistory || [];
    if (!hist.length) { logEvent(b, 'Aucun mouvement à annuler pour ' + uName(unit) + '.'); save(); render(); return; }
    if (unit.turn.shot || unit.turn.charged || unit.turn.fought) { logEvent(b, 'Annulation impossible: l\'unité a déjà agi.'); save(); render(); return; }
    var last = hist.pop();
    unit.pos = { x: last.from.x, y: last.from.y };
    syncAttachedLeaders(b, unit);
    unit.turn.movedInches = Math.max(0, (unit.turn.movedInches || 0) - (last.dist || 0));
    if (hist.length === 0) {
      unit.turn.moved = false;
      unit.turn.advanced = false;
      unit.turn.fellBack = false;
      unit.turn.action = '';
      if (last.mode === 'advance') { unit.turn._advanceRoll = 0; unit.turn.advanceRoll = 0; }
    } else {
      // keep mode from remaining history
      var prev = hist[hist.length - 1];
      unit.turn.moved = true;
      unit.turn.advanced = prev.mode === 'advance';
      unit.turn.fellBack = prev.mode === 'fallback';
      unit.turn.action = prev.mode;
    }
    if (state.ui.lastMove && state.ui.lastMove.unitId === unit.id) {
      state.ui.lastMove = hist.length ? { unitId: unit.id, from: hist[hist.length-1].from, to: hist[hist.length-1].to, mode: hist[hist.length-1].mode, round:b.round, phase:b.phase, step:b.playerStep } : null;
    }
    logEvent(b, 'Annulation du dernier mouvement de ' + uName(unit) + ' (reste ' + Math.max(0, (getMove(unit) + ((unit.turn.advanced && (unit.turn._advanceRoll||unit.turn.advanceRoll)) ? (unit.turn._advanceRoll||unit.turn.advanceRoll) : 0)) - (unit.turn.movedInches||0)).toFixed(1) + '").');
    save(); render();
  }

  function undoLastMove() {
    var b = state.battle;
    var lm = state.ui.lastMove;
    if (!b || !lm) return;
    undoLastMoveForUnit(lm.unitId);
  }


  /* ---------- pending rolls (player manual) ---------- */

  function setPending(battle, pending) {
    battle.pending = pending;
    state.ui.pendingInput = '';
  }
  function clearPending(battle) { battle.pending = null; state.ui.pendingInput = ''; }

  function needPlayerRoll(battle, spec) {
    // spec: { kind, label, count, unitId, context... }
    setPending(battle, spec);
    save(); render();
  }

  function submitPendingRoll() {
    var b = state.battle;
    if (!b || !b.pending) return;
    var p = b.pending;
    var parsed = E.parseManualDice(state.ui.pendingInput, p.count);
    if (!parsed.ok) { logEvent(b, 'Jets invalides: ' + parsed.error); save(); render(); return; }
    var rolls = parsed.values;

    if (p.kind === 'advance') {
      var unit = b.units.find(function (u) { return u.id === p.unitId; });
      if (unit) {
        unit.turn._advanceRoll = rolls[0];
        logEvent(b, uName(unit) + ' : jet d\'Avance = ' + rolls[0] + '" (M' + getMove(unit) + ' + ' + rolls[0] + ' = ' + (getMove(unit) + rolls[0]) + '").');
      }
      clearPending(b); save(); render(); return;
    }

    if (p.kind === 'charge') {
      resolveChargeRoll(b, p, rolls);
      return;
    }

    if (p.kind === 'hit') {
      resolveHitRoll(b, p, rolls);
      return;
    }

    if (p.kind === 'wound') {
      resolveWoundRoll(b, p, rolls);
      return;
    }

    if (p.kind === 'save') {
      resolveSaveRoll(b, p, rolls);
      return;
    }

    if (p.kind === 'moral') {
      resolveMoralRoll(b, p, rolls);
      return;
    }

    clearPending(b); save(); render();
  }

  /* ---------- combat resolution ---------- */

  /** Total Attacks 11e : pour chaque modèle, jet si l'arme a un A variable. */
  function rollAttacks(weapon, models, battle) {
    var a = weapon && weapon.A;
    if (a === null || a === undefined || a === '') return { ok: true, value: Math.max(1, models) };
    var n = Number(a);
    if (isFinite(n)) return { ok: true, value: Math.max(1, n * models) };
    var total = 0;
    for (var i = 0; i < models; i += 1) {
      var r = safeDiceEval(a, battle, 'Attaques (' + (weapon && weapon.name || 'arme') + ', A=' + a + ')');
      if (!r.ok) return r;
      total += r.value;
    }
    return { ok: true, value: Math.max(models, total) };
  }

  /** Dégâts 11e : jet par blessure non sauvegardée si D est variable. */
  function rollDamageExpr(expr, count, battle) {
    if (count <= 0) return { ok: true, value: 0 };
    var n = Number(expr);
    if (isFinite(n)) return { ok: true, value: n * count };
    var total = 0;
    for (var i = 0; i < count; i += 1) {
      var r = safeDiceEval(expr, battle, 'Dégâts (D=' + expr + ')');
      if (!r.ok) return r;
      total += r.value;
    }
    return { ok: true, value: total };
  }
  function safeDiceEval(expr, battle, context) {
    try {
      return { ok: true, value: E.evalDiceExpression(expr, battle) };
    } catch (e) {
      var msg = (e && e.message) ? e.message : String(e);
      logEvent(battle, 'Erreur de dé (' + (context || 'résolution') + ') : ' + msg + ' — action bloquée, aucune valeur inventée.');
      return { ok: false, error: msg };
    }
  }

  function startPlayerAttack(battle, attackerId, targetId, weaponIndex) {
    var attacker = battle.units.find(function (u) { return u.id === attackerId; });
    var target = battle.units.find(function (u) { return u.id === targetId; });
    if (!attacker || !target) return { ok: false, error: 'Sélection invalide.' };
    if (!isAlive(attacker) || !isAlive(target)) return { ok: false, error: 'Unité détruite.' };
    if (attacker.side !== 'SM') return { ok: false, error: 'Attaquant non joueur.' };
    if (target.side === attacker.side) return { ok: false, error: 'Cible invalide.' };

    E.ensureTurnFlags(attacker);
    var weaponSource = attacker;
    var weaponSlot = weaponIndex;
    if (typeof weaponIndex === 'string' && weaponIndex.indexOf(':') !== -1) {
      var refParts = weaponIndex.split(':');
      weaponSource = battle.units.find(function (u) { return u.id === refParts[0]; }) || null;
      weaponSlot = parseInt(refParts[1], 10);
      if (!weaponSource || !isAlive(weaponSource) || weaponSource.side !== attacker.side || (weaponSource.id !== attacker.id && weaponSource.attachedTo !== attacker.id)) {
        return { ok: false, error: 'Source d’arme invalide.' };
      }
    } else if (typeof weaponIndex === 'string') weaponSlot = parseInt(weaponIndex, 10);
    var sourceDs = weaponSource ? getDatasheet(weaponSource.datasheetId) : null;
    var weapon = (sourceDs && sourceDs.weapons ? sourceDs.weapons : [])[weaponSlot];
    if (!weapon) return { ok: false, error: 'Arme invalide.' };

    if (weapon.type === 'Ranged') {
      if (!E.canShoot(attacker, battle)) return { ok: false, error: 'Tir impossible (déjà tiré, engagé, ou repli).' };
      if (attacker.turn.advanced) {
        var kws = (weapon.keywords || []).map(function (k) { return String(k).toLowerCase(); });
        if (kws.indexOf('assault') === -1) return { ok: false, error: 'A avancé (arme non Assault).' };
      }
      var d = unitEdgeInches(attacker, target);
      var range = parseInt(String(weapon.range || '0').replace(/[^0-9]/g, ''), 10) || 0;
      if (d > range) return { ok: false, error: 'Cible hors portée (' + d.toFixed(1) + '" > ' + range + '").' };
      // 11e : la cible d'un tir à distance doit être NON ENGAGÉE (sauf MONSTER/VEHICLE en engagement, non modélisé ici)
      if (E.isEngaged(target, battle)) return { ok: false, error: 'Cible engagée : impossible de tirer sur une unité engagée (sauf exception MONSTER/VEHICLE).' };
      var los = hasLoS(attacker, target);
      if (!los.visible) {
        var bl = T.TYPES[los.type] || {};
        return { ok: false, error: 'Pas de ligne de vue : ' + (bl.label || 'obstacle') + ' obstrue la ligne de 1 mm.' };
      }
    } else {
      if (!E.canFight(attacker, battle)) return { ok: false, error: 'Combat impossible (pas engagée ou a déjà combattu).' };
      if (unitEdgeInches(attacker, target) > E.RULES.engagementHorizontal) return { ok: false, error: 'Cible non engagée (portée de combat : 2").' };
    }

    var attacksRoll = rollAttacks(weapon, modelsAlive(weaponSource || attacker), battle);
    if (!attacksRoll.ok) return { ok: false, error: attacksRoll.error || 'Expression de dé invalide (Attaques).' };
    var attacks = attacksRoll.value;
    logEvent(battle, 'Attaques: ' + attacks + ' (A=' + (weapon.A || '-') + ', modèles=' + modelsAlive(weaponSource || attacker) + ').');
    var hitOn = E.parseTarget(weapon.type === 'Melee' ? weapon.WS : weapon.BS);
    var woundOn = E.toWoundNeeded(Number(weapon.S) || 4, Number(getModelStat(target, 'T', 4)) || 4);
    var saveOn = getModelStat(target, 'SV', '5+');
    var inv = getModelStat(target, 'INV', null);
    var effSave = E.effectiveSaveOf(saveOn, weapon.AP, inv);
    // Benefit of Cover (11e) : -1 pour toucher contre la cible, PAS +1 à la sauvegarde.
    // Jamais appliqué aux sauvegardes invulnérables. Uniquement contre les armes à distance.
    var cover = 0;
    if (weapon.type === 'Ranged' && T.coverFrom(unitInches(target), terrainOf()).cover) {
      cover = 1;
      hitOn = hitOn + 1; // empire du BS de 1 (officiel 11e)
    }

    var fightResp = battle._fightResponse && battle._fightResponse.defenderId === attacker.id ? battle._fightResponse : null;
    setPending(battle, {
      kind: 'hit',
      stageLabel: 'Jets de touche',
      attackerId: attacker.id,
      targetId: target.id,
      weaponName: weapon.name,
      weaponType: weapon.type,
      attacks: attacks,
      hitOn: hitOn,
      woundOn: woundOn,
      effSave: effSave,
      cover: cover,
      damage: 1, damageExpr: weapon.D,
      count: attacks,
      hitRolls: [],
      woundRolls: [],
      saveRolls: [],
      isFightResponse: !!fightResp,
      isTyrAttack: false,
      resumeTyrAfterFightResponse: !!(fightResp && fightResp.resumeTyr)
    });
    if (fightResp) battle._fightResponse = null;
    logEvent(battle, uName(attacker) + ' attaque ' + uName(target) + ' avec ' + weapon.name + ' (' + attacks + ' attaques, touche ' + hitOn + '+' + (cover ? ', Benefit of Cover: -1 pour toucher' : '') + '). Entrez les jets de touche.');
    save(); render();
    return { ok: true, pending: true };
  }

  function resolveHitRoll(battle, p, rolls) {
    var hits = E.countSuccesses(rolls, p.hitOn);
    p.hitRolls = rolls;
    logEvent(battle, 'Touches: [' + rolls.join(',') + '] => ' + hits + ' réussite(s) sur ' + p.hitOn + '+.');
    if (hits <= 0) {
      finishAttack(battle, p, 0);
      return;
    }
    p.kind = 'wound';
    p.stageLabel = 'Jets de blessure';
    p.count = hits;
    p.hits = hits;
    state.ui.pendingInput = '';
    logEvent(battle, 'Entrez ' + hits + ' jet(s) de blessure (' + p.woundOn + '+).');
    save(); render();
  }

  function resolveWoundRoll(battle, p, rolls) {
    var wounds = E.countSuccesses(rolls, p.woundOn);
    p.woundRolls = rolls;
    logEvent(battle, 'Blessures: [' + rolls.join(',') + '] => ' + wounds + ' blessure(s) sur ' + p.woundOn + '+.');
    if (wounds <= 0) {
      finishAttack(battle, p, 0);
      return;
    }
    // saves are for target; if target is TYR, auto (opponent). If target is SM, manual.
    var target = battle.units.find(function (u) { return u.id === p.targetId; });
    if (target && target.side === 'SM') {
      p.kind = 'save';
      p.stageLabel = 'Jets de sauvegarde (SM)';
      p.count = wounds;
      p.wounds = wounds;
      state.ui.pendingInput = '';
      logEvent(battle, 'Entrez ' + wounds + ' jet(s) de sauvegarde SM (' + p.effSave + '+).');
      save(); render();
      return;
    }
    // auto saves for TYR
    var saveRolls = E.rollDice(battle, wounds);
    var failed = 0;
    saveRolls.forEach(function (r) { if (r < p.effSave) failed++; });
    p.saveRolls = saveRolls;
    p.wounds = wounds;
    logEvent(battle, 'Sauvegardes TYR: [' + saveRolls.join(',') + '] vs ' + p.effSave + '+ => ' + failed + ' non sauvegardée(s).');
    var dmgR = rollDamageExpr(p.damageExpr !== undefined ? p.damageExpr : p.damage, failed, battle);
    if (!dmgR.ok) { abortAttackResolution(battle, p, dmgR.error); return; }
    finishAttack(battle, p, dmgR.value);
  }

  function resolveSaveRoll(battle, p, rolls) {
    var failed = 0;
    rolls.forEach(function (r) { if (r < p.effSave) failed++; });
    p.saveRolls = rolls;
    logEvent(battle, 'Sauvegardes: [' + rolls.join(',') + '] vs ' + p.effSave + '+ => ' + failed + ' non sauvegardée(s).');
    var dmgR2 = rollDamageExpr(p.damageExpr !== undefined ? p.damageExpr : p.damage, failed, battle);
    if (!dmgR2.ok) { abortAttackResolution(battle, p, dmgR2.error); return; }
    finishAttack(battle, p, dmgR2.value);
  }

  /** Allocation 11e demandée : garde du corps d’abord, puis personnage(s) leader. */
  function applyDamageWithAttached(battle, target, damage, attacker) {
    var incoming = Math.max(0, Number(damage) || 0);
    if (!target || incoming <= 0) return 0;
    if (isAttachedLeader(target)) {
      var parentBodyguard = bodyguardOf(battle, target);
      if (parentBodyguard && isAlive(parentBodyguard)) target = parentBodyguard;
    }
    var totalDealt = 0;
    var leaders = attachedLeadersOf(battle, target.id, false);
    var bodyguardWasAlive = isAlive(target);
    var bodyguardDealt = E.applyDamage(target, incoming);
    totalDealt += bodyguardDealt;
    var remaining = Math.max(0, incoming - bodyguardDealt);
    if (bodyguardWasAlive && !isAlive(target)) {
      onUnitDestroyed(battle, attacker, target);
      releaseAttachedLeaders(battle, target);
    }
    for (var i = 0; i < leaders.length && remaining > 0; i += 1) {
      var leader = leaders[i];
      if (!leader || !isAlive(leader)) continue;
      var leaderWasAlive = true;
      var leaderDealt = E.applyDamage(leader, remaining);
      totalDealt += leaderDealt;
      remaining = Math.max(0, remaining - leaderDealt);
      if (!isAlive(leader)) onUnitDestroyed(battle, attacker, leader);
      if (!leaderWasAlive) leader.attachedTo = null;
    }
    return totalDealt;
  }

  function abortAttackResolution(battle, p, reason) {
    var attacker = battle.units.find(function (u) { return u.id === p.attackerId; });
    if (attacker) {
      E.ensureTurnFlags(attacker);
      if (p.weaponType === 'Ranged') attacker.turn.shot = true;
      else attacker.turn.fought = true;
    }
    logEvent(battle, 'Résolution bloquée : ' + (reason || 'expression de dé invalide') + '. Aucun dégât appliqué.');
    var resumeTyr = !!(p && (p.isTyrAttack || p.resumeTyrAfterFightResponse) && battle.phase === 'tyranid' && Array.isArray(battle._tyrQueue));
    clearPending(battle);
    if (battle._fightResponse) { save(); render(); return; }
    if (resumeTyr) {
      continueTyranidPhase();
      return;
    }
    save(); render();
  }

  function finishAttack(battle, p, damageTotal) {
    var attacker = battle.units.find(function (u) { return u.id === p.attackerId; });
    var target = battle.units.find(function (u) { return u.id === p.targetId; });
    if (target && damageTotal > 0) {
      var dealt = applyDamageWithAttached(battle, target, damageTotal, attacker);
      logEvent(battle, "Dégâts: " + dealt + " dans l'unité (garde du corps d'abord, leader ensuite).");
    } else if (target) {
      logEvent(battle, 'Aucun dégât sur ' + uName(target) + '.');
    }
    if (attacker) {
      E.ensureTurnFlags(attacker);
      if (p.weaponType === 'Ranged') attacker.turn.shot = true;
      else attacker.turn.fought = true;
    }
    var resumeTyr = !!((p.isTyrAttack || p.resumeTyrAfterFightResponse) && battle.phase === 'tyranid' && Array.isArray(battle._tyrQueue));
    clearPending(battle);
    maybeTriggerFightBack(battle, p);
    if (battle.pending) { save(); render(); return; }
    if (battle._fightResponse) { save(); render(); return; }
    if (resumeTyr) {
      continueTyranidPhase();
      return;
    }
    save(); render();
  }

  function startAdvanceRoll(battle, unitId) {
    var unit = battle.units.find(function (u) { return u.id === unitId; });
    if (!unit || !isAlive(unit)) return;
    if (unit.turn.moved || unit.turn.advanced || unit.turn.fellBack) { logEvent(battle, 'Unité a déjà bougé.'); save(); render(); return; }
    if (E.isEngaged(unit, battle)) { logEvent(battle, 'Unité engagée: impossible d\'avancer.'); save(); render(); return; }
    setPending(battle, { kind: 'advance', stageLabel: 'Jet d\'Avance (D6)', unitId: unit.id, count: 1 });
    logEvent(battle, uName(unit) + ' : lancez le D6 d\'Avance.');
    save(); render();
  }

  function startPlayerCharge(battle, attackerId, targetId) {
    var attacker = battle.units.find(function (u) { return u.id === attackerId; });
    var target = battle.units.find(function (u) { return u.id === targetId; });
    if (!attacker || !target) return { ok: false, error: 'Sélection invalide.' };
    if (!isAlive(attacker) || !isAlive(target)) return { ok: false, error: 'Unité détruite.' };
    if (attacker.side !== 'SM') return { ok: false, error: 'Attaquant non joueur.' };
    if (target.side === attacker.side) return { ok: false, error: 'Cible invalide.' };
    if (!E.canCharge(attacker, battle)) return { ok: false, error: 'Charge impossible (déjà chargée, a avancé/reculé, ou engagée).' };
    var d = unitEdgeInches(attacker, target);
    if (d > E.RULES.chargeMax) return { ok: false, error: 'Trop loin pour charge (' + d.toFixed(1) + '" > ' + E.RULES.chargeMax + '").' };
    // Le contournement est évalué après le jet ; un obstacle en ligne droite ne rejette pas prématurément la charge.
    setPending(battle, { kind: 'charge', stageLabel: 'Jet de Charge (2D6)', attackerId: attacker.id, targetId: target.id, dist: d, count: 2 });
    logEvent(battle, uName(attacker) + ' déclare une charge sur ' + uName(target) + ' (distance ' + d.toFixed(1) + '"). Entrez 2D6.');
    save(); render();
    return { ok: true };
  }

  function resolveChargeRoll(battle, p, rolls) {
    var attacker = battle.units.find(function (u) { return u.id === p.attackerId; });
    var target = battle.units.find(function (u) { return u.id === p.targetId; });
    var total = E.sum(rolls);
    logEvent(battle, 'Charge: [' + rolls.join(', ') + '] = ' + total + '" (distance ' + p.dist.toFixed(1) + '").');
    if (attacker) { attacker.turn.moved = true; attacker.turn.action = 'charge'; }
    if (attacker && target && total >= Math.ceil(p.dist)) {
      // charge réussie : Fights First en combat, fin à moins de 2" (engagement 11e)
      attacker.turn.charged = true; // Fights First
      // fin de la charge : à moins de 2" (portée d'engagement 11e), trajet courbe/coudes + contournement
      var stopDist = Math.max(0, p.dist - 1.5);
      var usedCharge = moveChargeToward(attacker, target.pos, Math.min(stopDist, total), battle, unitIsFlying(attacker)) || 0;
      if (unitEdgeInches(attacker, target) > E.RULES.engagementHorizontal) {
        var remainingCharge = Math.max(0, total - usedCharge);
        var need = Math.max(0, unitEdgeInches(attacker, target) - (E.RULES.engagementHorizontal - 0.5));
        if (remainingCharge > 0.001 && need > 0.001) moveChargeToward(attacker, target.pos, Math.min(need, remainingCharge), battle, unitIsFlying(attacker));
      }
      syncAttachedLeaders(battle, attacker);
      logEvent(battle, uName(attacker) + ' réussit sa charge (' + total + '" vs ' + p.dist.toFixed(1) + '").');
    } else {
      logEvent(battle, (attacker ? uName(attacker) : 'Unité') + ' échoue sa charge.');
    }
    clearPending(battle); save(); render();
  }

  function startMoralRolls(battle, side) {
    var units = battle.units.filter(function (u) { return u.side === side && isAlive(u) && !u.offTable && !isAttachedLeader(u); });
    var toTest = units.filter(needsBattleShock);
    if (toTest.length === 0) {
      logEvent(battle, 'Aucun test de moral nécessaire pour ' + (side === 'SM' ? 'Flame Bearers' : 'Tyranides') + '.');
      return false;
    }
    // queue one by one
    battle._moralQueue = toTest.map(function (u) { return u.id; });
    battle._moralSide = side;
    promptNextMoral(battle);
    return true;
  }

  /**
   * Battle-shock (11e) : test si l'unité est *déjà* Battle-shocked, OU si elle
   * est à la moitié (ou en dessous) :
   *  - multi-model : nombre de modèles restants <= moitié du nombre de départ ;
   *  - mono-model  : blessures restantes <= moitié des blessures max.
   * Une unité qui ne peut pas être exactement à la moitié n'est pas à la moitié.
   */
  function atHalfStrength(u) {
    var modelsNow = modelsAlive(u);
    if (u.modelsStart > 1) return modelsNow <= u.modelsStart / 2;
    return u.woundsRemaining <= u.woundsPerModel / 2;
  }
  function needsBattleShock(u) { return u.battleshocked || atHalfStrength(u); }

  function promptNextMoral(battle) {
    var q = battle._moralQueue || [];
    while (q.length > 0) {
      var uid = q[0];
      var unit = battle.units.find(function (u) { return u.id === uid; });
      if (!unit || !isAlive(unit)) { q.shift(); continue; }
      var ld = E.parseTarget(getLd(unit));
      var syn = withinSynapse(battle, unit);
      setPending(battle, { kind: 'moral', stageLabel: 'Test de Battleshock (2D6' + (syn ? ' — Synapse: 3D6' : '') + ')', unitId: unit.id, count: syn ? 3 : 2, ld: ld, synapse: syn });
      logEvent(battle, uName(unit) + ' : test de battleshock requis (Cd ' + ld + '+) sur ' + (syn ? '3D6 (portée de Synapse)' : '2D6') + '. Entrez vos dés.');
      save(); render();
      return;
    }
    battle._moralQueue = null;
    battle._moralSide = null;
  }

  /** Portée de Synapse (11e) : 6" d'un modèle Synapse amical. */
  function withinSynapse(battle, unit) {
    var ds = getDatasheet(unit.datasheetId);
    var isSynapse = (ds && ds.abilities || []).some(function (a) { return /^synapse$/i.test(String(a.name || '')); }) || hasKeyword(unit, 'Synapse');
    if (isSynapse) return true;
    return battle.units.some(function (other) {
      if (!isAlive(other) || other.offTable || other.side !== unit.side || other.id === unit.id) return false;
      var ods = getDatasheet(other.datasheetId);
      var otherSyn = (ods && ods.abilities || []).some(function (a) { return /^synapse$/i.test(String(a.name || '')); }) || hasKeyword(other, 'Synapse');
      return otherSyn && unitEdgeInches(unit, other) <= 6;
    });
  }

  function resolveMoralRoll(battle, p, rolls) {
    var unit = battle.units.find(function (u) { return u.id === p.unitId; });
    var total = E.sum(rolls);
    var passed = total >= p.ld;
    if (unit) {
      unit.battleshocked = !passed;
      attachedLeadersOf(battle, unit.id, true).forEach(function (leader) { leader.battleshocked = !passed; });
      logEvent(battle, uName(unit) + ' : battleshock [' + rolls.join(', ') + '] = ' + total + ' vs Cd ' + p.ld + '+ => ' + (passed ? 'Réussi.' : 'ÉCHOUÉ (Battleshock, OC 0).'));
    }
    clearPending(battle);
    var q = battle._moralQueue || [];
    if (q.length > 0 && q[0] === p.unitId) q.shift();
    if (q.length > 0) { promptNextMoral(battle); return; }
    battle._moralQueue = null;
    battle._moralSide = null;
    // if this was end of SM morale step, end turn
    if (battle.phase === 'player' && battle.playerStep === 'moral') {
      endPlayerTurn(battle);
    }
    save(); render();
  }


  /* ---------- turn flow ---------- */

  function startBattleFromDeploy() {
    var b = state.battle;
    if (!b) return;
    // validate all SM in zone (les unités en réserve ne sont pas sur la table)
    var mission = getMission(b.missionId);
    var zone = mission.deployment.sm;
    var bad = b.units.find(function (u) { return u.side === 'SM' && !u.offTable && (u.pos.y < zone.yMin || u.pos.y > zone.yMax); });
    if (bad) { logEvent(b, 'Déploiement invalide: ' + uName(bad) + ' est hors de la zone sud.'); save(); render(); return; }
    var rsvSM = reserveBudgetState(b, 'SM');
    if (!rsvSM.ok) {
      logEvent(b, 'Réserves Flame Bearers refusées : ' + rsvSM.reserved + ' pts pour une limite de ' + rsvSM.limit + ' pts (50 %).');
      save(); render(); return;
    }
    b.phase = 'start';
    b.round = 1;
    b.cp.SM = 1; b.cp.TYR = 1;
    beginSideTurn(b, 'SM');
    beginSideTurn(b, 'TYR');
    var rsvTYR = reserveBudgetState(b, 'TYR');
    logEvent(b, 'Réserves initiales — Flame Bearers : ' + rsvSM.reserved + ' / ' + rsvSM.limit + ' pts ; Tyranides (IA) : ' + rsvTYR.reserved + ' / ' + rsvTYR.limit + ' pts.');
    logEvent(b, 'Rappel 11e : arrivée à partir du round 2 (Ingress à 6" d\'un bord, >8" d\'un ennemi ; Deep Strike n\'importe où) ; réserves initiales non arrivées détruites à la fin du round 3.');
    logEvent(b, 'Déploiement validé. Début de la bataille.');
    // start first turn
    var first = b.firstTurn || 'SM';
    spawnReserves(b);
    if (first === 'TYR') {
      b.phase = 'tyranid';
      b.tyrPhaseResolvedRound = 0;
      logEvent(b, 'Round 1 — Les Tyranides commencent.');
    } else {
      b.phase = 'player';
      b.playerStep = 'move';
      logEvent(b, 'Round 1 — Les Flame Bearers commencent. Étape: Mouvement.');
    }
    save(); render();
  }

  function enterPlayerPhase() {
    var b = state.battle;
    if (!b || b.phase !== 'tyranid') return;
    b.phase = 'player';
    b.playerStep = 'move';
    b.tyrMoveTrails = [];
    beginSideTurn(b, 'SM');
    b.units.forEach(function (u) { if (u.side === 'TYR' && u.turn) u.turn.fought = false; });
    logEvent(b, 'Phase Joueur (Flame Bearers) — Étape: Mouvement. Glissez-déposez une unité SM sur la table.');
    save(); render();
  }

  function nextPlayerStep() {
    var b = state.battle;
    if (!b || b.phase !== 'player' || b.pending) return;
    var order = ['move', 'shoot', 'charge', 'fight', 'moral'];
    var idx = order.indexOf(b.playerStep);
    if (idx < 0) b.playerStep = 'move';
    else if (idx < order.length - 1) b.playerStep = order[idx + 1];
    else b.playerStep = 'done';

    if (b.playerStep === 'shoot') {
      // clear tyranid movement trails when entering shooting phase
      b.tyrMoveTrails = [];
    }
    if (b.playerStep === 'moral') {
      var needs = startMoralRolls(b, 'SM');
      if (needs) return; // pending moral rolls
      b.playerStep = 'done';
    }
    if (b.playerStep === 'done') {
      endPlayerTurn(b);
      return;
    }
    save(); render();
  }

  function endPlayerTurn(b) {
    var mission = getMission(b.missionId);
    var maxRounds = (mission && mission.rounds) || 4;
    b._acted = b._acted || {};
    b._acted['SM'] = b.round;
    var first = b.firstTurn || 'SM';
    var second = first === 'SM' ? 'TYR' : 'SM';
    if (b.phase !== 'end') {
      var playerWasSecond = (second === 'SM');
      if (playerWasSecond) {
        // round complete (SM was second): score + morale once
        if (b.round >= maxRounds) { endRound(b); finishBattle(b); return; }
        endRound(b);
        b.round += 1; spawnReserves(b);
        b.cp.SM = (b.cp.SM || 0) + 1; b.cp.TYR = (b.cp.TYR || 0) + 1;
        beginSideTurn(b, 'SM'); beginSideTurn(b, 'TYR');
        if (first === 'TYR') {
          b.phase = 'tyranid'; b.tyrPhaseResolvedRound = 0;
          logEvent(b, 'Round ' + b.round + ' — Tyranides commencent.');
        } else {
          b.phase = 'player'; b.playerStep = 'move';
          logEvent(b, 'Round ' + b.round + ' — Flame Bearers commencent.');
        }
      } else {
        // player was first, now tyranids
        b.phase = 'tyranid'; b.tyrPhaseResolvedRound = 0;
        logEvent(b, 'Tour Tyranide (Round ' + b.round + ').');
      }
    }
    save(); render();
  }

  /** Fin de round : battle-shock TYR + score objectifs (une seule fois). */
  function endRound(b) {
    runTyranidMoraleAuto(b);
    scoreObjectives(b);
    // Round 3 : les réserves initiales non arrivées sont détruites (règle 11e).
    enforceReserveDeadline(b);
  }

  function endTyranidTurn() {
    var b = state.battle;
    if (!b) return;
    var mission = getMission(b.missionId);
    var maxRounds = (mission && mission.rounds) || 4;
    var first = b.firstTurn || 'SM';
    var second = first === 'SM' ? 'TYR' : 'SM';
    if (second === 'TYR') {
      // tyranids were second => round ends
      if (b.round >= maxRounds) { endRound(b); finishBattle(b); return; }
      endRound(b);
      b.round += 1; spawnReserves(b);
      b.cp.SM = (b.cp.SM || 0) + 1; b.cp.TYR = (b.cp.TYR || 0) + 1;
      beginSideTurn(b, 'SM'); beginSideTurn(b, 'TYR');
      b.tyrMoveTrails = [];
      b.phase = 'player'; b.playerStep = 'move';
      logEvent(b, 'Round ' + b.round + ' — Flame Bearers commencent.');
      save(); render();
    } else {
      // tyranids were first, player goes next
      enterPlayerPhase();
    }
  }

  function finishBattle(b) {
    b.phase = 'end';
    var winner = b.score.SM > b.score.TYR ? 'Flame Bearers' : (b.score.TYR > b.score.SM ? 'Ruche Tyranide' : 'Égalité');
    logEvent(b, 'Fin de bataille. Vainqueur: ' + winner + '.');

    var outcome = C ? C.outcomeOf(b.score) : (b.score.SM > b.score.TYR ? 'win' : (b.score.TYR > b.score.SM ? 'loss' : 'draw'));
    b.outcome = outcome;
    if (b.campaignMission && state.campaign && C) {
      var objectivesHeld = (b.objectives || []).filter(function (o) { return o.holder === 'SM'; }).length;
      var summary = C.endMission(state.campaign, b, { outcome: outcome, objectivesHeld: objectivesHeld });
      b.campaignSummary = summary;
      saveCampaign();
      logEvent(b, 'Campagne: ' + (outcome === 'win' ? 'Victoire' : (outcome === 'loss' ? 'Défaite' : 'Égalité')) +
        ' — +' + summary.requisitionGained + ' réquisition (total ' + summary.requisitionTotal + '), +' + summary.xpTotal + ' XP. Menace Ruche: ' + (summary.hiveThreat || 0) + '/10.' + (summary.hiveAdaptation ? ' Adaptation: ' + summary.hiveAdaptation : '') + ((summary.hiveMutations && summary.hiveMutations.length) ? ' Mutation: ' + summary.hiveMutations.join('; ') : '') + ((summary.hiveReinforcements && summary.hiveReinforcements.length) ? ' Renforts: ' + summary.hiveReinforcements.map(function (r) { return (r.count || 1) + '× ' + (r.datasheetId || '?'); }).join(', ') : ''));
      (summary.rankedUps || []).forEach(function (r) { logEvent(b, 'Promotion: ' + r + '.'); });
      if (summary.nextUnlocked > summary.missionIndex) logEvent(b, 'Mission ' + summary.nextUnlocked + ' débloquée.');
    }
    save(); render();
  }

  /** Carte de fin de bataille : score, résultat campagne, gains. */
  function renderEndCard(b) {
    var card = el('div', { className: 'card end-card' });
    card.appendChild(el('h2', { text: 'Bataille terminée' }));
    card.appendChild(el('div', { className: 'row spread scoreline' }, [
      el('span', { className: 'score sm', text: 'Flame Bearers: ' + b.score.SM + ' PV' }),
      el('span', { className: 'score tyr', text: 'Tyranides: ' + b.score.TYR + ' PV' })
    ]));
    var outcome = b.outcome || 'draw';
    card.appendChild(el('p', { className: 'outcome ' + outcome, text: outcome === 'win' ? 'VICTOIRE' : (outcome === 'loss' ? 'DÉFAITE' : 'ÉGALITÉ') }));
    var s = b.campaignSummary;
    if (s) {
      card.appendChild(el('div', { className: 'small', text: 'Réquisition: +' + s.requisitionGained + ' (total ' + s.requisitionTotal + ')' }));
      card.appendChild(el('div', { className: 'small', text: 'XP gagnée: ' + s.xpTotal }));
      (s.rankedUps || []).forEach(function (r) { card.appendChild(el('div', { className: 'small', text: '★ ' + r })); });
      card.appendChild(el('div', { className: 'small muted', text: 'Mission ' + Math.min(6, s.nextUnlocked) + '/6 disponible.' }));
      card.appendChild(btn('Retour au poste de commandement', { className: 'primary', onClick: function () { state.screen = 'home'; render(); } }));
    } else {
      card.appendChild(btn('Nouvelle bataille', { className: 'primary', onClick: function () { resetBattle(); state.screen = 'setup'; render(); } }));
      card.appendChild(btn('Retour à l\'accueil', { className: 'ghost', onClick: function () { state.screen = 'home'; render(); } }));
    }
    return card;
  }

  function scoreObjectives(battle) {
    var res = E.controlScore(battle, getModelStat);
    battle.score.SM += res.SM;
    battle.score.TYR += res.TYR;
    (battle.objectives || []).forEach(function (o) { var found = res.perObjective.find(function (p) { return p.id === o.id; }); if (found) o.holder = found.holder; });
    var parts = res.perObjective.map(function (p) { if (p.holder === 'SM') return p.name + ': SM (+5)'; if (p.holder === 'TYR') return p.name + ': Tyranides (+5)'; return p.name + ': contesté (+0)'; });
    logEvent(battle, 'Score round ' + battle.round + ': ' + parts.join(' | ') + ' — Total SM=' + battle.score.SM + ' / TYR=' + battle.score.TYR);
  }

  function runTyranidMoraleAuto(battle) {
    var units = battle.units.filter(function (u) { return u.side === 'TYR' && isAlive(u) && !u.offTable; });
    units.forEach(function (u) {
      if (needsBattleShock(u)) {
        var syn = withinSynapse(battle, u);
        var rolls = E.rollDice(battle, syn ? 3 : 2);
        var total = E.sum(rolls);
        var ld = E.parseTarget(getLd(u));
        u.battleshocked = total < ld;
        logEvent(battle, uName(u) + ' battleshock auto: [' + rolls.join(', ') + '] = ' + total + ' vs Cd ' + ld + '+ => ' + (u.battleshocked ? 'Battleshock.' : 'OK.'));
      } else if (u.battleshocked) {
        // ne peut plus être battle-shocked sans test; reste... on teste quand même si déjà shocked → couvert par needsBattleShock
        u.battleshocked = false;
      }
    });
  }


  /* ---------- Tyranid AI (profils par unité, terrain, ligne de vue) ---------- */

  function nearestEnemy(battle, unit) {
    var best = null; var bestD = Infinity;
    battle.units.forEach(function (other) { if (other.side === unit.side || !isAlive(other) || other.offTable) return; var d = distInches(unit, other); if (d < bestD) { bestD = d; best = other; } });
    return best ? { unit: best, dist: bestD } : null;
  }
  function nearestUncontrolledObjective(battle, unit) {
    var best = null; var bestD = Infinity;
    (battle.objectives || []).forEach(function (obj) { if (obj.holder === unit.side) return; var d = distToPointInches(unit, obj); if (d < bestD) { bestD = d; best = obj; } });
    if (!best) (battle.objectives || []).forEach(function (obj) { var d = distToPointInches(unit, obj); if (d < bestD) { bestD = d; best = obj; } });
    return best ? { obj: best, dist: bestD } : null;
  }

  /** Plus longue portée de tir utilisable par l'unité (Assault si avancée). */
  function maxShootRange(unit) {
    var ds = getDatasheet(unit.datasheetId);
    if (!ds || !Array.isArray(ds.weapons)) return 0;
    var best = 0;
    (ds.weapons || []).forEach(function (w) {
      if (w.type !== 'Ranged') return;
      if (unit.turn && unit.turn.advanced) {
        var kws = (w.keywords || []).map(function (k) { return String(k).toLowerCase(); });
        if (kws.indexOf('assault') === -1) return;
      }
      var r = parseInt(String(w.range || '0').replace(/[^0-9]/g, ''), 10) || 0;
      if (r > best) best = r;
    });
    return best;
  }

  function remainingMoveOf(unit) {
    E.ensureTurnFlags(unit);
    var base = getMove(unit);
    var max = base + (unit.turn.advanced ? (unit.turn.advanceRoll || 0) : 0);
    return Math.max(0, max - (unit.turn.movedInches || 0));
  }

  /** Monde collectif pour le plan de Ruche (niveau 1) : unités, objectifs scorés, réserves, mémoire, apprentissage observé. */
  function hiveWorld(battle) {
    var mission = getMission(battle.missionId);
    var learned = (state.campaign && state.campaign.hive && state.campaign.hive.learned) || null;
    var units = (battle.units || []).filter(function (u) { return isAlive(u) && !u.offTable; }).map(function (u) {
      var ds = getDatasheet(u.datasheetId);
      var kws = ((ds && ds.keywords) || []).map(function (k) { return String(k).toLowerCase(); });
      var pin = unitInches(u);
      return {
        id: u.id, side: u.side, datasheetId: u.datasheetId, name: uName(u), profile: unitProfile(u),
        x: pin.x, y: pin.y, wounds: u.woundsRemaining, models: modelsAlive(u),
        value: AI.threatOf({ weapons: (ds && ds.weapons) || [], models: modelsAlive(u) }),
        range: maxShootRange(u),
        isSynapse: kws.indexOf('synapse') !== -1,
        isCharacter: isCharacterUnit(ds), isSupport: attachRoleFor(ds) === 'Support',
        isMonster: kws.indexOf('monster') !== -1, isVehicle: kws.indexOf('vehicle') !== -1,
        heavy: kws.indexOf('monster') !== -1 || kws.indexOf('vehicle') !== -1,
        // Apprentissage : pour une cible SM, tyrKillsByDatasheet = destructions observées de cette fiche SM.
        learned: learned && learned.tyrKillsByDatasheet ? (Number(learned.tyrKillsByDatasheet[u.datasheetId]) || 0) : 0
      };
    });
    var objectives = (battle.objectives || []).map(function (o) {
      function near(side) {
        var n = 0, nearest = Infinity;
        (battle.units || []).forEach(function (u) {
          if (u.side !== side || !isAlive(u) || u.offTable) return;
          var dd = distToPointInches(u, o);
          if (dd < nearest) nearest = dd;
          if (dd <= 6) n += modelsAlive(u);
        });
        return { n: n, nearest: nearest };
      }
      var smn = near('SM'), tyrn = near('TYR');
      var pt = { x: o.x / 100 * TW(), y: o.y / 100 * TH() };
      var nearestTyr = null, nearestDist = Infinity;
      (battle.units || []).forEach(function (u) {
        if (u.side !== 'TYR' || !isAlive(u) || u.offTable) return;
        var dd = distToPointInches(u, o);
        if (dd < nearestDist) { nearestDist = dd; nearestTyr = u; }
      });
      var accessible = false;
      if (nearestTyr) {
        var fromPt = unitInches(nearestTyr);
        var flying = unitIsFlying(nearestTyr);
        var route = AI.pathToward(fromPt, pt, tableOf(), terrainOf(), { flying: flying, blockedPoints: [] });
        accessible = route.length > 0 || !T.movementBlocked(fromPt, pt, terrainOf(), { flying: flying }).blocked;
      }
      return { id: o.id, name: o.name, x: pt.x, y: pt.y, holder: o.holder, smNear: smn.n, tyrNear: tyrn.n, smNearest: smn.nearest, tyrNearest: tyrn.nearest, accessible: accessible };
    });
    var reserves = [];
    if (mission && Array.isArray(mission.reserves)) {
      mission.reserves.forEach(function (r) {
        if (!r || !Array.isArray(r.ids)) return;
        if (Number(r.round) < Number(battle.round)) return;
        r.ids.forEach(function (id) {
          var rds = getDatasheet(id);
          reserves.push({ datasheetId: id, profile: rds ? AI.profileFor(rds) : 'SWARM', round: Number(r.round) });
        });
      });
    }
    return {
      units: units, objectives: objectives, reserves: reserves,
      difficulty: battle.difficulty || state.ui.difficulty || 'normal',
      round: battle.round, roundsTotal: (mission && Number(mission.rounds)) || 5,
      previous: battle._tyrIntents || null,
      secondaryObjective: (mission && mission.secondaryObjective) || null
    };
  }

  /**
   * Monde partiellement connu de l'IA (aucune donnée cachée : elle ne voit
   * que ce que le jeu sait — positions, ligne de vue, portée, objectifs).
   */
  function aiWorld(battle, unit, opts) {
    var o = opts || {};
    var ds = getDatasheet(unit.datasheetId);
    var from = unitInches(unit);
    var range = o.noShoot ? 0 : maxShootRange(unit);
    var enemies = battle.units.filter(function (e) { return e.side !== unit.side && isAlive(e) && !e.offTable; }).map(function (e) {
      var p = unitInches(e);
      var dCenter = E.distPointsInches(from, p, tableOf());
      // Décision sur la même métrique que l'exécution : socle-à-socle (portée, charge 12").
      var dEdge = unitEdgeInches(unit, e, tableOf());
      var d = isFinite(dEdge) ? dEdge : dCenter;
      var los = T.lineOfSight(from, p, terrainOf(), {});
      var eds = getDatasheet(e.datasheetId);
      var friendD = Infinity;
      battle.units.forEach(function (f) {
        if (f.side !== e.side || f.id === e.id || !isAlive(f)) return;
        var fd = distInches(e, f);
        if (fd < friendD) friendD = fd;
      });
      var ekws = ((eds && eds.keywords) || []).map(function (k) { return String(k).toLowerCase(); });
      var learnedSmKills = 0;
      if (state.campaign && state.campaign.hive && state.campaign.hive.learned && state.campaign.hive.learned.tyrKillsByDatasheet) learnedSmKills = Number(state.campaign.hive.learned.tyrKillsByDatasheet[e.datasheetId]) || 0;
      return {
        id: e.id, name: e.name, x: p.x, y: p.y,
        wounds: e.woundsRemaining, models: modelsAlive(e), datasheetId: e.datasheetId,
        value: AI.threatOf({ weapons: (eds && eds.weapons) || [], models: modelsAlive(e) }),
        hasLoS: los.visible, inRange: range > 0 && d <= range, dist: d, centerDist: dCenter,
        distToFriends: friendD === Infinity ? 0 : friendD,
        range: maxShootRange(e),
        isCharacter: isCharacterUnit(eds), isSupport: attachRoleFor(eds) === 'Support',
        isMonster: ekws.indexOf('monster') !== -1, isVehicle: ekws.indexOf('vehicle') !== -1,
        heavy: ekws.indexOf('monster') !== -1 || ekws.indexOf('vehicle') !== -1,
        objectiveHolder: (battle.objectives || []).some(function (ob) { return ob.holder === e.side && distToPointInches(e, ob) <= 3; }),
        isolated: friendD > 9,
        learned: learnedSmKills
      };
    });
    var planObjectives = (battle._tyrPlan && battle._tyrPlan.objectives) || [];
    var objectives = (battle.objectives || []).map(function (obj) {
      var planObj = planObjectives.find(function (po) { return po.id === obj.id; }) || null;
      return { id: obj.id, name: obj.name, x: obj.x / 100 * TW(), y: obj.y / 100 * TH(), holder: obj.holder, dist: distToPointInches(unit, obj), state: planObj ? planObj.state : null, value: planObj ? planObj.value : 5 };
    });
    var allies = battle.units.filter(function (a) { return a.side === unit.side && a.id !== unit.id && isAlive(a) && !a.offTable; }).map(function (a) { var ap = unitInches(a); return { id: a.id, x: ap.x, y: ap.y }; });
    var synapseAnchor = null;
    (battle.units || []).forEach(function (a) {
      if (a.side !== unit.side || a.id === unit.id || !isAlive(a) || a.offTable) return;
      var ads = getDatasheet(a.datasheetId);
      var akws = ((ads && ads.keywords) || []).map(function (k) { return String(k).toLowerCase(); });
      if (akws.indexOf('synapse') === -1) return;
      var ap2 = unitInches(a);
      if (!synapseAnchor || E.distPointsInches(from, ap2, tableOf()) < E.distPointsInches(from, synapseAnchor, tableOf())) synapseAnchor = ap2;
    });
    return {
      unit: { id: unit.id, x: from.x, y: from.y, side: unit.side, name: unit.name },
      profile: AI.profileFor(ds),
      intent: (battle._tyrPlan && battle._tyrPlan.assignments && battle._tyrPlan.assignments[unit.id]) || null,
      groupTargetId: (() => {
        var intentNow = battle._tyrPlan && battle._tyrPlan.assignments && battle._tyrPlan.assignments[unit.id];
        if (!intentNow || !intentNow.group || !battle._tyrPlan.groups) return null;
        var grp = battle._tyrPlan.groups.find(function (g) { return g.id === intentNow.group; });
        return grp ? (grp.targetId || null) : null;
      })(),
      planName: battle._tyrPlan ? battle._tyrPlan.planName : null,
      synapseAnchor: synapseAnchor,
      blockedPoints: unitBlockedPoints(unit, battle),
      maxRange: range,
      move: remainingMoveOf(unit),
      canShoot: !o.noShoot && E.canShoot(unit, battle) && range > 0,
      // chargeOnly (phase de charge) : la charge reste possible même avec noShoot.
      canCharge: (o.chargeOnly || !o.noShoot) && E.canCharge(unit, battle),
      canAdvance: E.canAdvance(unit, battle),
      engaged: E.isEngaged(unit, battle),
      enemies: enemies,
      objectives: objectives,
      allies: allies,
      terrain: terrainOf(),
      table: tableOf(),
      synapseNearby: withinSynapse(battle, unit),
      chargeOnly: !!o.chargeOnly,
      difficulty: (battle && battle.difficulty) || state.ui.difficulty || 'normal',
      rand: function () { return E.rngNext(battle); }
    };
  }

  function aiChooseAction(battle, unit) {
    return AI.decide(aiWorld(battle, unit));
  }

  /** Le point à une fraction t du segment reste-t-il légal ? */
  function unitModelsAtPercent(u, pos, tw, th) {
    var candidate = Object.assign({}, u, { pos: { x: pos.x, y: pos.y } });
    return modelPositions(candidate, tw || TW(), th || TH());
  }

  function unitOverlapsOther(unit, pos, battle, otherFilter) {
    if (!unit || !pos || !battle) return false;
    var table = battle.table || { w: TW(), h: TH() };
    var tw = Number(table.w) > 0 ? Number(table.w) : TW();
    var th = Number(table.h) > 0 ? Number(table.h) : TH();
    var ownModels = unitModelsAtPercent(unit, pos, tw, th);
    if (!ownModels.length) return false;
    return (battle.units || []).some(function (o) {
      if (o.id === unit.id || !isAlive(o) || o.offTable || isAttachedLeader(o)) return false;
      if (otherFilter && !otherFilter(o)) return false;
      var otherModels = modelPositions(o, tw, th);
      return ownModels.some(function (a) { return otherModels.some(function (b) { return modelsOverlap(a, b); }); });
    });
  }

  function unitBlockedPoints(unit, battle) {
    // Rayons basés sur l'empreinte réelle (unités multi-modèles incluses), pas le seul socle central :
    // l'A* route alors avec la vraie garde latérale et l'exécution ne cale pas en coin d'allié.
    var table = battle.table || { w: TW(), h: TH() };
    var tw = Number(table.w) > 0 ? Number(table.w) : TW();
    var th = Number(table.h) > 0 ? Number(table.h) : TH();
    var ownFp = unitFootprint(unit, tw, th);
    var ownR = Math.max(ownFp.halfW, ownFp.halfH);
    return (battle.units || []).filter(function (o) {
      return o.id !== unit.id && isAlive(o) && !o.offTable && !isAttachedLeader(o) && o.side === unit.side;
    }).map(function (o) {
      var oFp = unitFootprint(o, tw, th);
      return { x: o.pos.x / 100 * tw, y: o.pos.y / 100 * th, r: ownR + Math.max(oFp.halfW, oFp.halfH) + MODEL_GAP_IN };
    });
  }

  /** Si la destination est bouchée, chercher une sortie libre autour (rayons/angle) dans le budget. */
  function chargeSafeT(a, b, battle, unit, flying) {
    // Même discipline que safeStopT : échantillonnage + arrêt précoce au premier blocage
    // (pas de tunnelisation à travers un allié dont la position finale serait libre).
    // Modèles alliés mis en cache pour tout le segment (perf, comme safeStopT).
    var ctw = TW(), cth = TH();
    var cachedAllies = (battle.units || []).filter(function (o) {
      return o.id !== unit.id && isAlive(o) && !o.offTable && !isAttachedLeader(o) && o.side === unit.side;
    }).map(function (o) { return { unit: o, models: modelPositions(o, ctw, cth) }; });
    function ok(t) {
      var p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (flying && t < 1) return true; // survol : seule la fin compte
      if (!flying && T.movementBlocked(a, p, terrainOf(), { flying: false }).blocked) return false;
      var inside = T.insideTerrain(p, terrainOf());
      if (!flying && inside && (T.TYPES[inside.type] || {}).blocksMovement) return false;
      var own = unitModelsAtPercent(unit, inchesToBoard(p.x, p.y), ctw, cth);
      return !cachedAllies.some(function (co) {
        return own.some(function (m1) { return co.models.some(function (m2) { return modelsOverlap(m1, m2); }); });
      });
    }
    var segLen = E.distPointsInches(a, b, tableOf());
    if (segLen <= 0.001) return 1;
    if (flying && ok(1)) return 1;
    var steps = Math.max(1, Math.ceil(segLen / 0.25));
    var lastGood = 0;
    var startBlocked = false;
    for (var s = 1; s <= steps; s += 1) {
      var t2 = s / steps;
      if (ok(t2)) {
        if (startBlocked) return t2;
        lastGood = t2;
      } else {
        if (s === 1) { startBlocked = true; continue; }
        return lastGood;
      }
    }
    return startBlocked ? 0 : 1;
  }

  /** Charge : détour + troncature, jamais superposition avec un allié. */
  function moveChargeToward(unit, targetPos, inches, battle, flying) {
    var from = unitInches(unit);
    var target = { x: targetPos.x / 100 * TW(), y: targetPos.y / 100 * TH() };
    var budget = Math.max(0, Number(inches) || 0);
    if (budget <= 0.001) return 0;
    var blockedPoints = unitBlockedPoints(unit, battle);
    var raw = AI.pathToward(from, target, tableOf(), terrainOf(), { flying: flying, blockedPoints: blockedPoints });
    var waypoints = raw.length ? raw.concat([target]) : [target];
    var cur = from, used = 0;
    for (var i = 0; i < waypoints.length && used < budget - 0.001; i += 1) {
      var wp = waypoints[i];
      var seg = E.distPointsInches(cur, wp, tableOf());
      if (seg <= 0.001) continue;
      var allowed = Math.min(seg, budget - used);
      var safeT = chargeSafeT(cur, wp, battle, unit, flying);
      var t = allowed / seg; if (t > safeT) t = safeT;
      if (t <= 0.001) break;
      cur = { x: cur.x + (wp.x - cur.x) * t, y: cur.y + (wp.y - cur.y) * t };
      used += seg * t;
      if (t < 1) break;
    }
    var pos = inchesToBoard(cur.x, cur.y); unit.pos = { x: E.clamp(pos.x, 2, 98), y: E.clamp(pos.y, 2, 98) }; syncAttachedLeaders(battle, unit);
    return used;
  }

  function findFreeRouteAround(unit, battle, from, dest, budget, flying) {
    var terrain = terrainOf();
    var table = tableOf();
    var maxRadius = Math.max(1, Math.min(Number(budget) || 1, 8));
    var blockedPoints = unitBlockedPoints(unit, battle);
    function extraAt(p) {
      return blockedPoints.some(function (e) {
        var dx = p.x - e.x, dy = p.y - e.y, r = e.r || 0;
        return dx * dx + dy * dy < r * r;
      });
    }
    function destinationInsideBlocking(p) {
      if (flying) return false;
      var inside = T.insideTerrain(p, terrain);
      return !!(inside && (T.TYPES[inside.type] || {}).blocksMovement);
    }
    var routeAttempts = 0;
    var maxRouteAttempts = 40; // plafond A* : évite les freezes synchrones en armée dense
    for (var radius = 0.5; radius <= maxRadius; radius += 0.5) {
      for (var angle = 0; angle < 360; angle += 30) {
        if (routeAttempts >= maxRouteAttempts) return [];
        var rad = angle * Math.PI / 180;
        var candidate = { x: E.clamp(dest.x + Math.cos(rad) * radius, 0.1, table.w - 0.1), y: E.clamp(dest.y + Math.sin(rad) * radius, 0.1, table.h - 0.1) };
        var candidatePct = inchesToBoard(candidate.x, candidate.y);
        if (unitOverlapsOther(unit, candidatePct, battle, unit.side === 'TYR' ? function (o) { return o.side === 'TYR'; } : null)) continue;
        if (destinationInsideBlocking(candidate)) continue;
        routeAttempts += 1;
        var route = AI.pathToward(from, candidate, table, terrain, { flying: flying, blockedPoints: blockedPoints });
        if (route.length) return route;
        if (!T.movementBlocked(from, candidate, terrain, { flying: flying }).blocked && !extraAt(candidate)) return [candidate];
        if (flying && !unitOverlapsOther(unit, candidatePct, battle, null)) return [candidate];
      }
    }
    return [];
  }

  function safeStopT(a, b, battle, unit, flying) {
    // Échantillonnage du segment (pas de 0,25"), arrêt précoce au premier blocage :
    // - sol : on s'arrête AVANT le premier échantillon bloqué (jamais de tunnelisation
    //   à travers un allié, un anneau d'engagement ou un décor) ; si le départ est déjà
    //   bloqué (superposition initiale), on autorise le premier échantillon libre (échappement).
    // - vol : si la destination finale est légale, survol libre jusqu'au bout.
    // Les positions des modèles alliés sont mises en cache pour tout le segment (perf).
    var segLen = E.distPointsInches(a, b, tableOf());
    if (segLen <= 0.001) return 1;
    var tw = TW(), th = TH();
    var cachedOthers = (battle.units || []).filter(function (o) {
      return o.id !== unit.id && isAlive(o) && !isAttachedLeader(o);
    }).map(function (o) { return { unit: o, models: modelPositions(o, tw, th) }; });
    function ownModelsAt(pInches) {
      return unitModelsAtPercent(unit, inchesToBoard(pInches.x, pInches.y), tw, th);
    }
    function overlapsAllyModels(own) {
      if (unit.side !== 'TYR') return false;
      return cachedOthers.some(function (co) {
        if (co.unit.side !== 'TYR') return false;
        return own.some(function (m1) { return co.models.some(function (m2) { return modelsOverlap(m1, m2); }); });
      });
    }
    function enemyEngagementEdgeAt(own) {
      // Engagement mesuré socle-à-socle sur les modèles réels (pas centre-à-centre) :
      // une grosse unité multi-modèles ne finit jamais en superposition d'un ennemi.
      return cachedOthers.some(function (co) {
        if (co.unit.side === unit.side) return false;
        return own.some(function (m1) {
          return co.models.some(function (m2) {
            var dx = m1.cx - m2.cx, dy = m1.cy - m2.cy;
            return Math.sqrt(dx * dx + dy * dy) - m1.r - m2.r <= E.RULES.engagementHorizontal + 0.05;
          });
        });
      });
    }
    function pointOk(p, finalPosition) {
      if (!flying) {
        var inside = T.insideTerrain(p, terrainOf());
        if (inside && (T.TYPES[inside.type] || {}).blocksMovement) return false;
        if (T.movementBlocked(a, p, terrainOf(), { flying: false }).blocked) return false;
      }
      if (flying && !finalPosition) return true; // survol libre en cours de route
      var own = ownModelsAt(p);
      return !overlapsAllyModels(own) && !enemyEngagementEdgeAt(own);
    }
    function pointAt(t) { return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }; }
    if (flying && pointOk(b, true)) return 1;
    var steps = Math.max(1, Math.ceil(segLen / 0.25));
    var lastGood = 0;
    var startBlocked = false;
    for (var s = 1; s <= steps; s += 1) {
      var t = s / steps;
      if (pointOk(pointAt(t), t >= 1)) {
        if (startBlocked) return t; // échappement : premier point libre
        lastGood = t;
      } else {
        if (s === 1) { startBlocked = true; continue; }
        // Arrêt précoce avant le premier blocage ; en vol, l'échantillon d'arrêt doit lui-même
        // être une position finale légale (reculer par pas jusqu'au premier point pleinement légal).
        while (lastGood > 0 && flying && !pointOk(pointAt(lastGood), true)) lastGood = Math.max(0, lastGood - 1 / steps);
        return lastGood;
      }
    }
    return startBlocked ? 0 : 1;
  }

  function aiMoveUnit(battle, unit, decision, opts) {
    if (!isAlive(unit) || E.isEngaged(unit, battle)) return;
    E.ensureTurnFlags(unit);
    var allowReentry = !!(opts && opts.allowReentry);
    if (!allowReentry && (unit.turn.moved || unit.turn.advanced || unit.turn.fellBack)) return;

    var prof = AI.PROFILES[(decision && decision.profile) || unitProfile(unit)] || AI.PROFILES.SWARM;
    if (!decision || decision.kind === 'hold' || decision.kind === 'shoot') {
      unit.turn.moved = true;
      unit.turn.action = 'hold';
      logEvent(battle, uName(unit) + ' : ' + (decision && decision.reason ? decision.reason : 'tient la position.') + ' [' + prof.name + ', diff=' + ((decision && decision.difficulty) || (battle.difficulty||'normal')) + ', score=' + ((decision && decision.score!==undefined)?Number(decision.score).toFixed(2):'?') + ']', decision ? { kind: decision.kind, profile: decision.profile, difficulty: decision.difficulty, score: decision.score, candidates: decision.candidates } : null);
      return;
    }

    var dest = null;
    var destLabel = decision.destLabel || '';
    if (decision.kind === 'move-intent' && decision.dest && isFinite(decision.dest.x) && isFinite(decision.dest.y)) {
      dest = { x: Number(decision.dest.x), y: Number(decision.dest.y) };
    } else if (decision.kind === 'move-objective') {
      var obj = (battle.objectives || []).find(function (o) { return o.id === decision.objId; });
      if (obj) dest = { x: obj.x / 100 * TW(), y: obj.y / 100 * TH() };
    } else if (decision.targetId) {
      var tgt = battle.units.find(function (u) { return u.id === decision.targetId; });
      if (tgt && isAlive(tgt)) dest = unitInches(tgt);
    }
    if (!dest) {
      unit.turn.moved = true;
      unit.turn.action = 'hold';
      logEvent(battle, uName(unit) + ' : tient la position. [' + prof.name + ']');
      return;
    }

    var from = unitInches(unit);
    var flying = unitIsFlying(unit);
    var budget = Math.max(0, getMove(unit) - (allowReentry ? (Number(unit.turn.movedInches) || 0) : 0));
    var advance = false;
    var advanceRoll = 0;
    var direct = E.distPointsInches(from, dest, tableOf());
    if (unit.turn.advanced && unit.turn.advanceRoll) {
      // Réentrée anti-immobilisme : le jet d'avance déjà effectué est réutilisé, jamais relancé.
      advance = true;
      advanceRoll = Number(unit.turn.advanceRoll) || 0;
      budget += advanceRoll;
    } else if (direct > budget + 0.01 && E.canAdvance(unit, battle)) {
      advanceRoll = E.rollD6(battle);
      advance = true;
      budget += advanceRoll;
      logEvent(battle, uName(unit) + ' : Avance (D6 = ' + advanceRoll + '").');
    }

    var waypoints = AI.pathToward(from, dest, tableOf(), terrainOf(), { flying: flying, blockedPoints: unitBlockedPoints(unit, battle) });
    if (!waypoints.length) {
      // Chemin direct indisponible : tenter un contournement, jamais retomber en ligne droite bloquée.
      var directTerrainBlocked = !flying && T.movementBlocked(from, dest, terrainOf(), { flying: false }).blocked;
      var directUnitBlocked = unitOverlapsOther(unit, inchesToBoard(dest.x, dest.y), battle, function (o) { return o.side === unit.side; });
      if (!directTerrainBlocked && !directUnitBlocked) waypoints = [dest];
      // Si un détour A* n’a pas été trouvé, on laisse le solveur choisir une sortie/destination libre.
      else waypoints = findFreeRouteAround(unit, battle, from, dest, budget, flying);
    }

    function walkPath(wps) {
      var c = { x: from.x, y: from.y };
      var u2 = 0;
      for (var wi = 0; wi < (wps || []).length; wi += 1) {
        var wp2 = wps[wi];
        var seg2 = E.distPointsInches(c, wp2, tableOf());
        if (seg2 <= 0.001) continue;
        var allowed2 = Math.min(seg2, budget - u2);
        if (allowed2 <= 0.001) break;
        var t2 = Math.min(allowed2 / seg2, safeStopT(c, wp2, battle, unit, flying));
        if (t2 <= 0.001) break;
        c = { x: c.x + (wp2.x - c.x) * t2, y: c.y + (wp2.y - c.y) * t2 };
        u2 += seg2 * t2;
        if (t2 < 1) break;
      }
      return { end: c, used: u2 };
    }
    var walk = walkPath(waypoints);
    var cur = walk.end;
    var used = walk.used;
    if (used < 0.5) {
      // Le trajet choisi cale presque immédiatement : retenter par un contournement libre,
      // puis en dernier recours vers la destination elle-même.
      var altRoute = findFreeRouteAround(unit, battle, from, dest, budget, flying);
      if (altRoute && altRoute.length) {
        var altWalk = walkPath(altRoute);
        if (altWalk.used > used) { cur = altWalk.end; used = altWalk.used; }
      }
      if (used < 0.5) {
        var directWalk = walkPath([dest]);
        if (directWalk.used > used) { cur = directWalk.end; used = directWalk.used; }
      }
      if (used < 0.5) {
        // Échappement latéral : contourner l'obstacle/allié qui bloque, perpendiculairement à la direction visée.
        var dirLen0 = Math.hypot(dest.x - from.x, dest.y - from.y) || 1;
        var perpX = -(dest.y - from.y) / dirLen0, perpY = (dest.x - from.x) / dirLen0;
        var ownFp2 = unitFootprint(unit, TW(), TH());
        var lateralBase = Math.max(3, Math.max(ownFp2.halfW, ownFp2.halfH) + 2);
        var lateralOffsets = [lateralBase, -lateralBase, lateralBase * 2, -lateralBase * 2];
        for (var lo = 0; lo < lateralOffsets.length && used < 0.5; lo += 1) {
          var sideCand = {
            x: E.clamp(from.x + perpX * lateralOffsets[lo], 0.5, TW() - 0.5),
            y: E.clamp(from.y + perpY * lateralOffsets[lo], 0.5, TH() - 0.5)
          };
          var sideWalk = walkPath([sideCand]);
          if (sideWalk.used > used) { cur = sideWalk.end; used = sideWalk.used; }
        }
      }
    }

    if (flying && used > 0.05) {
      // Arrêt en fin de budget en vol : l'échantillon commité n'a pas été validé comme position finale.
      var flyStepGuard = 0;
      function flyFinalLegal(pt) {
        var pctPos = inchesToBoard(pt.x, pt.y);
        if (unit.side === 'TYR' && unitOverlapsOther(unit, pctPos, battle, function (o) { return o.side === 'TYR'; })) return false;
        var ownModelsFly = unitModelsAtPercent(unit, pctPos, TW(), TH());
        return !(battle.units || []).some(function (oe) {
          if (oe.id === unit.id || oe.side === unit.side || !isAlive(oe) || isAttachedLeader(oe)) return false;
          var enemyModelsFly = modelPositions(oe, TW(), TH());
          return ownModelsFly.some(function (m1) {
            return enemyModelsFly.some(function (m2) {
              var dxf = m1.cx - m2.cx, dyf = m1.cy - m2.cy;
              return Math.sqrt(dxf * dxf + dyf * dyf) - m1.r - m2.r <= E.RULES.engagementHorizontal + 0.05;
            });
          });
        });
      }
      while (!flyFinalLegal(cur) && flyStepGuard < 24) {
        var distFromStart = E.distPointsInches(from, cur, tableOf());
        if (distFromStart < 0.05) { used = 0; break; }
        var shrinkRatio = Math.max(0, (distFromStart - 0.25) / distFromStart);
        cur = { x: from.x + (cur.x - from.x) * shrinkRatio, y: from.y + (cur.y - from.y) * shrinkRatio };
        used *= shrinkRatio;
        flyStepGuard += 1;
      }
      if (!flyFinalLegal(cur)) used = 0;
    }

    var movedTotal = used; // distance parcourue le long des waypoints, pas distance nette
    if (movedTotal < 0.05) {
      if (advance) { unit.turn.advanced = true; unit.turn.advanceRoll = advanceRoll; }
      unit.turn.moved = true;
      unit.turn.action = 'hold';
      logEvent(battle, uName(unit) + ' : aucun déplacement légal malgré le contournement ' + (destLabel ? '(' + destLabel + ') ' : '') + '(alliés ou terrain bloquants), reste en place. [' + prof.name + ']', { kind: decision.kind, profile: decision.profile, intent: decision.intent || null, destLabel: destLabel || null, blocked: true });
      return;
    }

    var fromPos = { x: unit.pos.x, y: unit.pos.y };
    unit.pos = { x: E.clamp(cur.x / TW() * 100, 2, 98), y: E.clamp(cur.y / TH() * 100, 2, 98) };
    if (unit.side === 'TYR' && unitOverlapsOther(unit, unit.pos, battle, function (o) { return o.side === 'TYR'; })) {
      // Sécurité finale : ne jamais valider une superposition ; trouver la place libre la plus proche.
      repairTyranidSeparation(battle, unit.id);
      if (unitOverlapsOther(unit, unit.pos, battle, function (o) { return o.side === 'TYR'; })) {
        unit.pos = { x: fromPos.x, y: fromPos.y };
        syncAttachedLeaders(battle, unit);
        unit.turn.moved = true; unit.turn.action = 'hold';
        logEvent(battle, uName(unit) + ' : aucune place libre, reste en place. [' + prof.name + ']');
        return;
      }
    }
    syncAttachedLeaders(battle, unit);
    unit.turn.moved = true;
    unit.turn.advanced = advance;
    unit.turn.advanceRoll = advance ? advanceRoll : (unit.turn.advanceRoll || 0);
    unit.turn.action = advance ? 'advance' : 'move';
    unit.turn.movedInches = (unit.turn.movedInches || 0) + movedTotal;
    (battle.tyrMoveTrails = battle.tyrMoveTrails || []).push({
      unitId: unit.id, name: unit.name, from: fromPos, to: { x: unit.pos.x, y: unit.pos.y },
      dist: movedTotal, mode: advance ? 'advance' : 'move'
    });
    var why = decision.reason ? ' ' + decision.reason : '';
    logEvent(battle, uName(unit) + ' [' + prof.name + '] : ' + (advance ? 'Avance' : 'Mouvement') + ' de ' + movedTotal.toFixed(1) + '"' + (advance ? ' (D6=' + advanceRoll + ')' : '') + '.' + why, decision ? { kind: decision.kind, profile: decision.profile, difficulty: decision.difficulty, score: decision.score, candidates: decision.candidates, intent: decision.intent || null, destLabel: destLabel || null, group: decision.group || null } : null);
  }

  function tyrAutoAttack(battle, attacker, target, weapon, opts) {
    // returns true if pending (needs SM save)
    if (!isAlive(attacker) || !isAlive(target)) return false;
    var isFightResponse = !!(opts && opts.isFightResponse);
    if (weapon.type === 'Ranged') {
      var los = hasLoS(attacker, target);
      if (!los.visible) {
        logEvent(battle, uName(attacker) + ' : pas de ligne de vue sur ' + uName(target) + ' (obstacle), tir annulé.');
        return false;
      }
      var range = parseInt(String(weapon.range || '0').replace(/[^0-9]/g, ''), 10) || 0;
      if (unitEdgeInches(attacker, target) > range) return false;
    } else if (unitEdgeInches(attacker, target) > E.RULES.engagementHorizontal) {
      return false;
    }

    var attacksRoll = rollAttacks(weapon, modelsAlive(attacker), battle);
    if (!attacksRoll.ok) return false;
    var attacks = attacksRoll.value;
    logEvent(battle, 'Attaques: ' + attacks + ' (A=' + (weapon.A || '-') + ', modèles=' + modelsAlive(attacker) + ').');
    var hitOn = E.parseTarget(weapon.type === 'Melee' ? weapon.WS : weapon.BS);
    var woundOn = E.toWoundNeeded(Number(weapon.S) || 4, Number(getModelStat(target, 'T', 4)) || 4);
    var effSave = E.effectiveSaveOf(getModelStat(target, 'SV', '3+'), weapon.AP, getModelStat(target, 'INV', null));
    var cover = 0;
    if (weapon.type === 'Ranged' && T.coverFrom(unitInches(target), terrainOf()).cover) {
      cover = 1;
      hitOn = hitOn + 1; // Benefit of Cover (11e): -1 pour toucher, pas +1 à la sauvegarde
    }
    var hitRolls = E.rollDice(battle, attacks);
    var hits = E.countSuccesses(hitRolls, hitOn);
    logEvent(battle, uName(attacker) + ' attaque ' + uName(target) + ' avec ' + weapon.name + '. Touches: [' + hitRolls.join(',') + '] => ' + hits + '/' + attacks + ' (touché ' + hitOn + '+' + (cover ? ', Benefit of Cover' : '') + ').');
    if (hits <= 0) {
      if (weapon.type === 'Melee') maybeTriggerFightBack(battle, { attackerId: attacker.id, targetId: target.id, weaponType: weapon.type, isFightResponse: isFightResponse, isTyrAttack: true });
      return false;
    }
    var woundRolls = E.rollDice(battle, hits);
    var wounds = E.countSuccesses(woundRolls, woundOn);
    logEvent(battle, 'Blessures: [' + woundRolls.join(',') + '] => ' + wounds + '/' + hits + ' (blessure ' + woundOn + '+).');
    if (wounds <= 0) {
      if (weapon.type === 'Melee') maybeTriggerFightBack(battle, { attackerId: attacker.id, targetId: target.id, weaponType: weapon.type, isFightResponse: isFightResponse, isTyrAttack: true });
      return false;
    }

    if (target.side === 'SM') {
      // SM saves are manual
      setPending(battle, {
        kind: 'save', stageLabel: 'Jets de sauvegarde (SM)', attackerId: attacker.id, targetId: target.id,
        weaponName: weapon.name, weaponType: weapon.type, attacks: attacks, hitOn: hitOn, woundOn: woundOn,
        effSave: effSave, cover: cover, damage: 1, damageExpr: weapon.D, count: wounds, wounds: wounds,
        hitRolls: hitRolls, woundRolls: woundRolls, saveRolls: [], isTyrAttack: true, isFightResponse: isFightResponse
      });
      logEvent(battle, 'Sauvegarde SM requise: ' + wounds + ' jet(s) à ' + effSave + '+. Entrez vos dés.');
      return true;
    }
    var saveRolls = E.rollDice(battle, wounds);
    var failed = 0; saveRolls.forEach(function (r) { if (r < effSave) failed++; });
    logEvent(battle, 'Sauvegardes: [' + saveRolls.join(',') + '] => ' + failed + ' non sauvegardée(s).');
    if (failed > 0) {
      var dmgR = rollDamageExpr(weapon.D, failed, battle);
      if (!dmgR.ok) return false;
      var dealt = applyDamageWithAttached(battle, target, dmgR.value, attacker);
      logEvent(battle, 'Dégâts: ' + dealt + ' (D=' + (weapon.D || '-') + ') dans ' + uName(target) + " (garde du corps d'abord, leader ensuite).");
    }
    if (weapon.type === 'Melee') maybeTriggerFightBack(battle, { attackerId: attacker.id, targetId: target.id, weaponType: weapon.type, isFightResponse: isFightResponse, isTyrAttack: true });
    return false;
  }

  /** Rapid Ingress : réserves SM éligibles pendant le mouvement tyranide. */
  function rapidIngressCandidates(b) {
    if (!b || Number(b.round) < E.RESERVE.minRound) return [];
    return (b.units || []).filter(function (u) {
      if (u.side !== 'SM' || !unitInReserve(u)) return false;
      var minR = u.reserve.minRound !== undefined && u.reserve.minRound !== null ? Number(u.reserve.minRound) : E.RESERVE.minRound;
      var explicitMax = Object.prototype.hasOwnProperty.call(u.reserve || {}, 'maxRound') ? u.reserve.maxRound : undefined;
      var maxR = explicitMax === null ? Infinity : (explicitMax === undefined ? E.RESERVE.maxRound : Number(explicitMax));
      return Number(b.round) >= minR && Number(b.round) <= maxR;
    });
  }

  function skipRapidIngress() {
    var b = state.battle;
    if (!b) return;
    b._tyrRapidIngressRound = b.round;
    b._tyrAwaitRapid = false;
    state.ui.reserveArrival = null;
    logEvent(b, 'Rapid Ingress non utilisé — la phase tyranide continue.');
    save();
    continueTyranidPhase();
  }

  /**
   * Arrivées de réserves tyranides décidées par l'IA : Deep Strike d'abord,
   * arrivées étalées sur les rounds 2 et 3, tout le monde au round 3.
   * La position vient toujours d'une validation `arrivalViolations` : l'IA ne
   * peut jamais faire arriver une unité illégalement. Les raisons sont écrites
   * dans le journal.
   */
  function tyranidReserveArrivals(b) {
    var list = (b.units || []).filter(function (u) { return u.side === 'TYR' && unitInReserve(u); });
    if (!list.length) return 0;
    var arrivals = 0;
    var voluntaryCap = Math.max(1, Math.ceil(list.length / 2));
    list.forEach(function (u) {
      var tr = reserveTraitsOf(u);
      var minR = u.reserve.minRound !== undefined && u.reserve.minRound !== null ? Number(u.reserve.minRound) : tr.arrivalMinRound;
      var explicitMax = Object.prototype.hasOwnProperty.call(u.reserve || {}, 'maxRound') ? u.reserve.maxRound : undefined;
      var maxR = explicitMax === null ? Infinity : (explicitMax === undefined ? tr.arrivalMaxRound : Number(explicitMax));
      if (Number(b.round) < minR) return;
      var mandatory = maxR && Number(b.round) >= maxR;
      var aerial = !!tr.aerialSeeding;
      if (!mandatory) {
        if (!aerial && Number(b.round) < E.RESERVE.minRound) return;
        if (arrivals >= voluntaryCap) {
          logEvent(b, 'Réserve tyranide : ' + uName(u) + ' patiente (arrivées étalées, round ' + b.round + ').');
          return;
        }
        if (Number(b.round) === 2 && !tr.deepStrike && !aerial && list.length > 1) {
          logEvent(b, 'Réserve tyranide : ' + uName(u) + ' attend le round 3 (pas de Deep Strike, arrivée en Ingress différée).');
          return;
        }
      }
      var mode = reserveArrivalMode(b, u);
      var pos = suggestReserveArrival(b, u, mode);
      if (!pos) {
        logEvent(b, 'Réserve tyranide : aucune position d\'arrivée légale pour ' + uName(u) + ' (round ' + b.round + ') — reste hors table.');
        return;
      }
      var res = placeReserveOnTable(b, u, pos, mode);
      if (!res.ok) {
        logEvent(b, 'Réserve tyranide : arrivée de ' + uName(u) + ' refusée (' + res.reasons.join(' ') + ').');
        return;
      }
      arrivals += 1;
      var nearestObj = null, objD = Infinity;
      (b.objectives || []).forEach(function (o) {
        var d = distToPointInches(u, o);
        if (d < objD) { objD = d; nearestObj = o; }
      });
      var modeText = res.mode === 'deepstrike' ? 'Deep Strike' : (res.mode === 'teleport' ? 'Teleport Homer' : 'Ingress');
      logEvent(b, 'Réserve tyranide : ' + uName(u) + ' arrive en ' + modeText + ' au round ' + b.round + (nearestObj ? ' — objectif le plus proche : ' + nearestObj.name + ' à ' + objD.toFixed(1) + '"' : '') + '.' + (mandatory ? ' (arrivée obligatoire)' : ''));
    });
    if (arrivals) pruneTeleportTokens(b);
    return arrivals;
  }

  function runTyranidPhase() {
    var b = state.battle;
    if (!b || b.phase !== 'tyranid' || b.pending || b._fightResponse) return;
    if (b.tyrPhaseResolvedRound === b.round) { logEvent(b, 'Phase Tyranide déjà simulée pour ce round.'); save(); render(); return; }
    b.tyrMoveTrails = [];
    b._tyrShootStarted = false;
    b._tyrAwaitRapid = false;
    // Réserves tyranides : l'IA décide qui arrive, où et quand (journalisé).
    tyranidReserveArrivals(b);
    // Niveau 1 : plan collectif de la Ruche, calculé avant toute activation.
    if (AI.planHive) {
      b._tyrPlan = AI.planHive(hiveWorld(b));
      b._tyrIntents = b._tyrPlan.assignments;
      logEvent(b, 'Plan de la Ruche (round ' + b.round + ') : ' + b._tyrPlan.planName + ' — ' + Object.keys(b._tyrPlan.assignments).length + ' intentions tactiques.', { kind: 'hive-plan', planName: b._tyrPlan.planName, plan: b._tyrPlan });
    }
    b._tyrQueue = buildTyranidQueue(b);
    continueTyranidPhase();
  }

  function buildTyranidQueue(b) {
    var tyrUnits = b.units.filter(function (u) { return u.side === 'TYR' && isAlive(u) && !u.offTable; }).map(function (u) { return u.id; });
    // Ordre de mouvement tactique (dans la sous-phase Mouvement) :
    // assaut/infiltration d'abord, progression, artillerie, soutien, gardiens en dernier.
    var intentRank = { assault: 0, ambush: 0, objective: 1, 'hunt-major': 1, 'shoot-position': 2, 'support-synapse': 3, guard: 4, hold: 4 };
    var moveOrder = tyrUnits.slice().sort(function (x, y) {
      var ax = b._tyrPlan && b._tyrPlan.assignments[x];
      var ay = b._tyrPlan && b._tyrPlan.assignments[y];
      var rx = ax && intentRank[ax.intent] !== undefined ? intentRank[ax.intent] : 5;
      var ry = ay && intentRank[ay.intent] !== undefined ? intentRank[ay.intent] : 5;
      return rx - ry;
    });
    var q = [];
    moveOrder.forEach(function (id) { q.push({ phase:'move', unitId:id }); });
    tyrUnits.forEach(function (id) { q.push({ phase:'shoot', unitId:id }); });
    tyrUnits.forEach(function (id) { q.push({ phase:'charge', unitId:id }); });
    tyrUnits.forEach(function (id) { q.push({ phase:'fight', unitId:id }); });
    return q;
  }
  function tyrFallbackDecision(battle, unit) {
    var plan = battle._tyrPlan;
    var intent = plan && plan.assignments[unit.id];
    var candidates = [];
    function addCand(pt, label) { if (pt && isFinite(pt.x) && isFinite(pt.y)) candidates.push({ x: pt.x, y: pt.y, label: label }); }
    if (intent && intent.objectiveId) {
      var o1 = (battle.objectives || []).find(function (o) { return o.id === intent.objectiveId; });
      if (o1) addCand({ x: o1.x / 100 * TW(), y: o1.y / 100 * TH() }, 'objectif ' + o1.name);
    }
    (battle.objectives || []).forEach(function (o) {
      var planObjNow = plan && Array.isArray(plan.objectives) ? plan.objectives.find(function (po) { return po.id === o.id; }) : null;
      if (planObjNow && planObjNow.state === 'abandoned') return;
      addCand({ x: o.x / 100 * TW(), y: o.y / 100 * TH() }, 'objectif ' + o.name);
    });
    var nearestSyn = null, nearestSynD = Infinity;
    (battle.units || []).forEach(function (a) {
      if (a.side !== unit.side || a.id === unit.id || !isAlive(a) || a.offTable) return;
      var ads = getDatasheet(a.datasheetId);
      var akws = ((ads && ads.keywords) || []).map(function (k) { return String(k).toLowerCase(); });
      if (akws.indexOf('synapse') === -1) return;
      var dd = distInches(unit, a);
      if (dd < nearestSynD) { nearestSynD = dd; nearestSyn = a; }
    });
    if (nearestSyn) addCand(unitInches(nearestSyn), 'ralliement synaptique');
    var nearestEnemy = null, nearestEnemyD = Infinity;
    (battle.units || []).forEach(function (e) {
      if (e.side === unit.side || !isAlive(e) || e.offTable) return;
      var dd2 = distInches(unit, e);
      if (dd2 < nearestEnemyD) { nearestEnemyD = dd2; nearestEnemy = e; }
    });
    if (nearestEnemy) addCand(unitInches(nearestEnemy), 'progression vers ' + uName(nearestEnemy));
    var fromPt = unitInches(unit);
    var budget = remainingMoveOf(unit);
    var flying = unitIsFlying(unit);
    var fallbackBlockedPoints = unitBlockedPoints(unit, battle);
    for (var ci = 0; ci < candidates.length; ci += 1) {
      var cand = candidates[ci];
      if (E.distPointsInches(fromPt, cand, tableOf()) < 1) continue;
      var routed = AI.pathToward(fromPt, cand, tableOf(), terrainOf(), { flying: flying, blockedPoints: fallbackBlockedPoints });
      var pathLen = 0, prevPt = fromPt;
      var pts = routed.length ? routed.concat([cand]) : [cand];
      pts.forEach(function (rp) { pathLen += E.distPointsInches(prevPt, rp, tableOf()); prevPt = rp; });
      if (pathLen <= budget + 6 || E.distPointsInches(fromPt, cand, tableOf()) <= budget) {
        return { kind: 'move-intent', dest: { x: cand.x, y: cand.y }, destLabel: cand.label, profile: unitProfile(unit), intent: intent ? intent.intent : null, group: intent ? intent.group : null, reason: 'Anti-immobilisme : destination de repli — ' + cand.label + '.' };
      }
    }
    return null;
  }
  function tyrAntiImmobilism(battle, unit, dec, posBefore) {
    if (!isAlive(unit) || E.isEngaged(unit, battle)) return;
    var movedIn = E.distPointsInches({ x: posBefore.x / 100 * TW(), y: posBefore.y / 100 * TH() }, unitInches(unit), tableOf());
    if (movedIn >= 0.5) return;
    // Raisons acceptables de rester sur place :
    var plan = battle._tyrPlan;
    var intent = plan && plan.assignments[unit.id];
    if (intent && intent.objectiveId && (intent.intent === 'guard' || intent.intent === 'objective')) {
      var obj = (battle.objectives || []).find(function (o) { return o.id === intent.objectiveId; });
      if (obj && distToPointInches(unit, obj) <= 3) return; // tient déjà son objectif assigné
    }
    if (dec && dec.kind === 'shoot') return; // position de tir : tirera en phase de tir
    unit.turn.moved = false; unit.turn.fellBack = false; // advanced/advanceRoll conservés : jamais de second jet d'avance
    var fb = tyrFallbackDecision(battle, unit);
    if (fb) { aiMoveUnit(battle, unit, fb, { allowReentry: true }); return; }
    logEvent(battle, uName(unit) + ' : aucune action de mouvement possible (aucune destination légale atteignable), reste en place. [anti-immobilisme]');
  }

  /**
   * Fin de phase de Combat tyranide : une unité dont la fiche autorise un retour
   * en réserves à ce moment (Subterranean Hunter) peut le faire. Décision de
   * l'IA, journalisée, jamais hors aptitude.
   */
  function tyranidReposition(b) {
    var moved = 0;
    (b.units || []).forEach(function (u) {
      if (u.side !== 'TYR' || u.offTable || !isAlive(u)) return;
      var tr = reserveTraitsOf(u);
      if (!tr.reposition || tr.repositionPhase !== 'fight') return;
      if (Number(u.repositionRound) === Number(b.round)) return;
      if (E.isEngaged(u, b)) return;
      // Inutile de partir si des objectifs sont tenables sans elle ? L'IA garde
      // l'unité mobile en réserve pour menacer un objectif au round suivant.
      var r = sendUnitToReserve(b, u, {});
      if (!r.ok) return;
      u.repositionRound = b.round;
      moved += 1;
      logEvent(b, 'IA tyranide : ' + uName(u) + ' retourne en réserves (aptitude de fiche) pour frapper ailleurs au round suivant.');
    });
    return moved;
  }

  function continueTyranidPhase() {
    var b = state.battle;
    if (!b) return;
    if (b._fightResponse || b.pending) { save(); render(); return; }
    var q = b._tyrQueue || [];
    // Rapid Ingress : si aucune tâche de tir ne sera atteinte, proposer quand même
    // la fenêtre avant la résolution du reste de la phase (approx. fin mouvement adverse).
    if (!b._tyrAwaitRapid && b._tyrRapidIngressRound !== b.round && !state.ui.reserveArrival) {
      var rapids0 = rapidIngressCandidates(b);
      var hasShootTask = q.some(function (t) { return t && t.phase === 'shoot'; });
      if (rapids0.length && !hasShootTask) {
        b._tyrQueue = q;
        b._tyrAwaitRapid = true;
        logEvent(b, 'Rapid Ingress : vous pouvez faire arriver une réserve (round ' + b.round + ') avant la phase tyranide, ou continuer.');
        save(); render(); return;
      }
    }
    while (q.length > 0) {
      var task = q.shift();
      var unit = b.units.find(function (u) { return u.id === task.unitId; });
      if (!unit || !isAlive(unit)) continue;

      if (task.phase === 'move') {
        if (unit.turn && unit.turn.action === 'ingress') {
          // L'ingress remplace le mouvement de la phase : pas de second déplacement.
          logEvent(b, uName(unit) + ' : arrivée depuis les réserves, aucun mouvement supplémentaire.');
        } else {
          var dec = aiChooseAction(b, unit);
          var posBeforeMove = { x: unit.pos.x, y: unit.pos.y };
          aiMoveUnit(b, unit, dec);
          tyrAntiImmobilism(b, unit, dec, posBeforeMove);
          // Un ennemi qui termine un mouvement à 1" ou moins retire un token Teleport Homer.
          pruneTeleportTokens(b);
        }
      } else if (task.phase === 'shoot') {
        // Rapid Ingress : une seule fenêtre par round, avant la phase de Tir tyranide.
        var rapids = rapidIngressCandidates(b);
        if (rapids.length && b._tyrRapidIngressRound !== b.round && !state.ui.reserveArrival) {
          q.unshift(task);
          b._tyrQueue = q;
          b._tyrAwaitRapid = true;
          logEvent(b, 'Rapid Ingress : vous pouvez faire arriver une réserve (round ' + b.round + ') avant les tirs tyranides, ou continuer la phase.');
          save(); render(); return;
        }
        b._tyrAwaitRapid = false;
        // trails remain visible during/after tyr move; they are cleared when player moves to shooting step
        var pendingSave = aiShootUnit(b, unit);
        if (pendingSave) { b._tyrQueue = q; save(); render(); return; }
      } else if (task.phase === 'charge') {
        aiChargeUnit(b, unit);
      } else if (task.phase === 'fight') {
        var pendingSave2 = aiFightUnit(b, unit);
        if (pendingSave2) { b._tyrQueue = q; save(); render(); return; }
      }
    }
    b._tyrQueue = null;
    // Fin de la phase de Combat : repositionnements tyranides autorisés par les fiches.
    tyranidReposition(b);
    b.tyrPhaseResolvedRound = b.round;
    logEvent(b, '--- Phase Tyranide terminée ---');
    save(); render();
  }

  function aiShootUnit(battle, unit) {
    if (!isAlive(unit) || E.isEngaged(unit, battle)) return false;
    E.ensureTurnFlags(unit);
    if (unit.turn.shot || unit.turn.fellBack) return false;
    var ds = getDatasheet(unit.datasheetId);
    if (!ds || !Array.isArray(ds.weapons)) return false;
    var ranged = (ds.weapons || []).filter(function (w) { return w.type === 'Ranged' && unitHasWeaponSelected(unit, w); });
    if (ranged.length === 0) return false;
    function weaponRange(w) { return parseInt(String(w.range || '0').replace(/[^0-9]/g, ''), 10) || 0; }
    var from = unitInches(unit);
    function libelleCible(other) {
      var ods = getDatasheet(other.datasheetId);
      var okws = ((ods && ods.keywords) || []).map(function (k) { return String(k).toLowerCase(); });
      var prof = AI.PROFILES[unitProfile(unit)] || AI.PROFILES.GUN;
      var prefs = prof.prefs || {};
      var f = 1;
      if (isCharacterUnit(ods) && prefs.character) f *= prefs.character;
      if (attachRoleFor(ods) === 'Support' && prefs.support) f *= prefs.support;
      if (okws.indexOf('monster') !== -1 && prefs.monster) f *= prefs.monster;
      if (okws.indexOf('vehicle') !== -1 && prefs.vehicle) f *= prefs.vehicle;
      if ((okws.indexOf('monster') !== -1 || okws.indexOf('vehicle') !== -1) && prefs.heavy) f *= prefs.heavy;
      if (prefs.holder && (battle.objectives || []).some(function (ob) { return ob.holder === other.side && distToPointInches(other, ob) <= 3; })) f *= prefs.holder;
      var learnedKills = 0;
      if (state.campaign && state.campaign.hive && state.campaign.hive.learned && state.campaign.hive.learned.tyrKillsByDatasheet) learnedKills = Number(state.campaign.hive.learned.tyrKillsByDatasheet[other.datasheetId]) || 0;
      if (learnedKills) f *= 1 + Math.min(0.4, learnedKills * 0.08);
      var planNow = battle._tyrPlan;
      var intentNow = planNow && planNow.assignments ? planNow.assignments[unit.id] : null;
      if (intentNow && intentNow.targetId === other.id) f *= 2.5;
      else if (planNow && intentNow && intentNow.group && Array.isArray(planNow.groups)) {
        var grpNow = planNow.groups.find(function (g) { return g.id === intentNow.group; });
        if (grpNow && grpNow.targetId === other.id) f *= 1.6;
      }
      if (prefs.isolated) {
        var friendDist = Infinity;
        battle.units.forEach(function (fr) {
          if (fr.side !== other.side || fr.id === other.id || !isAlive(fr)) return;
          var fd2 = distInches(other, fr);
          if (fd2 < friendDist) friendDist = fd2;
        });
        if (friendDist > 9) f *= prefs.isolated;
      }
      var threat = AI.threatOf({ weapons: (ods && ods.weapons) || [], models: modelsAlive(other) }) || 0;
      return f * (1 + Math.min(2, threat / 100)) / (1 + unitEdgeInches(unit, other));
    }
    function targetsForWeapon(w) {
      var r = weaponRange(w);
      if (r <= 0) return [];
      return battle.units.filter(function (other) {
        if (other.side === unit.side || !isAlive(other) || other.offTable || isAttachedLeader(other)) return false;
        var p = unitInches(other);
        if (unitEdgeInches(unit, other) > r) return false;
        if (E.isEngaged(other, battle)) return false; // cible non engagée (11e)
        return T.lineOfSight(from, p, terrainOf(), {}).visible;
      }).map(function (other) { return { other: other, score: libelleCible(other) }; })
        .sort(function (a, b) { return b.score - a.score; })
        .map(function (x) { return x.other; });
    }
    function approxDiceExpr(expr) {
      var s = String(expr === undefined || expr === null ? '1' : expr).trim();
      if (/^\d+$/.test(s)) return Number(s);
      var total = 0, mm, re = /(\d*)[dD](\d+)/g;
      while ((mm = re.exec(s))) total += (parseInt(mm[1] || '1', 10) * (parseInt(mm[2], 10) + 1)) / 2;
      // constantes « +N » éventuelles (ex. 2D6+3)
      s.split('+').forEach(function (part) { var trimmed = part.trim(); if (/^\d+$/.test(trimmed)) total += Number(trimmed); });
      return total > 0 ? total : 1;
    }
    function approxWeaponEfficiency(w, target) {
      var hitOn = E.parseTarget(w.BS);
      var hitP = isFinite(hitOn) ? Math.max(0, Math.min(1, (7 - hitOn) / 6)) : 0.5;
      var woundOn = E.toWoundNeeded(Number(w.S) || 4, Number(getModelStat(target, 'T', 4)) || 4);
      var woundP = isFinite(woundOn) ? Math.max(0, Math.min(1, (7 - woundOn) / 6)) : 0.5;
      var saveNeed = E.parseTarget(E.effectiveSaveOf(getModelStat(target, 'SV', '3+'), w.AP, getModelStat(target, 'INV', null)));
      var saveFailP = isFinite(saveNeed) ? Math.max(0, Math.min(1, (saveNeed - 1) / 6)) : 0.5;
      return approxDiceExpr(w.A) * hitP * woundP * saveFailP;
    }
    // Choisir le couple arme × cible au meilleur rendement estimé (pas seulement la plus longue portée).
    var ordered = ranged.slice().sort(function (a, b) { return weaponRange(b) - weaponRange(a); });
    var weapon = null, targets = null, bestPairScore = -Infinity;
    for (var i = 0; i < ordered.length; i++) {
      var kws = (ordered[i].keywords || []).map(function (k) { return String(k).toLowerCase(); });
      if (unit.turn.advanced && kws.indexOf('assault') === -1) continue;
      var t = targetsForWeapon(ordered[i]);
      if (!t.length) continue;
      var pairScore = libelleCible(t[0]) * (0.3 + approxWeaponEfficiency(ordered[i], t[0]));
      if (pairScore > bestPairScore) { bestPairScore = pairScore; weapon = ordered[i]; targets = t; }
    }
    if (!weapon) {
      var eligibleRanges = ordered.filter(function (w) {
        if (!unit.turn.advanced) return true;
        return (w.keywords || []).some(function (k) { return String(k).toLowerCase() === 'assault'; });
      }).map(weaponRange);
      var fallbackRange = eligibleRanges.length ? Math.max.apply(null, eligibleRanges) : 0;
      logEvent(battle, uName(unit) + ' : aucune cible visible à portée de tir (' + fallbackRange + '").');
      unit.turn.shot = true;
      return false;
    }
    var suspended = tyrAutoAttack(battle, unit, targets[0], weapon);
    unit.turn.shot = true;
    return suspended;
  }

  function aiChargeUnit(battle, unit) {
    if (!isAlive(unit)) return;
    E.ensureTurnFlags(unit);
    if (!E.canCharge(unit, battle)) {
      logEvent(battle, uName(unit) + ' : aucune charge possible (déjà avancé/replié ou engagé).');
      return;
    }
    var dec = AI.decide(aiWorld(battle, unit, { noShoot: true, chargeOnly: true }));
    if (!dec || dec.kind !== 'charge' || !dec.targetId) {
      logEvent(battle, uName(unit) + ' : pas de charge déclarée' + (dec && dec.reason ? ' (' + dec.reason + ')' : '') + ' — aucune cible entre 2" et 12".');
      return;
    }
    var target = battle.units.find(function (u) { return u.id === dec.targetId; });
    if (!target || !isAlive(target)) { logEvent(battle, uName(unit) + ' : cible de charge disparue, aucune charge.'); return; }
    var d = unitEdgeInches(unit, target);
    if (d > E.RULES.chargeMax || d <= E.RULES.engagementHorizontal) { logEvent(battle, uName(unit) + ' : charge abandonnée (distance ' + (isFinite(d) ? d.toFixed(1) : '?') + '").'); return; }
    // Le déplacement de charge cherchera un contournement (coudes/courbe) au lieu de renoncer au simple décor en chemin.
    var roll = E.rollDice(battle, 2);
    var total = E.sum(roll);
    logEvent(battle, uName(unit) + ' [' + dec.profile + '] tente une charge sur ' + uName(target) + ' : 2D6 [' + roll.join(', ') + '] = ' + total + '" (distance ' + d.toFixed(1) + '").');
    if (total >= Math.ceil(d)) {
      unit.turn.moved = true; unit.turn.action = 'charge';
      var stopDist = Math.max(0, d - 1.5);
      var usedCharge = moveChargeToward(unit, target.pos, Math.min(stopDist, total), battle, unitIsFlying(unit)) || 0;
      var extraCharge = 0;
      if (unitEdgeInches(unit, target) > E.RULES.engagementHorizontal) {
        var remainingCharge = Math.max(0, total - usedCharge);
        var need = Math.max(0, unitEdgeInches(unit, target) - (E.RULES.engagementHorizontal - 0.5));
        if (remainingCharge > 0.001 && need > 0.001) extraCharge = moveChargeToward(unit, target.pos, Math.min(need, remainingCharge), battle, unitIsFlying(unit)) || 0;
      }
      unit.turn.movedInches = (unit.turn.movedInches || 0) + (usedCharge || 0) + extraCharge;
      if (unitEdgeInches(unit, target) <= E.RULES.engagementHorizontal) {
        unit.turn.charged = true;
        logEvent(battle, uName(unit) + ' réussit sa charge.');
      } else {
        // Jet réussi mais contact impossible (terrain/unités bloquants) : pas de statut « chargé ».
        logEvent(battle, uName(unit) + ' réussit le jet de charge mais ne peut pas atteindre le contact — charge non résolue.');
      }
    } else {
      // A24 : une charge échouée ne consomme pas `charged` ; l'unité ne bouge pas.
      logEvent(battle, uName(unit) + ' échoue sa charge.');
    }
  }

  function clearFightResponse(battle, markDefenderFought) {
    var resp = battle && battle._fightResponse;
    if (!resp) return null;
    if (markDefenderFought) {
      var def = (battle.units || []).find(function (u) { return u.id === resp.defenderId; });
      if (def) { E.ensureTurnFlags(def); def.turn.fought = true; }
    }
    battle._fightResponse = null;
    return resp;
  }

  function maybeTriggerFightBack(battle, p) {
    if (!p || p.isFightResponse) return { paused: false };
    if (p.weaponType !== 'Melee') return { paused: false };
    var attacker = battle.units.find(function (u) { return u.id === p.attackerId; });
    var target = battle.units.find(function (u) { return u.id === p.targetId; });
    if (!attacker || !target || !isAlive(attacker) || !isAlive(target)) return { paused: false };
    E.ensureTurnFlags(target);
    E.ensureTurnFlags(attacker);
    if (!E.canFight(target, battle)) return { paused: false };
    if (unitEdgeInches(target, attacker) > E.RULES.engagementHorizontal) return { paused: false };
    if (target.side === 'TYR') {
      logEvent(battle, uName(target) + ' riposte en mêlée contre ' + uName(attacker) + ' (1 riposte).');
      aiFightBack(battle, target, attacker);
      return { paused: !!battle.pending, riposted: true };
    }
    if (target.side === 'SM') {
      battle._fightResponse = {
        defenderId: target.id,
        attackerId: attacker.id,
        resumeTyr: !!(p.isTyrAttack && battle.phase === 'tyranid' && Array.isArray(battle._tyrQueue))
      };
      logEvent(battle, uName(target) + ' peut riposter en mêlée contre ' + uName(attacker) + ' (1 riposte).');
      return { paused: true, riposted: true };
    }
    return { paused: false };
  }

  function aiFightBack(battle, defender, preferredTarget) {
    if (!isAlive(defender) || !E.canFight(defender, battle)) return false;
    var targets = E.engagedWith(defender, battle).filter(isAlive).filter(function (u) { return !isAttachedLeader(u); });
    if (!targets.length) return false;
    var target = targets.find(function (u) { return preferredTarget && u.id === preferredTarget.id; }) || targets[0];
    var ds = getDatasheet(defender.datasheetId);
    var meleeList = ((ds && ds.weapons) || []).filter(function (w) { return w.type === 'Melee' && unitHasWeaponSelected(defender, w); });
    var weapon = meleeList.length ? meleeList[0] : null;
    if (!weapon) {
      meleeList = ((ds && ds.weapons) || []).filter(function (w) { return w.type === 'Melee'; });
      weapon = meleeList.length ? meleeList[0] : null;
    }
    if (!weapon) {
      var prof = unitProfile(defender);
      if (prof === 'SPORE') logEvent(battle, uName(defender) + ' : spore au contact — riposte impossible, résolution manuelle (voir fiche).');
      else logEvent(battle, uName(defender) + ' : aucune arme de mêlée, riposte impossible.');
      defender.turn.fought = true;
      return false;
    }
    var suspended = tyrAutoAttack(battle, defender, target, weapon, { isFightResponse: true });
    defender.turn.fought = true;
    return !!(suspended || battle.pending || battle._fightResponse);
  }

  function aiFightUnit(battle, unit) {
    if (!isAlive(unit)) return false;
    E.ensureTurnFlags(unit);
    if (!E.canFight(unit, battle)) return false;
    var targets = E.engagedWith(unit, battle).filter(isAlive).filter(function (u) { return !isAttachedLeader(u); });
    if (targets.length === 0) return false;
    var prof = unitProfile(unit);
    if (prof === 'AMBUSH' || prof === 'MONSTER') {
      targets.sort(function (a, b) { return a.woundsRemaining - b.woundsRemaining; });
    } else {
      targets.sort(function (a, b) { return a.woundsRemaining - b.woundsRemaining; });
    }
    var target = targets[0];
    var ds = getDatasheet(unit.datasheetId);
    var meleeList = ((ds && ds.weapons) || []).filter(function (w) { return w.type === 'Melee' && unitHasWeaponSelected(unit, w); });
    var weapon = meleeList.length ? meleeList[0] : null;
    if (!weapon) {
      // Pas d'arme de mêlée : signaler une résolution assistée plutôt qu'inventer.
      if (prof === 'SPORE') logEvent(battle, uName(unit) + ' : spore au contact — résolution de la détonation manuelle (voir la fiche de l\'unité).');
      unit.turn.fought = true;
      return false;
    }
    var suspended = tyrAutoAttack(battle, unit, target, weapon);
    unit.turn.fought = true;
    return !!(suspended || battle.pending || battle._fightResponse);
  }

  /**
   * Fin d'unité : XP de campagne, journal. (Pas de règle maison hors 11e.)
   */
  function onUnitDestroyed(battle, attacker, target) {
    logEvent(battle, uName(target) + ' est DÉTRUITE.');
    if (battle.campaignMission && state.campaign && attacker && attacker.side === 'SM') {
      var gained = C ? C.XP.kill : 10;
      C.gainXp(state.campaign, attacker.datasheetId, gained, 'Élimination : ' + uName(target), attacker.poolInstanceId);
      if (C.addKill) C.addKill(state.campaign, attacker.datasheetId, attacker.poolInstanceId);
      logEvent(battle, uName(target) + ' détruite par ' + uName(attacker) + ' (+' + gained + ' XP).');
    }
  }

  /* ---------- rendering ---------- */

  function readScrollPosition() {
    var docEl = document.documentElement;
    var body = document.body;
    var root = document.getElementById('app');
    var scrollingEl = document.scrollingElement || docEl;
    var x = window.pageXOffset;
    var y = window.pageYOffset;
    if (!isFinite(x)) x = window.scrollX;
    if (!isFinite(y)) y = window.scrollY;
    if (!isFinite(x)) x = scrollingEl ? scrollingEl.scrollLeft : 0;
    if (!isFinite(y)) y = scrollingEl ? scrollingEl.scrollTop : 0;
    if (!isFinite(x)) x = body ? body.scrollLeft : 0;
    if (!isFinite(y)) y = body ? body.scrollTop : 0;
    return {
      x: x || 0,
      y: y || 0,
      rootX: root ? root.scrollLeft || 0 : 0, // plein écran app : scroll porté par #app
      rootY: root ? root.scrollTop || 0 : 0
    };
  }

  function restoreScrollPosition(pos) {
    if (!pos) return;
    var x = Number(pos.x) || 0;
    var y = Number(pos.y) || 0;
    var rootX = Number(pos.rootX) || 0;
    var rootY = Number(pos.rootY) || 0;
    var root = document.getElementById('app');
    if (!x && !y && !rootX && !rootY) return; // rien à restaurer ; déjà en haut à gauche
    if (root && (rootX || rootY)) { root.scrollLeft = rootX; root.scrollTop = rootY; }
    if (x || y) { if (window.scrollTo) { try { window.scrollTo(x, y); } catch (e) {} } }
  }

  function render() {
    var root = document.getElementById('app');
    var b = state.battle;
    var renderingMap = state.screen === 'battle' && !!b && b.phase !== 'end';
    var appFullscreen = isMapFullscreen();
    var renderingPending = renderingMap && !!b.pending;
    if (!renderingPending) _pendingScrollKey = null;
    var scrollPos = readScrollPosition();
    var rootScrollLeft = root.scrollLeft || 0;
    var rootScrollTop = root.scrollTop || 0; // plein écran app : scroll porté par #app
    if (b) { normalizeAttachedLeaders(b); repairTyranidSeparation(b); }
    clear(root);
    root.classList.toggle('app-fullscreen-active', appFullscreen);
    root.classList.toggle('map-fullscreen-active', renderingMap && appFullscreen);
    root.appendChild(renderHeader());
    var main = el('main', { className: 'main' });
    if (state.screen === 'home') renderHome(main);
    else if (state.screen === 'setup') renderSetup(main);
    else if (state.screen === 'plan') renderPlan(main);
    else if (state.screen === 'battle' && b) renderBattle(main);
    else renderHome(main);
    root.appendChild(main);
    root.appendChild(renderFooter());
    root.scrollLeft = rootScrollLeft;
    root.scrollTop = rootScrollTop;
    restoreScrollPosition(scrollPos); // sélections / re-rendus : ne pas renvoyer la vue en haut
  }

  function renderHeader() {
    var appFullscreen = isMapFullscreen();
    var fullscreenBtn = btn(appFullscreen ? 'Quitter le plein écran' : 'Plein écran', {
      className: 'ghost small-btn app-fullscreen-btn',
      title: appFullscreen ? 'Quitter le plein écran' : 'Mettre l\'application en plein écran',
      ariaLabel: appFullscreen ? 'Quitter le plein écran' : 'Mettre l\'application en plein écran',
      onClick: function () { toggleMapFullscreen(); }
    });
    fullscreenBtn.setAttribute('aria-pressed', appFullscreen ? 'true' : 'false');

    return el('header', { className: 'app-header' }, [
      el('div', { className: 'brand' }, [
        el('div', { className: 'brand-title', text: 'FLAME BEARERS' }),
        el('div', { className: 'brand-sub', text: 'HIVE MIND — Campagne « La Ruche de Cendre »' })
      ]),
      el('div', { className: 'header-actions' }, [
        btn('Accueil', { className: 'ghost small-btn', onClick: function () { state.screen = 'home'; render(); } }),
        btn(state.ui.tab === 'battle' ? 'Bataille' : 'Liste/Setup', { className: 'ghost small-btn', onClick: function () { state.ui.tab = state.ui.tab === 'battle' ? 'setup' : 'battle'; if (state.battle) state.screen = 'battle'; render(); } }),
        fullscreenBtn,
        btn('?', { className: 'ghost small-btn help-toggle', title: 'Aide de jeu', ariaLabel: 'Aide de jeu', onClick: function () { state.ui.helpOpen = !state.ui.helpOpen; render(); } })
      ])
    ]);
  }

  function renderFooter() {
    return el('footer', { className: 'footnote' }, [ (rules.meta.attribution || 'Données Wahapedia') + ' — Application hors ligne, aucune connexion réseau.' ]);
  }

  function renderHome(main) {
    main.appendChild(el('h1', { text: 'Poste de commandement' }));
    main.appendChild(el('p', { className: 'muted', text: 'Compagnon solo: vous commandez les Flame Bearers. L\'application pilote la Ruche Tyranide.' }));

    var camp = state.campaign;

    // --- campagne ---
    var campCard = el('div', { className: 'card' });
    if (camp) {
      var missions = missionList();
      var sum = C ? C.poolSummary(camp) : { units: 0, xp: 0, kills: 0, casualties: 0, maxRank: { name: '-' } };
      campCard.appendChild(el('h2', { text: 'Campagne — ' + ((rules.campaign && rules.campaign.name) || 'La Ruche de Cendre') }));
      campCard.appendChild(el('p', { className: 'small muted', text: 'Mission ' + Math.min(6, camp.missionIndex) + '/6 débloquée · Réquisition ' + (camp.requisition || 0) + ' · Pool: ' + sum.units + ' unités, ' + sum.xp + ' XP, ' + sum.kills + ' éliminations' }));
      var hive = camp.hive || { threatLevel: 0, adaptations: [] };
      var hiveTxt = 'Menace Ruche: ' + (hive.threatLevel || 0) + '/10' + ((hive.adaptations && hive.adaptations.length) ? ' · Adaptation: ' + hive.adaptations[hive.adaptations.length - 1] : '');
      if (hive.mutations && hive.mutations.length) hiveTxt += ' · Mutation: ' + hive.mutations.join('; ');
      if (hive.reinforcements && hive.reinforcements.length) hiveTxt += ' · Renforts: ' + hive.reinforcements.map(function (r) { return (r.count || 1) + '× ' + (r.datasheetId || '?'); }).join(', ');
      if (hive.learned && hive.learned.tyrKillsByDatasheet) {
        var topLearnedId = null, topLearnedN = 0;
        Object.keys(hive.learned.tyrKillsByDatasheet).forEach(function (lid) {
          var ln = Number(hive.learned.tyrKillsByDatasheet[lid]) || 0;
          if (ln > topLearnedN) { topLearnedN = ln; topLearnedId = lid; }
        });
        if (topLearnedId) {
          var topLearnedDs = getDatasheet(topLearnedId);
          hiveTxt += ' · Ruche a observé : ' + (topLearnedDs ? officialUnitName(topLearnedDs.name) : topLearnedId) + ' (×' + topLearnedN + ' destructions, prioritaire pour ses tirs)';
        }
      }
      campCard.appendChild(el('p', { className: 'small muted', text: hiveTxt }));
      var mList = el('div', { className: 'mission-list' });
      missions.forEach(function (m) {
        var idx = Number(m.index) || 1;
        var unlocked = C ? C.missionUnlocked(camp, idx) : idx === 1;
        var res = (camp.results || {})[m.id];
        var row = el('div', { className: 'mission-row' + (unlocked ? '' : ' locked') + (state.ui.selectedMissionId === m.id ? ' active' : '') });
        row.appendChild(el('span', { className: 'mission-num', text: String(idx) }));
        row.appendChild(el('span', { className: 'mission-name', text: 'Mission ' + idx + ' — ' + (m.shortName || m.name) }));
        if (res) row.appendChild(el('span', { className: 'mission-res ' + (res.outcome === 'win' ? 'win' : (res.outcome === 'loss' ? 'loss' : 'draw')), text: res.outcome === 'win' ? 'Victoire' : (res.outcome === 'loss' ? 'Défaite' : 'Égalité') }));
        else if (!unlocked) row.appendChild(el('span', { className: 'mission-res locked', text: 'Verrouillée' }));
        if (unlocked && !res) row.appendChild(btn('Jouer', { className: 'primary small-btn', onClick: function () { state.ui.selectedMissionId = m.id; state.screen = 'setup'; render(); } }));
        if (unlocked && res) row.appendChild(btn('Rejouer', { className: 'small-btn', onClick: function () { state.ui.selectedMissionId = m.id; state.screen = 'setup'; render(); } }));
        mList.appendChild(row);
      });
      campCard.appendChild(mList);
      campCard.appendChild(el('div', { className: 'row' }, [
        btn('Réinitialiser la campagne', { className: 'danger ghost', onClick: function () {
          if (window.confirm('Effacer la progression de campagne ?')) { resetCampaign(); render(); }
        } })
      ]));
    } else {
      campCard.appendChild(el('h2', { text: 'Campagne — La Ruche de Cendre' }));
      campCard.appendChild(el('p', { text: 'Six missions pour rejeter la Ruche du secteur de Cendre. Progression persistante : XP, rangs, blessures, réquisition. Une nouvelle liste est composée à chaque mission à partir de votre pool d\'unités.' }));
      var mList0 = el('div', { className: 'mission-list' });
      missionList().forEach(function (m) {
        var idx = Number(m.index) || 1;
        var row = el('div', { className: 'mission-row' + (idx === 1 ? '' : ' locked') });
        row.appendChild(el('span', { className: 'mission-num', text: String(idx) }));
        row.appendChild(el('span', { className: 'mission-name', text: 'Mission ' + idx + ' — ' + (m.shortName || m.name) }));
        if (idx !== 1) row.appendChild(el('span', { className: 'mission-res locked', text: 'Verrouillée' }));
        mList0.appendChild(row);
      });
      campCard.appendChild(mList0);
      campCard.appendChild(btn('Démarrer la campagne', { className: 'primary', onClick: function () {
        state.campaign = C ? C.newCampaign() : { version: 1, missionIndex: 1, requisition: 0, results: {}, pool: [] };
        saveCampaign();
        state.ui.selectedMissionId = 'm1';
        state.screen = 'setup';
        render();
      } }));
    }
    main.appendChild(campCard);

    // --- bataille libre ---
    var card = el('div', { className: 'card' });
    card.appendChild(el('h2', { text: 'Bataille libre' }));
    card.appendChild(el('p', { className: 'small muted', text: 'Partie hors campagne : choisissez la mission, la taille de table et composez les deux listes.' }));
    var actions = el('div', { className: 'row' });
    actions.appendChild(btn('Nouvelle bataille', { className: 'primary', onClick: function () { state.screen = 'setup'; render(); } }));
    var saved = loadSaved();
    if (saved && saved.missionId) {
      var canResume = isValidBattle(saved);
      actions.appendChild(btn(canResume ? 'Reprendre la bataille' : 'Sauvegarde incompatible', { className: '', disabled: !canResume, onClick: function () {
        if (!canResume) return;
        state.battle = migrateBattleSave(saved) || saved;
        state.screen = 'battle';
        if (!state.battle._rngState) state.battle._rngState = E.hashSeed(state.battle.seed || 'seed');
        render();
      } }));
      actions.appendChild(btn('Effacer la sauvegarde', { className: 'danger ghost', onClick: function () { var ok = pushBackup('before-clear', { battle: state.battle || saved, campaign: state.campaign }); if (!ok) { setSaveError('Effacement annulé: backup préalable impossible.'); render(); return; } safeRemoveItem(STORAGE_KEY); state.battle = null; state.ui.saveNotice='Sauvegarde effacée (backup créé).'; clearSaveError(); render(); } }));
    }
    card.appendChild(actions);

    var saveCard = el('div', { className: 'card' });
    saveCard.appendChild(el('h2', { text: 'Sauvegardes / transfert' }));
    saveCard.appendChild(el('p', { className: 'small muted', text: 'Export/import JSON local (bataille + campagne). Aucun envoi réseau. Un backup est créé avant import.' }));
    var saveActions = el('div', { className: 'row' });
    saveActions.appendChild(btn('Exporter JSON', { onClick: function () { downloadExport(); render(); } }));
    var fileInput = el('input', { type: 'file', accept: 'application/json,.json', className: 'input', style: 'max-width:260px;' });
    saveActions.appendChild(fileInput);
    saveActions.appendChild(btn('Importer JSON', { onClick: function () {
      var f = fileInput.files && fileInput.files[0];
      if (!f) { setSaveError('Choisissez un fichier JSON à importer.'); render(); return; }
      var reader = new FileReader();
      reader.onload = function (ev) { importSaveBundle(String(ev.target && ev.target.result || '')); render(); };
      reader.onerror = function () { setSaveError('Lecture du fichier impossible.'); render(); };
      reader.readAsText(f);
    } }));
    saveActions.appendChild(btn('Sauvegarder backup maintenant', { className: 'ghost', onClick: function () { var ok = pushBackup('manual', { battle: state.battle, campaign: state.campaign, ui: { manualDice: state.ui.manualDice, zoom: state.ui.zoom } }); state.ui.saveNotice = ok ? 'Backup local créé.' : ''; if (!ok && !state.ui.saveError) setSaveError('Backup impossible.'); render(); } }));
    saveCard.appendChild(saveActions);
    var backups = listBackups();
    if (backups.length) {
      var bList = el('div', { className: 'small muted', style: 'margin-top:8px;' });
      bList.appendChild(el('div', { text: 'Backups locaux (' + backups.length + ') :' }));
      backups.slice(0, 4).forEach(function (b, i) {
        var row = el('div', { className: 'row', style: 'margin-top:4px;' });
        row.appendChild(el('span', { text: (b.kind || 'backup') + ' — ' + (b.at || '') }));
        row.appendChild(btn('Restaurer', { className: 'small-btn', onClick: function () {
          try {
            var payload = b.payload || {};
            var mb = payload.battle ? migrateBattleSave(payload.battle) : null;
            var mc = payload.campaign ? migrateCampaignSave(payload.campaign) : null;
            if (payload.battle && !mb) { setSaveError('Backup bataille invalide.'); render(); return; }
            if (payload.campaign && !mc) { setSaveError('Backup campagne invalide.'); render(); return; }
            if (!mb && !mc) { setSaveError('Backup vide ou incompatible.'); render(); return; }
            var prevBattle = state.battle ? cloneData(state.battle) : null;
            var prevCampaign = state.campaign ? cloneData(state.campaign) : null;
            if (mb) { state.battle = mb; var rsb = writeJsonKey(STORAGE_KEY, mb); if (!rsb.ok) { state.battle = prevBattle; if (prevBattle) writeJsonKey(STORAGE_KEY, prevBattle); else safeRemoveItem(STORAGE_KEY); setSaveError('Restauration bataille échouée: ' + (rsb.error || 'écriture impossible')); render(); return; } }
            if (mc) { state.campaign = mc; var rsc = writeJsonKey(CAMPAIGN_KEY, mc); if (!rsc.ok) { state.campaign = prevCampaign; if (prevCampaign) writeJsonKey(CAMPAIGN_KEY, prevCampaign); else safeRemoveItem(CAMPAIGN_KEY); if (mb) { state.battle = prevBattle; if (prevBattle) writeJsonKey(STORAGE_KEY, prevBattle); else safeRemoveItem(STORAGE_KEY); } setSaveError('Restauration campagne échouée: ' + (rsc.error || 'écriture impossible')); render(); return; } }
            state.ui.saveNotice = 'Backup restauré.';
            clearSaveError();
            render();
          } catch (e) { setSaveError('Restauration impossible: ' + ((e && e.message) || e)); render(); }
        } }));
        bList.appendChild(row);
      });
      saveCard.appendChild(bList);
    }
    if (state.ui.saveError) saveCard.appendChild(el('div', { className: 'error', text: 'Erreur sauvegarde : ' + state.ui.saveError }));
    if (state.ui.saveNotice) saveCard.appendChild(el('div', { className: 'small muted', text: state.ui.saveNotice }));
    main.appendChild(card);
    main.appendChild(saveCard);

    var info = el('div', { className: 'card' });
    info.appendChild(el('h2', { text: 'Règles & contenu' }));
    var ul = el('ul', { className: 'list' });
    [
      'Règles officielles 11e (Wahapedia) : engagement 2", battle-shock 2D6 vs Cd, cohérence 2"/9", ligne de vue 1 mm, Benefit of Cover.',
      'Dés du joueur manuels (touche, blessure, sauvegarde, avance, charge, battleshock). Sauvegardes et IA tyranides automatiques.',
      'Terrain généré automatiquement selon la mission, ajustable, avec plan de table imprimable en pouces.',
      'IA tyranide par unité (Essaim, Tir, Synapse, Monstre, Ailé, Spore, Embuscade, Appui) avec contournement des obstacles.',
      'Zoom / déplacement de la table (pince à deux doigts, boutons, glisser le fond), glisser-déposer avec distance en temps réel et annulation unité par unité.',
      'Builder de liste : détachements multiples, améliorations, stratagèmes, options d\'armes, budget de points réglable.'
    ].forEach(function (t) { ul.appendChild(el('li', { text: t })); });
    info.appendChild(ul);
    if (state.ui.helpOpen) main.appendChild(info);
  }


  /* ---------- setup / builder ---------- */

  function renderSetup(main) {
    var missionId = state.ui.selectedMissionId || 'm1';
    var mission = getMission(missionId);
    main.appendChild(el('h1', { text: 'Builder de liste' }));
    main.appendChild(el('p', { className: 'small muted', text: 'Structure inspirée d\'IRONBUILT : détachement(s), amélioration(s), stratagèmes, unités. Données Wahapedia (wh40k11ed) pour les Flame Bearers, les Tyranides et les Imperial Knights.' }));

    // --- mission ---
    var missionCard = el('div', { className: 'card' });
    missionCard.appendChild(el('h2', { text: 'Mission' }));
    var mSel = el('select', { className: 'input', id: 'mission-sel' });
    missionList().forEach(function (m) {
      var idx = Number(m.index) || 1;
      var unlocked = !state.campaign || !C || C.missionUnlocked(state.campaign, idx);
      mSel.appendChild(el('option', { value: m.id, text: (unlocked ? '' : '🔒 ') + (m.name || m.id) + (m.pointsBudget ? ' — ' + m.pointsBudget + ' pts' : ''), disabled: !unlocked }));
    });
    mSel.value = missionId;
    mSel.addEventListener('change', function () { state.ui.selectedMissionId = mSel.value; render(); });
    missionCard.appendChild(field('Mission', mSel));
    if (mission) {
      missionCard.appendChild(el('p', { className: 'small', text: mission.briefing }));
      if (mission.missionRule) missionCard.appendChild(el('p', { className: 'small muted', text: 'Règle de mission : ' + mission.missionRule }));
      missionCard.appendChild(el('p', { className: 'small muted', text: 'Objectifs: ' + (mission.objectives || []).map(function (o) { return o.name; }).join(' · ') }));
      missionCard.appendChild(el('p', { className: 'small muted', text: 'Victoire — ' + (mission.victory ? mission.victory.primary : '') + ' ' + (mission.victory ? mission.victory.end : '') }));
    }
    main.appendChild(missionCard);

    var wrap = el('div', { className: 'builder-grid' });

    // SM side
    var smCard = el('div', { className: 'card' });
    smCard.appendChild(el('h2', { text: 'Flame Bearers (SM / Imperial Knights)' }));
    smCard.appendChild(buildDetachmentPicker('SM'));
    smCard.appendChild(buildRosterPicker('SM'));
    wrap.appendChild(smCard);

    // TYR side
    var tyrCard = el('div', { className: 'card' });
    tyrCard.appendChild(el('h2', { text: 'Ruche Tyranide (IA)' }));
    tyrCard.appendChild(el('p', { className: 'small muted', text: "Les Tyranides sont pilotés par l'IA : aucun détachement à sélectionner. Choisissez leurs unités." }));
    tyrCard.appendChild(buildRosterPicker('TYR'));
    wrap.appendChild(tyrCard);

    main.appendChild(wrap);

    var config = el('div', { className: 'card' });
    config.appendChild(el('h2', { text: 'Configuration de bataille' }));

    // table size
    var sizeRow = el('div', { className: 'field' });
    sizeRow.appendChild(el('label', { className: 'field-label', text: 'Taille de table' }));
    var sizeSel = el('select', { className: 'input', id: 'table-size-sel' });
    var allowedSizes = (mission && mission.table && mission.table.sizes) || ['30x22', '44x30', '60x44'];
    T.TABLE_SIZES.forEach(function (s) {
      sizeSel.appendChild(el('option', { value: s.id, text: s.label, disabled: allowedSizes.indexOf(s.id) === -1 }));
    });
    var defaultSize = (mission && mission.table && mission.table.default) || '44x30';
    sizeSel.value = allowedSizes.indexOf(state.ui.tableSize) !== -1 ? state.ui.tableSize : defaultSize;
    state.ui.tableSize = sizeSel.value;
    sizeSel.addEventListener('change', function () { state.ui.tableSize = sizeSel.value; });
    sizeRow.appendChild(sizeSel);
    config.appendChild(sizeRow);

    // terrain seed
    var terrRow = el('div', { className: 'field' });
    terrRow.appendChild(el('label', { className: 'field-label', text: 'Seed de terrain (optionnel — même seed = même table)' }));
    var terrInput = el('input', { type: 'text', className: 'input', id: 'terrain-seed-input', value: state.ui.terrainSeed || (missionId + '-' + state.ui.tableSize) });
    terrRow.appendChild(terrInput);
    config.appendChild(terrRow);

    // budget
    var budgetRow = el('div', { className: 'field' });
    budgetRow.appendChild(el('label', { className: 'field-label', text: 'Budget de points (Flame Bearers)' }));
    var budgetSel = el('select', { className: 'input', id: 'budget-sel' });
    [500, 750, 1000, 1250, 1500, 2000].forEach(function (v) {
      budgetSel.appendChild(el('option', { value: String(v), text: v + ' pts' }));
    });
    var missionBudget = (mission && mission.pointsBudget) || 1000;
    budgetSel.value = String(missionBudget);
    state.ui.budget = missionBudget;
    budgetSel.addEventListener('change', function () {
      state.ui.budget = parseInt(budgetSel.value, 10) || 1000;
      if (window.refreshDetachmentSummaries) window.refreshDetachmentSummaries();
      if (window.__ffhmRosterRender) Object.keys(window.__ffhmRosterRender).forEach(function (k) { window.__ffhmRosterRender[k](); });
      refreshPoints();
    });
    budgetRow.appendChild(budgetSel);
    config.appendChild(budgetRow);

    // who starts
    var firstRow = el('div', { className: 'field' });
    firstRow.appendChild(el('label', { className: 'field-label', text: 'Qui commence ?' }));
    var firstSel = el('select', { className: 'input', id: 'first-turn-sel' });
    firstSel.appendChild(el('option', { value: 'SM', text: 'Flame Bearers (moi)' }));
    firstSel.appendChild(el('option', { value: 'TYR', text: 'Tyranides (adversaire)' }));
    firstRow.appendChild(firstSel);
    config.appendChild(firstRow);

    // difficulty
    var diffRow = el('div', { className: 'field' });
    diffRow.appendChild(el('label', { className: 'field-label', text: 'Difficulté IA Tyranide (n’affecte jamais les dés)' }));
    var diffSel = el('select', { className: 'input', id: 'difficulty-sel' });
    [['easy','Facile'],['normal','Standard'],['hard','Difficile'],['implacable','Ruche implacable']].forEach(function (o) {
      var opt = el('option', { value: o[0], text: o[1] });
      if ((state.ui.difficulty || 'normal') === o[0]) opt.selected = true;
      diffSel.appendChild(opt);
    });
    diffSel.addEventListener('change', function () { state.ui.difficulty = diffSel.value; saveUi(); });
    diffRow.appendChild(diffSel);
    config.appendChild(diffRow);

    // seed
    var seedRow = el('div', { className: 'field' });
    seedRow.appendChild(el('label', { className: 'field-label', text: 'Seed de dés (optionnel)' }));
    var seedInput = el('input', { type: 'text', className: 'input', id: 'seed-input', value: 'ruche-' + Math.floor(Math.random() * 1000) });
    seedRow.appendChild(seedInput);
    config.appendChild(seedRow);

    var pointsLine = el('div', { className: 'small muted', text: '' });
    function refreshPoints() {
      var smIds = collectChecked('sm-roster');
      var tyrIds = collectChecked('tyr-roster');
      var smState = (window.__ffhmPickerState && window.__ffhmPickerState.SM) ? window.__ffhmPickerState.SM() : {};
      var tyrState = (window.__ffhmPickerState && window.__ffhmPickerState.TYR) ? window.__ffhmPickerState.TYR() : {};
      function pts(ids, st, side) {
        var specs = pickerSpecsFor(side);
        if (specs && specs.length === ids.length) {
          return specs.reduce(function (sum, sp) {
            var d = getDatasheet(sp.datasheetId); if (!d) return sum;
            var c = costFor(d, { costIndex: sp.costIndex || 0 });
            var enhCost = enhancementCostFor(side, st[sp.datasheetId] || {}, sp.enhancementId || '');
            return sum + (Number(c.cost) || 0) + enhCost;
          }, 0);
        }
        return ids.reduce(function (sum, id) {
          var d = getDatasheet(id); if (!d) return sum;
          var sel = st[id] || {};
          var c = costFor(d, sel);
          var enhCost = enhancementCostFor(side, sel, sel.enhancementId);
          return sum + (Number(c.cost)||0) + enhCost;
        }, 0);
      }
      var smPts = pts(smIds, smState, 'SM');
      var tyrPts = pts(tyrIds, tyrState, 'TYR');
      var budget = state.ui.budget || missionBudget;
      pointsLine.textContent = 'Total SM: ' + smPts + ' / ' + budget + ' pts | Tyranides: ' + tyrPts + ' pts' + (smPts > budget ? ' — dépassement du budget !' : '');
      pointsLine.className = 'small ' + (smPts > budget ? 'error' : 'muted');
    }
    window.refreshSetupPoints = refreshPoints;
    config.appendChild(pointsLine);
    if (state.campaign && state.campaign.hive && state.campaign.hive.learned && state.campaign.hive.learned.tyrKillsByDatasheet) {
      var learnedTopId = null, learnedTopN = 0;
      Object.keys(state.campaign.hive.learned.tyrKillsByDatasheet).forEach(function (lid) {
        var ln2 = Number(state.campaign.hive.learned.tyrKillsByDatasheet[lid]) || 0;
        if (ln2 > learnedTopN) { learnedTopN = ln2; learnedTopId = lid; }
      });
      if (learnedTopId) {
        var learnedDs = getDatasheet(learnedTopId);
        config.appendChild(el('div', { className: 'small muted', text: 'Intelligence de la Ruche : elle a observé ' + (learnedDs ? officialUnitName(learnedDs.name) : learnedTopId) + ' (×' + learnedTopN + ' destructions) — ses priorités de tir s\'en souviendront (jamais les dés).' }));
      }
    }
    setTimeout(function () {
      if (window.refreshDetachmentSummaries) window.refreshDetachmentSummaries();
      refreshPoints();
    }, 0);

    var err = el('div', { className: 'error', text: '' });
    config.appendChild(err);

    var actions = el('div', { className: 'row' });
    actions.appendChild(btn('Lancer la bataille (déploiement)', { className: 'primary', onClick: function () {
      var smIds = collectChecked('sm-roster');
      var tyrIds = collectChecked('tyr-roster');
      if (smIds.length < 1) { err.textContent = 'Choisir au moins une unité Flame Bearers.'; return; }
      if (tyrIds.length < 1) { err.textContent = 'Choisir au moins une unité Tyranides.'; return; }
      var smState = (window.__ffhmPickerState && window.__ffhmPickerState.SM) ? window.__ffhmPickerState.SM() : {};
      var smSpecs = pickerSpecsFor('SM');
      var tyrSpecs = pickerSpecsFor('TYR');
      function armyPoints(ids, specs, st, side) {
        if (specs && specs.length === ids.length) {
          return specs.reduce(function (sum, sp) {
            var d = getDatasheet(sp.datasheetId); if (!d) return sum;
            var c = costFor(d, { costIndex: sp.costIndex || 0 });
            return sum + (Number(c.cost) || 0) + enhancementCostFor(side, st[sp.datasheetId] || {}, sp.enhancementId || '');
          }, 0);
        }
        return ids.reduce(function (sum, id) {
          var d = getDatasheet(id); if (!d) return sum;
          var sel = st[id] || {};
          var c = costFor(d, sel);
          return sum + (Number(c.cost) || 0) + enhancementCostFor(side, sel, sel.enhancementId);
        }, 0);
      }
      var smPts = armyPoints(smIds, smSpecs, smState, 'SM');
      var budgetSelNode = document.getElementById('budget-sel');
      var budget = parseInt(budgetSelNode ? budgetSelNode.value : (state.ui.budget || missionBudget), 10) || state.ui.budget || missionBudget;
      state.ui.budget = budget;
      if (smPts > budget) { err.textContent = 'Liste Flame Bearers à ' + smPts + ' pts, budget dépassé (' + budget + ' pts).'; return; }
      var rsvInfo = (window.__ffhmReserveInfo && window.__ffhmReserveInfo.SM) ? window.__ffhmReserveInfo.SM() : null;
      if (rsvInfo && rsvInfo.over) {
        err.textContent = 'Réserves initiales : ' + rsvInfo.reserved + ' pts pour une limite de ' + rsvInfo.limit + ' pts (50 % de l\'armée). Réduisez la réserve.';
        return;
      }
      var smDetIds = (window.__ffhmDets && window.__ffhmDets.SM) ? window.__ffhmDets.SM() : [];
      // Tyranides : pas de détachement sélectionné par le joueur (IA autonome).
      var armyRuleErrors = [];
      [detachmentSelectionError('SM', smDetIds),
       enhancementSelectionError('SM', selectedEnhancementCount('SM')),
       copiesLimitError('SM', smIds),
       copiesLimitError('TYR', tyrIds)].forEach(function (msg) {
        if (msg) armyRuleErrors.push(msg);
      });
      if (armyRuleErrors.length) { err.textContent = armyRuleErrors.join(' '); return; }
      var mid = state.ui.selectedMissionId || 'm1';
      var mObj = getMission(mid);
      var leaderAttachments = [];
      if (smSpecs) {
        smSpecs.forEach(function (sp) {
          if (sp && sp.leaderAttachedTo) {
            leaderAttachments.push({
              leaderId: sp.datasheetId, leaderOccurrence: sp.occurrence,
              attachedId: sp.leaderAttachedTo.datasheetId, attachedOccurrence: sp.leaderAttachedTo.occurrence
            });
          }
        });
      } else {
        Object.keys(smState).forEach(function (leaderId) {
          var pick = smState[leaderId] || {};
          if (smIds.indexOf(leaderId) !== -1 && pick.on && pick.leaderAttachedTo && smIds.indexOf(pick.leaderAttachedTo) !== -1) {
            leaderAttachments.push({ leaderId: leaderId, leaderOccurrence: 0, attachedId: pick.leaderAttachedTo, attachedOccurrence: 0 });
          }
        });
      }
      state.battle = newBattle({
        missionId: mid, smIds: smIds, tyrIds: tyrIds, smSpecs: smSpecs, tyrSpecs: tyrSpecs, leaderAttachments: leaderAttachments,
        seed: seedInput.value || 'seed',
        difficulty: state.ui.difficulty || 'normal',
        terrainSeed: terrInput.value || (mid + '-' + state.ui.tableSize),
        tableSize: sizeSel.value,
        firstTurn: firstSel.value,
        campaignMission: !!state.campaign && !!(mObj && Number(mObj.index)),
        missionIndex: mObj ? Number(mObj.index) : 1,
        missionName: mObj ? mObj.name : mid,
        budget: budget,
        smDetachmentId: smDetIds[0] || undefined,
        smDetachmentIds: smDetIds.length ? smDetIds : undefined
        // Tyranides: no player detachment (AI-controlled)
      });
      // apply per-instance names, enhancements and cost options
      applyPickerStateToBattle(state.battle, 'SM', smSpecs);
      applyPickerStateToBattle(state.battle, 'TYR', tyrSpecs);
      if (state.campaign && C) {
        var _poolSeen = {};
        smIds.forEach(function (id) {
          var n = (_poolSeen[id] = (_poolSeen[id] || 0) + 1);
          var matches = (state.campaign.pool || []).filter(function (e) { return e.datasheetId === id; });
          if (matches.length >= n) return; // instance existante réutilisée
          C.ensureEntry(state.campaign, id, (getDatasheet(id) || {}).name || id, 'unit-' + id + '#' + (matches.length + 1));
        });
        saveCampaign();
      }
      state.screen = 'battle';
      save(); render();
    } }));
    actions.appendChild(btn('Annuler', { className: 'ghost', onClick: function () { state.screen = 'home'; render(); } }));
    config.appendChild(actions);
    main.appendChild(config);
  }

  function detachmentDp(d) {
    var n = Number(d && d.dp);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }
  function hasDetachmentDp(d) { return Number.isFinite(Number(d && d.dp)) && Number(d.dp) > 0; }
  function isDarkAngelsDetachment(d) {
    if (!d) return false;
    if (d.faction === 'DA') return true;
    var id = String(d.id || '');
    if (id === '000000835' || id === '000001059') return true; // Inner Circle Task Force / Wrath of the Rock
    var name = String(d.name || '').toLowerCase();
    return name.indexOf('dark angel') !== -1 || name.indexOf('inner circle') !== -1 || name.indexOf('wrath of the rock') !== -1 || name.indexOf('company of hunters') !== -1 || name.indexOf('unforgiven') !== -1;
  }
  function battleSizeForPoints(pointsTotal) {
    var total = Number(pointsTotal) || 1000;
    if (total > 1000) {
      return { id: 'strike-force', name: 'Strike Force', pointsTotal: 2000, detachmentPoints: 3, enhancementLimit: 4, unitLimit: 3 };
    }
    return { id: 'incursion', name: 'Incursion', pointsTotal: 1000, detachmentPoints: 2, enhancementLimit: 2, unitLimit: 2 };
  }
  function currentPointsTotal() {
    var mid = state.ui.selectedMissionId || 'm1';
    var mission = getMission(mid);
    var fallback = Number((mission && mission.pointsBudget)) || 1000;
    var node = null;
    try { node = document.getElementById('budget-sel'); } catch (e) {}
    var fromNode = node ? Number(node.value) : NaN;
    if (Number.isFinite(fromNode) && fromNode > 0) return fromNode;
    return Number(state.ui.budget) || fallback;
  }
  function currentBattleSize() { return battleSizeForPoints(currentPointsTotal()); }
  function detachmentPointsUsed(side, ids) {
    return (ids || []).reduce(function (sum, id) {
      var det = getDetachment(id); if (!det) return sum;
      return sum + detachmentDp(det);
    }, 0);
  }
  function detachmentSelectionValid(side, ids) {
    var list = ids || [];
    var used = detachmentPointsUsed(side, list);
    var size = currentBattleSize();
    if (used <= size.detachmentPoints) return true;
    // 11e Incursion exception: one 3 DP detachment may be taken alone.
    if (size.id === 'incursion' && list.length === 1 && detachmentPointsUsed(side, list) === 3) return true;
    return false;
  }
  function detachmentSelectionError(side, ids) {
    var list = ids || [];
    var size = currentBattleSize();
    var used = detachmentPointsUsed(side, list);
    if (detachmentSelectionValid(side, list)) return '';
    var sideName = side === 'SM' ? 'Flame Bearers' : (side === 'TYR' ? 'Tyranides' : String(side));
    var maxText = size.id === 'incursion' ? '2 DP (ou un seul détachement à 3 DP)' : size.detachmentPoints + ' DP';
    return sideName + ' : ' + used + ' DP sélectionnés, maximum ' + maxText + '.';
  }
  function detachmentDpLimit() { return currentBattleSize().detachmentPoints; }
  function sumDetachmentDp(list) { return (list || []).reduce(function (sum, d) { return sum + (hasDetachmentDp(d) ? Number(d.dp) : 0); }, 0); }
  function detachmentDpBudgetLabel(active, used) {
    var limit = detachmentDpLimit();
    var names = (active || []).map(function (d) { return d.name; }).join(' + ');
    return 'DP : ' + used + ' / ' + limit + (names ? ' (' + names + ')' : '');
  }
  function formatDetachmentDp(d) { return hasDetachmentDp(d) ? (Number(d.dp) + ' DP') : 'DP ?'; }
  function enhancementBudgetLabel() { return 'Améliorations : ' + selectedEnhancementCount('SM') + ' / ' + enhancementLimit() + ' (Flame Bearers)'; }
  function enhancementLimit() { return currentBattleSize().enhancementLimit; }
  function pickerSpecsFor(side) {
    return (window.__ffhmInstanceSpecs && typeof window.__ffhmInstanceSpecs[side] === 'function') ? window.__ffhmInstanceSpecs[side]() : null;
  }
  function selectedEnhancementCount(side) {
    var specs = pickerSpecsFor(side);
    if (specs) return specs.reduce(function (n, sp) { return n + (sp && sp.enhancementId ? 1 : 0); }, 0);
    var st = (window.__ffhmPickerState && window.__ffhmPickerState[side]) ? window.__ffhmPickerState[side]() : {};
    var checked = (window.__ffhmPickers && window.__ffhmPickers[side]) ? window.__ffhmPickers[side]() : [];
    return checked.reduce(function (n, id) { return n + (st[id] && st[id].enhancementId ? 1 : 0); }, 0);
  }
  function copiesLimitError(side, ids) {
    var size = currentBattleSize();
    var limit = size && size.unitLimit ? Number(size.unitLimit) : 6;
    var counts = {};
    (ids || []).forEach(function (id) { counts[id] = (counts[id] || 0) + 1; });
    var sideName = side === 'SM' ? 'Flame Bearers' : 'Tyranides';
    var errors = [];
    Object.keys(counts).forEach(function (id) {
      var ds = getDatasheet(id);
      var name = ds ? officialUnitName(ds.name) : id;
      if (ds && isEpicHeroUnit(ds) && counts[id] > 1) {
        errors.push(sideName + ' : « ' + name + ' » est un Epic Hero (1 exemplaire maximum).');
      } else if (counts[id] > limit) {
        errors.push(sideName + ' : « ' + name + ' » ×' + counts[id] + ', maximum ' + limit + ' exemplaires (' + (size ? size.name : 'taille de bataille') + ').');
      }
    });
    return errors.join(' ');
  }
  function enhancementSelectionError(side, count) {
    var limit = enhancementLimit();
    if (Number(count) <= limit) return '';
    return (side === 'SM' ? 'Flame Bearers' : side === 'TYR' ? 'Tyranides' : side) + ' : ' + count + ' améliorations, maximum ' + limit + '.';
  }

  function buildDetachmentPicker(side) {
    // Tyranides: AI-controlled, no player detachment selection.
    if (side !== 'SM') {
      var none = el('div', { className: 'subcard' });
      none.appendChild(el('p', { className: 'small muted', text: "Les Tyranides sont pilotés par l'IA : aucun détachement à sélectionner. Choisissez leurs unités." }));
      return none;
    }
    var box = el('div', { className: 'subcard' });
    box.appendChild(el('div', { className: 'field-label', text: 'Détachements (DP 11e)' }));
    box.appendChild(el('div', { className: 'small muted', text: 'Les améliorations se choisissent directement sur les unités éligibles.' }));
    var list = el('div', { className: 'detachment-list' });
    box.appendChild(list);
    var summary = el('div', { className: 'small muted detachment-summary', text: '' });
    box.appendChild(summary);
    // Seuls les détachements Space Marines / Dark Angels sont utiles.
    var dets = (rules.detachments || []).filter(function (d) {
      return d.faction === 'SM' || d.faction === 'DA';
    });
    var selected = {};
    var initial = dets.find(function (d) { return d.id === '000000750'; }) || dets.find(function (d) { return hasDetachmentDp(d); }) || dets[0];
    if (initial) selected[initial.id] = true;

    function pickedIds() { return dets.filter(function (d) { return selected[d.id]; }).map(function (d) { return d.id; }); }
    function pickedDets() { return dets.filter(function (d) { return selected[d.id]; }); }

    var defs = (rules.detachmentDefs && rules.detachmentDefs.byId) || {};
    var details = el('div', { className: 'detachment-details' });

    function renderDetails() {
      clear(details);
      var picked = pickedDets();
      if (!picked.length) {
        details.appendChild(el('div', { className: 'small muted', text: 'Sélectionne au moins un détachement.' }));
        return;
      }
      picked.forEach(function (det) {
        var card = el('details', { className: 'detachment-card' });
        card.open = picked.length === 1;
        var sum = el('summary', { className: 'detachment-card-summary' });
        sum.appendChild(el('span', { className: 'detachment-card-name', text: det.name }));
        sum.appendChild(el('span', { className: 'small muted', text: formatDetachmentDp(det) }));
        card.appendChild(sum);
        var body = el('div', { className: 'detachment-card-body' });
        var def = defs[det.id];
        var legend = (def && def.legend) || det.legend || '';
        var ruleText = (def && def.rule) || det.detachmentRule || det.rule || '';
        var restrictions = (def && def.restrictions) || det.restrictions || '';
        if (legend) body.appendChild(el('p', { className: 'small muted', text: legend }));
        if (ruleText) body.appendChild(el('p', { className: 'small', text: ruleText }));
        if (restrictions) body.appendChild(el('p', { className: 'small muted', text: 'Restrictions : ' + restrictions }));

        var enh = (det.enhancements || []);
        if (enh.length) {
          body.appendChild(el('div', { className: 'field-label', text: 'Améliorations (choisies sur les unités)' }));
          var enhList = el('ul', { className: 'small enh-list' });
          enh.forEach(function (e) {
            enhList.appendChild(el('li', { text: e.name + ' (+' + enhancementPoints(e) + ' pts)' + ((e.effect || e.description) ? ' — ' + (e.effect || e.description) : '') }));
          });
          body.appendChild(enhList);
        }

        var strats = (det.stratagems || []);
        if (strats.length) {
          body.appendChild(el('div', { className: 'field-label', text: 'Stratagèmes (' + strats.length + ')' }));
          var sg = el('div', { className: 'stratagem-groups' });
          var byType = {};
          strats.forEach(function (s) { var t = s.type || 'Stratagème'; (byType[t] = byType[t] || []).push(s); });
          Object.keys(byType).forEach(function (type) {
            var group = el('details', { className: 'stratagem-group' });
            group.appendChild(el('summary', { className: 'stratagem-group-summary', text: type + ' (' + byType[type].length + ')' }));
            var ul = el('ul', { className: 'small stratagem-list' });
            byType[type].forEach(function (s) {
              var li = el('li', { className: 'stratagem-item' });
              li.appendChild(el('div', { className: 'stratagem-name', text: s.name + (s.cp ? ' (' + s.cp + ' CP)' : '') }));
              if (s.when) li.appendChild(el('div', { className: 'muted', text: 'Quand : ' + s.when }));
              if (s.target) li.appendChild(el('div', { className: 'muted', text: 'Cible : ' + s.target }));
              if (s.effect) li.appendChild(el('div', { text: s.effect }));
              ul.appendChild(li);
            });
            group.appendChild(ul);
            sg.appendChild(group);
          });
          body.appendChild(sg);
        }
        card.appendChild(body);
        details.appendChild(card);
      });
    }

    function renderList() {
      clear(list);
      var limit = detachmentDpLimit();
      var active = pickedDets();
      var used = sumDetachmentDp(active);
      var budget = detachmentDpBudgetLabel(active, used);
      var hasUncosted = active.some(function (d) { return !hasDetachmentDp(d); });
      var err = detachmentSelectionError(side, pickedIds());
      var enhanceErr = enhancementSelectionError(side, selectedEnhancementCount(side));
      var warning = !err && !enhanceErr && !hasUncosted && used < limit
        ? 'Tu peux encore ajouter ' + (limit - used) + ' DP.'
        : (hasUncosted ? 'Coût DP inconnu pour un détachement sélectionné (source Wahapedia sans DP) : vérification auto impossible.' : '');
      summary.textContent = budget + ' · ' + enhancementBudgetLabel() + (err ? ' — ' + err : (enhanceErr ? ' — ' + enhanceErr : (warning ? ' — ' + warning : '')));
      summary.className = 'small detachment-summary ' + ((err || enhanceErr) ? 'error' : (warning ? 'muted' : 'muted'));

      // Dark Angels group (optionnel, faction DA ou détachements DA publiés côté SM)
      function isDarkAngelsDetachment(d) {
        if (!d) return false;
        if (d.faction === 'DA') return true;
        var name = String(d.name || '').toLowerCase();
        return d.id === '000000835' || d.id === '000001059' || name.indexOf('inner circle task force') !== -1 || name.indexOf('wrath of the rock') !== -1;
      }
      var daDets = dets.filter(isDarkAngelsDetachment);
      if (daDets.length) {
        var daGroup = el('details', { className: 'detachment-faction-group faction-dark-angels' });
        daGroup.open = daDets.some(function (d) { return selected[d.id]; });
        daGroup.appendChild(el('summary', { className: 'detachment-faction-summary', text: 'Dark Angels (optionnel)' }));
        var daList = el('div', { className: 'detachment-faction-list' });
        daDets.forEach(function (d) {
          var row = el('label', { className: 'choice detachment-choice' });
          var cb = el('input', { type: 'checkbox' });
          cb.checked = !!selected[d.id];
          cb.addEventListener('change', function () { selected[d.id] = cb.checked; renderList(); renderDetails(); if (window.__ffhmRosterRender && window.__ffhmRosterRender[side]) window.__ffhmRosterRender[side](); if (window.refreshSetupPoints) window.refreshSetupPoints(); });
          row.appendChild(cb);
          row.appendChild(el('span', { className: 'label', text: d.name + ' (' + formatDetachmentDp(d) + ')' }));
          daList.appendChild(row);
        });
        daGroup.appendChild(daList);
        list.appendChild(daGroup);
      }

      // Space Marines group
      var smDets = dets.filter(function (d) { return !isDarkAngelsDetachment(d); });
      var smGroup = el('details', { className: 'detachment-faction-group faction-space-marines' });
      smGroup.open = true;
      smGroup.appendChild(el('summary', { className: 'detachment-faction-summary', text: 'Space Marines' }));
      var smList = el('div', { className: 'detachment-faction-list' });
      smDets.forEach(function (d) {
        var row = el('label', { className: 'choice detachment-choice' });
        var cb = el('input', { type: 'checkbox' });
        cb.checked = !!selected[d.id];
        cb.addEventListener('change', function () { selected[d.id] = cb.checked; renderList(); renderDetails(); if (window.__ffhmRosterRender && window.__ffhmRosterRender[side]) window.__ffhmRosterRender[side](); if (window.refreshSetupPoints) window.refreshSetupPoints(); });
        row.appendChild(cb);
        row.appendChild(el('span', { className: 'label', text: d.name + ' (' + formatDetachmentDp(d) + ')' }));
        smList.appendChild(row);
      });
      smGroup.appendChild(smList);
      list.appendChild(smGroup);

      window.__ffhmDets = window.__ffhmDets || {};
      window.__ffhmDets[side] = pickedIds;
      window.refreshDetachmentSummaries = function () { renderList(); };
      renderDetails();
    }
    // per-unit enhancement summary (expected by DOM tests / UI)
    var enhSummary = el('div', { className: 'small muted enhancement-summary', text: '' });
    function refreshEnhSummary() {
      var count = selectedEnhancementCount(side);
      var limit = enhancementLimit();
      enhSummary.textContent = 'Améliorations sélectionnées sur les unités : ' + count + ' / ' + limit + '.';
      enhSummary.className = 'small enhancement-summary ' + (count > limit ? 'error' : 'muted');
    }
    window.refreshEnhancementSummary = window.refreshEnhancementSummary || {};
    window.refreshEnhancementSummary[side] = refreshEnhSummary;
    var _renderList = renderList;
    renderList = function () { _renderList(); refreshEnhSummary(); };
    renderList();
    box.appendChild(enhSummary);
    return box;
  }

  function buildRosterPicker(side) {
    var box = el('div', { className: 'subcard' });
    box.appendChild(el('div', { className: 'field-label', text: side === 'SM' ? 'Unités (budget de points)' : 'Unités Tyranides' }));
    var filter = el('input', { type: 'text', className: 'input', placeholder: 'Filtrer par nom…' });
    box.appendChild(filter);
    var reserveGauge = el('div', { className: 'small muted reserve-gauge', text: '' });
    box.appendChild(reserveGauge);
    var list = el('div', {});
    box.appendChild(list);
    // SM : Space Marines + seul Knight Errant (Imperial Knights) ; aucun autre Imperial Knights.
    var sheets = (rules.datasheets || []).filter(function (d) {
      if (side !== 'SM') return d.faction === side;
      if (d.id === '000000241') return false; // proxy SM Knights Errant retiré
      if (d.faction === 'SM') return true;
      if (d.faction === 'QI') return isKnightErrantUnit(d); // seul Imperial Knight conservé
      return false;
    });
    var selected = {};
    // defaults
    var smDefSet = false;
    sheets.forEach(function (ds) {
      var defSm = !smDefSet && /intercessors? d'assaut|assault intercessor/i.test(ds.name);
      var defTyr = /^hormagaunts$/i.test(ds.name) || /^termagants$/i.test(ds.name);
      if ((side === 'SM' && defSm) || (side === 'TYR' && defTyr)) { selected[ds.id] = { on:true, count:1, costIndex:0, enhancementId:'', optionNotes:'' }; if (defSm) smDefSet = true; }
    });
    function maxCopiesFor(ds){
      if(ds && isEpicHeroUnit(ds)) return 1;
      var lim = 6;
      try { var sz = currentBattleSize(); if(sz && sz.unitLimit) lim = Number(sz.unitLimit); } catch (e) { /* budget non encore monté : repli 6 */ }
      if(!isFinite(lim) || lim < 1) lim = 6;
      return Math.max(1, Math.min(6, lim));
    }
    function clampCountForDs(ds, v){
      var n = parseInt(v, 10);
      if(!isFinite(n) || n < 1) n = 1;
      return Math.min(maxCopiesFor(ds), n);
    }
    function clampCountForId(id, v){ return clampCountForDs(getDatasheet(id), v); }
    function padArrays(sel, id){
      var cnt = clampCountForId(id, sel.count || 1);
      sel.count = cnt;
      ['customNames','enhancementIds','attachList'].forEach(function (k) {
        if(!Array.isArray(sel[k])) sel[k] = [];
        while(sel[k].length < cnt) sel[k].push('');
        if(sel[k].length > cnt) sel[k].length = cnt;
      });
      if (!Array.isArray(sel.reserveFlags)) sel.reserveFlags = [];
      while (sel.reserveFlags.length < cnt) sel.reserveFlags.push(false);
      if (sel.reserveFlags.length > cnt) sel.reserveFlags.length = cnt;
    }
    function parseAttachKey(key){
      if(!key) return null;
      var s = String(key);
      var hashAt = s.lastIndexOf('#');
      if(hashAt > 0) {
        var occ = parseInt(s.slice(hashAt + 1), 10);
        if(isFinite(occ)) return { datasheetId: s.slice(0, hashAt), occurrence: occ };
      }
      return { datasheetId: s, occurrence: 0 };
    }
    function makeAttachKey(bodyId, occurrence, bodyCount){
      return bodyCount > 1 ? String(bodyId) + '#' + occurrence : String(bodyId);
    }
    function syncLegacy(sel){
      sel.enhancementId = (sel.enhancementIds && sel.enhancementIds[0]) || '';
      var first = parseAttachKey(sel.attachList && sel.attachList[0]);
      sel.leaderAttachedTo = first ? first.datasheetId : '';
    }
    function getSel(id){
      if(!selected[id]) selected[id]={on:false,count:1,costIndex:0,enhancementId:'',leaderAttachedTo:'',customNames:[],enhancementIds:[],attachList:[],reserveFlags:[],optionNotes:''};
      var sel=selected[id];
      if(sel.leaderAttachedTo === undefined) sel.leaderAttachedTo='';
      if(!Array.isArray(sel.customNames)) sel.customNames = sel.customName ? [String(sel.customName)] : [];
      if(!Array.isArray(sel.enhancementIds)) sel.enhancementIds = sel.enhancementId ? [String(sel.enhancementId)] : [];
      if(!Array.isArray(sel.attachList)) sel.attachList = sel.leaderAttachedTo ? [String(sel.leaderAttachedTo)] : [];
      if(!sel.count) sel.count=1;
      padArrays(sel, id);
      // Campagne : précharger les noms propres du pool (par occurrence), y compris les
      // slots créés par une expansion ultérieure du nombre d'exemplaires. Ensuite,
      // un champ vidé par l'utilisateur signifie « revenir au nom officiel » (voir applyPickerStateToBattle).
      if(state.campaign && window.FFHMCampaign){
        var poolMatches = (state.campaign.pool || []).filter(function (e) { return String(e.datasheetId) === String(id); });
        var preloadedUpTo = Math.min(Number(sel._poolPreloadedCount) || 0, sel.customNames.length);
        for(var poolIdx = preloadedUpTo; poolIdx < sel.customNames.length; poolIdx += 1){
          var poolEntry = poolMatches[poolIdx];
          if(poolEntry && poolEntry.customName && !sel.customNames[poolIdx]) sel.customNames[poolIdx] = String(poolEntry.customName);
        }
        sel._poolPreloadedCount = sel.customNames.length;
      }
      syncLegacy(sel);
      return sel;
    }
    function currentPoints(ds){
      // Total réel de la sélection pour cette fiche : coût unitaire × exemplaires
      // + amélioration propre à chaque exemplaire.
      var sel=getSel(ds.id);
      var c=costFor(ds, sel);
      var cnt=clampCountForId(ds.id, sel.count || 1);
      var total=0;
      for(var i=0;i<cnt;i++) total += (Number(c.cost)||0) + enhancementCostFor(side, sel, sel.enhancementIds[i] || '');
      return total;
    }
    function renderList() {
      var scrollPos = readScrollPosition();
      clear(list);
      // Nettoyage des rattachements par instance : invalides (occurrence hors plage
      // après changement de nombre d'exemplaires) ou garde du corps déjà revendiqué.
      // La clé stockée est normalisée (suffixe présent ssi le garde du corps a >1 exemplaire).
      var claimedAttachNow = {};
      Object.keys(selected).forEach(function (leaderId) {
        var s = getSel(leaderId);
        (s.attachList || []).forEach(function (key, i) {
          if (!key) return;
          var parsed = parseAttachKey(key);
          var bodySel = parsed ? selected[parsed.datasheetId] : null;
          var bodyCount = bodySel ? clampCountForId(parsed.datasheetId, bodySel.count) : 0;
          if (!s.on || !parsed || !bodySel || !bodySel.on || parsed.occurrence >= bodyCount || !canLeaderAttach(leaderId, parsed.datasheetId) || (parsed.datasheetId === leaderId && parsed.occurrence === i)) { s.attachList[i] = ''; return; }
          var bodyKey = parsed.datasheetId + '#' + parsed.occurrence;
          var leaderKey = String(leaderId) + '#' + i + '@' + side;
          if (claimedAttachNow[bodyKey] && claimedAttachNow[bodyKey] !== leaderKey) { s.attachList[i] = ''; return; }
          claimedAttachNow[bodyKey] = leaderKey;
          s.attachList[i] = makeAttachKey(parsed.datasheetId, parsed.occurrence, bodyCount);
        });
        syncLegacy(s);
      });
      // Améliorations devenues inéligibles (détachement décoché) : nettoyage par instance.
      var eligibleByDs = {};
      Object.keys(selected).forEach(function (id) {
        var s = getSel(id);
        if (!s.on) return;
        var dsClean = getDatasheet(id);
        if (!dsClean) return;
        if (!Object.prototype.hasOwnProperty.call(eligibleByDs, id)) {
          eligibleByDs[id] = eligibleEnhancementsFor(dsClean, side).map(function (e) { return String(e.enhancement.id); });
        }
        var allowedEnh = eligibleByDs[id];
        s.enhancementIds = (s.enhancementIds || []).map(function (eid) { return eid && allowedEnh.indexOf(String(eid)) !== -1 ? eid : ''; });
        syncLegacy(s);
      });
      // Jauge permanente des réserves : total d'armée, points réservés, plafond 50 %.
      var gaugeTotal = 0, gaugeReserved = 0;
      Object.keys(selected).forEach(function (gid) {
        var gs = selected[gid];
        if (!gs || !gs.on) return;
        var gds = getDatasheet(gid);
        if (!gds) return;
        var gcost = costFor(gds, { costIndex: gs.costIndex || 0 });
        var gcount = clampCountForId(gid, gs.count || 1);
        for (var gi = 0; gi < gcount; gi += 1) {
          var gp = (Number(gcost.cost) || 0) + enhancementCostFor(side, gs, (gs.enhancementIds || [])[gi] || '');
          gaugeTotal += gp;
          if (side === 'SM' && gs.reserveFlags && gs.reserveFlags[gi]) gaugeReserved += gp;
        }
      });
      var gaugeLimit = E.reserveBudgetFor(gaugeTotal);
      var gaugeOver = gaugeReserved > gaugeLimit + 0.0001;
      if (side === 'SM') {
        reserveGauge.textContent = 'Réserves : ' + gaugeReserved + ' / ' + gaugeLimit + ' pts max (50 % de ' + gaugeTotal + ' pts)' + (gaugeOver ? ' — dépassement : réduisez la réserve.' : ' — restant ' + Math.max(0, gaugeLimit - gaugeReserved) + ' pts');
      } else {
        reserveGauge.textContent = 'Réserves tyranides : décidées par l\'IA (plafond 50 % de ' + gaugeTotal + ' pts).';
      }
      reserveGauge.className = 'small ' + (gaugeOver ? 'error' : 'muted') + ' reserve-gauge';
      window.__ffhmReserveInfo = window.__ffhmReserveInfo || {};
      window.__ffhmReserveInfo[side] = function () { return { total: gaugeTotal, reserved: gaugeReserved, limit: gaugeLimit, over: gaugeOver }; };

      var q = String(filter.value || '').toLowerCase().trim();
      var shown = sheets.filter(function (ds) { return !q || String(ds.name || '').toLowerCase().includes(q); });

      function renderUnit(ds) {
        var sel = getSel(ds.id);
        var row = el('div', { className: 'choice-block' });
        row.dataset.datasheetId = String(ds.id);
        var head = el('label', { className: 'choice' });
        var cb = el('input', { type: 'checkbox' });
        cb.checked = !!sel.on;
        cb.addEventListener('change', function () {
          sel.on = cb.checked;
          if (!sel.on) {
            sel.attachList = (sel.attachList || []).map(function () { return ''; });
            syncLegacy(sel);
            Object.keys(selected).forEach(function (leaderId) {
              var ls = getSel(leaderId);
              ls.attachList = (ls.attachList || []).map(function (k) { var p = parseAttachKey(k); return p && p.datasheetId === ds.id ? '' : k; });
              syncLegacy(ls);
            });
          }
          renderList(); if (window.refreshSetupPoints) window.refreshSetupPoints();
        });
        head.appendChild(cb);
        var unitPts = currentPoints(ds);
        var shownCount = clampCountForDs(ds, sel.count || 1);
        var ptsText = unitPts + ' pts' + (sel.on && shownCount > 1 ? ' (exemplaires)' : '');
        head.appendChild(el('span', { className: 'label', text: officialUnitName(ds.name) + ' (' + ptsText + ', ' + (ds.roleLabel || ds.role || '') + ')' }));
        row.appendChild(head);

        if (sel.on) {
          var details = el('div', { className: 'small muted unit-options' });
          // count (multi-instance same datasheet) — plafond selon la taille de bataille (Epic Hero : 1)
          var maxCopies = maxCopiesFor(ds);
          var countWrap = el('div', { className: 'field' });
          countWrap.appendChild(el('label', { className: 'field-label', text: 'Nombre d\'exemplaires (instances)' }));
          var countInput = el('input', { type: 'number', className: 'input input-count', min: '1', max: String(maxCopies), value: String(sel.count || 1) });
          function commitCount(v, restoreFocus) {
            sel.count = clampCountForDs(ds, v);
            padArrays(sel, ds.id); syncLegacy(sel);
            renderList();
            if (window.refreshSetupPoints) window.refreshSetupPoints();
            if (restoreFocus) {
              var freshCount = list.querySelector('[data-datasheet-id="' + ds.id + '"] input[type="number"]');
              if (freshCount) {
                freshCount.focus();
                try { var caret = String(freshCount.value).length; freshCount.setSelectionRange(caret, caret); } catch (e) { /* champ nombre : sélection non supportée */ }
              }
            }
          }
          countInput.addEventListener('input', function () {
            var v = parseInt(countInput.value, 10);
            if (isFinite(v) && v >= 1) commitCount(v, true);
          });
          countInput.addEventListener('change', function () { commitCount(countInput.value, false); });
          var stepper = el('div', { className: 'count-stepper' });
          stepper.appendChild(btn('−', { className: 'small-btn', title: 'Retirer un exemplaire', onClick: function () { commitCount((sel.count || 1) - 1, false); } }));
          stepper.appendChild(countInput);
          stepper.appendChild(btn('+', { className: 'small-btn', title: 'Ajouter un exemplaire', onClick: function () { commitCount((sel.count || 1) + 1, false); } }));
          countWrap.appendChild(stepper);
          details.appendChild(countWrap);

          // Options par instance : nom propre, rattachement (Leader/Support 11e), amélioration.
          var eligibleEnhPre = eligibleEnhancementsFor(ds, side);
          var attachRole = (side === 'SM' && isAttachableUnit(ds)) ? attachRoleFor(ds) : '';
          var allowedBodies = attachRole ? leaderOptions(ds.id) : [];
          var instanceCount = clampCountForDs(ds, sel.count || 1);
          for (var instIdx = 0; instIdx < instanceCount; instIdx += 1) {
            (function (i) {
              var instBox = el('div', { className: 'instance-options' });
              if (instanceCount > 1) instBox.appendChild(el('div', { className: 'instance-title', text: 'Exemplaire ' + (i + 1) }));
              var nameWrap = el('div', { className: 'field' });
              nameWrap.appendChild(el('label', { className: 'field-label', text: 'Nom de l\'unité (vide = nom officiel)' }));
              var nameInput = el('input', { type: 'text', className: 'input', placeholder: 'Nom officiel : ' + officialUnitName(ds.name), value: sel.customNames[i] || '' });
              nameInput.addEventListener('input', function () { sel.customNames[i] = nameInput.value; });
              nameInput.addEventListener('change', function () { sel.customNames[i] = nameInput.value; });
              nameWrap.appendChild(nameInput);
              instBox.appendChild(nameWrap);
              // Réserves initiales (SM uniquement : l'IA tyranide décide seule).
              if (side === 'SM') {
                var trInst = E.reserveTraits(ds);
                var reserveRow = el('label', { className: 'choice small reserve-choice' });
                var reserveCb = el('input', { type: 'checkbox' });
                reserveCb.checked = !!sel.reserveFlags[i];
                reserveCb.disabled = !!trInst.fortification;
                reserveCb.addEventListener('change', function () {
                  sel.reserveFlags[i] = !!reserveCb.checked;
                  renderList();
                  if (window.refreshSetupPoints) window.refreshSetupPoints();
                });
                reserveRow.appendChild(reserveCb);
                var reserveLabel = 'Réserve';
                if (trInst.fortification) reserveLabel += ' (fortification interdite)';
                else if (trInst.deepStrike) reserveLabel += ' — Deep Strike';
                else if (trInst.reposition) reserveLabel += ' — repositionnable';
                reserveRow.appendChild(el('span', { className: 'label', text: reserveLabel }));
                instBox.appendChild(reserveRow);
              }
              if (attachRole && allowedBodies.length) {
                var bodyKeys = [];
                allowedBodies.forEach(function (bodyId) {
                  var bs = getSel(bodyId);
                  if (!bs.on) return;
                  var bc = clampCountForId(bodyId, bs.count);
                  for (var occ = 0; occ < bc; occ += 1) {
                    if (bodyId === ds.id && occ === i) continue;
                    var bk = makeAttachKey(bodyId, occ, bc);
                    var claimedBy = claimedAttachNow[String(bodyId) + '#' + occ];
                    if (claimedBy && claimedBy !== (String(ds.id) + '#' + i + '@' + side)) continue;
                    var bds = getDatasheet(bodyId);
                    bodyKeys.push({ key: bk, text: (bds ? officialUnitName(bds.name) : bodyId) + (bc > 1 ? ' (exemplaire ' + (occ + 1) + ')' : '') });
                  }
                });
                if (bodyKeys.length) {
                  var attachSel = el('select', { className: 'input' });
                  attachSel.appendChild(el('option', { value: '', text: 'Aucun rattachement' }));
                  bodyKeys.forEach(function (bk) { attachSel.appendChild(el('option', { value: bk.key, text: bk.text })); });
                  attachSel.value = sel.attachList[i] || '';
                  attachSel.addEventListener('change', function () { sel.attachList[i] = attachSel.value; syncLegacy(sel); renderList(); if (window.refreshSetupPoints) window.refreshSetupPoints(); });
                  var leadWrap = el('div', { className: 'field' });
                  leadWrap.appendChild(el('label', { className: 'field-label', text: attachRole + ' attaché à…' }));
                  leadWrap.appendChild(attachSel);
                  instBox.appendChild(leadWrap);
                }
              }
              if (eligibleEnhPre.length) {
                var enhSel = el('select', { className: 'input' });
                enhSel.appendChild(el('option', { value: '', text: 'Aucune amélioration' }));
                eligibleEnhPre.forEach(function (e) {
                  enhSel.appendChild(el('option', { value: e.enhancement.id, text: e.enhancement.name + ' (+' + enhancementPoints(e.enhancement) + ' pts, ' + e.detachmentName + ')' }));
                });
                enhSel.value = sel.enhancementIds[i] || '';
                enhSel.addEventListener('change', function () { sel.enhancementIds[i] = enhSel.value; syncLegacy(sel); renderList(); if (window.refreshSetupPoints) window.refreshSetupPoints(); });
                var eWrap = el('div', { className: 'field' });
                eWrap.appendChild(el('label', { className: 'field-label', text: 'Amélioration' + (instanceCount > 1 ? ' (exemplaire ' + (i + 1) + ')' : '') }));
                eWrap.appendChild(enhSel);
                instBox.appendChild(eWrap);
              }
              details.appendChild(instBox);
            })(instIdx);
          }

          // cost/size option (source réelle : costOptions du snapshot)
          var costs = Array.isArray(ds.costOptions) ? ds.costOptions : (Array.isArray(ds.costs) ? ds.costs : []);
          if (costs.length > 1) {
            var costSel = el('select', { className: 'input' });
            costs.forEach(function (c, i) { costSel.appendChild(el('option', { value: String(i), text: (c.models || '?') + ' modèles — ' + (c.cost || '?') + ' pts' })); });
            costSel.value = String(sel.costIndex || 0);
            costSel.addEventListener('change', function () { sel.costIndex = parseInt(costSel.value, 10) || 0; renderList(); if (window.refreshSetupPoints) window.refreshSetupPoints(); });
            var cWrap = el('div', { className: 'field' });
            cWrap.appendChild(el('label', { className: 'field-label', text: 'Taille / coût' }));
            cWrap.appendChild(costSel);
            details.appendChild(cWrap);
          }

          // weapon options (simple toggles by weapon id)
          var weapons = (ds.weapons || []).filter(function (w) { return w && w.name; });
          if (weapons.length) {
            var wWrap = el('div', { className: 'field' });
            wWrap.appendChild(el('label', { className: 'field-label', text: 'Armes / équipement' }));
            weapons.forEach(function (w) {
              var wid = w.id || w.name;
              var wRow = el('label', { className: 'choice small' });
              var wcb = el('input', { type: 'checkbox' });
              if (!Array.isArray(sel.selectedWeaponIds)) sel.selectedWeaponIds = weapons.map(function (x) { return x.id || x.name; });
              wcb.checked = sel.selectedWeaponIds.indexOf(wid) !== -1;
              wcb.addEventListener('change', function () {
                if (!Array.isArray(sel.selectedWeaponIds)) sel.selectedWeaponIds = [];
                var ix = sel.selectedWeaponIds.indexOf(wid);
                if (wcb.checked && ix === -1) sel.selectedWeaponIds.push(wid);
                if (!wcb.checked && ix !== -1) sel.selectedWeaponIds.splice(ix, 1);
              });
              wRow.appendChild(wcb);
              wRow.appendChild(el('span', { className: 'label', text: w.name + (w.type ? ' [' + w.type + ']' : '') }));
              wWrap.appendChild(wRow);
            });
            details.appendChild(wWrap);
          }

          // notes/options libres
          var notes = el('input', { type: 'text', className: 'input', placeholder: 'Options / notes (libre)', value: sel.optionNotes || '' });
          notes.addEventListener('change', function () { sel.optionNotes = notes.value; });
          var nWrap = el('div', { className: 'field' });
          nWrap.appendChild(el('label', { className: 'field-label', text: 'Notes' }));
          nWrap.appendChild(notes);
          details.appendChild(nWrap);

          row.appendChild(details);
        }
        return row;
      }

      function renderRankSection(key, title, items) {
        if (!items.length) return;
        var sec = el('details', { className: 'rank-section' });
        sec.open = true;
        sec.appendChild(el('summary', { className: 'rank-summary', text: title + ' (' + items.length + ')' }));
        var body = el('div', { className: 'rank-body' });
        items.forEach(function (ds) { body.appendChild(renderUnit(ds)); });
        sec.appendChild(body);
        list.appendChild(sec);
      }

      var epic = shown.filter(function (ds) { return isEpicHeroUnit(ds); });
      var character = shown.filter(function (ds) { return !isEpicHeroUnit(ds) && isCharacterUnit(ds); });
      var rest = shown.filter(function (ds) { return !isEpicHeroUnit(ds) && !isCharacterUnit(ds); });

      renderRankSection(side + ':Epic Hero', 'Epic Hero', epic);
      renderRankSection(side + ':Character', 'Character', character);

      var groups = {};
      var groupOrder = [];
      rest.forEach(function (ds) {
        var role = String(ds.roleLabel || ds.role || 'Autres');
        if (!groups[role]) { groups[role] = []; groupOrder.push(role); }
        groups[role].push(ds);
      });
      groupOrder.forEach(function (role) {
        renderRankSection(side + ':' + role, role, groups[role]);
      });

      window.__ffhmPickerState = window.__ffhmPickerState || {};
      window.__ffhmPickerState[side] = function () { return selected; };
      window.__ffhmPickers = window.__ffhmPickers || {};
      window.__ffhmPickers[side] = function () {
        var out = [];
        Object.keys(selected).forEach(function (id) {
          var sel = selected[id];
          if (!sel || !sel.on) return;
          var count = clampCountForId(id, sel.count || 1);
          for (var i = 0; i < count; i += 1) out.push(id);
        });
        return out;
      };
      window.__ffhmInstanceSpecs = window.__ffhmInstanceSpecs || {};
      window.__ffhmInstanceSpecs[side] = function () {
        var out = [];
        Object.keys(selected).forEach(function (id) {
          var s = selected[id];
          if (!s || !s.on) return;
          padArrays(s, id);
          // Filet de sécurité : améliorations inéligibles (détachement décoché sans re-rendu roster) nettoyées ici aussi.
          var dsForSpecs = getDatasheet(id);
          if (dsForSpecs) {
            var allowedSpecEnh = eligibleEnhancementsFor(dsForSpecs, side).map(function (e) { return String(e.enhancement.id); });
            s.enhancementIds = (s.enhancementIds || []).map(function (eid) { return eid && allowedSpecEnh.indexOf(String(eid)) !== -1 ? eid : ''; });
          }
          syncLegacy(s);
          var cnt = clampCountForId(id, s.count || 1);
          for (var i = 0; i < cnt; i += 1) {
            out.push({
              datasheetId: id, side: side, occurrence: i,
              customName: String(s.customNames[i] || '').trim(),
              costIndex: Number(s.costIndex) || 0,
              enhancementId: String(s.enhancementIds[i] || ''),
              leaderAttachedTo: parseAttachKey(s.attachList[i]),
              reserve: !!(s.reserveFlags && s.reserveFlags[i])
            });
          }
        });
        return out;
      };
      window.__ffhmRosterRender = window.__ffhmRosterRender || {};
      window.__ffhmRosterRender[side] = renderList;
      restoreScrollPosition(scrollPos);
    }

    filter.addEventListener('input', renderList);
    renderList();
    box.appendChild(el('div', { className: 'small muted', text: 'Astuce : coche une unité puis choisis taille, amélioration, armes.' }));
    return box;
  }

  function collectChecked(cls) {
    var side = cls === 'sm-roster' ? 'SM' : (cls === 'tyr-roster' ? 'TYR' : null);
    if (side && window.__ffhmPickers && window.__ffhmPickers[side]) return window.__ffhmPickers[side]();
    return Array.from(document.querySelectorAll('input.' + cls + ':checked')).map(function (c) { return c.dataset.id; });
  }


  function applyPickerStateToBattle(battle, side, specs) {
    var st = (window.__ffhmPickerState && window.__ffhmPickerState[side]) ? window.__ffhmPickerState[side]() : {};
    var specList = Array.isArray(specs) ? specs : null;
    var enhancementsApplied = 0;
    var occurrenceByDs = {};
    battle.units.forEach(function (u) {
      if (u.side !== side) return;
      var dsId = String(u.datasheetId);
      var occurrence = u.copyIndex !== undefined && u.copyIndex !== null ? Number(u.copyIndex) : (occurrenceByDs[dsId] || 0);
      occurrenceByDs[dsId] = occurrence + 1;
      // Appariement par identité (datasheetId + occurrence), jamais par position globale.
      var spec = null;
      if (u.pickerSpec && String(u.pickerSpec.datasheetId) === dsId && Number(u.pickerSpec.occurrence) === occurrence) spec = u.pickerSpec;
      else if (specList) spec = specList.find(function (sp) { return sp && String(sp.datasheetId) === dsId && Number(sp.occurrence) === occurrence; }) || null;
      var sel = st[u.datasheetId] || {};
      var ds = getDatasheet(u.datasheetId);
      if (!ds) return;
      // cost/size (par instance si spec fournie, sinon état datasheet historique)
      var effectiveSel = spec ? { costIndex: spec.costIndex || 0 } : sel;
      var c = costFor(ds, effectiveSel);
      var m = String(c.models || '').match(/(\d+)/);
      if (m) {
        var n = parseInt(m[1], 10);
        if (n > 0) { u.modelCount = n; u.modelsStart = n; var baseW = (ds.models && ds.models[0] && ds.models[0].W) ? Number(ds.models[0].W) : (u.woundsPerModel - (u.woundsBonus || 0)); u.woundsPerModel = baseW + (u.woundsBonus || 0); u.woundsRemaining = n * u.woundsPerModel; }
      }
      u.pointsCost = Number(c.cost) || u.pointsCost || 0;
      // Réserves initiales choisies au builder (instance marquée « Réserve »).
      if (side === 'SM' && spec && spec.reserve) {
        var trR = reserveTraitsOf(u);
        u.offTable = true;
        u.reserve = {
          kind: 'initial',
          deepStrike: !!trR.deepStrike,
          teleport: !!trR.teleportHomer,
          source: trR.deepStrike ? abilitySourceName(u, /deep strike/i) : 'Réserves stratégiques',
          sinceRound: 0,
          origin: { x: u.pos.x, y: u.pos.y },
          minRound: trR.arrivalMinRound,
          maxRound: trR.arrivalMaxRound,
          countsAgainstLimit: trR.countsAgainstLimit !== false,
          arrivedRound: null
        };
        logEvent(battle, uName(u) + ' démarre en réserve (' + (trR.deepStrike ? 'Deep Strike' : 'réserves stratégiques') + ').');
      }
      if (Array.isArray(sel.selectedWeaponIds)) u.selectedWeaponIds = sel.selectedWeaponIds.slice();
      // nom personnalisé par instance (builder) ; sinon suffixe d'exemplaire si doublons
      var customName = spec ? String(spec.customName || '').trim() : (Array.isArray(sel.customNames) ? String(sel.customNames[occurrence] || '').trim() : '');
      var copiesTotal = (battle.units || []).filter(function (x) { return x.side === side && String(x.datasheetId) === dsId; }).length;
      if (customName) {
        u.customName = customName;
        u.displayName = customName;
        if (u.poolInstanceId && window.FFHMCampaign && state.campaign) {
          var poolEntry = window.FFHMCampaign.entryOf(state.campaign, u.datasheetId, u.poolInstanceId);
          if (poolEntry) poolEntry.customName = customName;
        }
      } else {
        // Spec du picker présente et champ vide = retour explicite au nom officiel (efface aussi le pool).
        if (spec) {
          u.customName = '';
          if (u.poolInstanceId && window.FFHMCampaign && state.campaign) {
            var poolEntry2 = window.FFHMCampaign.entryOf(state.campaign, u.datasheetId, u.poolInstanceId);
            if (poolEntry2) poolEntry2.customName = '';
          }
        }
        if (copiesTotal > 1) u.displayName = officialUnitName(ds.name) + ' #' + (occurrence + 1);
        else if (spec) u.displayName = officialUnitName(ds.name);
      }
      // enhancement (par instance ; cap par armée selon la taille de bataille)
      var enhancementId = spec ? String(spec.enhancementId || '') : (occurrence === 0 ? String(sel.enhancementId || '') : '');
      if (enhancementId && enhancementsApplied < enhancementLimit()) {
        var detIds = side === 'SM' ? (battle.smDetachmentIds || []) : []; // Tyranides: pas de détachement joueur
        detIds.forEach(function (detId) {
          var det = getDetachment(detId); if (!det) return;
          (det.enhancements || []).forEach(function (e) {
            if (String(e.id) === String(enhancementId) && !u.enhancement && enhancementsApplied < enhancementLimit() && isEligibleForEnhancement(u, e)) {
              u.enhancement = e;
              u.pointsCost = (Number(u.pointsCost) || 0) + enhancementPoints(e);
              enhancementsApplied += 1;
              logEvent(battle, uName(u) + " reçoit l'amélioration: " + e.name + ' (' + det.name + ').');
            }
          });
        });
      }
    });
    // Personnage attaché + garde du corps = une seule unité sur la table :
    // si l'un est en réserve, l'autre l'est aussi (même fenêtre d'arrivée).
    (battle.units || []).forEach(function (leader) {
      if (leader.side !== side || !isAttachedLeader(leader)) return;
      var bodyguard = bodyguardOf(battle, leader);
      if (!bodyguard) return;
      if (!!leader.offTable === !!bodyguard.offTable) {
        if (leader.offTable) {
          var shared = Object.assign({}, bodyguard.reserve || leader.reserve || {});
          leader.reserve = Object.assign({}, shared);
          bodyguard.reserve = Object.assign({}, shared);
        }
        return;
      }
      var source = leader.offTable ? leader.reserve : bodyguard.reserve;
      var base = Object.assign({}, source || {});
      base.kind = base.kind || 'initial';
      base.countsAgainstLimit = base.countsAgainstLimit !== false;
      leader.offTable = true;
      bodyguard.offTable = true;
      leader.reserve = Object.assign({}, base);
      bodyguard.reserve = Object.assign({}, base);
      logEvent(battle, uName(bodyguard) + ' et ' + uName(leader) + ' forment une seule unité : les deux sont en réserve.');
    });
  }
  function unitHasWeaponSelected(u, w) {
    // Armes décochées au builder = exclues des choix ; anciennes unités sans liste = tout est permis.
    var ids = u && u.selectedWeaponIds;
    if (!Array.isArray(ids)) return true;
    return ids.indexOf(w.id || w.name) !== -1;
  }
  function weaponChoices(unit, battle, type) {
    var choices = [];
    if (!unit) return choices;
    var sources = [unit].concat(attachedLeadersOf(battle, unit.id, false));
    sources.forEach(function (source) {
      var ds = getDatasheet(source.datasheetId);
      (ds && ds.weapons ? ds.weapons : []).forEach(function (w, i) {
        if (w.type !== type) return;
        if (!unitHasWeaponSelected(source, w)) return;
        choices.push({ value: source.id + ':' + i, source, weapon: w, label: (source.id === unit.id ? '' : uName(source) + ' — ') + w.name });
      });
    });
    return choices;
  }

  function isEligibleForEnhancement(unit, enh) {
    var ds = getDatasheet(unit.datasheetId);
    if (!ds) return false;
    var eligible = enh.eligible || [];
    if (eligible.length === 0) return true;
    return eligible.indexOf(ds.role) !== -1 || eligible.indexOf('Character') !== -1 && ds.role === 'Character';
  }


  /* ---------- plan de table imprimable ---------- */

  function renderPlan(main) {
    var b = state.battle;
    if (!b) { state.screen = 'home'; renderHome(main); return; }
    var mission = getMission(b.missionId);
    var tw = TW(), th = TH();

    main.appendChild(el('h1', { text: 'Plan de table — ' + tw + '" × ' + th + '"' }));
    main.appendChild(el('p', { className: 'small muted', text: 'Reproduisez ce plan sur votre table réelle. Toutes les cotes sont en pouces, mesurées depuis le coin haut-gauche.' }));

    var card = el('div', { className: 'card printable' });
    card.appendChild(el('h2', { text: (mission ? mission.name : 'Bataille') + ' — seed terrain ' + b.terrainSeed }));

    var wrap = el('div', { className: 'plan-wrap' });
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '-2 -2 ' + (tw + 4) + ' ' + (th + 4));
    svg.setAttribute('class', 'plan-svg');

    // bord de table
    var frame = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    frame.setAttribute('x', 0); frame.setAttribute('y', 0);
    frame.setAttribute('width', tw); frame.setAttribute('height', th);
    frame.setAttribute('class', 'plan-frame');
    svg.appendChild(frame);

    // règle en pouces (haut + gauche)
    for (var x = 0; x <= tw; x += 6) {
      var tick = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      tick.setAttribute('x1', x); tick.setAttribute('y1', -2); tick.setAttribute('x2', x); tick.setAttribute('y2', 0);
      tick.setAttribute('class', 'plan-tick');
      svg.appendChild(tick);
      var tx = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      tx.setAttribute('x', x + 0.3); tx.setAttribute('y', -0.6);
      tx.setAttribute('class', 'plan-label');
      tx.textContent = x + '"';
      svg.appendChild(tx);
    }
    for (var y = 0; y <= th; y += 6) {
      var tick2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      tick2.setAttribute('x1', -2); tick2.setAttribute('y1', y); tick2.setAttribute('x2', 0); tick2.setAttribute('y2', y);
      tick2.setAttribute('class', 'plan-tick');
      svg.appendChild(tick2);
      var ty = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      ty.setAttribute('x', -1.8); ty.setAttribute('y', y + 0.4);
      ty.setAttribute('class', 'plan-label');
      ty.textContent = y + '"';
      svg.appendChild(ty);
    }

    // terrain
    (b.terrain || []).forEach(function (p, i) {
      var tt = T.TYPES[p.type] || T.TYPES.building;
      var r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', p.cx - p.w / 2); r.setAttribute('y', p.cy - p.h / 2);
      r.setAttribute('width', p.w); r.setAttribute('height', p.h);
      r.setAttribute('class', 'plan-terrain plan-terrain-' + p.type);
      svg.appendChild(r);
      var n = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      n.setAttribute('x', p.cx); n.setAttribute('y', p.cy + 0.4);
      n.setAttribute('class', 'plan-num');
      n.textContent = String(i + 1);
      svg.appendChild(n);
    });

    // objectifs
    (b.objectives || []).forEach(function (o) {
      var c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', o.x / 100 * tw); c.setAttribute('cy', o.y / 100 * th); c.setAttribute('r', 1.4);
      c.setAttribute('class', 'plan-obj');
      svg.appendChild(c);
      var ot = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      ot.setAttribute('x', o.x / 100 * tw); ot.setAttribute('y', o.y / 100 * th - 2);
      ot.setAttribute('class', 'plan-label');
      ot.textContent = '◎ ' + o.name;
      svg.appendChild(ot);
    });

    wrap.appendChild(svg);
    card.appendChild(wrap);

    card.appendChild(el('h3', { text: 'Terrain (' + (b.terrain || []).length + ' pièces)' }));
    T.planLines(b.terrain, b.table).forEach(function (line, i) {
      if (i === 0) { card.appendChild(el('p', { className: 'small', text: line })); return; }
      card.appendChild(el('div', { className: 'small', text: line }));
    });

    card.appendChild(el('h3', { text: 'Objectifs' }));
    (b.objectives || []).forEach(function (o) {
      card.appendChild(el('div', { className: 'small', text: '◎ ' + o.name + ' — centre (' + Math.round(o.x / 100 * tw) + '", ' + Math.round(o.y / 100 * th) + '") — zone de contrôle 3".' }));
    });

    if (mission && mission.deployment) {
      card.appendChild(el('h3', { text: 'Déploiement' }));
      card.appendChild(el('div', { className: 'small', text: 'Flame Bearers — ' + (mission.deployment.sm.note || '') }));
      card.appendChild(el('div', { className: 'small', text: 'Tyranides — ' + (mission.deployment.tyr.note || '') }));
    }

    var rows = el('div', { className: 'row' });
    rows.appendChild(btn('Imprimer', { className: 'primary', onClick: function () { window.print(); } }));
    rows.appendChild(btn('Retour à la bataille', { className: 'ghost', onClick: function () { state.screen = 'battle'; render(); } }));
    card.appendChild(rows);
    main.appendChild(card);
  }

  /* ---------- terrain : réglage manuel ---------- */

  function renderTerrainPanel(b) {
    var card = el('div', { className: 'card' });
    card.appendChild(el('h2', { text: 'Terrain (' + (b.terrain || []).length + ' pièces)' }));

    var help = el('p', { className: 'small muted', text: 'Terrain généré automatiquement selon la mission (seed « ' + b.terrainSeed + ' »). Ajustez-le pour correspondre à votre table réelle : déplacer, redimensionner, changer de type, régénérer.' });
    card.appendChild(help);
    if (T.buildingRulesForTable) {
      var br = T.buildingRulesForTable(b.table);
      var minimumTerrainCount = br.minimumCount || br.recommendedCount || 1;
      card.appendChild(el('p', { className: 'small muted', text: 'Bâtiments (Solid) : bloque mouvement + ligne de vue, donne Benefit of Cover. Génération selon la taille de table ' + br.table.w + '"x' + br.table.h + '" : échelle ×' + br.scale.toFixed(2) + ', ' + br.minBuilding + '"—' + br.maxBuilding + '", minimum ' + minimumTerrainCount + ' pièces.' }));
    }

    var row = el('div', { className: 'row wrap' });
    row.appendChild(btn('Régénérer', { className: 'small-btn', title: 'Nouveau tirage avec la même seed', onClick: function () {
      if (window.confirm('Régénérer le terrain avec la même seed ?')) { generateTerrain(b); save(); render(); }
    } }));
    row.appendChild(btn('Nouvelle seed', { className: 'small-btn', onClick: function () {
      b.terrainSeed = 'terrain-' + Date.now().toString(36);
      generateTerrain(b); save(); render();
    } }));
    row.appendChild(btn('Vider', { className: 'small-btn ghost', onClick: function () {
      if (window.confirm('Retirer tout le terrain ?')) { b.terrain = []; save(); render(); }
    } }));
    card.appendChild(row);

    var list = el('div', { className: 'terrain-list' });
    (b.terrain || []).forEach(function (p, i) {
      var tt = T.TYPES[p.type] || T.TYPES.building;
      var item = el('div', { className: 'terrain-item' + (state.ui.pickedTerrainId === p.id ? ' active' : '') });
      item.appendChild(el('span', { className: 'terrain-badge terrain-' + p.type, text: tt.code }));
      item.appendChild(el('span', { className: 'terrain-title', text: (i + 1) + '. ' + tt.label + ' — ' + p.w + '"×' + p.h + '" @ (' + p.cx + '","' + p.cy + '")' }));

      var btns = el('div', { className: 'row wrap' });
      [['−X', -1], ['+X', 1]].forEach(function (d) {
        btns.appendChild(btn(d[0], { className: 'tiny-btn', onClick: function () { p.cx = E.clamp(p.cx + d[1], p.w / 2, TW() - p.w / 2); save(); render(); } }));
      });
      [['−Y', -1], ['+Y', 1]].forEach(function (d) {
        btns.appendChild(btn(d[0], { className: 'tiny-btn', onClick: function () { p.cy = E.clamp(p.cy + d[1], p.h / 2, TH() - p.h / 2); save(); render(); } }));
      });
      [['L+', 1], ['L−', -1]].forEach(function (d) {
        btns.appendChild(btn(d[0], { className: 'tiny-btn', onClick: function () { p.w = E.clamp(p.w + d[1], 1, 30); save(); render(); } }));
      });
      [['H+', 1], ['H−', -1]].forEach(function (d) {
        btns.appendChild(btn(d[0], { className: 'tiny-btn', onClick: function () { p.h = E.clamp(p.h + d[1], 1, 30); save(); render(); } }));
      });
      item.appendChild(btns);

      var typeSel = el('select', { className: 'input tiny-select' });
      Object.keys(T.TYPES).forEach(function (k) { typeSel.appendChild(el('option', { value: k, text: T.TYPES[k].label })); });
      typeSel.value = p.type;
      typeSel.addEventListener('change', function () {
        p.type = typeSel.value;
        p.height = (T.TYPES[p.type] || {}).height || 4;
        save(); render();
      });
      item.appendChild(typeSel);
      item.appendChild(btn('Supprimer', { className: 'tiny-btn danger ghost', onClick: function () {
        b.terrain = b.terrain.filter(function (q) { return q.id !== p.id; });
        save(); render();
      } }));
      list.appendChild(item);
    });
    if (!(b.terrain || []).length) list.appendChild(el('div', { className: 'small muted', text: 'Aucune pièce de terrain (table dégagée).' }));
    card.appendChild(list);

    var legend = el('div', { className: 'small muted' });
    Object.keys(T.TYPES).forEach(function (k) {
      var t = T.TYPES[k];
      legend.appendChild(el('div', { text: t.code + ' — ' + t.label + ' : ' + t.note }));
    });
    card.appendChild(legend);
    return card;
  }

  /* ---------- battle render ---------- */

  function renderBattle(main) {
    var b = state.battle;
    var mission = getMission(b.missionId);

    main.appendChild(el('h1', { text: mission ? mission.name : 'Bataille' }));

    var status = el('div', { className: 'card status-bar' });
    status.appendChild(el('div', { className: 'row spread' }, [
      el('span', { className: 'pill', text: 'Round ' + b.round + ' / ' + ((mission && mission.rounds) || 4) }),
      el('span', { className: 'pill ' + (b.phase === 'tyranid' ? 'pill-tyr' : (b.phase === 'player' ? 'pill-sm' : '')), text: phaseLabel(b.phase) }),
      el('span', { className: 'pill', text: 'Init: ' + (b.firstTurn === 'SM' ? 'SM' : 'TYR') }),
      el('span', { className: 'pill', text: 'CP SM ' + (b.cp.SM || 0) + ' / TYR ' + (b.cp.TYR || 0) })
    ]));
    if (b.phase === 'player') status.appendChild(el('div', { className: 'small muted', text: 'Étape: ' + stepLabel(b.playerStep) + (b.pending ? ' — en attente de dés' : '') }));
    status.appendChild(el('div', { className: 'row spread scoreline' }, [
      el('span', { className: 'score sm', text: 'Flame Bearers: ' + b.score.SM + ' PV' }),
      el('span', { className: 'score tyr', text: 'Tyranides: ' + b.score.TYR + ' PV' })
    ]));
    main.appendChild(status);

    if (b.phase === 'end') { main.appendChild(renderEndCard(b)); main.appendChild(renderJournal(b)); return; }

    // Pending roll panel (highest priority)
    if (b.pending) main.appendChild(renderPendingPanel(b));

    main.appendChild(renderBoard(b));
    main.appendChild(renderReservePanel(b));
    if (b.phase === 'deploy') main.appendChild(renderTerrainPanel(b));
    main.appendChild(renderUnits(b));
    main.appendChild(renderActions(b));
    if (state.ui.helpOpen) main.appendChild(renderPhaseAssistant(b));
    main.appendChild(renderJournal(b));
  }

  function phaseLabel(p) {
    return ({ deploy:'Déploiement', start:'Début', tyranid:'Phase Tyranide', player:'Phase Joueur', end:'Terminé' })[p] || p;
  }
  function stepLabel(s) { return ({ move:'Mouvement', shoot:'Tir', charge:'Charge', fight:'Combat', moral:'Moral', done:'Terminé' })[s] || s; }

  function renderBoard(b) {
    var card = el('div', { className: 'card map-card' });
    card.appendChild(el('h2', { text: 'Table (' + TW() + '" x ' + TH() + '")' }));
    var hint = 'Grille 1" (majeure 6"). ';
    if (b.phase === 'deploy') hint += 'Glissez vos unités SM dans la zone sud.';
    else if (b.phase === 'player' && b.playerStep === 'move') hint += 'Glissez une unité SM pour la déplacer. Distance affichée en temps réel (max selon M / Avance).';
    else hint += 'Glisser-déposer actif en déploiement et en étape Mouvement.';
    hint += ' Zoom: pince à deux doigts / boutons. Terrain: ' + (b.terrain || []).length + ' pièce(s).';
    card.appendChild(el('p', { className: 'small muted', text: hint }));

    // zoom controls
    var zoomRow = el('div', { className: 'row wrap zoom-row' });
    zoomRow.appendChild(btn('−', { className: 'small-btn', title: 'Dézoomer', disabled: !!state.ui.mapLocked, onClick: function () { zoomBy(1 / 1.25); } }));
    zoomRow.appendChild(btn('+', { className: 'small-btn', title: 'Zoomer', disabled: !!state.ui.mapLocked, onClick: function () { zoomBy(1.25); } }));
    zoomRow.appendChild(btn('Recentrer', {
      className: 'small-btn ghost',
      disabled: !!state.ui.mapLocked,
      onClick: function () {
        if (state.ui.mapLocked) return;
        state.ui.zoom = 1; state.ui.panX = 0; state.ui.panY = 0; saveUi(); render();
      }
    }));
    zoomRow.appendChild(el('span', { className: 'small muted', text: '×' + (state.ui.zoom || 1).toFixed(2) }));
    var lockMapBtn = btn(state.ui.mapLocked ? '🔓 Déverrouiller la carte' : '🔒 Verrouiller la carte', {
      className: 'small-btn map-lock-btn',
      title: 'Bloquer le déplacement de la carte sans bloquer les unités ; laisser la page défilable',
      ariaLabel: 'Verrouiller ou déverrouiller les mouvements de la carte',
      onClick: function () { toggleMapLocked(); }
    });
    lockMapBtn.setAttribute('aria-pressed', state.ui.mapLocked ? 'true' : 'false');
    zoomRow.appendChild(lockMapBtn);
    var fullscreenMapBtn = btn(isMapFullscreen() ? 'Quitter le plein écran' : 'Plein écran', {
      className: 'small-btn map-fullscreen-btn',
      title: isMapFullscreen() ? 'Quitter le plein écran' : 'Afficher la carte en plein écran',
      ariaLabel: isMapFullscreen() ? 'Quitter le plein écran' : 'Mettre la carte en plein écran',
      onClick: function () { toggleMapFullscreen(); }
    });
    fullscreenMapBtn.setAttribute('aria-pressed', isMapFullscreen() ? 'true' : 'false');
    zoomRow.appendChild(fullscreenMapBtn);
    zoomRow.appendChild(btn('Plan de table', { className: 'small-btn ghost', onClick: function () { state.screen = 'plan'; render(); } }));
    card.appendChild(zoomRow);

    var viewport = el('div', { className: 'board-viewport' + (state.ui.mapLocked ? ' map-locked' : ''), id: 'board-viewport' });
    var board = el('div', { className: 'board', id: 'game-board' });
    var tw = TW(), th = TH();
    var mapAspect = tw / th;
    viewport.style.aspectRatio = mapAspect.toString();
    viewport.style.setProperty('--map-aspect', mapAspect.toString());
    board.style.aspectRatio = mapAspect.toString();

    // grid SVG
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'board-grid');
    svg.setAttribute('viewBox', '0 0 ' + tw + ' ' + th);
    svg.setAttribute('preserveAspectRatio', 'none');
    for (var x = 0; x <= tw; x++) {
      var ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      ln.setAttribute('x1', x); ln.setAttribute('y1', 0); ln.setAttribute('x2', x); ln.setAttribute('y2', th);
      ln.setAttribute('class', x % 6 === 0 ? 'grid-major' : 'grid-minor');
      svg.appendChild(ln);
    }
    for (var y = 0; y <= th; y++) {
      var ln2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      ln2.setAttribute('x1', 0); ln2.setAttribute('y1', y); ln2.setAttribute('x2', tw); ln2.setAttribute('y2', y);
      ln2.setAttribute('class', y % 6 === 0 ? 'grid-major' : 'grid-minor');
      svg.appendChild(ln2);
    }
    // deployment zones
    var mission = getMission(b.missionId);
    if (mission && mission.deployment) {
      var sz = mission.deployment.sm;
      var tz = mission.deployment.tyr;
      [ {z:sz, cls:'zone-sm'}, {z:tz, cls:'zone-tyr'} ].forEach(function (zz) {
        var rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
        rect.setAttribute('x', 0); rect.setAttribute('y', (zz.z.yMin/100)*th);
        rect.setAttribute('width', tw); rect.setAttribute('height', ((zz.z.yMax-zz.z.yMin)/100)*th);
        rect.setAttribute('class', zz.cls);
        svg.appendChild(rect);
      });
    }

    // terrain (rectangles orientés, en pouces)
    (b.terrain || []).forEach(function (p) {
      var tt = T.TYPES[p.type] || T.TYPES.building;
      var r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      r.setAttribute('x', p.cx - p.w / 2);
      r.setAttribute('y', p.cy - p.h / 2);
      r.setAttribute('width', p.w);
      r.setAttribute('height', p.h);
      r.setAttribute('class', 'terrain-piece terrain-' + p.type);
      r.setAttribute('data-terrain-id', p.id);
      r.setAttribute('rx', p.type === 'barricade' ? 0.25 : 0.4);
      var title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      title.textContent = tt.label + ' — centre (' + p.cx + '", ' + p.cy + '") — ' + p.w + '" x ' + p.h + '"' + (tt.blocksMovement ? ' — infranchissable' : '') + (tt.blocksLoS ? ' — bloque la vue' : '');
      r.appendChild(title);
      svg.appendChild(r);
      var code = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      code.setAttribute('x', p.cx);
      code.setAttribute('y', p.cy + 0.35);
      code.setAttribute('class', 'terrain-code');
      code.textContent = tt.code;
      svg.appendChild(code);
    });

    // objectifs : cercles de contrôle (3")
    (b.objectives || []).forEach(function (o) {
      var oc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      oc.setAttribute('cx', o.x / 100 * tw);
      oc.setAttribute('cy', o.y / 100 * th);
      oc.setAttribute('r', 3);
      oc.setAttribute('class', 'obj-control');
      svg.appendChild(oc);
    });

    // socles exacts + simulation d'effectif (cercle plein ; icône hors socle)
    var iconOffsets = renderUnitBases(b, svg, tw, th, board);

    board.appendChild(svg);

    // movement range circle + preview
    var selUnit = b.units.find(function (u) { return u.id === (state.ui.moveUnitId || state.ui.selectedUnitId); });
    if (selUnit && isAlive(selUnit)) {
      var showRange = (b.phase === 'deploy' && selUnit.side === 'SM') || (b.phase === 'player' && b.playerStep === 'move' && selUnit.side === 'SM');
      if (showRange) {
        var drag = state.ui.drag;
        var originPos = (drag && drag.unitId === selUnit.id) ? drag.startPos : selUnit.pos;
        var maxR = null;
        if (b.phase === 'player' && b.playerStep === 'move') {
          var baseM = getMove(selUnit);
          var modeNow = (drag && drag.mode) ? drag.mode : (state.ui.moveMode || 'move');
          if (modeNow === 'advance') {
            maxR = baseM + (selUnit.turn && selUnit.turn._advanceRoll ? selUnit.turn._advanceRoll : 0);
          } else {
            maxR = baseM;
          }
        }
        var ocx = (originPos.x / 100) * TW();
        var ocy = (originPos.y / 100) * TH();
        if (maxR !== null) {
          var used = (selUnit.turn && selUnit.turn.movedInches) ? selUnit.turn.movedInches : 0;
          var remainingR = Math.max(0, maxR - used);
          var cc = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          cc.setAttribute('cx', ocx); cc.setAttribute('cy', ocy); cc.setAttribute('r', remainingR);
          cc.setAttribute('class', 'move-range');
          svg.appendChild(cc);
        }
        var cc2 = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        cc2.setAttribute('cx', ocx); cc2.setAttribute('cy', ocy); cc2.setAttribute('r', 0.6);
        cc2.setAttribute('class', 'move-origin');
        svg.appendChild(cc2);

        if (drag && drag.unitId === selUnit.id) {
          var dcx = (selUnit.pos.x / 100) * TW();
          var dcy = (selUnit.pos.y / 100) * TH();
          var ln = document.createElementNS('http://www.w3.org/2000/svg', 'line');
          ln.setAttribute('x1', ocx); ln.setAttribute('y1', ocy); ln.setAttribute('x2', dcx); ln.setAttribute('y2', dcy);
          ln.setAttribute('class', 'move-line');
          svg.appendChild(ln);
          var ghost = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          ghost.setAttribute('cx', dcx); ghost.setAttribute('cy', dcy); ghost.setAttribute('r', 0.8);
          ghost.setAttribute('class', 'move-ghost');
          svg.appendChild(ghost);
          var distIn = Math.sqrt((dcx-ocx)*(dcx-ocx) + (dcy-ocy)*(dcy-ocy));
          var t = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          t.setAttribute('x', (ocx+dcx)/2 + 0.8);
          t.setAttribute('y', (ocy+dcy)/2 - 0.8);
          t.setAttribute('class', 'move-dist-label');
          t.textContent = distIn.toFixed(1) + '"';
          svg.appendChild(t);
        }
      }
    }

    // tyranid movement trails (kept until shooting phase)
    (b.tyrMoveTrails || []).forEach(function (tr) {
      var x1 = (tr.from.x / 100) * TW();
      var y1 = (tr.from.y / 100) * TH();
      var x2 = (tr.to.x / 100) * TW();
      var y2 = (tr.to.y / 100) * TH();
      var line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', x1); line.setAttribute('y1', y1); line.setAttribute('x2', x2); line.setAttribute('y2', y2);
      line.setAttribute('class', 'tyr-trail');
      svg.appendChild(line);
      var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', x1); dot.setAttribute('cy', y1); dot.setAttribute('r', 0.7);
      dot.setAttribute('class', 'tyr-trail-start');
      svg.appendChild(dot);
      var head = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      head.setAttribute('cx', x2); head.setAttribute('cy', y2); head.setAttribute('r', 0.5);
      head.setAttribute('class', 'tyr-trail-end');
      svg.appendChild(head);
      // arrow head
      var ang = Math.atan2(y2-y1, x2-x1);
      var ah = 1.2;
      var p1x = x2 - ah*Math.cos(ang-0.5); var p1y = y2 - ah*Math.sin(ang-0.5);
      var p2x = x2 - ah*Math.cos(ang+0.5); var p2y = y2 - ah*Math.sin(ang+0.5);
      var arr = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      arr.setAttribute('points', x2+','+y2+' '+p1x+','+p1y+' '+p2x+','+p2y);
      arr.setAttribute('class', 'tyr-trail-arrow');
      svg.appendChild(arr);
    });

    // objectives
    (b.objectives || []).forEach(function (o) {
      var m = el('div', { className: 'marker marker-obj', text: '◎' });
      m.style.left = o.x + '%'; m.style.top = o.y + '%'; m.title = o.name;
      board.appendChild(m);
      var lbl = el('div', { className: 'marker-label', text: o.name });
      lbl.style.left = o.x + '%'; lbl.style.top = (o.y + 4) + '%';
      board.appendChild(lbl);
    });

    // Teleport Homer : tokens posés au déploiement (jamais de coordonnées hors table).
    (b.reserveTokens || []).forEach(function (tk) {
      var g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'teleport-token');
      var ring = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      ring.setAttribute('cx', tk.x / 100 * tw);
      ring.setAttribute('cy', tk.y / 100 * th);
      ring.setAttribute('r', E.RESERVE.teleportRange);
      ring.setAttribute('class', 'teleport-token-range');
      g.appendChild(ring);
      var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      dot.setAttribute('cx', tk.x / 100 * tw);
      dot.setAttribute('cy', tk.y / 100 * th);
      dot.setAttribute('r', 0.5);
      dot.setAttribute('class', 'teleport-token-dot');
      g.appendChild(dot);
      var label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      label.setAttribute('x', tk.x / 100 * tw + 0.7);
      label.setAttribute('y', tk.y / 100 * th - 0.7);
      label.setAttribute('class', 'teleport-token-label');
      label.textContent = 'TH';
      g.appendChild(label);
      svg.appendChild(g);
    });

    // Aperçu d'arrivée de réserve : position proposée + raisons de refus.
    if (state.ui.reserveArrival && state.ui.reserveArrival.pos) {
      var rp = state.ui.reserveArrival.pos;
      var rUnit = b.units.find(function (u) { return u.id === state.ui.reserveArrival.unitId; });
      var rFacts = rUnit ? arrivalFactsFor(b, rUnit, rp, state.ui.reserveArrival.mode) : null;
      var rOk = rFacts ? E.arrivalViolations(rFacts).length === 0 : false;
      var preview = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      preview.setAttribute('class', 'reserve-preview ' + (rOk ? 'ok' : 'bad'));
      var pCircle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      pCircle.setAttribute('cx', rp.x / 100 * tw);
      pCircle.setAttribute('cy', rp.y / 100 * th);
      pCircle.setAttribute('r', rUnit ? Math.max(0.8, unitFootprint(rUnit, tw, th).halfW) : 1);
      pCircle.setAttribute('class', 'reserve-preview-ring');
      preview.appendChild(pCircle);
      var pLabel = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      pLabel.setAttribute('x', rp.x / 100 * tw + 0.8);
      pLabel.setAttribute('y', rp.y / 100 * th - 0.8);
      pLabel.setAttribute('class', 'reserve-preview-label');
      pLabel.textContent = (rOk ? 'Arrivée légale' : 'Arrivée refusée') + (rFacts && rFacts.mode === 'deepstrike' ? ' (Deep Strike)' : (rFacts && rFacts.mode === 'teleport' ? ' (Teleport Homer)' : ' (Ingress)'));
      preview.appendChild(pLabel);
      svg.appendChild(preview);
    }

    // units
    b.units.forEach(function (u) {
      if (!isAlive(u)) return;
      if (u.offTable) return; // en réserve : invisible sur la carte, listée dans le panneau Réserves

      if (isAttachedLeader(u)) return; // leader intégré au marqueur de la garde du corps
      var cls = 'marker marker-unit ' + (u.side === 'SM' ? 'marker-sm' : 'marker-tyr');
      var canDrag = ((b.phase === 'deploy' && u.side === 'SM') || (b.phase === 'player' && b.playerStep === 'move' && u.side === 'SM' && !u.turn.fellBack && !u.turn.charged && !b.pending && (function(){ var baseM=getMove(u); var modeNow=state.ui.moveMode||'move'; var maxT=baseM; if(modeNow==='advance'){ var adv=(u.turn&&(u.turn._advanceRoll||u.turn.advanceRoll))||0; if(!adv) return true; maxT=baseM+adv; } return (maxT - ((u.turn&&u.turn.movedInches)||0)) > 0.05; })()));
      if (canDrag) cls += ' draggable';
      if (state.ui.selectedUnitId === u.id) cls += ' selected-marker';
      var mark = el('div', { className: cls });
      mark.style.left = u.pos.x + '%';
      mark.style.top = u.pos.y + '%';
      mark.title = uName(u);
      mark.dataset.unitId = u.id;
      // icône indicative par type, dans une zone libre collée à l'unité (pas une figurine)
      var iconOff = (iconOffsets && iconOffsets[u.id]) || { dx: 0, dy: 0 };
      mark.appendChild(renderUnitIcon(u, iconOff.dx, iconOff.dy));

      var begin = function (evt, pointerId) {
        if (state.ui.drag) return;
        if (!evt || !isFinite(evt.clientX) || !isFinite(evt.clientY)) return;
        state.ui.selectedUnitId = u.id;
        state.ui.moveUnitId = u.id;
        state.ui.moveMode = state.ui.moveMode || 'move';
        state.ui._didDrag = false;
        state.ui._dragStarted = false;
        // store pending drag; actual drag starts after threshold
        state.ui._pendingDrag = { unitId: u.id, pointerId: pointerId, boardEl: board, startClientX: evt.clientX, startClientY: evt.clientY, mark: mark };
        if (evt.pointerId !== undefined && mark.setPointerCapture) {
          try { mark.setPointerCapture(evt.pointerId); } catch (e) {}
        }
        bindDragListeners();
      };
      if (canDrag) {
        mark.addEventListener('pointerdown', function (evt) { begin(evt, evt.pointerId); });
        mark.addEventListener('mousedown', function (evt) {
          if (evt.button !== 0) return;
          if (window.PointerEvent) return;
          begin(evt, 'mouse');
        });
      }
      mark.addEventListener('click', function (evt) {
        evt.stopPropagation();
        // Firefox : ne pas supprimer la sélection si un pointerup a déjà rendu.
        // Seul un vrai drag annule la sélection.
        if (state.ui._didDrag) { state.ui._didDrag = false; return; }
        if (state.ui.drag) return; // sélection effective à la fin du drag
        if (state.ui._pendingDrag) {
          state.ui._pendingDrag = null;
          state.ui._dragStarted = false;
        }
        state.ui.selectedUnitId = u.id;
        state.ui.moveUnitId = u.id;
        save(); render();
      });
      board.appendChild(mark);

      var lbl = el('div', { className: 'marker-label', text: shortName(uName(u)) });
      lbl.dataset.unitId = u.id;
      lbl.style.left = u.pos.x + '%';
      lbl.style.top = (u.pos.y + 4) + '%';
      board.appendChild(lbl);
    });

    // drag origin ghost marker
    if (state.ui.drag) {
      var dragU = b.units.find(function (u) { return u.id === state.ui.drag.unitId; });
      if (dragU) {
        var ghostM = el('div', { className: 'marker marker-unit marker-ghost ' + (dragU.side === 'SM' ? 'marker-sm' : 'marker-tyr'), text: dragU.side === 'SM' ? '■' : '▲' });
        ghostM.style.left = state.ui.drag.startPos.x + '%';
        ghostM.style.top = state.ui.drag.startPos.y + '%';
        board.appendChild(ghostM);
        var ghostLbl = el('div', { className: 'marker-label', text: 'départ' });
        ghostLbl.style.left = state.ui.drag.startPos.x + '%';
        ghostLbl.style.top = (state.ui.drag.startPos.y + 4) + '%';
        board.appendChild(ghostLbl);
      }
    }

    // drag distance overlay
    var distLabel = el('div', { className: 'drag-info', id: 'drag-info', text: '' });
    board.appendChild(distLabel);

    board.addEventListener('click', function (evt) {
      if (state.ui._didDrag) { state.ui._didDrag = false; return; }
      if (state.ui._suppressBoardClickUntil && Date.now() < state.ui._suppressBoardClickUntil) return;
      if (state.ui.drag || state.ui._pendingDrag) return;
      handleBoardClick(evt, board);
    });

    // pointer handlers (window-level for reliability)
    function onDragMove(evt) {
      if (!evt || !isFinite(evt.clientX) || !isFinite(evt.clientY)) return;
      var pending = state.ui._pendingDrag;
      var drag = state.ui.drag;
      if (!drag && pending) {
        if (pending.pointerId !== undefined && evt.pointerId !== undefined && evt.pointerId !== pending.pointerId) return;
        if (!isFinite(pending.startClientX) || !isFinite(pending.startClientY)) return;
        var dx0 = evt.clientX - pending.startClientX;
        var dy0 = evt.clientY - pending.startClientY;
        if (Math.sqrt(dx0*dx0 + dy0*dy0) < 6) return;
        var b0 = state.battle;
        var u0 = b0 && b0.units.find(function (u) { return u.id === pending.unitId; });
        if (!u0) return;
        startDrag(pending.unitId, pending.pointerId, pending.boardEl);
        drag = state.ui.drag;
        state.ui._dragStarted = true;
        state.ui._pendingDrag = null;
        render(); // draw circle/ghost/ruler (renderBoard rebinds listeners)
        // Le render() remplace le marqueur qui détenait la capture pointeur mobile.
        var newMark = document.querySelector('.marker-unit[data-unit-id="' + drag.unitId + '"]');
        if (newMark && newMark.setPointerCapture && evt.pointerId !== undefined) {
          try { newMark.setPointerCapture(evt.pointerId); } catch (e) {}
        }
      }
      if (!drag) return;
      if (drag.pointerId !== undefined && evt.pointerId !== undefined && evt.pointerId !== drag.pointerId) return;
      var b2 = state.battle;
      if (!b2) return;
      var unit = b2.units.find(function (u) { return u.id === drag.unitId; });
      if (!unit) return;
      var boardEl = document.getElementById('game-board') || board;
      var infoEl = document.getElementById('drag-info') || distLabel;
      var rawEventPos = boardPosFromEvent(evt, boardEl);
      if (!rawEventPos) return;
      var snappedPos = snapPos(rawEventPos);
      if (!snappedPos) return;
      var pos = clampDragPosition(b2, unit, drag, snappedPos);
      if (!pos) return;
      unit.pos = { x: pos.x, y: pos.y };
      syncAttachedLeaders(b2, unit);
      // Ne pas collisionner avec data-unit-id : sélection sur .marker-unit, socles SVG séparés.
      var marker = boardEl.querySelector('.marker-unit[data-unit-id="' + unit.id + '"]');
      if (marker) { marker.style.left = unit.pos.x + '%'; marker.style.top = unit.pos.y + '%'; }
      var lbl = boardEl.querySelector('.marker-label[data-unit-id="' + unit.id + '"]');
      if (lbl) { lbl.style.left = unit.pos.x + '%'; lbl.style.top = (unit.pos.y + 4) + '%'; }
      // Déplacer aussi les socles exacts en direct, pas seulement l'icône.
      var dcxIn = (unit.pos.x / 100) * TW();
      var dcyIn = (unit.pos.y / 100) * TH();
      var movingBases = [unit.id]; // les bases Leader sont rendues dans le cluster du garde du corps
      movingBases.forEach(function (movingId) {
        var svgBase = boardEl.querySelector('svg.board-grid [data-base-for="' + movingId + '"]');
        if (!svgBase) return;
        var ocxIn = parseFloat(svgBase.getAttribute('data-cx')) || 0;
        var ocyIn = parseFloat(svgBase.getAttribute('data-cy')) || 0;
        svgBase.setAttribute('transform', 'translate(' + (dcxIn - ocxIn) + ' ' + (dcyIn - ocyIn) + ')');
      });
      var planNow = state.ui._plan || null;
      var dx2 = (unit.pos.x - drag.startPos.x) / 100 * TW();
      var dy2 = (unit.pos.y - drag.startPos.y) / 100 * TH();
      var distNow = planNow && planNow.ok ? planNow.distance : Math.sqrt(dx2 * dx2 + dy2 * dy2);
      var baseM2 = getMove(unit);
      var modeNow2 = drag.mode || 'move';
      var maxTotal2 = baseM2;
      if (modeNow2 === 'advance') { var adv2 = (unit.turn && (unit.turn._advanceRoll || unit.turn.advanceRoll)) || 0; maxTotal2 = adv2 ? (baseM2 + adv2) : 0; }
      var remaining2 = planNow && isFinite(planNow.remaining) ? planNow.remaining : Math.max(0, maxTotal2 - ((unit.turn && unit.turn.movedInches) || 0));
      var info;
      if (planNow && !planNow.ok) info = 'Mouvement refusé : ' + planNow.error;
      else info = 'Trajet: ' + distNow.toFixed(1) + '" | restant: ' + Math.max(0, remaining2 - distNow).toFixed(1) + '" / ' + maxTotal2.toFixed(1) + '"' + (planNow && planNow.truncated ? ' | tronqué au budget' : '') + (planNow && planNow.routed ? ' | détour terrain' : '');
      if (b2.phase === 'player' && modeNow2 === 'advance' && !(unit.turn && (unit.turn._advanceRoll || unit.turn.advanceRoll))) info = "Lancez le D6 d'avance avant de déplacer.";
      infoEl.textContent = info;
      var svgEl = boardEl.querySelector('svg.board-grid');
      if (svgEl) {
        var ocx = (drag.startPos.x / 100) * TW();
        var ocy = (drag.startPos.y / 100) * TH();
        var dcx = (unit.pos.x / 100) * TW();
        var dcy = (unit.pos.y / 100) * TH();
        var ln = svgEl.querySelector('.move-line');
        if (ln) { ln.setAttribute('x1', ocx); ln.setAttribute('y1', ocy); ln.setAttribute('x2', dcx); ln.setAttribute('y2', dcy); }
        var gh = svgEl.querySelector('.move-ghost');
        if (gh) { gh.setAttribute('cx', dcx); gh.setAttribute('cy', dcy); }
        var tl = svgEl.querySelector('.move-dist-label');
        if (tl) { tl.setAttribute('x', (ocx+dcx)/2 + 0.8); tl.setAttribute('y', (ocy+dcy)/2 - 0.8); tl.textContent = distNow.toFixed(1) + '"'; }
      }
      state.ui._didDrag = true;
      evt.preventDefault();
    }
    function unbindDragListeners() {
      releaseDragListeners();
    }
    function onDragUp(evt) {
      var pending = state.ui._pendingDrag;
      var drag = state.ui.drag;
      if (drag) {
        if (drag.pointerId !== undefined && evt.pointerId !== undefined && evt.pointerId !== drag.pointerId) return;
        unbindDragListeners();
        state.ui._pendingDrag = null;
        state.ui._suppressBoardClickUntil = Date.now() + 400;
        endDrag(evt);
        return;
      }
      if (pending) {
        if (pending.pointerId !== undefined && evt.pointerId !== undefined && evt.pointerId !== pending.pointerId) return;
        unbindDragListeners();
        state.ui._pendingDrag = null;
        state.ui._dragStarted = false;
        state.ui._suppressBoardClickUntil = Date.now() + 400;
        state.ui.selectedUnitId = pending.unitId;
        state.ui.moveUnitId = pending.unitId;
        // Ne pas re-render avant `click` : sur Firefox, retirer la marque avant
        // `click` empêchait la sélection. Le `click` du marker sélectionne + render.
        save(); return;
      }
      unbindDragListeners();
    }
    function onDragCancel() {
      if (state.ui.drag || state.ui._pendingDrag) {
        abortDrag();
        render();
      }
    }
    function bindDragListeners() {
      unbindDragListeners();
      var listeners = { move: onDragMove, up: onDragUp, cancel: onDragCancel };
      _activeDragListeners = listeners;
      window.addEventListener('pointermove', listeners.move);
      window.addEventListener('pointerup', listeners.up);
      window.addEventListener('pointercancel', listeners.cancel);
      window.addEventListener('mousemove', listeners.move);
      window.addEventListener('mouseup', listeners.up);
      document.addEventListener('pointermove', listeners.move);
      document.addEventListener('pointerup', listeners.up);
      document.addEventListener('pointercancel', listeners.cancel);
      document.addEventListener('mousemove', listeners.move);
      document.addEventListener('mouseup', listeners.up);
    }
    if (state.ui.drag || state.ui._pendingDrag) {
      bindDragListeners();
    }

    // cancel drag button
    if (state.ui.drag) {
      card.appendChild(btn('Annuler le déplacement', { className: 'danger ghost', onClick: function () { cancelDrag(); } }));
    }

    viewport.appendChild(board);
    if (isMapFullscreen()) {
      var boardStage = el('div', { className: 'board-stage' });
      boardStage.appendChild(viewport);
      card.appendChild(boardStage);
    } else {
      card.appendChild(viewport);
    }
    bindBoardZoom(viewport, board);
    return card;
  }

  function zoomBy(factor) {
    if (state.ui.mapLocked) return;
    state.ui.zoom = E.clamp((state.ui.zoom || 1) * factor, 0.5, 4);
    saveUi();
    render();
  }

  /**
   * Zoom/pan de la table : pinch à deux doigts, boutons, glisser le fond.
   * Molette retirée.
   * Le CSS transform du board est appliqué en direct (sans re-render) pour
   * rester fluide ; le re-render ne le remet qu'au prochain `render()`.
   */
  function bindBoardZoom(viewport, board) {
    var z = state.ui.zoom || 1;
    var px = state.ui.panX || 0;
    var py = state.ui.panY || 0;

    function apply() {
      board.style.transformOrigin = '0 0';
      board.style.transform = 'translate(' + px + 'px,' + py + 'px) scale(' + z + ')';
      state.ui.zoom = z; state.ui.panX = px; state.ui.panY = py;
      var mapCard = viewport.closest ? viewport.closest('.map-card') : viewport.parentNode;
      var zl = mapCard && mapCard.querySelector('.zoom-row .muted');
      if (zl) zl.textContent = '×' + z.toFixed(2);
    }
    apply();

    // Molette retirée. Zoom via pinch ou boutons.

    // pince à deux doigts
    var pointers = {};
    var pinchStart = null;
    viewport.addEventListener('pointerdown', function (evt) {
      if (state.ui.mapLocked) return;
      if (evt.pointerType === 'mouse') return;
      pointers[evt.pointerId] = { x: evt.clientX, y: evt.clientY };
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b2 = pointers[ids[1]];
        pinchStart = { dist: Math.hypot(a.x - b2.x, a.y - b2.y), z: z, cx: (a.x + b2.x) / 2, cy: (a.y + b2.y) / 2, px: px, py: py };
      }
    });
    viewport.addEventListener('pointermove', function (evt) {
      if (state.ui.mapLocked || !pointers[evt.pointerId]) return;
      pointers[evt.pointerId] = { x: evt.clientX, y: evt.clientY };
      var ids = Object.keys(pointers);
      if (ids.length !== 2 || !pinchStart) return;
      var a = pointers[ids[0]], b2 = pointers[ids[1]];
      var d = Math.hypot(a.x - b2.x, a.y - b2.y);
      if (pinchStart.dist < 1) return;
      var nz = E.clamp(pinchStart.z * (d / pinchStart.dist), 0.5, 4);
      var rect = viewport.getBoundingClientRect();
      var mx = (pinchStart.cx - rect.left - pinchStart.px) / pinchStart.z;
      var my = (pinchStart.cy - rect.top - pinchStart.py) / pinchStart.z;
      px = pinchStart.cx - rect.left - mx * nz;
      py = pinchStart.cy - rect.top - my * nz;
      z = nz;
      apply();
      evt.preventDefault();
    });
    function releasePointer(evt) {
      delete pointers[evt.pointerId];
      if (Object.keys(pointers).length < 2) pinchStart = null;
      if (!state.ui.mapLocked) saveUiThrottled();
    }
    viewport.addEventListener('pointerup', releasePointer);
    viewport.addEventListener('pointercancel', releasePointer);

    // pan : glisser le fond de la table (pas sur une unité)
    var pan = null;
    viewport.addEventListener('pointerdown', function (evt) {
      if (state.ui.mapLocked) return;
      if (evt.pointerType === 'mouse' && evt.button !== 0) return;
      if (evt.target.closest && evt.target.closest('.marker')) return;
      if (Object.keys(pointers).length > 1) return;
      pan = { x: evt.clientX, y: evt.clientY, px: px, py: py, moved: false };
    });
    viewport.addEventListener('pointermove', function (evt) {
      if (state.ui.mapLocked || !pan) return;
      var dx = evt.clientX - pan.x, dy = evt.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) < 6) return;
      pan.moved = true;
      px = pan.px + dx;
      py = pan.py + dy;
      apply();
    });
    function endPan() {
      if (pan && pan.moved) { saveUiThrottled(); if (state.ui._suppressBoardClickUntil) state.ui._suppressBoardClickUntil = Date.now() + 300; }
      pan = null;
    }
    viewport.addEventListener('pointerup', endPan);
    viewport.addEventListener('pointercancel', endPan);
    viewport.addEventListener('pointerleave', endPan);
  }

  var _zoomSaveTimer = null;
  function saveUiThrottled() {
    if (_zoomSaveTimer) return;
    _zoomSaveTimer = setTimeout(function () { _zoomSaveTimer = null; saveUi(); }, 400);
  }


  function renderPendingPanel(b) {
    var p = b.pending;
    var box = el('div', { className: 'card pending-card' });
    box.appendChild(el('h2', { text: 'Jet de dés requis (joueur)' }));
    box.appendChild(el('p', { text: p.stageLabel + ' — ' + p.count + ' dé(s) demandé(s).' }));
    if (p.kind === 'hit') box.appendChild(el('p', { className: 'small muted', text: 'Arme: ' + p.weaponName + ' | Touche sur ' + p.hitOn + '+ | Attaques: ' + p.attacks }));
    if (p.kind === 'wound') box.appendChild(el('p', { className: 'small muted', text: 'Blessure sur ' + p.woundOn + '+ | Touches réussies: ' + p.hits }));
    if (p.kind === 'save') box.appendChild(el('p', { className: 'small muted', text: 'Sauvegarde sur ' + p.effSave + '+ | Blessures à sauver: ' + p.count }));
    if (p.kind === 'charge') box.appendChild(el('p', { className: 'small muted', text: 'Distance: ' + p.dist.toFixed(1) + '" | Besoin de ' + Math.ceil(p.dist) + '+ sur 2D6.' }));
    if (p.kind === 'moral') box.appendChild(el('p', { className: 'small muted', text: 'Cd requis: ' + p.ld + '+ sur ' + (p.count >= 3 ? '3D6 (Synapse)' : '2D6') + '.' }));

    var row = el('div', { className: 'row' });
    var input = el('input', { type: 'text', className: 'input', placeholder: p.count > 1 ? 'ex: 2 5 6' : 'ex: 4', value: state.ui.pendingInput || '' });
    input.addEventListener('input', function () { state.ui.pendingInput = input.value; });
    row.appendChild(input);
    row.appendChild(btn('Valider les dés', { className: 'primary', onClick: function () { state.ui.pendingInput = input.value; submitPendingRoll(); } }));
    box.appendChild(row);
    box.appendChild(el('p', { className: 'small muted', text: 'Les jets du joueur sont manuels. Entrez les résultats obtenus sur la table.' }));
    var scrollKey = [p.kind, p.stageLabel, p.count, p.unitId, p.weaponName].join('|');
    var shouldScroll = _pendingScrollKey !== scrollKey;
    _pendingScrollKey = scrollKey;
    // Centre la vue sur le champ de saisie et focus seulement à l'ouverture / changement de jet, pas à toute sélection.
    if (shouldScroll) {
      setTimeout(function () {
        var card = document.querySelector('.pending-card');
        if (!card) return;
        if (typeof card.getClientRects === 'function' && !card.getClientRects().length) return;
        if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
        var inp = card.querySelector('input');
        if (inp && typeof inp.focus === 'function') { try { inp.focus({ preventScroll: true }); } catch (e) { inp.focus(); } }
      }, 0);
    }
    return box;
  }

  function renderUnits(b) {
    var wrap = el('div', { className: 'units-split' });
    // Pas de boutons « tout minimiser / tout déplier » : petite flèche à côté du titre.
    wrap.appendChild(renderUnitList(b, 'SM', 'Mes unités — Flame Bearers'));
    wrap.appendChild(renderUnitList(b, 'TYR', 'Unités Tyranides'));
    return wrap;
  }

  function renderUnitList(b, side, title) {
    var sectionKey = 'list-' + side;
    var card = el('details', { className: 'card unit-list-card unit-list-section ' + (side === 'TYR' ? 'tyr-units' : 'sm-units') });
    card.open = !(state.ui.collapsedSections && state.ui.collapsedSections[sectionKey]);
    card.appendChild(el('summary', { className: 'unit-list-title', text: title }));
    card.addEventListener('toggle', function () {
      if (!state.ui.collapsedSections) state.ui.collapsedSections = {};
      state.ui.collapsedSections[sectionKey] = !card.open;
    });
    var units = b.units.filter(function (u) { return u.side === side && !isAttachedLeader(u); });
    if (!units.length) { card.appendChild(el('p', { className: 'small muted', text: 'Aucune unité.' })); return card; }
    units.forEach(function (u) {
      var ds = getDatasheet(u.datasheetId);
      var alive = isAlive(u);
      var maxW = (u.modelsStart || 0) * (u.woundsPerModel || 0);
      var flags = [];
      if (u.offTable) flags.push(u.reserve && u.reserve.kind === 'repositioned' ? 'En réserve (repositionnée)' : 'En réserve');
      if (u.battleshocked) flags.push('Battleshock');
      if (E.isEngaged(u, b)) flags.push('Engagée');
      if (u.turn && u.turn.advanced) flags.push('A avancé');
      if (u.turn && u.turn.fellBack) flags.push('Repli');
      if (u.turn && u.turn.shot) flags.push('A tiré');
      if (u.turn && u.turn.charged) flags.push('A chargé');
      if (u.turn && u.turn.fought) flags.push('A combattu');
      var attachedLeaders = attachedLeadersOf(b, u.id, true);
      if (attachedLeaders.length) flags.push(attachedLeaders.map(function (leader) { return (leader.leaderRole || 'Leader') + ' : ' + uName(leader) + ' · ' + (leader.woundsRemaining || 0) + '/' + ((leader.modelsStart || 0) * (leader.woundsPerModel || 0)) + ' PV' + (isAlive(leader) ? '' : ' (détruit)'); }).join(', '));
      if (u.enhancement) flags.push('Amél: ' + u.enhancement.name);
      var shownName = uName(u);
      var displayName = (u.side === 'SM' ? '[SM] ' : '[TYR] ') + shownName + (!alive ? ' (DÉTRUITE)' : '');
      var entry = el('details', { className: 'unit-entry' });
      entry.open = !(state.ui.collapsedUnits && state.ui.collapsedUnits[u.id]);
      entry.appendChild(el('summary', { className: 'unit-summary', text: displayName + ' — ' + u.woundsRemaining + ' PV' }));
      entry.addEventListener('toggle', function () {
        if (!state.ui.collapsedUnits) state.ui.collapsedUnits = {};
        state.ui.collapsedUnits[u.id] = !entry.open;
      });
      var row = el('div', { className: 'unit-row ' + (alive ? '' : 'unit-dead') + (state.ui.selectedUnitId === u.id ? ' selected' : '') });
      row.appendChild(el('div', { className: 'unit-name', text: displayName }));
      row.appendChild(el('div', { className: 'small muted', text: modelsAlive(u) + '/' + u.modelsStart + ' figs · ' + u.woundsRemaining + ' PV · ' + (u.offTable ? 'hors table' : '(' + Math.round(u.pos.x) + ',' + Math.round(u.pos.y) + ')') + (flags.length ? ' · ' + flags.join(', ') : '') }));
      var actions = el('div', { className: 'row' });
      actions.appendChild(btn('Détails', { className: 'ghost small-btn', onClick: function () { state.ui.selectedUnitId = state.ui.selectedUnitId === u.id ? null : u.id; render(); } }));
      actions.appendChild(btn('Renommer', { className: 'ghost small-btn', onClick: function () { state.ui.renamingUnitId = state.ui.renamingUnitId === u.id ? null : u.id; render(); } }));
      row.appendChild(actions);
      if (state.ui.renamingUnitId === u.id) {
        var rn = el('div', { className: 'row', style: 'margin-top:6px;' });
        var rnInput = el('input', { type: 'text', className: 'input', value: u.customName || '', placeholder: 'Nom personnalisé (laisser vide = nom normal)' });
        rn.appendChild(rnInput);
        rn.appendChild(btn('OK', { className: 'small-btn primary', onClick: function () {
          u.customName = String(rnInput.value || '').trim();
          var dsForName = getDatasheet(u.datasheetId);
          var officialForRename = officialUnitName((dsForName && dsForName.name) || u.name);
          var siblingCopies = (b.units || []).filter(function (x) { return x.side === u.side && String(x.datasheetId) === String(u.datasheetId); });
          var siblingIdx = siblingCopies.findIndex(function (x) { return x.id === u.id; });
          u.displayName = u.customName || (siblingCopies.length > 1 && siblingIdx >= 0 ? officialForRename + ' #' + (siblingIdx + 1) : officialForRename);
          // Persistance campagne : le nom propre suit l'instance du pool.
          if (state.campaign && window.FFHMCampaign && u.poolInstanceId) {
            var poolEntry = window.FFHMCampaign.entryOf(state.campaign, u.datasheetId, u.poolInstanceId);
            if (poolEntry) { poolEntry.customName = u.customName; saveCampaign(); }
          }
          state.ui.renamingUnitId = null; save(); render();
        } }));
        rn.appendChild(btn('Annuler', { className: 'small-btn ghost', onClick: function () { state.ui.renamingUnitId = null; render(); } }));
        row.appendChild(rn);
      }
      if (state.ui.selectedUnitId === u.id && ds) row.appendChild(renderUnitDetail(b, u, ds));
      entry.appendChild(row);
      // Édition manuelle des PV : bouton edit -> champ modifiable, sinon inchangé.
      var wrow = el('div', { className: 'row wounds-row' });
      wrow.appendChild(el('span', { className: 'small', text: 'PV: ' + u.woundsRemaining + (maxW ? '/' + maxW : '') }));
      if (state.ui.editWoundsId === u.id) {
        var inp = el('input', { type: 'number', className: 'input wounds-input', value: String(u.woundsRemaining), min: '0', max: String(maxW) });
        inp.style.width = '6rem';
        wrow.appendChild(inp);
        wrow.appendChild(btn('OK', { className: 'small-btn', onClick: function () {
          var v = parseInt(inp.value, 10);
          if (isFinite(v)) u.woundsRemaining = Math.max(0, maxW ? Math.min(v, maxW) : v);
          u.status = u.woundsRemaining > 0 ? 'active' : 'destroyed';
          state.ui.editWoundsId = null; save(); render();
        } }));
        wrow.appendChild(btn('Annuler', { className: 'small-btn ghost', onClick: function () { state.ui.editWoundsId = null; render(); } }));
      } else {
        wrow.appendChild(btn('edit', { className: 'ghost small-btn', onClick: function () { state.ui.editWoundsId = u.id; render(); } }));
      }
      entry.appendChild(wrow);
      card.appendChild(entry);
    });
    return card;
  }

  function renderUnitDetail(b, u, ds) {
    var box = el('div', { className: 'unit-detail' });
    if (ds.models && ds.models[0]) {
      var m = ds.models[0];
      var stats = el('div', { className: 'statline' });
      ['M','T','SV','W','LD','OC','INV'].forEach(function (k) { if (m[k] === undefined) return; stats.appendChild(el('span', { className: 'stat', text: k + ':' + (m[k] === null ? '-' : m[k]) })); });
      box.appendChild(stats);
    }
    (ds.weapons || []).forEach(function (w) {
      var line = w.type === 'Ranged' ? (w.name + ' [Tir] P:' + w.range + ' A:' + w.A + ' CT:' + (w.BS||'-') + ' F:' + w.S + ' PA:' + w.AP + ' D:' + w.D) : (w.name + ' [Mêlée] A:' + w.A + ' CC:' + (w.WS||'-') + ' F:' + w.S + ' PA:' + w.AP + ' D:' + w.D);
      box.appendChild(el('div', { className: 'small', text: line + ((w.keywords && w.keywords.length) ? ' [' + w.keywords.join(', ') + ']' : '') }));
    });
    (ds.abilities || []).forEach(function (a) {
      var txt = (typeof a === 'string') ? a : ('[' + (a.phase || 'all') + '] ' + a.name + ': ' + a.text);
      box.appendChild(el('div', { className: 'small muted', text: '• ' + txt }));
    });
    if (u.enhancement) box.appendChild(el('div', { className: 'small', text: 'Amélioration: ' + u.enhancement.name + ' — ' + u.enhancement.effect }));
    if (ds.ai) box.appendChild(el('div', { className: 'small muted', text: 'IA: ' + (ds.ai.priority || []).join(' / ') }));
    return box;
  }

  function renderActions(b) {
    var card = el('div', { className: 'card' });
    card.appendChild(el('h2', { text: 'Actions' }));
    var row = el('div', { className: 'row wrap' });

    if (b.phase === 'deploy') {
      row.appendChild(btn('Valider le déploiement', { className: 'primary', onClick: startBattleFromDeploy }));
    } else if (b.phase === 'tyranid') {
      var already = b.tyrPhaseResolvedRound === b.round;
      if (b._fightResponse) row.appendChild(el('span', { className: 'small muted', text: 'Riposte SM en attente : résolvez le combat ci-dessous.' }));
      row.appendChild(btn(already ? 'Phase Tyranide simulée' : 'Simuler la phase Tyranide', { className: 'primary', disabled: already || !!b.pending || !!b._fightResponse, onClick: runTyranidPhase }));
      row.appendChild(btn('Passer à la phase Joueur', { className: '', disabled: !already || !!b.pending, onClick: endTyranidTurn }));
    } else if (b.phase === 'player') {
      row.appendChild(btn(nextStepLabel(b.playerStep), { className: 'primary', disabled: !!b.pending, onClick: nextPlayerStep }));
      if (b.playerStep === 'move') row.appendChild(btn("Annuler mouvement (unité sélectionnée)", { className: 'ghost', disabled: !!b.pending, onClick: function () { var uid = state.ui.moveUnitId || state.ui.selectedUnitId; if (uid) undoLastMoveForUnit(uid); } }));
    } else if (b.phase === 'end') {
      row.appendChild(el('span', { className: 'muted', text: 'Bataille terminée.' }));
    }
    row.appendChild(btn('Nouvelle bataille', { className: 'ghost danger', onClick: function () { if (window.confirm('Abandonner la bataille en cours ?')) resetBattle(); } }));
    card.appendChild(row);

    if (b._fightResponse && !b.pending) {
      card.appendChild(renderFightPanel(b));
    } else if (b.phase === 'player' && !b.pending) {
      if (b.playerStep === 'move') card.appendChild(renderMovePanel(b));
      if (b.playerStep === 'shoot') card.appendChild(renderShootPanel(b));
      if (b.playerStep === 'charge') card.appendChild(renderChargePanel(b));
      if (b.playerStep === 'fight') card.appendChild(renderFightPanel(b));
    }
    return card;
  }

  function nextStepLabel(step) {
    if (step === 'move') return 'Passer au Tir';
    if (step === 'shoot') return 'Passer aux Charges';
    if (step === 'charge') return 'Passer au Combat';
    if (step === 'fight') return 'Passer au Moral / Fin du tour';
    if (step === 'done') return 'Score & tour suivant';
    return 'Suivant';
  }

  function renderMovePanel(b) {
    var box = el('div', { className: 'subcard' });
    box.appendChild(el('h3', { text: 'Mouvement' }));
    box.appendChild(el('p', { className: 'small muted', text: 'Sélectionnez un mode puis glissez-déposez l\'unité SM sur la grille. Pour Avance, lancez d\'abord le D6 (manuel).' }));
    var modeRow = el('div', { className: 'row wrap' });
    [['move','Mouvement normal'],['advance','Avance (M+D6)'],['fallback','Repli']].forEach(function (m) {
      modeRow.appendChild(btn(m[1], { className: (state.ui.moveMode === m[0] ? 'primary small-btn' : 'small-btn'), onClick: function () { state.ui.moveMode = m[0]; render(); } }));
    });
    box.appendChild(modeRow);

    var smUnits = b.units.filter(function (u) { return u.side === 'SM' && isAlive(u) && !u.offTable && !isAttachedLeader(u); });
    var sel = el('select', { className: 'input' });
    smUnits.forEach(function (u) { sel.appendChild(el('option', { value: u.id, text: uName(u) + (u.turn._advanceRoll ? ' (avance D6=' + u.turn._advanceRoll + ')' : '') })); });
    if (state.ui.selectedUnitId) sel.value = state.ui.selectedUnitId;
    sel.addEventListener('change', function () { state.ui.selectedUnitId = sel.value; state.ui.moveUnitId = sel.value; });
    box.appendChild(field('Unité à déplacer', sel));

    var row = el('div', { className: 'row' });
    row.appendChild(btn("Lancer D6 Avance (manuel)", { className: 'small-btn', onClick: function () {
      var uid = sel.value;
      state.ui.selectedUnitId = uid; state.ui.moveUnitId = uid; state.ui.moveMode = 'advance';
      startAdvanceRoll(b, uid);
    } }));
    row.appendChild(btn("Annuler dernier mouvement de l'unité", { className: 'small-btn ghost', onClick: function () {
      var uid = sel.value;
      undoLastMoveForUnit(uid);
    } }));
    box.appendChild(row);
    box.appendChild(el('div', { className: 'small muted', text: "Glisse l'unité sur la table (cercle = mouvement restant). Tu peux bouger en plusieurs fois tant qu'il reste du mouvement." }));
    return box;
  }

  function renderShootPanel(b) {
    var box = el('div', { className: 'subcard' });
    box.appendChild(el('h3', { text: 'Tir (jets manuels: touche puis blessure)' }));
    var smUnits = b.units.filter(function (u) { return u.side === 'SM' && isAlive(u) && !u.offTable && !isAttachedLeader(u); });
    var tyrUnits = b.units.filter(function (u) { return u.side === 'TYR' && isAlive(u) && !u.offTable && !isAttachedLeader(u); });
    if (!smUnits.length || !tyrUnits.length) { box.appendChild(el('p', { className: 'small muted', text: 'Aucune cible.' })); return box; }
    var atkSel = el('select', { className: 'input' });
    smUnits.forEach(function (u) { atkSel.appendChild(el('option', { value: u.id, text: uName(u) + (u.turn.shot ? ' (a tiré)' : '') })); });
    var wepSel = el('select', { className: 'input' });
    var tgtSel = el('select', { className: 'input' });
    tyrUnits.forEach(function (u) { tgtSel.appendChild(el('option', { value: u.id, text: uName(u) })); });
    function refreshWeapons() { clear(wepSel); var u=b.units.find(function(x){return x.id===atkSel.value;}); var choices=weaponChoices(u,b,'Ranged'); choices.forEach(function(choice){ wepSel.appendChild(el('option',{value:choice.value,text:choice.label+' ('+choice.weapon.range+', A'+choice.weapon.A+')'})); }); if(!wepSel.firstChild) wepSel.appendChild(el('option',{value:'-1',text:'Aucune arme de tir'})); }
    atkSel.addEventListener('change', refreshWeapons); refreshWeapons();
    box.appendChild(field('Attaquant', atkSel));
    box.appendChild(field('Arme', wepSel));
    box.appendChild(field('Cible', tgtSel));
    box.appendChild(btn('Déclarer le tir', { className: 'primary', onClick: function () {
      var res = startPlayerAttack(b, atkSel.value, tgtSel.value, wepSel.value);
      if (!res.ok) { logEvent(b, res.error); save(); render(); }
    }}));
    return box;
  }

  function renderChargePanel(b) {
    var box = el('div', { className: 'subcard' });
    box.appendChild(el('h3', { text: 'Charge (2D6 manuel)' }));
    var smUnits = b.units.filter(function (u) { return u.side === 'SM' && isAlive(u) && !u.offTable && !isAttachedLeader(u) && E.canCharge(u,b); });
    var tyrUnits = b.units.filter(function (u) { return u.side === 'TYR' && isAlive(u) && !u.offTable && !isAttachedLeader(u); });
    if (!smUnits.length || !tyrUnits.length) { box.appendChild(el('p', { className: 'small muted', text: 'Aucune charge possible.' })); return box; }
    var atkSel = el('select', { className: 'input' }); smUnits.forEach(function (u) { atkSel.appendChild(el('option',{value:u.id,text:uName(u)})); });
    var tgtSel = el('select', { className: 'input' });
    function refreshT() { clear(tgtSel); var a=b.units.find(function(x){return x.id===atkSel.value;}); tyrUnits.forEach(function(u){ tgtSel.appendChild(el('option',{value:u.id,text:uName(u)+' ('+ (a?(isFinite(unitEdgeInches(a,u))?unitEdgeInches(a,u).toFixed(1):'?'):'?') +'")'})); }); }
    atkSel.addEventListener('change', refreshT); refreshT();
    box.appendChild(field('Unité', atkSel));
    box.appendChild(field('Cible', tgtSel));
    box.appendChild(btn('Déclarer la charge', { className: 'primary', onClick: function () { var res = startPlayerCharge(b, atkSel.value, tgtSel.value); if (!res.ok) { logEvent(b, res.error); save(); render(); } } }));
    return box;
  }

  function renderFightPanel(b) {
    var box = el('div', { className: 'subcard' });
    var resp = b._fightResponse || null;
    box.appendChild(el('h3', { text: resp ? 'Riposte en mêlée (1 attaque)' : 'Combat (jets manuels: touche puis blessure)' }));
    if (resp) {
      var def = b.units.find(function (u) { return u.id === resp.defenderId; });
      var ag = b.units.find(function (u) { return u.id === resp.attackerId; });
      box.appendChild(el('p', { className: 'small', text: (def ? uName(def) : 'Unité') + ' peut riposter contre ' + (ag ? uName(ag) : "l'attaquant") + '. Une seule riposte, puis la phase continue.' }));
    }
    var smUnits = b.units.filter(function (u) { return u.side === 'SM' && isAlive(u) && !u.offTable && !isAttachedLeader(u) && E.canFight(u,b); });
    if (resp) smUnits = smUnits.filter(function (u) { return u.id === resp.defenderId; });
    if (!smUnits.length) {
      box.appendChild(el('p', { className: 'small muted', text: resp ? 'Aucune riposte SM possible (unité détruite, non engagée ou déjà activée).' : 'Aucune unité SM engagée à activer.' }));
      if (resp) {
        box.appendChild(btn('Continuer', { className: 'primary small-btn', onClick: function () { clearFightResponse(b, true); save(); if (resp.resumeTyr) continueTyranidPhase(); else render(); } }));
      }
      return box;
    }
    var atkSel = el('select', { className: 'input' }); smUnits.forEach(function (u) { atkSel.appendChild(el('option',{value:u.id,text:uName(u)})); });
    var wepSel = el('select', { className: 'input' });
    var tgtSel = el('select', { className: 'input' });
    function refreshT() { clear(tgtSel); var a=b.units.find(function(x){return x.id===atkSel.value;}); var targets=a?E.engagedWith(a,b).filter(isAlive).filter(function(u){return !isAttachedLeader(u);}):[]; if (resp && resp.attackerId) { targets.sort(function(x,y){ return (x.id===resp.attackerId?-1:0) - (y.id===resp.attackerId?-1:0); }); }
      targets.forEach(function(u){ tgtSel.appendChild(el('option',{value:u.id,text:uName(u)})); }); if(!tgtSel.firstChild) tgtSel.appendChild(el('option',{value:'',text:'Aucune cible engagée'})); }
    function refreshWeapons() { clear(wepSel); var a=b.units.find(function(x){return x.id===atkSel.value;}); var choices=weaponChoices(a,b,'Melee'); choices.forEach(function(choice){ wepSel.appendChild(el('option',{value:choice.value,text:choice.label})); }); if(!wepSel.firstChild) wepSel.appendChild(el('option',{value:'-1',text:'Aucune arme de mêlée'})); }
    atkSel.addEventListener('change', function () { refreshT(); refreshWeapons(); }); refreshT(); refreshWeapons();
    if (resp && resp.attackerId) { for (var i=0;i<tgtSel.options.length;i++){ if (tgtSel.options[i].value === resp.attackerId) { tgtSel.value = resp.attackerId; break; } } }
    box.appendChild(field('Attaquant', atkSel));
    box.appendChild(field('Arme', wepSel));
    box.appendChild(field('Cible', tgtSel));
    var btnRow = el('div', { className: 'row wrap' });
    btnRow.appendChild(btn(resp ? "Déclarer la riposte" : "Déclarer l'attaque", { className: 'primary', onClick: function () {
      var a=b.units.find(function(x){return x.id===atkSel.value;}); if(!a){return;}
      if(wepSel.value === '-1'){ logEvent(b,'Aucune arme de mêlée.'); save(); render(); return; }
      var res = startPlayerAttack(b, atkSel.value, tgtSel.value, wepSel.value);
      if (!res.ok) { logEvent(b, res.error); save(); render(); return; }
      if (resp && b.pending) {
        b.pending.isFightResponse = true;
        b.pending.resumeTyrAfterFightResponse = !!resp.resumeTyr;
        clearFightResponse(b, false);
        save(); render();
      }
    }}));
    if (resp) {
      btnRow.appendChild(btn('Ne pas riposter', { className: 'ghost', onClick: function () {
        var defender = b.units.find(function (u) { return u.id === resp.defenderId; });
        if (defender) { E.ensureTurnFlags(defender); defender.turn.fought = true; }
        logEvent(b, (defender ? uName(defender) : 'Unité') + ' ne riposte pas.');
        var resumeTyr = !!resp.resumeTyr;
        clearFightResponse(b, true);
        save();
        if (resumeTyr) continueTyranidPhase(); else render();
      }}));
    }
    box.appendChild(btnRow);
    box.appendChild(el('p', { className: 'small muted', text: resp ? "Après cette riposte, il n'y aura pas d'autre riposte en chaîne (1 attaque = 1 riposte)." : "Si une cible tyranide survit à votre attaque de mêlée, elle riposte automatiquement une seule fois." }));
    return box;
  }
  function field(label, control) { var wrap = el('div', { className: 'field' }); wrap.appendChild(el('label', { className: 'field-label', text: label })); wrap.appendChild(control); return wrap; }


  /* ---------- phase assistant + journal + boot ---------- */

  function renderPhaseAssistant(b) {
    var card = el('div', { className: 'card' });
    card.appendChild(el('h2', { text: 'Assistant de phase' }));
    var phase = b.phase === 'player' ? b.playerStep : b.phase;
    card.appendChild(el('p', { className: 'small muted', text: 'Phase actuelle: ' + phaseLabel(b.phase) + (b.phase === 'player' ? ' / ' + stepLabel(b.playerStep) : '') }));

    // what to do
    var todo = {
      deploy: ['Glisser-déposer vos unités SM dans la zone sud.', 'Vérifier les objectifs.', 'Valider le déploiement.'],
      move: ['Sélectionner une unité SM.', 'Choisir: Mouvement normal, Avance (lancer D6) ou Repli.', 'Glisser l\'unité sur la table (distance max affichée).', 'Annuler si besoin puis valider en relâchant.'],
      shoot: ['Choisir une unité SM éligible (pas engagée, pas repli).', 'Choisir une arme et une cible à portée.', 'Entrer les jets de touche puis de blessure (manuels).'],
      charge: ['Choisir une unité SM éligible (pas avancée/repli/engagée).', 'Choisir une cible à 12".', 'Entrer 2D6 de charge (manuel).'],
      fight: ['Choisir une unité SM engagée.', 'Choisir une cible engagée.', 'Entrer les jets de touche puis blessure (manuels).'],
      moral: ['Les tests sont demandés automatiquement si unité sous moitié.', 'Entrer les 2D6 (3D6 dans la portée de Synapse, manuels).'],
      tyranid: ['Cliquer "Simuler la phase Tyranide".', 'Résoudre les sauvegardes SM si demandées.', 'Puis passer à la phase Joueur.']
    };
    var list = todo[phase] || todo[b.phase] || ['Suivre le journal.'];
    var ul = el('ul', { className: 'list' });
    list.forEach(function (t) { ul.appendChild(el('li', { text: t })); });
    card.appendChild(el('div', { className: 'field-label', text: 'Que faire' }));
    card.appendChild(ul);

    // stratagems
    var detIds = b.smDetachmentIds && b.smDetachmentIds.length ? b.smDetachmentIds : [b.smDetachmentId];
    detIds.forEach(function (detId) {
      var det = getDetachment(detId);
      if (det && det.stratagems && det.stratagems.length) {
        card.appendChild(el('div', { className: 'field-label', text: 'Stratagèmes — ' + det.name }));
        det.stratagems.slice(0, 6).forEach(function (s) {
          card.appendChild(el('div', { className: 'small muted', text: '[' + s.cp + ' CP] ' + s.name + ' (' + (s.phase || '') + ') — ' + (s.effect || '') }));
        });
        if (det.stratagems.length > 6) card.appendChild(el('div', { className: 'small muted', text: '… +' + (det.stratagems.length - 6) + ' autres.' }));
      }
    });

    // unit abilities for selected
    var sel = b.units.find(function (u) { return u.id === state.ui.selectedUnitId; });
    if (sel) {
      var ds = getDatasheet(sel.datasheetId);
      card.appendChild(el('div', { className: 'field-label', text: 'Capacités — ' + sel.name }));
      (ds.abilities || []).forEach(function (a) {
        var txt = (typeof a === 'string') ? a : ('[' + (a.phase || 'all') + '] ' + a.name + ': ' + a.text);
        card.appendChild(el('div', { className: 'small', text: txt }));
      });
    }

    return card;
  }

  function renderJournal(b) {
    var card = el('div', { className: 'card' });
    card.appendChild(el('h2', { text: 'Journal' }));
    var log = el('div', { className: 'log' });
    (b.log || []).slice(0, 50).forEach(function (entry) {
      var row = el('div', { className: 'log-entry' }, [el('span', { className: 'log-time', text: entry.t }), el('span', { className: 'log-text', text: entry.text })]);
      var cands = entry.meta && Array.isArray(entry.meta.candidates) ? entry.meta.candidates : null;
      var metaIntent = entry.meta && entry.meta.intent ? (typeof entry.meta.intent === 'object' ? entry.meta.intent.kind : entry.meta.intent) : null;
      if (metaIntent || (entry.meta && entry.meta.destLabel)) {
        row.appendChild(el('div', { className: 'small muted', text: 'Intention IA : ' + (metaIntent || 'mouvement') + ((entry.meta && entry.meta.destLabel) ? ' → ' + entry.meta.destLabel : '') + ((entry.meta && entry.meta.group) ? ' · groupe ' + entry.meta.group : '') }));
      }
      if (cands && cands.length) {
        var det = el('details', { className: 'log-reasoning' });
        det.appendChild(el('summary', { className: 'small muted', text: 'Raisonnement IA' }));
        cands.forEach(function (c) {
          det.appendChild(el('div', { className: 'small muted', text: '• ' + String(c.kind || '?') + ' (' + (Number(c.score) || 0).toFixed(2) + ') ' + String(c.reason || '') }));
        });
        row.appendChild(det);
      }
      log.appendChild(row);
    });
    card.appendChild(log);
    return card;
  }

  /* ---------- boot ---------- */

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    var doReg = function () { navigator.serviceWorker.register('./sw.js').catch(function () {}); };
    if (document.readyState === 'complete') doReg();
    else window.addEventListener('load', doReg);
  }

  function bootApp() {
    loadUi();
    var saved = loadSaved();
    if (saved && isValidBattle(saved)) {
      state.battle = migrateBattleSave(saved);
      state.screen = 'battle';
      if (state.battle._rngState === undefined || state.battle._rngState === null) state.battle._rngState = E.hashSeed(state.battle.seed || 'seed');
      (state.battle.units || []).forEach(function (u) { if (!u.turn) E.beginTurnFlags(u); if (u.battleshocked === undefined) u.battleshocked = false; });
      if (!state.battle.playerStep) state.battle.playerStep = 'move';
    }
    // campagne persistante
    try {
      var savedCamp = loadCampaign();
      if (savedCamp && C && C.isCampaign(savedCamp)) state.campaign = savedCamp;
    } catch (e) { setSaveError('Chargement campagne impossible: ' + ((e && e.message) || e)); }
    // restaure le terrain/la table si une sauvegarde ancienne
    if (state.battle) {
      if (!Array.isArray(state.battle.terrain)) state.battle.terrain = [];
      if (!state.battle.table || !Number(state.battle.table.w)) state.battle.table = { w: E.TABLE_W, h: E.TABLE_H };
      // Reprises de sauvegardes : leaders synchronisés et invariants Tyranids non-superposition.
      normalizeAttachedLeaders(state.battle);
      repairTyranidSeparation(state.battle);
      save();
    }
    document.addEventListener('fullscreenchange', syncMapFullscreen);
    document.addEventListener('fullscreenerror', handleMapFullscreenError);
    document.addEventListener('webkitfullscreenchange', syncMapFullscreen);
    document.addEventListener('webkitfullscreenerror', handleMapFullscreenError);
    registerSW();
    render();
  }

  function showBootError(err) {
    var root = document.getElementById('app');
    if (!root) return;
    clear(root);
    root.appendChild(el('div', { className: 'card' }, [el('h1', { text: 'Erreur de démarrage' }), el('p', { text: String(err && err.message ? err.message : err) })]));
  }

  function safeBoot() { try { bootApp(); } catch (err) { showBootError(err); } }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', safeBoot);
  else safeBoot();

})();

