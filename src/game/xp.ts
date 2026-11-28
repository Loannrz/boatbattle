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
export function gameXp(g: Pick<GameSummary, 'won' | 'n' | 'ok' | 'ctx'>): number {
  const base = XP_RULES.game + (g.won ? XP_RULES.win + XP_RULES.winPerExtraFoe * Math.max(0, g.n - 2) : XP_RULES.loss) + Math.min(g.ok, XP_RULES.claimCap) * XP_RULES.claim;
  return g.ctx === 'bot' ? Math.round(base * XP_RULES.botFactor) : base;
}

/** Expérience totale : parties conservées + parties déjà cumulées dans l'agrégat de carrière. */
export function totalXp(games: readonly GameSummary[], archive?: Pick<Archive, 'xp'>): number {
  let x = archive?.xp ?? 0;
  for (const g of games) x += gameXp(g);
  return x;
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
