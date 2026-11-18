/**
 * Progression du puzzle du jour, enregistrée sur ce téléphone (versionnée, tolérante aux
 * erreurs de stockage). Un enregistrement par date. Module sans DOM.
 *
 * Série et meilleur score ne comptent que les puzzles joués le jour même (`counted`) :
 * rejouer un jour passé n'a aucun effet dessus.
 */

import { GENERATOR_VERSION, isDateKey, shiftDay, type PuzzleProgress } from './puzzle';
import type { KeyValueStore } from './session';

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
