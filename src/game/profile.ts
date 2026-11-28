/**
 * Profil du joueur : données enregistrées sur ce téléphone, profil public (la « carte de combat » montrée
 * aux adversaires), export et import en fichier JSON. Module pur (le stockage passe par un KeyValueStore).
 *
 * Le prénom n'est PAS stocké ici : c'est le nom de joueur existant de l'appli (`bb.name`, lu et écrit par
 * App.myName / App.setMyName), déjà utilisé dans le salon. Le profil public le reçoit en paramètre.
 *
 * Toute lecture de valeur enregistrée est indulgente (valeur par défaut, jamais de plantage). Toute lecture
 * de valeur reçue (profil public, fichier importé) est stricte : un seul champ invalide et c'est un refus.
 */

import { MAX_CAREER, cleanArchive, cleanSummary, loadCareer, mergeCareer, resetCareerMemo, saveCareer, type Archive, type GameSummary } from './career';
import { avatarFromCode, avatarToCode, parseAvatar, sanitizeAvatar, DEFAULT_AVATAR, type Avatar } from './avatar';
import { ACH_CATALOG, ACH_VERSION, cleanAchMemory, evaluate, gatherFacts, isAchievementId, loadAchMemory, mergeAchMemory, saveAchMemory, type AchMemory } from './achievements';
import {
  DEFAULT_ACCENT, DEFAULT_BANNER, DEFAULT_FRAME, DEFAULT_TITLE, isAccent, isCosmeticId, type CosmeticKind,
} from './cosmetics';
import { cleanPuzzleExport, exportPuzzle, loadPuzzleSave, mergePuzzleResults, type PuzzleExportDay } from './puzzleStore';
import { dateKey } from './puzzle';
import type { KeyValueStore } from './session';

export const PROFILE_KEY = 'bb.profile';
export const PROFILE_VERSION = 1;
export const MAX_CRY = 40;
export const MAX_NAME = 20;
export const MAX_FEATURED = 3;
export const MAX_LEVEL = 99;
export const MAX_COUNT = 100_000;

export interface Profile {
  v: typeof PROFILE_VERSION;
  avatar: Avatar;
  /** Identifiant du titre affiché sous le nom. */
  title: string;
  /** Cri de guerre, 40 caractères au plus. */
  cry: string;
  /** Couleur d'accent (#rrggbb de la liste ACCENTS). */
  accent: string;
  frame: string;
  banner: string;
  /** Au plus 3 succès mis en avant (ids). */
  featured: string[];
}

export function defaultProfile(): Profile {
  return { v: PROFILE_VERSION, avatar: { ...DEFAULT_AVATAR }, title: DEFAULT_TITLE, cry: '', accent: DEFAULT_ACCENT, frame: DEFAULT_FRAME, banner: DEFAULT_BANNER, featured: [] };
}

// Caractères refusés : contrôle, sans chasse (U+200B-200F), séparateurs de ligne (U+2028-2029), bidirectionnels
// (U+202A-202E, U+2066-2069) et non-caractères (U+FFFE-FFFF), qui permettent de truquer l'affichage d'un nom.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffe\uffff]/;
// eslint-disable-next-line no-control-regex
const CONTROL_ALL = new RegExp(CONTROL.source, 'g');

/** Les clés d'un objet, triées, sont-elles exactement celles attendues ? (comparaison de tableaux) */
const hasKeys = (o: object, expected: readonly string[]): boolean => {
  const k = Object.keys(o).sort();
  const e = [...expected].sort();
  return k.length === e.length && k.every((x, i) => x === e[i]);
};

/** Nettoie un cri de guerre ou un nom : sans caractères de contrôle, espaces multiples réduits, longueur bornée. */
export function cleanText(x: unknown, max: number): string {
  if (typeof x !== 'string') return '';
  return x.replace(CONTROL_ALL, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim(); // `trim` après la troncature : jamais d'espace en fin de nom
}
export const cleanCry = (x: unknown) => cleanText(x, MAX_CRY);
export const cleanName = (x: unknown) => cleanText(x, MAX_NAME);

const uniqueAchievements = (x: unknown): string[] | null => {
  if (!Array.isArray(x) || x.length > MAX_FEATURED) return null;
  if (!x.every(isAchievementId) || new Set(x).size !== x.length) return null;
  return [...x];
};

const isIdText = (x: unknown): x is string => typeof x === 'string' && x.length >= 1 && x.length <= 40;

/** Succès mis en avant reçus : au plus 3, sans doublon, du texte ; un identifiant inconnu est simplement écarté. */
const lenientAchievements = (x: unknown): string[] | null => {
  if (!Array.isArray(x) || x.length > MAX_FEATURED || !x.every(isIdText) || new Set(x).size !== x.length) return null;
  return x.filter(isAchievementId);
};

/** Lecture indulgente : tout champ invalide reprend sa valeur par défaut. Ne lève jamais. */
export function cleanProfile(raw: unknown): Profile {
  const d = defaultProfile();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return d;
  const r = raw as Record<string, unknown>;
  if (r.v !== PROFILE_VERSION) return d;
  return {
    v: PROFILE_VERSION,
    avatar: sanitizeAvatar(r.avatar),
    title: isCosmeticId('title', r.title) ? r.title : d.title,
    cry: cleanCry(r.cry),
    accent: isAccent(r.accent) ? r.accent : d.accent,
    frame: isCosmeticId('frame', r.frame) ? r.frame : d.frame,
    banner: isCosmeticId('banner', r.banner) ? r.banner : d.banner,
    featured: Array.isArray(r.featured) ? [...new Set(r.featured.filter(isAchievementId))].slice(0, MAX_FEATURED) : [],
  };
}

/** Lecture stricte (import) : null au moindre champ invalide ou en trop. */
export function parseProfile(raw: unknown): Profile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (!hasKeys(r, ['accent', 'avatar', 'banner', 'cry', 'featured', 'frame', 'title', 'v'])) return null;
  if (r.v !== PROFILE_VERSION) return null;
  const avatar = parseAvatar(r.avatar);
  const featured = uniqueAchievements(r.featured);
  if (!avatar || !featured) return null;
  if (!isCosmeticId('title', r.title) || !isCosmeticId('frame', r.frame) || !isCosmeticId('banner', r.banner) || !isAccent(r.accent)) return null;
  if (typeof r.cry !== 'string' || r.cry.length > MAX_CRY || CONTROL.test(r.cry)) return null;
  return { v: PROFILE_VERSION, avatar, title: r.title, cry: r.cry, accent: r.accent, frame: r.frame, banner: r.banner, featured };
}

export function loadProfile(store: KeyValueStore): Profile {
  try {
    const raw = store.getItem(PROFILE_KEY);
    if (!raw || raw.length > 20_000) return defaultProfile();
    return cleanProfile(JSON.parse(raw));
  } catch {
    return defaultProfile();
  }
}

/** Enregistre le profil. Retourne false si l'écriture a échoué (stockage plein ou bloqué). */
export function saveProfile(store: KeyValueStore, p: Profile): boolean {
  try {
    store.setItem(PROFILE_KEY, JSON.stringify(cleanProfile(p)));
    return true;
  } catch {
    return false;
  }
}

/** Ce qui est débloqué (gratuits compris) : cadres, bannières, titres, succès. */
export interface Unlocked {
  frame: ReadonlySet<string>;
  banner: ReadonlySet<string>;
  title: ReadonlySet<string>;
  achievements: ReadonlySet<string>;
}

/**
 * Remet à la valeur de départ tout cosmétique équipé qui n'est pas (ou plus) débloqué, et retire les succès
 * mis en avant qui ne le sont pas. À appliquer à chaque chargement et à chaque import.
 */
export function enforceUnlocked(p: Profile, u: Unlocked, free: Record<CosmeticKind, string>): Profile {
  return {
    ...p,
    frame: u.frame.has(p.frame) ? p.frame : free.frame,
    banner: u.banner.has(p.banner) ? p.banner : free.banner,
    title: u.title.has(p.title) ? p.title : free.title,
    featured: p.featured.filter((id) => u.achievements.has(id)).slice(0, MAX_FEATURED),
  };
}

// ---------- profil public (carte de combat) ----------

/** Ce qui sera envoyé aux adversaires au lancement d'une partie (pas de câblage réseau ici). */
export interface PublicProfile {
  avatar: Avatar;
  frame: string;
  banner: string;
  name: string;
  /** Identifiant du titre. */
  title: string;
  level: number;
  /** Jusqu'à 3 succès en avant (ids). */
  featured: string[];
  wins: number;
  losses: number;
  /** Cri de guerre (peut être vide). */
  cry: string;
  accent: string;
}

export const PUBLIC_PROFILE_VERSION = 1;
export const MAX_PUBLIC_JSON = 1500;

/** Construit le profil public à partir du profil local, du prénom et des chiffres de carrière. */
export function buildPublicProfile(p: Profile, name: string, level: number, wins: number, losses: number): PublicProfile {
  const clampInt = (x: number, min: number, max: number) => Math.min(max, Math.max(min, Math.floor(Number.isFinite(x) ? x : min)));
  return {
    avatar: { ...p.avatar },
    frame: p.frame,
    banner: p.banner,
    name: cleanName(name) || 'Joueur',
    title: p.title,
    level: clampInt(level, 1, MAX_LEVEL),
    featured: p.featured.slice(0, MAX_FEATURED),
    wins: clampInt(wins, 0, MAX_COUNT),
    losses: clampInt(losses, 0, MAX_COUNT),
    cry: cleanCry(p.cry),
    accent: p.accent,
  };
}

/** Forme compacte et versionnée : clés courtes, avatar en indices. */
export interface WirePublicProfile {
  v: 1;
  a: number[];
  f: string;
  b: string;
  n: string;
  t: string;
  l: number;
  s: string[];
  w: number;
  d: number;
  c: string;
  k: string;
}

export function toWirePublicProfile(p: PublicProfile): WirePublicProfile {
  return { v: PUBLIC_PROFILE_VERSION, a: avatarToCode(p.avatar), f: p.frame, b: p.banner, n: p.name, t: p.title, l: p.level, s: p.featured, w: p.wins, d: p.losses, c: p.cry, k: p.accent };
}

/** Sérialisation compacte (JSON sans espaces). */
export function serializePublicProfile(p: PublicProfile): string {
  return JSON.stringify(toWirePublicProfile(p));
}

const WIRE_KEYS = ['a', 'b', 'c', 'd', 'f', 'k', 'l', 'n', 's', 't', 'v', 'w'];
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;

/**
 * Validation STRICTE d'un profil public reçu (chaîne JSON ou objet déjà lu) : null au moindre écart.
 * Types, longueurs, identifiants connus, bornes, aucune clé en trop, aucun caractère de contrôle.
 */
export function parsePublicProfile(raw: unknown): PublicProfile | null {
  let x: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_PUBLIC_JSON) return null;
    try {
      x = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const r = x as Record<string, unknown>;
  if (!hasKeys(r, WIRE_KEYS)) return null;
  if (r.v !== PUBLIC_PROFILE_VERSION) return null;
  const avatar = avatarFromCode(r.a);
  const featured = lenientAchievements(r.s);
  if (!avatar || !featured) return null;
  // Un identifiant inconnu (version plus récente de l'appli) prend la valeur de départ ; un autre type que du texte reste refusé.
  if (!isIdText(r.f) || !isIdText(r.b) || !isIdText(r.t) || !isIdText(r.k)) return null;
  const frame = isCosmeticId('frame', r.f) ? r.f : DEFAULT_FRAME;
  const banner = isCosmeticId('banner', r.b) ? r.b : DEFAULT_BANNER;
  const title = isCosmeticId('title', r.t) ? r.t : DEFAULT_TITLE;
  const accent = isAccent(r.k) ? r.k : DEFAULT_ACCENT;
  if (typeof r.n !== 'string' || r.n.length < 1 || r.n.length > MAX_NAME || CONTROL.test(r.n) || r.n.trim() !== r.n) return null;
  if (typeof r.c !== 'string' || r.c.length > MAX_CRY || CONTROL.test(r.c)) return null;
  if (!isInt(r.l, 1, MAX_LEVEL) || !isInt(r.w, 0, MAX_COUNT) || !isInt(r.d, 0, MAX_COUNT)) return null;
  return { avatar, frame, banner, name: r.n, title, level: r.l, featured, wins: r.w, losses: r.d, cry: r.c, accent };
}

// ---------- export et import ----------

export const EXPORT_KIND = 'boatbattle-profil';
export const EXPORT_VERSION = 1;
/** Jamais plus que ce que `loadCareer` accepte de relire (sinon un profil importé serait ignoré au rechargement). */
export const MAX_IMPORT_CHARS = 1_500_000; // = MAX_CAREER_CHARS (career.ts), vérifié par un test

export interface ProfileExport {
  kind: typeof EXPORT_KIND;
  v: typeof EXPORT_VERSION;
  /** Date de l'export (ms). */
  at: number;
  name: string;
  profile: Profile;
  /** Dates de déblocage et annonces déjà faites. */
  achievements: AchMemory;
  /** Résumés de parties (la carrière), du plus ancien au plus récent. */
  career: GameSummary[];
  /** Cumul des parties plus anciennes que la carrière conservée. */
  archive: Archive;
  /** Puzzles du jour résolus (facultatif : absent d'un ancien fichier) ; fusionnés par date, le meilleur est gardé. */
  puzzle?: PuzzleExportDay[];
}

export function buildExport(store: KeyValueStore, name: string, now = Date.now()): ProfileExport {
  return {
    kind: EXPORT_KIND,
    v: EXPORT_VERSION,
    at: now,
    name: cleanName(name),
    profile: loadProfile(store),
    achievements: loadAchMemory(store),
    career: loadCareer(store).games,
    archive: loadCareer(store).archive,
    puzzle: exportPuzzle(loadPuzzleSave(store)),
  };
}

export function exportToJson(e: ProfileExport): string {
  return JSON.stringify(e);
}

export type ImportResult = { ok: true; data: ProfileExport } | { ok: false; error: string };

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const bad = (error: string): ImportResult => ({ ok: false, error });

/** Lit et valide STRICTEMENT un fichier de profil. Rien n'est écrit ici. */
export function parseProfileImport(text: unknown): ImportResult {
  if (typeof text !== 'string' || text.length === 0) return bad('Le fichier est vide.');
  if (text.length > MAX_IMPORT_CHARS) return bad('Le fichier est trop gros pour être un profil Boatbattle.');
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return bad('Ce fichier n’est pas du JSON valide.');
  }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return bad('Ce fichier n’est pas un profil Boatbattle.');
  const r = x as Record<string, unknown>;
  if (r.kind !== EXPORT_KIND) return bad('Ce fichier n’est pas un profil Boatbattle.');
  if (r.v !== EXPORT_VERSION) return bad('Ce profil vient d’une autre version de l’appli et ne peut pas être lu.');
  const baseKeys = ['achievements', 'archive', 'at', 'career', 'kind', 'name', 'profile', 'v'];
  if (!hasKeys(r, baseKeys) && !hasKeys(r, [...baseKeys, 'puzzle'])) return bad('Le profil contient des champs inattendus.');
  if (typeof r.at !== 'number' || !Number.isFinite(r.at) || r.at < 0 || r.at > 8.64e15) return bad('La date du profil est invalide.');
  if (typeof r.name !== 'string' || r.name.length > MAX_NAME || CONTROL.test(r.name)) return bad('Le prénom du profil est invalide.');
  const profile = parseProfile(r.profile);
  if (!profile) return bad('Le profil (avatar, titre, cadre, couleur…) est invalide.');
  const ach = r.achievements;
  if (!isObj(ach) || !(hasKeys(ach, ['announced', 'seeded', 'unlocked', 'v']) || hasKeys(ach, ['announced', 'cat', 'seeded', 'unlocked', 'v'])) || ach.v !== ACH_VERSION || !isObj(ach.unlocked) || typeof ach.seeded !== 'boolean' || !Array.isArray(ach.announced)) return bad('La liste des succès est invalide.');
  const memory = cleanAchMemory(ach);
  if (Object.keys(ach.unlocked).length !== Object.keys(memory.unlocked).length || memory.announced.length !== ach.announced.length) return bad('La liste des succès contient des valeurs inconnues.');
  const archive = cleanArchive(r.archive);
  if (!archive) return bad('Le cumul des anciennes parties est invalide.');
  if (!Array.isArray(r.career) || r.career.length > MAX_CAREER) return bad('L’historique de carrière est invalide.');
  const career: GameSummary[] = [];
  for (const g of r.career) {
    const c = cleanSummary(g);
    if (!c) return bad('L’historique de carrière contient une partie invalide.');
    career.push(c);
  }
  if (new Set(career.map((g) => g.id)).size !== career.length) return bad('L’historique de carrière contient des doublons.');
  const data: ProfileExport = { kind: EXPORT_KIND, v: EXPORT_VERSION, at: r.at, name: r.name, profile, achievements: memory, career, archive };
  if (r.puzzle !== undefined) {
    const puzzle = cleanPuzzleExport(r.puzzle);
    if (!puzzle) return bad('Les puzzles du jour du fichier sont invalides.');
    data.puzzle = puzzle;
  }
  return { ok: true, data };
}

/**
 * Applique un import validé : le profil est remplacé ; la carrière est FUSIONNÉE avec celle du téléphone (rien
 * n'est perdu). De la mémoire des succès importée, seules sont gardées les dates des succès que la carrière
 * fusionnée justifie (les succès sont réévalués sur ces faits) ; ils ne sont pas annoncés de nouveau.
 * Le profil reste déclaratif : sans serveur, une carrière modifiée à la main dans le fichier est possible.
 * Retourne le prénom à appliquer (à écrire avec App.setMyName) et `saved` : false si une écriture a échoué.
 */
export function applyImport(store: KeyValueStore, data: ProfileExport): { name: string; saved: boolean } {
  let saved = saveProfile(store, data.profile);
  const local = loadCareer(store);
  // Deux agrégats se recouvrent sans doute (même téléphone, autre sauvegarde) : on garde le plus complet, sans les additionner.
  const base = data.archive.games > local.archive.games ? data.archive : local.archive;
  const career = mergeCareer(base, local.games, data.career);
  saved = saveCareer(store, career.games, career.archive) && saved;
  resetCareerMemo();
  // Puzzles du jour : fusionnés par date AVANT de réévaluer les succès (niveau et succès de puzzle en dépendent).
  if (data.puzzle) saved = mergePuzzleResults(store, data.puzzle, dateKey()) && saved;
  const facts = { ...gatherFacts(store), games: career.games, archive: career.archive };
  const justified = new Set(evaluate(facts, {}).filter((s) => s.unlocked).map((s) => s.def.id));
  const imported = { ...data.achievements, unlocked: Object.fromEntries(Object.entries(data.achievements.unlocked).filter(([id]) => justified.has(id))) };
  const merged = mergeAchMemory(loadAchMemory(store), imported);
  merged.announced = [...new Set([...merged.announced.filter((id) => justified.has(id)), ...justified])];
  merged.seeded = true;
  merged.cat = ACH_CATALOG;
  saved = saveAchMemory(store, merged) && saved;
  return { name: data.name, saved };
}

/**
 * Débit des profils reçus par place (hôte) : une réserve de `burst` profils, rechargée d'un profil toutes les
 * `refillMs`. Assez large pour une connexion plus une revanche, trop étroit pour inonder les autres.
 */
export class ProfileLimiter {
  private buckets = new Map<number, { tokens: number; at: number }>();
  constructor(
    private burst = 4,
    private refillMs = 2000,
  ) {}

  allow(player: number, now: number = Date.now()): boolean {
    const b = this.buckets.get(player) ?? { tokens: this.burst, at: now };
    const dt = Math.max(0, now - b.at);
    b.tokens = Math.min(this.burst, b.tokens + dt / this.refillMs);
    b.at = now;
    const ok = b.tokens >= 1;
    if (ok) b.tokens -= 1;
    this.buckets.set(player, b);
    return ok;
  }

  /** Nouvel occupant de la place : réserve pleine. */
  reset(player: number): void {
    this.buckets.delete(player);
  }

  clear(): void {
    this.buckets.clear();
  }
}
