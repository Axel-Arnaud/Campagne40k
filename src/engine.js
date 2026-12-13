(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FFHMEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TABLE_W = 44; // inches (défaut Strike Force ; chaque bataille porte son propre `table`)
  var TABLE_H = 30;

  /* Règles officielles 11e (Wahapedia wh40k11ed — Core Rules) */
  var RULES = {
    edition: 11,
    engagementHorizontal: 2,   // Engagement: 2" horizontalement
    engagementVertical: 5,     // et 5" verticalement (2D : non modélisé, affiché)
    coherencyWithin: 2,        // Cohérence: 2" d'un autre modèle de l'unité
    coherencyMax: 9,           // et 9" de tous les autres
    battleShockDice: 2,        // Battle-shock: 2D6 vs Cd (3D6 dans la portée de Synapse)
    losWidth: 0.039,           // Ligne de vue: trait de 1 mm
    chargeMax: 12              // Charge: 2D6 jusqu'à 12"
  };

  function tableDims(table) {
    return {
      w: table && Number(table.w) > 0 ? Number(table.w) : TABLE_W,
      h: table && Number(table.h) > 0 ? Number(table.h) : TABLE_H
    };
  }

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  function hashSeed(str) {
    var h = 2166136261;
    var s = String(str || 'seed');
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function rngNext(battle) {
    var a = (battle._rngState || hashSeed(battle.seed || 'ffhm')) | 0;
    a = (a + 0x6D2B79F5) | 0;
    var t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    battle._rngState = a;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function rollD6(battle) {
    return 1 + Math.floor(rngNext(battle) * 6);
  }

  /** Dé Dn (n faces) — déterministe, pour les valeurs variables 11e. */
  function rollDn(battle, sides) {
    var n = Number(sides) || 6;
    if (n <= 1) return 1;
    return 1 + Math.floor(rngNext(battle) * n);
  }

  /**
   * Évalue une expression de dés 11e (Attacks/Damage) :
   * nombre, "D6", "D3", "D3+2", "2D6", "2D6-1", "X"→1.
   * @returns {number}
   */
  function evalDiceExpression(expr, battle) {
    if (expr === null || expr === undefined || expr === '') return 1;
    var raw = String(expr).trim();
    if (raw === '') {
      throw new Error('Expression de dé invalide: "' + String(expr) + '"');
    }
    var s = raw.toUpperCase();
    if (s === '-' || s === 'X') return 1;
    var n = Number(s);
    if (isFinite(n)) return n;
    var m = s.match(/^(\d*)D(\d+)(?:\s*([+-])\s*(\d+))?$/);
    if (!m) {
      throw new Error('Expression de dé invalide: "' + String(expr) + '"');
    }
    var count = m[1] === '' ? 1 : parseInt(m[1], 10);
    var sides = parseInt(m[2], 10);
    var mod = m[4] ? parseInt(m[4], 10) : 0;
    if (m[3] === '-') mod = -mod;
    if (!isFinite(count) || count < 0 || count > 100 || !isFinite(sides) || sides <= 0 || sides > 1000 || !isFinite(mod)) {
      throw new Error('Expression de dé invalide: "' + String(expr) + '"');
    }
    var total = 0;
    for (var i = 0; i < count; i++) total += rollDn(battle, sides);
    total += mod;
    return Math.max(1, total); // Damage/Attacks >= 1 pour une arme qui touche
  }

  function rollDice(battle, count) {
    var out = [];
    for (var i = 0; i < count; i++) out.push(rollD6(battle));
    return out;
  }

  function sum(arr) { var s = 0; for (var i = 0; i < arr.length; i++) s += arr[i]; return s; }

  function parseManualDice(text, expectedCount) {
    var nums = String(text || '').split(/[^0-9]+/).filter(Boolean).map(function (x) { return parseInt(x, 10); });
    var valid = nums.filter(function (n) { return n >= 1 && n <= 6; });
    if (expectedCount && valid.length !== expectedCount) {
      return { ok: false, error: 'Saisir exactement ' + expectedCount + ' dé(s) (valeurs 1-6).', values: valid };
    }
    if (!expectedCount && valid.length === 0) {
      return { ok: false, error: 'Saisir au moins un dé (1-6).', values: [] };
    }
    return { ok: true, values: valid };
  }

  function parseMoveInches(m) {
    if (m === undefined || m === null) return 6;
    var n = parseInt(String(m).replace(/[^0-9]/g, ''), 10);
    return isNaN(n) ? 6 : n;
  }

  function parseTarget(v) {
    var m = String(v || '').match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 7;
  }

  function toWoundNeeded(s, t) {
    if (s >= t * 2) return 2;
    if (s > t) return 3;
    if (s === t) return 4;
    if (s * 2 <= t) return 6;
    return 5;
  }

  function modelsAlive(unit) {
    if (!unit || unit.woundsRemaining <= 0) return 0;
    return Math.ceil(unit.woundsRemaining / unit.woundsPerModel);
  }

  function isAlive(unit) { return !!(unit && unit.status !== 'destroyed' && unit.woundsRemaining > 0); }

  function distInches(a, b, table) {
    var d = tableDims(table);
    var dx = (a.pos.x - b.pos.x) / 100 * d.w;
    var dy = (a.pos.y - b.pos.y) / 100 * d.h;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Distance minimale entre deux ensembles de socles {cx, cy, r} (en pouces), 0 si contact. */
  function minBaseDistance(modelsA, modelsB) {
    var best = Infinity;
    (modelsA || []).forEach(function (a) {
      (modelsB || []).forEach(function (b) {
        var dx = a.cx - b.cx, dy = a.cy - b.cy;
        var d = Math.sqrt(dx * dx + dy * dy) - (Number(a.r) || 0) - (Number(b.r) || 0);
        if (d < best) best = d;
      });
    });
    return best < 0 ? 0 : best;
  }

  function distPointsInches(a, b, table) {
    var d = tableDims(table);
    var dx = a.x - b.x;
    var dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  function distToPointInches(unit, pt, table) {
    var d = tableDims(table);
    var dx = (unit.pos.x - pt.x) / 100 * d.w;
    var dy = (unit.pos.y - pt.y) / 100 * d.h;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Engagement (11e) : 2" horizontalement. */
  function engagementRange() { return RULES.engagementHorizontal; }

  // Hook optionnel fourni par l'app : distance socle-à-socle (au lieu du centre à centre).
  var edgeDistanceFn = null;
  function setEdgeDistanceFn(fn) { edgeDistanceFn = (typeof fn === 'function') ? fn : null; }
  function unitDistance(a, b, table) {
    return edgeDistanceFn ? edgeDistanceFn(a, b, table) : distInches(a, b, table);
  }

  function isEngaged(unit, battle) {
    if (!isAlive(unit) || unit.offTable) return false;
    var t = battle ? battle.table : null;
    return battle.units.some(function (other) {
      return !other.offTable && other.side !== unit.side && isAlive(other) && unitDistance(unit, other, t) <= RULES.engagementHorizontal;
    });
  }

  function engagedWith(unit, battle) {
    if (!isAlive(unit) || unit.offTable) return [];
    var t = battle ? battle.table : null;
    return battle.units.filter(function (other) {
      return !other.offTable && other.side !== unit.side && isAlive(other) && unitDistance(unit, other, t) <= RULES.engagementHorizontal;
    });
  }

  function moveToward(unit, targetPos, inches, table) {
    var d = tableDims(table);
    var ux = unit.pos.x / 100 * d.w;
    var uy = unit.pos.y / 100 * d.h;
    var tx = targetPos.x / 100 * d.w;
    var ty = targetPos.y / 100 * d.h;
    var dx = tx - ux;
    var dy = ty - uy;
    var dist = Math.sqrt(dx * dx + dy * dy);
    if (dist <= 0.001) return { moved: 0 };
    var step = Math.min(inches, dist);
    var nx = ux + dx / dist * step;
    var ny = uy + dy / dist * step;
    unit.pos.x = clamp((nx / d.w) * 100, 2, 98);
    unit.pos.y = clamp((ny / d.h) * 100, 2, 98);
    return { moved: step };
  }

  function moveTo(unit, targetPos) {
    unit.pos.x = clamp(targetPos.x, 2, 98);
    unit.pos.y = clamp(targetPos.y, 2, 98);
  }

  function inchesToPosDelta(inchesX, inchesY, table) {
    var d = tableDims(table);
    return { x: inchesX / d.w * 100, y: inchesY / d.h * 100 };
  }

  /**
   * Cohérence d'unité (11e) : chaque modèle doit être à moins de 2" d'au
   * moins un autre modèle de l'unité, et à moins de 9" de tous les autres.
   * @param {Array<{x:number,y:number}>} models positions en pouces
   * @returns {Array<{model:number, reason:string, dist:number}>}
   */
  function coherencyViolations(models) {
    var out = [];
    if (!Array.isArray(models) || models.length < 2) return out;
    for (var i = 0; i < models.length; i += 1) {
      var nearest = Infinity, farthest = 0;
      for (var j = 0; j < models.length; j += 1) {
        if (i === j) continue;
        var d = distPointsInches(models[i], models[j]);
        if (d < nearest) nearest = d;
        if (d > farthest) farthest = d;
      }
      if (nearest > RULES.coherencyWithin) out.push({ model: i, reason: 'à plus de 2" du modèle le plus proche', dist: nearest });
      else if (farthest > RULES.coherencyMax) out.push({ model: i, reason: 'à plus de 9" d\'un autre modèle', dist: farthest });
    }
    return out;
  }

  function effectiveSaveOf(saveOn, ap, inv) {
    var save = parseTarget(saveOn);
    var apVal = Number(ap || 0);
    if (!isFinite(apVal)) apVal = 0; // AP "-" / non numérique → 0 (pas d'armure-piercing)
    var eff = save - apVal; // ap negative
    if (inv) {
      var i = parseTarget(inv);
      eff = Math.min(eff, i);
    }
    if (!isFinite(eff)) eff = 99; // sauvegarde non numérique → impossible (et non "toujours réussie")
    return eff;
  }

  function countSuccesses(rolls, target) {
    var n = 0;
    for (var i = 0; i < rolls.length; i++) if (rolls[i] >= target) n++;
    return n;
  }

  function rollAttackSequence(battle, opts) {
    var attacks = Math.max(0, opts.attacks | 0);
    var hitOn = parseTarget(opts.hitOn);
    var woundOn = toWoundNeeded(opts.strength, opts.targetT);
    var saveOn = parseTarget(opts.targetSave);
    var ap = Number(opts.ap || 0);
    var effectiveSave = saveOn - ap; // ap negative in data
    if (opts.targetInv) {
      var inv = parseTarget(opts.targetInv);
      effectiveSave = Math.min(effectiveSave, inv);
    }

    var hitRolls;
    if (opts.useManual) {
      var parsed = parseManualDice(opts.manualText, attacks);
      if (!parsed.ok) return { ok: false, error: parsed.error };
      hitRolls = parsed.values;
    } else {
      hitRolls = rollDice(battle, attacks);
    }

    var hits = 0, wounds = 0, savesFailed = 0, damageTotal = 0;
    var woundRolls = [];
    var saveRolls = [];

    hitRolls.forEach(function (r) { if (r >= hitOn) hits++; });
    if (hits > 0) {
      woundRolls = rollDice(battle, hits);
      woundRolls.forEach(function (r) { if (r >= woundOn) wounds++; });
    }
    if (wounds > 0) {
      saveRolls = rollDice(battle, wounds);
      saveRolls.forEach(function (r) {
        if (r < effectiveSave) { savesFailed++; damageTotal += Number(opts.damage || 1); }
      });
    }

    return {
      ok: true,
      attacks: attacks,
      hitOn: hitOn,
      woundOn: woundOn,
      effectiveSave: effectiveSave,
      hitRolls: hitRolls,
      hits: hits,
      woundRolls: woundRolls,
      wounds: wounds,
      saveRolls: saveRolls,
      savesFailed: savesFailed,
      damage: damageTotal
    };
  }

  function applyDamage(target, damage) {
    var before = target.woundsRemaining;
    target.woundsRemaining = Math.max(0, target.woundsRemaining - damage);
    if (target.woundsRemaining <= 0) {
      target.status = 'destroyed';
      target.woundsRemaining = 0;
    }
    return before - target.woundsRemaining;
  }

  function controlScore(battle, getModelStat) {
    var t = battle ? battle.table : null;
    var result = { SM: 0, TYR: 0, perObjective: [] };
    (battle.objectives || []).forEach(function (obj) {
      var smOC = 0;
      var tyrOC = 0;
      (battle.units || []).forEach(function (u) {
        if (!isAlive(u) || u.offTable) return;
        if (u.battleshocked) return;
        var d = distToPointInches(u, obj, t);
        if (d <= 3) {
          var oc = Number(getModelStat(u, 'OC', 0) || 0) * modelsAlive(u);
          if (u.side === 'SM') smOC += oc; else tyrOC += oc;
        }
      });
      var holder = null;
      if (smOC > tyrOC && smOC > 0) { result.SM += 5; holder = 'SM'; }
      else if (tyrOC > smOC && tyrOC > 0) { result.TYR += 5; holder = 'TYR'; }
      result.perObjective.push({ id: obj.id, name: obj.name, smOC: smOC, tyrOC: tyrOC, holder: holder });
    });
    return result;
  }

  /**
   * Battle-shock (11e) : jet de commandement 2D6 contre la Cd. La unité est
   * sous Battle-shock si le total est inférieur à sa Cd. Dans la portée de
   * Synapse (6" d'un modèle Synapse amical) le test se fait sur 3D6.
   * @param {object} battle
   * @param {object} unit
   * @param {string|number} leadership
   * @param {object} [opts] { synapse:boolean }
   */
  function moralCheck(battle, unit, leadership, opts) {
    var ld = parseTarget(leadership);
    var dice = (opts && opts.synapse) ? 3 : RULES.battleShockDice;
    var rolls = rollDice(battle, dice);
    var total = sum(rolls);
    var passed = total >= ld;
    unit.battleshocked = !passed;
    return { rolls: rolls, total: total, dice: dice, leadership: ld, passed: passed, synapse: !!(opts && opts.synapse) };
  }

  function beginTurnFlags(unit) {
    unit.turn = { moved: false, advanced: false, fellBack: false, shot: false, charged: false, fought: false, chargeBlocked: false, action: '', movedInches: 0, advanceRoll: 0, moveHistory: [] };
  }

  function ensureTurnFlags(unit) {
    if (!unit.turn) beginTurnFlags(unit);
    if (unit.turn.movedInches === undefined) unit.turn.movedInches = 0;
    if (unit.turn.advanceRoll === undefined) unit.turn.advanceRoll = 0;
    if (unit.turn.chargeBlocked === undefined) unit.turn.chargeBlocked = false;
    if (!Array.isArray(unit.turn.moveHistory)) unit.turn.moveHistory = [];
  }

  function remainingMove(unit, baseMove) {
    ensureTurnFlags(unit);
    var max = baseMove + (unit.turn.advanced ? (unit.turn.advanceRoll || 0) : 0);
    return Math.max(0, max - (unit.turn.movedInches || 0));
  }

  function canMove(unit, battle) {
    ensureTurnFlags(unit);
    return isAlive(unit) && !unit.offTable && !unit.turn.fellBack && !unit.turn.advanced && !unit.turn.charged;
  }

  function canAdvance(unit, battle) {
    ensureTurnFlags(unit);
    return isAlive(unit) && !unit.offTable && !unit.turn.fellBack && !unit.turn.charged && !isEngaged(unit, battle);
  }

  function canFallBack(unit, battle) {
    ensureTurnFlags(unit);
    return isAlive(unit) && !unit.offTable && !unit.turn.advanced && !unit.turn.charged && isEngaged(unit, battle);
  }

  function canShoot(unit, battle) {
    ensureTurnFlags(unit);
    return isAlive(unit) && !unit.offTable && !unit.turn.shot && !unit.turn.fellBack && !isEngaged(unit, battle);
  }

  function canCharge(unit, battle) {
    ensureTurnFlags(unit);
    return isAlive(unit) && !unit.offTable && !unit.turn.charged && !unit.turn.chargeBlocked && !unit.turn.advanced && !unit.turn.fellBack && !isEngaged(unit, battle);
  }

  function canFight(unit, battle) {
    ensureTurnFlags(unit);
    return isAlive(unit) && !unit.offTable && !unit.turn.fought && isEngaged(unit, battle);
  }

  /* ---------- Réserves 11e (règles pures, pilotées par les fiches) ----------
   * Core Rules 11e : une unité en Réserves arrive à l'étape Renforts de la phase
   * de Mouvement, à partir du round 2, entièrement à 6" ou moins d'un bord de
   * table et à plus de 8" horizontalement de toute unité ennemie (jamais dans
   * la zone de déploiement adverse avant le round 3).
   * Deep Strike (aptitude de fiche) : n'importe où à plus de 8" des ennemis,
   * zone adverse comprise. Certaines fiches modifient ces valeurs (Trygon 6",
   * Aerial Seeding rounds 1-3 hors limite, Teleport Homer 3" du token).
   * Aucun nom d'unité n'est codé en dur : tout vient du texte des aptitudes.
   */
  var RESERVE = {
    ratio: 0.5,                 // 50 % des points d'armée au maximum
    minEnemyDistance: 8,        // strictement plus de 8"
    ingressEdge: 6,             // à 6" ou moins d'un bord
    teleportRange: 3,           // Teleport Homer : à 3" ou moins du token
    teleportDeny: 1,            // token retiré si un ennemi finit à 1" ou moins
    minRound: 2,                // arrivée des réserves à partir du round 2
    maxRound: 3,                // arrivée obligatoire au round 3
    enemyZoneFreeFromRound: 3,  // zone adverse autorisée à partir du round 3 (Ingress)
    repositionedLabel: 'Repositionnée',
    initialLabel: 'Réserve initiale'
  };

  function dsAbilityList(ds) {
    if (!ds || !Array.isArray(ds.abilities)) return [];
    return ds.abilities.map(function (a) {
      if (!a) return { name: '', text: '', blob: '' };
      if (typeof a === 'string') return { name: '', text: a, blob: a.toLowerCase() };
      return { name: String(a.name || ''), text: String(a.text || ''), blob: (String(a.name || '') + ' ' + String(a.text || '')).toLowerCase() };
    });
  }

  /**
   * Traits de réserve déduits du texte des aptitudes (aucun id en dur).
   * @param {object} ds fiche datasheet
   */
  function reserveTraits(ds) {
    var list = dsAbilityList(ds);
    var traits = {
      deepStrike: false,
      deepStrikeMin: RESERVE.minEnemyDistance,
      strategicReserve: false,
      teleportHomer: false,
      aerialSeeding: false,
      transport: false,
      fortification: false,
      countsAgainstLimit: true,
      arrivalMinRound: RESERVE.minRound,
      arrivalMaxRound: RESERVE.maxRound,
      chargeOnArrival: true,
      // Retour en réserves depuis la table : uniquement si la fiche l'autorise
      // explicitement (Le Lion « Mist-wreathed Shadow Realms », The Red Terror
      // « Subterranean Hunter »). Les conditions de retour sont lues ici.
      reposition: false,
      repositionIncludesFirstTurn: false,
      repositionPhase: ''
    };
    var keywords = (ds && Array.isArray(ds.keywords) ? ds.keywords : []).map(function (k) { return String(k).toLowerCase(); });
    traits.transport = keywords.indexOf('transport') !== -1 || keywords.indexOf('dedicated transport') !== -1;
    traits.fortification = keywords.indexOf('fortification') !== -1;
    list.forEach(function (a) {
      var b = a.blob;
      if (/ingress move/.test(b) && /more than 8["”″]?\s*horizontally/.test(b)) {
        traits.deepStrike = true;
      }
      if (/deep strike/.test(b) && /more than 6["”″]?\s*horizontally/.test(b)) {
        traits.deepStrike = true;
        traits.deepStrikeMin = 6;
        if (/not eligible to declare a charge/.test(b)) traits.chargeOnArrival = false;
      }
      if (/strategic reserves/.test(b) && !/ingress move/.test(b)) {
        traits.strategicReserve = true;
      }
      if (/teleport homer token/.test(b)) traits.teleportHomer = true;
      if (/must start the battle in reserves/.test(b) && (/not counted towards any limits/.test(b) || /counted towards any limits/.test(b))) {
        traits.aerialSeeding = true;
        traits.countsAgainstLimit = false;
        traits.arrivalMinRound = 1;
        traits.arrivalMaxRound = RESERVE.maxRound;
      }
      var sendsToReserves = /(place this unit|place it|remove it from the battlefield|remove this unit from the battlefield)[^.]*strategic reserves/.test(b) ||
        /strategic reserves/.test(b) && /(place this unit|place it|remove it from the battlefield)/.test(b);
      if (sendsToReserves && !traits.reposition) {
        traits.reposition = true;
        traits.repositionIncludesFirstTurn = /including in your first turn/.test(b);
        if (/end of the fight phase/.test(b)) traits.repositionPhase = 'fight';
        else if (/command phase/.test(b)) traits.repositionPhase = 'command';
      }
    });
    if (traits.fortification) traits.countsAgainstLimit = false;
    return traits;
  }

  /** Plafond de points des réserves initiales (50 % du total d'armée). */
  function reserveBudgetFor(pointsTotal) {
    var total = Number(pointsTotal) || 0;
    if (total <= 0) return 0;
    return Math.floor(total * RESERVE.ratio);
  }

  /** Refus de liste : réserves trop chères ou fortifications placées en réserve. */
  function reserveLimitViolations(opts) {
    var o = opts || {};
    var total = Number(o.totalPoints) || 0;
    var reserved = Number(o.reservedPoints) || 0;
    var out = [];
    var limit = reserveBudgetFor(total);
    if (reserved > limit + 0.0001) {
      out.push('Réserves initiales : ' + Math.round(reserved) + ' pts pour une limite de ' + limit + ' pts (50 % de ' + Math.round(total) + ' pts).');
    }
    (Array.isArray(o.fortifications) ? o.fortifications : []).forEach(function (name) {
      out.push('Fortification interdite en réserve : ' + name + '.');
    });
    return out;
  }

  /** Faits mesurés par l'app pour valider une arrivée (aucune dépendance UI). */
  function arrivalViolations(f) {
    var facts = f || {};
    var round = Number(facts.round) || 1;
    var mode = facts.mode === 'deepstrike' ? 'deepstrike' : (facts.mode === 'teleport' ? 'teleport' : 'ingress');
    var out = [];
    if (facts.minRound !== undefined && facts.minRound !== null && round < Number(facts.minRound)) {
      out.push('Trop tôt : les réserves arrivent à partir du round ' + Number(facts.minRound) + ' (round ' + round + ').');
    }
    if (facts.maxRound !== undefined && facts.maxRound !== null && round > Number(facts.maxRound)) {
      out.push('Trop tard : cette unité devait arriver au round ' + Number(facts.maxRound) + ' au plus tard.');
    }
    var minD = facts.minEnemyDistance === undefined || facts.minEnemyDistance === null ? RESERVE.minEnemyDistance : Number(facts.minEnemyDistance);
    var dEnemy = facts.distanceToNearestEnemy;
    if (dEnemy !== undefined && dEnemy !== null && isFinite(Number(dEnemy))) {
      if (!(Number(dEnemy) > minD)) {
        out.push('Trop près d\'un ennemi : ' + Number(dEnemy).toFixed(1) + '" (il faut strictement plus de ' + minD + '").');
      }
    }
    if (mode !== 'deepstrike' && (facts.edgeDistance !== undefined && facts.edgeDistance !== null)) {
      var maxEdge = facts.maxEdgeDistance === undefined || facts.maxEdgeDistance === null ? RESERVE.ingressEdge : Number(facts.maxEdgeDistance);
      if (isFinite(Number(facts.edgeDistance)) && !(Number(facts.edgeDistance) <= maxEdge + 1e-9)) {
        out.push('Ingress : l\'unité doit être à ' + maxEdge + '" ou moins d\'un bord de table (' + Number(facts.edgeDistance).toFixed(1) + '").');
      }
    }
    if (facts.enemyZoneForbidden && facts.inEnemyZone) {
      out.push('Zone de déploiement adverse interdite avant le round ' + RESERVE.enemyZoneFreeFromRound + '.');
    }
    if (mode === 'teleport') {
      var range = facts.teleportRange === undefined || facts.teleportRange === null ? RESERVE.teleportRange : Number(facts.teleportRange);
      var td = facts.teleportDistance;
      if (td === undefined || td === null || !isFinite(Number(td))) {
        out.push('Teleport Homer : aucune position à ' + range + '" ou moins d\'un token.');
      } else if (!(Number(td) <= range + 1e-9)) {
        out.push('Teleport Homer : ' + Number(td).toFixed(1) + '" du token (maximum ' + range + '").');
      }
    }
    if (facts.blockedTerrain) out.push('Position dans un obstacle infranchissable.');
    if (facts.overlaps) out.push('Chevauchement avec une unité déjà sur la table.');
    if (facts.offBoard) out.push('Position hors de la table.');
    return out;
  }

  /** Tronque un trajet (points en pouces ou en %) à une longueur maximale. */
  function truncatePath(points, maxLength) {
    var pts = Array.isArray(points) ? points : [];
    if (!pts.length) return { points: [], length: 0, end: null, truncated: false };
    var budget = Math.max(0, Number(maxLength) || 0);
    var outPts = [{ x: pts[0].x, y: pts[0].y }];
    var total = 0;
    var end = { x: pts[0].x, y: pts[0].y };
    var truncated = false;
    for (var i = 1; i < pts.length; i += 1) {
      var a = pts[i - 1];
      var b = pts[i];
      var dx = b.x - a.x, dy = b.y - a.y;
      var d = Math.sqrt(dx * dx + dy * dy);
      if (d <= 1e-9) continue;
      if (total + d <= budget + 1e-9) {
        total += d;
        end = { x: b.x, y: b.y };
        outPts.push(end);
      } else {
        var remain = Math.max(0, budget - total);
        var t = remain / d;
        end = { x: a.x + dx * t, y: a.y + dy * t };
        total = budget;
        outPts.push(end);
        truncated = true;
        break;
      }
    }
    return { points: outPts, length: total, end: end, truncated: truncated };
  }

  return {
    TABLE_W: TABLE_W,
    TABLE_H: TABLE_H,
    RULES: RULES,
    tableDims: tableDims,
    clamp: clamp,
    hashSeed: hashSeed,
    rngNext: rngNext,
  rollDn: rollDn,
  evalDiceExpression: evalDiceExpression,
    rollD6: rollD6,
    rollDice: rollDice,
    sum: sum,
    parseManualDice: parseManualDice,
    parseMoveInches: parseMoveInches,
    parseTarget: parseTarget,
    toWoundNeeded: toWoundNeeded,
    modelsAlive: modelsAlive,
    isAlive: isAlive,
    distInches: distInches,
    minBaseDistance: minBaseDistance,
    distPointsInches: distPointsInches,
    distToPointInches: distToPointInches,
    engagementRange: engagementRange,
    setEdgeDistanceFn: setEdgeDistanceFn,
    unitDistance: unitDistance,
    coherencyViolations: coherencyViolations,
    isEngaged: isEngaged,
    engagedWith: engagedWith,
    moveToward: moveToward,
    moveTo: moveTo,
    inchesToPosDelta: inchesToPosDelta,
    effectiveSaveOf: effectiveSaveOf,
    countSuccesses: countSuccesses,
    rollAttackSequence: rollAttackSequence,
    applyDamage: applyDamage,
    controlScore: controlScore,
    moralCheck: moralCheck,
    beginTurnFlags: beginTurnFlags,
    ensureTurnFlags: ensureTurnFlags,
    remainingMove: remainingMove,
    canMove: canMove,
    canAdvance: canAdvance,
    canFallBack: canFallBack,
    canShoot: canShoot,
    canCharge: canCharge,
    canFight: canFight,
    RESERVE: RESERVE,
    reserveTraits: reserveTraits,
    reserveBudgetFor: reserveBudgetFor,
    reserveLimitViolations: reserveLimitViolations,
    arrivalViolations: arrivalViolations,
    truncatePath: truncatePath
  };
});