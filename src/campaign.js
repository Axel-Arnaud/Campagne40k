(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FFHMCampaign = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * campaign.js — progression persistante de la campagne « La Ruche de Cendre ».
   *
   * Le camp des Flame Bearers est un *pool* d'unités qui vit entre les
   * missions : XP, rangs, blessures persistantes, réquisition. Chaque mission
   * on compose une nouvelle liste à partir du pool, puis les pertes et les
   * victoires sont reportées.
   *
   * Modèle (localStorage `ffh-mind.campaign.v1`, version 1) :
   *   {
   *     version: 1,
   *     campaignId: 'ruche-de-cendre',
   *     missionIndex: 1,              // prochaine mission à jouer (1..6)
   *     requisition: 0,
   *     results: { m1: { outcome:'win'|'loss'|'draw', sm, tyr, round } },
   *     pool: [{ datasheetId, name, xp, rank, woundsBonus, kills, missions,
   *              honours:[string], casualty:bool }]
   *   }
   */

  var XP = {
    kill: 10,            // destruction d'une unité ennemie
    objective: 15,       // objectif tenu en fin de round
    survive: 10,         // unité encore en vie à la fin de la mission
    missionWin: 50,
    missionLoss: 20,
    missionDraw: 30
  };

  var RANKS = [
    { id: 'recrue', name: 'Recrue', at: 0, woundsBonus: 0, requisition: 0 },
    { id: 'veteran', name: 'Vétéran', at: 60, woundsBonus: 1, requisition: 1 },
    { id: 'elite', name: 'Élite', at: 150, woundsBonus: 1, requisition: 2 },
    { id: 'champion', name: 'Champion du Chapitre', at: 300, woundsBonus: 2, requisition: 3 },
    { id: 'legionnaire', name: 'Légende du Chapitre', at: 500, woundsBonus: 2, requisition: 4 }
  ];

  var REQUISITION = {
    objective: 1,
    winBonus: 3,
    loss: 1
  };

  function rankOf(xp) {
    var n = Number(xp) || 0;
    var r = RANKS[0];
    for (var i = 0; i < RANKS.length; i += 1) if (n >= RANKS[i].at) r = RANKS[i];
    return r;
  }

  function newCampaign() {
    return {
      version: 2,
      campaignId: 'ruche-de-cendre',
      missionIndex: 1,
      requisition: 0,
      results: {},
      pool: [],
      hive: { threatLevel: 0, adaptations: [], losses: 0, survivors: 0, reinforcements: [], mutations: [], history: [] }
    };
  }

  function isCampaign(data) {
    return !!data && typeof data === 'object' && (data.version === 1 || data.version === 2) && Array.isArray(data.pool);
  }

  function entryOf(camp, datasheetId, instanceId) {
    if (!camp || !Array.isArray(camp.pool)) return null;
    // priorité à l'instance exacte (plusieurs unités du même datasheet)
    if (instanceId) {
      for (var k = 0; k < camp.pool.length; k += 1) {
        if (camp.pool[k].instanceId === instanceId && camp.pool[k].datasheetId === datasheetId) return camp.pool[k];
      }
      for (var k2 = 0; k2 < camp.pool.length; k2 += 1) {
        if (camp.pool[k2].instanceId === instanceId) return camp.pool[k2];
      }
    }
    var legacy = null;
    var first = null;
    for (var i = 0; i < camp.pool.length; i += 1) {
      if (camp.pool[i].datasheetId !== datasheetId) continue;
      if (!first) first = camp.pool[i];
      if (!legacy && !camp.pool[i].instanceId) legacy = camp.pool[i];
    }
    return instanceId ? legacy : first;
  }

  function ensureEntry(camp, datasheetId, name, instanceId) {
    if (!camp || !Array.isArray(camp.pool)) return null;
    var e = entryOf(camp, datasheetId, instanceId);
    if (e) {
      if (instanceId && !e.instanceId) e.instanceId = instanceId; // adoption d'une entrée legacy
      return e;
    }
    e = {
      datasheetId: datasheetId,
      instanceId: instanceId || ('entry-' + datasheetId + '#' + (camp.pool.length + 1)),
      name: name || datasheetId,
      displayName: name || datasheetId,
      customName: '',
      xp: 0,
      rank: RANKS[0].id,
      woundsBonus: 0,
      kills: 0,
      missions: 0,
      honours: [],
      casualty: false
    };
    camp.pool.push(e);
    return e;
  }

  /**
   * Ajoute de l'XP, recalcule le rang, renvoie l'événement de progression.
   * @returns {{xp:number,before:string,after:string,rankedUp:boolean}}
   */
  function gainXp(camp, datasheetId, amount, reason, instanceId) {
    var e = ensureEntry(camp, datasheetId, null, instanceId);
    if (!e) return { xp: 0, before: RANKS[0].name, after: RANKS[0].name, rankedUp: false, reason: reason || '' };
    var before = rankOf(e.xp);
    e.xp = Math.max(0, e.xp + (Number(amount) || 0));
    if (reason) e.lastReason = reason;
    var after = rankOf(e.xp);
    e.rank = after.id;
    e.woundsBonus = after.woundsBonus;
    return { xp: e.xp, before: before.name, after: after.name, rankedUp: before.id !== after.id, reason: reason || '' };
  }

  function addKill(camp, datasheetId, instanceId) {
    var e = ensureEntry(camp, datasheetId, null, instanceId);
    if (e) e.kills = (e.kills || 0) + 1;
  }

  function addHonour(camp, datasheetId, honours, instanceId) {
    var e = ensureEntry(camp, datasheetId, null, instanceId);
    if (!e) return;
    if (!Array.isArray(e.honours)) e.honours = [];
    (honours || []).forEach(function (h) {
      if (e.honours.indexOf(h) === -1) e.honours.push(h);
    });
  }

  /**
   * Fin de mission : XP de survie, réquisition, déblocage de la mission
   * suivante, marquage des pertes dans le pool.
   * @param {object} camp campagne
   * @param {object} battle bataille terminée
   * @param {object} opts { outcome:'win'|'loss'|'draw', objectivesHeld:number }
   * @returns {object} résumé { outcome, xpTotal, requisitionGained, missionIndex, nextUnlocked }
   */
  function ensureHive(camp) {
    if (!camp.hive || typeof camp.hive !== 'object') camp.hive = { threatLevel: 0, adaptations: [], losses: 0, survivors: 0, reinforcements: [], mutations: [], history: [] };
    if (!camp.hive.learned || typeof camp.hive.learned !== 'object') camp.hive.learned = { smKillsByDatasheet: {}, tyrKillsByDatasheet: {}, missions: 0 };
    camp.hive.threatLevel = Math.max(0, Math.min(10, Number(camp.hive.threatLevel) || 0));
    if (!Array.isArray(camp.hive.adaptations)) camp.hive.adaptations = [];
    if (!Array.isArray(camp.hive.history)) camp.hive.history = [];
    if (!Array.isArray(camp.hive.reinforcements)) camp.hive.reinforcements = [];
    if (!Array.isArray(camp.hive.mutations)) camp.hive.mutations = [];
    return camp.hive;
  }

  function endMission(camp, battle, opts) {
    var o = opts || {};
    var outcome = o.outcome || 'draw';
    var missionId = battle.missionId;
    var rewards = battle._missionRewards || null;
    var xpTotal = 0;
    var rankedUps = [];
    var hive = ensureHive(camp);

    var smUnits = (battle.units || []).filter(function (u) { return u.side === 'SM'; });
    var aliveSM = smUnits.filter(function (u) { return u.woundsRemaining > 0; });
    var tyrUnits = (battle.units || []).filter(function (u) { return u.side === 'TYR'; });
    var aliveTYR = tyrUnits.filter(function (u) { return u.woundsRemaining > 0; });
    var objectivesHeld = Number(o.objectivesHeld) || 0;

    // 1) XP de survie (+XP.survive) pour chaque unité SM vivante ; marquage pertes
    smUnits.forEach(function (u) {
      var e = entryOf(camp, u.datasheetId, u.poolInstanceId);
      if (!e) e = ensureEntry(camp, u.datasheetId, u.name, u.poolInstanceId);
      e.missions = (e.missions || 0) + 1;
      if (u.woundsRemaining > 0) {
        var res = gainXp(camp, u.datasheetId, XP.survive, 'Survie de la mission', u.poolInstanceId);
        xpTotal += XP.survive;
        if (res.rankedUp) rankedUps.push(e.name + ' → ' + res.after);
        if (e.casualty) e.casualty = false; // remis sur pied
      } else {
        e.casualty = true;
        e.casualtyMission = missionId;
        e.casualtyRound = battle.round;
      }
    });

    // 2) XP objectifs (+XP.objective par objectif tenu, réparti sur les vivants)
    if (objectivesHeld > 0 && aliveSM.length) {
      var objTotal = XP.objective * objectivesHeld;
      var share = objTotal / aliveSM.length;
      aliveSM.forEach(function (u) {
        var e = entryOf(camp, u.datasheetId, u.poolInstanceId);
        var res = gainXp(camp, u.datasheetId, share, 'Objectif tenu', u.poolInstanceId);
        if (res.rankedUp && e) rankedUps.push(e.name + ' → ' + res.after);
      });
      xpTotal += objTotal;
    }

    // 3) XP de mission (+XP.missionWin/Loss/Draw pour chaque vivant)
    var missionXp = (outcome === 'win') ? XP.missionWin
      : (outcome === 'loss' ? XP.missionLoss : XP.missionDraw);
    if (aliveSM.length && missionXp) {
      aliveSM.forEach(function (u) {
        var e = entryOf(camp, u.datasheetId, u.poolInstanceId);
        var res = gainXp(camp, u.datasheetId, missionXp, 'Mission ' + outcome, u.poolInstanceId);
        if (res.rankedUp && e) rankedUps.push(e.name + ' → ' + res.after);
      });
      xpTotal += missionXp * aliveSM.length;
    }

    // Réquisition : récompense de mission si elle existe, sinon base.
    var req = 0;
    if (rewards) {
      req += (outcome === 'win' ? Number(rewards.win || 0)
        : (outcome === 'loss' ? Number(rewards.loss || 0) : 0));
      req += objectivesHeld * Number(rewards.objective !== undefined ? rewards.objective : REQUISITION.objective);
    } else {
      req += (outcome === 'win' ? REQUISITION.winBonus
        : (outcome === 'loss' ? REQUISITION.loss : 0));
      req += objectivesHeld * REQUISITION.objective;
    }
    // bonus de rang
    aliveSM.forEach(function (u) {
      var e = entryOf(camp, u.datasheetId, u.poolInstanceId);
      req += rankOf(e ? (e.xp || 0) : 0).requisition;
    });
    camp.requisition = Math.max(0, (camp.requisition || 0) + req);

    // Résultat + déblocage
    camp.results[missionId] = {
      outcome: outcome,
      sm: battle.score ? battle.score.SM : 0,
      tyr: battle.score ? battle.score.TYR : 0,
      round: battle.round,
      requisition: req,
      at: Date.now()
    };
    var missionIndex = Number(battle.missionIndex) || camp.missionIndex || 1;
    var nextIndex = Math.min(6, missionIndex + 1);
    if (nextIndex > camp.missionIndex) camp.missionIndex = nextIndex;

    // Honneurs
    if (outcome === 'win') {
      aliveSM.forEach(function (u) {
        addHonour(camp, u.datasheetId, ['Vétéran de ' + (battle.missionName || missionId)], u.poolInstanceId);
      });
    }

    // Hive Mind (progression visible, sans bonus caché aux dés)
    hive = ensureHive(camp);
    var aliveTYRCount = (battle.units || []).filter(function (u) { return u.side === 'TYR' && u.woundsRemaining > 0; }).length;
    var tyrCount = (battle.units || []).filter(function (u) { return u.side === 'TYR'; }).length;
    hive.losses = (hive.losses || 0) + (tyrCount - aliveTYRCount);
    hive.survivors = aliveTYRCount;
    var threatDelta = (outcome === 'win') ? 1 : (outcome === 'loss' ? -1 : 0);
    if (aliveTYRCount > 0 && aliveTYRCount >= Math.ceil(Math.max(1, tyrCount) / 2)) threatDelta += 1;
    hive.threatLevel = Math.max(0, Math.min(10, (hive.threatLevel || 0) + threatDelta));
    var adaptation = null;
    if (outcome === 'win' && hive.threatLevel >= 2) adaptation = 'La Ruche apprend : priorité aux cibles isolées/objectifs.';
    if (outcome === 'loss' && hive.threatLevel >= 4) adaptation = 'La Ruche devient agressive : pression coordonnée accrue.';
    if (adaptation && hive.adaptations.indexOf(adaptation) === -1) hive.adaptations.push(adaptation);
    // mutations (traits débloqués par paliers de menace)
    if (!Array.isArray(hive.mutations)) hive.mutations = [];
    var mutationRules = [
      { min: 5, text: 'Coordination accrue : attaques groupées possibles.' },
      { min: 8, text: 'Ruche affinée : portée Synapse accrue.' }
    ];
    for (var mi = 0; mi < mutationRules.length; mi += 1) {
      if (hive.threatLevel >= mutationRules[mi].min && hive.mutations.indexOf(mutationRules[mi].text) === -1) {
        hive.mutations.push(mutationRules[mi].text);
      }
    }
    // renforts : les Tyranides perdues sont remplacées par des exemplaires du même datasheet
    if (!Array.isArray(hive.reinforcements)) hive.reinforcements = [];
    tyrUnits.forEach(function (u) {
      if (!(Number(u.woundsRemaining) > 0)) {
        var existing = null;
        for (var ri = 0; ri < hive.reinforcements.length; ri += 1) {
          if (hive.reinforcements[ri].datasheetId === u.datasheetId) { existing = hive.reinforcements[ri]; break; }
        }
        if (existing) existing.count = (Number(existing.count) || 1) + 1;
        else hive.reinforcements.push({ datasheetId: u.datasheetId, count: 1 });
      }
    });
    // Apprentissage observé entre missions (visible, explicable, jamais de dés modifiés) :
    // smKillsByDatasheet = fiches TYRANIDES détruites (clé = fiche tyranide) ;
    // tyrKillsByDatasheet = fiches SM détruites (clé = fiche SM) — les consommateurs lisent la seconde pour les cibles SM.
    hive.learned = (hive.learned && typeof hive.learned === 'object') ? hive.learned : { smKillsByDatasheet: {}, tyrKillsByDatasheet: {}, missions: 0 };
    hive.learned.smKillsByDatasheet = hive.learned.smKillsByDatasheet || {};
    hive.learned.tyrKillsByDatasheet = hive.learned.tyrKillsByDatasheet || {};
    hive.learned.missions = (Number(hive.learned.missions) || 0) + 1;
    tyrUnits.forEach(function (u) {
      if (!(Number(u.woundsRemaining) > 0)) hive.learned.smKillsByDatasheet[u.datasheetId] = (Number(hive.learned.smKillsByDatasheet[u.datasheetId]) || 0) + 1;
    });
    smUnits.forEach(function (u) {
      if (!(Number(u.woundsRemaining) > 0)) hive.learned.tyrKillsByDatasheet[u.datasheetId] = (Number(hive.learned.tyrKillsByDatasheet[u.datasheetId]) || 0) + 1;
    });
    hive.history.push({ missionId: missionId, outcome: outcome, round: battle.round, threatLevel: hive.threatLevel, adaptation: adaptation, mutations: hive.mutations.slice(), at: Date.now() });
    if (hive.history.length > 20) hive.history = hive.history.slice(hive.history.length - 20);
    camp.results = camp.results || {};
    if (camp.results[missionId]) camp.results[missionId].threatLevel = hive.threatLevel;

    return {
      outcome: outcome,
      xpTotal: xpTotal,
      requisitionGained: req,
      requisitionTotal: camp.requisition,
      missionIndex: missionIndex,
      nextUnlocked: camp.missionIndex,
      rankedUps: rankedUps,
      hiveThreat: (camp.hive && camp.hive.threatLevel) || 0,
      hiveAdaptation: adaptation || (camp.hive && camp.hive.adaptations && camp.hive.adaptations[camp.hive.adaptations.length - 1]) || null,
      hiveMutations: (camp.hive && camp.hive.mutations) ? camp.hive.mutations.slice() : [],
      hiveReinforcements: (camp.hive && camp.hive.reinforcements) ? camp.hive.reinforcements.map(function (r) { return { datasheetId: r.datasheetId, count: r.count }; }) : []
    };
  }

  function outcomeOf(score) {
    if (!score) return 'draw';
    if (score.SM > score.TYR) return 'win';
    if (score.TYR > score.SM) return 'loss';
    return 'draw';
  }

  /** Mission débloquée ? (index 1-based) */
  function missionUnlocked(camp, index) {
    if (!camp) return index === 1;
    return index <= (camp.missionIndex || 1);
  }

  /** Progression totale du pool (affichage). */
  function poolSummary(camp) {
    var out = { units: 0, xp: 0, kills: 0, casualties: 0, maxRank: RANKS[0] };
    (camp.pool || []).forEach(function (e) {
      out.units += 1;
      out.xp += Number(e.xp) || 0;
      out.kills += Number(e.kills) || 0;
      if (e.casualty) out.casualties += 1;
      var r = rankOf(e.xp);
      if (r.at > out.maxRank.at) out.maxRank = r;
    });
    return out;
  }

  return {
    XP: XP,
    RANKS: RANKS,
    REQUISITION: REQUISITION,
    rankOf: rankOf,
    newCampaign: newCampaign,
    isCampaign: isCampaign,
    entryOf: entryOf,
    ensureEntry: ensureEntry,
    gainXp: gainXp,
    addKill: addKill,
    addHonour: addHonour,
    endMission: endMission,
    outcomeOf: outcomeOf,
    missionUnlocked: missionUnlocked,
    poolSummary: poolSummary
  };
});
