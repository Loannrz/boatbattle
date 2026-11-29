/**
 * Expérience et niveau du joueur : formules pures, calculées depuis les résumés de parties.
 *
 * Par partie :
 *   10 pour avoir joué
 *   + 30 pour une victoire (+ 10 par adversaire au-delà du premier : 40 à trois joueurs, 50 à quatre)
 *   + 5 pour une défaite
 *   + 2 par déclaration juste, jusqu'à 5 par partie (10 au plus)
 *   contre le robot : le total est divisé par deux (arrondi)
 *
 * Courbe douce : l'expérience cumulée pour atteindre le niveau L est round(60 × (L - 1)^1,5).
 * Niveau 2 à 60, niveau 5 à 480, niveau 10 à 1 620, niveau 20 à 4 970, niveau 50 à 20 600.
 */

import type { Archive, GameSummary } from './career';
import { shiftDay } from './puzzle';

export const XP_RULES = {
  game: 10,
  win: 30,
  winPerExtraFoe: 10,
  loss: 5,
  claim: 2,
  claimCap: 5,
  botFactor: 0.5,
} as const;

export const LEVEL_BASE = 60;
export const LEVEL_EXPONENT = 1.5;
export const LEVEL_MAX = 99;

/** Expérience gagnée sur une partie. */
export function gameXp(g: Pick<GameSummary, 'won' | 'n' | 'ok' | 'ctx'> & { gm?: string }): number {
  const foes = g.gm === 'teams' ? Math.min(g.n, 3) : g.n; // Équipes : 2 adversaires (le coéquipier ne compte pas), comme à 3 joueurs
  const base = XP_RULES.game + (g.won ? XP_RULES.win + XP_RULES.winPerExtraFoe * Math.max(0, foes - 2) : XP_RULES.loss) + Math.min(g.ok, XP_RULES.claimCap) * XP_RULES.claim;
  return g.ctx === 'bot' ? Math.round(base * XP_RULES.botFactor) : base;
}

/**
 * Puzzle du jour : +15 pour l'avoir terminé le jour même, +10 sans déclaration fausse, +10 si le score
 * (tirs + déclarations fausses) est au plus 2 par pièce (+5 jusqu'à 3 par pièce), +5 par jour de suite
 * (au plus +25). Une seule fois par date ; un puzzle d'un jour passé ne rapporte rien.
 */
export const PUZZLE_XP = { done: 15, clean: 10, scoreGreat: 10, scoreGood: 5, perDay: 5, dayCap: 25, greatPerPiece: 2, goodPerPiece: 3 } as const;

/** Un puzzle du jour résolu (les résultats enregistrés sur le téléphone, un par date). */
export interface PuzzleXpDay {
  date: string;
  /** Joué le jour même. */
  counted: boolean;
  wrong: number;
  score?: number;
  pieces?: number;
}

export interface PuzzleXpDetail {
  total: number;
  /** Jours de suite (celui-ci compris). */
  streak: number;
  lines: { label: string; xp: number }[];
}

/** Jours de suite au-delà desquels la série ne rapporte plus rien de plus (dayCap / perDay). */
const STREAK_XP_DAYS = Math.ceil(PUZZLE_XP.dayCap / PUZZLE_XP.perDay);

/** Jours de suite (celui-ci compris) se terminant à `date`, en s'arrêtant à `limit`. */
function streakAt(date: string, counted: ReadonlySet<string>, limit: number): number {
  let streak = 1;
  for (let k = shiftDay(date, -1); counted.has(k) && streak < limit; k = shiftDay(k, -1)) streak++;
  return streak;
}

function dayDetail(d: PuzzleXpDay, counted: ReadonlySet<string>, limit: number): PuzzleXpDetail {
  const streak = streakAt(d.date, counted, limit);
  const lines: { label: string; xp: number }[] = [{ label: 'Puzzle terminé', xp: PUZZLE_XP.done }];
  if (d.wrong === 0) lines.push({ label: 'Sans faute', xp: PUZZLE_XP.clean });
  if (d.score !== undefined && d.pieces !== undefined && d.pieces > 0) {
    if (d.score <= d.pieces * PUZZLE_XP.greatPerPiece) lines.push({ label: `Score de ${d.score}`, xp: PUZZLE_XP.scoreGreat });
    else if (d.score <= d.pieces * PUZZLE_XP.goodPerPiece) lines.push({ label: `Score de ${d.score}`, xp: PUZZLE_XP.scoreGood });
  }
  lines.push({ label: streak > 1 ? `Série de ${streak} jours` : 'Premier jour de série', xp: Math.min(PUZZLE_XP.dayCap, PUZZLE_XP.perDay * streak) });
  return { total: lines.reduce((n, l) => n + l.xp, 0), streak, lines };
}

/** Détail de l'XP du puzzle d'une date (null : introuvable ou pas joué le jour même). */
export function puzzleDayXp(days: readonly PuzzleXpDay[], date: string): PuzzleXpDetail | null {
  const counted = new Set(days.filter((d) => d.counted).map((d) => d.date));
  const d = days.find((x) => x.date === date && x.counted);
  return d ? dayDetail(d, counted, 1000) : null;
}

/**
 * XP gagnée par chaque date jouée le jour même (une fois par date), par date croissante. Linéaire : la série
 * ne rapporte rien de plus au-delà de STREAK_XP_DAYS jours, on ne la remonte pas plus loin. L'XP d'un jour ne
 * dépend que des jours qui le précèdent (le cumul d'un préfixe est donc celui du début de la liste).
 */
export function puzzleXpByDay(days: readonly PuzzleXpDay[]): { date: string; xp: number }[] {
  const first = new Map<string, PuzzleXpDay>();
  for (const d of days) if (d.counted && !first.has(d.date)) first.set(d.date, d);
  const counted = new Set(first.keys());
  return [...first.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((d) => ({ date: d.date, xp: dayDetail(d, counted, STREAK_XP_DAYS).total }));
}

/** XP de tous les puzzles du jour résolus (calculé depuis les résultats enregistrés : jamais compté deux fois). */
export function puzzleXp(days: readonly PuzzleXpDay[]): number {
  let x = 0;
  for (const d of puzzleXpByDay(days)) x += d.xp;
  return x;
}

/** Expérience totale : parties conservées + parties déjà cumulées dans l'agrégat + puzzles du jour. */
export function totalXp(games: readonly GameSummary[], archive?: Pick<Archive, 'xp'>, puzzle: readonly PuzzleXpDay[] = []): number {
  let x = archive?.xp ?? 0;
  for (const g of games) x += gameXp(g);
  return x + puzzleXp(puzzle);
}

/** Expérience cumulée nécessaire pour atteindre le niveau `level` (1 : 0). */
export function xpForLevel(level: number): number {
  const l = Math.max(1, Math.min(LEVEL_MAX, Math.floor(level)));
  return Math.round(LEVEL_BASE * (l - 1) ** LEVEL_EXPONENT);
}

/** Niveau atteint avec `xp` points (de 1 à LEVEL_MAX). */
export function levelFromXp(xp: number): number {
  const x = Number.isFinite(xp) ? Math.max(0, xp) : 0;
  let level = Math.min(LEVEL_MAX, Math.floor((x / LEVEL_BASE) ** (1 / LEVEL_EXPONENT)) + 1);
  while (level < LEVEL_MAX && xpForLevel(level + 1) <= x) level++;
  while (level > 1 && xpForLevel(level) > x) level--;
  return level;
}

export interface LevelInfo {
  level: number;
  xp: number;
  /** Points gagnés dans le niveau actuel. */
  into: number;
  /** Points à gagner pour passer au niveau suivant (0 au niveau maximal). */
  need: number;
  /** Avancement dans le niveau, de 0 à 1 (1 au niveau maximal). */
  ratio: number;
}

export function levelInfo(xp: number): LevelInfo {
  const x = Number.isFinite(xp) ? Math.max(0, Math.round(xp)) : 0;
  const level = levelFromXp(x);
  if (level >= LEVEL_MAX) return { level, xp: x, into: x - xpForLevel(level), need: 0, ratio: 1 };
  const start = xpForLevel(level);
  const need = xpForLevel(level + 1) - start;
  const into = x - start;
  return { level, xp: x, into, need, ratio: need > 0 ? Math.min(1, into / need) : 1 };
}
