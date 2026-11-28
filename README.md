# Boatbattle

Bataille navale aux lasers et miroirs, de 2 à 4 joueurs, de téléphone à téléphone.
Application web installable (PWA), pensée pour le téléphone en mode portrait. Elle n'a ni compte ni serveur et fonctionne hors ligne une fois chargée.

## Lancer en local

Il faut [Node.js](https://nodejs.org) 22.12 ou plus.

```bash
npm ci             # installe exactement les versions du package-lock.json
npm run dev        # serveur de développement : http://localhost:5173
npm test           # tests : moteur, grands triangles, jeux de pièces, session, protocole, parties à 3-4, hub, codes de connexion
npm run build      # version de production dans le dossier dist/
npm run preview    # sert la version de production en local
```

Pour tester seul, l'accueil propose deux modes sur un seul appareil :
- **Se passer le téléphone** : deux joueurs, avec un écran de passage entre chaque tour.
- **S'entraîner contre un robot** : le robot place ses pièces et tire au hasard.
- **Tutoriel** : 7 leçons interactives (laser, pièces pleines, miroirs, carnet, déclaration, sorts, mini-partie). La progression est enregistrée sur le téléphone ; au tout premier lancement, l'accueil le propose discrètement.

Sur un téléphone, `http://192.168.x.x:5173` affiche bien l'app, mais sans HTTPS le navigateur bloque la caméra, le partage, l'installation et le hors-ligne. Pour un vrai test sur téléphone, mettez l'app en ligne (ci-dessous), c'est gratuit.

> **Bureau synchronisé avec iCloud** : si le projet est dans un dossier synchronisé (Bureau ou Documents sur Mac), iCloud peut créer des doublons « fichier 2.js » dans `node_modules`, ce qui provoque des erreurs étranges. En cas de doute : `rm -rf node_modules && npm ci`. Mieux encore : déplacez le projet hors du dossier synchronisé.

## Héberger gratuitement

L'app est un simple dossier de fichiers statiques (`dist/`). Les chemins sont relatifs : elle marche à la racine d'un domaine comme dans un sous-dossier.

**GitHub Pages**
1. Créez un dépôt GitHub et poussez ce dossier sur la branche `main`.
2. Dans le dépôt : *Settings > Pages > Source : GitHub Actions*.
3. Le fichier `.github/workflows/deploy.yml` lance les tests, construit et publie à chaque push. L'adresse ressemble à `https://votre-pseudo.github.io/boatbattle/`.

**Cloudflare Pages**
Créez un projet relié au dépôt, avec la commande de build `npm run build` et le dossier de sortie `dist`.

**Mises à jour** : quand une nouvelle version est publiée, l'app la télécharge en arrière-plan puis affiche « Nouvelle version prête – Recharger ». Tous les téléphones doivent avoir la même version pour jouer ensemble. Sinon l'app le signale à la connexion, car règles, couleurs ou protocole peuvent différer. Les sauvegardes d'une ancienne version (parties à deux d'avant le multijoueur) sont ignorées.

## Installer sur le téléphone

Ouvrez l'adresse publiée, puis :
- **iPhone (Safari)** : bouton Partager, puis *Sur l'écran d'accueil*.
- **Android (Chrome)** : menu ⋮, puis *Installer l'application* (ou *Ajouter à l'écran d'accueil*).

L'app s'ouvre alors en plein écran. Après une première ouverture, elle marche hors ligne. Pour jouer à plusieurs téléphones, il faut quand même un réseau (wifi ou données mobiles).

## Jouer à plusieurs (2 à 4 téléphones)

La connexion est **en étoile** : chaque invité ne se connecte qu'à l'**hôte** (le téléphone qui crée la partie), qui relaie les messages aux autres. À 3 ou 4, l'hôte doit donc rester connecté.

1. Hôte : **Créer une partie**. Un QR code et un code texte s'affichent : ce code est **pour un seul joueur**. La partie utilise le jeu de pièces, les réglages de sorts et le **mode de jeu** choisis dans les Réglages.
2. Invité : **Rejoindre une partie**, puis **Scanner** le QR avec le bouton de l'app (ou **Coller** le message reçu). Il affiche à son tour un **code de réponse** (QR + texte) que l'hôte scanne ou colle.
3. La connexion s'établit : l'hôte arrive dans le **salon**, avec la liste des joueurs connectés. **Inviter un joueur** refait un code pour le suivant (jusqu'à 3 invités). Un invité déconnecté peut être retiré du salon.
4. **Lancer la partie** (au moins 2 joueurs, tous connectés). Chaque invité voit le jeu de pièces proposé et l'**accepte** (ou le refuse ; l'hôte peut alors en proposer un autre). Chacun place ses pièces et appuie sur **Prêt**. Le premier joueur est tiré au sort.

À savoir :
- **Lien d'invitation sur iPhone** : un lien ou un QR ouvert depuis Messages ou l'appareil photo s'ouvre dans **Safari**, pas dans l'app installée sur l'écran d'accueil (qui a sa propre mémoire). On peut jouer dans Safari. Pour jouer dans l'app installée, ouvrez-la et utilisez **Scanner** ou **Coller**.
- **Même wifi** : fonctionne dans la plupart des cas.
- **À distance** : les téléphones se parlent directement (WebRTC). Les serveurs STUN publics de Google et Cloudflare servent seulement à trouver l'adresse de chacun, et aucune donnée de jeu n'y passe. Il n'y a **pas de serveur relais (TURN)** : certains réseaux mobiles 4G/5G ou d'entreprise empêchent la connexion directe, et ça peut alors échouer. Essayez le wifi d'un côté, ou ajoutez un relais dans `src/config/network.ts`.
- **Secret** : votre placement ne quitte jamais votre téléphone. Les autres reçoivent seulement les résultats publics, et chacun recalcule sur sa propre grille les coups qui le visent. **L'hôte est un relais de confiance** : les messages entre deux invités passent par lui, il peut lire les sorts privés qu'il relaie et c'est lui qui indique de qui vient chaque message. Le jeu est pensé pour des amis qui jouent ensemble, pas contre un hôte malveillant. Entre invités, un tour n'est accepté que de celui qui l'a calculé (la cible), et chaque place reçoit un jeton secret à l'arrivée, exigé à la reconnexion, pour que personne ne prenne la place d'un autre.
- **Coupure** (écran verrouillé, app quittée, réseau coupé) : la partie est sauvegardée sur chaque téléphone. L'hôte touche **Reconnecter** (ou « Code de reconnexion ») pour créer un code ; le joueur déconnecté le lit, et le jeu reprend où il en était. Chaque téléphone revérifie le journal reçu (bon joueur, bonne cible, cible encore en jeu) ; un coup joué contre lui est toujours recalculé sur son propre plateau. Un coup qui vise un joueur hors ligne attend son retour.
- **Réactions émojis** (bouton 😀 en haut, en ligne seulement, salon compris) : une vingtaine d'émojis, affichés ~3 s en haut à gauche avec le nom de l'expéditeur (3 au plus, ils s'empilent). Le message `emote` ne porte que l'index de l'émoji, est éphémère (hors journal, jamais sauvegardé ni rejoué), relayé par l'hôte qui fixe l'expéditeur, et limité à 1 par seconde et par joueur à l'envoi et au relais. Un téléphone plus ancien l'ignore (les émojis n'ont pas demandé de changement de version ; un téléphone d'une autre version est de toute façon refusé par l'empreinte). Réglage « Réactions émojis : affichées / masquées » dans les Réglages (masquées : on ne voit ni n'envoie rien).
- **Revanche** : lancée par l'hôte, avec les mêmes joueurs. « Revanche en changeant les joueurs » rouvre le salon.
- **Revanche avec désavantage** (écran de fin, à côté de « Revanche » ; en ligne, contre le robot et en téléphone passé) : le gagnant de la partie précédente joue avec **une pièce de moins**, les autres avec le jeu normal. Le bouton dit qui sera pénalisé et de combien (« Léa jouera avec 2 pièces de moins »).
  - **Série** : si le joueur pénalisé regagne une revanche avec désavantage, les pièces en moins se cumulent (2, puis 3…), mais il lui reste toujours au moins une pièce. Si un autre joueur gagne, tout repart : le nouveau gagnant aura 1 pièce de moins, l'ancien retrouve le jeu complet. Une revanche simple ou une nouvelle partie n'applique aucun désavantage, et après elle la série repart à 1. La série se lit dans le désavantage de la partie qui vient de finir : elle suit la chaîne des revanches et survit à la fermeture de l'app tant que la partie est sauvegardée. La revanche « en changeant les joueurs » n'a pas de désavantage.
  - **Pièces retirées** : tirées au hasard par l'hôte au lancement (entre exemplaires identiques, toujours les derniers numéros), puis envoyées telles quelles : tous les téléphones ont le même tirage. Elles sont annoncées avant le placement (« Léa joue avec 2 pièces de moins : Barre de 3 rouge, Triangle bleu »), puis en étiquette en haut de l'écran de jeu et sur l'écran de fin. Le joueur pénalisé ne peut pas les poser ; dans les carnets des autres, elles sont barrées et marquées « au port » (pas à trouver). Rien n'est caché : le désavantage est public.
  - **Règles** : élimination calculée sur les vraies pièces du joueur ; une déclaration d'une pièce retirée est fausse ; placement au hasard et robot sans elles ; Renfort peut toujours copier n'importe quelle ligne du jeu (c'est une nouvelle pièce, comme d'habitude) ; Résurrection, Tempête et les modes ne changent pas.
  - **Technique** : champ `handicap` de l'état (`{ p, ids }`, absent = aucun : anciennes sauvegardes), `hc` des messages `newgame` et `sync` de l'hôte (protocole 7), `hc` d'une partie de l'historique. Validé à la réception : joueur de la partie, ids des pièces du jeu de base, sans doublon, au moins une pièce restante. Les invités suivent l'hôte, comme pour le mode.
- **Limites connues** :
  - Il n'y a pas d'abandon ni de « forfait ». Si un joueur ne revient jamais, la partie reste bloquée dès que c'est son tour ou qu'un coup l'attend comme cible ; il faut alors lancer une nouvelle partie.
  - Une app modifiée pourrait, en tant que cible, inventer le résultat d'un coup sur sa propre grille (comme à deux : la cible est seule à connaître sa grille) ; les autres n'ont aucun moyen de le vérifier.
  - Une app modifiée pourrait tenter d'envoyer deux coups différents pour un même tour à deux cibles ; chacun ne garde que le premier tour reçu de sa cible, et les journaux peuvent alors diverger.
  - Dans de rares cas (coupure juste au moment où un joueur est éliminé), un tiers peut rester en attente d'un tour que seul l'éliminé peut lui fournir ; il reprend quand celui-ci se reconnecte.

## Règles à 3 ou 4 joueurs

- **Chacun pour soi.** À ton tour, tu choisis la grille d'un adversaire encore en jeu (onglet **Tirer** : toutes les grilles sont affichées avec les tirs de tout le monde ; toucher une grille l'agrandit) puis tu tires, déclares une pièce ou lances un sort sur elle.
- Les tours **tournent** entre les joueurs encore en jeu. Un joueur dont toutes les pièces sont coulées est **éliminé** : il ne joue plus, n'est plus ciblable, mais garde la vue sur la partie. Le **dernier à flot** gagne ; l'écran de fin donne le classement (ordre d'élimination).
- **Carnet** : un carnet par adversaire (tes tirs et tes notes seulement). **Mon plateau** : les tirs reçus, avec leur auteur.
- **Visibilité** : tirs et déclarations (et leurs résultats) sont vus de tous. Un sort visé sur quelqu'un n'est détaillé qu'au lanceur et à la cible ; les autres voient « sort privé sur X ». Les sorts qui changent la grille du lanceur (Tempête, Renfort, Résurrection), les tirs multiples et les sorts d'ordre des tours sont publics. Les sorts secrets du lanceur sur lui-même ne montrent que « sort secret ».
- Le mode **Se passer le téléphone** et le **robot** restent à deux joueurs.
- **Chrono par tour** (optionnel, réglage de l'hôte) : voir la section dédiée plus bas.

## Sorts (Réglages > Sorts)

Un sort remplace le tir du tour (sauf Gel, Tir de face et Assurance). Les sorts marqués **3+** n'existent que dans les parties à 3 ou 4 joueurs (ils ne sont jamais tirés à deux).

| Sort | Effet | Visibilité |
|---|---|---|
| Révélation, Loupe, Radar, Histogramme, Prisme, Sonar, Indice, Diagonale, Moitié, Périmètre, Centre, Détecteur | Information sur la grille du joueur visé | privé (lanceur + cible) |
| Espion, Vol de sort, Sabotage | Réserve de sorts du joueur visé (compte, vol, destruction) | privé |
| Mouchard | Tu apprends le dernier sort secret lancé par le joueur visé (Brume, Leurre, Pivot…) et à quel tour ; un tour où le joueur passe sans jouer (Munitions limitées, chrono écoulé) ne compte pas. Le numéro du tour est vérifié par le lanceur contre le journal public ; le nom du sort repose sur la bonne foi de la cible, comme pour les autres sorts privés | privé |
| Silence | Le joueur visé ne peut pas lancer de sort à son prochain tour | privé |
| Double tir, Salve, Rafale | Plusieurs tirs en un tour sur le joueur visé | public (ce sont des tirs) |
| Gel | Ne prend pas ton tour : tu rejoues tout de suite, et le joueur visé saute son prochain tour (à deux : tu joues deux tours de suite) | public |
| Tir de face | Ne prend pas ton tour : tu tires juste après, et ce tir s'arrête sur la première pièce de la ligne (couleur et distance seulement) | public |
| Renfort | Ajoute une pièce à ta grille, où tu veux | public (sans la position) |
| Tempête | Déplace au hasard jusqu'à 3 de tes pièces vivantes (emplacements secrets) ; les coulées restent coulées, les carnets restent intacts ; on voit seulement le nombre de pièces déplacées | public |
| Résurrection | Une de tes pièces coulées (au hasard) revient en jeu à un **emplacement libre tiré au hasard**, que personne ne connaît ; les autres voient quelle pièce revient | public (nouvelle position secrète) |
| Brume, Leurre, Camouflage, Déménagement, Pivot, Pioche | Effets sur ta propre grille ou ta réserve | secret |
| **Saut** (3+) | Le joueur suivant saute son tour | public |
| **Double saut** (3+) | Les deux joueurs suivants sautent leur tour (à trois, tu rejoues) | public |
| **Inversion** (3+) | Inverse le sens de rotation des tours | public |
| **Relais** (3+) | Le joueur que tu désignes joue juste après toi ; la rotation reprend à partir de lui | public |
| **Diversion** (3+) | Le joueur suivant doit viser le joueur que tu désignes (s'il est encore en jeu et n'est pas le suivant lui-même ; un sort sur soi-même reste permis) | public |
| **Silence général** (3+) | Aucun adversaire ne peut lancer de sort à son prochain tour | public |
| Assurance | Ne prend pas ton tour. Ta prochaine déclaration fausse ne te coûte pas ton tour : tu rejoues tout de suite | public |
| Contre-espionnage | Le prochain sort **privé** lancé sur toi par un adversaire ne donne rien, et tu apprends qui l'a lancé et lequel | secret |
| Renvoi | Le prochain tir reçu (simple, de face, Double tir, Salve, Rafale) ne traverse pas ta grille : il repart des mêmes bords sur la grille du tireur, et toi seul vois le résultat. Le tireur perd son tour | secret (tout le monde voit « Tir renvoyé par … », sans résultat) |

**Assurance** (`insurance`) : comme Gel, elle ne prend pas le tour et s'inscrit au journal comme un sort public du lanceur, qui joue tout de suite après. Elle reste armée jusqu'à sa **prochaine déclaration fausse**, quelle que soit la cible : cette déclaration ne fait pas perdre le tour, le joueur rejoue (tir, déclaration ou sort), puis l'Assurance est consommée.
- **Armée** = Assurance lancée par le joueur, pas encore suivie d'une déclaration fausse de sa part. L'état se déduit du journal public (`insuranceArmedAt`, `src/engine/turns.ts`) : tous les téléphones calculent donc le même ordre des tours, sans confiance supplémentaire. On ne peut pas la relancer tant qu'elle est armée (« Assurance déjà active »).
- Une déclaration **juste** ne la consomme pas (bouclier touché compris). Une déclaration juste **refusée par Camouflage** apparaît fausse : elle consomme l'Assurance et le joueur rejoue. Un tour passé (chrono) ne la consomme pas.
- **Chrono** : comme après un Gel, le chrono repart de la durée complète pour le coup qui suit. **Gain de sorts** (« tous les N tours », Pluie de sorts) : l'Assurance et la déclaration fausse assurée ne comptent pas comme des tours et ne font pas gagner de sort. **Munitions limitées** : les déclarations restent gratuites, le passage automatique et la fin de partie ne changent pas. **Brouillard** : les autres ne voient pas l'Assurance (l'ordre des tours reste juste, calculé sur le journal complet) ; le lanceur voit son effet actif.

**Contre-espionnage** (`counterspy`) : sort secret sur soi, comme Brume (il prend le tour). Il arme le drapeau `fx.counterspy`, gardé dans la sauvegarde et donc après une reconnexion. Le relancer pendant qu'il est armé n'est pas refusé (comme Brume) : l'effet reste armé une seule fois.
- **Déclencheur** : le prochain sort `visibility: 'private'` et `target: 'opp'` qui te vise, c'est-à-dire Révélation, Loupe, Radar, Histogramme, Prisme, Sonar, Indice, Diagonale, Moitié, Périmètre, Centre, Détecteur, Espion, Mouchard, Vol de sort, Sabotage et Silence. Les tirs (Double tir, Salve, Rafale compris), les sorts publics (Gel…) et les sorts d'ordre des tours ne le déclenchent pas et ne le consomment pas.
- **Flux** : pour un sort privé, ton téléphone (la cible) calcule la réponse. Avec l'effet armé, il renvoie `{ kind: 'spell', spell, countered: true }` sans aucun contenu, et l'effet est consommé. Le lanceur voit « Contré par Contre-espionnage : ton sort n'a rien donné » (son sort et son tour sont consommés), rien n'est noté dans son carnet, rien n'est volé, détruit ni mis sous silence. Toi, tu reçois « X a lancé Radar sur toi : contré, il n'a rien appris » (notification et ligne de ton historique). Les autres joueurs ne voient que le sort privé masqué habituel.
- **Validation** : `countered` n'est accepté que pour un sort privé qui vise un adversaire, jamais avec un contenu de résultat ; un Mouchard contré n'a pas besoin de `last`. Le lanceur vérifie seulement que la cible a déjà lancé un sort secret. Un Mouchard non contré peut révéler Contre-espionnage comme tout sort secret.
- **Brouillard** : tu reçois quand même l'avertissement (c'est le résultat de ton propre sort), les autres joueurs ne voient rien de plus. La pastille « effet actif » reste affichée en Brouillard : quand l'effet sert, tu en es averti de toute façon.

Superpositions : **un joueur ne superpose jamais lui-même une pièce sur une autre**, vivante ou coulée, que ce soit au placement de départ ou pour un sort où il choisit l'emplacement (Renfort compris). Seuls les sorts qui **déplacent au hasard** (Déménagement, Résurrection, Tempête, et Pivot si la rotation recouvre une coulée) peuvent poser une pièce à flot sur une pièce coulée, qui reste coulée à sa place. Côté carnet, les **déclarations superposées sont permises** : on peut déclarer une forme posée sur une pièce coulée de l'adversaire ; si elle correspond à une vraie pièce à flot à cet endroit elle est coulée, sinon la déclaration est ratée. Seules deux formes supposées ne peuvent pas se chevaucher entre elles.

**Tir de face** (`front`) : comme Gel, il ne prend pas le tour. Il s'inscrit au journal comme un sort public du lanceur, puis le lanceur joue tout de suite. Son prochain tir simple (l'interface le passe seule en mode tir, avec le bandeau « Tir de face armé ») porte `front: true` : le laser part du bord choisi en ligne droite et **s'arrête sur la première case occupée**, pleine ou demi-case miroir, sans rebond ni déviation. Le résultat annonce seulement la **couleur** de la pièce et sa **distance** en cases depuis le bord (1 = la première case), jamais son type ni une sortie ; ligne sans pièce : « rien touché » (le laser ressort en face). Moteur pur : `traceFront` dans `src/engine/laser.ts`.
- **Armé** = le tour juste avant est un Tir de face du même joueur (`frontArmedAt`, `src/engine/spells.ts`). Si le joueur lance un autre sort, déclare ou si son tour passe (chrono), l'effet est perdu. À la réception, un tir de face sans sort armé dans le journal est refusé (« tir de face sans sort armé »). On ne peut pas l'armer deux fois, ni sous Silence ; avec Munitions limitées il demande au moins 1 tir (le tir de face compte pour 1, le sort pour 0).
- **Protocole** : action `{ kind: 'shot', edge, front: true }` ; le défenseur calcule le résultat sur sa grille et renvoie `{ kind: 'shot', exit, colors: [], front: { color, dist } | null }` (`dist` entier de 1 à la taille de la grille, couleur de la palette ; `exit` est le bord d'entrée quand une pièce est touchée, le bord opposé sinon, et n'est pas affiché). Le résultat de face n'existe que pour un tir de face (sinon le tour est refusé).
- **Interactions** : pièces coulées retirées comme pour un tir normal (`sunkPiecesAreRemoved`) ; **Brume** : grille vue vide, donc « rien touché » (Brume consommée) ; **Leurre** : sans effet sur un tir de face (il n'annonce qu'une couleur, une fausse couleur donnerait aussi une fausse distance) et conservé pour le tir suivant ; **fantôme** : traversé comme par le laser, seul « fantôme traversé » est annoncé ; **pièce blindée** : aucun effet, le tir ne fait que renseigner ; Double tir, Salve et Rafale ne sont pas des tirs simples (pas de tir de face). **Chrono** : le sort ne remet pas le chrono à zéro, le temps restant est repris pour le tir qui suit (contrairement à Gel).
- **Affichage** : dans la marge, une flèche avec la distance à l'entrée ; sur « Mon plateau », le trajet s'arrête sur la case touchée ; dans le carnet, un bouton « Marquer la case » pose la case touchée (occupée) et les cases d'avant (vides, sauf fantôme traversé) ; journal, activité et historique : « Tir de face en E bas : rouge à 3 cases » ou « … : rien touché ». Brouillard : comme un tir, caché aux autres joueurs.

**Pièces blindées** (voir « Pièces, formes et jeux ») et sorts : **Résurrection** : une pièce blindée coulée revient en jeu **sans bouclier** (il faudra la déclarer deux fois de nouveau) ; ses déclarations passées disparaissent du carnet des adversaires. **Camouflage** : la déclaration est refusée comme d'habitude (« ratée »), le bouclier n'est pas touché et reste dans l'état où il était. **Déménagement, Tempête, Pivot** : le bouclier brisé suit la pièce ; il faut déclarer sa nouvelle position pour la couler. **Renfort** : la pièce ajoutée est une copie, blindée si la ligne du jeu qu'elle copie l'est (avec un bouclier intact).

**Renvoi** (`reflect`) : sort secret sur soi, comme Brume. Il prend le tour et reste armé (`fx.reflect`) jusqu'au prochain tir reçu, de n'importe quel joueur. Le relancer pendant qu'il est armé est permis, comme Brume, mais ne cumule pas.
- **Effet** : le tir ne touche pas la grille du lanceur A (sa Brume et son Leurre restent armés). Il est rejoué depuis les mêmes bords sur la grille du tireur B : la Brume et le Leurre de B s'appliquent et sont consommés, pièces coulées, fantômes et pièces blindées comme pour un tir normal. Le Renvoi de B, s'il en a un, ne joue pas (ce n'est pas un tir reçu). Tous les lasers sont renvoyés (Double tir, Salve, Rafale) ; un Tir de face renvoyé donne la couleur et la distance sur la grille de B. B ne rejoue pas : son tour est pris, ses lasers sont décomptés en Munitions limitées, et le tour compte pour ses gains de sorts.
- **Protocole** : B envoie son action comme d'habitude. Le téléphone de A, voyant Renvoi armé, répond un résultat public sans sortie ni couleurs : `{ kind: 'shot', reflected: true }` (ou `{ kind: 'spell', spell: 'salve', reflected: true }`), vu de tous (« Tir renvoyé par A »). Le téléphone de B calcule alors le trajet sur SA grille, une seule fois, garde le résultat dans le tour (`reflectOut`) et l'envoie à A seul par le message `{ t: 'reflect', n, shots }` (un résultat par laser ; l'hôte le relaie à A uniquement). A le vérifie (tour qui vise sa grille, joué par l'expéditeur, résultat public « renvoyé », bords et distances dans la grille, couleurs du jeu, autant de résultats que de lasers, face seulement pour un Tir de face) et le garde (`reflectIn`, sauvegardé, gardé dans l'historique). À chaque synchronisation avec A, B renvoie ses résultats de Renvoi : une reconnexion ne perd rien, A ignore ce qu'il a déjà. Les autres n'acceptent un tir « renvoyé » que pour un tir, si Renvoi est dans la partie et si A a lancé un sort secret depuis son dernier tir renvoyé.
- **Affichage** : chez A, dans les marges de la grille de B comme un tir de A, dans le journal et une notification (« Tir de B renvoyé sur sa grille : … ») ; B lit seulement « Tir renvoyé par A : seul A voit le résultat ». Brouillard : les autres ne voient rien, B voit son tour sans résultat, A voit son résultat. La puce « Renvoi » des effets actifs n'est pas affichée en Brouillard. Mouchard révèle un Renvoi comme tout sort secret.

Quand il ne reste que deux joueurs en jeu dans une partie à 3-4 : Saut reste utilisable (tu rejoues) ; Double saut, Inversion, Relais et Diversion sont refusés (sort conservé) car ils n'auraient aucun effet. Un joueur déjà gelé ne peut pas être gelé une seconde fois (le sort est conservé). L'obligation de Diversion survit à un Gel : si le joueur suivant gèle quelqu'un puis rejoue, il doit toujours viser le joueur désigné.

## Modes de jeu (Réglages > Mode de jeu)

Chaque mode a une fiche détaillée dans les Réglages (but, règles, ce que chacun voit, nombre de joueurs, où jouer) et un bouton « Choisir ce mode ». Le choix est enregistré sur le téléphone. **En multijoueur, seul le mode de l'hôte compte** : il est envoyé aux invités comme les réglages des sorts et le jeu de pièces, affiché dans le salon et au moment d'accepter le jeu, en étiquette en haut de l'écran de jeu et sur l'écran de fin. Une revanche reprend le mode choisi à ce moment-là. Un mode inconnu (téléphone pas à jour) est refusé avec un message, et une ancienne sauvegarde sans mode est lue comme Standard.

| Mode | But | Ce qu'on voit | Joueurs |
|---|---|---|---|
| **Standard** | Dernier à flot | Tout, comme décrit plus haut | 2 à 4 · tous contextes |
| **Brouillard** | Dernier à flot, en voyant seulement ses propres coups | Ses tirs, déclarations et sorts, avec leurs résultats ; sur « Mon plateau », sa grille comme il l'a placée, et comme ses propres sorts l'ont changée (aucune pièce coulée ni fissurée), sans aucun coup reçu ; les éliminations (« X est éliminé ») et les tours passés. Aucun sort des autres (Tempête, Gel, Saut…) | 2 à 4 · plusieurs téléphones seulement |
| **Course aux 3** | Premier à couler 3 pièces adverses, sur n'importe quelles grilles | Comme Standard, plus le score de chacun (pièces coulées) | 2 à 4 · tous contextes |
| **Pluie de sorts** | Dernier à flot, avec beaucoup de sorts : un sort tiré au hasard tous les 3 tours du joueur, en plus des gains des Réglages | Comme Standard ; l'alerte du sort reçu est privée | 2 à 4 · tous contextes |
| **Munitions limitées** | 15 lasers par joueur pour toute la partie (sur 10 × 10 ; proportionnel à la taille de la grille) ; le plus de pièces coulées à la fin gagne | Comme Standard, plus les tirs restants de chacun | 2 à 4 · tous contextes |

Règles exactes :
- **Brouillard** : les règles de jeu ne changent pas, c'est seulement l'**affichage** : le journal des tours reste complet et identique sur tous les téléphones (resynchronisation, reconnexion et vérification des coups inchangées). Les tirs, déclarations et sorts des autres restent cachés dans les marges, l'historique, les notifications et l'activité, **même sur ta propre grille** (« Mon plateau » ne montre aucun coup reçu et garde ta grille comme tu l'as placée (et comme tes propres sorts l'ont changée), sans pièce coulée ni fissurée, jusqu'à la fin de la partie ; aucun sort des autres n'est annoncé, ni dans la liste, ni dans l'historique, ni en notification). Les effets qui te contraignent s'appliquent quand même (Diversion : tu dois viser le joueur désigné), et une pièce ajoutée (Renfort) ou ressuscitée chez un adversaire apparaît dans ton carnet sans annonce. Sur les grilles adverses, tu ne vois que les pièces que tu coules toi-même. Le résultat de tes propres sorts te parvient quand même, même quand il vient du coup d'un autre (Renvoi : tu vois le résultat du tir renvoyé ; Contre-espionnage : tu sais quel sort a été contré). Une élimination reste annoncée. Un **tour passé** (temps écoulé, voir « Chrono par tour ») reste visible de tous : il ne révèle rien et explique pourquoi la main change. Indisponible avec le téléphone passé et le robot (rien à cacher), la partie se joue alors en Standard. **Limite** : l'hôte relaie toujours tout, donc une app modifiée pourrait voir ces informations (même modèle de confiance « entre amis » que le reste).
- **Course aux 3** : chaque déclaration juste compte une pièce coulée pour son auteur (une pièce ressuscitée ne retire pas le point). Au 3e point, victoire immédiate. Les éliminations restent possibles et le dernier à flot gagne aussi. Classement de fin par pièces coulées.
- **Pluie de sorts** : le sort offert est tiré sur le téléphone du joueur (comme les autres gains de sorts, la réserve est privée) parmi les sorts activés dans les Réglages de l'hôte. Les sorts sont activés d'office dans ce mode. Un tour passé ne compte pas.
- **Munitions limitées** : un tir simple coûte 1 laser ; Double tir, Salve et Rafale coûtent 2, 3 et 5. Déclarations et sorts qui ne tirent pas sont illimités. Sans munitions, on ne peut que déclarer ou lancer ces sorts, ou **passer** (bouton « Passer mon tour »). Si on n'a rien d'autre à faire (aucun sort possible, aucune forme du carnet à déclarer), le tour passe tout seul. Un passage s'inscrit dans le journal comme un sort secret marqué « passe ». Un tour passé par le chrono (ou par le robot du mode test) compte aussi comme un passage. La partie s'arrête quand chaque joueur encore en jeu n'a plus de munitions et que son dernier tour est un passage (sous l'une ou l'autre forme) : le plus de pièces coulées gagne, à égalité celui à qui on en a coulé le moins, sinon la plus petite place. Le robot tire jusqu'à épuisement puis passe.
- Les valeurs (3 pièces, un sort tous les 3 tours, 15 lasers) sont dans `MODE_PARAMS`, `src/engine/modes.ts`. Ajouter un mode ou changer ces valeurs change l'**empreinte de version** (comme une règle).

## Chrono par tour (Réglages > Chrono par tour)

Réglage optionnel : **Désactivé** (par défaut), 30 s, 60 s, 90 s ou 2 min par tour, enregistré sur ce téléphone.

- **Qui décide** : en ligne, c'est le réglage de l'**hôte** qui s'applique à toute la partie (comme les sorts et le jeu de pièces). Les invités le voient dans le salon et au moment d'accepter le jeu proposé. La revanche reprend le réglage de l'hôte à ce moment-là. En mode **Se passer le téléphone**, le chrono d'un joueur démarre quand il a fermé l'écran de passage. **Contre le robot**, seul le joueur humain est chronométré.
- **Affichage** : un compte à rebours dans le bandeau de tour, visible de tous (le temps restant du joueur actif). Dans les 10 dernières secondes il devient rouge et pulse ; le téléphone du joueur actif vibre brièvement (si le navigateur le permet).
- **Temps écoulé** : le tour passe au joueur suivant **sans aucune action** (pas de tir, pas de sort gagné). Tout le monde voit « {Nom} a pris trop de temps » dans le bandeau, une notification et le journal. Le chrono repart de zéro à chaque nouveau tour, y compris quand on rejoue après un Gel, un Saut ou une déclaration juste (sauf après un Tir de face : le temps restant est repris).
- **Pause** : le chrono s'arrête tant qu'un coup envoyé attend la réponse de sa cible (« Coup envoyé… »), et repart après. Choisir un sort ou régler un tir avant de l'envoyer ne l'arrête pas.
- **Avec les sorts** : un tour passé est un tour ordinaire pour la rotation. Gel (la cible gelée est sautée), Saut, Double saut, Relais et Inversion déjà en attente s'appliquent comme après un tir. Une obligation de **Diversion** qui pesait sur le joueur qui passe est consommée (le joueur suivant n'est pas concerné). Un **Silence** qui pesait sur le joueur qui passe est levé (son prochain tour est passé).
- **App en arrière-plan, écran verrouillé, réseau coupé** : c'est le téléphone du joueur actif qui compte son temps et envoie le tour passé (comme pour un sort sur soi-même, « un tour n'est accepté que de celui qui l'a calculé »). Le chrono est sauvegardé et continue à tourner même app fermée : au retour du joueur, si le temps est écoulé, son tour passe tout de suite (une seule fois), puis les autres le reçoivent à la reconnexion. Tant que ce téléphone ne revient pas, les autres voient le compte à rebours à 0 et attendent ; l'hôte ne force pas le passage, car il faudrait accepter un tour d'un autre que son auteur (divergence possible si le joueur avait joué entre-temps). C'est la règle de coupure habituelle.

## Thèmes (Réglages > Thème)

Six thèmes, choisis par toucher sur une vignette (mini grille avec pièces et laser) ; le thème s'applique tout de suite, est enregistré **sur ce téléphone seulement** (chaque joueur choisit le sien, rien n'est envoyé en ligne) et posé avant le premier affichage, sans flash : **Papier** (par défaut, le thème d'origine), **Nuit** (sombre et doux), **Néon** (fond presque noir, traits et laser lumineux), **Ardoise** (tableau noir et craie), **Océan** (bleus profonds) et **Contraste élevé** (noir et blanc francs, traits épais, focus de 4 px). L'option **Automatique** suit le mode clair ou sombre du système : Papier en clair, Nuit en sombre. Une valeur enregistrée inconnue donne Papier. La barre du navigateur (`theme-color`) suit le thème.

- **Variables** : toutes les couleurs, ombres et épaisseurs de trait (grille, laser, contours) sont des variables CSS sur `:root`, définies une fois par thème dans `src/ui/themes.css` (`:root[data-theme="nuit"] { --paper: … }`). Pour ajuster un thème, modifiez son bloc ; pour ajouter une variable, ajoutez-la dans **tous** les blocs et dans `THEME_TOKENS` (`src/ui/themes.ts`), sinon `npm test` échoue.
- **Couleurs des pièces** : la palette de `src/config/pieces.ts` (rouge, bleu…) est une donnée de jeu et **ne change pas** (ni son nom, annoncé par le laser, ni l'empreinte de version). Un thème ne règle que le **rendu** de chaque couleur avec `--piece-rouge`, `--piece-bleu`… (plus vif en Néon, plus clair sur fond sombre). Papier garde exactement les couleurs d'origine, et la lettre et le motif de chaque couleur ne changent pas.
- **Accessibilité** : le test vérifie, pour chaque thème, un contraste d'au moins 4,5:1 sur les paires texte/fond principales, 3:1 pour le focus et des couleurs de pièces distinctes.
- **Reste en dur** : le QR code (noir sur blanc, pour la lecture), le fond de la caméra, les couleurs des joueurs à 3 ou 4 (`PLAYER_COLORS`, `src/ui/app.ts`), l'illustration de l'accueil, les motifs des pièces, le dessin du blindage et les teintes d'état des sorts (or, bleu, rouge, vert des cases trouvées). La couleur `theme-color` de `manifest.webmanifest` (écran de démarrage de l'app installée) reste celle de Papier.

## Pièces, formes et jeux (Réglages)

- **Jeux de pièces** : *Classique* (les 12 pièces de la version papier) et *Triangles* (miroirs de côté 1 à 4) sont prédéfinis. Vous pouvez les dupliquer, puis modifier la copie : ajouter une forme, choisir sa couleur et son nombre d'exemplaires. Vous pouvez aussi créer, renommer ou supprimer vos propres jeux. L'app vérifie que le jeu tient sur la grille : 24 pièces au plus, et des pièces qui couvrent au plus la moitié de la grille (50 cases sur 10 × 10).
- **Taille de la grille** : dans l'éditeur d'un jeu (copie ou jeu perso), boutons − / + de **6 × 6 à 14 × 14** (10 × 10 par défaut), avec le texte « Grille 12×12 ». La taille appartient au jeu de pièces (champ `gridSize`, absent = 10 : jeux prédéfinis et jeux déjà enregistrés). Elle voyage avec le jeu et compte dans son empreinte (seulement si elle diffère de 10), donc deux téléphones ne jouent jamais sur deux tailles différentes ; un jeu reçu avec une taille hors bornes ou non entière est refusé. Toutes les positions reçues (bords, cases, lignes, distances) sont vérifiées contre la taille de la partie. Elle est rappelée dans la liste des jeux, à l'accueil, dans le salon et au moment d'accepter le jeu. Le tutoriel et le puzzle du jour restent en 10 × 10. Sorts et modes à une autre taille : **Périmètre** compte tout le bord ; **Centre** prend un carré central d'environ 40 % du côté, centré (2 × 2 sur 6, 4 × 4 sur 10, 6 × 6 sur 14) ; **Moitié** exclut la ligne ou colonne du milieu sur une grille impaire ; **Munitions limitées** donne des tirs proportionnels au côté (9 sur 6, 15 sur 10, 21 sur 14). Protocole et moteur passés en version 6.
- **Éditeur de formes** : dessinez sur une petite grille de 5 × 5 avec des cases pleines et des demi-cases en diagonale (4 orientations). La forme doit être d'un seul tenant : les cases se touchent par un côté plein. Elle compte 12 cases au plus. Un aperçu montre les 4 rotations. Les côtés pleins arrêtent le laser et les diagonales le dévient.
- **Grands triangles** : un triangle de côté n occupe n cases le long de chaque côté de l'angle droit. Les cases de la diagonale sont des demi-cases (miroirs), les autres sont pleines.
- **Pièce fantôme** : cochez **Fantôme** dans l'éditeur de formes. Le laser **traverse** une pièce fantôme comme une case vide : pas de rebond, pas d'arrêt, pas de couleur annoncée. Une forme fantôme n'a que des cases pleines (cocher la case retire les diagonales, et un jeu reçu d'un autre téléphone avec une diagonale fantôme est refusé). Elle se pose, se déclare et se coule comme une autre pièce, et aucune pièce ne peut être posée sur elle (placement, Renfort, Déménagement, Tempête, Résurrection, Pivot). Coulée, elle disparaît comme les autres si `sunkPiecesAreRemoved` est actif. Son dessin est reconnaissable partout : contour en pointillés et remplissage translucide.
  - **Annonce d'un tir** : couleurs touchées comme avant, plus **« fantôme traversé »** (ou « 2 fantômes traversés »). C'est le **nombre de pièces fantômes différentes** traversées, jamais leur couleur ni leur taille (une même pièce traversée deux fois compte une fois). Rien si le trajet ne croise aucun fantôme. Sous **Brume**, la grille est vue comme vide : rien n'est annoncé, pas même le fantôme. **Leurre** ajoute sa fausse couleur comme d'habitude et ne change pas l'annonce du fantôme.
  - **Sorts d'information** (Révélation, Loupe, Radar, Sonar, Histogramme, Prisme, Indice, Diagonale, Moitié, Périmètre, Centre, Détecteur) : le fantôme y est une case **occupée, avec sa couleur** quand le sort en donne une. Il n'est invisible qu'au laser.
  - **Forme prédéfinie « Fantôme »** : un grand carré de 3 × 3 cases pleines. Elle n'est dans aucun jeu prédéfini (Classique et Triangles sont inchangés) ; ajoutez-la à vos propres jeux (limites habituelles : 24 pièces, 50 cases ; 5 fantômes = 45 cases).
  - **Compatibilité** : le champ `ghost` de la forme (absent = forme ordinaire) voyage avec le jeu de la partie et compte dans l'empreinte du jeu, donc tous les téléphones calculent les mêmes tirs. Les formes et jeux déjà enregistrés restent non fantômes. Le résultat d'un tir porte `ghosts` (absent = 0). `ENGINE_VERSION` a été incrémentée : tous les téléphones doivent avoir la même version.
- **Pièce blindée** : dans l'éditeur d'un jeu (copie ou jeu perso, jamais les jeux prédéfinis Classique et Triangles), chaque ligne de pièces a un interrupteur **Blindée**. C'est une propriété de la **pièce dans le jeu** (la forme reste la même) et elle s'applique à **chaque exemplaire de la ligne** (une ligne = une forme + une couleur + un nombre d'exemplaires ; pour mélanger blindées et non blindées d'une même forme, utilisez deux couleurs).
  - **Règle** : une pièce blindée doit être déclarée **juste deux fois** pour être coulée. La première déclaration juste ne la coule pas : le résultat public est **« Bouclier touché »** (« {Nom} : bouclier touché sur la pièce Bleu Barre de 3 ») et son bouclier est brisé. Pour l'enchaînement des tours, c'est une déclaration juste comme une autre (`correctClaimPassesTurn`). La deuxième déclaration juste la coule normalement. Une déclaration fausse reste ratée (tour perdu) et ne touche jamais au bouclier. Un bouclier brisé ne compte pas comme « pièce coulée » : ni pour le sort gagné « à chaque pièce coulée », ni pour la Course aux 3, ni pour l'élimination.
  - **Public** : l'état « bouclier brisé » est connu de tous. À 3 ou 4 joueurs, n'importe quel adversaire peut briser le bouclier, puis n'importe lequel peut couler la pièce. Un bouclier brisé reste brisé après un déplacement de la pièce ; la deuxième déclaration doit viser sa position **actuelle** (la déclaration compare toujours aux cases réelles, comme pour une pièce ordinaire).
  - **Dessin** : plaque renforcée (bordure épaisse doublée d'un filet clair, rivets aux coins) partout où la pièce est montrée : Mon plateau, grilles des adversaires, carnet et formes supposées, aperçus et liste des Réglages, revue de l'historique. Bouclier brisé : bordure en pointillés, plus de rivets, fissure en zigzag. Sur la grille d'un adversaire, la pièce fissurée apparaît à l'endroit où elle a été déclarée ; après une **Tempête** de ce joueur, cet endroit n'est plus sûr : elle n'est plus dessinée, mais reste marquée « bouclier brisé » dans la liste des pièces du carnet.
  - **Technique** : `armored` sur la ligne du jeu (`SetEntry`, absent = non blindée) et sur la pièce (`PieceDef`) ; résultat de déclaration `{ kind: 'claim', ok: true, shield: true }` (validé dans `protocol.ts` : jamais avec `ok: false` ni `eliminated`). Le défenseur garde `shieldId` dans le secret du tour et recalcule `myShieldBroken` à partir du journal (donc sauvegarde, reconnexion et revalidation le conservent) ; les autres téléphones le lisent dans les résultats publics (`shieldClaimsOf`). Le champ compte dans l'empreinte du jeu (seulement quand il vaut `true` : un jeu sans blindage garde son empreinte d'avant) et un jeu reçu avec un `armored` qui n'est pas un booléen est refusé. Un « bouclier » reçu pour une pièce que le jeu ne blinde pas est refusé à la revalidation du journal. Les jeux déjà enregistrés restent non blindés. Le protocole était alors à la version 5 comme les autres ajouts de cette livraison (il est passé à 6 avec la taille de grille réglable).
  - **Robot** : il ne déclare jamais, donc aucun changement. Il subit le blindage comme un joueur.
- Tout est enregistré **sur ce téléphone**. Le jeu de la partie est envoyé aux autres téléphones au moment de la connexion.

## Puzzle du jour

Le bouton **Puzzle du jour** (accueil) propose une grille cachée par jour, **la même pour tout le monde** et sans serveur : elle est tirée de la date locale (AAAA-MM-JJ) avec un générateur pseudo-aléatoire déterministe (mulberry32).

- **Contenu** : 5 à 10 pièces, chacune avec sa propre forme de 4 à 7 cases (cases pleines et parfois des demi-cases miroirs, 4 orientations), un nom amusant et une couleur de la palette (toutes différentes jusqu'à 8 pièces). Ces formes n'existent ni dans le jeu Classique ni dans le jeu Triangles, et jamais en double. Le total est plafonné à 50 cases (limite des jeux) : si le tirage la dépasse, on retire une case aux plus grosses pièces.
- **Partie** : pas d'adversaire, pas de sorts. Tirs, carnet (croix, vide, doute, formes supposées) et déclarations comme en partie normale. **Score = nombre de tirs + déclarations fausses** (plus c'est bas, mieux c'est). Victoire quand toutes les pièces sont coulées.
- **Fin** : score, temps, et **Partager** (texte court du type « Boatbattle – Puzzle du 18/11/2026 – 7 pièces – 23 tirs, 1 erreur », sans position ni nom).
- **Sauvegarde** : la progression du jour est gardée sur le téléphone (on peut fermer l'app et reprendre ; une fois résolu, on revoit le résultat). Série de jours résolus d'affilée et meilleur score sont affichés. **Puzzles passés** : on peut rejouer un des 14 derniers jours, sans effet sur la série ni sur le meilleur score.
- Changer le générateur, la palette ou les listes de noms change les puzzles de tout le monde : incrémentez `GENERATOR_VERSION` dans `src/game/puzzle.ts` (l'ancienne partie en cours d'un jour est alors ignorée).

## Mode test

Accueil, rubrique **Outils** : **Mode test**. Un bac à sable pour essayer les règles, les sorts et les pièces spéciales (fantôme, blindée…) contre un robot.

- **Adversaire** : le robot habituel (il tire au hasard, ne lance jamais de sort), placement aléatoire, avec le jeu de pièces et le mode de jeu des Réglages (Standard si le mode n'est pas compatible, par exemple Brouillard).
- **Sorts** : tous les sorts de `SPELLS`, **×99 chacun**, quels que soient les réglages. La réserve est la liste habituelle d'identifiants, simplement remplie 99 fois : lancer un sort en retire un (×98…). Les sorts « 3+ » sont affichés mais bloqués à 2 joueurs, avec la raison.
- **Robots : 1, 2 ou 3** (onglet **Test**) : partie locale à 2, 3 ou 4 joueurs (hub en mémoire), pour essayer Saut, Inversion, Relais, Diversion… Les robots ont aussi 99 de chaque sort, pour tester Espion, Vol de sort et Sabotage.
- **Onglet Test** : *Voir la grille du robot* (ses vraies pièces et le trajet réel de chaque tir, activé par défaut) ; *Robot passe son tour* (il passe, tu rejoues tout de suite) ; *Modifier mes pièces* et *Modifier les pièces du robot* (éditeur de placement : seules les pièces à flot bougent ou pivotent, avec les règles normales ; les coulées restent en place et rien ne peut se poser dessus ; pas d'ajout ni de retrait de pièce) ; *Annuler le dernier coup* (retour au début de ton tour précédent, grâce à une photo de toutes les sessions prise à chacun de tes tours) ; *Recommencer* (nouveau placement des robots, sorts remis à ×99, ton placement gardé).
- **Isolation** : les sessions du mode test n'ont ni stockage ni clé de sauvegarde. La partie n'est donc ni sauvegardée (ta partie en cours reste intacte, « Reprendre » aussi), ni ajoutée à l'historique (« Revoir la partie » est masqué), ni comptée dans une statistique ; elle ne touche ni le puzzle ni le tutoriel. Pas de chrono. Seul le nombre de robots est retenu, dans `bb.test.robots`. Un bandeau « MODE TEST » reste affiché en haut.
- **Technique** : `PlayerState.sandbox` (jamais envoyé ni sauvegardé) autorise le tour passé du robot sans chrono (`sandboxPass`) et le changement de placement en pleine partie (`sandboxSetPlacement`). Sans ce drapeau, rien ne change dans les parties normales.

## Historique et revue des parties

- **Où** : sur ce téléphone seulement, dans le stockage du navigateur (clé `bb.hist`, format versionné ; un format inconnu est ignoré). Accessible par **Mes parties** à l'accueil et par **Revoir la partie** à la fin d'une partie.
- **Quand** : une partie est enregistrée une seule fois, au moment où elle se termine (même si l'écran de fin est réaffiché, si la page est rechargée ou si une revanche est lancée). Une partie abandonnée n'est pas enregistrée.
- **Limite** : les 50 dernières parties ; au-delà, les plus anciennes sont supprimées (aussi si la mémoire du téléphone est pleine). On peut supprimer une partie ou tout effacer.
- **Revue** : précédent / suivant, début / fin, curseur, lecture automatique avec pause. Chaque étape montre qui joue sur qui, l'action (tir, déclaration, sort tel que ce téléphone l'a vu) et l'état de la grille choisie : tirs cumulés, pièces coulées, éliminations.
- **Ce qu'on voit des grilles** : *en ligne*, ta propre grille (placement de départ et changements dus aux sorts, tous les tirs reçus avec leur trajet) ; pour les adversaires, seulement ce que tu savais (tirs publics, résultats, pièces coulées déclarées). Les placements ne sont **pas** échangés en fin de partie. *Un seul téléphone* et *robot* : toutes les grilles sont sur l'appareil, donc montrées en vrai, avec les trajets. Si le suivi a commencé en cours de partie (ancienne sauvegarde), la revue l'indique et montre le placement de fin.
- **Ajouter plus tard la révélation de fin de partie** : la structure `views` d'une partie (`src/game/history.ts`) accepte déjà la grille de n'importe quel joueur. Il suffirait d'un message `reveal` (placement de départ, changements, trajets), envoyé par chaque téléphone une fois la partie finie, validé dans `protocol.ts`, puis rangé dans `views` avant l'enregistrement.

## Profil, succès et écran de combat

Tout est enregistré **sur ce téléphone** (il n'y a ni compte ni serveur), et rien de ce qui suit ne change les règles du jeu.

- **Avatar** : à composer soi-même (**Profil > Modifier l'avatar**), avec un aperçu en grand en direct. 14 espèces (homme, femme, humain neutre, chien, chat, renard, ours, lapin, panda, pingouin, poulpe, robot, grenouille, extraterrestre) et des réglages par onglet (visage, yeux, bouche, accessoires, fond) qui dépendent de l'espèce. « Au hasard » tire un avatar, « Annuler » revient en arrière. L'avatar est dessiné à partir de tables fixes : un avatar reçu d'un autre téléphone ne peut rien injecter dans le dessin.
- **Profil** (accueil, **Profil**) :
  - **Niveau et expérience** : par partie, 10 points pour avoir joué, 30 pour une victoire (10 de plus par adversaire au-delà du premier), 5 pour une défaite, 2 par déclaration juste (5 comptées au plus), le tout divisé par deux contre le robot. Le niveau L demande `60 × (L - 1)^1,5` points (niveau 2 à 60, niveau 10 à 1 620, niveau 20 à 4 970), jusqu'au niveau 99.
  - **Cri de guerre** (40 caractères), **couleur d'accent**, **titre**, **cadre** d'avatar et **bannière** : les cadres, bannières et titres verrouillés se débloquent avec des succès. Un cosmétique non débloqué est remplacé par celui de départ.
  - **3 succès en avant**, affichés sur la carte de combat.
  - **Statistiques** : parties, victoires, défaites, ratio, série en cours et record, précision des déclarations, tirs par pièce coulée, 5 dernières parties.
  - **Pièce fétiche** (la forme coulée le plus souvent) et **mode préféré**.
  - **Bilan contre tes amis** : victoires et défaites contre chaque prénom rencontré en ligne, et ton rival (à partir de 2 parties). Le robot, le téléphone passé de main en main, les noms par défaut (« Joueur 2 », « Invité ») et les parties plus anciennes que les 1 000 dernières n'y comptent pas.
  - **Export / import** : un fichier JSON (`boatbattle-profil.json`) avec le profil, le prénom, les dates de succès et la carrière. L'import remplace le profil, **réunit** la carrière avec celle du téléphone et ne garde, parmi les dates de succès du fichier, que celles que la carrière réunie justifie. Le profil reste **déclaratif** : sans serveur, rien n'empêche de modifier à la main une carrière dans le fichier (c'est un jeu entre amis).
  - **Carte partageable** : une image (PNG) de ta carte avec ton niveau et tes statistiques, partagée par la feuille de partage du téléphone ou enregistrée dans les téléchargements.
- **34 succès** (page **Succès**, avec la progression de chacun) : 11 bronze, 14 argent, 7 or et 2 légendaires. Ils portent sur les victoires et séries, les parties jouées, les déclarations justes ou sans faute, les modes de jeu (Brouillard, tous les modes), les parties à 3 et 4 joueurs, les pièces blindées et fantômes, « sauvé de justesse » (gagner avec une seule pièce à flot), le robot, les sorts, les pièces coulées, le niveau, le tutoriel et le puzzle du jour. Chacun débloque un cadre, une bannière ou un titre. Une notification animée apparaît à chaque déblocage, **une seule fois** : le premier calcul sur un téléphone qui a déjà des parties n'annonce rien.
- **Enregistrement dans le navigateur** : `bb.profile` (avatar, titre, cri, accent, cadre, bannière, succès en avant), `bb.ach` (dates de déblocage et succès déjà annoncés) et `bb.career` (un résumé par partie terminée, créé une seule fois depuis l'historique). La carrière garde les 1 000 dernières parties en détail ; les plus anciennes sont **cumulées** dans un agrégat (expérience, parties, victoires, séries, déclarations, pièces coulées, sorts, modes…), donc ni le niveau ni les statistiques ne reculent. Les parties « un seul téléphone » ne sont pas comptées (il n'y a pas de « moi »). Le prénom reste celui du salon (`bb.name`). Une valeur abîmée ou d'une autre version est ignorée (profil par défaut), jamais une erreur.

### Écran de combat

Au lancement d'une partie, un écran plein écran montre les cartes des joueurs face à face (avatar et cadre, bannière, titre, niveau, succès en avant, victoires, défaites et ratio, cri de guerre). Il se ferme en le touchant (ou Échap, Entrée, Espace), sinon tout seul au bout d'environ 4 secondes ; il est purement visuel et ne retarde ni la partie ni le réseau.

- **En ligne** : chaque joueur le voit quand l'hôte lance la partie, et aussi quand une revanche démarre sans retour au salon. Il n'apparaît ni à la reprise d'une partie sauvegardée, ni en cours de partie, ni en mode test. Sous la carte d'un adversaire, ton bilan contre lui (« 3 – 2 contre Léa ») s'il y a déjà eu des parties. Le nom affiché est celui du salon, pas celui que le profil déclare. Un profil qui arrive après l'ouverture met la carte à jour sans rejouer l'animation.
- **Contre le robot** : ta carte face à une carte fixe du robot, la même à chaque partie.
- **Un seul téléphone** : la carte du premier joueur est celle du téléphone ; le second joueur n'a pas de profil (avatar de départ, niveau 1, au prénom saisi). Personne n'est « toi » en particulier.

### Protocole (version 9)

- Message **`{ t: 'profile', who?: PlayerIndex, p: string | null }`** : `p` est le profil public en JSON compact (clés courtes, avatar en indices, 1 500 caractères au plus). Chaque téléphone envoie le sien quand il change, à chaque (re)connexion et à chaque nouvelle partie (ses chiffres ont changé).
- **Relais par l'hôte** : un invité l'envoie à l'hôte seul (sans `who`) ; l'hôte le valide, le garde et le renvoie aux autres invités avec `who` = la place de l'auteur, puis envoie au nouvel arrivant ceux déjà connus. L'hôte envoie le sien à tous (sans `who`). Seul l'hôte peut parler pour un autre joueur : un `who` venant d'un invité est ignoré.
- **Validation** : `parsePublicProfile` (`src/game/profile.ts`) est stricte : version, types, longueurs, identifiants de cadre, bannière, titre et succès connus, couleur de la liste, bornes (niveau 1 à 99, scores 0 à 100 000), aucune clé en trop, aucun caractère de contrôle, bidirectionnel ou sans chasse. Elle sert deux fois, à la lecture du message (`src/game/protocol.ts`) et à la réception (`src/game/session.ts`). Un profil absent, trop long ou invalide n'est jamais une erreur : la carte prend le **profil par défaut** (avatar de départ, niveau 1, au nom du salon).
- Le profil public ne contient que ce qu'on voit sur la carte : ni historique, ni date, ni prénom des amis. Les profils ne sont pas dans l'empreinte du jeu.

## Où modifier les règles et les données

| Quoi | Fichier |
|---|---|
| Palette de couleurs, formes prédéfinies, jeux *Classique* et *Triangles* | `src/config/pieces.ts` |
| Règles réglables : annonce des miroirs, pièce annoncée une fois par tir, pièces coulées retirées, orientation exigée pour couler, pièces qui se touchent, **tour après une déclaration juste** | `src/config/rules.ts` |
| Serveurs STUN/TURN, délais réseau | `src/config/network.ts` |
| Moteur du laser (pur, documenté) | `src/engine/laser.ts` |
| Pièce fantôme : champ `ghost` de la forme, forme prédéfinie « Fantôme » | `src/engine/pieces.ts` (`ShapeDef.ghost`, validation, empreinte), `src/config/pieces.ts`, traversée dans `src/engine/laser.ts` (tests : `src/engine/ghost.test.ts`, `src/game/ghost.test.ts`) |
| Mode test : réserve ×99, robots, passer le tour, annuler, modifier les pièces | `src/game/sandbox.ts` (tests : `sandbox.test.ts`) ; drapeau `sandbox` et `sandboxPass` / `sandboxSetPlacement` dans `src/game/session.ts` |
| Mode test : bandeau, onglet Test, éditeur de pièces, styles | `src/ui/screens/sandbox.ts`, `src/ui/sandbox.css` ; lancement et relance dans `src/ui/app.ts` (`startSandbox`) |
| Historique des parties : stockage, enregistrement, relecture | `src/game/history.ts` (tests : `history.test.ts`) |
| Historique : liste et lecteur coup par coup | `src/ui/screens/history.ts` |
| Formes, jeux, validation | `src/engine/pieces.ts` |
| Vérification d'une déclaration « pièce coulée » (et bouclier d'une pièce blindée) | `src/engine/claim.ts` (tests : `src/game/armor.test.ts`) |
| Pièce blindée : drapeau `armored`, dessin (plaque, rivets, fissure), état « bouclier brisé » | `src/engine/pieces.ts`, `src/ui/boardView.ts` (`armorDecor`), `src/game/session.ts` (`myShieldBroken`, `shieldClaimsOf`) |
| Tutoriel : leçons, grilles, résultats attendus, progression (testés contre le moteur) | `src/game/tutorial.ts`, `src/game/tutorial.test.ts` |
| Tutoriel : écran et styles | `src/ui/screens/tutorial.ts`, `src/ui/screens/tutorial.css` |
| Ordre des tours à N joueurs, éliminations, sorts d'ordre (Gel, Saut, Relais…) | `src/engine/turns.ts` |
| Définition des sorts (visibilité, nombre de joueurs minimal) | `src/engine/spells.ts` |
| Modes de jeu : définition unique (nom, fiche, joueurs, contextes), valeurs (3 pièces, 15 tirs…), victoire, classement, filtre du Brouillard | `src/engine/modes.ts` |
| Fiche et choix du mode dans les Réglages | `src/ui/screens/modes.ts` |
| Étiquette du mode, compteurs, textes du Brouillard | `src/ui/modeView.ts` |
| Tests des modes | `src/game/modes.test.ts` |
| Puzzle du jour : génération (graine, nombre de pièces, tailles, couleurs, placement), partie et score | `src/game/puzzle.ts` |
| Puzzle du jour : formes aléatoires et générateur mulberry32 | `src/engine/randomShape.ts` |
| Puzzle du jour : listes de noms amusants | `src/game/puzzleNames.ts` |
| Puzzle du jour : sauvegarde, série, meilleur score | `src/game/puzzleStore.ts` |
| Puzzle du jour : écran et styles | `src/ui/screens/puzzle.ts`, `src/ui/puzzle.css` |
| Réactions émojis : liste autorisée, limite de débit | `src/game/emotes.ts` (message `emote` dans `src/game/protocol.ts`, relais et limite dans `src/net/hub.ts`, `sendEmote` dans `src/game/session.ts` ; tests : `src/game/emotes.test.ts`) |
| Réactions émojis : bouton, panneau, bulles et styles | `src/ui/emotes.ts`, `src/ui/emotes.css` (réglage dans `src/ui/storage.ts` et `src/ui/screens/settings.ts`) |
| Pièce découverte : animation d'apparition (rebond, éclaboussures, bulle), suivi de ce qui est déjà joué | `src/ui/reveal.ts`, `src/ui/reveal.css` (dessin dans `src/ui/boardView.ts` ; tests : `src/ui/reveal.test.ts`) |
| Thèmes : variables CSS de chaque thème (couleurs, grille, laser, rendu des couleurs de pièces) | `src/ui/themes.css` |
| Thèmes : liste, variables obligatoires, choix « automatique », application (`data-theme`, `theme-color`) | `src/ui/themes.ts` (tests : `src/ui/themes.test.ts`) |
| Thèmes : vignettes et section des Réglages | `src/ui/themeView.ts` ; choix enregistré dans `src/ui/storage.ts` ; script anti-flash dans `index.html` |
| Revanche avec désavantage : série, tirage, validation, textes | `src/game/handicap.ts` (état, messages et règles dans `src/game/session.ts` et `src/game/protocol.ts` ; tests : `src/game/handicap.test.ts`) |
| Revanche avec désavantage : annonce, étiquette, pièces « au port », bouton de fin | `src/ui/handicapView.ts`, `src/ui/handicap.css` |
| Profil : avatar, XP et niveau, statistiques et bilan par ami, carrière (résumés et agrégat), succès, profil public, export et import | `src/game/avatar.ts`, `src/game/xp.ts`, `src/game/playerStats.ts`, `src/game/career.ts`, `src/game/achievements.ts`, `src/game/cosmetics.ts`, `src/game/profile.ts`, `src/game/profileView.ts` (tests : `src/game/profile.test.ts`) |
| Profil : écrans, éditeur d'avatar, dessins (avatar, cadres, bannières, badges, carte), notification de succès | `src/ui/screens/profile.ts`, `src/ui/screens/achievements.ts`, `src/ui/avatarEditor.ts`, `src/ui/avatarSvg.ts`, `src/ui/cosmeticsSvg.ts`, `src/ui/badgeSvg.ts`, `src/ui/cardSvg.ts`, `src/ui/achievementToast.ts`, `src/ui/profile.css` |
| Écran de combat : cartes, bilan face à face, profil par défaut et du robot ; échange des profils dans le salon | `src/game/versus.ts` (tests : `versus.test.ts`), `src/ui/versus.ts`, `src/ui/versus.css` ; message `profile` dans `src/game/protocol.ts` et `src/game/session.ts` |

Après une modification, lancez `npm test`. Les tests décrivent les règles actuelles : adaptez-les si vous changez une règle. Changer une règle ou la palette change l'**empreinte de version** : tous les téléphones doivent avoir la même version de l'app.

## Organisation du code

- `src/engine/` : moteur pur (géométrie, formes, placement, laser, déclarations, tours) et ses tests. Les grands triangles sont comparés à un lancer de rayon géométrique indépendant.
- `src/game/` : session d'un joueur (protocole validé, journal public/privé, salon, sauvegarde, resynchronisation, jeu proposé et accepté), transport (hub en mémoire pour les tests), robot.
- `src/net/` : WebRTC (lien brut), hub en étoile (`hub.ts` : l'hôte accueille les invités, attribue les places et relaie), codes de connexion compacts, QR codes (génération et lecture).
- `src/ui/` : écrans, rendu SVG « papier », Réglages et éditeur de formes (sans framework).
- `scripts/make-icons.mjs` : génère les icônes (`npm run icons`).
