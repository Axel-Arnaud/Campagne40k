# FLAME BEARERS -- HIVE MIND

## Cahier des charges fonctionnel et technique

### Application compagnon pour campagne solo Warhammer 40,000 -- Flame Bearers contre Tyranides

**Document destiné à un agent IA de développement.**\
Objectif : concevoir et développer une application utilisable pendant
des parties physiques de Warhammer 40,000, dans laquelle le joueur
contrôle son armée de Space Marines Flame Bearers et l'application
contrôle l'armée tyranide, simule ses décisions et ses jets, suit l'état
de la bataille et conserve la progression d'une campagne entre les
missions.

------------------------------------------------------------------------

# 1. Vision du projet

Créer une application compagnon de jeu solo, nommée **FLAME BEARERS --
HIVE MIND**.

Le joueur joue ses figurines Flame Bearers sur une table réelle.
L'application agit comme un adversaire automatisé pour les Tyranides :
elle choisit leurs comportements, leurs déplacements, leurs cibles et
leurs actions, effectue leurs jets de dés, calcule les résultats et
tient à jour l'état de la partie.

Le joueur saisit dans l'application les informations que celle-ci ne
peut pas observer : positions, distances mesurées sur la table, lignes
de vue, résultats de ses propres dés, pertes réellement retirées et
confirmations de déplacements.

L'application doit également gérer une campagne persistante : expérience
des unités, blessures ou pertes éventuelles, promotions, ressources,
niveau de menace de la flotte-ruche, mutations, événements narratifs,
conséquences des missions et évolution de l'ennemi.

## Principes non négociables

1.  **Le moteur de jeu doit être déterministe et vérifiable.** Les
    règles, calculs, choix tactiques et jets doivent être exécutés par
    du code classique, pas improvisés par un modèle de langage.
2.  **L'IA narrative est facultative.** Un LLM peut rédiger des
    briefings, rapports et descriptions immersives, mais ne doit jamais
    décider arbitrairement d'une règle, d'un résultat de dé ou de la
    légalité d'une action.
3.  **Le joueur garde le contrôle de la table physique.** L'application
    propose des actions et demande les confirmations nécessaires. Elle
    ne prétend pas connaître une position, une distance ou une ligne de
    vue qui ne lui a pas été fournie.
4.  **Aucune règle inconnue ne doit être inventée.** Si une donnée est
    manquante ou une interaction n'est pas prise en charge,
    l'application doit le signaler et demander une saisie ou proposer
    une résolution manuelle.
5.  **La campagne doit être persistante et récupérable.** Une fermeture
    de l'application ne doit pas faire perdre la bataille ou la
    campagne.
6.  **Le système doit être extensible.** Il doit être possible d'ajouter
    des unités, factions, profils, missions, comportements, règles et
    éditions sans réécrire le cœur de l'application.

------------------------------------------------------------------------

# 2. Expérience utilisateur et boucle générale

## 2.1 Écrans principaux

L'écran d'accueil doit proposer au minimum :

-   Continuer la campagne
-   Nouvelle campagne
-   Reprendre une bataille en cours
-   Nouvelle bataille / partie d'entraînement
-   Armées et unités
-   Encyclopédie des profils
-   Historique des batailles
-   Carte de campagne
-   Paramètres et règles
-   Importer / exporter une campagne

## 2.2 Déroulement type

1.  Le joueur ouvre ou crée une campagne.
2.  Il choisit une mission et configure sa liste Flame Bearers.
3.  L'application génère ou configure l'armée tyranide selon la mission,
    le niveau de menace et les paramètres choisis.
4.  Le joueur renseigne le champ de bataille : dimensions, terrain,
    objectifs, zones de déploiement, positions initiales et réserves.
5.  La partie commence.
6.  À chaque phase tyranide, l'application présente les actions
    proposées, choisit les cibles, calcule les déplacements et effectue
    les jets tyranides.
7.  Le joueur effectue physiquement les actions autorisées, mesure les
    distances si nécessaire, puis confirme ou corrige les données dans
    l'application.
8.  Le joueur saisit ses propres résultats de dés et les pertes
    infligées aux Tyranides.
9.  L'application met à jour les unités, objectifs, points de victoire,
    événements et état de la bataille.
10. À la fin de la mission, elle calcule les conséquences et sauvegarde
    la progression de campagne.

## 2.3 Mode de jeu physique

L'application n'a pas besoin de reproduire intégralement la table en 3D.
Elle doit d'abord être excellente comme **assistant de décision et de
suivi**.

Deux modes de renseignement du champ de bataille sont souhaités :

-   **Mode rapide :** le joueur sélectionne une unité, saisit une
    distance mesurée, confirme si une ligne de vue est possible et
    indique éventuellement une position approximative.
-   **Mode carte :** vue de dessus en 2D, à l'échelle, permettant de
    placer les unités, les objectifs, les décors et les zones de
    renfort. La carte aide à suivre la partie mais ne remplace pas la
    mesure réelle lorsque la précision est nécessaire.

Dans les deux modes, le joueur doit pouvoir corriger manuellement une
distance, une position ou une ligne de vue.

------------------------------------------------------------------------

# 3. Configuration d'une bataille

## 3.1 Armée du joueur

Le joueur doit pouvoir composer son armée à partir d'une bibliothèque
d'unités.

Pour chaque unité, permettre de définir :

-   Nom personnalisé
-   Profil d'unité et faction
-   Nombre de figurines
-   Coût en points
-   Équipement et options
-   Personnage attaché, le cas échéant
-   Nombre de PV / blessures par figurine
-   Blessures déjà subies
-   Expérience, rang et aptitudes de campagne
-   État : disponible, déployée, en réserve, détruite, indisponible
-   Position de départ
-   Notes personnalisées

Il faut pouvoir sauvegarder des listes types et réutiliser les unités
d'une campagne sans ressaisir leurs informations à chaque mission.

## 3.2 Armée tyranide

L'armée tyranide peut être :

-   Construite manuellement par le joueur avant la bataille
-   Générée automatiquement par l'application selon un budget en points
    ou un budget biologique
-   Construite à partir d'un scénario prédéfini
-   Adaptée selon le niveau de menace et les événements de campagne

Chaque unité tyranide doit avoir un profil de règles et une fiche de
comportement IA.

Le système doit permettre de définir : - Unités initiales - Réserves -
Vagues de renfort - Conditions d'apparition - Limites de nombre ou de
budget - Mutations et adaptations de campagne - Objectifs prioritaires
de la flotte-ruche

## 3.3 Paramètres de partie

Paramètres configurables :

-   Format / budget en points
-   Taille de table
-   Mission et objectifs
-   Zones de déploiement
-   Niveau de difficulté
-   Niveau de menace tyranide
-   Nombre de tours
-   Règles spéciales du scénario
-   Événements activés ou désactivés
-   Gestion des réserves et renforts
-   Mode de résolution des règles non automatisées

L'application doit séparer clairement les règles officielles renseignées
par l'utilisateur des règles maison de la campagne.

------------------------------------------------------------------------

# 4. Gestion du champ de bataille

## 4.1 Informations à suivre

-   Dimensions de la table
-   Terrain et éléments infranchissables
-   Décors avec type et propriétés éventuelles
-   Objectifs et leur état
-   Zones de déploiement
-   Zones d'arrivée des réserves
-   Position de chaque unité
-   Distance entre unités pertinentes
-   Ligne de vue connue ou inconnue
-   Unités engagées au corps à corps
-   Zones de contrôle et éléments propres à la mission

## 4.2 Positionnement

Chaque unité doit avoir une position, même approximative, dans un repère
cohérent.

La carte 2D doit permettre : - Déplacer une unité - Sélectionner une
unité et consulter sa fiche - Afficher les objectifs et les zones de
déploiement - Afficher les distances estimées - Identifier les unités à
portée potentielle - Marquer les décors et les obstacles - Afficher les
réserves hors table - Visualiser les déplacements proposés par l'IA

La carte ne doit jamais considérer une ligne de vue comme certaine si
les informations de terrain sont insuffisantes.

## 4.3 Validation humaine

Pour chaque déplacement tyranide, l'application doit afficher : -
Position actuelle - Position proposée - Distance de déplacement calculée
ou demandée - Obstacles ou contraintes détectés - Unité ciblée ou
objectif visé - Raison tactique du déplacement

Le joueur confirme que le mouvement est réalisable sur la table. Il peut
saisir la distance réelle ou indiquer que le chemin est bloqué.
L'application recalcule alors si nécessaire.

------------------------------------------------------------------------

# 5. Moteur d'intelligence artificielle tyranide

## 5.1 Objectif

L'IA tyranide doit produire un comportement crédible, agressif et
cohérent avec le rôle biologique de chaque organisme. Elle ne doit pas
choisir au hasard une action sans logique, mais elle ne doit pas non
plus être parfaitement omnisciente.

Le moteur doit pouvoir évaluer plusieurs actions possibles et leur
attribuer un score tactique.

## 5.2 Fiche de comportement

Chaque profil de comportement doit contenir au minimum :

-   Identifiant et nom
-   Catégorie biologique
-   Rôle tactique
-   Niveau d'agressivité
-   Priorités stratégiques
-   Types de cibles préférées
-   Distance idéale par rapport à la cible
-   Préférence : avancer, tenir, contourner, harceler, charger,
    protéger, etc.
-   Capacités spéciales prises en compte
-   Conditions de repli ou de changement de cible
-   Réaction à la perte de synapse ou au chef
-   État courant de l'unité
-   Modificateurs liés à la campagne

## 5.3 Évaluation des actions

Pour chaque unité tyranide, générer les actions légalement possibles à
partir des informations connues. Attribuer à chaque action un score à
partir de facteurs configurables :

-   Compatibilité avec le rôle biologique
-   Distance et accessibilité de la cible
-   Ligne de vue et portée
-   Valeur stratégique de la cible
-   Danger représenté par la cible
-   Objectifs de mission
-   Présence d'un personnage ou d'une unité de soutien
-   État de santé de l'unité tyranide
-   Capacités et règles spéciales
-   Bonus ou malus de campagne
-   Cohérence avec les ordres ou priorités de la flotte-ruche

Choisir l'action ayant le meilleur score. En cas d'égalité, utiliser un
tirage aléatoire contrôlé et enregistré.

Le moteur doit pouvoir expliquer brièvement son choix, par exemple : «
Les Hormagaunts chargent l'unité la plus proche qui conteste l'objectif,
conformément à leur rôle d'assaut rapide. »

## 5.4 Comportements initiaux à créer

Créer des profils de comportement configurables pour les unités
suivantes :

  -----------------------------------------------------------------------
  Unité                               Comportement attendu
  ----------------------------------- -----------------------------------
  Termagants                          Harcèlement, prise d'objectif,
                                      saturation à distance, protection
                                      des organismes synaptiques

  Hormagaunts                         Assaut rapide, submersion des
                                      unités isolées, pression sur les
                                      objectifs

  Genestealers                        Embuscade, approche discrète,
                                      attaque des unités vulnérables

  Lictor                              Infiltration, chasse aux
                                      personnages ou unités isolées,
                                      sabotage

  Deathleaper / Mort subite           Terreur, élimination de cible
                                      prioritaire, perturbation du
                                      commandement

  Neurolictor                         Perturbation, contrôle de zone,
                                      soutien aux attaques coordonnées

  Neurotyrant                         Coordination synaptique, soutien
                                      des unités proches, priorité à la
                                      survie si nécessaire

  Zoanthropes                         Soutien psychique et attaque des
                                      cibles appropriées

  Maleceptor                          Pression de zone, attaque des
                                      groupes et unités importantes

  Carnifex                            Destruction, progression vers les
                                      menaces majeures

  Screamer-Killer                     Percée, attaque agressive et
                                      pression sur les lignes

  Tyrannofex                          Chasse aux cibles lourdes selon son
                                      équipement

  Trygon                              Infiltration, arrivée depuis les
                                      réserves, assaut

  Norn Emissary                       Garde d'objectif, neutralisation
                                      des menaces stratégiques

  Norn Assimilator                    Chasse aux cibles majeures,
                                      élimination de menaces prioritaires

  Swarmlord                           Commandement, coordination,
                                      exploitation des faiblesses et
                                      attaque des cibles importantes
  -----------------------------------------------------------------------

Ces comportements sont des intentions tactiques, pas des règles
officielles. Les actions réellement autorisées doivent toujours être
validées par le moteur de règles.

## 5.5 Information imparfaite

L'IA ne doit pas connaître automatiquement les informations cachées au
joueur ou les mesures qui ne lui ont pas été communiquées. Prévoir un
paramètre de difficulté :

-   **Facile :** choix moins optimisés, priorités simples, erreurs
    tactiques occasionnelles.
-   **Standard :** décisions cohérentes avec le rôle des organismes.
-   **Difficile :** exploitation plus intelligente des objectifs, des
    synergies et des unités isolées.
-   **Ruche implacable :** décisions très optimisées, mais toujours
    limitées aux informations disponibles et aux règles du jeu.

La difficulté ne doit pas modifier arbitrairement les jets de dés sans
l'indiquer. Si un bonus de scénario ou de difficulté est utilisé, il
doit être visible et configurable.

------------------------------------------------------------------------

# 6. Moteur de règles et contrôle de légalité

Le moteur doit vérifier autant que possible :

-   Mouvement autorisé et distance maximale
-   Cohérence d'unité
-   Portée des armes
-   Ligne de vue
-   Restrictions liées au terrain
-   Engagement au corps à corps
-   Conditions de charge
-   Conditions de tir
-   Capacités et aptitudes
-   Réserves et conditions de déploiement
-   Conditions de contrôle d'objectif
-   Séquence des phases et actions déjà effectuées

**Ne jamais inventer une règle officielle.** Les règles doivent être
intégrées à partir de données explicitement fournies, validées ou
configurées. Le système doit pouvoir afficher la règle ou le profil
utilisé pour justifier une décision.

Si la légalité ne peut pas être vérifiée : 1. Expliquer quelle
information manque. 2. Demander au joueur de mesurer ou confirmer. 3.
Proposer une validation manuelle. 4. Enregistrer que l'action a été
validée manuellement.

Prévoir une architecture par édition ou version de règles afin de
pouvoir mettre à jour les profils sans modifier toute l'application.

------------------------------------------------------------------------

# 7. Système de dés et résolution des actions

## 7.1 Deux modes de jets

**Jets tyranides automatiques :** - L'application lance les dés pour les
Tyranides. - Elle affiche chaque résultat individuel. - Elle applique
les modificateurs. - Elle calcule les réussites, échecs, sauvegardes et
dégâts selon les profils renseignés. - Elle journalise le résultat.

**Jets Flame Bearers manuels :** - Le joueur lance physiquement ses
dés. - Il saisit les résultats dans l'application. - L'application
calcule les conséquences à partir des résultats saisis et des profils de
règles.

Prévoir aussi un mode de dés virtuels optionnel pour les deux camps,
mais ne pas l'imposer.

## 7.2 Journal des jets

Chaque jet doit enregistrer :

-   Identifiant de l'événement
-   Bataille et tour
-   Phase
-   Unité et action concernées
-   Type de jet
-   Nombre de dés
-   Résultats individuels
-   Modificateurs appliqués
-   Seuil de réussite
-   Nombre de réussites
-   Sauvegardes et dégâts
-   Résultat final
-   Conséquence appliquée
-   Source des règles utilisées

Conserver la graine aléatoire (seed) ou un mécanisme équivalent pour
permettre de reproduire les jets lors d'un diagnostic. L'interface doit
indiquer clairement si un résultat provient d'un jet automatique ou
d'une saisie du joueur.

## 7.3 Annulation et correction

Prévoir : - Annuler la dernière action - Corriger une saisie erronée -
Revenir à un état précédent avec confirmation - Afficher l'historique
des événements affectés - Enregistrer la correction sans effacer
silencieusement l'historique

Une annulation ne doit pas laisser des données incohérentes dans les
unités, les objectifs ou la campagne.

------------------------------------------------------------------------

# 8. Déroulement d'un tour

Le déroulement exact doit être configurable selon l'édition et le
scénario. La structure générale visée est :

1.  Début de tour et effets éventuels
2.  Phase de commandement tyranide
3.  Mouvement tyranide
4.  Tir tyranide
5.  Charge tyranide
6.  Combat tyranide
7.  Fin de tour tyranide
8.  Tour du joueur Flame Bearers
9.  Fin de round : objectifs, points, événements et sauvegarde

Pour chaque action tyranide, l'application doit afficher une file
d'actions ordonnée :

-   Unité activée
-   Action choisie
-   Cible
-   Justification
-   Mesures nécessaires
-   Résultats de dés
-   Conséquences attendues
-   Bouton de confirmation / correction

L'application ne doit pas passer à l'action suivante si une confirmation
indispensable manque.

## 8.1 Exemple de séquence de mouvement

1.  L'IA sélectionne une unité tyranide.
2.  Elle propose une destination et indique sa cible ou son objectif.
3.  Elle vérifie les contraintes connues.
4.  Elle demande au joueur de confirmer la faisabilité sur la table.
5.  Le joueur confirme, corrige la position ou signale un obstacle.
6.  La position est mise à jour et l'événement est enregistré.

## 8.2 Exemple de séquence de tir

1.  L'IA choisit une cible légale selon les données disponibles.
2.  Elle affiche l'arme et le nombre d'attaques déterminés par le
    profil.
3.  Elle lance automatiquement les jets tyranides.
4.  Elle calcule les touches, blessures, sauvegardes et dégâts.
5.  Elle présente le résultat détaillé.
6.  Le joueur confirme les pertes réellement retirées et les éventuelles
    particularités physiques.
7.  L'état des unités est mis à jour.

Même principe pour les charges et les combats rapprochés. Les règles
complexes ou non prises en charge doivent passer en résolution assistée
plutôt que d'être simulées au hasard.

------------------------------------------------------------------------

# 9. Suivi des unités et de la campagne

## 9.1 Profil persistant des unités Flame Bearers

Chaque unité de campagne doit conserver :

-   Identité et profil
-   Nombre de figurines
-   Équipement
-   Expérience totale
-   Rang
-   Aptitudes débloquées
-   Blessures ou séquelles si la campagne les utilise
-   Disponibilité pour la prochaine mission
-   Historique des missions
-   Éliminations ou faits d'armes, si activés
-   Personnages associés
-   Notes narratives

Les règles de progression doivent être configurables et clairement
séparées des règles officielles de bataille.

## 9.2 Personnages et unités nommés du chapitre

Prévoir des fiches de campagne pour les personnages suivants :

-   **Shadriel** : Maître de Chapitre, porteur de la Flamme Blanche.
-   **Arakiel** : ancien Déchu réintégré après avoir survécu au Jugement
    de la Flamme, Maître des Épées.
-   **Armaros** : Chapelain-Inquisiteur.
-   **Morthan** : capitaine Terminator.
-   **Michaël** : capitaine Terminator, Maître du Dreadwing.
-   **Sorath** : Apothicaire Biologis.
-   **Qetseph** : Dreadnought vénérable lié à la Flamme.

Ces noms et fonctions sont des données de campagne personnalisées. Le
système doit permettre au joueur de modifier les fiches et d'ajouter
d'autres personnages.

## 9.3 État persistant de la flotte-ruche

Conserver notamment :

-   Niveau de menace
-   Mutations débloquées
-   Adaptations observées
-   Organismes majeurs présents ou détruits
-   Renforts disponibles
-   Unités tyranides survivantes
-   Évolution des comportements
-   Résultats des missions
-   Progression narrative
-   Objectifs stratégiques de la flotte-ruche

## 9.4 Sauvegarde

Sauvegarder automatiquement : - À chaque changement de phase - Après
chaque jet - Après chaque perte ou destruction d'unité - Après chaque
changement d'objectif - À la fin de chaque round - À la fin de la
bataille - Après chaque changement de campagne

Prévoir : - Sauvegarde locale automatique - Plusieurs sauvegardes de
secours - Export et import JSON - Export d'un rapport lisible en PDF ou
HTML - Possibilité de dupliquer une campagne avant un choix important

La campagne doit fonctionner hors ligne une fois installée.

------------------------------------------------------------------------

# 10. Campagne dynamique

## 10.1 Structure

La campagne doit proposer une carte de secteur avec plusieurs planètes
ou zones. Chaque lieu possède : - Niveau de contamination tyranide -
Menace actuelle - Ressources disponibles - Missions accessibles - État
des objectifs - Conséquences des victoires et défaites

Les missions peuvent être linéaires ou à embranchements. Une victoire,
une défaite ou un objectif secondaire manqué peut modifier les missions
suivantes.

## 10.2 Niveau de menace

Créer un niveau de menace configurable, par exemple de 0 à 10.

Il peut augmenter après : - Une défaite - Une mission abandonnée - Une
forte perte de ressources - La destruction d'un objectif stratégique par
les Tyranides - Un événement défavorable

Il peut diminuer après : - Une victoire majeure - La destruction d'un
organisme synaptique important - La neutralisation d'un nœud
biologique - La réussite d'un objectif secondaire stratégique

Le niveau de menace peut débloquer des adaptations, des renforts et des
scénarios plus dangereux. Les seuils doivent être modifiables.

## 10.3 Mutations et adaptations

Prévoir des paliers de mutations, par exemple aux niveaux de menace 3, 6
et 9. Les mutations doivent être : - Sélectionnées dans une liste
configurable - Débloquées selon des conditions définies - Affectées à
une ou plusieurs unités - Visibles avant la bataille - Enregistrées dans
l'historique

Éviter les bonus cachés. Le joueur doit savoir quelles adaptations sont
actives et quels effets elles ont.

## 10.4 Événements dynamiques

Exemples d'événements à intégrer comme modèles configurables :

-   Un Lictor apparaît si un personnage est isolé et que les conditions
    de mission le permettent.
-   Une vague de Termagants arrive si les Flame Bearers dominent trop
    facilement un objectif.
-   Un organisme synaptique blessé tente de se replier si son profil de
    comportement l'autorise.
-   Un monstre majeur entre en scène lorsque le niveau de menace atteint
    un seuil.
-   La flotte-ruche développe une adaptation après avoir observé
    plusieurs fois le même type d'unité ou d'arme.
-   Des survivants impériaux transmettent une information qui débloque
    une mission.

Chaque événement doit avoir : - Conditions de déclenchement -
Probabilité éventuelle - Effets mécaniques - Effets narratifs -
Possibilité d'être désactivé - Historique de déclenchement

Un événement aléatoire ne doit jamais contourner une règle ou une limite
de scénario sans l'indiquer explicitement.

------------------------------------------------------------------------

# 11. Campagne initiale : « La Guerre de la Faim »

Créer une campagne de départ en six missions. Les budgets ci-dessous
sont indicatifs et doivent rester configurables.

  ------------------------------------------------------------------------
  Mission          Titre                 Format indicatif Objectif
                                                          principal
  ---------------- ---------------- --------------------- ----------------
  1                Le silence des            500--750 pts Reconnaître la
                   morts                                  zone et
                                                          récupérer des
                                                          informations

  2                Le cœur de la           750--1 000 pts Détruire des
                   ruche                                  nœuds
                                                          biologiques

  3                Les prédateurs          750--1 000 pts Traquer un
                   invisibles                             Lictor ou un
                                                          Deathleaper

  4                La dernière           1 000--1 500 pts Défendre une
                   ligne                                  position contre
                                                          des vagues
                                                          tyranides

  5                Le monstre sous       1 000--1 500 pts Détruire un
                   la surface                             relais
                                                          synaptique ou
                                                          une menace
                                                          enfouie

  6                La faim de            1 500--2 000 pts Affronter une
                   Zarakynel                              force tyranide
                                                          majeure et
                                                          conclure l'arc
                                                          narratif
  ------------------------------------------------------------------------

La campagne doit permettre : - De jouer une mission indépendamment - De
recommencer une mission - De modifier les effectifs selon les figurines
disponibles - De générer des conséquences alternatives - De conserver
l'expérience et les séquelles entre missions - D'ajouter ultérieurement
de nouvelles missions

L'histoire doit s'appuyer sur l'identité des Flame Bearers, la Flamme
Blanche, le Throne of Light et les personnages du chapitre, sans imposer
de contradiction avec le canon officiel de Warhammer 40,000. Les
éléments propres à la campagne doivent être identifiés comme contenu
maison.

------------------------------------------------------------------------

# 12. Bibliothèque initiale de figurines

La bibliothèque doit être éditable. Précharger les unités connues du
joueur comme données de départ, sans figer définitivement leur
équipement ou leurs coûts en points.

## 12.1 Flame Bearers / Space Marines

-   Shadriel (proxy Azrael)
-   Lion
-   Armaros (proxy Asmodai)
-   Morthan (capitaine Terminator)
-   Michaël (capitaine Terminator, Maître du Dreadwing)
-   Apothicaire
-   Sorath (Apothicaire Biologis)
-   Capitaine Gravis
-   Chapelain
-   Judiciar
-   Intercessors d'assaut : deux groupes possibles de cinq
-   Eradicators : deux groupes possibles de trois
-   Chevaliers Deathwing : dix figurines
-   Compagnons du Cercle Intérieur : six figurines
-   Dreadnought Redemptor
-   Chevalier Impérial (figurine proxy imprimée)
-   Vétérans Bladeguard : trois figurines
-   Ancient Bladeguard

## 12.2 Tyranides

-   Swarmlord
-   Tyranide ailé
-   Deux Norns
-   Maleceptor
-   Old One Eye
-   Deux Carnifex
-   Deux Screamer-Killers
-   Tyrannofex
-   Trygon
-   Genestealers
-   Broodlord
-   Neurotyrant
-   Zoanthropes
-   Neurothrope
-   Lictor
-   Deathleaper / Mort subite
-   Neurolictors
-   Von Ryan's Leapers

Les quantités et profils doivent être modifiables. La bibliothèque doit
permettre d'ajouter de nouvelles figurines, unités ou factions sans
intervention technique.

------------------------------------------------------------------------

# 13. Interface et ergonomie

L'interface doit être utilisable pendant une partie, avec peu de
manipulations et des informations lisibles à distance.

Priorités : - Boutons larges et actions claires - Interface adaptée à un
écran de PC et à une tablette - Accès rapide aux unités et à leurs
profils - Affichage clair de la phase et du tour - Historique
consultable - Confirmation avant les actions irréversibles - Couleurs ou
icônes distinctes pour Flame Bearers et Tyranides - Possibilité de
masquer les éléments narratifs pendant les phases de jeu - Pas de texte
superflu dans les écrans de résolution

Un panneau de tour doit afficher : - Phase actuelle - Unité active -
Action en cours - Cible - Mesures ou validations attendues - Résultat
des jets - Actions restantes

------------------------------------------------------------------------

# 14. Architecture technique recommandée

L'agent de développement peut proposer une autre architecture si elle
est mieux justifiée, mais la solution doit rester simple à installer,
maintenable et hors ligne.

Piste recommandée :

-   **Frontend :** React + TypeScript
-   **Interface :** Tailwind CSS ou équivalent
-   **Moteur de règles et IA :** modules TypeScript indépendants de
    l'interface
-   **Carte :** SVG ou bibliothèque 2D légère
-   **Base de données locale :** SQLite
-   **Sauvegardes :** JSON
-   **Tests :** Vitest ou équivalent
-   **Distribution :** PWA installable ou application desktop (par
    exemple Tauri/Electron), à choisir selon la simplicité et les
    besoins hors ligne

## 14.1 Séparation des responsabilités

Séparer au minimum :

1.  Données de profils et règles
2.  Moteur de légalité
3.  Moteur de dés
4.  IA tactique tyranide
5.  Gestion du tour et des phases
6.  Gestion de la bataille
7.  Gestion de la campagne
8.  Persistance et sauvegardes
9.  Interface utilisateur
10. Génération narrative optionnelle

L'IA tactique doit être testable indépendamment de l'interface.

## 14.2 Historique événementiel

Utiliser si possible une architecture de type event log / event
sourcing. Exemples d'événements :

-   `BattleCreated`
-   `UnitDeployed`
-   `UnitMoved`
-   `TyranidActionChosen`
-   `DiceRolled`
-   `AttackResolved`
-   `UnitDamaged`
-   `UnitDestroyed`
-   `ObjectiveCaptured`
-   `ReinforcementArrived`
-   `RoundEnded`
-   `MissionCompleted`
-   `CampaignUpdated`

Chaque événement doit être horodaté et associé à la bataille et à la
campagne. Cela facilitera le journal, les sauvegardes, les corrections
et la relecture d'une partie.

------------------------------------------------------------------------

# 15. Plan de développement recommandé

Ne pas essayer de construire toute l'application en une seule étape.
Livrer des versions fonctionnelles successives.

## Version 0.1 -- Prototype jouable

-   Création d'une bataille
-   Sélection d'unités
-   Profils de base
-   Positions et objectifs simples
-   Comportements tyranides initiaux
-   Choix d'une cible
-   Simulation d'une phase tyranide
-   Jets tyranides automatiques
-   Saisie manuelle des jets du joueur
-   Journal d'actions

**Critère de réussite :** pouvoir jouer un tour simple sur une table
physique avec une unité tyranide contrôlée par l'application.

## Version 0.2 -- Gestion complète de bataille

-   Déplacements et distances
-   Validation manuelle des lignes de vue
-   Blessures et pertes
-   Tir, charge et combat
-   Objectifs et points de victoire
-   Réserves et renforts
-   Sauvegarde automatique
-   Reprise exacte d'une bataille

**Critère de réussite :** terminer une bataille simple, fermer
l'application, la rouvrir et retrouver l'état exact.

## Version 0.3 -- Campagne persistante

-   Profils persistants
-   Expérience et rangs
-   Menace tyranide
-   Mutations et adaptations
-   Ressources
-   Missions et conséquences
-   Événements dynamiques
-   Historique des batailles

**Critère de réussite :** terminer une mission et démarrer la suivante
avec les bonnes conséquences.

## Version 1.0 -- Application complète

-   Carte de secteur
-   Éditeur de missions
-   Encyclopédie des unités
-   Import / export
-   Rapports narratifs
-   Plusieurs campagnes
-   Difficulté IA configurable
-   Interface optimisée tablette / desktop
-   Documentation et installateur

------------------------------------------------------------------------

# 16. Tests d'acceptation obligatoires

Avant de considérer une version comme fonctionnelle, tester au minimum :

1.  Créer une bataille avec cinq unités de chaque camp.
2.  Déployer les unités et enregistrer leurs positions.
3.  Demander à une unité tyranide de choisir une action et une cible.
4.  Vérifier qu'une action impossible est refusée ou soumise à
    validation.
5.  Simuler un déplacement et enregistrer la position confirmée.
6.  Simuler une attaque tyranide et vérifier le détail de chaque jet.
7.  Saisir les résultats de dés des Flame Bearers.
8.  Appliquer des blessures et détruire une unité.
9.  Vérifier la mise à jour des objectifs et points de victoire.
10. Fermer puis rouvrir l'application et retrouver l'état exact.
11. Terminer une mission et attribuer les conséquences de campagne.
12. Créer une seconde mission et vérifier la reprise des unités et de la
    menace.
13. Tester les égalités de scores tactiques et le départage aléatoire.
14. Tester une ligne de vue inconnue.
15. Tester les réserves et renforts.
16. Tester une unité détruite qui ne doit plus agir.
17. Tester une correction ou annulation d'action sans incohérence.

------------------------------------------------------------------------

# 17. Règles de conduite pour l'agent IA développeur

L'agent chargé de construire l'application doit respecter les consignes
suivantes :

-   Commencer par reformuler l'architecture et le périmètre de la
    première version.
-   Construire d'abord un prototype fonctionnel, pas une interface
    spectaculaire mais inutilisable.
-   Développer et tester le moteur de règles séparément de l'interface.
-   Ne pas inventer les profils, coûts, capacités ou règles officielles
    manquants.
-   Utiliser des données de test clairement identifiées comme fictives.
-   Permettre au joueur de modifier et compléter toutes les données de
    profils.
-   Afficher les raisons des décisions tactiques tyranides.
-   Ne jamais faire passer une action non vérifiée pour une action
    légalement validée.
-   Ne jamais laisser un LLM décider du résultat mécanique d'un jet ou
    d'une règle.
-   Sauvegarder automatiquement et fournir un mécanisme d'export.
-   Documenter les limites connues et les fonctionnalités non encore
    implémentées.
-   Fournir à chaque étape un projet exécutable, les instructions
    d'installation et les tests.
-   Ne pas passer à une version suivante tant que les critères de
    réussite de la version actuelle ne sont pas validés.

## Livrables attendus

1.  Code source complet.
2.  Application exécutable ou instructions précises pour la lancer.
3.  Base de données initiale et exemples de profils.
4.  Système de sauvegarde et d'export.
5.  Documentation utilisateur.
6.  Documentation technique du moteur IA et du moteur de règles.
7.  Tests automatisés.
8.  Liste explicite des règles ou interactions non prises en charge.

------------------------------------------------------------------------

# 18. Priorité absolue : le premier prototype

Le premier objectif concret est volontairement limité :

**Créer une bataille test Flame Bearers contre Tyranides dans laquelle
:** - Le joueur ajoute ses unités. - L'application ajoute quelques
unités tyranides. - Le joueur renseigne les positions et objectifs. -
L'application choisit l'action de chaque unité tyranide selon son
rôle. - Elle indique la cible, le mouvement ou l'attaque envisagé. -
Elle lance les dés tyranides et calcule les résultats disponibles. - Le
joueur confirme les mesures physiques et saisit ses propres jets. - Les
blessures, pertes et positions sont mises à jour. - La bataille peut
être sauvegardée et reprise.

Une fois ce prototype stable, ajouter progressivement les règles
complexes et la campagne complète.

**Fin du cahier des charges.**
