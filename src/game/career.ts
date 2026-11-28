/**
 * Carrière : résumés compacts des parties terminées, conservés au-delà de l'historique.
 *
 * L'historique (history.ts) ne garde que les 50 dernières parties et l'utilisateur peut en supprimer.
 * Les statistiques, l'expérience et les succès ne doivent ni plafonner ni reculer : chaque partie
 * est donc résumée UNE fois (clé : identifiant de la partie) dans une liste à part, plafonnée
 * à MAX_CAREER entrées. Le format de l'historique n'est pas touché ; le calcul reste reproductible,
 * puisqu'un résumé ne dépend que de la partie qu'il décrit (`summarizeGame`).
 *
 * Les parties « un seul téléphone » ne sont pas résumées : il n'y a pas de « moi » dans une partie
 * qu'on se passe de main en main (comme l'écran Mes parties, qui n'y parle ni de victoire ni de défaite).
 */

import { DEFAULT_MODE, parseMode, type GameModeId, type PieceSet } from '../engine';
import { finalRanking, fogActive, loadHistory, replaySession, type HistGame } from './history';
import type { KeyValueStore } from './session';
import { gameXp } from './xp';

export const CAREER_KEY = 'bb.career';
export const CAREER_VERSION = 1;
export const MAX_CAREER = 1000;
export const MAX_NAME = 20;
/** Taille maximale (en caractères) d'une carrière enregistrée, lue ou importée. */
export const MAX_CAREER_CHARS = 1_500_000;

export interface Foe {
  /** Prénom de l'adversaire, tel qu'il s'est présenté. */
  name: string;
  /** Sa place finale (1 = vainqueur). */
  rank: number;
}

export interface GameSummary {
  id: string;
  /** Date de fin (ms). */
  t: number;
  ctx: 'online' | 'bot';
  /** Nombre de joueurs. */
  n: number;
  gm: GameModeId;
  won: boolean;
  /** Ma place finale (1 = vainqueur). */
  rank: number;
  /** Mes déclarations justes (une pièce blindée touchée compte) et ratées. */
  ok: number;
  bad: number;
  shots: number;
  spells: number;
  /** Noms des formes que j'ai coulées. */
  sunk: string[];
  armored: number;
  ghost: number;
  /** Mes pièces encore à flot à la fin (null : inconnu). */
  left: number | null;
  foes: Foe[];
}

// eslint-disable-next-line no-control-regex
const cleanName = (s: unknown): string => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffe\uffff]/g, '').trim().slice(0, MAX_NAME) : '');

/** Mode réellement joué : le Brouillard n'existe qu'en ligne (une ancienne partie robot réglée sur Brouillard n'en avait pas). */
function effectiveMode(g: HistGame): GameModeId {
  const gm = parseMode(g.gm) ?? DEFAULT_MODE;
  return gm === 'fog' && !fogActive(g) ? DEFAULT_MODE : gm;
}

/** Résume une partie terminée. null pour une partie à un seul téléphone. */
export function summarizeGame(g: HistGame, set: PieceSet): GameSummary | null {
  if (g.mode === 'local') return null;
  const me = g.me;
  const sunk: string[] = [];
  let ok = 0;
  let bad = 0;
  let shots = 0;
  let spells = 0;
  let armored = 0;
  let ghost = 0;
  for (const e of g.log) {
    if (e.by !== me) continue;
    if (e.action.kind === 'shot') shots++;
    else if (e.action.kind === 'spell') spells++;
    else if (e.action.kind === 'claim' && e.result.kind === 'claim') {
      if (!e.result.ok) {
        bad++;
        continue;
      }
      ok++;
      if (e.result.shield) continue; // bouclier brisé : juste, mais pas coulée
      const c = e.action.claim;
      const shape = set.shapes.find((s) => s.id === c.shape);
      sunk.push((shape?.name ?? c.shape).slice(0, 40));
      if (shape?.ghost === true) ghost++;
      if (set.entries.some((x) => x.shape === c.shape && x.color === c.color && x.armored === true)) armored++;
    }
  }
  const ranking = finalRanking(g);
  const rankOf = (i: number) => ranking.indexOf(i as never) + 1 || g.names.length;
  let left: number | null = null;
  try {
    const s = replaySession(g, set, me, g.log.length);
    const cat = s.catalog;
    // Mes pièces à moi : sans les Renforts des autres, sans celles retirées par un désavantage de revanche
    if (cat) left = Math.max(0, s.myPieces.length - s.mySunk.size);
  } catch {
    left = null;
  }
  const foes: Foe[] = [];
  g.names.forEach((name, i) => {
    if (i !== me) foes.push({ name: cleanName(name) || `Joueur ${i + 1}`, rank: rankOf(i) });
  });
  return {
    id: g.id,
    t: g.t,
    ctx: g.mode === 'bot' ? 'bot' : 'online',
    n: g.names.length,
    gm: effectiveMode(g),
    won: g.win === me,
    rank: rankOf(me),
    ok,
    bad,
    shots,
    spells,
    sunk: sunk.slice(0, 30),
    armored,
    ghost,
    left,
    foes,
  };
}

// ---------- validation ----------

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;

/** Résumé bien formé (stockage ou import : tout est non fiable). Retourne une copie nettoyée, ou null. */
export function cleanSummary(x: unknown): GameSummary | null {
  if (!isObj(x)) return null;
  if (typeof x.id !== 'string' || !x.id || x.id.length > 64) return null;
  if (typeof x.t !== 'number' || !Number.isFinite(x.t) || x.t < 0 || x.t > 8.64e15) return null;
  if (x.ctx !== 'online' && x.ctx !== 'bot') return null;
  if (!isInt(x.n, 2, 4) || typeof x.won !== 'boolean' || !isInt(x.rank, 1, 4)) return null;
  const gm = parseMode(x.gm);
  if (gm === null) return null;
  if (!isInt(x.ok, 0, 500) || !isInt(x.bad, 0, 500) || !isInt(x.shots, 0, 5000) || !isInt(x.spells, 0, 5000)) return null;
  if (!isInt(x.armored, 0, 100) || !isInt(x.ghost, 0, 100)) return null;
  if (x.left !== null && !isInt(x.left, 0, 200)) return null;
  if (!Array.isArray(x.sunk) || x.sunk.length > 30 || !x.sunk.every((s) => typeof s === 'string' && s.length <= 40)) return null;
  if (!Array.isArray(x.foes) || x.foes.length > 3 || !x.foes.every((f) => isObj(f) && typeof f.name === 'string' && f.name.length <= MAX_NAME && isInt(f.rank, 1, 4))) return null;
  return {
    id: x.id,
    t: x.t,
    ctx: x.ctx,
    n: x.n,
    gm,
    won: x.won,
    rank: x.rank,
    ok: x.ok,
    bad: x.bad,
    shots: x.shots,
    spells: x.spells,
    sunk: [...(x.sunk as string[])],
    armored: x.armored,
    ghost: x.ghost,
    left: x.left as number | null,
    foes: (x.foes as Foe[]).map((f) => ({ name: cleanName(f.name), rank: f.rank })),
  };
}

// ---------- agrégat des parties retirées ----------

/**
 * Cumul des parties qui ont quitté la liste (au-delà de MAX_CAREER) : tout ce que comptent l'expérience,
 * les statistiques et les succès y est conservé, pour que rien ne recule après 1000 parties.
 * Seul le bilan par ami ignore ces très anciennes parties (il ne garde pas de noms d'adversaires).
 */
export interface Archive {
  games: number;
  wins: number;
  xp: number;
  ok: number;
  bad: number;
  shots: number;
  spells: number;
  /** Pièces coulées (nombre de noms de formes dans `sunk`). */
  sunk: number;
  armored: number;
  ghost: number;
  /** Victoires sans déclaration ratée (avec au moins une juste). */
  clean: number;
  botWins: number;
  wins3: number;
  wins4: number;
  fogWins: number;
  /** Victoires avec une seule pièce à flot. */
  lastPiece: number;
  /** Modes dans lesquels j'ai gagné. */
  modesWon: string[];
  /** Parties par mode. */
  modes: Record<string, number>;
  /** Pièces coulées par nom de forme (200 formes au plus). */
  shapes: Record<string, number>;
  bestStreak: number;
  /** Série de victoires en cours à la fin de l'agrégat (elle se prolonge dans les parties conservées). */
  tailStreak: number;
  /** Date de la plus récente partie cumulée (ms), 0 si vide. */
  t: number;
}

const MAX_SHAPES = 200;

export const emptyArchive = (): Archive => ({
  games: 0, wins: 0, xp: 0, ok: 0, bad: 0, shots: 0, spells: 0, sunk: 0, armored: 0, ghost: 0, clean: 0, botWins: 0, wins3: 0, wins4: 0,
  fogWins: 0, lastPiece: 0, modesWon: [], modes: {}, shapes: {}, bestStreak: 0, tailStreak: 0, t: 0,
});

/** Ajoute une partie (la plus ancienne de celles qui restent) à une copie de l'agrégat. */
export function foldGame(a: Archive, g: GameSummary): Archive {
  const out: Archive = { ...a, modesWon: [...a.modesWon], modes: { ...a.modes }, shapes: { ...a.shapes } };
  out.games++;
  out.xp += gameXp(g);
  out.ok += g.ok;
  out.bad += g.bad;
  out.shots += g.shots;
  out.spells += g.spells;
  out.sunk += g.sunk.length;
  out.armored += g.armored;
  out.ghost += g.ghost;
  out.modes[g.gm] = (out.modes[g.gm] ?? 0) + 1;
  for (const name of g.sunk) {
    if (name in out.shapes) out.shapes[name]++;
    else if (Object.keys(out.shapes).length < MAX_SHAPES) out.shapes[name] = 1;
  }
  if (g.won) {
    out.wins++;
    out.tailStreak++;
    if (out.tailStreak > out.bestStreak) out.bestStreak = out.tailStreak;
    if (g.bad === 0 && g.ok >= 1) out.clean++;
    if (g.ctx === 'bot') out.botWins++;
    if (g.n === 3) out.wins3++;
    if (g.n === 4) out.wins4++;
    if (g.gm === 'fog') out.fogWins++;
    if (g.left === 1) out.lastPiece++;
    if (!out.modesWon.includes(g.gm)) out.modesWon.push(g.gm);
  } else {
    out.tailStreak = 0;
  }
  out.t = Math.max(out.t, g.t);
  return out;
}

const COUNTERS = ['games', 'wins', 'xp', 'ok', 'bad', 'shots', 'spells', 'sunk', 'armored', 'ghost', 'clean', 'botWins', 'wins3', 'wins4', 'fogWins', 'lastPiece', 'bestStreak', 'tailStreak'] as const;
const ARCHIVE_KEYS = [...COUNTERS, 'modesWon', 'modes', 'shapes', 't'].sort().join(',');

/** Agrégat bien formé (stockage ou import : tout est non fiable), ou null. */
export function cleanArchive(x: unknown): Archive | null {
  if (!isObj(x)) return null;
  if (Object.keys(x).sort().join(',') !== ARCHIVE_KEYS) return null;
  const out = emptyArchive();
  for (const k of COUNTERS) {
    const v = x[k];
    if (!isInt(v, 0, 1_000_000_000)) return null;
    out[k] = v;
  }
  if (out.wins > out.games || out.tailStreak > out.bestStreak) return null;
  if (typeof x.t !== 'number' || !Number.isFinite(x.t) || x.t < 0 || x.t > 8.64e15) return null;
  out.t = x.t;
  if (!Array.isArray(x.modesWon) || x.modesWon.length > 30) return null;
  for (const m of x.modesWon) {
    const id = parseMode(m);
    if (id === null) return null;
    if (!out.modesWon.includes(id)) out.modesWon.push(id);
  }
  if (!isObj(x.modes) || Object.keys(x.modes).length > 30) return null;
  for (const [k, v] of Object.entries(x.modes)) {
    if (parseMode(k) === null || !isInt(v, 0, 1_000_000_000)) return null;
    out.modes[k] = v;
  }
  if (!isObj(x.shapes) || Object.keys(x.shapes).length > MAX_SHAPES) return null;
  for (const [k, v] of Object.entries(x.shapes)) {
    if (k.length > 40 || !isInt(v, 0, 1_000_000_000)) return null;
    out.shapes[k] = v;
  }
  return out;
}

export interface CareerFile {
  v: typeof CAREER_VERSION;
  /** Du plus ancien au plus récent. */
  games: GameSummary[];
  /** Cumul des parties retirées de la liste (rien ne recule après MAX_CAREER parties). */
  archive: Archive;
}

/**
 * Fusionne des listes de résumés (clé : id), du plus ancien au plus récent. Au-delà de MAX_CAREER, les plus
 * anciennes sont cumulées dans l'agrégat. Une partie plus ancienne que la dernière partie déjà cumulée
 * est considérée comme déjà comptée (un import ne la recompte pas).
 */
export function mergeCareer(archive: Archive, ...lists: GameSummary[][]): { games: GameSummary[]; archive: Archive } {
  const byId = new Map<string, GameSummary>();
  for (const list of lists) for (const g of list) if (!byId.has(g.id) && !(archive.games > 0 && g.t <= archive.t)) byId.set(g.id, g);
  const all = [...byId.values()].sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  if (all.length <= MAX_CAREER) return { games: all, archive };
  let arc = archive;
  for (const g of all.slice(0, all.length - MAX_CAREER)) arc = foldGame(arc, g);
  return { games: all.slice(all.length - MAX_CAREER), archive: arc };
}

/** Fusionne des listes de résumés (clé : id), du plus ancien au plus récent, au plus MAX_CAREER (sans agrégat). */
export function mergeSummaries(...lists: GameSummary[][]): GameSummary[] {
  return mergeCareer(emptyArchive(), ...lists).games;
}

/** Lit la carrière ; valeur absente, abîmée ou d'une autre version : liste vide. Ne lève jamais. */
export function loadCareer(store: KeyValueStore): CareerFile {
  const empty: CareerFile = { v: CAREER_VERSION, games: [], archive: emptyArchive() };
  try {
    const raw = store.getItem(CAREER_KEY);
    if (!raw || raw.length > MAX_CAREER_CHARS) return empty;
    const f = JSON.parse(raw) as unknown;
    if (!isObj(f) || f.v !== CAREER_VERSION || !Array.isArray(f.games)) return empty;
    const games: GameSummary[] = [];
    for (const g of f.games.slice(0, MAX_CAREER * 2)) {
      const c = cleanSummary(g);
      if (c) games.push(c);
    }
    const archive = (f.archive === undefined ? null : cleanArchive(f.archive)) ?? emptyArchive();
    return { v: CAREER_VERSION, ...mergeCareer(archive, games) };
  } catch {
    return empty;
  }
}

/** Enregistre la carrière. Retourne false si l'écriture a échoué (stockage plein ou bloqué). */
export function saveCareer(store: KeyValueStore, games: GameSummary[], archive: Archive = emptyArchive()): boolean {
  try {
    store.setItem(CAREER_KEY, JSON.stringify({ v: CAREER_VERSION, ...mergeCareer(archive, games) }));
    return true;
  } catch {
    return false; // le prochain passage recalculera depuis l'historique
  }
}

let memo: { raw: string | null; careerRaw: string | null; file: CareerFile } | null = null;

/**
 * Ajoute à la carrière les parties de l'historique qui n'y sont pas encore, puis la retourne
 * (du plus ancien au plus récent) avec l'agrégat des parties retirées. Un résumé déjà enregistré
 * n'est jamais recalculé. Mémorisé tant que l'historique et la carrière enregistrés ne changent pas.
 */
export function syncCareerFull(store: KeyValueStore, historyKey = 'bb.hist'): CareerFile {
  let raw: string | null = null;
  let careerRaw: string | null = null;
  try {
    raw = store.getItem(historyKey);
    careerRaw = store.getItem(CAREER_KEY);
  } catch {
    /* lecture impossible */
  }
  if (memo && memo.raw === raw && memo.careerRaw === careerRaw) return memo.file;
  const career = loadCareer(store);
  const known = new Set(career.games.map((g) => g.id));
  const fresh: GameSummary[] = [];
  const hist = loadHistory(store);
  for (const g of hist.games) {
    if (known.has(g.id)) continue;
    const set = hist.sets[g.set];
    if (!set) continue;
    try {
      const s = summarizeGame(g, set);
      if (s) fresh.push(s);
    } catch {
      /* une partie illisible ne bloque pas les autres */
    }
  }
  let file = career;
  if (fresh.length) {
    file = { v: CAREER_VERSION, ...mergeCareer(career.archive, career.games, fresh) };
    saveCareer(store, file.games, file.archive);
  }
  let after: string | null = null;
  try {
    after = store.getItem(CAREER_KEY);
  } catch {
    after = null;
  }
  memo = { raw, careerRaw: after, file };
  return file;
}

/** Les parties de la carrière (sans l'agrégat), du plus ancien au plus récent. */
export function syncCareer(store: KeyValueStore, historyKey = 'bb.hist'): GameSummary[] {
  return syncCareerFull(store, historyKey).games;
}

/** Oublie la mémoire de syncCareer (tests, import). */
export function resetCareerMemo(): void {
  memo = null;
}
