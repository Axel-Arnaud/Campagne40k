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
      id: 'SWARM', name: 'Essaim (SWARM)', aggression: 1.25, shootWeight: 0.35, chargeThreshold: 14,
      objectiveWeight: 0.8, prefer: 'nearest',
      desc: 'Assaut rapide : charge l\'ennemi le plus proche, presse les objectifs.'
    },
    GUN: {
      id: 'GUN', name: 'Tir (GUN)', aggression: 0.5, shootWeight: 2.2, chargeThreshold: 5,
      objectiveWeight: 1.1, prefer: 'ranged',
      desc: 'Harcellement : cherche portée et ligne de vue, reste à distance, prend l\'objectif.'
    },
    SYNAPSE: {
      id: 'SYNAPSE', name: 'Synapse (SYNAPSE)', aggression: 0.9, shootWeight: 1.5, chargeThreshold: 10,
      objectiveWeight: 1.0, prefer: 'support', stayNearAllies: 6,
      desc: 'Relais neurologique : reste à moins de 6" de ses troupes, tire et soutient.'
    },
    MONSTER: {
      id: 'MONSTER', name: 'Monstre (MONSTER)', aggression: 1.6, shootWeight: 1.0, chargeThreshold: 18,
      objectiveWeight: 0.7, prefer: 'threat',
      desc: 'Destruction : avance vers la menace la plus grande et charge.'
    },
    FLYER: {
      id: 'FLYER', name: 'Ailé (FLYER)', aggression: 1.1, shootWeight: 1.8, chargeThreshold: 12,
      objectiveWeight: 1.2, prefer: 'flank', flying: true,
      desc: 'Vol : ignore le terrain pour le mouvement, flanque et tire.'
    },
    SPORE: {
      id: 'SPORE', name: 'Spore (SPORE)', aggression: 2.0, shootWeight: 0, chargeThreshold: 99,
      objectiveWeight: 0.2, prefer: 'nearest', noShoot: true, suicidal: true,
      desc: 'Spore volatile : dérive vers l\'ennemi le plus proche et explose au contact.'
    },
    AMBUSH: {
      id: 'AMBUSH', name: 'Embuscade (AMBUSH)', aggression: 1.35, shootWeight: 0.6, chargeThreshold: 16,
      objectiveWeight: 0.9, prefer: 'isolated',
      desc: 'Traque : cible l\'ennemi isolé le plus fragile, profite du couvert.'
    },
    SUPPORT: {
      id: 'SUPPORT', name: 'Appui (SUPPORT)', aggression: 0.4, shootWeight: 1.4, chargeThreshold: 6,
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
    var prof = PROFILES[w.profile] || PROFILES.SWARM;
    var rand = typeof w.rand === 'function' ? w.rand : function () { return 0.5; };
    var cands = [];
    var enemies = w.enemies || [];
    var objectives = w.objectives || [];
    var unit = w.unit;

    // --- tir ---
    if (w.canShoot && !prof.noShoot && prof.shootWeight > 0) {
      var shooters = enemies.filter(function (e) { return e.hasLoS && e.inRange; });
      shooters.forEach(function (e) {
        var score = prof.shootWeight * (1 + (1 - Math.min(1, (e.wounds || 1) / 10)));
        if (prof.prefer === 'threat') score *= (1 + (e.value || 1) / 10);
        cands.push({ kind: 'shoot', targetId: e.id, score: score, reason: 'Cible visible à portée (' + (e.dist !== undefined ? e.dist.toFixed(1) : '?') + '").' });
      });
    }

    // --- charge ---
    if (w.canCharge && !w.engaged) {
      enemies.forEach(function (e) {
        var d = dist(unit, e);
        if (d > 12 || d <= 1) return;
        var score = prof.aggression * (1 + (prof.chargeThreshold - Math.min(prof.chargeThreshold, d)) / 12);
        if (prof.prefer === 'isolated' && (e.distToFriends || 0) > 9) score *= 1.5;
        if (prof.prefer === 'threat') score *= (1 + (e.value || 1) / 8);
        if (prof.prefer === 'nearest') score *= 1.2;
        cands.push({ kind: 'charge', targetId: e.id, score: score, reason: 'Ennemi à ' + d.toFixed(1) + '" (charge possible).' });
      });
    }

    // --- mouvement vers un objectif ---
    if (objectives.length && w.move > 0) {
      objectives.forEach(function (o) {
        var score = prof.objectiveWeight * (o.holder === unit.side ? 0.35 : 1) * (1 + 1 / (1 + o.dist));
        if (o.dist > (w.move || 0) * 3) score *= 0.6;
        cands.push({ kind: 'move-objective', objId: o.id, score: score, reason: 'Objectif ' + (o.name || o.id) + ' à ' + o.dist.toFixed(1) + '".' });
      });
    }

    // --- mouvement vers l'ennemi ---
    if (enemies.length && w.move > 0) {
      enemies.forEach(function (e) {
        var d = dist(unit, e);
        var score = prof.aggression * (1 + 1 / (1 + d));
        if (prof.prefer === 'isolated' && (e.distToFriends || 0) > 9) score *= 1.6;
        if (prof.prefer === 'threat') score *= (1 + (e.value || 1) / 8);
        if (prof.prefer === 'ranged') score *= 0.7;
        cands.push({ kind: 'advance-enemy', targetId: e.id, score: score, reason: 'Rapprochement de ' + (e.name || 'la cible') + ' (' + d.toFixed(1) + '").' });
      });
    }

    // --- synthapse : rester près des alliés ---
    if (prof.stayNearAllies && (w.allies || []).length && w.move > 0) {
      var far = (w.allies || []).some(function (a) { return dist(unit, a) > prof.stayNearAllies + 3; });
      if (far) cands.push({ kind: 'hold', score: 0.9, reason: 'Reste dans la portée de synthapse (≤ ' + prof.stayNearAllies + '").' });
    }

    if (!cands.length) cands.push({ kind: 'hold', score: 0.1, reason: 'Aucune action utile.' });

    cands.sort(function (a, b) {
      if (Math.abs(b.score - a.score) > 1e-6) return b.score - a.score;
      return rand() - 0.5; // égalité : tirage contrôlé et enregistré
    });
    var best = cands[0];
    best.profile = prof.id;
    best.profileName = prof.name;
    best.desc = prof.desc;
    return best;
  }

  /**
   * Chemin vers un point (contourne le terrain). Renvoie la liste des
   * points intermédiaires en pouces (vide = chemin direct).
   */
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
    decide: decide,
    pathToward: pathToward,
    threatOf: threatOf
  };
});
