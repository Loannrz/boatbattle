/**
 * Messages échangés entre les appareils (2 à 4 joueurs), et leur validation.
 *
 * Confidentialité : le placement d'un joueur ne quitte JAMAIS son appareil.
 * Seuls transitent : le jeu de pièces de la partie (choisi par l'hôte), les actions
 * (tir, déclaration, sort) et leurs résultats publics (bord de sortie, couleurs, coulée
 * oui/non, élimination). Un sort « privé » n'est détaillé qu'au lanceur et à la cible :
 * les autres reçoivent une version masquée (`spell: 'hidden'`).
 *
 * Topologie : chaque invité est relié à l'hôte, qui relaie (voir net/hub.ts). Les
 * messages ci-dessous sont la charge utile ; le hub ajoute l'expéditeur.
 *
 * Tout message reçu est considéré comme non fiable : forme vérifiée champ par champ,
 * clés de dictionnaires vérifiées avec hasOwn (refus de "__proto__", "constructor"…).
 *
 * Taille de grille : chaque position (case, bord, ligne, distance) est vérifiée contre le côté
 * de la grille de la partie (`size`, lu dans le jeu de pièces). La session passe toujours sa
 * taille ; la valeur par défaut DEFAULT_GRID_SIZE ne sert qu'aux anciens journaux et aux tests.
 */

import { COLORS, COLOR_IDS } from '../config/pieces';
import { RULES } from '../config/rules';
import { catalogFits } from '../engine/board';
import { CORNERS, DEFAULT_GRID_SIZE, isValidEdge, sameEdge, type Edge, type Part } from '../engine/geometry';
import { oppositeEdge } from '../engine/laser';
import { LIMITS, gridSizeOf, hasOwn, hashString, pieceSetErrors, type PieceSet } from '../engine/pieces';
import { DIAGS, HALVES, SPELL_IDS, sanitizeSpellConfig, spellDef, type SpellConfig } from '../engine/spells';
import type { Claim } from '../engine/claim';
import { MAX_PLAYERS, type PlayerIndex } from '../engine/turns';
import { TURN_LIMITS, sanitizeTurnLimit } from './turnClock';
import { MODES, MODE_PARAMS, parseMode, type GameModeId } from '../engine/modes';
import { isEmoteId } from './emotes';
import { MAX_PUBLIC_JSON, parsePublicProfile } from './profile';
import { cleanHandicap, handicapError, isHandicapShape, type Handicap } from './handicap';

export type { PlayerIndex };

/**
 * 6 : taille de grille réglable (champ `gridSize` du jeu de pièces, positions validées selon la taille).
 * 7 : Renvoi (résultat public `reflected: true` d'un tir, message privé `reflect` du tireur au lanceur).
 * 8 : revanche avec désavantage (champ `hc` des messages `newgame` et `sync` de l'hôte).
 * 9 : profils publics échangés dans le salon (message `profile`, pour l'écran de combat au lancement).
 * 10 : parties publiées en ligne (message `room` de l'hôte : places, nom, compte à rebours ; clé de reprise `rk` dans l'accueil du hub, message de hub `bye`).
 * 11 : sorts Miroirs, Ricochets (champ `edge` de l'action), Laser perçant, Télémètre (champ `len` d'un résultat de laser), Miroir truqué, Écho.
 * 12 : modes Blitz, Chasse aux points, Amiral (champ `admiral` du résultat d'une déclaration), Équipes 2 contre 2.
 */
export const PROTOCOL_VERSION = 12;

/** Tempête : nombre maximum de pièces déplacées (dans l'empreinte : changer la valeur change les règles). */
export const SHUFFLE_MAX = 3;

/**
 * Empreinte de version : protocole + règles + palette + version du moteur + ids de sorts + modes et leurs
 * paramètres + durées de chrono + SHUFFLE_MAX.
 * Deux téléphones dont l'empreinte diffère ne peuvent pas jouer ensemble.
 * (Le jeu de pièces a sa propre empreinte, comparée lors de l'acceptation.)
 */
export const ENGINE_VERSION = 6;
export function appFingerprint(): string {
  return hashString(JSON.stringify({ p: PROTOCOL_VERSION, e: ENGINE_VERSION, rules: RULES, colors: COLORS, players: MAX_PLAYERS, spells: SPELL_IDS, modes: MODES.map((m) => m.id), modeParams: MODE_PARAMS, turnLimits: TURN_LIMITS, shuffleMax: SHUFFLE_MAX }));
}

/**
 * Sort lancé. `spell: 'self'` = sort secret qui n'agit que sur le plateau du lanceur.
 * `spell: 'hidden'` = sort privé masqué (version reçue par les joueurs non concernés).
 */
export interface SpellAction {
  kind: 'spell';
  spell: string;
  r?: number;
  c?: number;
  axis?: 'row' | 'col';
  index?: number;
  edges?: Edge[];
  /** Ricochets : bord sondé (ce n'est pas un tir : jamais dans `edges`, aucune munition). */
  edge?: Edge;
  color?: string;
  shape?: string;
  /** Résurrection : cases de la pièce qui revient en jeu. */
  cells?: Part[];
  opt?: string;
  /** Relais, Diversion : joueur désigné. */
  who?: PlayerIndex;
  /** Tempête : nombre de pièces déplacées (les autres ne savent pas lesquelles). */
  count?: number;
}

export interface SpellResult {
  kind: 'spell';
  spell: string;
  occ?: boolean;
  count?: number;
  colors?: string[];
  r?: number;
  c?: number;
  /** Loupe : état de chaque case du bloc. */
  cells?: { r: number; c: number; color: string | null }[];
  /** Histogramme : cases occupées par ligne (ou colonne). */
  counts?: number[];
  /** Double tir, Salve, Rafale, Laser perçant, Télémètre : un résultat par laser (`len` : Télémètre seulement). */
  shots?: { exit: Edge; colors: string[]; ghosts?: number; len?: number }[];
  /** Renfort : pièce ajoutée (null = refusée, sans effet). */
  piece?: { id: string; shape: string; color: string } | null;
  /** Vol de sort, Sabotage : sort pris ou détruit (null = réserve vide). */
  got?: string | null;
  /** Mouchard : dernier sort secret lancé par le joueur visé (`n` = numéro du tour, à partir de 0 ; `spell: 'unknown'` si la cible a perdu son nom), ou null s'il n'en a lancé aucun. Obligatoire pour ce sort. */
  last?: { spell: string; n: number } | null;
  /** Contre-espionnage de la cible : le sort privé n'a rien donné (aucun autre champ de résultat). Jamais pour un tir ni un sort public. */
  countered?: true;
  /** Renvoi (Double tir, Salve, Rafale) : tirs renvoyés sur la grille du tireur, sans `shots` publics. */
  reflected?: true;
}

/** Ce que fait un joueur en ce moment (information éphémère, jamais sauvegardée). */
export type Activity = 'shoot' | 'aim' | 'notes' | 'spells' | 'spell-pick' | 'board';
export const ACTIVITIES: readonly string[] = ['shoot', 'aim', 'notes', 'spells', 'spell-pick', 'board'];

/**
 * `pass` : tour passé parce que le chrono du joueur actif est arrivé à zéro (réglage de
 * l'hôte). Aucune action sur une grille : cible = auteur, calculé et envoyé par l'auteur seul.
 */
export type Action =
  /** `front: true` : Tir de face (sort `front` lancé juste avant par le même joueur, voir frontArmedAt). */
  | { kind: 'shot'; edge: Edge; front?: true }
  | { kind: 'claim'; claim: Claim } | SpellAction | { kind: 'pass' };

/**
 * Résultat d'un laser : bord de sortie, couleurs touchées, fantômes traversés.
 * `front` (seulement pour un Tir de face) : première pièce rencontrée, par sa couleur et sa distance en
 * cases depuis le bord d'entrée (1 = première case), ou null = rien touché. Alors `colors` est vide ;
 * `exit` n'est pas annoncé quand une pièce est touchée (il vaut le bord d'entrée) et vaut le bord
 * opposé quand rien n'est touché.
 */
export interface ShotOutcome {
  exit: Edge;
  colors: string[];
  ghosts?: number;
  front?: { color: string; dist: number } | null;
  /** Télémètre seulement : longueur du trajet en cases traversées (voir pathLength). */
  len?: number;
}

export type Result =
  | ({ kind: 'shot'; reflected?: undefined } & ShotOutcome)
  /** Renvoi : le tir n'a pas traversé la grille visée, il est rejoué sur celle du tireur. Aucun résultat public. */
  | { kind: 'shot'; reflected: true; exit?: undefined; colors?: undefined; ghosts?: undefined; front?: undefined }
  /**
   * `shield` : pièce blindée touchée pour la première fois (juste, mais pas coulée).
   * `admiral` (mode Amiral) : la pièce coulée était le vaisseau amiral de la cible, qui est éliminée (`eliminated` aussi).
   */
  | { kind: 'claim'; ok: boolean; eliminated?: boolean; shield?: boolean; admiral?: true }
  | { kind: 'pass' }
  | SpellResult;

/** Partie publique d'un tour (ce que les joueurs concernés connaissent). */
export interface PublicTurn {
  n: number;
  by: PlayerIndex;
  /** Joueur visé ; le lanceur lui-même pour un sort secret ou un sort sur sa grille / l'ordre. */
  target: PlayerIndex;
  action: Action;
  result: Result;
}

export interface PendingAction {
  n: number;
  target: PlayerIndex;
  action: Action;
}

export interface SyncMessage {
  t: 'sync';
  v: number;
  fp: string;
  gameId: string;
  me: PlayerIndex;
  name: string;
  ready: boolean;
  firstPlayer: PlayerIndex | null;
  /** Tours que le destinataire n'a pas encore (d'après son dernier sync), déjà masqués pour lui. */
  log: PublicTurn[];
  /** Longueur totale du journal de l'expéditeur. */
  logLen?: number;
  pending: PendingAction | null;
  /** Jeu de pièces de la partie (envoyé par l'hôte). */
  set: PieceSet | null;
  /** Empreinte du jeu que l'expéditeur a accepté / utilise (null = aucun). */
  setHash: string | null;
  /** Demande à l'autre de renvoyer son propre sync. */
  ask?: boolean;
  /** Réglages des sorts de la partie (envoyés par l'hôte). */
  cfg?: SpellConfig | null;
  /** Mode de jeu de la partie (envoyé par l'hôte ; absent = Standard). */
  mode?: GameModeId;
  /** Chrono par tour en secondes, 0 = désactivé (envoyé par l'hôte, avec les réglages des sorts). */
  limit?: number;
  /** Hôte : noms des joueurs (l'indice est la place dans la partie). */
  players?: string[] | null;
  /** Hôte : la partie a été lancée (le salon est fermé). */
  launched?: boolean;
  /** Hôte : désavantage de la partie (revanche avec désavantage), null = aucun ; absent = non précisé (invité, paquet intermédiaire). */
  hc?: Handicap | null;
}

export type Message =
  | SyncMessage
  | { t: 'ready' }
  | { t: 'activity'; a: Activity }
  | { t: 'start'; firstPlayer: PlayerIndex }
  | { t: 'action'; n: number; target: PlayerIndex; action: Action }
  | { t: 'turn'; turn: PublicTurn }
  | { t: 'newgame'; gameId: string; set: PieceSet | null; cfg?: SpellConfig | null; mode?: GameModeId; limit?: number; lobby?: boolean; hc?: Handicap | null }
  | { t: 'set-accept'; hash: string }
  | { t: 'set-refuse'; hash: string }
  /** Hôte : liste des joueurs du salon (noms) et état du lancement. */
  | { t: 'roster'; players: string[]; launched: boolean }
  /** Hôte : qui est connecté en ce moment. */
  | { t: 'presence'; online: boolean[] }
  /**
   * Hôte, partie publiée en ligne : nombre de joueurs au total (2 à 4), nom de la partie, publique ou privée,
   * et compte à rebours du lancement (`cd` : millisecondes restantes, null = aucun). Affichage seulement :
   * c'est toujours `roster.launched` qui lance la partie.
   */
  | { t: 'room'; seats: number; name: string; pub: boolean; cd: number | null }
  /** Joueur actif : son chrono est en pause (coup envoyé en attente du résultat) ou repart. Affichage seulement. */
  | { t: 'pause'; n: number; on: boolean }
  /** Réaction émoji (éphémère, hors journal) : index dans EMOTES, jamais du texte. Relayée par l'hôte. */
  | { t: 'emote'; id: number }
  /** Hôte, dans le salon : nouvelle place d'un invité. */
  | { t: 'assign'; you: PlayerIndex }
  /**
   * Profil public (carte de combat), jamais dans le journal. Un invité l'envoie à l'hôte ; l'hôte le valide et
   * le renvoie aux autres avec `who` (la place de son auteur) ; l'hôte envoie aussi le sien (sans `who`).
   * `p` : profil sérialisé (serializePublicProfile, 1500 caractères au plus) ; null = absent ou invalide (profil par défaut chez le destinataire).
   */
  | { t: 'profile'; who?: PlayerIndex; p: string | null }
  /**
   * Renvoi : résultat privé du tir renvoyé du tour `n`, calculé par le tireur sur SA grille et envoyé au
   * seul lanceur du Renvoi (la cible du tour). Un résultat par laser, dans l'ordre des bords tirés.
   */
  | { t: 'reflect'; n: number; shots: ShotOutcome[] };

export const MAX_TURNS = 5000;
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
export const isPlayer = (x: unknown): x is PlayerIndex => Number.isInteger(x) && (x as number) >= 0 && (x as number) < MAX_PLAYERS;
const isShortText = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;
const isHash = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x);
const isColor = (x: unknown): x is string => typeof x === 'string' && hasOwn(COLORS, x);
const cleanName = (x: unknown) => (typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, 40) : '');

export function isValidPart(p: unknown, size: number = DEFAULT_GRID_SIZE): p is Part {
  return isObj(p) && isInt(p.r, 0, size - 1) && isInt(p.c, 0, size - 1) && (p.corner === undefined || CORNERS.includes(p.corner as never));
}

export function isValidClaim(c: unknown, size: number = DEFAULT_GRID_SIZE): c is Claim {
  return (
    isObj(c) &&
    isColor(c.color) &&
    isShortText(c.shape, LIMITS.maxId) &&
    Array.isArray(c.cells) &&
    c.cells.length > 0 &&
    c.cells.length <= LIMITS.maxShapeParts &&
    c.cells.every((p) => isValidPart(p, size))
  );
}

export function isValidSpellAction(a: Record<string, unknown>, size: number = DEFAULT_GRID_SIZE): boolean {
  if (typeof a.spell !== 'string') return false;
  if (a.spell === 'self' || a.spell === 'hidden') return true;
  const def = spellDef(a.spell);
  if (!def || def.target === 'self') return false;
  // `edge` (bord sondé) n'appartient qu'aux sorts à paramètre « edge » ; jamais avec `edges` (qui coûte des munitions)
  if (a.edge !== undefined && def.param !== 'edge') return false;
  switch (def.param) {
    case 'none':
      return a.spell !== 'shuffle' || a.count === undefined || isInt(a.count, 1, SHUFFLE_MAX);
    case 'cell':
      return isInt(a.r, 0, size - 1) && isInt(a.c, 0, size - 1);
    case 'line':
      return (a.axis === 'row' || a.axis === 'col') && isInt(a.index, 0, size - 1);
    case 'edge2':
      return Array.isArray(a.edges) && a.edges.length === 2 && a.edges.every((e) => isValidEdge(e, size));
    case 'edge1':
      return Array.isArray(a.edges) && a.edges.length === 1 && isValidEdge(a.edges[0], size);
    case 'edge':
      return a.edges === undefined && isValidEdge(a.edge, size);
    case 'run': {
      if (!Array.isArray(a.edges) || a.edges.length !== (def.count ?? 3) || !a.edges.every((e) => isValidEdge(e, size))) return false;
      const edges = a.edges as Edge[];
      return edges.every((e, i) => e.side === edges[0].side && e.index === edges[0].index + i);
    }
    case 'revived':
      return isShortText(a.shape, LIMITS.maxId) && isColor(a.color) && Array.isArray(a.cells) && a.cells.length > 0 && a.cells.length <= LIMITS.maxShapeParts && a.cells.every((p) => isValidPart(p, size));
    case 'axis':
      return a.opt === 'row' || a.opt === 'col';
    case 'piece':
      return isShortText(a.shape, LIMITS.maxId) && isColor(a.color);
    case 'color':
      return isColor(a.color);
    case 'half':
      return typeof a.opt === 'string' && HALVES.includes(a.opt);
    case 'diag':
      return typeof a.opt === 'string' && DIAGS.includes(a.opt);
    case 'player':
      return isPlayer(a.who);
  }
}

export function isValidAction(a: unknown, size: number = DEFAULT_GRID_SIZE): a is Action {
  if (!isObj(a)) return false;
  if (a.kind === 'shot') return isValidEdge(a.edge, size) && (a.front === undefined || a.front === true);
  if (a.kind === 'claim') return isValidClaim(a.claim, size);
  if (a.kind === 'spell') return isValidSpellAction(a, size);
  if (a.kind === 'pass') return true;
  return false;
}

/** Nombre de fantômes traversés par un tir (absent = aucun). */
const isGhostCount = (x: unknown) => x === undefined || isInt(x, 0, LIMITS.maxPieces);

/** Sorts de tir que Renvoi peut renvoyer (en plus du tir simple et du Tir de face). */
export const REFLECTABLE_SPELLS: readonly string[] = ['double', 'salve', 'rafale', 'pierce', 'range'];

/** Longueur maximale d'un trajet de laser (Télémètre) : chaque case est traversée au plus une fois par direction. */
export const maxPathLength = (size: number) => 4 * size * size;
const isPathLength = (x: unknown, size: number) => x === undefined || isInt(x, 0, maxPathLength(size));

/** Action que Renvoi peut renvoyer : tir simple, Tir de face, Double tir, Salve, Rafale. */
export function isReflectableAction(a: { kind: string; spell?: string }): boolean {
  return a.kind === 'shot' || (a.kind === 'spell' && typeof a.spell === 'string' && REFLECTABLE_SPELLS.includes(a.spell));
}

/** Résultat public d'un tir renvoyé (Renvoi). */
export function isReflected(r: { kind: string; reflected?: unknown }): boolean {
  return (r.kind === 'shot' || r.kind === 'spell') && r.reflected === true;
}

/**
 * Résultat d'un laser (tir simple, Tir de face, ou un laser d'un tir multiple) : bord dans la grille,
 * couleurs de la palette, fantômes, et pour un Tir de face couleur + distance (colors alors vide).
 */
export function isValidShotOutcome(x: unknown, size: number = DEFAULT_GRID_SIZE): x is ShotOutcome {
  if (!(isObj(x) && isValidEdge(x.exit, size) && Array.isArray(x.colors) && x.colors.length <= 100 && x.colors.every(isColor) && isGhostCount(x.ghosts) && isPathLength(x.len, size))) return false;
  if (x.front === undefined) return true;
  if (x.colors.length > 0 || x.len !== undefined) return false; // un Tir de face n'annonce jamais la liste des couleurs touchées, ni de longueur
  return x.front === null || (isObj(x.front) && isColor(x.front.color) && isInt(x.front.dist, 1, size));
}

const isSpellId = (x: unknown): x is string => typeof x === 'string' && (x === 'self' || x === 'hidden' || SPELL_IDS.includes(x));

/** Sort secret (« self ») connu : seuls ceux-là peuvent être révélés par le Mouchard. */
const isSecretSpellId = (x: string): boolean => {
  const d = spellDef(x);
  return !!d && d.target === 'self' && d.visibility === 'secret';
};

/**
 * Résultats des sorts Miroirs, Ricochets, Laser perçant, Télémètre et Écho : champs obligatoires,
 * bornes, et aucun champ en trop (tout ce qui arrive du réseau est vérifié strictement).
 */
function isNewSpellResult(r: Record<string, unknown>, size: number): boolean {
  const only = (keys: string[]) => Object.keys(r).every((k) => k === 'kind' || k === 'spell' || keys.includes(k));
  switch (r.spell) {
    case 'mirrors': // au plus une demi-case par case de la ligne
      return r.countered === true ? only(['countered']) : only(['count']) && isInt(r.count, 0, size);
    case 'bounce':
      return r.countered === true ? only(['countered']) : only(['count']) && isInt(r.count, 0, maxPathLength(size));
    case 'pierce':
    case 'range': {
      if (r.reflected === true) return only(['reflected']); // Renvoi : aucun résultat public
      if (!only(['shots']) || !Array.isArray(r.shots) || r.shots.length !== 1 || !isObj(r.shots[0])) return false;
      const colors = r.shots[0].colors;
      return r.spell !== 'pierce' || (Array.isArray(colors) && colors.length <= size); // une ligne croise au plus `size` pièces
    }
    case 'echo':
      return only([]); // le sort récupéré n'est jamais annoncé
    default:
      return true;
  }
}

function isValidSpellResult(r: Record<string, unknown>, size: number): boolean {
  if (!isSpellId(r.spell)) return false;
  if (r.occ !== undefined && typeof r.occ !== 'boolean') return false;
  if (r.count !== undefined && !isInt(r.count, 0, 1000)) return false;
  if (r.colors !== undefined && !(Array.isArray(r.colors) && r.colors.length <= 100 && r.colors.every(isColor))) return false;
  if (r.r !== undefined && !isInt(r.r, 0, size - 1)) return false;
  if (r.c !== undefined && !isInt(r.c, 0, size - 1)) return false;
  if (r.counts !== undefined && !(Array.isArray(r.counts) && r.counts.length === size && r.counts.every((n) => isInt(n, 0, size)))) return false;
  if (r.cells !== undefined) {
    if (!Array.isArray(r.cells) || r.cells.length > 4) return false;
    for (const x of r.cells) if (!(isObj(x) && isInt(x.r, 0, size - 1) && isInt(x.c, 0, size - 1) && (x.color === null || isColor(x.color)))) return false;
  }
  if (r.shots !== undefined) {
    if (!Array.isArray(r.shots) || r.shots.length > 5) return false;
    for (const s of r.shots) if (!(isObj(s) && isValidEdge(s.exit, size) && Array.isArray(s.colors) && s.colors.length <= 100 && s.colors.every(isColor) && isGhostCount(s.ghosts) && s.front === undefined)) return false;
    // Télémètre : chaque laser porte sa longueur ; aucun autre tir n'en porte
    for (const s of r.shots as Record<string, unknown>[]) if (r.spell === 'range' ? !(s.len !== undefined && isPathLength(s.len, size)) : s.len !== undefined) return false;
  }
  if (!isNewSpellResult(r, size)) return false;
  if (r.piece !== undefined && r.piece !== null) {
    const p = r.piece;
    if (!(isObj(p) && isShortText(p.id, 120) && /^x\d+\./.test(p.id) && isShortText(p.shape, LIMITS.maxId) && isColor(p.color))) return false;
  }
  if (r.got !== undefined && r.got !== null && !(typeof r.got === 'string' && SPELL_IDS.includes(r.got))) return false;
  if (r.countered !== undefined) {
    const d = spellDef(r.spell as string);
    if (r.countered !== true || !d || d.target !== 'opp' || d.visibility !== 'private') return false; // seulement un sort privé visant un adversaire
    for (const k of ['occ', 'count', 'colors', 'r', 'c', 'counts', 'cells', 'shots', 'piece', 'got', 'last']) if (r[k] !== undefined) return false; // un sort contré ne porte aucun contenu
  }
  if (r.spell === 'snitch' && r.last === undefined && r.countered !== true) return false; // le Mouchard répond toujours (null = aucun sort secret)
  if (r.last !== undefined) {
    if (r.spell !== 'snitch') return false; // seul le Mouchard porte ce champ
    if (r.last !== null && !(isObj(r.last) && typeof r.last.spell === 'string' && (r.last.spell === 'unknown' || isSecretSpellId(r.last.spell)) && isInt(r.last.n, 0, MAX_TURNS))) return false;
  }
  // Renvoi : seulement un tir multiple, et sans aucun résultat public
  if (r.reflected !== undefined && !(r.reflected === true && REFLECTABLE_SPELLS.includes(r.spell) && r.shots === undefined)) return false;
  return true;
}

export function isValidResult(r: unknown, size: number = DEFAULT_GRID_SIZE): r is Result {
  if (!isObj(r)) return false;
  if (r.kind !== 'spell' && r.countered !== undefined) return false; // `countered` : sorts privés seulement
  if (r.kind === 'shot') {
    // Renvoi : aucun résultat public (ni sortie, ni couleurs, ni fantômes, ni face)
    if (r.reflected !== undefined) return r.reflected === true && Object.keys(r).every((k) => k === 'kind' || k === 'reflected');
    return r.len === undefined && isValidShotOutcome(r, size); // un tir simple n'annonce jamais de longueur (Télémètre seulement)
  }
  if (r.kind === 'claim') {
    if (typeof r.ok !== 'boolean' || (r.eliminated !== undefined && typeof r.eliminated !== 'boolean') || (r.shield !== undefined && typeof r.shield !== 'boolean')) return false;
    if (r.shield === true && (r.ok !== true || r.eliminated === true)) return false; // un bouclier touché est juste, mais ne coule (n'élimine) rien
    // Amiral coulé : seulement une déclaration juste qui coule (pas un bouclier) et qui élimine. Le mode est vérifié par la session.
    if (r.admiral !== undefined && !(r.admiral === true && r.ok === true && r.eliminated === true && r.shield !== true)) return false;
    return Object.keys(r).every((k) => k === 'kind' || k === 'ok' || k === 'eliminated' || k === 'shield' || k === 'admiral');
  }
  if (r.kind === 'spell') return isValidSpellResult(r, size);
  if (r.kind === 'pass') return true;
  return false;
}

/** Jeu de pièces reçu : forme, limites, taille de grille et faisabilité sur sa grille. */
export function isValidPieceSet(set: unknown): set is PieceSet {
  return pieceSetErrors(set, COLOR_IDS, (c) => catalogFits(c)).length === 0;
}

export function isValidTurn(e: unknown, size: number = DEFAULT_GRID_SIZE): e is PublicTurn {
  if (!(isObj(e) && isInt(e.n, 0, MAX_TURNS) && isPlayer(e.by) && isPlayer(e.target) && isValidAction(e.action, size) && isValidResult(e.result, size))) return false;
  const a = e.action as Action;
  const r = e.result as Result;
  if (a.kind !== r.kind) return false;
  if (a.kind === 'spell' && r.kind === 'spell' && a.spell !== r.spell) return false;
  if (r.kind === 'spell' && r.last && r.last.n >= e.n) return false; // le sort révélé a été lancé avant ce tour
  if (a.kind === 'shot' && r.kind === 'shot' && !r.reflected && (a.front === true) !== (r.front !== undefined)) return false; // résultat de face seulement pour un tir de face
  if (isReflected(r) && !isReflectableAction(a)) return false; // Renvoi : seulement un tir
  // Laser perçant : il traverse tout droit, donc ressort toujours par le bord d'en face
  if (a.kind === 'spell' && a.spell === 'pierce' && r.kind === 'spell' && r.shots && a.edges && !sameEdge(r.shots[0].exit, oppositeEdge(a.edges[0]))) return false;
  return true;
}

/**
 * Champ `hc` (désavantage) : absent, null, ou bien formé (joueur valide, ids sans doublon). Si le
 * message apporte son jeu de pièces, les ids doivent en être et il doit rester au moins une pièce.
 */
function isHandicapField(hc: unknown, set: unknown): boolean {
  if (hc === undefined || hc === null) return true;
  if (!isHandicapShape(hc)) return false;
  if (set === null || set === undefined) return true;
  return handicapError(hc, set as PieceSet, MAX_PLAYERS) === null;
}
const handicapField = (hc: unknown): Handicap | null | undefined => (hc === undefined ? undefined : hc === null ? null : cleanHandicap(hc as Handicap));

const isPending = (p: unknown, size: number): p is PendingAction => isObj(p) && isInt(p.n, 0, MAX_TURNS) && isPlayer(p.target) && isValidAction(p.action, size) && p.action.kind !== 'pass';

/**
 * Vérifie la forme d'un message reçu. Retourne null s'il est invalide.
 * `size` : côté de la grille de la partie en cours chez le destinataire. Un `sync` qui apporte
 * son jeu de pièces est vérifié avec la taille de ce jeu.
 */
export function parseMessage(raw: unknown, size: number = DEFAULT_GRID_SIZE): Message | null {
  let m: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > 200_000) return null;
    try {
      m = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!isObj(m)) return null;
  switch (m.t) {
    case 'ready':
      return { t: 'ready' };
    case 'activity':
      return typeof m.a === 'string' && ACTIVITIES.includes(m.a) ? { t: 'activity', a: m.a as Activity } : null;
    case 'start':
      return isPlayer(m.firstPlayer) ? { t: 'start', firstPlayer: m.firstPlayer } : null;
    case 'newgame':
      if (!isShortText(m.gameId, 64)) return null;
      if (m.set !== null && m.set !== undefined && !isValidPieceSet(m.set)) return null;
      if (m.cfg !== undefined && m.cfg !== null && !sanitizeSpellConfig(m.cfg)) return null;
      if (m.limit !== undefined && !TURN_LIMITS.includes(m.limit as number)) return null;
      if (parseMode(m.mode) === null) return null; // mode de jeu inconnu : refus
      if (!isHandicapField(m.hc, m.set)) return null; // désavantage mal formé : refus (le joueur et le jeu sont revérifiés par la session)
      return { t: 'newgame', gameId: m.gameId, set: (m.set as PieceSet) ?? null, cfg: sanitizeSpellConfig(m.cfg), mode: parseMode(m.mode) ?? undefined, limit: sanitizeTurnLimit(m.limit), lobby: m.lobby === true, hc: handicapField(m.hc) };
    case 'set-accept':
    case 'set-refuse':
      return isHash(m.hash) ? { t: m.t, hash: m.hash } : null;
    case 'action':
      return isInt(m.n, 0, MAX_TURNS) && isPlayer(m.target) && isValidAction(m.action, size) && m.action.kind !== 'pass' ? { t: 'action', n: m.n, target: m.target, action: m.action } : null;
    case 'turn':
      return isValidTurn(m.turn, size) ? { t: 'turn', turn: m.turn } : null;
    case 'roster':
      if (!Array.isArray(m.players) || m.players.length > MAX_PLAYERS || typeof m.launched !== 'boolean') return null;
      return { t: 'roster', players: m.players.map(cleanName), launched: m.launched };
    case 'presence':
      if (!Array.isArray(m.online) || m.online.length > MAX_PLAYERS || !m.online.every((x) => typeof x === 'boolean')) return null;
      return { t: 'presence', online: m.online as boolean[] };
    case 'room':
      if (!isInt(m.seats, 2, MAX_PLAYERS) || typeof m.name !== 'string' || m.name.length > 100 || typeof m.pub !== 'boolean' || !(m.cd === null || isInt(m.cd, 0, 10_000))) return null;
      return { t: 'room', seats: m.seats, name: cleanName(m.name), pub: m.pub, cd: m.cd };
    case 'pause':
      return isInt(m.n, 0, MAX_TURNS) && typeof m.on === 'boolean' ? { t: 'pause', n: m.n, on: m.on } : null;
    case 'emote':
      return isEmoteId(m.id) ? { t: 'emote', id: m.id } : null;
    case 'assign':
      return isPlayer(m.you) ? { t: 'assign', you: m.you } : null;
    case 'profile': {
      // Un profil absent, trop long ou invalide n'est jamais une erreur : le message passe avec `profile: null` (profil par défaut).
      if (m.who !== undefined && !isPlayer(m.who)) return null;
      if (m.p !== null && typeof m.p !== 'string') return null;
      const ok = typeof m.p === 'string' && m.p.length <= MAX_PUBLIC_JSON && parsePublicProfile(m.p) !== null;
      return { t: 'profile', who: m.who as PlayerIndex | undefined, p: ok ? (m.p as string) : null };
    }
    case 'reflect':
      // Forme seulement (bords, couleurs, distances dans la grille) : le nombre de lasers et le tour sont vérifiés par la session.
      if (!isInt(m.n, 0, MAX_TURNS) || !Array.isArray(m.shots) || m.shots.length < 1 || m.shots.length > 5 || !m.shots.every((x) => isValidShotOutcome(x, size))) return null;
      return { t: 'reflect', n: m.n, shots: m.shots as ShotOutcome[] };
    case 'sync': {
      if (!isInt(m.v, 0, 1000) || typeof m.fp !== 'string' || m.fp.length > 64) return null;
      if (typeof m.gameId !== 'string' || m.gameId.length > 64 || !isPlayer(m.me)) return null;
      if (typeof m.ready !== 'boolean' || !(m.firstPlayer === null || isPlayer(m.firstPlayer))) return null;
      if (m.set !== null && !isValidPieceSet(m.set)) return null;
      // Le journal se lit à la taille du jeu qu'apporte le message (l'hôte), sinon à celle de ma partie.
      const sz = m.set ? gridSizeOf(m.set as PieceSet) : size;
      if (!Array.isArray(m.log) || m.log.length > MAX_TURNS || !m.log.every((e) => isValidTurn(e, sz))) return null;
      if (m.logLen !== undefined && !isInt(m.logLen, 0, MAX_TURNS)) return null;
      if (m.pending !== null && !isPending(m.pending, sz)) return null;
      if (m.setHash !== null && !isHash(m.setHash)) return null;
      if (m.cfg !== undefined && m.cfg !== null && !sanitizeSpellConfig(m.cfg)) return null;
      if (m.players !== undefined && m.players !== null && !(Array.isArray(m.players) && m.players.length >= 1 && m.players.length <= MAX_PLAYERS)) return null;
      if (m.launched !== undefined && typeof m.launched !== 'boolean') return null;
      if (m.limit !== undefined && !TURN_LIMITS.includes(m.limit as number)) return null;
      if (parseMode(m.mode) === null) return null; // mode de jeu inconnu : refus
      if (!isHandicapField(m.hc, m.set)) return null;
      return {
        t: 'sync',
        v: m.v,
        fp: m.fp,
        gameId: m.gameId,
        me: m.me,
        name: cleanName(m.name),
        ready: m.ready,
        firstPlayer: m.firstPlayer as PlayerIndex | null,
        log: m.log as PublicTurn[],
        logLen: m.logLen === undefined ? undefined : (m.logLen as number),
        pending: m.pending as PendingAction | null,
        set: m.set as PieceSet | null,
        setHash: m.setHash as string | null,
        ask: m.ask === true,
        cfg: sanitizeSpellConfig(m.cfg),
        mode: parseMode(m.mode) ?? undefined,
        players: Array.isArray(m.players) ? m.players.map(cleanName) : null,
        launched: m.launched === true,
        limit: m.limit === undefined ? undefined : (m.limit as number),
        hc: handicapField(m.hc),
      };
    }
    default:
      return null;
  }
}
