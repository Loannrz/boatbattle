/**
 * Session d'UN joueur (tourne sur son appareil), dans une partie de 2 à 4 joueurs.
 *
 * - Garde le placement secret, le journal des tours, les carnets (un par adversaire), le
 *   jeu de pièces, la réserve de sorts.
 * - Calcule elle-même le résultat des actions qui visent SA grille (avec le moteur) et
 *   n'envoie que le résultat public : version complète au lanceur, version masquée aux
 *   autres pour les sorts privés.
 * - Jeu de pièces et réglages : choisis par l'hôte (joueur 0), envoyés aux invités qui les
 *   acceptent ou les refusent avant de placer leurs pièces.
 * - Salon : l'hôte accueille les invités (places 1 à 3) puis lance la partie ; les places
 *   sont alors figées.
 * - Ordre des tours, éliminations : voir engine/turns.ts.
 * - Reconnexion : chacun sauvegarde son état ; à la reconnexion on s'échange des 'sync'.
 *   Un tour récupéré n'est jamais accepté aveuglément : il doit être joué par le bon
 *   joueur sur une cible valide, et si ma grille est visée, je recalcule moi-même.
 */

import { RULES } from '../config/rules';
import { SPELL_IDS, spellsFor } from '../engine/spells';
import { isReflectableAction, isReflected, isValidAction, isValidResult, isValidSpellAction, SHUFFLE_MAX, type ShotOutcome } from './protocol';
import { MAX_PUBLIC_JSON, ProfileLimiter, parsePublicProfile, serializePublicProfile, type PublicProfile } from './profile';
import {
  MAX_PLAYERS,
  alivePlayersAt,
  keepsTurnAt,
  insuranceArmedAt,
  attackerAt,
  orderAt,
  buildGrid,
  catalogOf,
  checkClaim,
  gridSizeOf,
  pieceDef,
  blockCells,
  cellKey,
  centerCells,
  cloneSpellConfig,
  eliminatedAt,
  forcedTargetAt,
  pivotSpot,
  ringCells,
  colorsIn,
  DEFAULT_SPELL_CONFIG,
  diagCells,
  halfCells,
  lineCells,
  occupiedCells,
  placementCells,
  placementParts,
  randomPlacement,
  randomSpot,
  setHash,
  spellDef,
  traceLaser,
  traceFront,
  tracePierce,
  pathLength,
  oppositeEdge,
  sameEdge,
  mirrorCells,
  lastSpellTurnAt,
  frontArmedAt,
  validatePlacement,
  zoneCells,
  cellColor,
  ammoLeft,
  fogLevel,
  isPass,
  laserCostOfSpell,
  lasersIn,
  outcomeOf,
  rankingOf,
  parseMode,
  MODE_PARAMS,
  DEFAULT_MODE,
  isWinnerIn,
  modeAllowed,
  modeDef,
  modeForcesSpells,
  orderOptsFor,
  pointsOf,
  sameTeam,
  turnLimitFor,
  turnsLeftOf,
  type GameModeId,
  type OrderOpts,
  type FogLevel,
  type Catalog,
  type DiagName,
  type HalfName,
  type PieceDef,
  type SpellConfig,
  type Claim,
  type Edge,
  type PieceSet,
  type Placement,
} from '../engine';
import {
  PROTOCOL_VERSION,
  appFingerprint,
  isPlayer,
  parseMessage,
  type Action,
  type Activity,
  type Message,
  type PendingAction,
  type PlayerIndex,
  type PublicTurn,
  type Result,
  type SpellAction,
  type SpellResult,
  type SyncMessage,
} from './protocol';
import type { Recipient, Transport } from './transport';
import { EMOTE_RECV_MS, EMOTE_SEND_MS, EmoteLimiter, isEmoteId } from './emotes';
import { clockLeft, isClockState, sanitizeTurnLimit, type ClockState } from './turnClock';
import { cleanHandicap, drawHandicap, handicapError, nextHandicapCount, removedOf, type Handicap } from './handicap';
import { isRoomKey, isSeatKey, newSeatKey } from './lobby';
import { MAX_GAME_NAME, publicName } from './moderation';

export type Mode = 'online' | 'local' | 'bot';

/** Marques libres du carnet de notes. */
export type NoteMark = 'x' | 'o' | '?';

/** Forme supposée d'une pièce adverse, posée dans le carnet. */
export type GuessShape = Placement;

export interface Notes {
  marks: Record<string, NoteMark>;
  guesses: GuessShape[];
}

export const EMPTY_NOTES: Notes = { marks: {}, guesses: [] };

/** Tour du journal. `secret` n'existe que chez le défenseur et n'est jamais envoyé. */
export interface TurnEntry extends PublicTurn {
  secret?: {
    hits: string[];
    path: { x: number; y: number }[];
    /** Tirs multiples (Double tir, Salve, Rafale) : un trajet par tir. */
    paths?: { x: number; y: number }[][];
    sunkId?: string;
    /** Pièce blindée dont le bouclier vient d'être brisé (déclaration juste, pièce pas coulée). */
    shieldId?: string;
    /** Miroir truqué : le laser n° `i` de ce tour a annoncé une fausse sortie ; `exit` est la vraie (connue de moi seul). */
    warp?: { i: number; exit: Edge };
  };
  /**
   * Renvoi, chez le lanceur du Renvoi (cible du tour) : résultat privé du tir renvoyé sur la grille du
   * tireur, reçu de lui (un résultat par laser). Absent tant qu'il n'est pas arrivé. Jamais envoyé.
   */
  reflectIn?: ShotOutcome[];
  /**
   * Renvoi, chez le tireur : résultat de son tir renvoyé sur sa propre grille, calculé une fois et gardé
   * pour le renvoyer au lanceur (reconnexion). Jamais affiché au tireur, jamais envoyé à un autre.
   */
  reflectOut?: ShotOutcome[];
}

/** Une pièce ajoutée par Renfort est une copie : elle est blindée si la ligne du jeu qu'elle copie l'est. */
function armoredCopy(def: PieceDef, set: PieceSet): PieceDef {
  return set.entries.some((e) => e.armored === true && e.shape === def.shape && e.color === def.color) ? { ...def, armored: true } : def;
}

/** Bouclier brisé d'une pièce blindée adverse : où elle a été déclarée, et si elle a pu bouger depuis. */
export interface ShieldInfo {
  claim: Claim;
  stale: boolean;
}

/** Un joueur de la partie (l'indice dans `players` est sa place). */
export interface PlayerSlot {
  name: string;
  ready: boolean;
  /** Hôte : empreinte du jeu accepté par ce joueur. */
  setHash: string | null;
  /** Hôte : ce joueur a refusé le jeu proposé. */
  refused: boolean;
  /**
   * Jeton secret de la place (hôte : pour chaque invité ; invité : le sien). Il est donné
   * à l'arrivée et exigé à la reconnexion : personne ne peut prendre la place d'un autre.
   */
  token?: string;
  /** Hôte, partie publiée en ligne : clé SECRÈTE du canal de reprise de cette place (donnée à l'invité avec son jeton, jamais publiée). */
  rk?: string;
}

/**
 * Partie publiée en ligne (voir game/lobby.ts et net/online.ts). Absent = partie d'avant les parties
 * publiées, ou hors ligne : rien de ce qui suit ne s'applique alors.
 */
export interface RoomState {
  /** Clé du canal où la partie accueille de nouveaux joueurs (publique : elle est dans l'annonce ; privée : le code). */
  key: string;
  /** Joueurs au total, hôte compris (2 à 4), décidé par l'hôte. */
  seats: number;
  /** Nom de la partie. */
  name: string;
  /** Publique (dans la liste) ou privée (rejointe avec le code). */
  pub: boolean;
  /** Hôte : heure de publication (ms), pour l'ordre de la liste. */
  since?: number;
  /** Hôte : partie créée par le jumelage de la recherche aléatoire. */
  auto?: boolean;
  /** Invité : clé secrète du canal de reprise de ma place, reçue de l'hôte. */
  seat?: string;
  /**
   * Invité : ce que la fiche montrait quand j'ai rejoint. Rejoindre vaut acceptation de CE jeu avec CES
   * réglages : si l'hôte envoie autre chose, l'écran « accepter / refuser » revient.
   */
  expect?: { set: string; mode: GameModeId; limit: number; spells: boolean } | null;
}

/** Relit une partie publiée sauvegardée ; null si elle est abîmée. */
export function cleanRoom(raw: unknown): RoomState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!isRoomKey(r.key) || !Number.isInteger(r.seats) || (r.seats as number) < 2 || (r.seats as number) > MAX_PLAYERS || typeof r.name !== 'string' || typeof r.pub !== 'boolean') return null;
  const room: RoomState = { key: r.key, seats: r.seats as number, name: r.name.slice(0, MAX_GAME_NAME), pub: r.pub };
  if (typeof r.since === 'number' && Number.isFinite(r.since)) room.since = r.since;
  if (r.auto === true) room.auto = true;
  if (isSeatKey(r.seat)) room.seat = r.seat;
  const x = r.expect as Record<string, unknown> | null | undefined;
  if (x && typeof x === 'object' && typeof x.set === 'string' && parseMode(x.mode) !== null && typeof x.limit === 'number' && typeof x.spells === 'boolean') {
    room.expect = { set: x.set, mode: parseMode(x.mode)!, limit: sanitizeTurnLimit(x.limit), spells: x.spells };
  }
  return room;
}

export interface PlayerState {
  v: 3;
  gameId: string;
  mode: Mode;
  me: PlayerIndex;
  myName: string;
  /** Joueurs de la partie (2 à 4). L'hôte fait autorité sur cette liste. */
  players: PlayerSlot[];
  /** La partie est lancée (salon fermé, places figées). */
  launched: boolean;
  /** Jeu de la partie (pour l'invité : seulement après acceptation). */
  pieceSet: PieceSet | null;
  /** Invité : jeu proposé par l'hôte, pas encore accepté. */
  proposedSet: PieceSet | null;
  /** Invité : empreinte du jeu refusé. */
  refusedHash: string | null;
  /** Dernier identifiant de partie que j'ai généré (hôte). */
  myNewGameId: string | null;
  placement: Placement[];
  ready: boolean;
  firstPlayer: PlayerIndex | null;
  log: TurnEntry[];
  pending: PendingAction | null;
  /** Carnets, un par adversaire (clé : indice du joueur). */
  notes: Record<string, Notes>;
  /** Réglages des sorts de la partie (décidés par l'hôte). */
  spellCfg: SpellConfig;
  /** Mode de jeu (décidé par l'hôte) ; une ancienne sauvegarde sans mode = Standard. */
  gameMode: GameModeId;
  /** Chrono par tour en secondes (0 = désactivé), décidé par l'hôte comme les réglages des sorts. */
  turnLimit?: number;
  /** Chrono du tour en cours (voir turnClock.ts). Gardé à la sauvegarde pour survivre à une reconnexion. */
  clock?: ClockState | null;
  /** Ma réserve de sorts (privée). */
  spells: string[];
  /** Un sort Silence m'empêche de lancer un sort jusqu'à ma prochaine action. */
  silenced: boolean;
  /** Effets en attente sur le prochain tir reçu. */
  fx: { fog: boolean; decoy: boolean; camouflage?: boolean; counterspy?: boolean; reflect?: boolean; warp?: boolean };
  /** Mode test (bac à sable local) : jamais sauvegardé ni enregistré ; le robot peut passer son tour. */
  sandbox?: boolean;
  /** Mes pièces ressuscitées (n = numéro du tour où j'ai lancé le sort). */
  revives: { n: number; id: string }[];
  /** Quel sort j'ai lancé au tour n quand il était secret. */
  selfLog: Record<string, string>;
  /**
   * Revanche avec désavantage (décidée et tirée par l'hôte, voir handicap.ts) : joueur pénalisé et
   * pièces retirées de son jeu. Absent ou null = aucun (ancienne sauvegarde, partie normale).
   */
  handicap?: Handicap | null;
  /** Partie publiée en ligne : canal, places, nom (voir RoomState). Absent = aucune. */
  room?: RoomState | null;
  /**
   * Mode Amiral : id de MA pièce désignée comme vaisseau amiral (secret, jamais envoyé). Absent ou null =
   * pas encore choisi (ou autre mode). Choisi avant « Prêt » ; figé ensuite.
   */
  admiral?: string | null;
}

export type Phase = 'lobby' | 'review' | 'setup' | 'waiting' | 'playing' | 'over';

export type SessionEvent =
  | { type: 'incoming'; entry: TurnEntry }
  | { type: 'outcome'; entry: TurnEntry }
  /** Tour entre deux autres joueurs (ou sort d'un autre joueur sur lui-même). */
  | { type: 'turn'; entry: TurnEntry }
  /** Un joueur a pris trop de temps : son tour est passé (toi compris). */
  | { type: 'timeout'; entry: TurnEntry }
  | { type: 'started'; firstPlayer: PlayerIndex }
  | { type: 'newgame' }
  /** Le salon vient d'être fermé : la partie est lancée (hôte : à l'appui sur Lancer ; invité : à l'annonce de l'hôte). */
  | { type: 'launched' }
  | { type: 'spell-gained'; spell: string }
  | { type: 'set-proposed' }
  | { type: 'set-refused'; by: PlayerIndex }
  | { type: 'set-accepted' }
  | { type: 'roster' }
  /** Réaction émoji reçue (ou envoyée par moi, pour confirmation) : éphémère, hors journal. */
  | { type: 'emote'; from: PlayerIndex; id: number }
  | { type: 'eliminated'; player: PlayerIndex }
  /** Renvoi : le résultat privé de mon Renvoi est arrivé (entry.reflectIn). */
  | { type: 'reflected'; entry: TurnEntry }
  | { type: 'error'; message: string };

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Ce qu'un invité annonce en arrivant sur le hub de l'hôte. */
export interface Hello {
  me: PlayerIndex | null;
  gameId: string;
  name: string;
  /** Jeton reçu à la première connexion (reconnexion). */
  token?: string | null;
}

export function newGameId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export const emptySlot = (name = ''): PlayerSlot => ({ name, ready: false, setHash: null, refused: false });

function newToken(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function freshState(mode: Mode, me: PlayerIndex, myName: string, gameId: string, pieceSet: PieceSet | null, spellCfg: SpellConfig = DEFAULT_SPELL_CONFIG, players?: string[], turnLimit = 0, gameMode: GameModeId = DEFAULT_MODE): PlayerState {
  const names = players ?? (me === 0 ? [myName] : Array.from({ length: me + 1 }, (_, i) => (i === me ? myName : '')));
  return {
    v: 3,
    gameId,
    mode,
    me,
    myName,
    players: names.map((n, i) => emptySlot(i === me ? myName : n)),
    launched: mode !== 'online',
    pieceSet,
    proposedSet: null,
    refusedHash: null,
    myNewGameId: null,
    placement: [],
    ready: false,
    firstPlayer: null,
    log: [],
    pending: null,
    notes: {},
    // Pluie de sorts, Blitz : les sorts sont activés d'office (sinon il n'y aurait rien à recevoir).
    spellCfg: modeForcesSpells(gameMode) ? { ...cloneSpellConfig(spellCfg), enabled: true } : cloneSpellConfig(spellCfg),
    gameMode,
    turnLimit: sanitizeTurnLimit(turnLimit),
    clock: null,
    spells: [],
    silenced: false,
    fx: { fog: false, decoy: false },
    revives: [],
    selfLog: {},
  };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Nombre minimal de joueurs ENCORE EN JEU pour qu'un sort ait un effet : Double saut, Inversion,
 * Relais et Diversion n'ont aucun sens à deux (Saut : le lanceur rejoue, ce qui reste un effet).
 */
export function minAliveFor(id: string): number {
  return id === 'doubleskip' || id === 'reverse' || id === 'relay' || id === 'divert' ? 3 : 2;
}

/** Résultat public d'un tir : bord de sortie, couleurs touchées et, s'il y en a, nombre de fantômes traversés. */
function shotResult(shot: { exit: Edge; colors: string[]; ghosts?: number; front?: { color: string; dist: number } | null }): Result {
  const out: Extract<Result, { kind: 'shot'; exit: Edge }> = shot.ghosts ? { kind: 'shot', exit: shot.exit, colors: shot.colors, ghosts: shot.ghosts } : { kind: 'shot', exit: shot.exit, colors: shot.colors };
  if (shot.front !== undefined) out.front = shot.front; // Tir de face : null = rien touché
  return out;
}

/**
 * Résultat factice, de la bonne forme, pour vérifier une action reçue AVANT de la calculer (turnError).
 * Il porte les champs obligatoires de chaque sort ; le vrai contenu est contrôlé par le lanceur.
 */
function probeResult(action: Action): Result {
  if (action.kind === 'shot') return { kind: 'shot', exit: { side: 'top', index: 0 }, colors: [] };
  if (action.kind === 'claim') return { kind: 'claim', ok: false };
  if (action.kind === 'pass') return { kind: 'pass' };
  const spell = action.spell;
  if (spell === 'snitch') return { kind: 'spell', spell, last: null };
  if (spell === 'mirrors' || spell === 'bounce') return { kind: 'spell', spell, count: 0 };
  if ((spell === 'pierce' || spell === 'range') && action.edges?.length === 1) {
    return { kind: 'spell', spell, shots: [{ exit: oppositeEdge(action.edges[0]), colors: [], ...(spell === 'range' ? { len: 0 } : {}) }] };
  }
  return { kind: 'spell', spell };
}

function isOwnAction(a: Action): boolean {
  if (a.kind === 'pass') return true; // tour passé : ne vise aucune grille
  if (a.kind !== 'spell') return false;
  if (a.spell === 'self') return true;
  const d = spellDef(a.spell);
  return !!d && d.target === 'own';
}

export class PlayerSession {
  state: PlayerState;
  private transport: Transport | null = null;
  private changeListeners = new Set<() => void>();
  private eventListeners = new Set<(e: SessionEvent) => void>();
  private catalogCache: { hash: string; catalog: Catalog } | null = null;
  /** Ce que fait chaque joueur (éphémère, non sauvegardé). */
  activities: Partial<Record<PlayerIndex, Activity>> = {};
  private myActivity: Activity | null = null;
  private emoteSendLimit = new EmoteLimiter(EMOTE_SEND_MS);
  private emoteRecvLimit = new EmoteLimiter(EMOTE_RECV_MS);
  /** Invité : présence des autres joueurs, annoncée par l'hôte (éphémère). */
  private presence: boolean[] = [];
  /** Longueur du journal de chaque joueur d'après son dernier 'sync' (éphémère) : on n'envoie que la suite. */
  private peerLen: Partial<Record<PlayerIndex, number>> = {};
  /** Chrono : minuteur d'expiration (mon tour seulement). */
  private clockTimer: ReturnType<typeof setTimeout> | null = null;
  /** Chrono suspendu de l'extérieur (mode un seul téléphone : écran de passage affiché). */
  private clockHold = false;
  /** Tour dont le joueur actif a annoncé que son chrono est en pause (éphémère). */
  private remotePause: number | null = null;
  /** Tour pour lequel j'ai annoncé ma propre pause (éphémère). */
  private pauseSentN: number | null = null;
  /** Profils publics des joueurs (carte de combat), par place. Éphémères, jamais sauvegardés ni mis dans le journal ; absent = inconnu. */
  private profiles: (PublicProfile | null | undefined)[] = [];
  /** Hôte : dernier JSON de profil accepté par place (dédoublonnage) et débit par place. */
  private profileJson: (string | null | undefined)[] = [];
  private profileLimit = new ProfileLimiter();
  private myProfile: PublicProfile | null = null;
  private myProfileJson: string | null = null;
  /** Partie publiée : heure locale (ms) de la fin du compte à rebours de lancement, null = aucun (éphémère). */
  countdownEnd: number | null = null;

  constructor(
    state: PlayerState,
    private store: KeyValueStore | null = null,
    private storeKey = '',
    private random: () => number = Math.random,
  ) {
    this.state = state;
  }

  static load(store: KeyValueStore, key: string): PlayerSession | null {
    try {
      const raw = store.getItem(key);
      if (!raw) return null;
      const st = JSON.parse(raw) as PlayerState;
      if (st?.v !== 3) return null; // anciennes sauvegardes (versions 1 et 2, à deux joueurs) ignorées
      if (!Array.isArray(st.players) || !isPlayer(st.me) || !Array.isArray(st.log) || st.players.length <= st.me) return null;
      st.notes ??= {};
      st.spells ??= [];
      st.fx ??= { fog: false, decoy: false };
      delete (st.fx as { mirage?: boolean }).mirage;
      st.spells = st.spells.filter((id) => id !== 'mirage');
      st.revives ??= [];
      st.turnLimit = sanitizeTurnLimit(st.turnLimit);
      const savedMode = parseMode(st.gameMode); // absent (ancienne sauvegarde) = Standard
      if (savedMode === null) return null;
      st.gameMode = savedMode;
      // Un seul téléphone (deux joueurs ou robot) : le chrono repart à la reprise, après l'écran de passage.
      st.clock = st.mode === 'online' && isClockState(st.clock) ? st.clock : null;
      st.selfLog ??= {};
      // Désavantage : absent (ancienne sauvegarde) = aucun ; abîmé = sauvegarde ignorée (on ne devine pas les pièces).
      if (st.handicap === undefined || st.handicap === null) delete st.handicap;
      else if (handicapError(st.handicap, st.pieceSet ?? st.proposedSet, st.players.length)) return null;
      else st.handicap = cleanHandicap(st.handicap);
      // Partie publiée : absente (ancienne sauvegarde) = aucune ; abîmée = oubliée (la partie reste lisible, sans reprise en ligne).
      const room = st.room === undefined || st.room === null ? null : cleanRoom(st.room);
      if (room) st.room = room;
      else delete st.room;
      // Amiral : un identifiant mal formé est oublié (le placement prêt sans amiral reprend un tirage au hasard, voir markReady).
      if (st.admiral !== undefined && st.admiral !== null && !(typeof st.admiral === 'string' && st.admiral.length <= 120)) delete st.admiral;
      const session = new PlayerSession(st, store, key);
      if (st.gameMode === 'admiral' && st.ready && !session.admiralValid(st.admiral ?? null)) st.admiral = session.randomAdmiral();
      return session;
    } catch {
      return null;
    }
  }

  // ---------- abonnements ----------

  onChange(fn: () => void): () => void {
    this.changeListeners.add(fn);
    return () => this.changeListeners.delete(fn);
  }

  onEvent(fn: (e: SessionEvent) => void): () => void {
    this.eventListeners.add(fn);
    return () => this.eventListeners.delete(fn);
  }

  private changed(): void {
    this.syncClock();
    this.persist();
    for (const fn of this.changeListeners) fn();
  }

  private refresh(): void {
    this.syncClock();
    for (const fn of this.changeListeners) fn(); // rien à sauvegarder
  }

  private emit(e: SessionEvent): void {
    for (const fn of this.eventListeners) fn(e);
  }

  persist(): void {
    if (this.store && this.storeKey) {
      try {
        this.store.setItem(this.storeKey, JSON.stringify(this.state));
      } catch {
        /* stockage plein ou indisponible : on continue en mémoire */
      }
    }
  }

  // ---------- chrono de tour ----------

  /** Le chrono s'applique-t-il à ce joueur ? Jamais au robot. */
  clockAppliesTo(p: PlayerIndex): boolean {
    const s = this.state;
    return this.turnLimit > 0 && !(s.mode === 'bot' && p === 1);
  }

  /**
   * Chrono par tour réellement appliqué, en secondes (0 = aucun) : Blitz impose le sien (turnLimitFor),
   * sinon le réglage de l'hôte (`state.turnLimit`, seul envoyé sur le réseau). Jamais en mode test.
   */
  get turnLimit(): number {
    const s = this.state;
    return s.sandbox ? 0 : turnLimitFor(s.gameMode, s.turnLimit ?? 0);
  }

  /**
   * Suspend le chrono de l'extérieur (mode un seul téléphone : écran de passage affiché ou joueur
   * qui n'a pas le téléphone en main). Au relâchement, le tour repart de la durée complète.
   */
  setClockHold(hold: boolean): void {
    if (hold === this.clockHold) return;
    this.clockHold = hold;
    const c = this.state.clock;
    if (!hold && c) this.state.clock = { n: c.n, left: this.turnLimit * 1000, since: null };
    this.syncClock();
  }

  /** Chrono du tour en cours (null = aucun) : joueur actif, temps restant en ms, en pause ou non. */
  get clockInfo(): { player: PlayerIndex; ms: number; paused: boolean } | null {
    const s = this.state;
    const c = s.clock;
    if (!c || this.turnLimit <= 0 || this.phase !== 'playing') return null;
    const cur = this.attackerOf(s.log.length);
    if (cur === null || c.n !== s.log.length || !this.clockAppliesTo(cur)) return null;
    return { player: cur, ms: clockLeft(c, Date.now()), paused: c.since === null };
  }

  /**
   * Reprise d'une partie sauvegardée (appelée une fois la partie ouverte à l'écran) : arme le minuteur
   * d'expiration même sans connexion, pour qu'un tour dont le temps s'est écoulé app fermée passe tout de suite.
   */
  resumeClock(): void {
    this.syncClock();
  }

  private stopClockTimer(): void {
    if (this.clockTimer !== null) clearTimeout(this.clockTimer);
    this.clockTimer = null;
  }

  /**
   * Met le chrono d'accord avec l'état de la partie : un nouveau tour repart de la durée complète
   * (y compris quand on rejoue après un Gel, un Saut ou une déclaration juste : le journal a
   * avancé), pause pendant qu'un coup envoyé attend son résultat, minuteur d'expiration sur le
   * téléphone du joueur actif seulement. Sans réglage de chrono, ne fait rien.
   */
  private syncClock(): void {
    const s = this.state;
    if (this.turnLimit <= 0) {
      s.clock = null;
      this.stopClockTimer();
      return;
    }
    const n = s.log.length;
    const cur = this.phase === 'playing' ? this.attackerOf(n) : null;
    if (cur === null || !this.clockAppliesTo(cur)) {
      s.clock = null;
      this.pauseSentN = null;
      this.stopClockTimer();
      return;
    }
    const now = Date.now();
    if (this.remotePause !== null && this.remotePause !== n) this.remotePause = null;
    if (!s.clock || s.clock.n !== n) {
      // Tir de face : le sort ne prend pas le tour, le temps restant est repris (même tour) au lieu de repartir de zéro.
      // Blitz : le chrono est imposé, donc tout coup qui garde la main (Gel, Écho, Assurance, déclaration fausse assurée) reprend aussi le temps restant.
      const prev = s.clock;
      const keptHand = s.gameMode === 'blitz' && n > 0 && s.log[n - 1]?.by === cur && keepsTurnAt(s.log, n - 1);
      const carry = !!prev && prev.n === n - 1 && (frontArmedAt(s.log, n, cur) || keptHand);
      s.clock = { n, left: carry && prev ? Math.max(1000, clockLeft(prev, now)) : this.turnLimit * 1000, since: now };
    }
    const mine = cur === s.me;
    const waiting = mine && !!s.pending;
    const paused = waiting || this.clockHold || (!mine && this.remotePause === n);
    const c = s.clock;
    if (paused && c.since !== null) s.clock = { n, left: clockLeft(c, now), since: null };
    else if (!paused && c.since === null) s.clock = { n, left: c.left, since: now };
    // J'annonce ma pause aux autres (affichage seulement).
    if (mine && waiting && this.pauseSentN !== n) {
      this.pauseSentN = n;
      this.send({ t: 'pause', n, on: true }, 'all');
    } else if (mine && !waiting && this.pauseSentN === n) {
      this.pauseSentN = null;
      this.send({ t: 'pause', n, on: false }, 'all');
    } else if (!mine) this.pauseSentN = null;
    // Expiration : sur mon téléphone seulement, et pas si l'écran est détaché (mode un seul téléphone).
    this.stopClockTimer();
    const cl = s.clock;
    if (mine && cl.since !== null && (s.mode === 'online' || this.transport)) {
      this.clockTimer = setTimeout(() => this.onClockTimer(), Math.max(0, clockLeft(cl, now)));
    }
  }

  private onClockTimer(): void {
    this.clockTimer = null;
    const s = this.state;
    const c = s.clock;
    if (!c || c.n !== s.log.length || c.since === null || !this.isMyTurn || s.pending) return;
    if (clockLeft(c, Date.now()) > 0) {
      this.syncClock(); // minuteur déclenché un peu tôt
      return;
    }
    this.passTurn();
  }

  /**
   * Temps écoulé : mon tour passe, sans aucune action. C'est un tour ordinaire du journal (calculé
   * et envoyé par moi seul, comme un sort sur soi-même) : la rotation avance avec Gel, Saut,
   * Inversion, Relais en attente. Je ne gagne pas de sort et un Silence qui pesait sur moi est levé.
   */
  private passTurn(): void {
    const s = this.state;
    const entry: TurnEntry = { n: s.log.length, by: s.me, target: s.me, action: { kind: 'pass' }, result: { kind: 'pass' } };
    s.silenced = false;
    s.log.push(entry);
    this.broadcastTurn(entry);
    this.emit({ type: 'timeout', entry });
    this.changed();
  }

  // ---------- transport ----------

  get connected(): boolean {
    return !!this.transport?.connected;
  }

  /** Ce joueur est-il joignable ? (toujours vrai hors ligne : un seul appareil) */
  isOnline(i: PlayerIndex): boolean {
    if (this.state.mode !== 'online') return true;
    if (i === this.state.me) return this.connected;
    if (!this.connected) return false;
    if (this.state.me === 0) return !!this.transport?.peerConnected(i);
    return i === 0 ? true : this.presence[i] === true;
  }

  attach(transport: Transport): void {
    if (this.transport && this.transport !== transport) {
      this.transport.onMessage = null;
      this.transport.onStatus = null;
      this.transport.onPeer = null;
    }
    this.transport = transport;
    this.peerLen = {}; // nouvelle connexion : on repart d'un échange complet
    transport.onMessage = (raw, from) => this.receive(raw, from);
    transport.onStatus = (up) => {
      if (up) {
        this.pauseSentN = null; // on reannonce ma pause éventuelle après la reconnexion
        this.sendSyncAll(true);
        this.sendMyProfile();
        if (this.myActivity) this.send({ t: 'activity', a: this.myActivity }, 'all');
      } else this.activities = {};
      this.changed();
    };
    transport.onPeer = (peer, up) => this.onPeer(peer, up);
    if (transport.connected) {
      this.sendSyncAll(true);
      this.sendMyProfile();
    }
    this.changed();
  }

  // ---------- profils publics (carte de combat) ----------

  /** Profil public du joueur `i` (le mien compris) ; null = inconnu ou invalide : l'affichage prend un profil par défaut. */
  profileOf(i: PlayerIndex): PublicProfile | null {
    return i === this.state.me ? this.myProfile : (this.profiles[i] ?? null);
  }

  /**
   * Mon profil public. Envoyé à l'hôte (ou, si je suis l'hôte, à tous) dès qu'il change et à chaque (re)connexion.
   * Un profil trop long pour le protocole n'est pas envoyé (les autres me voient avec le profil par défaut).
   */
  setMyProfile(p: PublicProfile | null): void {
    const json = p ? serializePublicProfile(p) : null;
    const ok = json !== null && json.length <= MAX_PUBLIC_JSON;
    const next = ok ? json : null;
    if (next === this.myProfileJson) return;
    this.myProfileJson = next;
    this.myProfile = ok ? p : null;
    this.sendMyProfile();
    this.refresh();
  }

  private sendMyProfile(to?: PlayerIndex): void {
    const json = this.myProfileJson;
    if (!json) return;
    if (this.state.me === 0) this.send({ t: 'profile', p: json }, to ?? 'all');
    else this.send({ t: 'profile', p: json }, 0);
  }

  /** Hôte : renvoie à `to` les profils des autres invités (`withUnknown` : aussi ceux qu'on ne connaît pas, pour effacer d'anciennes valeurs). */
  private sendProfilesTo(to: PlayerIndex, withUnknown = false): void {
    for (let j = 1; j < this.state.players.length; j++) {
      if (j === to) continue;
      const p = this.profiles[j];
      if (p) this.send({ t: 'profile', who: j as PlayerIndex, p: serializePublicProfile(p) }, to);
      else if (withUnknown) this.send({ t: 'profile', who: j as PlayerIndex, p: null }, to);
    }
  }

  private onProfile(msg: { who?: PlayerIndex; p: string | null }, from: PlayerIndex): void {
    const s = this.state;
    const profile = msg.p ? parsePublicProfile(msg.p) : null;
    if (s.me === 0) {
      // Invité → hôte : l'hôte valide, garde, et renvoie aux autres invités avec la place de l'auteur.
      if (from === 0 || msg.who !== undefined) return;
      // Identique au dernier reçu de cette place : rien à relayer (et ça ne consomme pas le débit).
      if (this.profileJson[from] === msg.p) return;
      if (!this.profileLimit.allow(from)) return; // trop de profils différents d'affilée : ignoré
      this.profileJson[from] = msg.p;
      this.profiles[from] = profile;
      for (let j = 1; j < s.players.length; j++) if (j !== from) this.send({ t: 'profile', who: from, p: profile && msg.p }, j as PlayerIndex);
      // Les profils des autres lui sont déjà envoyés à sa connexion (onPeer) : pas de renvoi ici.
    } else {
      // Seul l'hôte parle ici : pour lui-même (sans `who`) ou pour un autre invité.
      if (from !== 0) return;
      const who = msg.who ?? 0;
      if (who === s.me) return;
      this.profiles[who] = profile;
    }
    this.refresh();
  }

  detach(): void {
    if (this.transport) {
      this.transport.onMessage = null;
      this.transport.onStatus = null;
      this.transport.onPeer = null;
    }
    this.transport = null;
    this.changed();
  }

  private send(msg: Message, to: Recipient): void {
    if (this.transport?.connected) this.transport.send(msg, to);
  }

  /** Hôte : un invité se connecte ou se déconnecte. */
  private onPeer(peer: PlayerIndex, up: boolean): void {
    const s = this.state;
    if (s.me !== 0) return;
    if (up) {
      this.pauseSentN = null;
      while (!s.launched && s.players.length <= peer && s.players.length < MAX_PLAYERS) s.players.push(emptySlot());
      this.sendSync(peer, true);
      this.sendRoster();
      this.sendRoom(peer);
      this.sendMyProfile(peer);
      this.sendProfilesTo(peer, true); // même les inconnus : efface un profil périmé gardé par un téléphone qui revient
    } else {
      delete this.activities[peer];
    }
    this.send({ t: 'presence', online: s.players.map((_, i) => this.isOnline(i as PlayerIndex)) }, 'all');
    this.emit({ type: 'roster' });
    this.changed();
  }

  private sendRoster(): void {
    const s = this.state;
    if (s.me !== 0) return;
    this.send({ t: 'roster', players: s.players.map((p) => p.name), launched: s.launched }, 'all');
  }

  // ---------- partie publiée en ligne ----------

  /** Joueurs au total, hôte compris : le choix de l'hôte pour une partie publiée, sinon le maximum. */
  get seats(): number {
    return this.state.room?.seats ?? MAX_PLAYERS;
  }

  /** Hôte : annonce aux invités les infos de la partie publiée (places, nom) et le compte à rebours en cours. */
  private sendRoom(to: Recipient = 'all'): void {
    const s = this.state;
    if (s.me !== 0 || !s.room) return;
    const cd = this.countdownEnd === null ? null : Math.max(0, Math.min(10_000, Math.round(this.countdownEnd - Date.now())));
    this.send({ t: 'room', seats: s.room.seats, name: s.room.name, pub: s.room.pub, cd }, to);
  }

  /** Hôte : démarre (durée en ms) ou annule (null) le compte à rebours du lancement, montré à tous. Il ne lance rien lui-même. */
  setCountdown(ms: number | null): void {
    const s = this.state;
    if (s.me !== 0 || !s.room || s.launched) return;
    this.countdownEnd = ms === null ? null : Date.now() + Math.max(0, Math.min(10_000, ms));
    this.sendRoom();
    this.refresh();
  }

  /** Invité : clé secrète de reprise de ma place, reçue de l'hôte avec mon jeton. */
  setSeatKey(rk: string | undefined): void {
    const s = this.state;
    if (s.me === 0 || !s.room || !isSeatKey(rk) || s.room.seat === rk) return;
    s.room = { ...s.room, seat: rk };
    this.changed();
  }

  /** Invité : infos de la partie publiée annoncées par l'hôte. */
  private onRoom(msg: { seats: number; name: string; pub: boolean; cd: number | null }): void {
    const s = this.state;
    if (s.me === 0 || !s.room) return;
    const name = publicName(msg.name, MAX_GAME_NAME, 'Partie');
    this.countdownEnd = msg.cd === null || s.launched ? null : Date.now() + msg.cd;
    if (s.room.seats !== msg.seats || s.room.name !== name || s.room.pub !== msg.pub) {
      s.room = { ...s.room, seats: msg.seats, name, pub: msg.pub };
      this.changed();
    } else this.refresh();
  }

  /**
   * Invité d'une partie rejointe depuis sa fiche : le jeu proposé est accepté d'office s'il est bien celui
   * que la fiche montrait, avec le même mode, le même chrono et les sorts dans le même état. Sinon rien
   * n'est accepté ici, et l'écran « accepter / refuser » s'affiche comme avant.
   */
  private autoAccept(): boolean {
    const s = this.state;
    const x = s.room?.expect;
    const set = s.proposedSet;
    if (!x || !set || s.me === 0 || s.pieceSet) return false;
    if (setHash(set) !== x.set || s.gameMode !== x.mode || (s.turnLimit ?? 0) !== x.limit || s.spellCfg.enabled !== x.spells) return false;
    s.pieceSet = set;
    s.proposedSet = null;
    s.refusedHash = null;
    s.placement = [];
    this.send({ t: 'set-accept', hash: setHash(set) }, 0);
    this.emit({ type: 'set-accepted' });
    return true;
  }

  /** Nom d'un autre joueur tel qu'on le garde : dans une partie publiée (des inconnus), il est borné et modéré. */
  private shownName(name: string): string {
    return this.state.room && name ? publicName(name, 20, 'Joueur') : name;
  }

  /**
   * Hôte : un invité se présente sur le hub. Retourne sa place, ou une raison de refus.
   * `me` null = nouvel invité (place libre attribuée) ; sinon reconnexion à sa place.
   */
  admit(hello: Hello): { ok: true; index: PlayerIndex; token: string; rk?: string } | { ok: false; reason: string } {
    const s = this.state;
    if (s.me !== 0) return { ok: false, reason: 'Ce téléphone n’est pas l’hôte.' };
    if (hello.me === null) {
      if (s.launched) return { ok: false, reason: 'La partie est déjà lancée : on ne peut plus la rejoindre.' };
      const seats = this.seats; // partie publiée : le nombre de joueurs choisi par l'hôte
      for (let i = 1; i < seats; i++) {
        const idx = i as PlayerIndex;
        if (idx < s.players.length && this.isOnline(idx)) continue;
        while (s.players.length <= idx) s.players.push(emptySlot());
        const token = newToken();
        const rk = s.room ? newSeatKey() : undefined;
        s.players[idx] = rk ? { ...emptySlot(), token, rk } : { ...emptySlot(), token }; // place neuve : l'ancien occupant éventuel (parti) est oublié
        delete this.profiles[idx];
        delete this.profileJson[idx];
        this.profileLimit.reset(idx);
        this.send({ t: 'profile', who: idx, p: null }, 'all'); // les autres oublient l'ancien occupant de cette place
        this.persist();
        return rk ? { ok: true, index: idx, token, rk } : { ok: true, index: idx, token };
      }
      return { ok: false, reason: `La partie est complète (${seats} joueurs).` };
    }
    if (hello.me === 0) return { ok: false, reason: 'Deux téléphones ne peuvent pas être l’hôte de la même partie.' };
    if (hello.me >= s.players.length) return { ok: false, reason: 'Cette place n’existe pas dans la partie.' };
    // Un identifiant de partie différent n'est pas bloquant : le jeton prouve la place, et la
    // synchronisation remettra le joueur à niveau (par exemple s'il a raté une revanche).
    const expected = s.players[hello.me].token;
    if (!expected || hello.token !== expected) return { ok: false, reason: 'Ce téléphone n’est pas le joueur de cette place (jeton de reconnexion invalide).' };
    const rk = s.players[hello.me].rk;
    return rk ? { ok: true, index: hello.me, token: expected, rk } : { ok: true, index: hello.me, token: expected };
  }

  /** Invité : jeton de ma place, reçu de l'hôte. */
  setToken(token: string): void {
    const s = this.state;
    while (s.players.length <= s.me) s.players.push(emptySlot());
    if (s.players[s.me].token === token) return;
    s.players[s.me].token = token;
    this.changed();
  }

  /** Invité : place attribuée par l'hôte à l'arrivée dans le salon. */
  setIndex(i: PlayerIndex): void {
    const s = this.state;
    if (s.me === i) return;
    if (s.launched || s.log.length > 0 || s.ready) return; // en partie, ma place ne change pas
    const token = s.players[s.me]?.token;
    if (s.players[s.me]) s.players[s.me] = { ...s.players[s.me], token: undefined };
    s.me = i;
    while (s.players.length <= i) s.players.push(emptySlot());
    s.players[i] = { ...s.players[i], name: s.myName, token: token ?? s.players[i].token };
    this.changed();
  }

  /** Invité : jamais accueilli par l'hôte (pas de jeton) ; hôte : personne n'est encore venu. */
  get neverConnected(): boolean {
    const s = this.state;
    if (s.log.length > 0 || s.ready) return false;
    return s.me === 0 ? s.players.length < 2 : !s.players[s.me]?.token;
  }

  /** Mon annonce à l'hôte (voir Hello). */
  get hello(): Hello {
    const s = this.state;
    const token = s.players[s.me]?.token ?? null;
    return { me: s.gameId && token ? s.me : null, gameId: s.gameId, name: s.myName, token };
  }

  private sendSyncAll(ask: boolean): void {
    for (let i = 0; i < Math.max(this.state.players.length, 2); i++) if (i !== this.state.me) this.sendSync(i as PlayerIndex, ask);
  }

  /**
   * Synchronisation avec `to`. Pour ne pas envoyer tout le journal à chaque fois (les
   * messages WebRTC sont limités en taille), on n'envoie que les tours que `to` n'a pas
   * d'après son dernier 'sync' ; si on ne sait rien de lui, on n'envoie que la longueur et
   * on lui demande le sien (`ask`), ce qui déclenche l'envoi de ce qui lui manque.
   */
  /** Taille visée d'un paquet de journal dans un 'sync' (les canaux WebRTC n'aiment pas les gros messages). */
  static syncChunkBytes = 16_000;

  private sendSync(to: PlayerIndex, ask = false): void {
    const s = this.state;
    const known = this.peerLen[to];
    const missing = known === undefined ? [] : this.publicLogFor(to).slice(Math.min(known, s.log.length));
    // Découpage de la suite du journal en paquets de taille bornée, envoyés dans l'ordre.
    const chunks: PublicTurn[][] = [[]];
    let size = 0;
    for (const t of missing) {
      const len = JSON.stringify(t).length + 1;
      if (size + len > PlayerSession.syncChunkBytes && chunks[chunks.length - 1].length > 0) {
        chunks.push([]);
        size = 0;
      }
      chunks[chunks.length - 1].push(t);
      size += len;
    }
    chunks.forEach((log, i) => {
      const last = i === chunks.length - 1;
      const msg: SyncMessage = {
        t: 'sync',
        v: PROTOCOL_VERSION,
        fp: appFingerprint(),
        gameId: s.gameId,
        me: s.me,
        name: s.myName,
        ready: s.ready,
        firstPlayer: s.firstPlayer,
        log,
        logLen: s.log.length,
        pending: last && s.pending && s.pending.target === to ? s.pending : null, // le détail d'un sort privé ne regarde que sa cible
        set: s.me === 0 && last ? s.pieceSet : null,
        setHash: s.pieceSet ? setHash(s.pieceSet) : null,
        ask: last && (ask || known === undefined),
        cfg: s.me === 0 && last ? s.spellCfg : null,
        limit: s.me === 0 && last ? (s.turnLimit ?? 0) : undefined,
        mode: s.me === 0 && last ? s.gameMode : undefined,
        players: s.me === 0 ? s.players.map((p) => p.name) : null,
        launched: s.me === 0 ? s.launched : undefined,
        hc: s.me === 0 && last ? (s.handicap ?? null) : undefined,
      };
      this.send(msg, to);
    });
  }

  /** Indique aux autres ce que je fais (onglet, visée, sort en préparation). */
  setActivity(a: Activity | null): void {
    if (a === this.myActivity) return;
    this.myActivity = a;
    if (a) this.send({ t: 'activity', a }, 'all');
  }

  /**
   * Envoie une réaction émoji à tous (éphémère : ni journal, ni sauvegarde, ni changement de tour).
   * 'rate' = trop vite (1 par seconde), 'offline' = pas connecté, 'invalid' = hors liste.
   */
  sendEmote(id: number): 'ok' | 'rate' | 'offline' | 'invalid' {
    if (!isEmoteId(id)) return 'invalid';
    if (!this.transport?.connected) return 'offline';
    if (!this.emoteSendLimit.allow(this.state.me)) return 'rate';
    this.send({ t: 'emote', id }, 'all');
    this.emit({ type: 'emote', from: this.state.me, id });
    return 'ok';
  }

  // ---------- journal public et confidentialité ----------

  /** Version d'un tour envoyée au joueur `to` : les sorts privés sont masqués pour les tiers. */
  static redactFor(turn: PublicTurn, to: PlayerIndex): PublicTurn {
    const { n, by, target, action, result } = turn;
    if (action.kind === 'spell' && to !== by && to !== target) {
      const def = spellDef(action.spell);
      if (action.spell === 'hidden' || def?.visibility === 'private') {
        return { n, by, target, action: { kind: 'spell', spell: 'hidden' }, result: { kind: 'spell', spell: 'hidden' } };
      }
    }
    return { n, by, target, action, result };
  }

  publicLogFor(to: PlayerIndex): PublicTurn[] {
    return this.state.log.map((e) => PlayerSession.redactFor(e, to));
  }

  private broadcastTurn(entry: TurnEntry): void {
    for (let i = 0; i < Math.max(this.state.players.length, 2); i++) {
      if (i === this.state.me) continue;
      this.send({ t: 'turn', turn: PlayerSession.redactFor(entry, i as PlayerIndex) }, i as PlayerIndex);
    }
  }

  // ---------- état dérivé ----------

  get playerCount(): number {
    return Math.max(2, this.state.players.length);
  }

  nameOf(i: PlayerIndex): string {
    return this.state.players[i]?.name || `Joueur ${i + 1}`;
  }

  /** Les autres joueurs (éliminés compris). */
  get opponents(): PlayerIndex[] {
    const out: PlayerIndex[] = [];
    for (let i = 0; i < this.state.players.length; i++) if (i !== this.state.me) out.push(i as PlayerIndex);
    return out;
  }

  /** Dans une partie à deux : l'adversaire. Sinon le premier adversaire vivant (en Équipes : de l'équipe adverse ; pour les textes). */
  get opp(): PlayerIndex {
    return this.aliveEnemies[0] ?? this.aliveOpponents[0] ?? this.opponents[0] ?? ((1 - this.state.me) as PlayerIndex);
  }

  /** Équipes 2 contre 2 : `i` est mon coéquipier. Toujours faux dans les autres modes. */
  isTeammate(i: PlayerIndex, of: PlayerIndex = this.state.me): boolean {
    return sameTeam(this.state.gameMode, of, i);
  }

  /** Adversaires encore en jeu que je peux viser : tous, sauf mon coéquipier en Équipes. */
  get aliveEnemies(): PlayerIndex[] {
    return this.aliveOpponents.filter((i) => !this.isTeammate(i));
  }

  get alivePlayers(): PlayerIndex[] {
    return alivePlayersAt(this.state.log, this.state.log.length, this.playerCount);
  }

  isAlive(i: PlayerIndex): boolean {
    return i < this.playerCount && eliminatedAt(this.state.log, i) === null;
  }

  get aliveOpponents(): PlayerIndex[] {
    return this.opponents.filter((i) => this.isAlive(i));
  }

  get amEliminated(): boolean {
    return !this.isAlive(this.state.me);
  }

  /** Tour où le joueur a été éliminé (null = en jeu). */
  eliminatedTurn(i: PlayerIndex): number | null {
    return eliminatedAt(this.state.log, i);
  }

  /** Classement final ou provisoire : survivants d'abord, puis éliminés du dernier au premier. */
  get ranking(): PlayerIndex[] {
    return rankingOf(this.state.gameMode, this.state.log, this.state.players.length, this.gridSize);
  }

  /** Pièces ajoutées en cours de partie par le sort Renfort (à la grille du joueur `owner`). */
  private get extras(): { owner: PlayerIndex; def: PieceDef }[] {
    const set = this.state.pieceSet;
    const out: { owner: PlayerIndex; def: PieceDef }[] = [];
    if (!set) return out;
    const base = catalogOf(set).pieces;
    for (const e of this.state.log) {
      const r = e.result;
      if (r.kind !== 'spell' || r.spell !== 'addpiece' || !r.piece) continue;
      const p = r.piece;
      if (!set.shapes.some((sh) => sh.id === p.shape) || base.some((b) => b.id === p.id) || out.some((x) => x.def.id === p.id)) continue;
      out.push({ owner: e.by, def: armoredCopy({ id: p.id, shape: p.shape, color: p.color }, set) });
    }
    return out;
  }

  /** Catalogue du jeu de la partie, pièces ajoutées comprises (null tant que le jeu n'est pas accepté). */
  get catalog(): Catalog | null {
    const set = this.state.pieceSet;
    if (!set) return null;
    const extras = this.extras;
    const key = setHash(set) + '|' + extras.map((x) => x.def.id).join(',');
    if (this.catalogCache?.hash !== key) {
      const base = catalogOf(set);
      this.catalogCache = { hash: key, catalog: { ...base, pieces: [...base.pieces, ...extras.map((x) => x.def)] } };
    }
    return this.catalogCache.catalog;
  }

  /** Mes pièces (jeu de base + pièces que j'ai ajoutées). */
  get myPieces(): PieceDef[] {
    return this.piecesOf(this.state.me);
  }

  /** Pièces d'un joueur (jeu de base, moins celles que lui retire un désavantage, + pièces qu'il a ajoutées par Renfort). */
  piecesOf(owner: PlayerIndex): PieceDef[] {
    const set = this.state.pieceSet;
    if (!set) return [];
    const removed = this.removedOf(owner);
    return [...catalogOf(set).pieces.filter((p) => !removed.has(p.id)), ...this.extras.filter((x) => x.owner === owner).map((x) => x.def)];
  }

  // ---------- revanche avec désavantage ----------

  /** Désavantage de la partie (null = aucun). */
  get handicap(): Handicap | null {
    return this.state.handicap ?? null;
  }

  /** Pièces du jeu retirées à `owner` par le désavantage (vide s'il n'est pas pénalisé). */
  removedOf(owner: PlayerIndex): ReadonlySet<string> {
    return removedOf(this.state.handicap, owner);
  }

  /**
   * Catalogue vu pour la grille de `owner` : le catalogue de la partie sans les pièces qui lui sont
   * retirées (pour retrouver ses pièces coulées : entre exemplaires identiques, jamais une pièce absente).
   */
  catalogFor(owner: PlayerIndex): Catalog | null {
    const cat = this.catalog;
    if (!cat) return cat;
    // Seulement les pièces de `owner` : sans ses pièces retirées ni les Renforts des autres joueurs
    return { ...cat, pieces: this.piecesOf(owner) };
  }

  /** Catalogue de MON placement : les pièces que je dois poser (sans mes pièces retirées). */
  get myCatalog(): Catalog | null {
    return this.catalogFor(this.state.me);
  }

  /**
   * Placement au hasard de mes pièces. Le tirage se fait sur le jeu complet (celui dont on sait
   * qu'il tient sur la grille), puis on retire mes pièces absentes : il réussit toujours.
   */
  randomMyPlacement(random: () => number = Math.random): Placement[] {
    const cat = this.catalog;
    if (!cat) return [];
    const removed = this.removedOf(this.state.me);
    return randomPlacement(cat, { random }).filter((p) => !removed.has(p.pieceId));
  }

  /**
   * Fin de partie : qui serait pénalisé, et de combien, par une revanche avec désavantage
   * (null = impossible : pas de gagnant, jeu d'une seule pièce).
   */
  get nextHandicap(): { p: PlayerIndex; count: number } | null {
    const w = this.winner;
    const set = this.state.pieceSet;
    if (w === null || !set) return null;
    if (this.state.gameMode === 'teams') return null; // Équipes : le désavantage vise un seul gagnant, il n'existe pas ici
    const count = nextHandicapCount(this.state.handicap, w, set);
    return count > 0 ? { p: w, count } : null;
  }

  /** Désavantage reçu de l'hôte, vérifié pour cette partie : undefined = valide ou absent, sinon la raison du refus. */
  private handicapRefusal(hc: Handicap | null | undefined, set: PieceSet | null, players: number): string | undefined {
    if (hc === undefined || hc === null) return undefined;
    return handicapError(hc, set, players) ?? undefined;
  }

  /**
   * Côté de la grille de la partie : celui du jeu de pièces accepté (ou proposé par l'hôte, en
   * attendant la réponse), 10 sans jeu. Tous les joueurs ont le même, car il entre dans l'empreinte du jeu.
   */
  get gridSize(): number {
    return gridSizeOf(this.state.pieceSet ?? this.state.proposedSet);
  }

  get mySetHash(): string | null {
    return this.state.pieceSet ? setHash(this.state.pieceSet) : null;
  }

  attackerOf(n: number): PlayerIndex | null {
    const f = this.state.firstPlayer;
    return f === null ? null : attackerAt(f, this.state.log, n, RULES, this.playerCount, this.orderOpts);
  }

  /** Diversion : joueur que l'attaquant du tour n doit viser (null = libre ; jamais son coéquipier en Équipes). */
  forcedTargetOf(n: number): PlayerIndex | null {
    const f = this.state.firstPlayer;
    return f === null ? null : forcedTargetAt(f, this.state.log, n, this.playerCount, RULES, this.orderOpts);
  }

  get forcedTarget(): PlayerIndex | null {
    return this.forcedTargetOf(this.state.log.length);
  }

  get winner(): PlayerIndex | null {
    const s = this.state;
    if (!s.launched || s.firstPlayer === null || s.players.length < 2) return null;
    return this.outcome.winner;
  }

  /** `p` a-t-il gagné ? (Équipes 2 contre 2 : les deux joueurs de l'équipe gagnante.) Faux tant que la partie n'est pas finie. */
  isWinner(p: PlayerIndex = this.state.me): boolean {
    return this.winner !== null && isWinnerIn(this.outcome, p);
  }

  /** Options de l'ordre des tours du mode (quota de la Chasse aux points, Diversion en Équipes). */
  private get orderOpts(): OrderOpts {
    return orderOptsFor(this.state.gameMode);
  }

  /** Le mode de la partie va-t-il avec ce nombre de joueurs, dans ce contexte ? (Équipes : 4 en ligne.) */
  get modeFits(): boolean {
    const s = this.state;
    return modeAllowed(s.gameMode, s.mode, s.players.length);
  }

  /** Fin de partie selon le mode (dernier à flot, course, munitions épuisées). */
  get outcome() {
    const s = this.state;
    return outcomeOf(s.gameMode, s.log, this.playerCount, this.gridSize);
  }

  /** Mode de jeu de la partie. */
  get gameMode(): GameModeId {
    return this.state.gameMode;
  }

  // ---------- modes de jeu ----------

  /** Chasse aux points : points marqués par `p` (null dans les autres modes). */
  pointsOf(p: PlayerIndex = this.state.me): number | null {
    return this.state.gameMode === 'points' ? pointsOf(this.state.log, p) : null;
  }

  /** Chasse aux points : tours qu'il reste à jouer à `p` (null dans les autres modes). */
  turnsLeftOf(p: PlayerIndex = this.state.me): number | null {
    return turnsLeftOf(this.state.gameMode, this.state.log, p);
  }

  // ---------- Amiral ----------

  /** Mode Amiral : ma pièce désignée comme vaisseau amiral (null = pas encore choisie, ou autre mode). */
  get admiral(): string | null {
    return this.state.gameMode === 'admiral' ? (this.state.admiral ?? null) : null;
  }

  /** L'amiral `id` est-il valable : une pièce de mon jeu de base, sans celles qu'un désavantage me retire (jamais un Renfort) ? */
  admiralValid(id: string | null): boolean {
    const set = this.state.pieceSet;
    if (!id || !set) return false;
    const removed = this.removedOf(this.state.me);
    return catalogOf(set).pieces.some((p) => p.id === id && !removed.has(p.id));
  }

  /** Amiral tiré au hasard parmi mes pièces à flot (robot, ou « Prêt » sans choix, ou sauvegarde abîmée). Aucune à flot : null. */
  randomAdmiral(): string | null {
    const set = this.state.pieceSet;
    if (!set) return null;
    const removed = this.removedOf(this.state.me);
    const sunk = this.mySunk; // une pièce déjà coulée ne peut plus être l'amiral : le joueur deviendrait impossible à éliminer
    const pool = catalogOf(set).pieces.filter((p) => !removed.has(p.id) && !sunk.has(p.id));
    return pool.length ? pool[Math.min(pool.length - 1, Math.floor(this.random() * pool.length))].id : null;
  }

  /** Mode Amiral : désigne (ou retire, null) mon vaisseau amiral, avant « Prêt » seulement. */
  setAdmiral(id: string | null): boolean {
    const s = this.state;
    if (s.gameMode !== 'admiral' || s.ready) return false;
    if (id !== null && !this.admiralValid(id)) return false;
    s.admiral = id;
    this.changed();
    return true;
  }

  /** Tirs laser qu'il me reste (ou qu'il reste à `p`) : Munitions limitées seulement, sinon null. */
  ammoOf(p: PlayerIndex = this.state.me): number | null {
    return this.state.gameMode === 'ammo' ? ammoLeft(this.state.log, p, this.gridSize) : null;
  }

  /** Comment ce tour s'affiche pour moi (Brouillard). */
  fogOf(e: TurnEntry | PublicTurn): FogLevel {
    return fogLevel(this.state.gameMode, e, this.state.me);
  }

  /** Brouillard : seules mes déclarations justes comptent sur les grilles des autres. */
  visibleSunkClaimsOf(owner: PlayerIndex): Claim[] {
    if (this.state.gameMode !== 'fog' || owner === this.state.me) return this.sunkClaimsOf(owner);
    return this.sunkClaimsOf(owner, this.state.me);
  }

  /** Munitions limitées : une forme supposée de mon carnet n'a pas encore été déclarée sur cette grille. */
  private hasUntriedGuess(): boolean {
    const s = this.state;
    const cat = this.catalog;
    if (!cat) return false;
    const key = (cells: { r: number; c: number; corner?: string }[]) => cells.map((c) => cellKey(c) + (c.corner ?? '')).sort().join('|');
    for (const t of this.aliveOpponents) {
      if (this.targetBlocked(t)) continue;
      const sunk = this.sunkClaimsOf(t).map((c) => c.color + c.shape + key(c.cells));
      // Seule une déclaration RATÉE (!ok) compte comme essayée : un « bouclier touché » (ok + shield) laisse
      // la forme redéclarable. Camouflage refuse une déclaration juste en la montrant ratée : si ce sort est
      // possible dans la partie, un échec n'est pas concluant, donc rien n'est « essayé » (on passe à la main).
      const failIsConclusive = !(s.spellCfg.enabled && this.spellPool.includes('camouflage'));
      const tried = new Set(
        failIsConclusive
          ? s.log
              .filter((e) => e.by === s.me && e.target === t && e.action.kind === 'claim' && e.result.kind === 'claim' && !e.result.ok)
              .map((e) => (e.action.kind === 'claim' ? e.action.claim.color + e.action.claim.shape + key(e.action.claim.cells) : ''))
          : [],
      );
      for (const g of this.notesFor(t).guesses) {
        const def = pieceDef(g.pieceId, cat);
        if (!def) continue;
        const k = def.color + def.shape + key(placementParts(g, cat));
        if (!tried.has(k) && !sunk.includes(k)) return true;
      }
    }
    return false;
  }

  /** Munitions limitées : ai-je encore quelque chose à faire (tir, sort, déclaration) ? */
  private hasPossibleAction(): boolean {
    const s = this.state;
    if (ammoLeft(s.log, s.me, this.gridSize) > 0) return true;
    if (s.spells.some((id) => this.spellBlocked(id) === null)) return true;
    return this.hasUntriedGuess();
  }

  /** Munitions limitées : passer mon tour (permis seulement sans munitions). */
  pass(): boolean {
    const s = this.state;
    if (s.gameMode !== 'ammo' || ammoLeft(s.log, s.me, this.gridSize) > 0) return false;
    return this.act({ kind: 'spell', spell: 'self', opt: 'pass' }, s.me);
  }

  /** Munitions limitées : si c'est mon tour et que je ne peux plus rien faire, je passe tout seul. */
  private autoPass(): void {
    const s = this.state;
    if (s.gameMode !== 'ammo' || !this.isMyTurn || s.pending || this.hasPossibleAction()) return;
    this.pass();
  }

  get phase(): Phase {
    const s = this.state;
    if (this.winner !== null) return 'over';
    if (!s.launched) return 'lobby';
    if (!s.pieceSet) return 'review';
    if (!s.ready) return 'setup';
    if (s.firstPlayer === null) return 'waiting';
    return 'playing';
  }

  get isMyTurn(): boolean {
    return this.phase === 'playing' && this.attackerOf(this.state.log.length) === this.state.me;
  }

  /** Tous les autres joueurs sont-ils prêts (et, pour l'hôte, d'accord sur le jeu) ? */
  get othersReady(): boolean {
    const s = this.state;
    return this.opponents.every((i) => s.players[i].ready && (s.me !== 0 || s.players[i].setHash === this.mySetHash));
  }

  /** Mes pièces coulées par les adversaires. */
  get mySunk(): Set<string> {
    const out = new Set<string>();
    const revives = this.state.revives;
    for (const e of this.state.log) {
      if (e.target === this.state.me && e.by !== this.state.me && e.secret?.sunkId) out.add(e.secret.sunkId);
      for (const r of revives) if (r.n === e.n) out.delete(r.id);
    }
    for (const r of revives) if (r.n >= this.state.log.length) out.delete(r.id); // sort lancé, pas encore dans le journal
    return out;
  }

  /**
   * Mes pièces blindées dont le bouclier est brisé (et qui ne sont pas coulées pour autant).
   * Recalculé à partir du journal : mon secret (`shieldId`) ou, à défaut, la pièce blindée de
   * la déclaration. Une pièce ressuscitée revient SANS bouclier.
   */
  get myShieldBroken(): Set<string> {
    const out = new Set<string>();
    const s = this.state;
    for (const e of s.log) {
      if (e.target === s.me && e.by !== s.me && e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.shield) {
        let id = e.secret?.shieldId;
        if (!id) {
          const c = e.action.claim;
          id = this.myPieces.find((p) => p.armored === true && p.color === c.color && p.shape === c.shape && !out.has(p.id))?.id;
        }
        if (id) out.add(id);
      }
      for (const r of s.revives) if (r.n === e.n) out.delete(r.id);
    }
    for (const r of s.revives) if (r.n >= s.log.length) out.delete(r.id);
    return out;
  }

  /**
   * AFFICHAGE seulement : pièces de ma grille à montrer comme coulées. Vide en Brouillard (ma grille
   * reste comme je l'ai placée). Le moteur lit `mySunk`, jamais cet accesseur.
   */
  get shownMySunk(): Set<string> {
    return this.state.gameMode === 'fog' ? new Set<string>() : this.mySunk;
  }

  /** AFFICHAGE seulement : boucliers à montrer comme brisés sur ma grille. Vide en Brouillard. */
  get shownMyShieldBroken(): Set<string> {
    return this.state.gameMode === 'fog' ? new Set<string>() : this.myShieldBroken;
  }

  /**
   * Déclarations justes visant `owner` : pièces coulées et boucliers brisés, vus par le journal
   * public. Une Résurrection retire la pièce coulée (elle revient sans bouclier). Une pièce
   * coulée retire son bouclier brisé (même couleur et forme). Un bouclier brisé garde la
   * position déclarée ; après une Tempête de `owner` cette position n'est plus sûre (`stale`).
   */
  private claimStateOf(owner: PlayerIndex, onlyBy?: PlayerIndex): { sunk: Claim[]; shield: ShieldInfo[] } {
    const sunk: Claim[] = [];
    const shield: ShieldInfo[] = [];
    const key = (cells: { r: number; c: number }[]) => cells.map(cellKey).sort().join('|');
    for (const e of this.state.log) {
      if (e.target === owner && e.by !== owner && (onlyBy === undefined || e.by === onlyBy) && e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.ok) {
        const c = e.action.claim;
        if (e.result.shield) {
          shield.push({ claim: c, stale: false });
        } else {
          sunk.push(c);
          const k = key(c.cells);
          let i = shield.findIndex((x) => x.claim.color === c.color && x.claim.shape === c.shape && key(x.claim.cells) === k);
          if (i < 0) i = shield.findIndex((x) => x.claim.color === c.color && x.claim.shape === c.shape);
          if (i >= 0) shield.splice(i, 1);
        }
      } else if (e.by === owner && e.action.kind === 'spell' && e.action.spell === 'revive' && e.action.cells && e.action.color && e.action.shape) {
        const { color, shape } = e.action;
        const k = key(e.action.cells);
        for (let i = sunk.length - 1; i >= 0; i--) {
          if (sunk[i].color === color && sunk[i].shape === shape && key(sunk[i].cells) === k) {
            sunk.splice(i, 1);
            break;
          }
        }
      } else if (e.by === owner && e.action.kind === 'spell' && e.action.spell === 'shuffle') {
        for (const x of shield) x.stale = true; // pièces déplacées au hasard : on ne sait plus où elles sont
      }
    }
    return { sunk, shield };
  }

  /** Pièces de `owner` coulées (déclarations justes de n'importe qui), moins celles qu'il a ressuscitées. */
  sunkClaimsOf(owner: PlayerIndex, onlyBy?: PlayerIndex): Claim[] {
    return this.claimStateOf(owner, onlyBy).sunk;
  }

  /** Pièces blindées de `owner` dont le bouclier est brisé (publiquement), pas encore coulées. */
  shieldClaimsOf(owner: PlayerIndex, onlyBy?: PlayerIndex): ShieldInfo[] {
    return this.claimStateOf(owner, onlyBy).shield;
  }

  /** Brouillard : seuls les boucliers que j'ai brisés comptent sur les grilles des autres. */
  visibleShieldClaimsOf(owner: PlayerIndex): ShieldInfo[] {
    if (this.state.gameMode !== 'fog' || owner === this.state.me) return this.shieldClaimsOf(owner);
    // Brouillard : un bouclier que j'ai brisé ne devient pas « incertain » quand l'autre lance une Tempête (elle est cachée)
    return this.shieldClaimsOf(owner, this.state.me).map((x) => ({ ...x, stale: false }));
  }

  /** Pièces adverses que j'ai coulées (partie à deux : compatibilité). */
  get oppSunk(): Claim[] {
    return this.sunkClaimsOf(this.opp);
  }

  notesFor(owner: PlayerIndex): Notes {
    return this.state.notes[String(owner)] ?? EMPTY_NOTES;
  }

  // ---------- salon (hôte) ----------

  /** Hôte : lance la partie avec les joueurs présents (au moins 2, tous connectés). */
  launch(): boolean {
    const s = this.state;
    if (s.me !== 0 || s.launched || s.players.length < 2) return false;
    if (!this.opponents.every((i) => this.isOnline(i))) return false;
    if (this.launchBlocked) return false;
    s.launched = true;
    this.countdownEnd = null;
    this.sendRoster();
    this.sendSyncAll(false);
    this.emit({ type: 'launched' });
    this.changed();
    return true;
  }

  /** Pourquoi le mode empêche de lancer avec les joueurs présents (null = possible). Équipes : exactement 4 joueurs. */
  get launchBlocked(): string | null {
    const s = this.state;
    if (modeAllowed(s.gameMode, s.mode, s.players.length)) return null;
    const d = modeDef(s.gameMode);
    return d.minPlayers === d.maxPlayers ? `${d.name} se joue à ${d.minPlayers} joueurs exactement.` : `${d.name} se joue de ${d.minPlayers} à ${d.maxPlayers} joueurs.`;
  }

  /** Hôte, dans le salon : retire un invité (déconnecté) ; les suivants avancent d'une place. */
  removeSlot(i: PlayerIndex): void {
    const s = this.state;
    if (s.me !== 0 || s.launched || i === 0 || i >= s.players.length || this.isOnline(i)) return;
    this.dropSlot(i);
  }

  /**
   * Hôte, dans le salon : retire un invité, connecté ou non. Connecté, il est prévenu (il ne tentera pas de
   * revenir tout seul) avant que son lien soit coupé. Sa place, son jeton et sa clé de reprise sont oubliés.
   */
  kick(i: PlayerIndex, reason = 'L’hôte t’a retiré de la partie.'): boolean {
    const s = this.state;
    if (s.me !== 0 || s.launched || i === 0 || i >= s.players.length) return false;
    if (this.isOnline(i)) {
      if (this.transport?.kick) this.transport.kick(i, reason);
      else this.transport?.drop?.(i);
    }
    this.dropSlot(i);
    return true;
  }

  private dropSlot(i: PlayerIndex): void {
    const s = this.state;
    this.transport?.drop?.(i);
    s.players.splice(i, 1);
    this.profiles.splice(i, 1); // les invités suivants avancent d'une place, leurs profils aussi
    this.profileJson.splice(i, 1);
    this.profiles.length = Math.min(this.profiles.length, s.players.length);
    this.profileJson.length = Math.min(this.profileJson.length, s.players.length);
    this.profileLimit.clear(); // les places ont bougé
    for (let j = i; j < s.players.length; j++) {
      const from = (j + 1) as PlayerIndex;
      this.transport?.reassign?.(from, j as PlayerIndex);
      this.send({ t: 'assign', you: j as PlayerIndex }, j as PlayerIndex);
    }
    this.peerLen = {};
    this.sendRoster();
    for (let j = 1; j < s.players.length; j++) this.sendProfilesTo(j as PlayerIndex, true); // chez les invités, les places ont bougé
    this.send({ t: 'presence', online: s.players.map((_, k) => this.isOnline(k as PlayerIndex)) }, 'all');
    this.emit({ type: 'roster' });
    this.changed();
  }

  // ---------- jeu de pièces ----------

  /** Invité : accepte le jeu proposé. */
  acceptProposedSet(): void {
    const s = this.state;
    if (!s.proposedSet) return;
    s.pieceSet = s.proposedSet;
    s.proposedSet = null;
    s.refusedHash = null;
    s.placement = [];
    this.send({ t: 'set-accept', hash: setHash(s.pieceSet) }, 0);
    this.emit({ type: 'set-accepted' });
    this.changed();
  }

  /** Invité : refuse le jeu proposé. */
  refuseProposedSet(): void {
    const s = this.state;
    if (!s.proposedSet) return;
    s.refusedHash = setHash(s.proposedSet);
    this.send({ t: 'set-refuse', hash: s.refusedHash }, 0);
    this.changed();
  }

  // ---------- actions du joueur ----------

  /** Pose mes pièces (avant « Prêt »). Refusé (false) si une pièce que le désavantage me retire est posée. */
  setPlacement(placement: Placement[]): boolean {
    if (this.state.ready) return false;
    const removed = this.removedOf(this.state.me);
    if (placement.some((p) => removed.has(p.pieceId))) return false;
    this.state.placement = placement;
    this.changed();
    return true;
  }

  /** Mode test seulement : remplace mon placement en pleine partie (les règles sont vérifiées par l'appelant). */
  sandboxSetPlacement(placement: Placement[]): boolean {
    if (!this.state.sandbox) return false;
    this.state.placement = placement;
    this.changed();
    return true;
  }

  /** Mode test seulement : je passe mon tour sans rien faire (pour laisser rejouer l'autre joueur). */
  sandboxPass(): boolean {
    if (!this.state.sandbox || !this.isMyTurn || this.state.pending) return false;
    this.passTurn();
    return true;
  }

  /** Valide le placement complet et annonce "Prêt". Retourne false si invalide. */
  markReady(): boolean {
    const cat = this.myCatalog; // désavantage : mes pièces retirées ne se posent pas (« pièce inconnue »)
    const s = this.state;
    if (s.ready) return true;
    if (!cat || validatePlacement(s.placement, cat, { requireAll: true }).length > 0) return false;
    // Amiral : sans choix valable (robot, mode test, ancienne sauvegarde), tirage au hasard. L'interface impose le choix à l'humain.
    if (s.gameMode === 'admiral' && !this.admiralValid(s.admiral ?? null)) {
      s.admiral = this.randomAdmiral();
      if (!s.admiral) return false;
    }
    // Blitz : chacun reçoit ses sorts de départ en se déclarant prêt (une seule fois : « Prêt » ne se rejoue pas ; la liste
    // des joueurs est figée, le salon étant fermé). Tirés sur mon téléphone, comme tout gain de sort : la réserve reste privée.
    if (s.gameMode === 'blitz' && !s.sandbox && s.spellCfg.enabled) for (let i = 0; i < MODE_PARAMS.blitzSpells; i++) this.gain();
    this.state.ready = true;
    this.state.players[this.state.me].ready = true;
    this.send({ t: 'ready' }, 'all');
    this.maybeStart();
    this.changed();
    return true;
  }

  /** Pourquoi je ne peux pas viser ce joueur maintenant (null = possible). */
  targetBlocked(target: PlayerIndex): string | null {
    if (target === this.state.me || target >= this.playerCount) return 'Tu ne peux pas te viser toi-même.';
    if (!this.isAlive(target)) return `${this.nameOf(target)} est déjà éliminé.`;
    if (this.isTeammate(target)) return `${this.nameOf(target)} est ton coéquipier : vise l’équipe adverse.`;
    const forced = this.forcedTarget;
    if (forced !== null && forced !== target) return `Diversion : tu dois viser ${this.nameOf(forced)}.`;
    return null;
  }

  /** Mon Assurance est-elle armée (lancée, pas encore suivie d'une déclaration fausse de ma part) ? */
  get insuranceArmed(): boolean {
    const s = this.state;
    return insuranceArmedAt(s.log, s.log.length, s.me);
  }

  /**
   * Écho : le sort qu'il me rendrait maintenant, c'est-à-dire le dernier sort que j'ai lancé dans la partie
   * (hors Écho et tour passé ; un sort secret est lu dans mon journal privé). null s'il n'y en a pas, ou si
   * son nom est perdu (ancienne sauvegarde).
   */
  get echoSpell(): string | null {
    const s = this.state;
    const n = lastSpellTurnAt(s.log, s.log.length, s.me);
    if (n === null) return null;
    const a = s.log[n]?.action;
    if (!a || a.kind !== 'spell') return null;
    const id = a.spell === 'self' ? s.selfLog[String(n)] : a.spell;
    return id && id !== 'echo' && spellDef(id) ? id : null;
  }

  /** Mon tir de face est-il armé (Tir de face lancé juste avant, dans ce tour) ? */
  get frontArmed(): boolean {
    const s = this.state;
    return this.isMyTurn && !s.pending && frontArmedAt(s.log, s.log.length, s.me);
  }

  /**
   * Tire. Si un Tir de face est armé, ce tir EST un tir de face (c'est le « prochain tir simple »
   * du lanceur) : l'action porte `front: true`.
   */
  shoot(edge: Edge, target: PlayerIndex = this.opp): boolean {
    const action: Action = this.frontArmed ? { kind: 'shot', edge, front: true } : { kind: 'shot', edge };
    if (!isValidAction(action, this.gridSize)) return false; // bord hors de la grille de la partie : jamais envoyé
    return this.act(action, target);
  }

  claim(claim: Claim, target: PlayerIndex = this.opp): boolean {
    const action: Action = { kind: 'claim', claim };
    if (!isValidAction(action, this.gridSize)) return false; // case hors de la grille de la partie : jamais envoyée
    return this.act(action, target);
  }

  private act(action: Action, target: PlayerIndex): boolean {
    const s = this.state;
    if (!this.isMyTurn || s.pending) return false;
    if (s.gameMode === 'ammo' && lasersIn(action) > ammoLeft(s.log, s.me, this.gridSize)) return false; // Munitions limitées : pas de tir sans munitions
    const own = isOwnAction(action);
    if (own) target = s.me;
    else if (this.targetBlocked(target)) return false;
    const n = s.log.length;
    if (own) {
      const entry = this.resolveOwn(n, action);
      s.log.push(entry);
      this.afterMine(entry);
      this.broadcastTurn(entry);
      this.emit({ type: 'outcome', entry });
      this.changed();
      this.autoPass(); // Munitions limitées : un Gel peut me rendre la main sans rien à faire
      return true;
    }
    s.pending = { n, target, action };
    this.send({ t: 'action', n, target, action }, target);
    this.changed();
    return true;
  }

  /** Renvoie l'action en attente (bouton "Renvoyer" si la réponse tarde). */
  resendPending(): void {
    const p = this.state.pending;
    if (p) this.send({ t: 'action', n: p.n, target: p.target, action: p.action }, p.target);
    else this.sendSyncAll(true);
  }

  /**
   * Nouvelle partie (revanche) avec les mêmes joueurs, lancée par l'hôte, qui peut changer
   * de jeu de pièces (`set`) : les invités devront alors l'accepter. `lobby` : rouvre le
   * salon (pour ajouter ou retirer des joueurs) au lieu de relancer tout de suite.
   */
  startNewGame(set?: PieceSet, cfg?: SpellConfig, lobby = false, limit?: number, gameMode?: GameModeId, withHandicap = false): boolean {
    const s = this.state;
    if (s.me !== 0) return false;
    // Revanche avec désavantage : même jeu, mêmes joueurs ; le gagnant perd des pièces, tirées ici par l'hôte.
    let handicap: Handicap | null = null;
    if (withHandicap) {
      const next = this.nextHandicap;
      if (lobby || !next || !s.pieceSet || (set && setHash(set) !== setHash(s.pieceSet))) return false;
      handicap = drawHandicap(s.pieceSet, next.p, next.count, () => this.random());
      if (!handicap) return false;
    }
    // Un mode qui ne va pas avec les joueurs présents (Équipes à moins de 4) repasse en Standard. Retour au salon : vérifié au lancement.
    if (gameMode && !lobby && !modeAllowed(gameMode, s.mode, this.playerCount)) gameMode = DEFAULT_MODE;
    const gameId = newGameId();
    this.resetFor(gameId, set ?? null, cfg, lobby, limit, gameMode, handicap);
    this.state.myNewGameId = gameId;
    this.send({ t: 'newgame', gameId, set: this.state.pieceSet, cfg: this.state.spellCfg, limit: this.state.turnLimit ?? 0, mode: this.state.gameMode, lobby, hc: this.state.handicap ?? null }, 'all');
    this.emit({ type: 'newgame' });
    this.changed();
    return true;
  }

  setNotes(owner: PlayerIndex, notes: Notes): void {
    this.state.notes = { ...this.state.notes, [String(owner)]: notes };
    this.changed();
  }

  /** Repart de zéro pour une nouvelle partie, en gardant les joueurs et le jeu (sauf changement). */
  private resetFor(gameId: string, newSet: PieceSet | null, cfg?: SpellConfig | null, lobby = false, limit?: number | null, gameMode?: GameModeId | null, handicap: Handicap | null = null): void {
    const s = this.state;
    const next = freshState(s.mode, s.me, s.myName, gameId, s.pieceSet, cfg ?? s.spellCfg, s.players.map((p) => p.name), limit ?? s.turnLimit ?? 0, gameMode ?? s.gameMode);
    next.launched = s.mode !== 'online' || !lobby;
    if (handicap) next.handicap = cleanHandicap(handicap); // chaque partie repart sans désavantage (champ absent), sauf revanche avec désavantage
    if (s.room) next.room = s.room; // la partie publiée (canal, places, nom) survit aux revanches
    for (let i = 0; i < next.players.length; i++) {
      next.players[i].setHash = s.players[i].setHash;
      next.players[i].token = s.players[i].token; // les jetons de reconnexion survivent aux revanches
      if (s.players[i].rk) next.players[i].rk = s.players[i].rk;
    }
    if (newSet && (!s.pieceSet || setHash(newSet) !== setHash(s.pieceSet))) {
      if (s.me === 0) {
        next.pieceSet = newSet;
        for (const p of next.players) p.setHash = null;
        next.players[0].setHash = setHash(newSet);
      } else {
        next.pieceSet = null;
        next.proposedSet = newSet;
      }
    }
    this.state = next;
  }

  // ---------- réception ----------

  receive(raw: unknown, from: PlayerIndex): void {
    this.receiveMessage(raw, from);
    this.autoPass();
  }

  /** Un message refusé à cause d'un mode de jeu inconnu : on le dit au lieu de rester muet. */
  private reportUnknownMode(raw: unknown): void {
    let m: unknown = raw;
    if (typeof raw === 'string' && raw.length < 200_000) {
      try {
        m = JSON.parse(raw);
      } catch {
        return;
      }
    }
    if (m && typeof m === 'object' && !Array.isArray(m) && parseMode((m as { mode?: unknown }).mode) === null) {
      this.emit({ type: 'error', message: 'Cette partie utilise un mode de jeu que ce téléphone ne connaît pas. Mettez l’app à jour (rechargez-la) sur chaque téléphone.' });
    }
  }

  private receiveMessage(raw: unknown, from: PlayerIndex): void {
    const msg = parseMessage(raw, this.gridSize);
    if (!msg) {
      this.reportUnknownMode(raw);
      return;
    }
    if (!isPlayer(from) || from === this.state.me) return;
    const s = this.state;
    switch (msg.t) {
      case 'sync':
        this.onSync(msg, from);
        return;
      case 'activity':
        this.activities[from] = msg.a;
        this.refresh();
        return;
      case 'ready':
        if (s.players[from]) {
          s.players[from].ready = true;
          this.maybeStart();
          this.changed();
        }
        return;
      case 'start':
        if (from === 0 && s.me !== 0 && s.firstPlayer === null && s.pieceSet && s.launched && msg.firstPlayer < this.playerCount) {
          if (!this.modeFits) {
            this.emit({ type: 'error', message: `L’hôte lance une partie ${modeDef(s.gameMode).name} avec ${s.players.length} joueurs : refusé.` });
            return;
          }
          s.firstPlayer = msg.firstPlayer;
          this.emit({ type: 'started', firstPlayer: msg.firstPlayer });
          this.changed();
        }
        return;
      case 'action':
        if (msg.target === s.me) this.onAction(msg.n, from, msg.action);
        return;
      case 'turn':
        this.onTurn(msg.turn, from);
        return;
      case 'newgame':
        if (from === 0) this.onNewGame(msg.gameId, msg.set, msg.cfg ?? null, msg.lobby === true, msg.limit ?? null, msg.mode ?? DEFAULT_MODE, msg.hc ?? null);
        return;
      case 'set-accept':
        if (s.me === 0 && msg.hash === this.mySetHash && s.players[from]) {
          s.players[from].setHash = msg.hash;
          s.players[from].refused = false;
          this.maybeStart();
          this.changed();
        }
        return;
      case 'set-refuse':
        if (s.me === 0 && msg.hash === this.mySetHash && s.players[from]) {
          s.players[from].refused = true;
          this.emit({ type: 'set-refused', by: from });
          this.changed();
        }
        return;
      case 'roster':
        if (from === 0 && s.me !== 0) this.adoptRoster(msg.players, msg.launched);
        return;
      case 'presence':
        if (from === 0 && s.me !== 0) {
          this.presence = msg.online;
          this.refresh();
        }
        return;
      case 'room':
        if (from === 0) this.onRoom(msg);
        return;
      case 'pause':
        // Affichage seulement : seul le joueur actif peut mettre son chrono en pause chez les autres.
        if (msg.n === s.log.length && from === this.attackerOf(msg.n)) {
          this.remotePause = msg.on ? msg.n : null;
          this.refresh();
        }
        return;
      case 'assign':
        if (from === 0) this.setIndex(msg.you);
        return;
      case 'profile':
        this.onProfile(msg, from);
        return;
      case 'emote':
        // Affichage seulement : ne touche ni au journal, ni au tour, ni au chrono, et rien n'est sauvegardé.
        if (from < s.players.length && this.emoteRecvLimit.allow(from)) this.emit({ type: 'emote', from, id: msg.id });
        return;
      case 'reflect':
        this.onReflect(msg.n, from, msg.shots);
        return;
    }
  }

  /** Invité : liste des joueurs annoncée par l'hôte. */
  private adoptRoster(names: string[], launched: boolean): void {
    const s = this.state;
    if (s.launched && s.log.length > 0) return; // en partie, la liste ne bouge plus
    const next: PlayerSlot[] = names.map((n, i) => (i === s.me ? { ...(s.players[i] ?? emptySlot()), name: s.myName } : { ...(s.players[i] ?? emptySlot()), name: this.shownName(n) || s.players[i]?.name || '' }));
    while (next.length <= s.me) next.push(emptySlot(next.length === s.me ? s.myName : ''));
    s.players = next;
    this.profiles.length = Math.min(this.profiles.length, next.length); // une place qui n'existe plus n'a plus de profil
    const justLaunched = launched && !s.launched;
    if (justLaunched) s.launched = true;
    if (launched) this.countdownEnd = null;
    this.emit({ type: 'roster' });
    if (justLaunched) this.emit({ type: 'launched' });
    this.changed();
  }

  private onNewGame(gameId: string, set: PieceSet | null, cfg: SpellConfig | null, lobby: boolean, limit: number | null, gameMode: GameModeId, hc: Handicap | null = null): void {
    const s = this.state;
    if (gameId === s.gameId) return;
    if (s.me === 0) hc = null; // seul l'hôte décide du désavantage
    const refusal = this.handicapRefusal(hc, set ?? s.pieceSet ?? s.proposedSet, this.playerCount);
    if (refusal) {
      this.emit({ type: 'error', message: `Revanche refusée : désavantage invalide reçu de l’hôte (${refusal}).` });
      return;
    }
    this.resetFor(gameId, s.me !== 0 ? set : null, s.me !== 0 ? cfg : null, lobby, s.me !== 0 ? limit : null, s.me !== 0 ? gameMode : null, hc);
    if (this.state.proposedSet && !this.autoAccept()) this.emit({ type: 'set-proposed' });
    this.emit({ type: 'newgame' });
    this.sendSyncAll(false);
    this.changed();
  }

  private onSync(msg: SyncMessage, from: PlayerIndex): void {
    const s = this.state;
    if (msg.v !== PROTOCOL_VERSION || msg.fp !== appFingerprint()) {
      this.emit({ type: 'error', message: 'Les téléphones n’ont pas la même version de l’app (règles ou couleurs différentes). Rechargez l’app sur chacun.' });
      return;
    }
    if (msg.me !== from) return; // l'expéditeur est identifié par le hub, pas par ce qu'il déclare
    const theirLen = msg.logLen ?? msg.log.length;
    if (msg.gameId !== s.gameId) {
      if (!s.gameId && from === 0) {
        s.gameId = msg.gameId; // l'invité rejoint la partie de l'hôte
      } else if (!msg.gameId && s.me === 0) {
        if (s.launched && (s.log.length > 0 || s.firstPlayer !== null)) {
          this.emit({ type: 'error', message: 'Cette partie est déjà en cours : un nouveau téléphone ne peut pas la rejoindre.' });
          return;
        }
      } else if (from === 0 && theirLen === 0 && (this.phase === 'over' || !s.launched || s.log.length === 0)) {
        // l'hôte a lancé une nouvelle partie pendant que nous étions déconnectés
        const refusal = this.handicapRefusal(msg.hc, msg.set ?? s.pieceSet ?? s.proposedSet, msg.players?.length ?? this.playerCount);
        if (refusal) {
          this.emit({ type: 'error', message: `Nouvelle partie refusée : désavantage invalide reçu de l’hôte (${refusal}).` });
          return;
        }
        this.resetFor(msg.gameId, msg.set, msg.cfg, msg.launched === false, msg.limit, msg.mode ?? DEFAULT_MODE, msg.hc ?? null);
        this.emit({ type: 'newgame' });
        this.onSync(msg, from);
        return;
      } else if (s.me === 0 && s.myNewGameId === s.gameId && s.log.length === 0) {
        // j'ai lancé une nouvelle partie que cet invité n'a pas reçue : je la renvoie
        this.send({ t: 'newgame', gameId: s.gameId, set: s.pieceSet, cfg: s.spellCfg, limit: s.turnLimit ?? 0, mode: s.gameMode, lobby: !s.launched, hc: s.handicap ?? null }, from);
        return;
      } else {
        this.emit({ type: 'error', message: 'Ce téléphone joue une autre partie. Lancez une nouvelle partie de chaque côté.' });
        return;
      }
    }
    this.peerLen[from] = theirLen;
    // Liste des joueurs (l'hôte fait autorité) et mon propre nom chez l'autre
    if (from === 0 && s.me !== 0 && msg.players) {
      if (s.launched && s.log.length > 0 && msg.players.length !== s.players.length) {
        this.emit({ type: 'error', message: 'Le nombre de joueurs annoncé par l’hôte ne correspond pas à cette partie.' });
        return;
      }
      this.adoptRoster(msg.players, msg.launched === true);
    }
    if (s.me === 0 && !s.launched) while (s.players.length <= from && s.players.length < MAX_PLAYERS) s.players.push(emptySlot());
    if (!s.players[from]) return; // place inconnue
    if (msg.name) s.players[from].name = this.shownName(msg.name);
    s.players[from].ready = msg.ready;
    if (from === 0 && s.me !== 0 && msg.cfg && s.log.length === 0 && !s.ready) s.spellCfg = cloneSpellConfig(msg.cfg);
    if (from === 0 && s.me !== 0 && msg.limit !== undefined && s.log.length === 0 && !s.ready) s.turnLimit = sanitizeTurnLimit(msg.limit);
    if (from === 0 && s.me !== 0 && msg.mode && s.log.length === 0 && !s.ready) s.gameMode = msg.mode;
    // Pluie de sorts, Blitz : sorts activés d'office, même si l'hôte envoie autre chose.
    if (from === 0 && s.me !== 0 && s.log.length === 0 && !s.ready && modeForcesSpells(s.gameMode)) s.spellCfg.enabled = true;

    // Jeu de pièces
    if (from === 0 && s.me !== 0 && msg.set) {
      const h = setHash(msg.set);
      if (!s.pieceSet || setHash(s.pieceSet) !== h) {
        if (s.log.length > 0 || s.ready) {
          this.emit({ type: 'error', message: 'Le jeu de pièces de l’hôte a changé en cours de partie.' });
          return;
        }
        if (s.refusedHash !== h && !(s.proposedSet && setHash(s.proposedSet) === h)) {
          s.pieceSet = null;
          s.proposedSet = msg.set;
          s.placement = [];
          if (!this.autoAccept()) this.emit({ type: 'set-proposed' });
        }
      }
    }
    // Désavantage de la partie (l'hôte décide, comme le mode) : adopté tant que je n'ai ni joué ni validé mon placement.
    if (from === 0 && s.me !== 0 && msg.hc !== undefined && s.log.length === 0 && !s.ready && !sameJson(msg.hc, s.handicap ?? null)) {
      const refusal = this.handicapRefusal(msg.hc, msg.set ?? s.pieceSet ?? s.proposedSet, this.playerCount);
      if (refusal) {
        this.emit({ type: 'error', message: `Désavantage invalide reçu de l’hôte (${refusal}) : message ignoré.` });
        return;
      }
      if (msg.hc) s.handicap = cleanHandicap(msg.hc);
      else delete s.handicap;
      const removed = this.removedOf(s.me);
      s.placement = s.placement.filter((p) => !removed.has(p.pieceId)); // une pièce qui m'est retirée ne reste pas posée
      if (s.admiral && removed.has(s.admiral)) s.admiral = null; // ni désignée comme amiral
    }
    if (s.me === 0) {
      s.players[from].setHash = msg.setHash;
      if (msg.setHash === this.mySetHash) s.players[from].refused = false;
    }
    if (from === 0 && s.firstPlayer === null && msg.firstPlayer !== null && s.me !== 0 && s.pieceSet && s.launched && msg.firstPlayer < this.playerCount && this.modeFits) s.firstPlayer = msg.firstPlayer;

    // Nouvelle partie apprise par ce 'sync' (revanche manquée) : le jeu proposé passe par la même règle d'acceptation.
    if (s.proposedSet && s.refusedHash === null) this.autoAccept();

    const stalled = this.mergeLog(msg.log, from);
    if (s.pending && s.pending.n < s.log.length) s.pending = null;
    // Mon action en attente n'est plus jouable d'après le journal (ordre, cible) : on l'abandonne.
    if (s.pending && (this.attackerOf(s.pending.n) !== s.me || this.targetBlocked(s.pending.target))) {
      s.pending = null;
      this.emit({ type: 'error', message: 'Ton coup en attente n’était plus valable après la resynchronisation : il est annulé.' });
    }

    this.maybeStart();
    this.changed();

    // Il me manque des tours que l'autre n'a pas inclus : je redemande (il connaît maintenant ma longueur).
    const minN = msg.log.length ? Math.min(...msg.log.map((t) => t.n)) : theirLen;
    const needMore = theirLen > s.log.length && minN > s.log.length;
    // Action visant ma grille jamais reçue : on la traite maintenant.
    if (msg.pending && msg.pending.target === s.me && msg.pending.n === s.log.length) this.onAction(msg.pending.n, from, msg.pending.action);
    // Mon action jamais reçue par sa cible : je la renvoie.
    if (s.pending && s.pending.n === s.log.length && s.pending.target === from && theirLen <= s.pending.n) {
      this.send({ t: 'action', n: s.pending.n, target: s.pending.target, action: s.pending.action }, from);
    }
    // Celui qui me parle a du retard : je lui envoie la suite sans qu'il la demande.
    const theyLag = theirLen < s.log.length && !msg.ask;
    if (msg.ask || needMore || theyLag) this.sendSync(from, needMore && !msg.ask);
    // Renvoi : je renvoie à son lanceur le résultat privé de mes tirs renvoyés (il ignore ce qu'il a déjà).
    this.resendReflects(from, theirLen);
    // Un tour que seul un autre joueur peut me donner : je le lui demande.
    if (stalled) {
      const who = stalled.target === s.me ? stalled.by : this.authorityOf(stalled);
      if (who !== from && who !== s.me && this.isOnline(who)) this.sendSync(who, true);
    }
  }

  /**
   * Complète le journal avec les tours manqués, sans faire confiance à l'autre. Retourne
   * le premier tour qu'on ne peut pas prendre de cet expéditeur (il faut le demander à
   * celui qui l'a calculé), ou null.
   */
  private mergeLog(theirs: PublicTurn[], from: PlayerIndex): PublicTurn | null {
    const s = this.state;
    if (s.firstPlayer === null || !this.catalog) return null;
    for (const turn of [...theirs].sort((a, b) => a.n - b.n)) {
      if (turn.n < s.log.length) continue;
      if (turn.n > s.log.length) break;
      if (this.winner !== null) break;
      const v = this.acceptTurn(turn, from);
      if (v === 'wait') return turn;
      if (v === 'invalid') break;
    }
    return null;
  }

  /** Qui peut me donner le tour `turn` : la cible (qui l'a calculé), ou le lanceur pour un sort sur lui-même. */
  private authorityOf(turn: PublicTurn): PlayerIndex {
    return turn.target;
  }

  /** Vérifie un tour reçu (hors ma grille) : bon joueur, bonne cible, bon sort. */
  private turnError(turn: PublicTurn): string | null {
    const s = this.state;
    const n = turn.n;
    // Positions (cases, bords, lignes, distances) à vérifier contre la grille de CETTE partie.
    if (!isValidAction(turn.action, this.gridSize) || !isValidResult(turn.result, this.gridSize)) return 'position hors de la grille';
    if (turn.by !== this.attackerOf(n)) return 'mauvais joueur';
    if (turn.by >= this.playerCount || turn.target >= this.playerCount) return 'joueur inconnu';
    const alive = alivePlayersAt(s.log, n, this.playerCount);
    if (!alive.includes(turn.by)) return 'joueur éliminé';
    const own = isOwnAction(turn.action);
    if (own !== (turn.target === turn.by)) return 'cible incohérente';
    // Amiral : « amiral coulé » n'existe que dans ce mode, et une élimination y passe toujours par l'amiral.
    if (turn.result.kind === 'claim' && turn.result.admiral === true && s.gameMode !== 'admiral') return 'amiral hors du mode Amiral';
    if (turn.result.kind === 'claim' && turn.result.eliminated === true && s.gameMode === 'admiral' && turn.result.admiral !== true) return 'élimination sans amiral coulé';
    if (turn.action.kind === 'claim' && turn.result.kind === 'claim' && turn.result.shield) {
      const c = turn.action.claim;
      const armored = s.pieceSet?.entries.some((e) => e.armored === true && e.shape === c.shape && e.color === c.color);
      if (!armored) return 'bouclier sur une pièce non blindée';
    }
    if (turn.action.kind === 'pass' && !s.sandbox && !(this.turnLimit > 0 && this.clockAppliesTo(turn.by))) return 'pas de chrono dans cette partie';
    if (!this.modeFits && !s.sandbox) return 'mode incompatible avec le nombre de joueurs';
    if (!own) {
      if (!alive.includes(turn.target)) return 'cible éliminée';
      if (sameTeam(s.gameMode, turn.by, turn.target)) return 'coéquipier visé';
      const forced = this.forcedTargetOf(n);
      if (forced !== null && forced !== turn.target) return 'cible imposée par Diversion non respectée';
    }
    if (turn.action.kind === 'spell' && turn.action.spell !== 'self' && turn.action.spell !== 'hidden') {
      const def = spellDef(turn.action.spell);
      if (!def) return 'sort inconnu';
      if (!s.spellCfg.enabled) return 'sorts désactivés dans cette partie';
      if (!this.spellPool.includes(def.id)) return 'sort non autorisé dans cette partie';
      if ((def.minPlayers ?? 2) > this.playerCount) return 'sort réservé aux parties à plus de joueurs';
      if (minAliveFor(def.id) > alive.length) return 'sort sans effet avec si peu de joueurs en jeu';
      if (def.id === 'freeze' && this.frozenAt(n).includes(turn.target)) return 'joueur déjà gelé';
      if (def.id === 'front' && frontArmedAt(s.log, n, turn.by)) return 'Tir de face déjà armé';
      if (def.id === 'insurance' && insuranceArmedAt(s.log, n, turn.by)) return 'Assurance déjà active';
      if (def.id === 'echo' && lastSpellTurnAt(s.log, n, turn.by) === null) return 'Écho sans sort lancé avant';
      if (def.param === 'player') {
        const who = turn.action.who;
        if (who === undefined || who === turn.by || who >= this.playerCount || !alive.includes(who)) return 'joueur désigné invalide';
      }
    }
    // Tir de face : seulement juste après un Tir de face lancé par le même joueur, dans ce tour
    if (turn.action.kind === 'shot' && turn.action.front && !frontArmedAt(s.log, n, turn.by)) return 'tir de face sans sort armé';
    // Renvoi : seulement un tir, seulement si le sort existe dans la partie et si la cible a pu l'armer
    if (isReflected(turn.result)) {
      if (!isReflectableAction(turn.action)) return 'Renvoi sur autre chose qu’un tir';
      if (!s.spellCfg.enabled || !this.spellPool.includes('reflect')) return 'Renvoi absent de la partie';
      if (!this.reflectPossibleAt(turn.target, n)) return 'Renvoi sans sort secret lancé avant';
    }
    // Munitions limitées : le Tir de face compte pour 1 tir (comme spellBlocked)
    if (turn.action.kind === 'spell' && turn.action.spell === 'front' && s.gameMode === 'ammo' && ammoLeft(s.log, turn.by, this.gridSize) < 1) return 'plus assez de munitions';
    // Règles du mode de jeu
    if (turn.action.kind === 'pass') {
      // tour passé par le chrono (ou le mode test) : déjà validé plus haut, toujours permis
    } else if (isPass(turn)) {
      if (s.gameMode !== 'ammo') return 'passage interdit dans ce mode';
      if (ammoLeft(s.log, turn.by, this.gridSize) > 0) return 'passage alors qu’il reste des munitions';
    } else if (s.gameMode === 'ammo' && lasersIn(turn.action) > ammoLeft(s.log, turn.by, this.gridSize)) return 'plus assez de munitions';
    return null;
  }

  /** Joueurs gelés (qui sauteront leur prochain tour) au moment du tour n. */
  frozenAt(n: number): PlayerIndex[] {
    const f = this.state.firstPlayer;
    return f === null ? [] : orderAt(f, this.state.log, n, this.playerCount, RULES, this.orderOpts).frozen;
  }

  isFrozen(i: PlayerIndex): boolean {
    return this.frozenAt(this.state.log.length).includes(i);
  }

  /** Qui jouerait juste après moi si je jouais un coup ordinaire maintenant (null hors de mon tour). */
  get nextAfterMe(): PlayerIndex | null {
    const s = this.state;
    const f = s.firstPlayer;
    if (f === null || !this.isMyTurn) return null;
    const probe: PublicTurn = { n: s.log.length, by: s.me, target: s.me, action: { kind: 'spell', spell: 'self' }, result: { kind: 'spell', spell: 'self' } };
    return attackerAt(f, [...s.log, probe], s.log.length + 1, RULES, this.playerCount, this.orderOpts);
  }

  /** Adversaires que ce sort peut viser maintenant (vivants, Diversion, pas déjà gelé pour Gel). */
  targetChoices(spellId: string): PlayerIndex[] {
    return this.aliveOpponents.filter((i) => !this.targetBlocked(i) && !(spellId === 'freeze' && this.isFrozen(i)));
  }

  /** Joueurs que Relais / Diversion peuvent désigner utilement (vivants, pas moi, pas celui qui jouerait de toute façon ensuite). */
  whoChoices(spellId: string): PlayerIndex[] {
    const next = this.nextAfterMe;
    return this.aliveOpponents.filter((i) => {
      if ((spellId === 'relay' || spellId === 'divert') && i === next) return false;
      // Équipes : Diversion n'oblige jamais à viser son coéquipier (elle serait sans effet)
      if (spellId === 'divert' && next !== null && this.isTeammate(i, next)) return false;
      return true;
    });
  }

  /**
   * Ajoute le tour n (= longueur du journal) reçu de `from`.
   *  - 'ok' : ajouté ;
   *  - 'invalid' : incohérent (mauvais joueur, cible, sort…), signalé et ignoré ;
   *  - 'wait' : `from` n'est pas habilité à me le donner (seul celui qui a calculé le tour,
   *    la cible, fait foi ; un tour visant ma grille doit venir de son auteur), ou il est
   *    masqué : il faudra le demander à la bonne personne.
   */
  private acceptTurn(turn: PublicTurn, from: PlayerIndex): 'ok' | 'invalid' | 'wait' {
    const s = this.state;
    const err = this.turnError(turn);
    if (err) {
      this.emit({ type: 'error', message: `Journal incohérent reçu de ${this.nameOf(from)} (${err}) : ignoré.` });
      return 'invalid';
    }
    const hidden = turn.action.kind === 'spell' && turn.action.spell === 'hidden';
    if (turn.by === s.me) {
      // J'étais l'attaquant : je reprends le résultat calculé par la cible, à condition
      // qu'il vienne bien d'ELLE et qu'il réponde à MON action (et qu'il ne soit pas masqué).
      if (hidden || from !== turn.target) return 'wait';
      if (s.pending && s.pending.n !== turn.n) return 'wait';
      const snitchErr = this.snitchError(turn);
      if (snitchErr) {
        // `pending` reste en place : la partie attend une réponse valide (ou « Renvoyer »)
        this.emit({ type: 'error', message: `Journal incohérent reçu de ${this.nameOf(from)} (${snitchErr}) : ignoré.` });
        return 'invalid';
      }
      if (s.pending && (!sameJson(s.pending.action, turn.action) || s.pending.target !== turn.target)) {
        this.emit({ type: 'error', message: `Journal incohérent reçu de ${this.nameOf(from)} (action différente) : ignoré.` });
        return 'invalid';
      }
      const entry: TurnEntry = { n: turn.n, by: turn.by, target: turn.target, action: turn.action, result: turn.result };
      s.log.push(entry);
      this.afterMine(entry);
      if (isReflected(entry.result)) this.reflectBack(entry); // Renvoi : mon tir repart sur MA grille
      if (s.pending?.n === turn.n) {
        s.pending = null;
        this.emit({ type: 'outcome', entry });
      }
      return 'ok';
    }
    if (turn.target === s.me) {
      // Ma grille est visée : je recalcule moi-même (il me faut l'action complète, venant de l'attaquant).
      if (hidden || from !== turn.by) return 'wait';
      const entry = this.resolve(turn.n, turn.by, turn.action);
      s.log.push(entry);
      this.broadcastTurn(entry);
      this.emit({ type: 'incoming', entry });
      this.afterEliminations(entry);
      return 'ok';
    }
    // Tour entre deux autres joueurs : je ne l'accepte que de celui qui l'a calculé (la cible) ;
    // sort d'un autre joueur sur lui-même : de lui seul (cible = lanceur).
    if (from !== this.authorityOf(turn)) return 'wait';
    const entry: TurnEntry = { n: turn.n, by: turn.by, target: turn.target, action: turn.action, result: turn.result };
    if (turn.target === turn.by) entry.result = this.ownResult(turn.n, turn.action); // jamais de confiance : je recalcule
    s.log.push(entry);
    this.afterOthers(entry);
    this.emit(entry.action.kind === 'pass' ? { type: 'timeout', entry } : { type: 'turn', entry });
    this.afterEliminations(entry);
    return 'ok';
  }

  private afterEliminations(entry: TurnEntry): void {
    if (entry.result.kind === 'claim' && entry.result.ok && entry.result.eliminated) this.emit({ type: 'eliminated', player: entry.target });
  }

  private maybeStart(): void {
    const s = this.state;
    if (s.me === 0 && s.launched && s.ready && s.firstPlayer === null && s.pieceSet && s.players.length >= 2 && this.othersReady && this.modeFits) {
      s.firstPlayer = Math.min(this.playerCount - 1, Math.floor(this.random() * this.playerCount)) as PlayerIndex;
      this.send({ t: 'start', firstPlayer: s.firstPlayer }, 'all');
      this.emit({ type: 'started', firstPlayer: s.firstPlayer });
    }
  }

  private onTurn(turn: PublicTurn, from: PlayerIndex): void {
    const s = this.state;
    if (turn.n < s.log.length) return; // déjà connu
    if (turn.n > s.log.length) {
      this.sendSync(from, true); // il me manque des tours
      return;
    }
    if (this.phase !== 'playing' || !this.catalog) return;
    const v = this.acceptTurn(turn, from);
    if (v === 'ok') {
      if (s.pending && s.pending.n < s.log.length) s.pending = null;
      this.changed();
    } else if (v === 'wait') {
      // seul celui qui a calculé ce tour peut me le donner : je le lui demande
      const who = turn.target === s.me ? turn.by : this.authorityOf(turn);
      if (who !== from && who !== s.me) this.sendSync(who, true);
    }
  }

  private onAction(n: number, from: PlayerIndex, action: Action): void {
    const s = this.state;
    if (n < s.log.length) {
      const prev = s.log[n];
      if (prev.by === from && prev.target === s.me) this.send({ t: 'turn', turn: PlayerSession.redactFor(prev, from) }, from);
      return;
    }
    if (n > s.log.length) {
      // l'autre est en avance : il me manque des tours, je demande une resynchronisation
      this.sendSync(from, true);
      return;
    }
    if (this.phase !== 'playing') return;
    if (action.kind === 'pass') return; // un tour passé n'est jamais une action à résoudre
    if (action.kind === 'spell' && (action.spell === 'hidden' || action.spell === 'self')) return; // jamais une action à résoudre
    const probe: PublicTurn = { n, by: from, target: s.me, action, result: probeResult(action) };
    const err = this.turnError(probe);
    if (err) {
      this.emit({ type: 'error', message: `Action refusée de ${this.nameOf(from)} (${err}).` });
      this.sendSync(from, true); // qu'il se resynchronise et abandonne ce coup s'il n'est plus valable
      return;
    }
    const entry = this.resolve(n, from, action);
    s.log.push(entry);
    this.broadcastTurn(entry);
    this.emit({ type: 'incoming', entry });
    this.afterEliminations(entry);
    this.changed();
  }

  /** Calcule le résultat d'une action visant MON plateau. */
  private resolve(n: number, by: PlayerIndex, action: Action): TurnEntry {
    const s = this.state;
    const cat = this.catalog!;
    const sunk = this.mySunk;
    const target = s.me;
    if (action.kind === 'pass') return { n, by, target: by, action, result: { kind: 'pass' } };
    if (action.kind === 'shot' && this.takeReflect(action)) return { n, by, target, action, result: { kind: 'shot', reflected: true } }; // Renvoi (tirs multiples : resolveSpell)
    if (action.kind === 'shot') {
      if (action.front) {
        const shot = this.fireFront(action.edge, sunk);
        return { n, by, target, action, result: shotResult(shot.shots[0]), secret: { hits: shot.hits, path: shot.paths[0], paths: shot.paths } };
      }
      const shot = this.fire([action.edge], sunk);
      return { n, by, target, action, result: shotResult(shot.shots[0]), secret: { hits: shot.hits, path: shot.paths[0], paths: shot.paths, ...(shot.warped ? { warp: shot.warped } : {}) } };
    }
    if (action.kind === 'spell') return this.resolveSpell(n, by, action, sunk);
    let check = checkClaim(s.placement, sunk, action.claim, cat, RULES, this.myShieldBroken);
    if (s.fx.camouflage) {
      s.fx.camouflage = false;
      check = { ok: false };
    }
    let eliminated = false;
    // Amiral : couler mon amiral m'élimine tout de suite (mes autres pièces ne comptent plus) ; tant qu'il flotte, je reste en jeu.
    const admiral = this.admiral;
    const admiralSunk = !!admiral && check.ok && !check.shield && check.pieceId === admiral;
    if (check.ok && check.pieceId && !check.shield) eliminated = admiral ? admiralSunk : this.myPieces.every((p) => p.id === check.pieceId || sunk.has(p.id));
    return {
      n,
      by,
      target,
      action,
      result: admiralSunk ? { kind: 'claim', ok: true, eliminated: true, admiral: true } : eliminated ? { kind: 'claim', ok: true, eliminated: true } : check.shield ? { kind: 'claim', ok: true, shield: true } : { kind: 'claim', ok: check.ok },
      secret: { hits: [], path: [], sunkId: check.ok && !check.shield ? check.pieceId : undefined, shieldId: check.shield ? check.pieceId : undefined },
    };
  }

  /**
   * Un ou plusieurs tirs sur mon plateau, avec les effets Brume (grille vue comme vide), Leurre (fausse
   * couleur sur le premier laser) et Miroir truqué (fausse sortie, vraisemblable, sur le premier laser qui
   * annonce une couleur : sans couleur, le laser est allé tout droit et une autre sortie trahirait la ruse,
   * l'effet reste donc armé ; voir fakeExit).
   */
  private fire(edges: Edge[], sunk: Set<string>) {
    const s = this.state;
    const cat = this.catalog!;
    const removed = RULES.sunkPiecesAreRemoved ? sunk : new Set<string>();
    const fx = s.fx;
    const grid = fx.fog ? buildGrid([], cat) : buildGrid(s.placement, cat, removed);
    const palette = [...new Set(this.myPieces.map((p) => p.color))]; // Leurre : jamais la couleur d'une pièce « au port » (désavantage public)
    const shots: { exit: Edge; colors: string[]; ghosts?: number }[] = [];
    const paths: { x: number; y: number }[][] = [];
    const hits: string[] = [];
    let warped: { i: number; exit: Edge } | undefined;
    edges.forEach((edge, i) => {
      const res = traceLaser(grid, edge);
      let colors = res.hits.map((id) => pieceDef(id, cat)?.color).filter((c): c is string => !!c);
      if (fx.decoy && i === 0 && palette.length) colors = [...colors, palette[Math.floor(this.random() * palette.length)]];
      let exit = res.exit;
      const fake = fx.warp && !warped && colors.length ? this.fakeExit(edge, res.exit, colors, cat) : null;
      if (fake) {
        exit = fake;
        warped = { i, exit: res.exit };
      }
      // Fantômes traversés : seulement leur nombre, jamais leur couleur. Sous Brume la grille est vide : rien.
      shots.push(res.ghosts.length ? { exit, colors, ghosts: res.ghosts.length } : { exit, colors });
      paths.push(res.path);
      hits.push(...res.hits);
    });
    fx.fog = false;
    fx.decoy = false;
    if (warped) fx.warp = false;
    return { shots, paths, hits, warped };
  }

  /**
   * Miroir truqué : fausse sortie tirée au hasard, autre que la vraie, et VRAISEMBLABLE pour ce qui est
   * annoncé (sinon null : l'effet reste armé). Une seule couleur = une seule pièce touchée (une pièce n'est
   * annoncée qu'une fois) : le laser a pu revenir au départ (face plate) ou partir sur un côté
   * perpendiculaire (miroir), pas ressortir en face ni ailleurs sur son côté d'entrée ; et si aucune de mes
   * pièces de cette couleur n'a de demi-case, seul le retour au départ est possible : pas de mensonge. Avec
   * deux couleurs ou plus, tout bord est possible.
   */
  private fakeExit(entry: Edge, real: Edge, colors: string[], cat: Catalog): Edge | null {
    const all: Edge[] = [];
    let sides: readonly Edge['side'][] = ['top', 'bottom', 'left', 'right'];
    if (colors.length === 1) {
      const mirrored = this.myPieces.some((p) => p.color === colors[0] && !!cat.shapes[p.shape]?.parts.some((x) => x.corner));
      if (!mirrored) return null;
      sides = entry.side === 'top' || entry.side === 'bottom' ? ['left', 'right'] : ['top', 'bottom'];
      all.push(entry);
    }
    for (const side of sides) for (let index = 0; index < cat.size; index++) all.push({ side, index });
    const options = all.filter((e) => !sameEdge(e, real));
    return options.length ? options[Math.min(options.length - 1, Math.floor(this.random() * options.length))] : null;
  }

  /** Grille vue par un tir spécial (Tir de face, Laser perçant, Télémètre) : Brume = grille vide, et elle est consommée. */
  private shotGrid(sunk: Set<string>) {
    const s = this.state;
    const cat = this.catalog!;
    const grid = s.fx.fog ? buildGrid([], cat) : buildGrid(s.placement, cat, RULES.sunkPiecesAreRemoved ? sunk : new Set<string>());
    s.fx.fog = false;
    return grid;
  }

  /**
   * Laser perçant sur mon plateau : tout droit d'un bord à l'autre, couleurs des pièces traversées dans
   * l'ordre (voir tracePierce). Brume : grille vide, rien d'annoncé (consommée). Leurre et Miroir truqué :
   * sans effet (une fausse couleur fausserait l'ordre, une fausse sortie se verrait) et conservés.
   */
  private firePierce(edge: Edge, sunk: Set<string>) {
    const cat = this.catalog!;
    const res = tracePierce(this.shotGrid(sunk), edge);
    const colors = res.hits.map((id) => pieceDef(id, cat)?.color).filter((c): c is string => !!c);
    const shot: ShotOutcome = res.ghosts.length ? { exit: res.exit, colors, ghosts: res.ghosts.length } : { exit: res.exit, colors };
    return { shots: [shot], paths: [res.path], hits: res.hits };
  }

  /**
   * Télémètre sur mon plateau : un tir ordinaire (traceLaser) qui annonce en plus la longueur du trajet
   * (pathLength). Brume : grille vide (consommée). Leurre et Miroir truqué : sans effet (une fausse couleur
   * ou une fausse sortie pourrait contredire la longueur) et conservés.
   */
  private fireRange(edge: Edge, sunk: Set<string>) {
    const cat = this.catalog!;
    const res = traceLaser(this.shotGrid(sunk), edge);
    const colors = res.hits.map((id) => pieceDef(id, cat)?.color).filter((c): c is string => !!c);
    const len = pathLength(res.path);
    const shot: ShotOutcome = res.ghosts.length ? { exit: res.exit, colors, ghosts: res.ghosts.length, len } : { exit: res.exit, colors, len };
    return { shots: [shot], paths: [res.path], hits: res.hits };
  }

  /**
   * Tir de face sur mon plateau : la première pièce de la ligne, par sa couleur et sa distance
   * (voir traceFront). Mêmes pièces visibles qu'un tir normal (coulées retirées selon
   * RULES.sunkPiecesAreRemoved, fantômes traversés). Brume : grille vue vide, donc « rien touché »
   * (l'effet est consommé). Leurre : sans effet sur un tir de face (il n'annonce qu'une couleur, une
   * fausse couleur donnerait aussi une fausse distance) et conservé pour le prochain tir ordinaire.
   * Pièce blindée : aucun effet (le tir ne fait que renseigner).
   */
  private fireFront(edge: Edge, sunk: Set<string>) {
    const s = this.state;
    const cat = this.catalog!;
    const removed = RULES.sunkPiecesAreRemoved ? sunk : new Set<string>();
    const grid = s.fx.fog ? buildGrid([], cat) : buildGrid(s.placement, cat, removed);
    const res = traceFront(grid, edge);
    s.fx.fog = false;
    const color = res.hit ? pieceDef(res.hit.pieceId, cat)?.color : undefined;
    const front = res.hit && color ? { color, dist: res.hit.dist } : null;
    const shot: { exit: Edge; colors: string[]; ghosts?: number; front: { color: string; dist: number } | null } = { exit: res.exit, colors: [], front };
    if (res.ghosts.length) shot.ghosts = res.ghosts.length;
    return { shots: [shot], paths: [res.path], hits: res.hit ? [res.hit.pieceId] : [] };
  }

  /** Dernier tour « sort secret » (self, hors passage) de `who` dans mon journal public avant le tour `before`, ou null. */
  private lastSelfTurn(who: PlayerIndex, before: number): number | null {
    const log = this.state.log;
    for (let i = Math.min(before, log.length) - 1; i >= 0; i--) {
      const e = log[i];
      if (e.by === who && e.action.kind === 'spell' && e.action.spell === 'self' && !isPass(e)) return e.n;
    }
    return null;
  }

  /**
   * Mouchard (sur ma grille) : mon dernier sort secret joué avant le tour `before`. Le numéro vient du
   * journal public ; le nom vient de `selfLog` (écrit avant l'envoi du tour), ou 'unknown' s'il manque
   * (ancienne sauvegarde, état perdu).
   */
  lastSecretSpell(before: number): { spell: string; n: number } | null {
    const n = this.lastSelfTurn(this.state.me, before);
    if (n === null) return null;
    const spell = this.state.selfLog[String(n)];
    const d = spell ? spellDef(spell) : undefined;
    return { spell: d && d.target === 'self' ? spell : 'unknown', n };
  }

  /** Lanceur : la réponse du Mouchard doit être présente et désigner le vrai dernier sort secret de la cible. */
  private snitchError(turn: PublicTurn): string | null {
    const r = turn.result;
    if (r.kind !== 'spell') return null;
    if (r.countered) return this.lastSelfTurn(turn.target, turn.n) === null ? 'Contre-espionnage : la cible n’a lancé aucun sort secret' : null;
    if (r.spell !== 'snitch') return null;
    if (r.last === undefined) return 'Mouchard : réponse sans résultat';
    const expected = this.lastSelfTurn(turn.target, turn.n);
    if (r.last === null) return expected === null ? null : 'Mouchard : la cible a bien lancé un sort secret';
    if (expected !== r.last.n) return 'Mouchard : mauvais tour de sort secret';
    if (r.last.spell !== 'unknown' && !this.spellPool.includes(r.last.spell)) return 'Mouchard : sort absent de la partie';
    return null;
  }

  private resolveSpell(n: number, by: PlayerIndex, a: SpellAction, sunk: Set<string>): TurnEntry {
    const s = this.state;
    const cat = this.catalog!;
    const target = s.me;
    const grid = buildGrid(s.placement, cat, RULES.sunkPiecesAreRemoved ? sunk : new Set<string>());
    const size = cat.size;
    const done = (r: Omit<SpellResult, 'kind' | 'spell'>, secret?: TurnEntry['secret']): TurnEntry => ({ n, by, target, action: a, result: { kind: 'spell', spell: a.spell, ...r }, secret });
    const sdef = spellDef(a.spell);
    if (s.fx.counterspy && sdef?.target === 'opp' && sdef.visibility === 'private') {
      s.fx.counterspy = false; // Contre-espionnage : le sort privé ne donne rien (rien volé, détruit ni mis sous silence), l'effet est consommé
      return done({ countered: true });
    }
    const scan = (cells: { r: number; c: number }[]) => done({ count: occupiedCells(grid, cells).length, colors: colorsIn(grid, cat, cells) });
    switch (a.spell) {
      case 'reveal': {
        const cell = { r: a.r ?? 0, c: a.c ?? 0 };
        const col = cellColor(grid, cat, cell);
        return done({ occ: !!col, colors: col ? [col] : [] });
      }
      case 'radar':
        return done({ count: occupiedCells(grid, lineCells(a.axis ?? 'row', a.index ?? 0, size)).length });
      case 'prisme':
        return done({ colors: colorsIn(grid, cat, lineCells(a.axis ?? 'row', a.index ?? 0, size)) });
      case 'sonar':
        return scan(zoneCells(a.r ?? 0, a.c ?? 0, size));
      case 'diag':
        return done({ count: occupiedCells(grid, diagCells(a.opt as DiagName, size)).length });
      case 'half':
        return done({ count: occupiedCells(grid, halfCells(a.opt as HalfName, size)).length });
      case 'colorscan': {
        let count = 0;
        for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) if (cellColor(grid, cat, { r, c }) === a.color) count++;
        return done({ count });
      }
      case 'hint': {
        const all: { r: number; c: number }[] = [];
        for (let r = 0; r < grid.length; r++) for (let c = 0; c < grid[r].length; c++) if (grid[r][c]) all.push({ r, c });
        if (!all.length) return done({ count: 0 });
        const cell = all[Math.floor(this.random() * all.length)];
        return done({ r: cell.r, c: cell.c, colors: [cellColor(grid, cat, cell)!] });
      }
      case 'double':
      case 'salve':
      case 'rafale': {
        if (this.takeReflect(a)) return done({ reflected: true });
        const shot = this.fire(a.edges ?? [], sunk);
        return done({ shots: shot.shots }, { hits: shot.hits, path: shot.paths[0] ?? [], paths: shot.paths, ...(shot.warped ? { warp: shot.warped } : {}) });
      }
      case 'pierce':
      case 'range': {
        if (this.takeReflect(a)) return done({ reflected: true });
        const edge = (a.edges ?? [])[0];
        const shot = a.spell === 'pierce' ? this.firePierce(edge, sunk) : this.fireRange(edge, sunk);
        return done({ shots: shot.shots }, { hits: shot.hits, path: shot.paths[0] ?? [], paths: shot.paths });
      }
      case 'mirrors':
        return done({ count: mirrorCells(grid, lineCells(a.axis ?? 'row', a.index ?? 0, size)).length });
      case 'bounce':
        // Ce n'est pas un tir : la vraie grille (ni Brume, ni Leurre, ni Renvoi), tous les contacts du laser
        return done({ count: a.edge ? traceLaser(grid, a.edge).events.length : 0 });
      case 'loupe':
        return done({ cells: blockCells(a.r ?? 0, a.c ?? 0, size).map((cell) => ({ ...cell, color: cellColor(grid, cat, cell) })) });
      case 'histo': {
        const counts = Array.from({ length: size }, (_, i) => occupiedCells(grid, lineCells(a.opt === 'col' ? 'col' : 'row', i, size)).length);
        return done({ counts });
      }
      case 'ring':
        return done({ count: occupiedCells(grid, ringCells(size)).length });
      case 'center':
        return done({ count: occupiedCells(grid, centerCells(size)).length });
      case 'spy':
        return done({ count: Math.min(s.spells.length, 1000) });
      case 'snitch':
        return done({ last: this.lastSecretSpell(n) });
      case 'sabotage':
      case 'steal': {
        if (!s.spells.length) return done({ got: null });
        const got = s.spells.splice(Math.floor(this.random() * s.spells.length), 1)[0];
        return done({ got });
      }
      case 'silence':
        s.silenced = true;
        return done({});
      default: // freeze
        return done({});
    }
  }

  /** Résultat (vérifiable par tous) d'un sort que le lanceur résout lui-même. */
  private ownResult(n: number, a: Action): Result {
    if (a.kind === 'pass') return { kind: 'pass' };
    if (a.kind !== 'spell') return { kind: 'claim', ok: false };
    if (a.spell === 'addpiece') {
      const set = this.state.pieceSet;
      const ok = !!set && !!a.shape && !!a.color && catalogOf(set).pieces.some((b) => b.shape === a.shape && b.color === a.color);
      return { kind: 'spell', spell: 'addpiece', piece: ok ? { id: `x${n}.${a.shape}.${a.color}`, shape: a.shape!, color: a.color! } : null };
    }
    return { kind: 'spell', spell: a.spell };
  }

  private resolveOwn(n: number, a: Action): TurnEntry {
    return { n, by: this.state.me, target: this.state.me, action: a, result: this.ownResult(n, a) };
  }

  /** Suites d'un tour d'un AUTRE joueur qui ne vise pas ma grille. */
  private afterOthers(entry: TurnEntry): void {
    const s = this.state;
    const a = entry.action;
    if (a.kind !== 'spell') return;
    // Silence général : tous les adversaires du lanceur (en Équipes, pas son coéquipier)
    if (a.spell === 'silenceall' && this.isAlive(s.me) && !this.isTeammate(entry.by)) s.silenced = true;
  }

  // ---------- sorts ----------

  /** Sorts qui peuvent apparaître dans cette partie (réglages de l'hôte et nombre de joueurs). */
  get spellPool(): string[] {
    const allowed = spellsFor(this.playerCount).map((d) => d.id);
    return this.state.spellCfg.pool.filter((id) => allowed.includes(id));
  }

  /** Tire un sort au hasard dans la liste des sorts autorisés. */
  private gain(): void {
    const pool = this.spellPool;
    if (!pool.length) return;
    const id = pool[Math.floor(this.random() * pool.length)];
    this.state.spells.push(id);
    this.emit({ type: 'spell-gained', spell: id });
  }

  /** Suites d'un de MES tours une fois son résultat connu : sorts gagnés, carnet mis à jour. */
  private afterMine(entry: TurnEntry): void {
    const s = this.state;
    const cfg = s.spellCfg;
    const lastIdx = s.log.length - 1;
    const keeps = s.log[lastIdx] === entry && keepsTurnAt(s.log, lastIdx);
    if (!keeps) s.silenced = false; // le Silence ne dure que jusqu'à la fin de mon tour : un coup qui garde la main ne le lève pas
    if (cfg.enabled && !isPass(entry)) {
      const mine = s.log.filter((e, i) => e.by === s.me && !isPass(e) && !keepsTurnAt(s.log, i)).length; // ni un tour passé, ni Gel / Tir de face / Assurance / déclaration fausse assurée (ils ne prennent pas le tour)
      // Gel, Tir de face, Assurance, déclaration fausse assurée : le compte n'a pas bougé, pas de sort gagné « à ce tour » une seconde fois.
      const free = keeps;
      if (!free && cfg.everyTurns > 0 && mine % cfg.everyTurns === 0) this.gain();
      if (!free && s.gameMode === 'rain' && mine % MODE_PARAMS.rainEvery === 0) this.gain(); // Pluie de sorts : un sort de plus tous les N de mes tours
      if (cfg.onSink && entry.result.kind === 'claim' && entry.result.ok && !entry.result.shield) this.gain(); // un bouclier brisé ne coule rien
    }
    const r = entry.result;
    if (r.kind !== 'spell' || r.countered) return; // contré : aucune information à noter
    if (r.spell === 'steal' && r.got && SPELL_IDS.includes(r.got)) s.spells.push(r.got);
    const who = String(entry.target);
    const notes = this.notesFor(entry.target);
    if (r.spell === 'loupe' && r.cells) {
      const marks = { ...notes.marks };
      for (const cell of r.cells) marks[cellKey(cell)] = cell.color ? 'x' : 'o';
      s.notes = { ...s.notes, [who]: { ...notes, marks } };
    }
    if (r.spell === 'reveal' && entry.action.kind === 'spell') {
      const k = cellKey({ r: entry.action.r ?? 0, c: entry.action.c ?? 0 });
      s.notes = { ...s.notes, [who]: { ...notes, marks: { ...notes.marks, [k]: r.occ ? 'x' : 'o' } } };
    }
    if (r.spell === 'hint' && r.r !== undefined && r.c !== undefined) {
      s.notes = { ...s.notes, [who]: { ...notes, marks: { ...notes.marks, [cellKey({ r: r.r, c: r.c })]: 'x' } } };
    }
  }

  /** Pourquoi je ne peux pas lancer ce sort maintenant (null = possible). */
  spellBlocked(id: string): string | null {
    const s = this.state;
    const def = spellDef(id);
    if (!def) return 'Sort inconnu.';
    if (!s.spellCfg.enabled) return 'Les sorts sont désactivés dans cette partie.';
    if (!this.isMyTurn || s.pending) return 'Seulement à ton tour.';
    if (s.silenced) return 'Tu es réduit au silence pour ce tour.';
    if (!s.spells.includes(id)) return 'Tu n’as pas ce sort.';
    if ((def.minPlayers ?? 2) > this.playerCount) return `Ce sort demande au moins ${def.minPlayers} joueurs.`;
    if (minAliveFor(id) > this.alivePlayers.length) return `Ce sort n’a plus d’effet : il faut au moins ${minAliveFor(id)} joueurs encore en jeu.`;
    if (id === 'revive' && this.mySunk.size === 0) return 'Aucune de tes pièces n’est coulée.';
    if (def.target === 'opp' && this.aliveEnemies.length === 0) return 'Plus personne à viser.';
    if (id === 'freeze' && this.targetChoices('freeze').length === 0) return 'Le joueur que tu pourrais viser est déjà gelé.';
    if (id === 'front') {
      if (this.frontArmed) return 'Ton tir de face est déjà armé : tire.';
      if (this.aliveEnemies.length === 0) return 'Plus personne à viser.';
      if (s.gameMode === 'ammo' && ammoLeft(s.log, s.me, this.gridSize) < 1) return 'Pas assez de munitions : le tir de face compte pour 1 tir.';
    }
    if (id === 'insurance' && this.insuranceArmed) return 'Assurance déjà active.';
    if (id === 'echo' && !this.echoSpell) return lastSpellTurnAt(s.log, s.log.length, s.me) === null ? 'Tu n’as encore lancé aucun sort dans cette partie.' : 'Ton dernier sort est inconnu de ce téléphone : rien à récupérer.';
    if (def.param === 'player' && this.whoChoices(id).length === 0) return 'Aucun joueur à désigner utilement.';
    if (s.gameMode === 'ammo' && laserCostOfSpell(id) > ammoLeft(s.log, s.me, this.gridSize)) return `Pas assez de munitions : ce sort tire ${laserCostOfSpell(id)} lasers.`;
    return null;
  }

  /**
   * Lance un sort (remplace le tir du tour, sauf Gel). `target` : joueur visé pour un sort
   * qui vise un adversaire ; `params.who` : joueur désigné (Relais, Diversion).
   * Retourne false si impossible.
   */
  cast(id: string, params: Partial<SpellAction> = {}, spot?: { r: number; c: number; rot: 0 | 1 | 2 | 3 }, target?: PlayerIndex): boolean {
    const def = spellDef(id);
    if (!def || this.spellBlocked(id)) return false;
    const s = this.state;
    const n = s.log.length;
    let action: SpellAction;
    let reviveId: string | null = null;
    let newSpot: Placement | null = null;
    let shuffled: Placement[] | null = null;
    let echoed: string | null = null;
    const to: PlayerIndex = def.target === 'opp' ? (target ?? this.targetChoices(id)[0] ?? this.opp) : s.me;
    if (def.target === 'opp' && (this.targetBlocked(to) || (id === 'freeze' && this.isFrozen(to)))) return false;
    if (def.target === 'self') {
      action = { kind: 'spell', spell: 'self' };
    } else if (id === 'echo') {
      // Écho public : tout le monde voit l'Écho, personne ne sait quel sort revient dans ma réserve.
      echoed = this.echoSpell;
      if (!echoed) return false;
      action = { kind: 'spell', spell: 'echo' };
    } else if (id === 'shuffle') {
      // Tempête publique : au plus 3 de mes pièces VIVANTES partent au hasard (rotation comprise) ;
      // les coulées restent coulées. Les autres ne voient que le nombre de pièces déplacées.
      const sunk = this.mySunk;
      const pool = this.state.placement.map((p) => p.pieceId).filter((pid) => !sunk.has(pid));
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(this.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const chosen = pool.slice(0, SHUFFLE_MAX);
      if (!chosen.length) return false;
      let current = this.alivePlacement();
      const moved: Placement[] = [];
      for (const pid of chosen) {
        const others = current.filter((p) => p.pieceId !== pid);
        const spot = randomSpot(others, this.catalog!, pid, () => this.random());
        if (!spot) return false;
        moved.push(spot);
        current = [...others, spot];
      }
      shuffled = moved;
      action = { kind: 'spell', spell: 'shuffle', count: moved.length };
    } else if (id === 'revive') {
      // Résurrection publique : tout le monde voit quelle pièce revient en jeu.
      const ids = [...this.mySunk];
      if (!ids.length) return false;
      reviveId = ids[Math.floor(this.random() * ids.length)];
      const placed = s.placement.find((p) => p.pieceId === reviveId);
      const rdef = pieceDef(reviveId, this.catalog!);
      if (!placed || !rdef) return false;
      // Les autres voient les cases où la pièce avait été coulée (ils la retirent de leur carnet).
      action = { kind: 'spell', spell: 'revive', shape: rdef.shape, color: rdef.color, cells: placementParts(placed, this.catalog!) };
      if (!isValidSpellAction(action as unknown as Record<string, unknown>, this.gridSize)) return false;
      // Elle revient TOUJOURS à un emplacement libre tiré au hasard (rotation comprise), que personne ne connaît.
      const spot = randomSpot(this.alivePlacement(), this.catalog!, reviveId, () => this.random());
      if (!spot) return false;
      newSpot = spot;
    } else {
      action = { ...params, kind: 'spell', spell: id } as SpellAction;
      if (!isValidSpellAction(action as unknown as Record<string, unknown>, this.gridSize)) return false;
      if (def.param === 'player') {
        const who = action.who;
        if (who === undefined || !this.whoChoices(id).includes(who)) return false;
      }
    }
    let added: Placement | null = null;
    if (id === 'addpiece') {
      added = this.addedPlacement(n, action, spot);
      if (!added) return false;
    }
    s.spells.splice(s.spells.indexOf(id), 1);
    if (echoed) {
      s.spells.push(echoed);
      s.selfLog[String(n)] = echoed; // journal privé : quel sort l'Écho a rendu (jamais envoyé)
    }
    if (added) s.placement = [...s.placement, added];
    if (shuffled) {
      const movedPlaced = shuffled;
      s.placement = s.placement.map((p) => movedPlaced.find((m) => m.pieceId === p.pieceId) ?? p);
    }
    if (reviveId) {
      s.revives.push({ n, id: reviveId });
      if (newSpot) {
        const moved = newSpot;
        s.placement = s.placement.map((p) => (p.pieceId === moved.pieceId ? moved : p));
      }
    }
    if (def.target === 'self') {
      if (!this.applySelf(id)) {
        s.spells.push(id);
        return false;
      }
      s.selfLog[String(n)] = id;
    }
    return this.act(action, to);
  }

  /** Mes pièces à flot (les pièces coulées ne bloquent plus leur emplacement). */
  alivePlacement(): Placement[] {
    const sunk = this.mySunk;
    return this.state.placement.filter((p) => !sunk.has(p.pieceId));
  }

  /** Placement du Renfort lancé au tour n, ou null s'il est invalide (pièce inconnue, hors grille, chevauchement). */
  private addedPlacement(n: number, action: SpellAction, spot?: { r: number; c: number; rot: 0 | 1 | 2 | 3 }): Placement | null {
    const set = this.state.pieceSet;
    if (!set || !spot || !action.shape || !action.color) return null;
    if (!catalogOf(set).pieces.some((b) => b.shape === action.shape && b.color === action.color)) return null;
    const def: PieceDef = armoredCopy({ id: `x${n}.${action.shape}.${action.color}`, shape: action.shape, color: action.color }, set);
    const cat = this.catalog!;
    const cand: Placement = { pieceId: def.id, r: spot.r, c: spot.c, rot: spot.rot };
    const full = { ...cat, pieces: [...cat.pieces, def] };
    // Le joueur ne superpose JAMAIS lui-même : aucune case commune avec une pièce, vivante ou coulée
    // (seuls les sorts au hasard posent sur une coulée). Test case par case : une vivante peut déjà
    // recouvrir une coulée après un Déménagement, donc on ne passe pas tout le plateau à validatePlacement.
    const taken = new Set<string>();
    for (const p of this.state.placement) for (const cell of placementCells(p, cat)) taken.add(`${cell.r},${cell.c}`);
    if (placementCells(cand, full).some((cell) => taken.has(`${cell.r},${cell.c}`))) return null;
    const errors = validatePlacement([...this.alivePlacement(), cand], full);
    return errors.length === 0 ? cand : null;
  }

  /** Effet d'un sort secret sur mon propre plateau. */
  private applySelf(id: string): boolean {
    const s = this.state;
    const rnd = () => this.random();
    switch (id) {
      case 'fog':
        s.fx.fog = true;
        return true;
      case 'decoy':
        s.fx.decoy = true;
        return true;
      case 'relocate': {
        const sunk = this.mySunk;
        const alive = s.placement.filter((p) => !sunk.has(p.pieceId));
        if (!alive.length) return false;
        const cat = this.catalog!;
        for (let i = 0; i < 5; i++) {
          const chosen = alive[Math.floor(rnd() * alive.length)];
          const others = alive.filter((p) => p.pieceId !== chosen.pieceId);
          const spot = randomSpot(others, cat, chosen.pieceId, rnd);
          if (spot) {
            s.placement = s.placement.map((p) => (p.pieceId === chosen.pieceId ? spot : p));
            return true;
          }
        }
        return false;
      }
      case 'camouflage':
        s.fx.camouflage = true;
        return true;
      case 'counterspy':
        s.fx.counterspy = true; // comme Brume : on peut le relancer pendant qu'il est armé (aucun refus, l'effet reste armé une seule fois)
        return true;
      case 'pivot': {
        const sunk = this.mySunk;
        const alive = s.placement.filter((p) => !sunk.has(p.pieceId));
        const cat = this.catalog!;
        for (const chosen of [...alive].sort(() => rnd() - 0.5)) {
          const spot = pivotSpot(alive.filter((p) => p.pieceId !== chosen.pieceId), cat, chosen, rnd);
          if (spot) {
            s.placement = s.placement.map((p) => (p.pieceId === chosen.pieceId ? spot : p));
            return true;
          }
        }
        return false;
      }
      case 'draw':
        this.gain();
        this.gain();
        return true;
      case 'reflect':
        // Comme Brume : le relancer pendant qu'il est armé est permis, mais ne cumule pas.
        s.fx.reflect = true;
        return true;
      case 'warp':
        // Miroir truqué : comme Leurre, relancé pendant qu'il est armé, il ne cumule pas.
        s.fx.warp = true;
        return true;
    }
    return false;
  }

  // ---------- Renvoi ----------

  /**
   * Mon Renvoi est armé et cette action est un tir (simple, de face, Double tir, Salve, Rafale) : il est
   * consommé, ma grille n'est pas touchée (ma Brume et mon Leurre restent armés).
   */
  private takeReflect(action: Action): boolean {
    const fx = this.state.fx;
    if (!fx.reflect || !isReflectableAction(action)) return false;
    fx.reflect = false;
    return true;
  }

  /**
   * Le journal permet-il un tir renvoyé par `owner` au tour n ? Il faut un sort secret de `owner` (pas un
   * tour passé) après le dernier tir renvoyé par lui. Les autres ne savent pas quel sort secret c'était :
   * c'est la seule vérification possible.
   */
  private reflectPossibleAt(owner: PlayerIndex, n: number): boolean {
    const log = this.state.log;
    for (let i = Math.min(n, log.length) - 1; i >= 0; i--) {
      const e = log[i];
      if (e.target === owner && e.by !== owner && isReflected(e.result)) return false;
      if (e.by === owner && e.action.kind === 'spell' && e.action.spell === 'self' && !isPass(e)) return true;
    }
    return false;
  }

  /**
   * Tireur : mon tir a été renvoyé. Il repart des mêmes bords sur MA grille (ma Brume et mon Leurre
   * s'appliquent et sont consommés ; mon propre Renvoi ne joue pas, ce n'est pas un tir reçu). Le résultat
   * est calculé une seule fois, gardé dans le tour, et envoyé au seul lanceur du Renvoi.
   */
  private reflectBack(entry: TurnEntry): void {
    if (entry.reflectOut || !this.catalog) return;
    const a = entry.action;
    const sunk = this.mySunk;
    let shots: ShotOutcome[];
    if (a.kind === 'shot') shots = (a.front ? this.fireFront(a.edge, sunk) : this.fire([a.edge], sunk)).shots;
    else if (a.kind === 'spell' && a.spell === 'pierce' && a.edges?.length === 1) shots = this.firePierce(a.edges[0], sunk).shots;
    else if (a.kind === 'spell' && a.spell === 'range' && a.edges?.length === 1) shots = this.fireRange(a.edges[0], sunk).shots;
    else if (a.kind === 'spell' && a.edges?.length) shots = this.fire(a.edges, sunk).shots;
    else return;
    entry.reflectOut = shots.map((x) => ({ ...x }));
    this.send({ t: 'reflect', n: entry.n, shots: entry.reflectOut }, entry.target);
  }

  /** Tireur : renvoie à `to` les résultats privés de mes tirs renvoyés par lui (après une reconnexion). */
  private resendReflects(to: PlayerIndex, theirLen: number): void {
    for (const e of this.state.log) {
      if (e.n >= theirLen) break; // il n'a pas encore ce tour : il l'aura avec la suite du journal
      if (e.by === this.state.me && e.target === to && e.reflectOut) this.send({ t: 'reflect', n: e.n, shots: e.reflectOut }, to);
    }
  }

  /**
   * Lanceur du Renvoi : résultat privé reçu du tireur. Accepté seulement pour un tour qui vise ma grille,
   * joué par cet expéditeur, au résultat public « renvoyé », avec un résultat par laser (Tir de face :
   * couleur et distance, sinon sortie et couleurs) et des couleurs du jeu. Le premier reçu fait foi.
   */
  private onReflect(n: number, from: PlayerIndex, shots: ShotOutcome[]): void {
    const e = this.state.log[n];
    if (!e) return; // tour pas encore joué chez moi : le tireur le renverra à la resynchronisation
    const err = this.reflectError(e, from, shots);
    if (err) {
      this.emit({ type: 'error', message: `Résultat de Renvoi incohérent reçu de ${this.nameOf(from)} (${err}) : ignoré.` });
      return;
    }
    if (e.reflectIn) return; // déjà reçu (renvoi après une reconnexion)
    e.reflectIn = shots;
    this.emit({ type: 'reflected', entry: e });
    this.changed();
  }

  private reflectError(e: TurnEntry, from: PlayerIndex, shots: ShotOutcome[]): string | null {
    if (e.target !== this.state.me || e.by !== from || !isReflected(e.result)) return 'aucun tir renvoyé par toi à ce tour';
    const a = e.action;
    const lasers = a.kind === 'shot' ? 1 : a.kind === 'spell' ? (a.edges?.length ?? 0) : 0;
    if (shots.length !== lasers) return 'nombre de résultats différent du nombre de lasers';
    const front = a.kind === 'shot' && a.front === true;
    if (shots.some((x) => (x.front !== undefined) !== front)) return front ? 'Tir de face sans couleur ni distance' : 'résultat de face pour un tir ordinaire';
    const spell = a.kind === 'spell' ? a.spell : '';
    if (shots.some((x) => (x.len !== undefined) !== (spell === 'range'))) return spell === 'range' ? 'Télémètre sans longueur' : 'longueur pour un tir sans Télémètre';
    if (spell === 'pierce' && a.kind === 'spell' && a.edges && !sameEdge(shots[0].exit, oppositeEdge(a.edges[0]))) return 'Laser perçant qui ne ressort pas en face';
    if (spell === 'pierce' && shots[0].colors.length > this.gridSize) return 'trop de pièces pour une ligne';
    const palette = new Set((this.catalog?.pieces ?? []).map((p) => p.color));
    if (shots.some((x) => x.colors.some((c) => !palette.has(c)) || (x.front && !palette.has(x.front.color)))) return 'couleur absente du jeu';
    if (e.reflectIn && JSON.stringify(e.reflectIn) !== JSON.stringify(shots)) return 'résultat différent du premier reçu';
    return null;
  }
}

/** Cases occupées par une forme supposée du carnet. */
export function guessParts(g: GuessShape, catalog: Catalog) {
  return placementParts(g, catalog);
}
