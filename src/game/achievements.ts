/**
 * Succès : définitions, calcul de la progression et mémoire des déblocages. Module pur.
 *
 * Tout se calcule depuis des données réellement enregistrées : résumés de parties (career.ts, issus de
 * l'historique), progression du tutoriel et résultats du puzzle du jour. Une progression ne dépend que de
 * ces données et ne fait que croître quand on ajoute des parties : la date de déblocage d'un succès de
 * partie est donc celle de la partie qui a franchi le seuil (recherche dichotomique sur les préfixes),
 * ce qui rend le calcul reproductible. Les succès débloqués sont aussi mémorisés (`bb.ach`) avec leur date :
 * un succès gagné reste gagné même si l'historique est vidé, et n'est annoncé qu'une seule fois.
 */

import { MODE_IDS } from '../engine';
import { EXTRA_ACHIEVEMENTS, CATEGORIES, longestDayRun } from './achievementsExtra';
import { syncCareerFull, type Archive, type GameSummary } from './career';
import type { CosmeticKind } from './cosmetics';
import { loadPuzzleSave } from './puzzleStore';
import type { KeyValueStore } from './session';
import { loadProgress } from './tutorial';
import { gameXp, levelFromXp, puzzleXpByDay, totalXp, xpForLevel } from './xp';

export { CATEGORIES, longestDayRun };

export type Rarity = 'bronze' | 'argent' | 'or' | 'legendaire';
export const RARITIES: readonly Rarity[] = ['bronze', 'argent', 'or', 'legendaire'];
export const RARITY_LABEL: Record<Rarity, string> = { bronze: 'Bronze', argent: 'Argent', or: 'Or', legendaire: 'Légendaire' };

/** Génération du catalogue : 1 = les 34 premiers succès, 2 = les 100 suivants. */
export const ACH_CATALOG = 2;

export type CategoryId = 'parties' | 'series' | 'precision' | 'rapidite' | 'pieces' | 'sorts' | 'modes' | 'grilles' | 'joueurs' | 'puzzle' | 'niveau' | 'secrets';

export type Glyph = 'bolt' | 'moon' | 'sun' | 'skull' | 'gem' | 'clock' | 'sail' | 'compass' | 'trophy' | 'flag' | 'users' | 'flame' | 'target' | 'eye' | 'fog' | 'star' | 'shield' | 'ghost' | 'robot' | 'wand' | 'book' | 'puzzle' | 'crown' | 'anchor' | 'laser' | 'wave' | 'mode';

export interface PuzzleDay {
  date: string;
  /** Joué le jour même (compte pour la série). */
  counted: boolean;
  /** Déclarations fausses du puzzle. */
  wrong: number;
  /** Score (tirs + déclarations fausses) et nombre de pièces, pour l'expérience. */
  score?: number;
  pieces?: number;
}

export interface Facts {
  /** Du plus ancien au plus récent. */
  games: readonly GameSummary[];
  /** Cumul des parties retirées de la carrière (au-delà de 1000 parties) : rien ne recule. */
  archive?: Archive;
  /** Puzzles du jour résolus, par date croissante. */
  puzzle: readonly PuzzleDay[];
  tutorialDone: boolean;
}

/** `xp` : l'expérience cumulée des parties ET du puzzle (les niveaux). */
export type Source = 'games' | 'puzzle' | 'tutorial' | 'xp';

export interface Reward {
  kind: CosmeticKind;
  id: string;
}

export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  rarity: Rarity;
  glyph: Glyph;
  target: number;
  source: Source;
  /** Récompense (cadre, bannière ou titre) ; aucune pour une bonne partie des succès. */
  reward: Reward | null;
  cat: CategoryId;
  /** Description masquée (« ??? ») tant que le succès n'est pas débloqué. */
  secret?: boolean;
  /** Génération du catalogue où le succès est apparu (absent : 1). */
  since?: number;
  /** Progression (nombre croissant avec les données ; le succès est gagné à `target`). */
  progress(f: Facts): number;
}

// ---------- mesures ----------

const count = (g: readonly GameSummary[], pred: (x: GameSummary) => boolean) => g.reduce((n, x) => n + (pred(x) ? 1 : 0), 0);
const sum = (g: readonly GameSummary[], f: (x: GameSummary) => number) => g.reduce((n, x) => n + f(x), 0);

function bestStreak(f: Facts): number {
  let cur = f.archive?.tailStreak ?? 0;
  let best = f.archive?.bestStreak ?? 0;
  for (const x of f.games) {
    cur = x.won ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  return best;
}

function modesWon(f: Facts): number {
  const s = new Set<string>(f.archive?.modesWon ?? []);
  for (const x of f.games) if (x.won) s.add(x.gm);
  return s.size;
}

const arc = (f: Facts): Archive | undefined => f.archive;
const clean = (x: GameSummary) => x.won && x.bad === 0 && x.ok >= 1;

/** Catégorie des 34 premiers succès (les 100 suivants portent la leur). */
const LEGACY_CAT: Record<string, CategoryId> = {
  'first-win': 'parties', 'wins-10': 'parties', 'wins-50': 'parties', 'wins-100': 'parties', 'wins-250': 'parties', 'games-10': 'parties', 'games-50': 'parties', 'games-100': 'parties',
  'streak-3': 'series', 'streak-5': 'series', 'streak-10': 'series',
  'clean-win': 'precision', 'clean-5': 'precision', 'claims-25': 'precision', 'claims-100': 'precision',
  'fog-win': 'modes', 'all-modes': 'modes',
  'win-3p': 'joueurs', 'win-4p': 'joueurs', 'bot-win': 'joueurs', 'bot-10': 'joueurs',
  armored: 'pieces', ghost: 'pieces', 'last-piece': 'pieces', 'sunk-100': 'pieces',
  'spells-10': 'sorts', 'spells-50': 'sorts',
  'level-10': 'niveau', 'level-20': 'niveau',
  tuto: 'puzzle', 'puzzle-1': 'puzzle', 'puzzle-3': 'puzzle', 'puzzle-7': 'puzzle', 'puzzle-perfect': 'puzzle',
};

const A = (
  id: string,
  name: string,
  desc: string,
  rarity: Rarity,
  glyph: Glyph,
  target: number,
  source: Source,
  reward: Reward,
  progress: (f: Facts) => number,
): AchievementDef => ({ id, name, desc, rarity, glyph, target, source, reward, progress, cat: LEGACY_CAT[id] ?? 'parties' });

const LEGACY: readonly AchievementDef[] = [
  A('first-win', 'Première victoire', 'Gagne ta première partie.', 'bronze', 'flag', 1, 'games', { kind: 'title', id: 'moussaillon' }, (f) => count(f.games, (x) => x.won) + (arc(f)?.wins ?? 0)),
  A('wins-10', 'Dix victoires', 'Gagne 10 parties.', 'bronze', 'trophy', 10, 'games', { kind: 'frame', id: 'bronze' }, (f) => count(f.games, (x) => x.won) + (arc(f)?.wins ?? 0)),
  A('wins-50', 'Cinquante victoires', 'Gagne 50 parties.', 'argent', 'trophy', 50, 'games', { kind: 'frame', id: 'argent' }, (f) => count(f.games, (x) => x.won) + (arc(f)?.wins ?? 0)),
  A('wins-100', 'Centurion des mers', 'Gagne 100 parties.', 'or', 'trophy', 100, 'games', { kind: 'frame', id: 'or' }, (f) => count(f.games, (x) => x.won) + (arc(f)?.wins ?? 0)),
  A('wins-250', 'Légende des mers', 'Gagne 250 parties.', 'legendaire', 'crown', 250, 'games', { kind: 'banner', id: 'legende' }, (f) => count(f.games, (x) => x.won) + (arc(f)?.wins ?? 0)),
  A('games-10', 'Habitué', 'Joue 10 parties.', 'bronze', 'anchor', 10, 'games', { kind: 'title', id: 'habitue' }, (f) => f.games.length + (arc(f)?.games ?? 0)),
  A('games-50', 'Marin aguerri', 'Joue 50 parties.', 'argent', 'anchor', 50, 'games', { kind: 'banner', id: 'vagues' }, (f) => f.games.length + (arc(f)?.games ?? 0)),
  A('games-100', 'Vieux loup de mer', 'Joue 100 parties.', 'or', 'wave', 100, 'games', { kind: 'title', id: 'loup' }, (f) => f.games.length + (arc(f)?.games ?? 0)),
  A('streak-3', 'En veine', 'Gagne 3 parties d’affilée.', 'bronze', 'flame', 3, 'games', { kind: 'title', id: 'enveine' }, bestStreak),
  A('streak-5', 'Série brûlante', 'Gagne 5 parties d’affilée.', 'argent', 'flame', 5, 'games', { kind: 'frame', id: 'flammes' }, bestStreak),
  A('streak-10', 'Inarrêtable', 'Gagne 10 parties d’affilée.', 'or', 'flame', 10, 'games', { kind: 'banner', id: 'flammes' }, bestStreak),
  A('clean-win', 'Sans fausse note', 'Gagne une partie en déclarant au moins une pièce, sans jamais te tromper.', 'bronze', 'target', 1, 'games', { kind: 'title', id: 'precis' }, (f) => count(f.games, clean) + (arc(f)?.clean ?? 0)),
  A('clean-5', 'Précision chirurgicale', 'Gagne 5 parties sans aucune déclaration ratée.', 'argent', 'target', 5, 'games', { kind: 'frame', id: 'lasers' }, (f) => count(f.games, clean) + (arc(f)?.clean ?? 0)),
  A('claims-25', 'Œil de lynx', 'Fais 25 déclarations justes.', 'bronze', 'eye', 25, 'games', { kind: 'title', id: 'lynx' }, (f) => sum(f.games, (x) => x.ok) + (arc(f)?.ok ?? 0)),
  A('claims-100', 'Devin du port', 'Fais 100 déclarations justes.', 'argent', 'laser', 100, 'games', { kind: 'banner', id: 'laser' }, (f) => sum(f.games, (x) => x.ok) + (arc(f)?.ok ?? 0)),
  A('fog-win', 'Dans le brouillard', 'Gagne une partie en mode Brouillard.', 'argent', 'fog', 1, 'games', { kind: 'banner', id: 'brume' }, (f) => count(f.games, (x) => x.won && x.gm === 'fog') + (arc(f)?.fogWins ?? 0)),
  A('all-modes', 'Touche-à-tout', `Gagne au moins une partie dans chacun des ${MODE_IDS.length} modes de jeu.`, 'or', 'mode', MODE_IDS.length, 'games', { kind: 'frame', id: 'etoiles' }, modesWon),
  A('win-3p', 'Stratège', 'Gagne une partie à 3 joueurs.', 'bronze', 'users', 1, 'games', { kind: 'title', id: 'stratege' }, (f) => count(f.games, (x) => x.won && x.n === 3) + (arc(f)?.wins3 ?? 0)),
  A('win-4p', 'Amiral de la flotte', 'Gagne une partie à 4 joueurs.', 'argent', 'users', 1, 'games', { kind: 'title', id: 'amiral' }, (f) => count(f.games, (x) => x.won && x.n === 4) + (arc(f)?.wins4 ?? 0)),
  A('armored', 'Brise-bouclier', 'Coule une pièce blindée.', 'argent', 'shield', 1, 'games', { kind: 'title', id: 'brise' }, (f) => sum(f.games, (x) => x.armored) + (arc(f)?.armored ?? 0)),
  A('ghost', 'Chasseur de fantômes', 'Coule une pièce fantôme.', 'argent', 'ghost', 1, 'games', { kind: 'title', id: 'chasseur' }, (f) => sum(f.games, (x) => x.ghost) + (arc(f)?.ghost ?? 0)),
  A('last-piece', 'Sauvé de justesse', 'Gagne en n’ayant plus qu’une seule pièce à flot.', 'or', 'star', 1, 'games', { kind: 'banner', id: 'etoiles' }, (f) => count(f.games, (x) => x.won && x.left === 1) + (arc(f)?.lastPiece ?? 0)),
  A('bot-win', 'Casseur de robots', 'Bats le robot.', 'bronze', 'robot', 1, 'games', { kind: 'title', id: 'casseur' }, (f) => count(f.games, (x) => x.won && x.ctx === 'bot') + (arc(f)?.botWins ?? 0)),
  A('bot-10', 'Mécano de combat', 'Bats le robot 10 fois.', 'argent', 'robot', 10, 'games', { kind: 'frame', id: 'barre' }, (f) => count(f.games, (x) => x.won && x.ctx === 'bot') + (arc(f)?.botWins ?? 0)),
  A('spells-10', 'Apprenti sorcier', 'Lance 10 sorts.', 'bronze', 'wand', 10, 'games', { kind: 'title', id: 'apprenti' }, (f) => sum(f.games, (x) => x.spells) + (arc(f)?.spells ?? 0)),
  A('spells-50', 'Maître des sorts', 'Lance 50 sorts.', 'argent', 'wand', 50, 'games', { kind: 'frame', id: 'brume' }, (f) => sum(f.games, (x) => x.spells) + (arc(f)?.spells ?? 0)),
  A('sunk-100', 'Fléau des flottes', 'Coule 100 pièces.', 'argent', 'anchor', 100, 'games', { kind: 'title', id: 'fleau' }, (f) => sum(f.games, (x) => x.sunk.length) + (arc(f)?.sunk ?? 0)),
  { ...A('level-10', 'Niveau 10', 'Atteins le niveau 10.', 'or', 'star', 10, 'xp', { kind: 'banner', id: 'or' }, (f) => levelFromXp(totalXp(f.games, f.archive, f.puzzle))), since: 2 }, // depuis le puzzle, l'XP monte aussi hors parties : amorçage silencieux
  { ...A('level-20', 'Niveau 20', 'Atteins le niveau 20.', 'legendaire', 'crown', 20, 'xp', { kind: 'frame', id: 'legende' }, (f) => levelFromXp(totalXp(f.games, f.archive, f.puzzle))), since: 2 },
  A('tuto', 'Élève appliqué', 'Termine le tutoriel.', 'bronze', 'book', 1, 'tutorial', { kind: 'title', id: 'eleve' }, (f) => (f.tutorialDone ? 1 : 0)),
  A('puzzle-1', 'Premier casse-tête', 'Résous un puzzle du jour.', 'bronze', 'puzzle', 1, 'puzzle', { kind: 'title', id: 'espritvif' }, (f) => f.puzzle.length),
  A('puzzle-3', 'Trois jours de suite', 'Résous le puzzle du jour 3 jours de suite, le jour même.', 'argent', 'puzzle', 3, 'puzzle', { kind: 'banner', id: 'aurore' }, (f) => longestDayRun(f.puzzle)),
  A('puzzle-7', 'Une semaine d’énigmes', 'Résous le puzzle du jour 7 jours de suite, le jour même.', 'or', 'puzzle', 7, 'puzzle', { kind: 'frame', id: 'vagues' }, (f) => longestDayRun(f.puzzle)),
  A('puzzle-perfect', 'Puzzle sans faute', 'Résous un puzzle du jour sans aucune déclaration fausse.', 'argent', 'puzzle', 1, 'puzzle', { kind: 'title', id: 'sansfaute' }, (f) => count0(f.puzzle)),
];

/** Les 134 succès : les 34 d'origine, puis les 100 supplémentaires. */
export const ACHIEVEMENTS: readonly AchievementDef[] = [...LEGACY, ...EXTRA_ACHIEVEMENTS];

function count0(p: readonly PuzzleDay[]): number {
  return p.reduce((n, d) => n + (d.wrong === 0 ? 1 : 0), 0);
}

export const achievementById = (id: string): AchievementDef | undefined => ACHIEVEMENTS.find((a) => a.id === id);
export const isAchievementId = (id: unknown): id is string => typeof id === 'string' && ACHIEVEMENTS.some((a) => a.id === id);

/** Succès qui débloque un cosmétique (null pour un cosmétique gratuit). */
export function unlockerOf(kind: CosmeticKind, id: string): AchievementDef | null {
  return ACHIEVEMENTS.find((a) => a.reward?.kind === kind && a.reward.id === id) ?? null;
}

// ---------- calcul ----------

export interface AchievementState {
  def: AchievementDef;
  /** Progression, plafonnée à la cible. */
  progress: number;
  unlocked: boolean;
  /** Date de déblocage (ms), null si verrouillé. */
  at: number | null;
}

/** Date (ms) d'un jour « AAAA-MM-JJ », à midi (heure locale). */
function dayMs(date: string): number {
  const t = new Date(`${date}T12:00:00`).getTime();
  return Number.isFinite(t) ? t : 0;
}

/** Plus petit nombre d'éléments pour lequel la progression atteint la cible (null si jamais). */
function firstReaching(def: AchievementDef, f: Facts, len: number, withPrefix: (n: number) => Facts): number | null {
  if (len <= 0 || def.progress(f) < def.target) return null;
  let lo = 1;
  let hi = len;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (def.progress(withPrefix(mid)) >= def.target) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Moment (ms) où l'expérience cumulée (agrégat, parties, puzzles du jour) franchit le niveau `level`, ou null si
 * elle ne le franchit pas (ou si les données ne permettent pas de le dire). L'agrégat compte à sa dernière date.
 */
export function levelReachedAt(f: Facts, level: number): number | null {
  const need = xpForLevel(level);
  let acc = 0;
  const events: { t: number; xp: number }[] = [];
  if (f.archive && f.archive.games > 0) events.push({ t: f.archive.t, xp: f.archive.xp });
  for (const g of f.games) events.push({ t: g.t, xp: gameXp(g) });
  for (const d of puzzleXpByDay(f.puzzle)) events.push({ t: dayMs(d.date), xp: d.xp });
  if (need <= 0) return events.length ? Math.min(...events.map((e) => e.t)) : null;
  // tri stable : à date égale, l'ordre d'insertion (agrégat, parties, puzzles)
  events.sort((a, b) => a.t - b.t);
  for (const e of events) {
    acc += e.xp;
    if (acc >= need) return e.t;
  }
  return null;
}

/** État de chaque succès. `stored` : dates déjà mémorisées (ms) ; `now` sert aux déblocages sans date calculable. */
export function evaluate(f: Facts, stored: Readonly<Record<string, number>> = {}, now = Date.now()): AchievementState[] {
  return ACHIEVEMENTS.map((def) => {
    const raw = def.progress(f);
    const done = raw >= def.target;
    const memo = Object.prototype.hasOwnProperty.call(stored, def.id) ? stored[def.id] : null;
    if (!done) {
      if (memo !== null) return { def, progress: def.target, unlocked: true, at: memo };
      return { def, progress: Math.max(0, Math.min(def.target, raw)), unlocked: false, at: null };
    }
    let at: number | null = null;
    if (def.source === 'games' && f.archive && f.archive.games > 0 && def.progress({ ...f, games: [] }) >= def.target) {
      at = f.archive.t; // déjà atteint par les parties cumulées : date de la dernière d'entre elles
    } else if (def.source === 'games') {
      const k = firstReaching(def, f, f.games.length, (n) => ({ ...f, games: f.games.slice(0, n) }));
      at = k === null || k > f.games.length ? null : f.games[k - 1].t;
    } else if (def.source === 'puzzle') {
      const k = firstReaching(def, f, f.puzzle.length, (n) => ({ ...f, puzzle: f.puzzle.slice(0, n) }));
      at = k === null || k > f.puzzle.length ? null : dayMs(f.puzzle[k - 1].date);
    } else if (def.source === 'xp') {
      at = levelReachedAt(f, def.target);
    }
    if (at === null) at = memo ?? now;
    else if (memo !== null) at = Math.min(at, memo);
    return { def, progress: def.target, unlocked: true, at };
  });
}

// ---------- mémoire (bb.ach) ----------

export const ACH_KEY = 'bb.ach';
export const ACH_VERSION = 1;

export interface AchMemory {
  v: typeof ACH_VERSION;
  /** id du succès, date de déblocage (ms). */
  unlocked: Record<string, number>;
  /** Succès déjà annoncés par une notification. */
  announced: string[];
  /** Première évaluation faite (les succès déjà acquis à ce moment-là ne sont pas annoncés). */
  seeded: boolean;
  /**
   * Génération du catalogue déjà vue (voir ACH_CATALOG). Absente d'une ancienne mémoire : 1 si elle est
   * amorcée (les 34 premiers succès), 0 sinon. Les succès d'une génération plus récente, déjà acquis à la
   * mise à jour, sont annoncés « en silence ».
   */
  cat: number;
}

const emptyMemory = (): AchMemory => ({ v: ACH_VERSION, unlocked: {}, announced: [], seeded: false, cat: 0 });

export function cleanAchMemory(raw: unknown): AchMemory {
  const out = emptyMemory();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  if (r.v !== ACH_VERSION) return out;
  if (r.unlocked && typeof r.unlocked === 'object' && !Array.isArray(r.unlocked)) {
    for (const [id, t] of Object.entries(r.unlocked as Record<string, unknown>)) {
      if (isAchievementId(id) && typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= 8.64e15) out.unlocked[id] = t;
    }
  }
  if (Array.isArray(r.announced)) out.announced = [...new Set(r.announced.filter(isAchievementId))];
  out.seeded = r.seeded === true;
  out.cat = typeof r.cat === 'number' && Number.isInteger(r.cat) && r.cat >= 0 && r.cat <= ACH_CATALOG ? r.cat : out.seeded ? 1 : 0;
  return out;
}

export function loadAchMemory(store: KeyValueStore): AchMemory {
  try {
    const raw = store.getItem(ACH_KEY);
    if (!raw || raw.length > 60_000) return emptyMemory();
    return cleanAchMemory(JSON.parse(raw));
  } catch {
    return emptyMemory();
  }
}

/** Enregistre la mémoire. Retourne false si l'écriture a échoué (stockage plein ou bloqué). */
export function saveAchMemory(store: KeyValueStore, m: AchMemory): boolean {
  try {
    store.setItem(ACH_KEY, JSON.stringify(m));
    return true;
  } catch {
    return false;
  }
}

/** Fusionne deux mémoires (import) : dates les plus anciennes, annonces cumulées. */
export function mergeAchMemory(a: AchMemory, b: AchMemory): AchMemory {
  const unlocked = { ...a.unlocked };
  for (const [id, t] of Object.entries(b.unlocked)) unlocked[id] = id in unlocked ? Math.min(unlocked[id], t) : t;
  return { v: ACH_VERSION, unlocked, announced: [...new Set([...a.announced, ...b.announced])], seeded: a.seeded || b.seeded, cat: Math.min(a.cat, b.cat) };
}

/** Données réelles du téléphone : carrière (depuis l'historique), tutoriel, puzzle du jour. */
export function gatherFacts(store: KeyValueStore): Facts {
  const { games, archive } = syncCareerFull(store);
  let tutorialDone = false;
  try {
    tutorialDone = loadProgress(store)?.done === true;
  } catch {
    tutorialDone = false;
  }
  const puzzle: PuzzleDay[] = [];
  try {
    const save = loadPuzzleSave(store);
    for (const [date, rec] of Object.entries(save.days)) if (rec.result) puzzle.push({ date, counted: rec.counted, wrong: rec.result.wrong, score: rec.result.score, pieces: rec.result.pieces });
    puzzle.sort((a, b) => (a.date < b.date ? -1 : 1));
  } catch {
    /* puzzle illisible : aucun succès de puzzle calculé */
  }
  return { games, archive, puzzle, tutorialDone };
}

export interface CheckResult {
  states: AchievementState[];
  /** Succès débloqués depuis la dernière annonce (vide à la toute première évaluation). */
  newly: AchievementState[];
}

/**
 * Calcule les succès, met à jour la mémoire (dates de déblocage, annonces) et renvoie les nouveautés.
 * La toute première évaluation « sème » la mémoire sans rien annoncer : un joueur qui a déjà un historique
 * ne reçoit pas vingt notifications d'un coup.
 */
export function checkAchievements(store: KeyValueStore, facts: Facts = gatherFacts(store), now = Date.now()): CheckResult {
  const mem = loadAchMemory(store);
  const states = evaluate(facts, mem.unlocked, now);
  const before = JSON.stringify(mem);
  for (const s of states) if (s.unlocked && s.at !== null) mem.unlocked[s.def.id] = mem.unlocked[s.def.id] === undefined ? s.at : Math.min(mem.unlocked[s.def.id], s.at);
  let newly: AchievementState[] = [];
  const unlockedIds = states.filter((s) => s.unlocked).map((s) => s.def.id);
  if (!mem.seeded) {
    mem.seeded = true;
    mem.announced = [...new Set([...mem.announced, ...unlockedIds])];
  } else {
    if (mem.cat < ACH_CATALOG) {
      // Mise à jour de l'appli : les succès nouveaux déjà atteints sont acquis sans notification (leur date est calculée).
      const silent = states.filter((s) => s.unlocked && (s.def.since ?? 1) > mem.cat).map((s) => s.def.id);
      mem.announced = [...new Set([...mem.announced, ...silent])];
    }
    newly = states.filter((s) => s.unlocked && !mem.announced.includes(s.def.id));
    if (newly.length) mem.announced = [...mem.announced, ...newly.map((s) => s.def.id)];
  }
  mem.cat = ACH_CATALOG;
  if (JSON.stringify(mem) !== before) saveAchMemory(store, mem);
  return { states, newly };
}

/** Ids des cosmétiques débloqués (gratuits compris : à compléter par l'appelant avec les valeurs de départ). */
export function unlockedRewards(states: readonly AchievementState[]): Record<CosmeticKind, Set<string>> {
  const out: Record<CosmeticKind, Set<string>> = { frame: new Set(), banner: new Set(), title: new Set() };
  for (const s of states) if (s.unlocked && s.def.reward) out[s.def.reward.kind].add(s.def.reward.id);
  return out;
}
