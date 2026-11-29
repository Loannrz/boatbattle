/**
 * Parties en ligne publiées : logique pure (aucun réseau, aucun DOM, aucune horloge cachée).
 *
 * - Annonce d'une partie (`GameAd`) : format compact, et lecture STRICTE de ce qui vient du point de
 *   rencontre. Tout y est non fiable : une annonce est écrite par un inconnu, avec la clé publique.
 * - Annuaire : annonces valides, encore fraîches, de ma version, sans doublon, la plus ancienne d'abord.
 * - Recherche aléatoire : `decideSeek` dit quoi faire (rejoindre, devenir hôte, céder, attendre) à partir
 *   de ce que chacun voit ; la règle est déterministe, donc deux chercheurs arrivent à la même conclusion.
 * - Codes des parties privées, clés de canal, limite de débit.
 *
 * Qui fait autorité : l'annuaire ne décide de rien. Le nombre de places, les joueurs présents et l'heure
 * d'une annonce sont des DÉCLARATIONS de son auteur ; c'est l'hôte, joint ensuite directement, qui
 * accepte ou refuse une place (« complet »). Une annonce mensongère fait perdre un essai, rien d'autre.
 */

import { MAX_GRID_SIZE, MIN_GRID_SIZE } from '../engine/geometry';
import { isModeId, modeAllowed, type GameModeId } from '../engine/modes';
import { LIMITS, maxCellsFor } from '../engine/pieces';
import { SPELL_IDS } from '../engine/spells';
import { avatarFromCode, avatarToCode, type Avatar } from './avatar';
import { MAX_GAME_NAME, publicName } from './moderation';
import { MAX_LEVEL, MAX_NAME, MAX_PUBLIC_JSON, parsePublicProfile, serializePublicProfile, type PublicProfile } from './profile';
import { TURN_LIMITS } from './turnClock';

// ---------- constantes ----------

export const AD_VERSION = 1;
/** Nombre de joueurs au total, hôte compris. */
export const SEAT_CHOICES: readonly number[] = [2, 3, 4];
/** Une partie sans activité depuis ce délai disparaît de la liste. */
export const AD_IDLE_MS = 10 * 60_000;
/** Écart d'horloge toléré entre deux téléphones. */
export const AD_SKEW_MS = 2 * 60_000;
/** Attente maximale crédible : une annonce qui se dit plus ancienne est ignorée. */
export const AD_MAX_WAIT_MS = 6 * 3_600_000;
/** Taille maximale d'une annonce sérialisée. */
export const MAX_AD_JSON = 4000;
/** Entrées brutes lues au plus dans l'annuaire, et annonces gardées au plus dans la liste. */
export const MAX_DIRECTORY_RAW = 400;
export const MAX_DIRECTORY_ADS = 100;

// ---------- clés de canal ----------

/** Lettres et chiffres des codes privés : ni I, L, O, S, Z, ni 0, 1, 5, 8 (trop faciles à confondre). */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRTUVWXY234679';
export const CODE_LENGTH = 4;

const HEX = '0123456789abcdef';

/** Octets aléatoires sûrs en hexadécimal (identifiants de canal, de connexion). */
export function randomHex(chars: number): string {
  const bytes = new Uint8Array(Math.ceil(chars / 2));
  crypto.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += HEX[b >> 4] + HEX[b & 15];
  return out.slice(0, chars);
}

/** Code court d'une partie privée, par exemple « K7Q2 ». `random` : nombre dans [0, 1). */
export function newPrivateCode(random: () => number = secureRandom): string {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[Math.min(CODE_ALPHABET.length - 1, Math.floor(random() * CODE_ALPHABET.length))];
  return out;
}

function secureRandom(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 0x1_0000_0000;
}

/** Code saisi → code propre (majuscules, sans espace ni tiret), ou null s'il ne peut pas être un code. */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  const code = input.toUpperCase().replace(/[\s\-_.]/g, '');
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** Clé de canal d'une partie publique (annoncée à tous : ce n'est pas un secret). */
export const newRoomKey = (): string => `r${randomHex(16)}`;
/** Clé de canal d'une partie privée : son code. */
export const roomKeyOfCode = (code: string): string => `c${code}`;
export const codeOfRoomKey = (key: string): string | null => (key.startsWith('c') ? key.slice(1) : null);
/** Clé SECRÈTE de reprise d'une place (96 bits), donnée par l'hôte dans son accueil et jamais publiée. */
export const newSeatKey = (): string => `s${randomHex(24)}`;

export const isRoomKey = (x: unknown): x is string => typeof x === 'string' && (/^r[0-9a-f]{16}$/.test(x) || (x.length === CODE_LENGTH + 1 && x[0] === 'c' && normalizeCode(x.slice(1)) === x.slice(1)));
export const isSeatKey = (x: unknown): x is string => typeof x === 'string' && /^s[0-9a-f]{24}$/.test(x);
export const isPeerId = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x);

// ---------- annonce ----------

/** Un joueur en attente dans une partie (l'hôte est le premier de la liste). */
export interface AdPlayer {
  name: string;
  /** Avatar (tables fixes) ; null = avatar de départ. */
  avatar: Avatar | null;
  level: number;
}

/** Ce que la fiche d'une partie montre, et ce que « Rejoindre » accepte. */
export interface GameAd {
  /** Clé du canal de la partie. */
  room: string;
  /** Empreinte de version de l'appli de l'hôte (règles, protocole). */
  fp: string;
  name: string;
  /** Joueurs au total, hôte compris (2 à 4). */
  seats: number;
  /** Joueurs présents, hôte en premier (1 à `seats`). */
  players: AdPlayer[];
  /** Profil public du créateur (carte) ; null = absent ou invalide. */
  host: PublicProfile | null;
  /** Heure de publication (ms) : sert à l'ordre « attend depuis le plus longtemps ». */
  since: number;
  /** Dernière activité (ms) : arrivée, départ, changement de réglages. */
  at: number;
  mode: GameModeId;
  /** Côté de la grille. */
  grid: number;
  set: { name: string; pieces: number; cells: number; hash: string };
  /** Nombre de sorts possibles (0 = sorts désactivés). */
  spells: number;
  /** Chrono par tour en secondes (0 = aucun). */
  limit: number;
  /** Partie créée par le jumelage automatique de la recherche aléatoire. */
  auto: boolean;
}

const WIRE_KEYS = ['a', 'au', 'f', 'g', 'h', 'l', 'm', 'n', 'p', 'r', 's', 'sc', 'sh', 'sn', 'sp', 't', 'v', 'x'];
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;
const hasKeys = (o: object, expected: readonly string[]): boolean => {
  const k = Object.keys(o).sort();
  return k.length === expected.length && k.every((x, i) => x === expected[i]);
};
const isHash = (x: unknown): x is string => typeof x === 'string' && /^[0-9a-f]{16}$/.test(x);
const MAX_TIME = 8_640_000_000_000_000;

/** Forme compacte d'une annonce (clés courtes, avatars en indices, profil du créateur déjà sérialisé). */
export function serializeAd(ad: GameAd): string {
  return JSON.stringify({
    v: AD_VERSION,
    r: ad.room,
    f: ad.fp,
    n: ad.name,
    s: ad.seats,
    p: ad.players.map((p) => [p.name, p.avatar ? avatarToCode(p.avatar) : null, p.level]),
    h: ad.host ? serializePublicProfile(ad.host) : null,
    t: ad.since,
    a: ad.at,
    m: ad.mode,
    g: ad.grid,
    sn: ad.set.name,
    sp: ad.set.pieces,
    sc: ad.set.cells,
    sh: ad.set.hash,
    x: ad.spells,
    l: ad.limit,
    au: ad.auto ? 1 : 0,
  });
}

/**
 * Lecture STRICTE d'une annonce reçue (chaîne JSON) : null au moindre écart de forme, de type ou de
 * borne. Les noms sont nettoyés et modérés : un nom grossier est remplacé, pas affiché. Les heures ne
 * sont pas jugées ici (voir `adIsLive`).
 */
export function parseAd(raw: unknown): GameAd | null {
  if (typeof raw !== 'string' || raw.length > MAX_AD_JSON) return null;
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(x) || !hasKeys(x, WIRE_KEYS) || x.v !== AD_VERSION) return null;
  if (!isRoomKey(x.r) || !isHash(x.f)) return null;
  if (typeof x.n !== 'string' || x.n.length > MAX_GAME_NAME * 2) return null;
  if (!isInt(x.s, 2, 4) || !Array.isArray(x.p) || x.p.length < 1 || x.p.length > x.s) return null;
  const players: AdPlayer[] = [];
  for (const p of x.p) {
    if (!Array.isArray(p) || p.length !== 3 || typeof p[0] !== 'string' || p[0].length > MAX_NAME * 2 || !isInt(p[2], 1, MAX_LEVEL)) return null;
    const avatar = p[1] === null ? null : avatarFromCode(p[1]);
    if (p[1] !== null && !avatar) return null;
    players.push({ name: publicName(p[0], MAX_NAME, 'Joueur'), avatar, level: p[2] });
  }
  if (x.h !== null && (typeof x.h !== 'string' || x.h.length > MAX_PUBLIC_JSON)) return null;
  if (!isInt(x.t, 0, MAX_TIME) || !isInt(x.a, 0, MAX_TIME)) return null;
  if (!isModeId(x.m) || !isInt(x.g, MIN_GRID_SIZE, MAX_GRID_SIZE)) return null;
  if (!modeAllowed(x.m, 'online', x.s)) return null; // nombre de places incompatible avec le mode (Équipes : 4)
  if (typeof x.sn !== 'string' || x.sn.length > LIMITS.maxName * 2 || !isInt(x.sp, 1, LIMITS.maxPieces) || !isInt(x.sc, 1, maxCellsFor(x.g)) || !isHash(x.sh)) return null;
  if (!isInt(x.x, 0, SPELL_IDS.length) || !isInt(x.l, 0, 3600) || !TURN_LIMITS.includes(x.l)) return null;
  if (x.au !== 0 && x.au !== 1) return null;
  const host = x.h === null ? null : parsePublicProfile(x.h); // profil invalide : carte par défaut, pas un refus
  return {
    room: x.r,
    fp: x.f,
    name: publicName(x.n, MAX_GAME_NAME, 'Partie'),
    seats: x.s,
    players,
    host: host ? { ...host, name: players[0].name } : null,
    since: x.t,
    at: x.a,
    mode: x.m,
    grid: x.g,
    set: { name: publicName(x.sn, LIMITS.maxName, 'Jeu de pièces'), pieces: x.sp, cells: x.sc, hash: x.sh },
    spells: x.x,
    limit: x.l,
    auto: x.au === 1,
  };
}

export const freeSeats = (ad: GameAd): number => Math.max(0, ad.seats - ad.players.length);

/**
 * L'annonce est-elle crédible maintenant ? Ni dans le futur, ni plus vieille que le plafond, ni sans
 * activité depuis plus de 10 minutes (à l'écart d'horloge près). Ces heures viennent de l'auteur de
 * l'annonce : on ne peut que les borner.
 */
export function adIsLive(ad: GameAd, now: number): boolean {
  if (ad.since > now + AD_SKEW_MS || ad.at > now + AD_SKEW_MS) return false;
  if (ad.at < ad.since - AD_SKEW_MS) return false;
  if (now - ad.since > AD_MAX_WAIT_MS) return false;
  return now - ad.at <= AD_IDLE_MS + AD_SKEW_MS;
}

/** Hôte : mon annonce doit-elle être retirée pour inactivité ? (même règle, sans la tolérance d'horloge) */
export const adIsIdle = (at: number, now: number): boolean => now - at >= AD_IDLE_MS;

/** Ordre total des annonces : la plus ancienne d'abord, la clé de canal départage. */
export function compareAds(a: Pick<GameAd, 'since' | 'room'>, b: Pick<GameAd, 'since' | 'room'>): number {
  if (a.since !== b.since) return a.since < b.since ? -1 : 1;
  return a.room < b.room ? -1 : a.room > b.room ? 1 : 0;
}

export interface Directory {
  /** Annonces valides de ma version, la plus ancienne d'abord. */
  ads: GameAd[];
  /** Annonces valides d'une autre version de l'appli (non joignables). */
  otherVersion: number;
}

/**
 * Annuaire à partir des entrées brutes du point de rencontre : chaque entrée est relue, les annonces
 * périmées, en double (même canal), privées ou d'une autre version sont écartées.
 */
export function readDirectory(raws: readonly unknown[], fp: string, now: number): Directory {
  const byRoom = new Map<string, GameAd>();
  let otherVersion = 0;
  let seen = 0;
  for (const raw of raws) {
    if (++seen > MAX_DIRECTORY_RAW) break;
    const ad = parseAd(raw);
    if (!ad || !adIsLive(ad, now) || codeOfRoomKey(ad.room) !== null) continue; // une partie privée n'est jamais listée
    if (ad.fp !== fp) {
      otherVersion++;
      continue;
    }
    const prev = byRoom.get(ad.room);
    if (!prev || ad.at > prev.at) byRoom.set(ad.room, ad); // doublon : la plus récemment mise à jour
  }
  const ads = [...byRoom.values()].sort(compareAds).slice(0, MAX_DIRECTORY_ADS);
  return { ads, otherVersion };
}

// ---------- filtres de la liste ----------

export type GridFilter = 'all' | 'small' | 'medium' | 'large';
export interface AdFilter {
  mode: GameModeId | 'all';
  /** Places libres au moins. */
  free: number;
  grid: GridFilter;
}
export const NO_FILTER: AdFilter = { mode: 'all', free: 1, grid: 'all' };

/** Petite (6 à 8), standard (9 à 11) ou grande grille (12 à 14). */
export const gridBucket = (size: number): Exclude<GridFilter, 'all'> => (size <= 8 ? 'small' : size <= 11 ? 'medium' : 'large');

/** Parties avec au moins une place, qui passent les filtres ; l'ordre (la plus ancienne d'abord) est gardé. */
export function filterAds(ads: readonly GameAd[], f: AdFilter): GameAd[] {
  return ads.filter((ad) => freeSeats(ad) >= Math.max(1, f.free) && (f.mode === 'all' || ad.mode === f.mode) && (f.grid === 'all' || gridBucket(ad.grid) === f.grid));
}

/** « à l’instant », « 3 min », « 1 h 05 ». */
export function waitLabel(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  if (s < 60) return 'à l’instant';
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

// ---------- recherche aléatoire ----------

/** Une personne qui cherche une partie au hasard. */
export interface Seeker {
  id: string;
  fp: string;
}

export function serializeSeeker(s: Seeker): string {
  return JSON.stringify({ v: AD_VERSION, i: s.id, f: s.fp });
}

export function parseSeeker(raw: unknown): Seeker | null {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  let x: unknown;
  try {
    x = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObj(x) || !hasKeys(x, ['f', 'i', 'v']) || x.v !== AD_VERSION || !isPeerId(x.i) || !isHash(x.f)) return null;
  return { id: x.i, fp: x.f };
}

/** Chercheurs valides, sans doublon. */
export function readSeekers(raws: readonly unknown[]): Seeker[] {
  const byId = new Map<string, Seeker>();
  let seen = 0;
  for (const raw of raws) {
    if (++seen > MAX_DIRECTORY_RAW) break;
    const s = parseSeeker(raw);
    if (s) byId.set(s.id, s);
  }
  return [...byId.values()];
}

export type SeekDecision =
  /** Rejoindre cette partie (la plus ancienne avec une place). */
  | { do: 'join'; ad: GameAd }
  /** Personne n'attend et quelqu'un d'autre cherche : je publie une partie, il la rejoindra. */
  | { do: 'host' }
  /** J'ai publié sans que personne n'arrive, et une partie passe avant la mienne : je retire la mienne et je la rejoins. */
  | { do: 'yield'; ad: GameAd }
  | { do: 'wait' };

export interface SeekInput {
  me: string;
  fp: string;
  /** Annuaire courant (déjà validé : readDirectory). */
  ads: readonly GameAd[];
  seekers: readonly Seeker[];
  /** Parties à éviter pour l'instant (complète, refus, échec de connexion). */
  excluded: ReadonlySet<string>;
  /** Ma partie provisoire, si j'en ai publié une pendant la recherche. */
  hosting: { room: string; since: number; guests: number } | null;
}

/**
 * Que fait un chercheur ? Règle unique, sans tirage au sort ni horloge :
 *  1. une partie publique a une place → rejoindre la plus ancienne (ordre total `compareAds`) ;
 *  2. sinon, si d'autres cherchent aussi, celui qui a le plus petit identifiant publie une partie ; les
 *     autres la verront et tomberont dans le cas 1 ;
 *  3. deux chercheurs ont publié en même temps (vues en retard) : celui dont l'annonce passe APRÈS l'autre
 *     dans l'ordre total, et que personne n'a encore rejoint, retire la sienne et rejoint l'autre. L'ordre
 *     étant total, un seul des deux cède : pas d'attente mutuelle.
 * Une place n'est jamais acquise ici : c'est l'hôte qui l'accorde. Un refus (« complet ») met la partie dans
 * `excluded` et la règle est rejouée.
 */
export function decideSeek(input: SeekInput): SeekDecision {
  const candidates = input.ads.filter((ad) => ad.fp === input.fp && freeSeats(ad) > 0 && !input.excluded.has(ad.room) && ad.room !== input.hosting?.room).sort(compareAds);
  if (input.hosting) {
    if (input.hosting.guests > 0) return { do: 'wait' }; // quelqu'un est déjà là : je reste hôte
    const before = candidates.find((ad) => compareAds(ad, input.hosting!) < 0);
    return before ? { do: 'yield', ad: before } : { do: 'wait' };
  }
  if (candidates.length > 0) return { do: 'join', ad: candidates[0] };
  const others = input.seekers.filter((s) => s.fp === input.fp && s.id !== input.me);
  if (others.length > 0 && others.every((s) => input.me < s.id)) return { do: 'host' };
  return { do: 'wait' };
}

// ---------- limite de débit ----------

/**
 * Réserve de `burst` jetons par clé, rechargée d'un jeton toutes les `refillMs`. Sert à l'envoi (ne pas
 * inonder le point de rencontre) comme à la réception (ignorer quelqu'un qui inonde).
 */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; at: number }>();
  constructor(
    private burst: number,
    private refillMs: number,
    private maxKeys = 500,
  ) {}

  allow(key: string, now: number = Date.now()): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) this.buckets.clear(); // borne la mémoire face à une pluie d'identifiants
      b = { tokens: this.burst, at: now };
      this.buckets.set(key, b);
    }
    b.tokens = Math.min(this.burst, b.tokens + Math.max(0, now - b.at) / this.refillMs);
    b.at = now;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  }

  /** Délai avant le prochain jeton (0 = disponible). */
  waitMs(key: string, now: number = Date.now()): number {
    const b = this.buckets.get(key);
    if (!b) return 0;
    const tokens = Math.min(this.burst, b.tokens + Math.max(0, now - b.at) / this.refillMs);
    return tokens >= 1 ? 0 : Math.ceil((1 - tokens) * this.refillMs);
  }
}
