/**
 * Progression du puzzle du jour, enregistrée sur ce téléphone (versionnée, tolérante aux
 * erreurs de stockage). Un enregistrement par date. Module sans DOM.
 *
 * Série et meilleur score ne comptent que les puzzles joués le jour même (`counted`) :
 * rejouer un jour passé n'a aucun effet dessus.
 */

import { GENERATOR_VERSION, isDateKey, shiftDay, type PuzzleProgress } from './puzzle';
import type { KeyValueStore } from './session';
import type { PuzzleXpDay } from './xp';

export const PUZZLE_KEY = 'bb.puzzle';
const VERSION = 1;
/** Les parties jamais terminées de plus de 30 jours sont oubliées. */
const KEEP_UNFINISHED_DAYS = 30;

export interface PuzzleResult {
  shots: number;
  wrong: number;
  score: number;
  ms: number;
  pieces: number;
}

export interface DayRecord {
  /** Version du générateur avec lequel la progression a été enregistrée. */
  gen: number;
  /** Joué le jour même : entre dans la série et le meilleur score. */
  counted: boolean;
  /** Partie en cours. */
  progress?: PuzzleProgress;
  /** Résultat, une fois résolu. */
  result?: PuzzleResult;
}

export interface PuzzleSave {
  v: number;
  days: Record<string, DayRecord>;
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x >= 0;

function cleanResult(r: unknown): PuzzleResult | undefined {
  if (!r || typeof r !== 'object') return undefined;
  const x = r as PuzzleResult;
  if (!num(x.shots) || !num(x.wrong) || !num(x.score) || !num(x.ms) || !num(x.pieces)) return undefined;
  return { shots: x.shots, wrong: x.wrong, score: x.score, ms: x.ms, pieces: x.pieces };
}

/** Lit la sauvegarde ; renvoie une sauvegarde vide si elle est absente, abîmée ou d'une autre version. */
export function loadPuzzleSave(store: KeyValueStore): PuzzleSave {
  const empty: PuzzleSave = { v: VERSION, days: {} };
  try {
    const raw = store.getItem(PUZZLE_KEY);
    if (!raw) return empty;
    const data = JSON.parse(raw) as PuzzleSave;
    if (!data || typeof data !== 'object' || data.v !== VERSION || !data.days || typeof data.days !== 'object') return empty;
    const days: Record<string, DayRecord> = {};
    for (const [date, rec] of Object.entries(data.days)) {
      if (!isDateKey(date) || !rec || typeof rec !== 'object') continue;
      const result = cleanResult(rec.result);
      const progress = rec.progress && typeof rec.progress === 'object' ? rec.progress : undefined;
      if (!result && !progress) continue;
      // Une partie commencée avec un autre générateur n'a plus de sens ; un résultat reste valable.
      if (!result && rec.gen !== GENERATOR_VERSION) continue;
      days[date] = { gen: typeof rec.gen === 'number' ? rec.gen : 0, counted: rec.counted === true, progress: result ? undefined : progress, result };
    }
    return { v: VERSION, days };
  } catch {
    return empty;
  }
}

/** Écrit un jour ; ne lève jamais. Nettoie les vieilles parties non terminées. */
export function savePuzzleDay(store: KeyValueStore, date: string, record: DayRecord, today: string): void {
  try {
    const save = loadPuzzleSave(store);
    save.days[date] = record.result ? { gen: record.gen, counted: record.counted, result: record.result } : record;
    const limit = shiftDay(today, -KEEP_UNFINISHED_DAYS);
    for (const [d, rec] of Object.entries(save.days)) if (!rec.result && d < limit) delete save.days[d];
    store.setItem(PUZZLE_KEY, JSON.stringify(save));
  } catch {
    /* stockage indisponible : la partie continue sans sauvegarde */
  }
}

const countedSolved = (rec: DayRecord | undefined): rec is DayRecord & { result: PuzzleResult } => !!rec && rec.counted && !!rec.result;

export interface PuzzleStats {
  /** Jours de suite résolus le jour même, jusqu'à aujourd'hui (ou hier si aujourd'hui n'est pas encore fait). */
  streak: number;
  /** Plus petit score parmi les puzzles du jour résolus, ou null. */
  best: number | null;
}

export function puzzleStats(save: PuzzleSave, today: string): PuzzleStats {
  let streak = 0;
  let d = countedSolved(save.days[today]) ? today : shiftDay(today, -1);
  while (countedSolved(save.days[d]) && streak < 100000) {
    streak++;
    d = shiftDay(d, -1);
  }
  let best: number | null = null;
  for (const rec of Object.values(save.days)) if (countedSolved(rec) && (best === null || rec.result.score < best)) best = rec.result.score;
  return { streak, best };
}

/** Les puzzles résolus, par date croissante, au format de l'expérience (voir puzzleXp dans xp.ts). */
export function puzzleResults(save: PuzzleSave): PuzzleXpDay[] {
  const out: PuzzleXpDay[] = [];
  for (const [date, rec] of Object.entries(save.days)) if (rec.result) out.push({ date, counted: rec.counted, wrong: rec.result.wrong, score: rec.result.score, pieces: rec.result.pieces });
  return out.sort((a, b) => (a.date < b.date ? -1 : 1));
}

// ---------- export et import ----------

/** Un puzzle résolu, tel qu'écrit dans un fichier de profil. */
export interface PuzzleExportDay extends PuzzleResult {
  date: string;
  counted: boolean;
}

/** Au plus ce nombre de jours dans un fichier de profil (une dizaine d'années). */
export const MAX_PUZZLE_EXPORT = 4000;
const EXPORT_DAY_KEYS = ['counted', 'date', 'ms', 'pieces', 'score', 'shots', 'wrong'];

/** Les puzzles résolus (un par date, par date croissante) pour le fichier de profil. */
export function exportPuzzle(save: PuzzleSave): PuzzleExportDay[] {
  const out: PuzzleExportDay[] = [];
  for (const [date, rec] of Object.entries(save.days)) if (rec.result) out.push({ date, counted: rec.counted, ...rec.result });
  return out.sort((a, b) => (a.date < b.date ? -1 : 1)).slice(0, MAX_PUZZLE_EXPORT);
}

const isCount = (x: unknown, max: number): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= max;

/** Lecture STRICTE des puzzles d'un fichier de profil : null au moindre écart (clé en trop, type, borne, date en double). */
export function cleanPuzzleExport(x: unknown): PuzzleExportDay[] | null {
  if (!Array.isArray(x) || x.length > MAX_PUZZLE_EXPORT) return null;
  const seen = new Set<string>();
  const out: PuzzleExportDay[] = [];
  for (const d of x) {
    if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
    const r = d as Record<string, unknown>;
    const keys = Object.keys(r).sort();
    if (keys.length !== EXPORT_DAY_KEYS.length || !keys.every((k, i) => k === EXPORT_DAY_KEYS[i])) return null;
    if (!isDateKey(r.date) || r.date < '2020-01-01' || r.date > '2100-12-31' || seen.has(r.date)) return null;
    if (typeof r.counted !== 'boolean') return null;
    if (!isCount(r.shots, 100_000) || !isCount(r.wrong, 100_000) || !isCount(r.score, 200_000) || !isCount(r.ms, 1e9) || !isCount(r.pieces, 100)) return null;
    seen.add(r.date);
    out.push({ date: r.date, counted: r.counted, shots: r.shots, wrong: r.wrong, score: r.score, ms: r.ms, pieces: r.pieces });
  }
  return out;
}

/** Le meilleur de deux résultats d'un même jour : joué le jour même d'abord, puis le plus petit score, puis le moins de fautes, puis le plus rapide. */
export function betterDay(a: { counted: boolean; result: PuzzleResult }, b: { counted: boolean; result: PuzzleResult }): 'a' | 'b' {
  if (a.counted !== b.counted) return a.counted ? 'a' : 'b';
  if (a.result.score !== b.result.score) return a.result.score < b.result.score ? 'a' : 'b';
  if (a.result.wrong !== b.result.wrong) return a.result.wrong < b.result.wrong ? 'a' : 'b';
  return b.result.ms < a.result.ms ? 'b' : 'a';
}

/**
 * Fusionne des puzzles importés dans la sauvegarde du téléphone, par date (une date n'existe qu'une fois : rien
 * n'est compté deux fois), en gardant le meilleur des deux. Une seule écriture. Retourne false si elle échoue.
 */
export function mergePuzzleResults(store: KeyValueStore, imported: readonly PuzzleExportDay[], today: string): boolean {
  if (imported.length === 0) return true;
  try {
    const save = loadPuzzleSave(store);
    for (const d of imported) {
      const mine = save.days[d.date];
      const theirs = { counted: d.counted, result: { shots: d.shots, wrong: d.wrong, score: d.score, ms: d.ms, pieces: d.pieces } };
      if (mine?.result && betterDay({ counted: mine.counted, result: mine.result }, theirs) === 'a') continue;
      save.days[d.date] = { gen: mine?.gen ?? GENERATOR_VERSION, counted: theirs.counted, result: theirs.result };
    }
    const limit = shiftDay(today, -KEEP_UNFINISHED_DAYS);
    for (const [d, rec] of Object.entries(save.days)) if (!rec.result && d < limit) delete save.days[d];
    store.setItem(PUZZLE_KEY, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
}
