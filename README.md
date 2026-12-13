# FLAME BEARERS — HIVE MIND

Compagnon de campagne solo Warhammer 40K 11e : le joueur contrôle ses **Flame Bearers**
(Space Marines successors, flamme blanche) et l'application contrôle l'armée
**Tyranide** (Hive Mind), simule décisions, jets, suivi du champ de bataille, puis
conserve la progression de campagne.

- Stack : **sans dépendance** (vanilla JS + PWA, build Node sans dépendance).
- Données : snapshot **Wahapedia `wh40k11ed`** via `tools\refresh.mjs` (allowlist URLs, factions SM/TYR/QI) :
  **19 fiches Flame Bearers** (affichées avec leur nom normal 40k ; renommage personnalisé possible), **Imperial Knights jouables par le joueur**, **57 Tyranides**,
  **61 détachements** (dont 14 Tyranides), hash `{detachments,datasheets}` lié à `data/overrides.json`.
- **Règles officielles 11e** (Wahapedia) : engagement **2"** (5" vertical), cohérence **2"/9"**,
  battle-shock **2D6 vs Cd** (3D6 dans la portée de Synapse), charge 2D6 max 12", ligne de vue **1 mm**,
  **Benefit of Cover**, catégories de terrain, modèles volants (`Fly`).
- Campagne **« La Ruche de Cendre »** : 6 missions (`data/missions.json`), progression persistante
  (**XP, rangs, blessures, réquisition**), pool d'unités, **nouvelle liste à chaque mission**.
- Sauvegarde locale `localStorage`, hors ligne.

## Périmètre actuel

- **6 missions** : Mission 1 Reconnaissance en ruines · 2 Le Nœud de spores · 3 Embuscade ·
  4 La Brèche · 5 Chasse au Synapse · 6 Le Cœur de la Ruche.
- Table choisie : **30×22 / 44×30 / 60×44 pouces**. **Terrain auto** généré seedé selon la mission,
  ajustable à la main, **plan de table imprimable** en pouces.
- Tour joueur complet : **Mouvement** (normal / Avance D6 / Repli, drag & drop, distance en temps réel,
  max, annulation unité), **Tir** (portée, Assault, ligne de vue, couvert ; armes du leader attaché incluses),
  **Charge** (2D6 manuel, terrain + contournement), **Combat** (riposte auto tyranide ; armes du leader incluses),
  **Battleshock** (2D6 manuel).
- **Leaders et Support attachés (11e)** : personnages éligibles selon Wahapedia `Datasheets_leader.csv`
  (mapping `LEADER` et `SUPPORT`, dans `data/overrides.json` `leaders`). Choix du garde du corps
  autorisé déjà sélectionné, un personnage attaché par unité ; garde du corps + personnage forment une unité ;
  déplacement synchronisé ; **blessures : garde du corps d’abord, leader ensuite** ; amélioration/coût
  du leader conservés. Champs de sauvegarde optionnels `attachedTo` / `leaderRole`, sans changement
  de version `ffh-mind.battle.v5`.
- **Déplacement en plusieurs segments** : coudes / trajets courbes en segments successifs ; contournement
  automatique des obstacles (A* + waypoints + troncature sûre) ; distance réellement parcourue comptée
  contre le maximum total. **FLY** ignore les obstacles infranchissables en chemin ; la destination
  finale ne peut pas être dans un obstacle bloquant.
- **Touts les dés du joueur sont manuels** (touche, blessure, sauvegarde, avance, charge, battleshock) ;
  dés adverses + **sauvegardes Tyranides automatiques** ; IA tyranide déterministe.
- **IA tyranide collective (Ruche)** : à chaque phase, `planHive()` analyse le champ de bataille
  (état/valeur des objectifs, menaces, unités isolées, synapse, réserves) et répartit les forces par
  rôle dans des groupes tactiques (assaut, défense, infiltration, soutien), avec **intentions
  persistantes** entre les tours. Chaque organisme a son profil nommé (Termagants occupants,
  Hormagaunts d'assaut, Genestealers/Lictor/Deathleaper infiltrateurs, Neurotyrant centre synaptique,
  Zoanthropes/Tyrannofex artillerie, Norn Emissary gardien, Swarmlord commandant…) déduit par
  nom/mots-clés/armes. Hors portée de tir et de charge, l'unité choisit une **destination tactique**
  (objectif assigné, position de tir, ralliement synapse, embuscade) — audit anti-immobilisme en fin
  d'activation : aucune unité capable de bouger ne reste inactive sans raison journalisée. La Ruche
  **apprend d'une mission à l'autre** quelles unités Flame Bearers détruisent ses organismes
  (visible sur la carte campagne et dans le setup, priorités de tir ajustées, jamais les dés).
  **4 difficultés** (Facile / Standard / Difficile / Ruche implacable) règlent la profondeur du plan,
  jamais les dés. Les Tyranides sont contrôlées par l'app : **pas de détachement Tyranide à choisir**.
- **R�serves 11e (g�n�rique, pilot� par les fiches)** : le joueur peut placer des unit�s SM en
  r�serve initiale au builder (plafond 50 % des points d'arm�e, jauge permanente). Les unit�s en
  r�serve sont hors table (invisibles sur la carte) jusqu'� leur arriv�e : **Ingress** � 6" max d'un
  bord de table et strictement � plus de 8" d'un ennemi (zone adverse interdite avant le round 3),
  **Deep Strike** n'importe o� mais strictement � plus de 8" d'un ennemi. Arriv�e d�s le round 2,
  obligatoire avant la fin du round 3 pour les r�serves initiales (sinon d�truites). Le
  **Teleport Homer** (Deathwing Knights, lu depuis la fiche) permet une arriv�e � 3" d'un token pos�
  au d�ploiement ; le token est retir� si un ennemi finit � 1" ou lors de l'arriv�e. Les unit�s avec
  aptitude de repositionnement explicite (ex. Le Lion *Mist-wreathed Shadow Realms*, Red Terror
  *Subterranean Hunter*, lues depuis la fiche) peuvent retourner en r�serves puis revenir. Fen�tre
  **Rapid Ingress** c�t� joueur avant les tirs tyranides (sans gestion de PC). L'IA tyranide d�cide
  elle-m�me les r�serves initiales et les arriv�es (positions valid�es, raisons journalis�es).
- **Mouvement** : aper�u et validation mesurent le m�me trajet ; un trajet l�g�rement au-del� du
  budget restant est tronqu� au maximum autoris� au lieu d'�tre annul�.
- **Non-superposition Tyranides** : séparation des bases (`modelPositions` + `modelsOverlap`),
  placement initial, réserves, mouvements, charges et fallback `repairTyranidSeparation` ;
  `Fly` ne dispense pas de finir sur une case/modèle libre ; `blockedPoints` enrichit A* ;
  les unités bloquées testent waypoints détournés puis destination libre proche au lieu d’une ligne droite bloquée.
- **Zoom / déplacement de la table** : pince à deux doigts, boutons, déplacement au fond, 44 px cibles ; molette retirée.
- **Verrouiller la carte** : bloque le pan, le zoom et le déplacement de la carte elle-même ; les unités restent sélectionnables et déplaçables ; permet de défiler la page ; non mémorisé. Le drop est au dernier emplacement prévisualisé.
- **Plein écran** : bouton global dans le header (téléphone inclus) + bouton carte. Utilise le plein écran natif quand le navigateur l’autorise, avec repli plein écran CSS ; le plein écran carte conserve contrôles, proportions et zoom, le plein écran application conserve la navigation et le scroll ; plein écran conservé entre les écrans ; non mémorisé.
- Builder : détachements multiples côté joueur (SM + Imperial Knights), améliorations, stratagèmes,
  options d'armes, **budget de points réglable** (500/1000/1500/2000 + variantes), initiative,
  **plusieurs exemplaires d'une même datasheet** (instances distinctes plafonnées selon la taille de
  bataille — Incursion 2 / Strike Force 3, Epic Hero 1 — avec **renommage par exemplaire** dans le
  sélecteur d'armée, propagé à la bataille et au pool de campagne). Le compteur d'exemplaires
  (stepper −/+ et saisie) met à jour les champs de renommage en direct, sans quitter le champ ;
  chaque exemplaire est une carte pleine largeur lisible même en petite fenêtre.
- Distances de règles **socle-à-socle** (engagement, portée de tir, charge, synapse) via les socles réellement placés ; les déplacements restent mesurés centre à centre.
- Progression **Hive Fleet** visible : menace 0-10, adaptations, mutations, pertes/survivants, renforts, historique.
- Journal d'actions, sauvegarde/reprise locale (`ffh-mind.battle.v5` migrée en interne v6, campagne `ffh-mind.campaign.v1` migrée en v2 : erreurs de stockage visibles, export/import JSON, backups et restauration).
- **Aucune restriction de test** : plus de caps 1–2 SM / 2–3 TYR, plus d'étiquette « prototype ».

## Architecture

```
src/engine.js     — moteur pur (règles 11e) : Node export + window.FFHMEngine
src/terrain.js    — terrain + LoS 1 mm + A* + plan        : window.FFHMTerrain
src/ai.js         — IA tyranide par profil                : window.FFHMAI
src/campaign.js   — progression (XP/rangs/réquisition)    : window.FFHMCampaign
src/app.js        — UI + flux de tour + drag & drop
data/rules.json   — snapshot Wahapedia filtré (SM 19 + TYR 57 + QI 28, détachments, missions)
data/missions.json— campagne « La Ruche de Cendre » (source, puis rules.json missions)
tools/refresh.mjs — pipeline Wahapedia (allowlist CSV, proxy SM, IA profil)
tools/build.mjs   — assemble index.html + CSP 3 hashes + PWA (sw.js, manifest, icônes)
```

`tools/build.mjs` concatène `engine + terrain + ai + campaign + app` en un seul script inline.

## Commandes (PowerShell, depuis `E:\Gérard2.0\Campagne40k`, Node.js v26)

```powershell
node tools\build.mjs            # rebuild index.html, sw.js, manifest, icônes (déterministe)
node tools\refresh.mjs --selftest
node tools\refresh.mjs           # régénère data/rules.json + rebind overrides (réseau)
node tools\verify.mjs           # 117 checks (données, structure, CSP, offline, déterminisme)
tools\run-dom-tests.cmd         # 35 tests jsdom (jsdom dans %TEMP%\opencode\node_modules)
```

## Fichiers générés

`index.html`, `manifest.webmanifest`, `sw.js` et `icons/*` sont générés par `tools\build.mjs` — ne pas les éditer à la main.

## Structure repo GitHub + mise à jour manuelle

Le dossier `Campagne40k` est prêt à être copié tel quel dans un repository GitHub (pas de dépendance, pas de `node_modules`, pas de secrets). La racine contient le livrable PWA ; `src/` contient les sources ; `tools/` contient le refresh/build/verify ; `data/` contient le snapshot Wahapedia + éditorial + missions + provenance.

Cycle de mise à jour pour transfert manuel :

```powershell
node tools\refresh.mjs --selftest
node tools\refresh.mjs           # optionnel si le snapshot Wahapedia change ; réseau, rebind overrides
node tools\build.mjs             # régénère index.html, sw.js, manifest.webmanifest, icons/
node tools\verify.mjs
tools\run-dom-tests.cmd
```

Ne pas éditer les fichiers générés (`index.html`, `sw.js`, `manifest.webmanifest`, `icons/*`). Les fichiers à transférer incluent `index.html`, `manifest.webmanifest`, `sw.js`, `icons/`, `src/`, `tools/`, `data/`, `README.md`, `.gitignore`, `.gitattributes`. Après copie : `node tools\build.mjs`, `node tools\verify.mjs`, `tools\run-dom-tests.cmd`. `.gitattributes` normalise LF/CRLF ; le build normalise les fins de ligne avant CSP.

## Fichiers source

- `src/engine.js`, `src/terrain.js`, `src/ai.js`, `src/campaign.js`, `src/app.js`, `src/template.html`, `src/styles.css`
- `data/rules.json`, `data/overrides.json`, `data/missions.json`, `data/PROVENANCE.md`
- `.gitignore`, `.gitattributes`
