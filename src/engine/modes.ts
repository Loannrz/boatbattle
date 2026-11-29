/**
 * Modes de jeu : définition unique (identifiant, nom, résumé, fiche détaillée, nombre de
 * joueurs, contextes autorisés) et règles pures qui en découlent (munitions, victoire,
 * classement, filtre d'affichage du Brouillard). La fiche des Réglages et la logique de la
 * session lisent ce même fichier pour rester alignées.
 *
 * Le journal des tours reste COMPLET et identique sur tous les téléphones, quel que soit le
 * mode : la resynchronisation, la reconnexion et la vérification des coups n'en dépendent
 * pas. Le Brouillard est seulement un filtre d'affichage (voir fogLevel).
 */

import { DEFAULT_GRID_SIZE } from './geometry';
import { SPELLS } from './spells';
import { MAX_PLAYERS, PLAYER_INDICES, alivePlayersAt, eliminatedAt, type PlayerIndex } from './turns';

export type GameModeId = 'standard' | 'fog' | 'race3' | 'rain' | 'ammo';

/** Où l'on joue : plusieurs téléphones, un seul téléphone passé de main en main, contre le robot. */
export type PlayContext = 'online' | 'local' | 'bot';

/** Valeurs réglables des modes (modifiables ici : la fiche et les règles suivent). */
export const MODE_PARAMS = {
  /** Course aux 3 : nombre de pièces à couler pour gagner. */
  raceTarget: 3,
  /** Pluie de sorts : un sort offert tous les N tours du joueur. */
  rainEvery: 3,
  /** Munitions limitées : tirs laser disponibles pour toute la partie, sur une grille de 10 × 10 (voir ammoFor). */
  ammo: 15,
} as const;

/**
 * Munitions limitées : tirs pour une grille de `size` × `size`, proportionnels au côté de la
 * grille (le nombre de bords où tirer) : 9 sur 6 × 6, 15 sur 10 × 10, 21 sur 14 × 14.
 */
export function ammoFor(size: number): number {
  return Math.round((MODE_PARAMS.ammo * size) / DEFAULT_GRID_SIZE);
}

export interface GameModeDef {
  id: GameModeId;
  name: string;
  /** Une ligne, pour la liste. */
  summary: string;
  /** But du jeu. */
  goal: string;
  /** Règles exactes. */
  rules: string[];
  /** Ce que chacun voit. */
  sees: string[];
  minPlayers: number;
  maxPlayers: number;
  /** Contextes où le mode est utilisable. */
  contexts: Record<PlayContext, boolean>;
  /** Pourquoi le mode est indisponible dans un contexte (texte de la fiche). */
  unavailable: Partial<Record<PlayContext, string>>;
}

const { raceTarget, rainEvery, ammo } = MODE_PARAMS;

export const MODES: readonly GameModeDef[] = [
  {
    id: 'standard',
    name: 'Standard',
    summary: 'Le jeu de base : le dernier à flot gagne.',
    goal: 'Couler toutes les pièces des adversaires. Le dernier joueur encore à flot gagne.',
    rules: [
      'À ton tour, tu tires, tu déclares une pièce coulée ou tu lances un sort.',
      'Un joueur dont toutes les pièces sont coulées est éliminé.',
      'Aucune règle en plus de celles décrites dans l’aide.',
    ],
    sees: ['Tirs et déclarations (et leurs résultats) sont vus de tous.', 'Les sorts suivent leur propre visibilité (privé, public, secret).'],
    minPlayers: 2,
    maxPlayers: 4,
    contexts: { online: true, local: true, bot: true },
    unavailable: {},
  },
  {
    id: 'fog',
    name: 'Brouillard',
    summary: 'Tu ne vois que tes coups. Rien de ce que font les autres, même sur ta grille.',
    goal: 'Le même que Standard : être le dernier à flot. Mais on joue à moitié à l’aveugle.',
    rules: [
      'Les règles de jeu sont celles de Standard. Seul l’affichage change.',
      'Tu ne vois aucun coup ni aucun sort des autres joueurs : rien dans les marges, l’historique ou les notifications, et rien de ce qu’ils sont en train de faire.',
      'Ta grille reste affichée comme tu l’as placée (et comme tes propres sorts l’ont changée) jusqu’à la fin de la partie : aucune pièce coulée ni fissurée.',
      'Une élimination est toujours annoncée (« X est éliminé »), sinon on ne saurait plus qui viser.',
      'Un tour passé (temps écoulé) reste visible de tous : il ne révèle rien et explique pourquoi la main change.',
      'Une exception : le résultat de tes propres sorts te parvient quand même (Renvoi : tu vois le résultat du tir renvoyé ; Contre-espionnage : tu sais quel sort a été contré).',
      'Les effets qui te contraignent s’appliquent quand même (par exemple Diversion : tu dois viser le joueur désigné).',
      'Une pièce ajoutée (Renfort) ou ressuscitée chez un adversaire apparaît dans ton carnet, sans annonce.',
    ],
    sees: [
      'Tes propres tirs, déclarations et sorts, avec leurs résultats.',
      'Le résultat de tes sorts te parvient même quand il vient du coup d’un autre : avec Renvoi, tu vois le résultat du tir renvoyé ; avec Contre-espionnage, tu sais quel sort a été contré.',
      '« Mon plateau » : ta grille comme tu l’as placée (et comme tes sorts l’ont changée), sans pièce coulée ni fissurée et sans aucun coup reçu.',
      'Les éliminations (y compris la tienne).',
      'Les tours passés (temps écoulé) des autres joueurs.',
      'Rien d’autre : l’hôte relaie tout, donc une app modifiée pourrait tricher. Le jeu reste entre amis.',
    ],
    minPlayers: 2,
    maxPlayers: 4,
    contexts: { online: true, local: false, bot: false },
    unavailable: {
      local: 'Sur un seul téléphone, il n’y a rien à cacher : les deux joueurs regardent le même écran à tour de rôle. Le jeu repasse en Standard.',
      bot: 'Le robot ne montre rien de ce qu’il fait : le Brouillard n’aurait aucun effet. Le jeu repasse en Standard.',
    },
  },
  {
    id: 'race3',
    name: `Course aux ${raceTarget}`,
    summary: `Le premier qui coule ${raceTarget} pièces gagne tout de suite.`,
    goal: `Être le premier à couler ${raceTarget} pièces adverses, sur n’importe quelles grilles.`,
    rules: [
      `Chaque déclaration juste compte une pièce coulée pour son auteur. Au ${raceTarget}e, il gagne immédiatement.`,
      'Les éliminations restent possibles : le dernier joueur à flot gagne aussi s’il est seul.',
      'Une pièce ressuscitée ne retire pas de point à celui qui l’avait coulée.',
      'L’écran de fin donne le classement par pièces coulées.',
    ],
    sees: ['Comme en Standard : tout le monde voit les tirs et les déclarations.', 'Le score (pièces coulées) de chaque joueur est affiché en haut de l’écran.'],
    minPlayers: 2,
    maxPlayers: 4,
    contexts: { online: true, local: true, bot: true },
    unavailable: {},
  },
  {
    id: 'rain',
    name: 'Pluie de sorts',
    summary: `Un sort offert tous les ${rainEvery} de tes tours.`,
    goal: 'Le même que Standard : le dernier à flot gagne. Les sorts sont beaucoup plus nombreux.',
    rules: [
      `En plus des règles de gain des Réglages, chaque joueur reçoit un sort tiré au hasard tous les ${rainEvery} de ses tours.`,
      'Le sort est tiré parmi ceux que l’hôte a activés dans les Réglages (liste des sorts qui peuvent apparaître).',
      'Les sorts sont activés d’office dans cette partie, même s’ils étaient coupés dans les Réglages.',
      'Le tirage se fait sur le téléphone du joueur, comme les autres gains de sorts. Une petite alerte l’annonce, personne d’autre ne la voit.',
    ],
    sees: ['Comme en Standard. Ta réserve de sorts reste privée (le sort Espion peut en révéler le nombre).'],
    minPlayers: 2,
    maxPlayers: 4,
    contexts: { online: true, local: true, bot: true },
    unavailable: {},
  },
  {
    id: 'ammo',
    name: 'Munitions limitées',
    summary: `${ammo} tirs laser par joueur pour toute la partie (sur une grille de 10 × 10).`,
    goal: `Couler le plus de pièces avant d’être à court de munitions, ou être le dernier à flot.`,
    rules: [
      `Chaque joueur a ${ammo} tirs laser pour toute la partie sur une grille de 10 × 10. Le nombre suit la taille de la grille du jeu de pièces : ${ammoFor(6)} sur 6 × 6, ${ammoFor(12)} sur 12 × 12, ${ammoFor(14)} sur 14 × 14.`,
      'Un tir simple en coûte un ; Double tir, Salve et Rafale coûtent un tir par laser (2, 3 et 5).',
      'Les déclarations et les sorts qui ne tirent pas sont illimités.',
      'À court de munitions, tu peux seulement déclarer ou lancer des sorts qui ne tirent pas. Si tu n’as plus rien à faire, ton tour passe tout seul. Tu peux aussi passer à la main.',
      'Les tours passés ne comptent pas pour gagner un sort.',
      'Si tous les joueurs encore en jeu sont à court de munitions et passent, la partie s’arrête. Celui qui a coulé le plus de pièces gagne ; à égalité, celui à qui on en a coulé le moins ; sinon la plus petite place.',
      'Le dernier joueur à flot gagne toujours, comme en Standard.',
    ],
    sees: ['Comme en Standard.', 'Le nombre de tirs restants de chaque joueur est affiché en haut de l’écran.'],
    minPlayers: 2,
    maxPlayers: 4,
    contexts: { online: true, local: true, bot: true },
    unavailable: {},
  },
];

export const DEFAULT_MODE: GameModeId = 'standard';
export const MODE_IDS: readonly GameModeId[] = MODES.map((m) => m.id);

export function isModeId(x: unknown): x is GameModeId {
  return typeof x === 'string' && (MODE_IDS as readonly string[]).includes(x);
}

export function modeDef(id: GameModeId): GameModeDef {
  return MODES.find((m) => m.id === id) ?? MODES[0];
}

/**
 * Mode reçu ou lu d'une sauvegarde : absent = Standard (anciennes parties), valide = le
 * mode, inconnu = null (à refuser).
 */
export function parseMode(x: unknown): GameModeId | null {
  if (x === undefined || x === null) return DEFAULT_MODE;
  return isModeId(x) ? x : null;
}

/** Le mode est-il utilisable dans ce contexte, avec ce nombre de joueurs ? */
export function modeAllowed(id: GameModeId, context: PlayContext, players = 2): boolean {
  const d = modeDef(id);
  return d.contexts[context] && players >= d.minPlayers && players <= d.maxPlayers;
}

/** Mode réellement appliqué : celui demandé s'il est permis ici, sinon Standard. */
export function resolveMode(id: GameModeId, context: PlayContext, players = 2): GameModeId {
  return modeAllowed(id, context, players) ? id : DEFAULT_MODE;
}

// ---------- calculs sur le journal ----------

/** Ce que les règles de mode lisent dans un tour (compatible avec PublicTurn et TurnEntry). */
export interface ModeTurn {
  by: PlayerIndex;
  target: PlayerIndex;
  action: { kind: string; spell?: string; opt?: string; edges?: unknown[] };
  result: { kind: string; ok?: boolean; eliminated?: boolean; shield?: boolean; countered?: boolean; reflected?: boolean };
}

/**
 * Un tour passé, sous l'une ou l'autre forme : le sort secret sans effet `opt: 'pass'` (Munitions
 * limitées, plus de tirs) ou l'action `pass` (chrono écoulé, mode test). Seul prédicat à utiliser
 * pour la fin de partie, le gain de sorts, le Brouillard et l'historique.
 */
export function isPass(e: Pick<ModeTurn, 'action'>): boolean {
  return e.action.kind === 'pass' || (e.action.kind === 'spell' && e.action.spell === 'self' && e.action.opt === 'pass');
}

/** Nombre de lasers tirés par une action (0 si ce n'est pas un tir). */
export function lasersIn(a: ModeTurn['action']): number {
  if (a.kind === 'shot') return 1;
  if (a.kind === 'spell' && Array.isArray(a.edges)) return a.edges.length;
  return 0;
}

/** Lasers coûtés par un sort (d'après sa définition), pour savoir s'il reste assez de munitions. */
export function laserCostOfSpell(id: string): number {
  const d = SPELLS.find((s) => s.id === id);
  if (!d) return 0;
  if (d.param === 'edge2') return 2;
  if (d.param === 'edge1') return 1; // Laser perçant, Télémètre : un laser
  if (d.param === 'run') return d.count ?? 3;
  return 0;
}

export function ammoUsed(log: readonly ModeTurn[], p: PlayerIndex): number {
  let n = 0;
  for (const e of log) if (e.by === p) n += lasersIn(e.action);
  return n;
}

/** Tirs restants de `p` sur une grille de `size` (absent = 10 : seulement pour les tests et la fiche). */
export function ammoLeft(log: readonly ModeTurn[], p: PlayerIndex, size: number = DEFAULT_GRID_SIZE): number {
  return Math.max(0, ammoFor(size) - ammoUsed(log, p));
}

/** Pièces coulées PAR `p` (déclarations justes), sur n'importe quelle grille. Un bouclier brisé (pièce blindée touchée) ne compte pas. */
export function sunkBy(log: readonly ModeTurn[], p: PlayerIndex): number {
  let n = 0;
  for (const e of log) if (e.by === p && e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.ok && !e.result.shield) n++;
  return n;
}

/** Pièces de `p` coulées par les autres (déclarations justes visant `p`). */
export function lostBy(log: readonly ModeTurn[], p: PlayerIndex): number {
  let n = 0;
  for (const e of log) if (e.target === p && e.by !== p && e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.ok && !e.result.shield) n++;
  return n;
}

export type EndReason = 'last' | 'race' | 'ammo';
export interface Outcome {
  over: boolean;
  winner: PlayerIndex | null;
  reason: EndReason | null;
}

/** Les munitions sont épuisées pour tout le monde : chaque joueur en jeu est à 0 et son dernier tour est un passage. */
function ammoExhausted(log: readonly ModeTurn[], alive: PlayerIndex[], size: number): boolean {
  if (alive.length < 2) return false;
  return alive.every((p) => {
    if (ammoLeft(log, p, size) > 0) return false;
    for (let i = log.length - 1; i >= 0; i--) if (log[i].by === p) return isPass(log[i]);
    return false;
  });
}

function scoreOrder(log: readonly ModeTurn[], players: PlayerIndex[]): PlayerIndex[] {
  return [...players].sort((a, b) => sunkBy(log, b) - sunkBy(log, a) || lostBy(log, a) - lostBy(log, b) || a - b);
}

/** La partie est-elle finie, et qui gagne ? (le dernier à flot gagne dans tous les modes) `size` : côté de la grille (munitions). */
export function outcomeOf(mode: GameModeId, log: readonly ModeTurn[], players: number, size: number = DEFAULT_GRID_SIZE): Outcome {
  if (mode === 'race3') {
    const score = [0, 0, 0, 0];
    for (const e of log) {
      if (e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.ok && !e.result.shield && e.by < MAX_PLAYERS) {
        score[e.by]++;
        if (score[e.by] >= MODE_PARAMS.raceTarget) return { over: true, winner: e.by, reason: 'race' };
      }
    }
  }
  const alive = alivePlayersAt(log as never, log.length, players);
  if (alive.length === 1) return { over: true, winner: alive[0], reason: 'last' };
  if (mode === 'ammo' && ammoExhausted(log, alive, size)) return { over: true, winner: scoreOrder(log, alive)[0], reason: 'ammo' };
  return { over: false, winner: null, reason: null };
}

/** Classement final ou provisoire (le gagnant en premier si la partie est finie). */
export function rankingOf(mode: GameModeId, log: readonly ModeTurn[], players: number, size: number = DEFAULT_GRID_SIZE): PlayerIndex[] {
  const all = PLAYER_INDICES.filter((i) => i < players);
  const out = outcomeOf(mode, log, players, size);
  const byElimination = () => {
    const key = (i: PlayerIndex) => eliminatedAt(log as never, i) ?? Infinity;
    return [...all].sort((a, b) => key(b) - key(a) || a - b);
  };
  if (out.reason === 'race' || out.reason === 'ammo') {
    const order = scoreOrder(log, all);
    return out.winner === null ? order : [out.winner, ...order.filter((i) => i !== out.winner)];
  }
  return byElimination();
}

// ---------- Brouillard : filtre d'affichage ----------

/**
 * Comment un tour du journal s'affiche pour `viewer` :
 *  - full : tout (ses propres coups et les tours passés) ;
 *  - elim : seulement « X est éliminé » ;
 *  - hidden : rien (aucun coup ni aucun sort des autres, publics ou non).
 */
export type FogLevel = 'full' | 'elim' | 'hidden';

/** Un tour de ce niveau figure-t-il dans la liste des tours ? */
export function isListedAt(_mode: GameModeId, level: FogLevel): boolean {
  return level !== 'hidden';
}

export function fogLevel(mode: GameModeId, e: ModeTurn, viewer: PlayerIndex): FogLevel {
  if (mode !== 'fog') return 'full';
  if (isPass(e)) return 'full'; // un tour passé ne révèle rien et explique pourquoi la main change
  if (e.by === viewer) return 'full';
  if (e.target === viewer && e.result.countered === true) return 'full'; // Contre-espionnage : l'avertissement du sort contré me parvient quand même
  if (e.target === viewer && e.result.reflected === true) return 'full'; // Renvoi : le lanceur voit le résultat de son propre sort
  if (e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.ok && e.result.eliminated) return 'elim';
  return 'hidden';
}
