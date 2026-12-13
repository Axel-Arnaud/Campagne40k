(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./terrain.js'));
  else root.FFHMAI = factory(root.FFHMTerrain);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Terrain) {
  'use strict';

  /**
   * ai.js — IA tyranide par unité (niveau « Normal », un seul niveau).
   *
   * Chaque datasheet est rattachée à un profil comportemental déduit des
   * mots-clés et du rôle Wahapedia (aucun id de datasheet codé en dur, donc
   * aucun id obsolète après un refresh des données).
   *
   * Profils :
   *   SWARM   — essaim de mêlée : fonce, charge, presse les objectifs.
   *   GUN     — tir : cherche la portée et la ligne de vue, tient à distance.
   *   SYNAPSE — relais : reste près de ses troupes, tire et soutient.
   *   MONSTER — créature : avance agressivement, charge la cible la plus rentable.
   *   FLYER   — vol : ignore le terrain pour le mouvement, flanque.
   *   SPORE   — spore : dérive vers l'ennemi, explose au contact.
   *   AMBUSH  — traque : vise l'ennemi isolé le plus fragile, profite du couvert.
   *   SUPPORT — appui : tient l'objectif, reste près des alliés.
   */

  var PROFILES = {
    SWARM: {
      id: 'SWARM', name: 'Essaim (SWARM)', aggression: 1.25, shootWeight: 0.35, chargeThreshold: 14, holdWeight: 0.15,
      objectiveWeight: 0.8, prefer: 'nearest',
      desc: 'Assaut rapide : charge l\'ennemi le plus proche, presse les objectifs.'
    },
    GUN: {
      id: 'GUN', name: 'Tir (GUN)', aggression: 0.5, shootWeight: 2.2, chargeThreshold: 5, holdWeight: 0.7,
      objectiveWeight: 1.1, prefer: 'ranged',
      desc: 'Harcellement : cherche portée et ligne de vue, reste à distance, prend l\'objectif.'
    },
    SYNAPSE: {
      id: 'SYNAPSE', name: 'Synapse (SYNAPSE)', aggression: 0.9, shootWeight: 1.5, chargeThreshold: 10, holdWeight: 0.45,
      objectiveWeight: 1.0, prefer: 'support', stayNearAllies: 6,
      desc: 'Relais neurologique : reste à moins de 6" de ses troupes, tire et soutient.'
    },
    MONSTER: {
      id: 'MONSTER', name: 'Monstre (MONSTER)', aggression: 1.6, shootWeight: 1.0, chargeThreshold: 18, holdWeight: 0.2,
      objectiveWeight: 0.7, prefer: 'threat',
      desc: 'Destruction : avance vers la menace la plus grande et charge.'
    },
    FLYER: {
      id: 'FLYER', name: 'Ailé (FLYER)', aggression: 1.1, shootWeight: 1.8, chargeThreshold: 12, holdWeight: 0.3,
      objectiveWeight: 1.2, prefer: 'flank', flying: true,
      desc: 'Vol : ignore le terrain pour le mouvement, flanque et tire.'
    },
    SPORE: {
      id: 'SPORE', name: 'Spore (SPORE)', aggression: 2.0, shootWeight: 0, chargeThreshold: 99, holdWeight: 0.05,
      objectiveWeight: 0.2, prefer: 'nearest', noShoot: true, suicidal: true,
      desc: 'Spore volatile : dérive vers l\'ennemi le plus proche et explose au contact.'
    },
    AMBUSH: {
      id: 'AMBUSH', name: 'Embuscade (AMBUSH)', aggression: 1.35, shootWeight: 0.6, chargeThreshold: 16, holdWeight: 0.2,
      objectiveWeight: 0.9, prefer: 'isolated',
      desc: 'Traque : cible l\'ennemi isolé le plus fragile, profite du couvert.'
    },
    SUPPORT: {
      id: 'SUPPORT', name: 'Appui (SUPPORT)', aggression: 0.4, shootWeight: 1.4, chargeThreshold: 6, holdWeight: 0.85,
      objectiveWeight: 1.3, prefer: 'hold', stayNearAllies: 8,
      desc: 'Appui : tient l\'objectif et reste près des organismes amis.'
    }
  };

  var AMBUSH_NAMES = /lictor|deathleaper|neurolictor|genestealer|von ryan|ravener|leaper|stealer/i;
  var SUPPORT_NAMES = /venomthrope|malanthrope|neurothrope|psychophage|pyrovore/i;
  var SPORE_NAMES = /spore mine|mucolid/i;

  function kwsOf(ds) {
    return (ds && ds.keywords || []).map(function (k) { return String(k).toLowerCase(); });
  }

  /** Déduit le profil comportemental d'une datasheet (mots-clés + rôle + nom). */
  function profileFor(ds) {
    if (!ds) return 'SWARM';
    var kws = kwsOf(ds);
    var name = String(ds.name || '');
    var has = function (k) { return kws.indexOf(k) !== -1; };

    if (SPORE_NAMES.test(name) || has('spore mine')) return 'SPORE';
    if (has('fly') || /harpy|hive crone|winged|harridan|tyrannocyte/i.test(name)) return 'FLYER';
    if (SUPPORT_NAMES.test(name)) return 'SUPPORT';
    if (has('synapse')) return 'SYNAPSE';
    if (AMBUSH_NAMES.test(name)) return 'AMBUSH';
    if (has('monster') || /carnifex|screamer|tyrannofex|norn |maleceptor|old one eye|haruspex|mawloc|trygon|hierodule|hierophant|dimachaeron|toxicrene/i.test(name)) return 'MONSTER';

    var ranged = (ds.weapons || []).filter(function (w) { return w.type === 'Ranged'; });
    var melee = (ds.weapons || []).filter(function (w) { return w.type === 'Melee'; });
    var isBattleline = String(ds.role || '') === 'Battleline';
    var bigUnit = /gaunt|gargoyle|termagant|hormagaunt|neurogaunt|ripper|swarm/i.test(name);

    if (ranged.length && !melee.length) return 'GUN';
    if (isBattleline && bigUnit) return ranged.length && ranged.length >= melee.length ? 'GUN' : 'SWARM';
    if (melee.length && !ranged.length) return 'SWARM';
    if (ranged.length && melee.length) return 'GUN';
    return isBattleline ? 'SWARM' : 'MONSTER';
  }

  function dist(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Côté de l'unité qui décide (le monde IA porte unit.side). */
  function unitSide(w) {
    return (w && w.unit && w.unit.side) || 'TYR';
  }

  /** Probabilité exacte de réussir une charge 2D6 à la distance d (d en pouces). */
  function chargeChance(d) {
    var need = Math.max(2, Math.ceil(Number(d) || 0));
    if (need <= 2) return 1;
    if (need > 12) return 0;
    var ok = 0;
    for (var a = 1; a <= 6; a += 1) {
      for (var b = 1; b <= 6; b += 1) {
        if (a + b >= need) ok += 1;
      }
    }
    return ok / 36;
  }

  function nearest(list, from) {
    var best = null, bestD = Infinity;
    (list || []).forEach(function (e) { var d = dist(from, e); if (d < bestD) { bestD = d; best = e; } });
    return best ? { item: best, dist: bestD } : null;
  }

  /**
   * Choisit l'action d'une unité tyranide.
   * @param {object} w monde partiellement connu :
   *   { unit:{id,x,y}, profile, move, canShoot, canCharge, canAdvance,
   *     engaged, enemies:[{id,x,y,wounds,value,hasLoS,inRange,distToFriends}],
   *     objectives:[{id,x,y,holder,dist}], allies:[{id,x,y}], terrain, table,
   *     synapseNearby, rand }
   * @returns {object} {kind, targetId, objId, reason, score, profile}
   */
  function decide(w) {
    // w.profile peut être un id string ('SWARM', chemin app via aiWorld) ou un objet profil (tests).
    var prof = (w.profile && typeof w.profile === 'object') ? w.profile : (PROFILES[w.profile] || PROFILES.SWARM);
    var cands = [];
    var move = Math.max(0, Number(w.move) || 6);
    var diff = String(w.difficulty || 'normal');
    var diffMul = diff === 'easy' ? 0.85 : (diff === 'hard' ? 1.1 : (diff === 'implacable' ? 1.2 : 1));
    var noise = diff === 'easy' ? 0.22 : (diff === 'hard' ? 0.08 : (diff === 'implacable' ? 0.04 : 0.12));
    // Synergie : une unité dans une bulle Synapse est plus fiable (préférence tactique, pas de bonus aux dés).
    var synapseBonus = w.synapseNearby ? 1.15 : 1;

    var chargeOnly = !!w.chargeOnly;
    // Tir : cible visible à portée, prioriser selon le profil
    if (!chargeOnly && w.canShoot) {
      for (var i = 0; i < w.enemies.length; i += 1) {
        var e = w.enemies[i];
        if (!e.hasLoS || !e.inRange) continue;
        var score = prof.shootWeight * (1 + (1 - Math.min(1, (e.wounds || 1) / 10)));
        if (prof.prefer === 'threat') score *= (1 + (e.value || 1) / 10);
        if (e.inCover) score *= 0.9;
        cands.push({ kind: 'shoot', targetId: e.id, score: score * diffMul, reason: 'Cible visible à portée (' + (e.dist !== undefined ? e.dist.toFixed(1) : '?') + '", valeur ' + (e.value || 0) + ').' });
      }
    }

    // Charge : comparer les cibles par chance de réussite (2D6 exacte) et par valeur.
    if (w.canCharge) {
      for (var j = 0; j < w.enemies.length; j += 1) {
        var ce = w.enemies[j];
        var d = Number(ce.dist) || 0;
        if (d <= 1.5 || d > 12) continue; // trop proche (déjà engagé) ou trop loin
        var chance = chargeChance(d);
        var weakFactor = 1 + Math.max(0, 1 - Math.min(1, (ce.wounds || 4) / 12));
        var cscore = prof.aggression * (0.4 + 0.6 * chance) * weakFactor * synapseBonus;
        if (prof.prefer === 'isolated' && (ce.distToFriends || 0) > 9) cscore *= 1.5;
        if (prof.prefer === 'threat') cscore *= (1 + (ce.value || 1) / 8);
        if (prof.prefer === 'nearest') cscore *= 1.2;
        cands.push({
          kind: 'charge', targetId: ce.id, score: cscore * diffMul,
          reason: 'Charge sur ' + (ce.name || 'cible') + ' à ' + d.toFixed(1) + '" (' + Math.round(chance * 100) + '% de réussite).'
        });
      }
    }

    // Avancer vers objectif (kind attendu par l\'app : move-objective)
    if (!chargeOnly && prof.objectiveWeight > 0 && w.objectives && w.objectives.length) {
      var bestO = null;
      for (var k = 0; k < w.objectives.length; k += 1) {
        var o = w.objectives[k];
        var held = o.holder === unitSide(w);
        var reachable = Number(o.dist) <= move;
        var oscore = prof.objectiveWeight * (held ? 0.35 : 1) * (1 + 1 / (1 + Number(o.dist) || 0));
        if (reachable && !held) oscore *= 1.25;
        if (Number(o.dist) > move * 2) oscore *= 0.8;
        if (!bestO || oscore > bestO.score) {
          bestO = {
            kind: 'move-objective', objId: o.id, score: oscore * diffMul,
            reason: 'Progression vers objectif ' + o.name + ' (' + Number(o.dist).toFixed(1) + '")' + (reachable ? ' atteignable ce tour.' : '.')
          };
        }
      }
      if (bestO) cands.push(bestO);
    }

    // Avancer vers l\'ennemi (agressif / mêlée) ou chercher la portée (unités de tir hors portée).
    var anyShootable = (w.enemies || []).some(function (e) { return e.hasLoS && e.inRange; });
    if (!chargeOnly && w.enemies.length && (prof.aggression > 0.6 || !anyShootable)) {
      var near = nearest(w.enemies, w.unit);
      if (near && near.dist > 2) {
        var advScore = prof.aggression * 0.9 * synapseBonus * (near.dist <= move ? 1.15 : 1);
        if (!anyShootable && prof.shootWeight >= 1) advScore += prof.shootWeight * 0.7; // entrer dans la portée de tir
        cands.push({ kind: 'advance', targetId: near.item.id, score: advScore * diffMul, reason: 'Progression vers l\'ennemi le plus proche (' + near.dist.toFixed(1) + '").' });
      }
    }

    // Tenir position (tir pur / appui) — holdWeight fini par profil, jamais NaN.
    var holdBase = isFinite(Number(prof.holdWeight)) ? Number(prof.holdWeight) : 0.3;
    cands.push({ kind: 'hold', score: (holdBase + (w.canShoot ? 0.1 : 0)) * (diff === 'easy' ? 1.1 : 1), reason: 'Position conservée (tir/appui).' });

    // Tri déterministe : score desc, puis ordre d\'émission stable. Scores non finis ramenés à 0.
    cands.forEach(function (c, idx) { c._idx = idx; if (!isFinite(c.score)) c.score = 0; });
    cands.sort(function (a, b) { var d = b.score - a.score; return (isFinite(d) && d !== 0) ? d : (a._idx - b._idx); });
    var best = cands[0];
    // bruit contrôlé selon difficulté (aucun modif de dés)
    if (cands.length > 1 && w.rand && w.rand() < noise && cands[1].score > best.score * 0.85) {
      best = cands[1];
      best.reason += ' (variante tactique)';
    }
    best.profile = prof.id;
    best.difficulty = diff;
    best.candidates = cands.slice(0, 3).map(function (c) { return { kind: c.kind, score: Math.round(c.score * 100) / 100, reason: c.reason }; });
    return best;
  }

  function pathToward(from, to, table, terrain, opts) {
    var o = opts || {};
    var blocked = Terrain.movementBlocked(from, to, terrain, { flying: o.flying });
    var extra = o.blockedPoints || [];
    function extraAt(p) {
      for (var i = 0; i < extra.length; i += 1) {
        var e = extra[i];
        var dx = p.x - (Number(e.x) || 0), dy = p.y - (Number(e.y) || 0);
        var r = Number(e.r) || 0;
        if (dx * dx + dy * dy < r * r) return true;
      }
      return false;
    }
    if (!blocked.blocked && !extraAt(to)) return [];
    var path = Terrain.findPath(from, to, table, terrain, { flying: o.flying, cell: o.cell || 1, blockedPoints: extra });
    if (!path || !path.length) return [];
    return Terrain.simplifyPath(path);
  }

  /** Score de menace d'une cible (utilisé pour le choix des objectifs). */
  function threatOf(unit) {
    var melee = 0, ranged = 0;
    (unit.weapons || []).forEach(function (w) {
      var a = Number(w.A) || 1;
      if (w.type === 'Melee') melee += a * (Number(w.S) || 4);
      else ranged += a * (Number(w.S) || 4);
    });
    return Math.round((melee * 1.4 + ranged) * Math.sqrt(Math.max(1, unit.models || 1)) * 10) / 10;
  }

  return {
    PROFILES: PROFILES,
    profileFor: profileFor,
    chargeChance: chargeChance,
    decide: decide,
    pathToward: pathToward,
    threatOf: threatOf
  };
});
