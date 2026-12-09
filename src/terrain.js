(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FFHMTerrain = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * terrain.js — géométrie de table, terrain, ligne de vue (1 mm), couvert,
   * blocage de mouvement, plan de table et pathfinding.
   *
   * Références (Wahapedia wh40k11ed, Core Rules) :
   *  - Terrain Categories : Exposed / Light / Dense / Benefit of Cover /
   *    Hidden / Obscuring / Solid.
   *  - Visibility : une ligne de 1 mm entre une partie quelconque des modèles.
   *  - Flying : un modèle qui vole se déplace par-dessus les modèles et le
   *    terrain (le terrain ne bloque pas son mouvement).
   *
   * Modèle de terrain : rectangle orienté (centre en pouces, largeur/hauteur
   * en pouces) + type + hauteur. Les simplifications sont documentées par
   * type dans TYPES.
   */

  var TYPES = {
    building: {
      label: 'Bâtiment (Solid)', code: 'BAT',
      blocksMovement: true, blocksLoS: true, cover: true, walls: false, height: 6,
      fill: '#2f3a49', stroke: '#7f93ab', note: 'Solide : bloque le mouvement et la ligne de vue (1 mm).'
    },
    ruin: {
      label: 'Ruine (murs)', code: 'RUI',
      blocksMovement: false, blocksLoS: true, cover: true, walls: true, height: 4,
      fill: '#4a4034', stroke: '#a08b6a', note: 'Traversable ; les murs bloquent la ligne de vue si la ligne les traverse ; fournit le Benefit of Cover.'
    },
    barricade: {
      label: 'Barricade (Light)', code: 'BAR',
      blocksMovement: false, blocksLoS: false, cover: true, walls: false, height: 1,
      fill: '#5a4630', stroke: '#c39a63', note: 'Ne bloque ni le mouvement ni la vue ; fournit le Benefit of Cover.'
    },
    forest: {
      label: 'Forêt (Dense)', code: 'FOR',
      blocksMovement: false, blocksLoS: true, cover: true, walls: false, height: 5,
      fill: '#2b4636', stroke: '#5f9e78', note: 'Couvre et bloque la ligne de vue ; le mouvement reste libre (modèle simplifié).'
    },
    rock: {
      label: 'Roche (Solid)', code: 'ROC',
      blocksMovement: true, blocksLoS: true, cover: true, walls: false, height: 4,
      fill: '#3d3d46', stroke: '#9a9aa8', note: 'Solide : bloque le mouvement et la ligne de vue.'
    }
  };

  var TABLE_SIZES = [
    { id: '30x22', w: 30, h: 22, label: '30" × 22" (Combat Patrol)' },
    { id: '44x30', w: 44, h: 30, label: '44" × 30" (Strike Force)' },
    { id: '60x44', w: 60, h: 44, label: '60" × 44" (Incursion/Engagement)' }
  ];

  function dims(table) {
    var w = table && Number(table.w) > 0 ? Number(table.w) : 44;
    var h = table && Number(table.h) > 0 ? Number(table.h) : 30;
    return { w: w, h: h };
  }

  function hashSeed(str) {
    var h = 2166136261;
    var s = String(str || 'seed');
    for (var i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  /** PRNG déterministe (mulberry32) — indépendant des dés de bataille. */
  function rng(seedStr) {
    var a = hashSeed(seedStr) >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }

  /** Échelle de terrain selon la taille du champ de bataille (table de référence 44"x30"). */
  function terrainScaleForTable(table) {
    var d = dims(table);
    var area = (d.w * d.h) / (44 * 30);
    return clamp(Math.sqrt(area), 0.75, 1.6);
  }

  /**
   * Règles de construction / génération des bâtiments en fonction de la taille de table.
   * Inspiré de la logique 11e : plus la table est grande, plus il y a de pièces
   * et plus les bâtiments peuvent être grands, sans couvrir tout le terrain.
   * Les bâtiments restent Solid (bloque mouvement + LdV) et donnent Benefit of Cover.
   */
  function buildingRulesForTable(table) {
    var d = dims(table);
    var s = terrainScaleForTable(d);
    var pieceCount = Math.max(1, Math.round(8 * s));
    return {
      scale: s,
      table: d,
      minBuilding: Math.max(2, Math.round(4 * s)),
      maxBuilding: Math.max(3, Math.round(8 * s)),
      minimumCount: pieceCount,
      recommendedCount: pieceCount,
      margin: Math.max(1, Math.round(3 * s)),
      blocksMovement: TYPES.building.blocksMovement,
      blocksLoS: TYPES.building.blocksLoS,
      cover: TYPES.building.cover
    };
  }

  function pieceRect(p) {
    return { x0: p.cx - p.w / 2, y0: p.cy - p.h / 2, x1: p.cx + p.w / 2, y1: p.cy + p.h / 2 };
  }

  function pointInPiece(x, y, p) {
    var r = pieceRect(p);
    return x >= r.x0 && x <= r.x1 && y >= r.y0 && y <= r.y1;
  }

  function distPointToPiece(x, y, p) {
    var r = pieceRect(p);
    var dx = Math.max(r.x0 - x, 0, x - r.x1);
    var dy = Math.max(r.y0 - y, 0, y - r.y1);
    return Math.sqrt(dx * dx + dy * dy);
  }

  /** Intersection segment/rectangle (coordonnées en pouces). */
  function segIntersectsRect(ax, ay, bx, by, r) {
    // Liang-Barsky
    var t0 = 0, t1 = 1;
    var dx = bx - ax, dy = by - ay;
    var p = [-dx, dx, -dy, dy];
    var q = [ax - r.x0, r.x1 - ax, ay - r.y0, r.y1 - ay];
    for (var i = 0; i < 4; i += 1) {
      if (p[i] === 0) {
        if (q[i] < 0) return false;
      } else {
        var t = q[i] / p[i];
        if (p[i] < 0) { if (t > t1) return false; if (t > t0) t0 = t; }
        else { if (t < t0) return false; if (t < t1) t1 = t; }
      }
    }
    return true;
  }

  function segIntersectsPolygon(ax, ay, bx, by, poly) {
    for (var i = 0; i < poly.length; i += 1) {
      var a = poly[i], b = poly[(i + 1) % poly.length];
      if (segSeg(ax, ay, bx, by, a.x, a.y, b.x, b.y)) return true;
    }
    return false;
  }

  function segSeg(ax, ay, bx, by, cx, cy, dx, dy) {
    function o(px, py, qx, qy, rx, ry) {
      var v = (qy - py) * (rx - qx) - (qx - px) * (ry - qy);
      if (Math.abs(v) < 1e-9) return 0;
      return v > 0 ? 1 : 2;
    }
    var o1 = o(ax, ay, bx, by, cx, cy);
    var o2 = o(ax, ay, bx, by, dx, dy);
    var o3 = o(cx, cy, dx, dy, ax, ay);
    var o4 = o(cx, cy, dx, dy, bx, by);
    if (o1 !== o2 && o3 !== o4) return true;
    return false;
  }

  function pieceBounds(p) {
    if (Array.isArray(p.poly)) {
      var xs = p.poly.map(function (q) { return q.x; });
      var ys = p.poly.map(function (q) { return q.y; });
      return { x0: Math.min.apply(null, xs), y0: Math.min.apply(null, ys), x1: Math.max.apply(null, xs), y1: Math.max.apply(null, ys) };
    }
    return pieceRect(p);
  }

  /**
   * Ligne de vue (règle officielle : ligne de 1 mm entre deux modèles).
   * `opts.flying` : le modèle observé ou l'observateur vole (voir TYPES).
   * Renvoie { visible, blockedBy } — blockedBy = piece id.
   */
  function lineOfSight(a, b, terrain, opts) {
    var o = opts || {};
    var ax = a.x, ay = a.y, bx = b.x, by = b.y;
    // écartement 1 mm ≈ 0.039" : on échantillonne la ligne pour approximer
    // l'épaisseur du trait de 1 mm.
    var steps = Math.max(2, Math.ceil(Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay)) / 0.35));
    var list = terrain || [];
    for (var i = 0; i < list.length; i += 1) {
      var p = list[i];
      var t = TYPES[p.type] || TYPES.building;
      if (!t.blocksLoS) continue;
      if (o.ignoreId && p.id === o.ignoreId) continue;
      var r = pieceBounds(p);
      if (t.walls) {
        // Ruine : seuls les murs bloquent. La ligne ne bloque que si elle
        // traverse le pourtour alors que les deux modèles sont à l'extérieur.
        var aIn = pointInPiece(ax, ay, p);
        var bIn = pointInPiece(bx, by, p);
        if (aIn || bIn) continue;
        var poly = Array.isArray(p.poly) ? p.poly : [
          { x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }
        ];
        if (segIntersectsPolygon(ax, ay, bx, by, poly)) return { visible: false, blockedBy: p.id, type: p.type };
        continue;
      }
      // Solid / Dense : blocage si la ligne (épaissie) touche l'empreinte.
      var thick = 0.039; // 1 mm
      var offsets = [[0, 0], [thick, 0], [-thick, 0], [0, thick], [0, -thick]];
      for (var k = 0; k < offsets.length; k += 1) {
        if (segIntersectsRect(ax + offsets[k][0], ay + offsets[k][1], bx + offsets[k][0], by + offsets[k][1], r)) {
          return { visible: false, blockedBy: p.id, type: p.type };
        }
      }
    }
    return { visible: true, blockedBy: null, type: null };
  }

  /** Le mouvement en ligne droite traverse-t-il un obstacle infranchissable ? */
  function movementBlocked(a, b, terrain, opts) {
    var o = opts || {};
    if (o.flying) return { blocked: false, by: null };
    var list = terrain || [];
    for (var i = 0; i < list.length; i += 1) {
      var p = list[i];
      var t = TYPES[p.type] || TYPES.building;
      if (!t.blocksMovement) continue;
      if (o.ignoreId && p.id === o.ignoreId) continue;
      var r = pieceBounds(p);
      // un modèle peut rester dans son propre emplacement
      if (pointInPiece(a.x, a.y, p) && pointInPiece(b.x, b.y, p)) continue;
      if (segIntersectsRect(a.x, a.y, b.x, b.y, r)) return { blocked: true, by: p.id, type: p.type };
    }
    return { blocked: false, by: null, type: null };
  }

  /** Benefit of Cover : le modèle se trouve dans ou à moins de 1" d'un abri. */
  function coverFrom(pos, terrain, opts) {
    var o = opts || {};
    var list = terrain || [];
    for (var i = 0; i < list.length; i += 1) {
      var p = list[i];
      var t = TYPES[p.type] || TYPES.building;
      if (!t.cover) continue;
      if (o.ignoreId && p.id === o.ignoreId) continue;
      if (distPointToPiece(pos.x, pos.y, p) <= 1) return { cover: true, piece: p.id, type: p.type };
    }
    return { cover: false, piece: null, type: null };
  }

  /** Le modèle se trouve-t-il dans une pièce de terrain ? */
  function insideTerrain(pos, terrain) {
    for (var i = 0; i < (terrain || []).length; i += 1) {
      if (pointInPiece(pos.x, pos.y, terrain[i])) return terrain[i];
    }
    return null;
  }

  /* ---------------- génération déterministe ---------------- */

  function overlaps(a, b, gap) {
    var g = gap === undefined ? 1 : gap;
    return !(a.x0 - g > b.x1 || b.x0 - g > a.x1 || a.y0 - g > b.y1 || b.y0 - g > a.y1);
  }

  function rectOf(cx, cy, w, h) { return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 }; }

  /**
   * Génère le terrain d'une mission de façon déterministe.
   * @param {object} opts { seed, table, spec:{count,types}, avoidZones:[rect], avoidPoints:[{x,y,r}] }
   * @returns {Array} pièces {id,type,cx,cy,w,h,rot}
   */
  function generate(opts) {
    var o = opts || {};
    var d = dims(o.table);
    var spec = o.spec || {};
    var types = Array.isArray(spec.types) && spec.types.length ? spec.types : ['building', 'ruin', 'barricade', 'forest'];
    var buildingRules = buildingRulesForTable(o.table);
    var minimumCount = Math.max(1, Math.round(Number(buildingRules.minimumCount) || Number(buildingRules.recommendedCount) || 1));
    var requestedCount = Math.round(Number(spec.count)); if (!Number.isFinite(requestedCount) || requestedCount < 1) requestedCount = minimumCount;
    // `minimumCount` is per table size. Do not multiply it by areaScale twice.
    var count = Math.max(minimumCount, requestedCount);
    var rand = rng(String(o.seed || 'terrain'));
    var avoidZones = o.avoidZones || [];
    var avoidPoints = (o.avoidPoints || []).map(function (p) { return rectOf(p.x, p.y, (p.r || 4) * 2, (p.r || 4) * 2); });
    var pieces = [];

    function pieceSize(type, sizeScale, random) {
      var w, h;
      var scale = sizeScale === undefined ? 1 : sizeScale;
      var r = random || rand;
      if (type === 'building') { w = (4 + Math.floor(r() * 3) * 2) * buildingRules.scale * scale; h = (4 + Math.floor(r() * 3) * 2) * buildingRules.scale * scale; }
      else if (type === 'ruin') { w = (5 + Math.floor(r() * 3) * 2) * scale; h = (4 + Math.floor(r() * 3) * 2) * scale; }
      else if (type === 'barricade') { w = (4 + Math.floor(r() * 3)) * scale; h = scale; }
      else if (type === 'forest') { w = (5 + Math.floor(r() * 4)) * scale; h = (4 + Math.floor(r() * 4)) * scale; }
      else { w = (3 + Math.floor(r() * 3)) * scale; h = (3 + Math.floor(r() * 3)) * scale; }
      return {
        w: clamp(Math.round(w), 1, Math.max(1, d.w - 2)),
        h: clamp(Math.round(h), 1, Math.max(1, d.h - 2))
      };
    }

    function rectFits(rect, opts) {
      var edge = opts.edge;
      if (rect.x0 < edge || rect.y0 < edge || rect.x1 > d.w - edge || rect.y1 > d.h - edge) return false;
      var i;
      for (i = 0; i < avoidZones.length; i += 1) if (overlaps(rect, avoidZones[i], opts.avoidGap)) return false;
      for (i = 0; i < avoidPoints.length; i += 1) if (overlaps(rect, avoidPoints[i], opts.avoidPointGap)) return false;
      for (i = 0; i < pieces.length; i += 1) if (overlaps(rect, rectOf(pieces[i].cx, pieces[i].cy, pieces[i].w, pieces[i].h), opts.pieceGap)) return false;
      return true;
    }

    function randomRect(size, opts) {
      var edge = opts.edge;
      var minCx = size.w / 2 + edge, maxCx = d.w - size.w / 2 - edge;
      var minCy = size.h / 2 + edge, maxCy = d.h - size.h / 2 - edge;
      var cx, cy;
      if (maxCx < minCx) cx = d.w / 2; else cx = minCx + rand() * (maxCx - minCx);
      if (maxCy < minCy) cy = d.h / 2; else cy = minCy + rand() * (maxCy - minCy);
      return rectOf(cx, cy, size.w, size.h);
    }

    function pushPiece(type, rect) {
      var t = TYPES[type] || TYPES.building;
      pieces.push({
        id: 't' + (pieces.length + 1),
        type: type,
        cx: (rect.x0 + rect.x1) / 2,
        cy: (rect.y0 + rect.y1) / 2,
        w: rect.x1 - rect.x0,
        h: rect.y1 - rect.y0,
        height: t.height,
        rot: 0
      });
    }

    var passes = [
      { edge: 1, avoidGap: 1.5, pieceGap: 2, avoidPointGap: 1, shrink: 1 },
      { edge: 0.75, avoidGap: 1, pieceGap: 1, avoidPointGap: 1, shrink: 0.8 },
      { edge: 0.5, avoidGap: 0.5, pieceGap: 0.5, avoidPointGap: 1, shrink: 0.6 },
      { edge: 0.5, avoidGap: 0.25, pieceGap: 0.25, avoidPointGap: 1, shrink: 0.45 },
      { edge: 0.25, avoidGap: 0, pieceGap: 0, avoidPointGap: 1, shrink: 0.3 }
    ];

    passes.forEach(function (pass) {
      var attempts = 0;
      var maxAttempts = count * 80;
      while (pieces.length < count && attempts < maxAttempts) {
        attempts += 1;
        var type = types[pieces.length % types.length];
        var size = pieceSize(type, pass.shrink, rand);
        var rect = randomRect(size, pass);
        if (!rectFits(rect, pass)) continue;
        pushPiece(type, rect);
      }
    });

    // Deterministic rescue for dense/small tables: scan free space with smaller
    // pieces. Never relax avoidZones (deployment); keep objective clearance in
    // this first rescue. No random retry can accidentally change a good layout.
    if (pieces.length < count) {
      var scanPass = { edge: 0.25, avoidGap: 0, pieceGap: 0, avoidPointGap: 1 };
      var shrinkSteps = [0.3, 0.25, 0.2, 0.15, 0.1];
      shrinkSteps.forEach(function (shrink) {
        types.forEach(function (type) {
          if (pieces.length >= count) return;
          var size = pieceSize(type, shrink, function () { return 0; });
          var minCx = size.w / 2 + scanPass.edge, maxCx = d.w - size.w / 2 - scanPass.edge;
          var minCy = size.h / 2 + scanPass.edge, maxCy = d.h - size.h / 2 - scanPass.edge;
          if (maxCx < minCx) minCx = maxCx = d.w / 2;
          if (maxCy < minCy) minCy = maxCy = d.h / 2;
          var cx = minCx;
          while (cx <= maxCx + 0.001 && pieces.length < count) {
            var cy = minCy;
            while (cy <= maxCy + 0.001 && pieces.length < count) {
              var rect = rectOf(cx, cy, size.w, size.h);
              if (rectFits(rect, scanPass)) pushPiece(type, rect);
              cy += 0.5;
            }
            cx += 0.5;
          }
        });
      });
    }

    return pieces;
  }

  /** Plan de table lisible, en pouces, pour reproduction réelle. */
  function planLines(terrain, table) {
    var d = dims(table);
    var out = ['Table ' + d.w + '" x ' + d.h + '" — ' + (terrain || []).length + ' pièce(s) de terrain.'];
    (terrain || []).forEach(function (p, i) {
      var t = TYPES[p.type] || TYPES.building;
      out.push(
        (i + 1) + '. ' + t.label + ' — centre (' + p.cx + '", ' + p.cy + '") — ' +
        p.w + '" x ' + p.h + '"' + (t.blocksMovement ? ' — infranchissable' : '') + (t.blocksLoS ? ' — bloque la vue' : '') + (t.cover ? ' — couvert' : '')
      );
    });
    out.push('Coordonnées mesurées depuis le coin haut-gauche de la table.');
    return out;
  }

  /* ---------------- pathfinding (A* sur grille) ---------------- */

  function cellBlocked(gx, gy, cell, table, terrain, opts) {
    var d = dims(table);
    var x = gx * cell + cell / 2;
    var y = gy * cell + cell / 2;
    if (x < 0 || y < 0 || x > d.w || y > d.h) return true;
    if (opts && opts.blockedPoints && opts.blockedPoints.length) {
      for (var b = 0; b < opts.blockedPoints.length; b += 1) {
        var blockedPoint = opts.blockedPoints[b];
        var px = Number(blockedPoint.x) || 0, py = Number(blockedPoint.y) || 0;
        var r = Number(blockedPoint.r) || 0;
        var bdx = x - px, bdy = y - py;
        if (bdx * bdx + bdy * bdy < r * r) return true;
      }
    }
    if (opts && opts.flying) return false;
    for (var i = 0; i < (terrain || []).length; i += 1) {
      var p = terrain[i];
      var t = TYPES[p.type] || TYPES.building;
      if (!t.blocksMovement) continue;
      if (pointInPiece(x, y, p)) return true;
    }
    return false;
  }

  /**
   * A* entre deux points en pouces. Renvoie une liste de points (pouces),
   * ou null si aucun chemin (le demandeur doit alors rester sur place).
   */
  function findPath(from, to, table, terrain, opts) {
    var o = opts || {};
    var cell = o.cell || 1;
    var d = dims(table);
    var nx = Math.floor(d.w / cell);
    var ny = Math.floor(d.h / cell);
    var sx = clamp(Math.floor(from.x / cell), 0, nx - 1);
    var sy = clamp(Math.floor(from.y / cell), 0, ny - 1);
    var gx = clamp(Math.floor(to.x / cell), 0, nx - 1);
    var gy = clamp(Math.floor(to.y / cell), 0, ny - 1);

    function h(x, y) { return Math.abs(x - gx) + Math.abs(y - gy); }
    var key = function (x, y) { return y * nx + x; };

    var open = [{ x: sx, y: sy, g: 0, f: h(sx, sy), p: null }];
    var came = {};
    var gScore = {};
    gScore[key(sx, sy)] = 0;
    var closed = {};
    var guard = 0;
    var maxGuard = nx * ny * 4;

    while (open.length && guard < maxGuard) {
      guard += 1;
      var best = 0;
      for (var i = 1; i < open.length; i += 1) if (open[i].f < open[best].f) best = i;
      var cur = open.splice(best, 1)[0];
      var ck = key(cur.x, cur.y);
      if (closed[ck]) continue;
      closed[ck] = true;
      if (cur.x === gx && cur.y === gy) {
        var path = [];
        var node = cur;
        while (node) { path.push({ x: node.x * cell + cell / 2, y: node.y * cell + cell / 2 }); node = node.p; }
        path.reverse();
        return path;
      }
      var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
      for (var k = 0; k < dirs.length; k += 1) {
        var nxx = cur.x + dirs[k][0];
        var nyy = cur.y + dirs[k][1];
        if (nxx < 0 || nyy < 0 || nxx >= nx || nyy >= ny) continue;
        if (cellBlocked(nxx, nyy, cell, table, terrain, o)) continue;
        if (dirs[k][0] !== 0 && dirs[k][1] !== 0) {
          if (cellBlocked(cur.x + dirs[k][0], cur.y, cell, table, terrain, o)) continue;
          if (cellBlocked(cur.x, cur.y + dirs[k][1], cell, table, terrain, o)) continue;
        }
        var nk = key(nxx, nyy);
        if (closed[nk]) continue;
        var stepCost = (dirs[k][0] !== 0 && dirs[k][1] !== 0) ? 1.4142 : 1;
        var ng = cur.g + stepCost;
        if (gScore[nk] === undefined || ng < gScore[nk]) {
          gScore[nk] = ng;
          open.push({ x: nxx, y: nyy, g: ng, f: ng + h(nxx, nyy), p: cur });
        }
      }
    }
    return null;
  }

  /** Simplifie un chemin en points d'angle (supprime les colinéarités). */
  function simplifyPath(path) {
    if (!path || path.length < 3) return path ? path.slice() : [];
    var out = [path[0]];
    for (var i = 1; i < path.length - 1; i += 1) {
      var a = out[out.length - 1], b = path[i], c = path[i + 1];
      var cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      if (Math.abs(cross) > 1e-6) out.push(b);
    }
    out.push(path[path.length - 1]);
    return out;
  }

  return {
    TYPES: TYPES,
    TABLE_SIZES: TABLE_SIZES,
    dims: dims,
    terrainScaleForTable: terrainScaleForTable,
    buildingRulesForTable: buildingRulesForTable,
    rng: rng,
    hashSeed: hashSeed,
    pieceRect: pieceRect,
    pieceBounds: pieceBounds,
    pointInPiece: pointInPiece,
    distPointToPiece: distPointToPiece,
    segIntersectsRect: segIntersectsRect,
    lineOfSight: lineOfSight,
    movementBlocked: movementBlocked,
    coverFrom: coverFrom,
    insideTerrain: insideTerrain,
    generate: generate,
    planLines: planLines,
    findPath: findPath,
    simplifyPath: simplifyPath
  };
});
