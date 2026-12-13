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
      objectiveWeight: 1.3, prefer: 'hold', stayNearAllies: 8, risk: 0.35,
      suit: { hold: 1.4, assault: 0.4, infiltrate: 0.2, support: 1.8, artillery: 1.0 },
      desc: 'Appui : tient l\'objectif et reste près des organismes amis.'
    },
    /* --- Profils nommés par organisme (intentions tactiques, jamais de règles inventées) --- */
    TERMAGANT: {
      id: 'TERMAGANT', name: 'Tireur-occupant (TERMAGANT)', aggression: 0.55, shootWeight: 1.6, chargeThreshold: 6, holdWeight: 0.5,
      objectiveWeight: 1.5, prefer: 'ranged', risk: 0.45,
      suit: { hold: 2, assault: 0.4, infiltrate: 0.3, support: 0.8, artillery: 0.3 },
      prefs: { holder: 1.4, isolated: 1.2, character: 1.1 },
      desc: 'Occupation : avance vers les objectifs assignés, sature et tient le terrain, protège les organismes importants.'
    },
    HORMAGAUNT: {
      id: 'HORMAGAUNT', name: 'Assaut rapide (HORMAGAUNT)', aggression: 1.5, shootWeight: 0.3, chargeThreshold: 16, holdWeight: 0.1,
      objectiveWeight: 1.3, prefer: 'nearest', risk: 0.8,
      suit: { hold: 0.5, assault: 2, infiltrate: 0.8, support: 0.3, artillery: 0 },
      prefs: { holder: 1.5, isolated: 1.3 },
      desc: 'Assaut et conquête rapide : fonce vers les objectifs neutres ou ennemis et prépare les charges.'
    },
    GENESTEALER: {
      id: 'GENESTEALER', name: 'Embuscade chasseuse (GENESTEALER)', aggression: 1.3, shootWeight: 0.5, chargeThreshold: 15, holdWeight: 0.2,
      objectiveWeight: 1.0, prefer: 'isolated', risk: 0.65,
      suit: { hold: 0.4, assault: 1.6, infiltrate: 2, support: 0.3, artillery: 0 },
      prefs: { character: 1.5, support: 1.5, isolated: 1.6, holder: 1.2 },
      desc: 'Embuscade : contourne par les décors, chasse les unités isolées, de soutien et les personnages.'
    },
    LICTOR: {
      id: 'LICTOR', name: 'Infiltration (LICTOR)', aggression: 1.35, shootWeight: 0.6, chargeThreshold: 16, holdWeight: 0.25,
      objectiveWeight: 0.7, prefer: 'isolated', risk: 0.6,
      suit: { hold: 0.3, assault: 1.0, infiltrate: 2, support: 0.3, artillery: 0 },
      prefs: { character: 1.7, support: 1.6, isolated: 1.7 },
      desc: 'Infiltration : contourne les lignes, menace personnages isolés et arrière-garde sans attendre de cible à portée.'
    },
    DEATHLEAPER: {
      id: 'DEATHLEAPER', name: 'Terreur des personnages (DEATHLEAPER)', aggression: 1.4, shootWeight: 0.7, chargeThreshold: 16, holdWeight: 0.25,
      objectiveWeight: 0.6, prefer: 'isolated', risk: 0.6,
      suit: { hold: 0.3, assault: 1.2, infiltrate: 2, support: 0.3, artillery: 0 },
      prefs: { character: 2.0, support: 1.6, isolated: 1.5 },
      desc: 'Terreur : traque les personnages de commandement et les unités de soutien, menace permanente sur l\'arrière-garde.'
    },
    NEUROLICTOR: {
      id: 'NEUROLICTOR', name: 'Perturbation (NEUROLICTOR)', aggression: 1.0, shootWeight: 1.2, chargeThreshold: 10, holdWeight: 0.35,
      objectiveWeight: 0.8, prefer: 'support', risk: 0.5,
      suit: { hold: 0.6, assault: 0.8, infiltrate: 1.0, support: 2, artillery: 0.8 },
      prefs: { character: 1.4, holder: 1.2 },
      desc: 'Perturbation : se rapproche des concentrations ennemies et prépare les attaques des autres organismes.'
    },
    NEUROTYRANT: {
      id: 'NEUROTYRANT', name: 'Centre synaptique (NEUROTYRANT)', aggression: 0.8, shootWeight: 1.6, chargeThreshold: 8, holdWeight: 0.6,
      objectiveWeight: 0.9, prefer: 'support', stayNearAllies: 8, risk: 0.35, commander: true,
      suit: { hold: 1.0, assault: 0.4, infiltrate: 0.2, support: 2, artillery: 1.0 },
      prefs: { heavy: 1.3, character: 1.2, vehicle: 1.2, monster: 1.2 },
      desc: 'Centre de commandement synaptique : maintient la cohésion des groupes qui avancent et réagit à la perte d\'un relais.'
    },
    ZOANTHROPE: {
      id: 'ZOANTHROPE', name: 'Artillerie psychique (ZOANTHROPE)', aggression: 0.6, shootWeight: 2.0, chargeThreshold: 7, holdWeight: 0.55,
      objectiveWeight: 0.8, prefer: 'ranged', stayNearAllies: 6, risk: 0.4,
      suit: { hold: 0.5, assault: 0.3, infiltrate: 0.2, support: 1.5, artillery: 2 },
      prefs: { monster: 1.6, vehicle: 1.6, heavy: 1.7, character: 1.3 },
      desc: 'Artillerie psychique : cherche des positions de tir contre monstres, véhicules et cibles lourdes.'
    },
    MALECEPTOR: {
      id: 'MALECEPTOR', name: 'Contrôle de zone (MALECEPTOR)', aggression: 1.2, shootWeight: 1.1, chargeThreshold: 12, holdWeight: 0.3,
      objectiveWeight: 1.1, prefer: 'threat', risk: 0.6,
      suit: { hold: 0.8, assault: 1.6, infiltrate: 0.4, support: 1.2, artillery: 0.6 },
      prefs: { holder: 1.3, heavy: 1.2, isolated: 0.9 },
      desc: 'Contrôle de zone : progresse vers le centre et les concentrations ennemies, conteste les objectifs.'
    },
    'CARNIFEX-MELEE': {
      id: 'CARNIFEX-MELEE', name: 'Carnifex d\'assaut (CARNIFEX-MELEE)', aggression: 1.6, shootWeight: 0.4, chargeThreshold: 17, holdWeight: 0.2,
      objectiveWeight: 0.9, prefer: 'threat', risk: 0.7,
      suit: { hold: 1.0, assault: 2, infiltrate: 0.3, support: 0.5, artillery: 0 },
      prefs: { vehicle: 1.4, monster: 1.4, holder: 1.3, heavy: 1.4 },
      desc: 'Carnifex de corps à corps : recherche charges et combats contre véhicules, monstres et défenseurs.'
    },
    'CARNIFEX-GUN': {
      id: 'CARNIFEX-GUN', name: 'Carnifex de tir (CARNIFEX-GUN)', aggression: 0.9, shootWeight: 1.9, chargeThreshold: 10, holdWeight: 0.4,
      objectiveWeight: 0.9, prefer: 'threat', risk: 0.5,
      suit: { hold: 1.0, assault: 1.0, infiltrate: 0.3, support: 0.8, artillery: 1.6 },
      prefs: { vehicle: 1.5, monster: 1.5, heavy: 1.6 },
      desc: 'Carnifex de tir : recherche lignes de vue et portées efficaces contre les cibles lourdes.'
    },
    'CARNIFEX-MIXED': {
      id: 'CARNIFEX-MIXED', name: 'Carnifex polyvalent (CARNIFEX-MIXED)', aggression: 1.3, shootWeight: 1.2, chargeThreshold: 13, holdWeight: 0.3,
      objectiveWeight: 1.0, prefer: 'threat', risk: 0.6,
      suit: { hold: 1.0, assault: 1.7, infiltrate: 0.3, support: 0.6, artillery: 1.0 },
      prefs: { heavy: 1.4, holder: 1.3 },
      desc: 'Carnifex polyvalent : choisit tir ou assaut selon l\'équipement et la situation.'
    },
    SCREAMERKILLER: {
      id: 'SCREAMERKILLER', name: 'Percée (SCREAMER-KILLER)', aggression: 1.8, shootWeight: 0.8, chargeThreshold: 18, holdWeight: 0.15,
      objectiveWeight: 0.8, prefer: 'threat', risk: 0.85,
      suit: { hold: 0.5, assault: 2, infiltrate: 0.5, support: 0.4, artillery: 0.3 },
      prefs: { holder: 1.5, heavy: 1.3 },
      desc: 'Percée : fonce sur le flanc ou le centre choisi, brise les lignes et les défenseurs d\'objectifs.'
    },
    TYRANNOFEX: {
      id: 'TYRANNOFEX', name: 'Artillerie lourde (TYRANNOFEX)', aggression: 0.5, shootWeight: 2.4, chargeThreshold: 6, holdWeight: 0.8,
      objectiveWeight: 0.7, prefer: 'threat', risk: 0.35,
      suit: { hold: 0.8, assault: 0.4, infiltrate: 0.1, support: 1.0, artillery: 2 },
      prefs: { vehicle: 1.8, monster: 1.8, heavy: 2.0, character: 1.2 },
      desc: 'Artillerie lourde : recherche des positions de tir contre véhicules, monstres et dreadnoughts.'
    },
    TRYGON: {
      id: 'TRYGON', name: 'Embuscade souterraine (TRYGON)', aggression: 1.5, shootWeight: 0.7, chargeThreshold: 16, holdWeight: 0.2,
      objectiveWeight: 1.1, prefer: 'isolated', risk: 0.7,
      suit: { hold: 0.8, assault: 1.8, infiltrate: 2, support: 0.3, artillery: 0 },
      prefs: { holder: 1.4, isolated: 1.4, heavy: 1.2 },
      desc: 'Embuscade souterraine : perce les lignes arrière, menace objectifs peu défendus et unités isolées.'
    },
    'NORN-EMISSARY': {
      id: 'NORN-EMISSARY', name: 'Gardien d\'objectif (NORN-EMISSARY)', aggression: 0.8, shootWeight: 1.2, chargeThreshold: 10, holdWeight: 0.9,
      objectiveWeight: 1.8, prefer: 'hold', risk: 0.4,
      suit: { hold: 2, assault: 0.8, infiltrate: 0.2, support: 0.8, artillery: 0.6 },
      prefs: { holder: 1.6, heavy: 1.2 },
      desc: 'Gardien : progresse vers son objectif assigné, s\'y installe durablement et intercepte ce qui le menace.'
    },
    'NORN-ASSIMILATOR': {
      id: 'NORN-ASSIMILATOR', name: 'Chasseur de menaces majeures (NORN-ASSIMILATOR)', aggression: 1.6, shootWeight: 0.6, chargeThreshold: 17, holdWeight: 0.2,
      objectiveWeight: 0.8, prefer: 'threat', risk: 0.7,
      suit: { hold: 0.5, assault: 1.8, infiltrate: 0.6, support: 0.4, artillery: 0.2 },
      prefs: { vehicle: 1.7, monster: 1.7, heavy: 1.9, character: 1.4 },
      desc: 'Prédateur : traque directement véhicules, monstres et personnages importants, ignore les petites proies.'
    },
    SWARMLORD: {
      id: 'SWARMLORD', name: 'Commandant de la Ruche (SWARMLORD)', aggression: 1.3, shootWeight: 1.4, chargeThreshold: 14, holdWeight: 0.5,
      objectiveWeight: 1.2, prefer: 'threat', risk: 0.55, commander: true,
      suit: { hold: 1.0, assault: 1.6, infiltrate: 0.4, support: 1.5, artillery: 0.8 },
      prefs: { character: 1.6, heavy: 1.4, holder: 1.3 },
      desc: 'Commandant suprême : coordonne les groupes, concentre les attaques et intervient sur les combats décisifs.'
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
    // Profils nommés par organisme (avant les génériques) — détection par nom, jamais par id.
    if (/swarmlord/i.test(name)) return 'SWARMLORD';
    if (/norn emissary/i.test(name)) return 'NORN-EMISSARY';
    if (/norn assimilator/i.test(name)) return 'NORN-ASSIMILATOR';
    if (/deathleaper/i.test(name)) return 'DEATHLEAPER';
    if (/neurolictor/i.test(name)) return 'NEUROLICTOR';
    if (/neurotyrant/i.test(name)) return 'NEUROTYRANT';
    if (/maleceptor/i.test(name)) return 'MALECEPTOR';
    if (/screamer-killer/i.test(name)) return 'SCREAMERKILLER';
    if (/tyrannofex/i.test(name)) return 'TYRANNOFEX';
    if (/trygon/i.test(name)) return 'TRYGON';
    if (/zoanthrope/i.test(name)) return 'ZOANTHROPE';
    if (/carnifex|old one eye/i.test(name)) {
      var cRanged = (ds.weapons || []).filter(function (w) { return w.type === 'Ranged'; }).length;
      var cMelee = (ds.weapons || []).filter(function (w) { return w.type === 'Melee'; }).length;
      if (cRanged && !cMelee) return 'CARNIFEX-GUN';
      if (cMelee && !cRanged) return 'CARNIFEX-MELEE';
      return 'CARNIFEX-MIXED';
    }
    if (/genestealer|von ryan/i.test(name)) return 'GENESTEALER';
    if (/^lictor/i.test(name)) return 'LICTOR';
    if (/hormagaunt/i.test(name)) return 'HORMAGAUNT';
    if (/termagant/i.test(name) && !/neurogaunt/i.test(name)) return 'TERMAGANT';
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

  function profSuit(prof) {
    if (prof && prof.suit) return prof.suit;
    var table = {
      SWARM: { hold: 0.8, assault: 2, infiltrate: 0.6, support: 0.3, artillery: 0 },
      GUN: { hold: 1.2, assault: 0.5, infiltrate: 0.3, support: 0.8, artillery: 1.6 },
      SYNAPSE: { hold: 1.0, assault: 0.5, infiltrate: 0.2, support: 2, artillery: 1.0 },
      MONSTER: { hold: 1.0, assault: 1.8, infiltrate: 0.4, support: 0.5, artillery: 0.6 },
      FLYER: { hold: 0.7, assault: 1.2, infiltrate: 1.6, support: 0.4, artillery: 0.8 },
      SPORE: { hold: 0.2, assault: 1.0, infiltrate: 0.5, support: 0.2, artillery: 0 },
      AMBUSH: { hold: 0.4, assault: 1.4, infiltrate: 2, support: 0.3, artillery: 0 },
      SUPPORT: { hold: 1.4, assault: 0.4, infiltrate: 0.2, support: 1.8, artillery: 1.0 }
    };
    return table[prof && prof.id] || { hold: 1, assault: 1, infiltrate: 0.5, support: 0.5, artillery: 0.5 };
  }
  function profRisk(prof) {
    return prof && isFinite(Number(prof.risk)) ? Number(prof.risk) : 0.5;
  }
  /** Facteur de préférence de cible du profil (personnages, lourds, détenteurs d'objectif, apprentissage observé…). */
  function prefFactor(prof, e) {
    if (!e) return 1;
    var learnedFactor = e.learned ? 1 + Math.min(0.4, Number(e.learned) * 0.08) : 1;
    if (!prof || !prof.prefs) return learnedFactor;
    var f = learnedFactor;
    var prefs = prof.prefs;
    if (e.isCharacter && prefs.character) f *= prefs.character;
    if (e.isSupport && prefs.support) f *= prefs.support;
    if (e.isMonster && prefs.monster) f *= prefs.monster;
    if (e.isVehicle && prefs.vehicle) f *= prefs.vehicle;
    if (e.heavy && prefs.heavy) f *= prefs.heavy;
    if (e.objectiveHolder && prefs.holder) f *= prefs.holder;
    if (prefs.isolated && (e.isolated || (e.distToFriends || 0) > 9)) f *= prefs.isolated;
    return Math.min(2.4, Math.max(0.5, f));
  }

  /**
   * Niveau 1 — plan stratégique collectif de la Ruche.
   * world : { units:[{id,side,profile,x,y,wounds,models,value,isSynapse}], objectives:[{id,name,x,y,holder,smNear,tyrNear,smNearest,accessible}],
   *           reserves:[{datasheetId,profile,round}], difficulty, round, roundsTotal, previous:{unitId:{objectiveId}} }
   * Renvoie { objectives (état/valeur/emplacements assignés), assignments, groups, reserves, planName, depth, hasSwarmlord }.
   * Déterministe : mêmes entrées → même plan (tri stable sur unitId/objectiveId).
   */
  function planHive(world) {
    var w = world || {};
    var diff = String(w.difficulty || 'normal');
    var depth = diff === 'easy' ? 0 : (diff === 'hard' ? 2 : (diff === 'implacable' ? 3 : 1));
    var tyrUnits = (w.units || []).filter(function (u) { return u.side === 'TYR'; });
    var smUnits = (w.units || []).filter(function (u) { return u.side === 'SM'; });
    var roundsTotal = Math.max(1, Number(w.roundsTotal) || 5);
    var round = Math.max(1, Number(w.round) || 1);
    var roundsLeft = Math.max(1, roundsTotal - round + 1);
    var hasSwarmlord = tyrUnits.some(function (u) { return u.profile === 'SWARMLORD'; });
    var objectives = (w.objectives || []).map(function (o) {
      var smNear = Math.max(0, Number(o.smNear) || 0);
      var tyrNear = Math.max(0, Number(o.tyrNear) || 0);
      var state;
      if (o.accessible === false) state = 'inaccessible';
      else if (o.holder === 'TYR') state = smNear > 0 ? 'contested' : 'tyr';
      else if (o.holder === 'SM') state = tyrNear > 0 ? 'contested' : 'sm';
      else state = 'neutral';
      var threatened = state === 'tyr' && isFinite(Number(o.smNearest)) && Number(o.smNearest) <= 12;
      var value = 5 * roundsLeft * (state === 'neutral' ? 1.15 : (state === 'contested' ? 1.25 : (state === 'sm' ? 1.2 : 0.7)));
      if (state === 'neutral' && smNear === 0 && tyrNear === 0) value *= 1.1;
      if (state === 'inaccessible') value = 0;
      var slots = 0;
      if (state === 'inaccessible') slots = 0;
      else if (state === 'tyr') slots = threatened ? 2 : 1;
      else slots = smNear >= 6 ? 3 : 2;
      if (depth >= 3 && (state === 'contested' || state === 'sm')) slots += 1; // Ruche implacable : effort combiné supplémentaire
      if (depth === 0) slots = Math.min(slots, 1);
      // Abandon explicite : objectif tenu écrasé par une force très supérieure — mieux vaut réallouer ailleurs.
      if (((state === 'tyr' && threatened) || state === 'contested') && smNear >= tyrNear * 2 + 4 && tyrNear <= 3) { state = 'abandoned'; slots = 0; value *= 0.2; }
      return { id: o.id, name: o.name, x: o.x, y: o.y, state: state, value: Math.round(value * 10) / 10, slots: slots, assigned: [], smNear: smNear, tyrNear: tyrNear, threatened: threatened };
    });
    var objById = {};
    objectives.forEach(function (o) { objById[o.id] = o; });
    function suitability(prof, ob) {
      var s = profSuit(prof);
      if (ob.state === 'tyr') return (s.hold || 0) * 1.3 + (s.support || 0) * 0.3;
      if ((s.infiltrate || 0) >= 1.8) return (s.infiltrate || 0) * 0.9 + (s.assault || 0) * 0.5;
      return Math.max(s.assault || 0, s.hold || 0, s.artillery || 0) * 0.9 + (s.infiltrate || 0) * 0.35;
    }
    var previous = (w.previous && typeof w.previous === 'object') ? w.previous : {};
    var synapseUnits = tyrUnits.filter(function (u) { return u.isSynapse; });
    var pairs = [];
    tyrUnits.forEach(function (u) {
      var prof = PROFILES[u.profile] || PROFILES.SWARM;
      objectives.forEach(function (ob) {
        if (ob.slots <= 0) return;
        var d = dist(u, ob);
        var suitPair = profSuit(prof);
        var score = suitability(prof, ob) * (2.2 - Math.min(2, d / 18)) + ob.value / 25 - d * 0.012;
        // Synergie synaptique : un objectif à portée d'un organisme synaptique vaut plus pour ses protecteurs.
        if ((suitPair.hold || 0) >= 1 && synapseUnits.some(function (su) { return dist(su, ob) <= 12; })) score += 0.2 * (suitPair.hold || 0);
        if (depth === 0 && d > 12) score -= 2.5;
        // Mémoire tactique validée : bonus seulement si l'objectif précédent existe encore et reste utile.
        if (depth >= 1 && previous[u.id] && previous[u.id].objectiveId === ob.id && ob.state !== 'abandoned' && ob.state !== 'inaccessible') score *= 1.3;
        pairs.push({ unitId: u.id, objectiveId: ob.id, score: score, dist: d });
      });
    });
    pairs.sort(function (a, b) {
      return (b.score - a.score) || (a.dist - b.dist) || String(a.unitId).localeCompare(String(b.unitId)) || String(a.objectiveId).localeCompare(String(b.objectiveId));
    });
    var assignments = {};
    pairs.forEach(function (pr) {
      if (assignments[pr.unitId]) return;
      var ob = objById[pr.objectiveId];
      if (!ob || ob.assigned.length >= ob.slots) return;
      var u2 = tyrUnits.find(function (x) { return x.id === pr.unitId; });
      var prof2 = PROFILES[u2.profile] || PROFILES.SWARM;
      var suit2 = profSuit(prof2);
      var intent = ob.state === 'tyr' ? 'guard' : ((suit2.infiltrate || 0) >= 1.8 ? 'ambush' : 'objective');
      assignments[pr.unitId] = {
        intent: intent, objectiveId: ob.id, group: null,
        reason: 'Objectif ' + ob.name + ' (' + ob.state + ', valeur ' + ob.value + ')',
        createdRound: (previous[pr.unitId] && previous[pr.unitId].objectiveId === ob.id && previous[pr.unitId].createdRound) || round,
        destinationLabel: 'objectif ' + ob.name,
        abandonIf: 'objectif perdu, saturé, inaccessible ou menace supérieure'
      };
      ob.assigned.push(pr.unitId);
    });
    function priorityEnemyFor(u, prof) {
      var best = null, bestScore = -Infinity;
      smUnits.forEach(function (e) {
        var sc = (e.value || 1) * prefFactor(prof, e) / (1 + dist(u, e) * 0.15);
        if (w.secondaryObjective && w.secondaryObjective.kind === 'kill-character' && e.isCharacter) sc *= 1.5;
        if (sc > bestScore) { bestScore = sc; best = e; }
      });
      return best;
    }
    // Organisme synaptique menacé par une arme lourde ennemie à portée : désigner le protecteur le plus proche.
    var threatenedSynapse = null;
    tyrUnits.forEach(function (u) {
      if (!u.isSynapse) return;
      var danger = smUnits.some(function (e) { return Number(e.range) > 0 && e.heavy && dist(u, e) <= Number(e.range); });
      if (danger && !threatenedSynapse) threatenedSynapse = u;
    });
    var protectorId = null, protectorDist = Infinity;
    if (threatenedSynapse) {
      // D'abord le plus proche NON assigné ; à défaut, réassigner le plus proche
      // dont l'objectif assigné a un défenseur en surplus (ne jamais laisser le synapse sans garde).
      var protectorCandidates = tyrUnits.filter(function (c) { return c.id !== threatenedSynapse.id && !c.isSynapse; })
        .sort(function (a, b) { return dist(a, threatenedSynapse) - dist(b, threatenedSynapse); });
      var freeProtector = protectorCandidates.find(function (c) { return !assignments[c.id]; });
      if (freeProtector) protectorId = freeProtector.id;
      else {
        // Réassignation d'un défenseur en surplus : le PLUS ÉLOIGNÉ du synapse part protéger
        // (le plus proche reste sur l'objectif).
        var surplusCandidates = protectorCandidates.filter(function (c) {
          var a = assignments[c.id];
          if (!a || !a.objectiveId) return false;
          var ob = objById[a.objectiveId];
          return ob && ob.assigned.length > 1;
        }).sort(function (a, b) { return dist(b, threatenedSynapse) - dist(a, threatenedSynapse); });
        var surplusProtector = surplusCandidates.length ? surplusCandidates[0] : null;
        if (surplusProtector) {
          var prevObj = objById[assignments[surplusProtector.id].objectiveId];
          if (prevObj) prevObj.assigned = prevObj.assigned.filter(function (x) { return x !== surplusProtector.id; });
          delete assignments[surplusProtector.id];
          protectorId = surplusProtector.id;
        }
      }
    }
    tyrUnits.forEach(function (u) {
      if (assignments[u.id]) return;
      var prof = PROFILES[u.profile] || PROFILES.SWARM;
      var s = profSuit(prof);
      var synapseAlly = null;
      tyrUnits.forEach(function (a) {
        if (a.id !== u.id && a.isSynapse && (!synapseAlly || dist(u, a) < dist(u, synapseAlly))) synapseAlly = a;
      });
      var memoryFields = { createdRound: round, abandonIf: 'cible détruite, destination inaccessible ou menace supérieure' };
      if (u.id === protectorId && threatenedSynapse) {
        assignments[u.id] = Object.assign({ intent: 'guard', targetId: threatenedSynapse.id, group: null, reason: 'Protéger ' + (threatenedSynapse.name || threatenedSynapse.id) + ' (synapse menacée)', destinationLabel: 'protéger ' + (threatenedSynapse.name || threatenedSynapse.id) }, memoryFields);
      } else if (prof.stayNearAllies || (s.support || 0) >= 1.8) {
        assignments[u.id] = Object.assign({ intent: 'support-synapse', targetId: synapseAlly ? synapseAlly.id : null, group: null, reason: synapseAlly ? 'Ralliement synaptique' : 'Soutien du groupe', destinationLabel: 'ralliement synaptique' }, memoryFields);
      } else if ((s.artillery || 0) >= 1.6) {
        var te = priorityEnemyFor(u, prof);
        assignments[u.id] = Object.assign({ intent: 'shoot-position', targetId: te ? te.id : null, group: null, reason: te ? 'Position de tir contre ' + te.name : 'Recherche de ligne de vue', destinationLabel: te ? 'position de tir sur ' + te.name : 'recherche de ligne de vue' }, memoryFields);
      } else if ((s.infiltrate || 0) >= 1.8) {
        var ie = priorityEnemyFor(u, prof);
        assignments[u.id] = Object.assign({ intent: 'ambush', targetId: ie ? ie.id : null, group: null, reason: ie ? 'Contournement vers ' + ie.name : 'Embuscade latérale', destinationLabel: ie ? 'contourner vers ' + ie.name : 'embuscade latérale' }, memoryFields);
      } else {
        var ae = priorityEnemyFor(u, prof);
        assignments[u.id] = Object.assign({ intent: 'assault', targetId: ae ? ae.id : null, group: null, reason: ae ? 'Assaut sur ' + ae.name : 'Progression vers l\'ennemi', destinationLabel: ae ? ae.name : 'ennemi le plus proche' }, memoryFields);
      }
    });
    // Coordination du Swarmlord : concentrer une unité d'assaut de l'objectif le plus chargé
    // sur l'objectif du commandant si un emplacement y est libre, et focaliser les assauts secondaires.
    var swarmlordUnit = tyrUnits.find(function (u) { return u.profile === 'SWARMLORD'; }) || null;
    if (swarmlordUnit && assignments[swarmlordUnit.id]) {
      var swObjId = assignments[swarmlordUnit.id].objectiveId || null;
      var swObj = swObjId ? objById[swObjId] : null;
      if (swObj && swObj.assigned.length < swObj.slots) {
        var donorObj = null, donorCount = 0;
        objectives.forEach(function (o) { if (o.id !== swObjId && o.assigned.length > donorCount) { donorCount = o.assigned.length; donorObj = o; } });
        if (donorObj) {
          var candId = donorObj.assigned.find(function (uid) {
            var uu = tyrUnits.find(function (x) { return x.id === uid; });
            var pp = uu && PROFILES[uu.profile];
            return pp && (profSuit(pp).assault || 0) >= 1.4 && uid !== swarmlordUnit.id;
          });
          if (candId) {
            donorObj.assigned = donorObj.assigned.filter(function (x) { return x !== candId; });
            swObj.assigned.push(candId);
            assignments[candId].objectiveId = swObjId;
            if (assignments[candId].intent === 'guard') assignments[candId].intent = 'objective';
            assignments[candId].destinationLabel = 'objectif ' + swObj.name;
            assignments[candId].reason = 'Coordination du Swarmlord : concentration sur ' + swObj.name;
          }
        }
      }
      var swTarget = assignments[swarmlordUnit.id].targetId || null;
      if (!swTarget) {
        var swEnemy = priorityEnemyFor(swarmlordUnit, PROFILES[swarmlordUnit.profile] || PROFILES.SWARM);
        if (swEnemy) swTarget = swEnemy.id;
      }
      if (swTarget) {
        tyrUnits.forEach(function (u) {
          var aa = assignments[u.id];
          if (aa && aa.intent === 'assault' && !aa.objectiveId) aa.targetId = swTarget;
        });
      }
    }
    function groupOf(u) {
      var a = assignments[u.id];
      if (!a) return 'soutien';
      if (a.intent === 'ambush') return 'infiltration';
      if (a.intent === 'guard') return 'défense';
      if (a.intent === 'support-synapse' || a.intent === 'shoot-position') return 'soutien';
      return 'assaut';
    }
    var groupsMap = {};
    tyrUnits.forEach(function (u) {
      var g = groupOf(u);
      (groupsMap[g] = groupsMap[g] || []).push(u.id);
      assignments[u.id].group = g;
    });
    var groups = Object.keys(groupsMap).map(function (g) {
      var objCounts = {};
      groupsMap[g].forEach(function (uid) { var oid = assignments[uid].objectiveId; if (oid) objCounts[oid] = (objCounts[oid] || 0) + 1; });
      var bestObj = null, bestN = 0;
      Object.keys(objCounts).forEach(function (oid) { if (objCounts[oid] > bestN) { bestN = objCounts[oid]; bestObj = oid; } });
      // Un commandant présent dans le groupe fixe l'objectif du groupe.
      var commanderMember = groupsMap[g].find(function (uid) {
        var uu = tyrUnits.find(function (x) { return x.id === uid; });
        var pp = uu && PROFILES[uu.profile];
        return pp && pp.commander && assignments[uid].objectiveId;
      });
      if (commanderMember) bestObj = assignments[commanderMember].objectiveId;
      var targetCounts = {};
      groupsMap[g].forEach(function (uid) { var tid = assignments[uid].targetId; if (tid) targetCounts[tid] = (targetCounts[tid] || 0) + 1; });
      var bestTarget = null, bestTargetN = 0;
      Object.keys(targetCounts).forEach(function (tid) { if (targetCounts[tid] > bestTargetN) { bestTargetN = targetCounts[tid]; bestTarget = tid; } });
      return { id: g, unitIds: groupsMap[g], objectiveId: bestObj, targetId: bestTarget };
    });
    // Objectif secondaire de mission (optionnel, données missions) : tenir N objectifs.
    var secondary = w.secondaryObjective || null;
    if (secondary && secondary.kind === 'hold-count') {
      objectives.forEach(function (o) { o.value = Math.round(o.value * 1.3 * 10) / 10; });
    }
    var planName = 'Progression générale';
    if (objectives.some(function (o) { return o.state === 'contested' && o.assigned.length; })) planName = 'Contester les objectifs disputés';
    else if (objectives.some(function (o) { return o.state === 'sm' && o.assigned.length; })) planName = 'Prise rapide des objectifs';
    else if (objectives.some(function (o) { return o.state === 'tyr' && o.assigned.length; })) planName = 'Consolider les objectifs tenus';
    if (hasSwarmlord && depth >= 2) planName = 'Coordination du Swarmlord — ' + planName;
    var reserves = (w.reserves || []).map(function (r) {
      var best = null, bestScore = -Infinity;
      objectives.forEach(function (o) {
        if (o.state === 'inaccessible' || o.state === 'abandoned') return;
        var sc = o.value - o.tyrNear * 2;
        if (sc > bestScore) { bestScore = sc; best = o; }
      });
      return { datasheetId: r.datasheetId, profile: r.profile, round: r.round, objectiveId: best ? best.id : null };
    });
    return { objectives: objectives, assignments: assignments, groups: groups, reserves: reserves, planName: planName, depth: depth, hasSwarmlord: hasSwarmlord };
  }

  /** Destinations tactiques candidates pour decide() (score de préférence, faisabilité vérifiée ensuite). */
  function destinationCandidates(w, prof) {
    var out = [];
    var u = w.unit;
    function addDest(x, y, label, bonus) { if (isFinite(x) && isFinite(y)) out.push({ x: x, y: y, label: label, score: bonus }); }
    var intent = w.intent || null;
    var objectives = w.objectives || [];
    function findObjective(id) { return objectives.find(function (o) { return o.id === id; }) || null; }
    if (intent && intent.objectiveId) {
      var io = findObjective(intent.objectiveId);
      if (io) addDest(io.x, io.y, 'objectif ' + io.name, 2.2 + Math.min(1, (io.value || 5) / 25));
    }
    if (intent && intent.targetId && intent.intent !== 'support-synapse') {
      var ie = (w.enemies || []).find(function (e) { return e.id === intent.targetId; });
      if (ie) addDest(ie.x, ie.y, 'cible ' + (ie.name || 'prioritaire'), 1.7);
      if (!ie && intent.intent === 'guard') {
        var allyDest = (w.allies || []).find(function (a) { return a.id === intent.targetId; });
        if (allyDest) addDest(allyDest.x, allyDest.y, 'protéger l\'organisme allié', 1.8);
      }
    }
    if (intent && (intent.intent === 'support-synapse' || intent.intent === 'guard') && w.synapseAnchor) {
      addDest(w.synapseAnchor.x, w.synapseAnchor.y, 'ralliement synaptique', 1.7);
    }
    var bestObj = null, bestObjScore = -Infinity;
    objectives.forEach(function (o) {
      if (o.state === 'inaccessible' || o.state === 'abandoned') return;
      var sc = (o.value || 5) / (1 + dist(u, o) * 0.4);
      if (sc > bestObjScore) { bestObjScore = sc; bestObj = o; }
    });
    if (bestObj) addDest(bestObj.x, bestObj.y, 'objectif ' + bestObj.name, 1.2 + Math.min(1, (bestObj.value || 5) / 25));
    if (prof.shootWeight >= 1.4 && w.enemies && w.enemies.length && Number(w.maxRange) > 0) {
      var bt = null, bs = -Infinity;
      w.enemies.forEach(function (e) {
        var sc2 = (e.value || 1) * prefFactor(prof, e);
        if (sc2 > bs) { bs = sc2; bt = e; }
      });
      if (bt) {
        var baseDist = Math.max(4, Number(w.maxRange) * 0.8);
        var baseAng = Math.atan2(u.y - bt.y, u.x - bt.x);
        var twLim = (w.table && Number(w.table.w)) || 44;
        var thLim = (w.table && Number(w.table.h)) || 30;
        [-0.6, 0, 0.6, 1.2].forEach(function (off) {
          var px = Math.max(0.5, Math.min(twLim - 0.5, bt.x + Math.cos(baseAng + off) * baseDist));
          var py = Math.max(0.5, Math.min(thLim - 0.5, bt.y + Math.sin(baseAng + off) * baseDist));
          var los = Terrain.lineOfSight({ x: px, y: py }, { x: bt.x, y: bt.y }, w.terrain || [], {});
          addDest(px, py, 'position de tir sur ' + (bt.name || 'cible'), los.visible ? 1.9 : 0.7);
        });
      }
    }
    var suitNow = profSuit(prof);
    if ((suitNow.infiltrate || 0) >= 1.4) {
      var bestPiece = null, bestPieceDist = Infinity;
      (w.terrain || []).forEach(function (p) {
        var pd = dist(u, p);
        if (pd < bestPieceDist) { bestPieceDist = pd; bestPiece = p; }
      });
      if (bestPiece) {
        // Bord de la pièce le plus proche, repoussé légèrement vers l'unité (jamais le centre bloquant).
        var phw = (Number(bestPiece.w) || 2) / 2, phh = (Number(bestPiece.h) || 2) / 2;
        var ex = Math.max(bestPiece.cx - phw, Math.min(bestPiece.cx + phw, u.x));
        var ey = Math.max(bestPiece.cy - phh, Math.min(bestPiece.cy + phh, u.y));
        var edx = u.x - ex, edy = u.y - ey;
        var edl = Math.hypot(edx, edy) || 1;
        addDest(ex + edx / edl * 0.6, ey + edy / edl * 0.6, 'position d\'embuscade', 1.3);
      }
    }
    if (prof.stayNearAllies && w.synapseAnchor) addDest(w.synapseAnchor.x, w.synapseAnchor.y, 'cohésion synaptique', 1.1);
    // Réévaluation défensive : un organisme prudent menacé par une arme lourde cherche à se soustraire.
    var guardingHere = false;
    if (intent && (intent.intent === 'guard' || intent.intent === 'objective') && intent.objectiveId) {
      var guardObj = findObjective(intent.objectiveId);
      if (guardObj && dist(u, guardObj) <= 3) guardingHere = true;
    }
    if (profRisk(prof) <= 0.4 && !guardingHere) {
      var threatNear = (w.enemies || []).find(function (e) { return e.heavy && Number(e.range) > 0 && dist(u, e) <= Number(e.range); });
      if (threatNear) {
        var fleeDx = u.x - threatNear.x, fleeDy = u.y - threatNear.y;
        var fleeLen = Math.hypot(fleeDx, fleeDy) || 1;
        var fleeDist = Math.max(4, Number(w.move) || 6);
        addDest(u.x + fleeDx / fleeLen * fleeDist, u.y + fleeDy / fleeLen * fleeDist, 'se soustraire à ' + (threatNear.name || 'la menace'), 1.8);
      }
    }
    return out;
  }
  function destDanger(w, dest) {
    var danger = 0;
    var sorted = (w.enemies || []).slice().sort(function (a, b) { return dist(dest, a) - dist(dest, b); }).slice(0, 6);
    sorted.forEach(function (e) {
      if (!(Number(e.range) > 0)) return;
      if (dist(dest, e) <= Number(e.range) && Terrain.lineOfSight(dest, e, w.terrain || [], {}).visible) danger += Math.min(2, (e.value || 1) / 60);
    });
    return danger;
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
        var score = prof.shootWeight * (1 + (1 - Math.min(1, (e.wounds || 1) / 10))) * prefFactor(prof, e);
        if (w.intent && w.intent.targetId === e.id) score *= 2.5; // concentration ordonnée par le plan
        else if (w.groupTargetId && w.groupTargetId === e.id) score *= 1.6; // cible du groupe tactique
        if (prof.prefer === 'threat') score *= (1 + Math.min(3, (e.value || 1) / 10));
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
        var cscore = prof.aggression * (0.4 + 0.6 * chance) * weakFactor * synapseBonus * prefFactor(prof, ce);
        if (w.intent && w.intent.targetId === ce.id) cscore *= 2.5;
        else if (w.groupTargetId && w.groupTargetId === ce.id) cscore *= 1.6;
        if (prof.prefer === 'isolated' && (ce.distToFriends || 0) > 9) cscore *= 1.5;
        if (prof.prefer === 'threat') cscore *= (1 + Math.min(3, (ce.value || 1) / 8));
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
        if (o.state === 'abandoned') continue; // objectif abandonné par le plan : ne pas y retourner par l'ancien chemin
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
    var guardingObjective = false;
    if (w.intent && (w.intent.intent === 'guard' || w.intent.intent === 'objective') && w.intent.objectiveId) {
      var guardObjNow = (w.objectives || []).find(function (oo) { return oo.id === w.intent.objectiveId; });
      if (guardObjNow) {
        var guardDist = guardObjNow.dist !== undefined ? Number(guardObjNow.dist) : dist(w.unit, guardObjNow);
        if (guardDist <= 3) guardingObjective = true;
      }
    }
    if (!chargeOnly && w.enemies.length && (prof.aggression > 0.6 || !anyShootable)) {
      var near = nearest(w.enemies, w.unit);
      if (near && near.dist > 2) {
        var advScore = prof.aggression * 0.9 * synapseBonus * (near.dist <= move ? 1.15 : 1);
        if (!anyShootable && prof.shootWeight >= 1) advScore += prof.shootWeight * 0.7; // entrer dans la portée de tir
        if (guardingObjective) advScore *= 0.3; // tenir son poste plutôt que chasser
        cands.push({ kind: 'advance', targetId: near.item.id, score: advScore * diffMul, reason: 'Progression vers l\'ennemi le plus proche (' + near.dist.toFixed(1) + '").' });
      }
    }

    // Destination tactique proactive (objectif assigné, position de tir, ralliement…) :
    // une unité hors de portée doit toujours pouvoir choisir un déplacement avec intention.
    if (!chargeOnly) {
      var destCands = destinationCandidates(w, prof);
      destCands.sort(function (a, b) { return b.score - a.score; });
      var testedDests = 0;
      var bestDest = null;
      for (var di = 0; di < destCands.length && testedDests < 4; di += 1) {
        var dc = destCands[di];
        if (dist(w.unit, dc) < 1) continue;
        if (!prof.flying) {
          var insideDest = Terrain.insideTerrain(dc, w.terrain || []);
          if (insideDest && (Terrain.TYPES[insideDest.type] || {}).blocksMovement) continue; // destination dans un obstacle bloquant
        }
        testedDests += 1;
        var danger = destDanger(w, dc);
        var adjScore = dc.score - danger * (1.2 - profRisk(prof));
        var routed = pathToward(w.unit, dc, w.table, w.terrain || [], { flying: prof.flying, blockedPoints: w.blockedPoints || [] });
        if (!routed.length && Terrain.movementBlocked(w.unit, dc, w.terrain || [], { flying: prof.flying }).blocked) continue; // A* introuvable ≠ libre
        var pathLen = 0;
        var prevPoint = w.unit;
        var routePoints = routed.length ? routed.concat([dc]) : [dc];
        routePoints.forEach(function (rp) { pathLen += dist(prevPoint, rp); prevPoint = rp; });
        if (pathLen > move + 6 && dist(w.unit, dc) > move) continue; // trop loin même avec une avance
        // Comparer les destinations faisables par score AJUSTÉ du danger (pas le brut).
        if (!bestDest || adjScore > bestDest.adjScore) bestDest = { dc: dc, adjScore: adjScore, danger: danger };
      }
      if (bestDest) {
        cands.push({
          kind: 'move-intent', dest: { x: bestDest.dc.x, y: bestDest.dc.y }, destLabel: bestDest.dc.label,
          intent: w.intent ? (w.intent.intent || null) : null,
          group: w.intent ? (w.intent.group || null) : null,
          score: bestDest.adjScore * diffMul,
          reason: 'Destination tactique : ' + bestDest.dc.label + ' (score ' + bestDest.adjScore.toFixed(2) + ', danger estimé ' + bestDest.danger.toFixed(2) + ').'
        });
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
    best.intent = w.intent ? { kind: w.intent.intent || null, objectiveId: w.intent.objectiveId || null, targetId: w.intent.targetId || null, group: w.intent.group || null } : null;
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
    var simplified = Terrain.simplifyPath(path);
    // La simplification peut couper les coins dans un cercle bloqué (allié) : si un segment
    // simplifié traverse un point bloqué, conserver le chemin grille non simplifié.
    function segmentHitsBlocked(p1, p2) {
      var len = dist(p1, p2);
      var steps = Math.max(1, Math.ceil(len / 0.5));
      for (var si = 1; si < steps; si += 1) {
        var tt = si / steps;
        if (extraAt({ x: p1.x + (p2.x - p1.x) * tt, y: p1.y + (p2.y - p1.y) * tt })) return true;
      }
      return false;
    }
    var prev = from;
    for (var pi = 0; pi < simplified.length; pi += 1) {
      if (segmentHitsBlocked(prev, simplified[pi])) return path;
      prev = simplified[pi];
    }
    return simplified;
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

  /**
   * Plan de réserves de la Ruche (déterministe et lisible dans le journal).
   * Entrée : [{ id, name, points, deepStrike, reposition, synapse,
   *            countsAgainstLimit, aerialOnly }]
   * Sortie : { ids, points, limit, total, reasons }
   * Choix : Deep Strike d'abord, puis unités repositionnables, puis coût
   * croissant. Au moins 2 unités restent sur la table et le dernier relais
   * synaptique n'est jamais mis en réserve. Plafond dur : 50 % des points.
   */
  function reservePlan(units, opts) {
    var list = Array.isArray(units) ? units.filter(Boolean) : [];
    var o = opts || {};
    var total = list.reduce(function (s, u) { return s + (Number(u.points) || 0); }, 0);
    var limit = Math.floor(total * 0.5);
    var ratio = Number(o.targetRatio) || 0.35;
    var target = Math.min(limit, Math.floor(total * ratio));
    var reasons = [];
    var chosen = [];
    var chosenPts = 0;
    var synapseTotal = list.filter(function (u) { return u.synapse; }).length;
    var candidates = list.filter(function (u) {
      return u.countsAgainstLimit !== false && !u.aerialOnly;
    }).sort(function (a, b) {
      if (!!a.deepStrike !== !!b.deepStrike) return a.deepStrike ? -1 : 1;
      if (!!a.reposition !== !!b.reposition) return a.reposition ? -1 : 1;
      var pa = Number(a.points) || 0, pb = Number(b.points) || 0;
      if (pa !== pb) return pa - pb;
      return String(a.id) < String(b.id) ? -1 : 1;
    });
    candidates.forEach(function (u) {
      if (list.length - chosen.length <= 2) return; // garder 2 unités sur la table
      var chosenSyn = chosen.filter(function (c) { return c.synapse; }).length;
      if (u.synapse && synapseTotal - chosenSyn <= 1) return; // garder un relais
      var cost = Number(u.points) || 0;
      if (chosen.length > 0 && chosenPts + cost > target) return;
      if (chosenPts + cost > limit) return;
      chosen.push(u);
      chosenPts += cost;
      reasons.push(u.name + ' en réserve (' + cost + ' pts' + (u.deepStrike ? ', Deep Strike' : '') + ')');
    });
    // Solution de repli : uniquement si cela laisse au moins 2 unités sur la table
    // et de préférence une unité avec Deep Strike / repositionnement.
    if (!chosen.length && candidates.length && list.length > 2) {
      var fallback = candidates.find(function (u) { return u.deepStrike || u.reposition; }) || null;
      if (fallback) {
        chosen.push(fallback);
        chosenPts = Number(fallback.points) || 0;
        reasons.push(fallback.name + ' en réserve (' + chosenPts + ' pts, Deep Strike/repositionnement)');
      }
    }
    return { ids: chosen.map(function (u) { return u.id; }), points: chosenPts, limit: limit, total: total, reasons: reasons };
  }

  return {
    PROFILES: PROFILES,
    profileFor: profileFor,
    chargeChance: chargeChance,
    decide: decide,
    planHive: planHive,
    pathToward: pathToward,
    threatOf: threatOf,
    reservePlan: reservePlan
  };
});
