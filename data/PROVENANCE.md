# Provenance des données — Campagne40k

Projet fan made, personnel, non affilié à Games Workshop.

## Source exacte

- **Wahapedia — Warhammer 40,000 11e** (`wh40k11ed`)
- Base : `https://wahapedia.ru/wh40k11ed/`
- Page d'export : `https://wahapedia.ru/wh40k11ed/the-rules/data-export/`
- Exports CSV téléchargés uniquement par `tools/refresh.mjs` (allowlist stricte des fichiers et de l'hôte, redirections validées, plafond de taille).
- `sourceVersion`, `lastUpdateSource`, `sourceVersion`, `sourceHashes`, `meta.hashSha256` et `sourceHash` sont conservés pour traçabilité et contrôle d'intégrité.
- `data/rules.json` contient un snapshot filtré pour le projet ; ne pas éditer les fichiers générés à la main.

## Champs de détachement 11e

`Detachments.csv` fournit notamment `dp` (Detachment Points), `type` et `force_disposition`. Les détachements `Boarding Actions` peuvent avoir `dp = null` ; aucun coût n'est inventé. Les coûts d'unité et d'amélioration viennent des CSV Wahapedia (`Datasheets_models_cost.csv`, `Enhancements.csv`) au moment du refresh.

## Attribution et usage

- Mention conservée : **Powered by Wahapedia** / données Wahapedia (`wh40k11ed`).
- L'attribution dans `data/rules.json` renvoie à cette provenance.
- Conditions d'usage Wahapedia consultées : recherche de mécaniques et développement d'interfaces ; mentionner Wahapedia quand le travail est publié. Ne pas vendre les données.
- Noms, marques, unités, règles et figurines appartiennent à leurs détenteurs respectifs ; Warhammer 40,000 © Games Workshop. Ce projet n'est pas officiel ni affilié.

## Mise à jour

```powershell
node tools\refresh.mjs       # re-récupère data/rules.json + relie data/overrides.json
node tools\build.mjs         # régénère les livrables PWA
node tools\verify.mjs
tools\run-dom-tests.cmd
```

Committer `data/rules.json`, `data/overrides.json`, `data/missions.json`, `data/PROVENANCE.md`, les sources `src/`, les outils `tools/`, les livrables générés `index.html`, `sw.js`, `manifest.webmanifest`, `icons/`, `README.md`, `.gitignore`, `.gitattributes`. Le runtime reste hors ligne ; aucune dépendance runtime externe.
