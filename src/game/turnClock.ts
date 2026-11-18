/**
 * Chrono de tour (optionnel) : valeurs possibles, validation et calcul du temps restant.
 *
 * Le réglage est choisi par l'hôte (en secondes, 0 = désactivé) et s'applique à toute la
 * partie. Le chrono d'un tour appartient au téléphone du joueur actif : c'est lui qui envoie
 * le tour « passer, temps écoulé » quand il arrive à zéro. Les autres affichent un décompte
 * local, lancé à la réception du début du tour (aucune horloge n'est synchronisée).
 */

/** Durées proposées dans les Réglages (secondes ; 0 = désactivé). */
export const TURN_LIMITS: readonly number[] = [0, 30, 60, 90, 120];

/** Dernières secondes : le compte à rebours devient rouge et le téléphone vibre. */
export const CLOCK_WARN_SECONDS = 10;

/** Valeur de réglage valide, sinon 0 (désactivé). */
export function sanitizeTurnLimit(x: unknown): number {
  return typeof x === 'number' && TURN_LIMITS.includes(x) ? x : 0;
}

export function turnLimitLabel(seconds: number): string {
  if (!seconds) return 'Désactivé';
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`;
}

/**
 * Chrono du tour `n`. `left` : millisecondes restantes à l'instant `since` ; `since` est
 * null quand le chrono est en pause (coup envoyé en attente du résultat, écran de passage).
 */
export interface ClockState {
  n: number;
  left: number;
  since: number | null;
}

export function clockLeft(c: ClockState, now: number): number {
  return c.since === null ? c.left : Math.max(0, c.left - (now - c.since));
}

/** « 45 s » ou « 1:20 ». */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  if (s < 60) return `${s} s`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const isClockState = (x: unknown): x is ClockState => {
  if (!x || typeof x !== 'object') return false;
  const c = x as Record<string, unknown>;
  return Number.isInteger(c.n) && typeof c.left === 'number' && Number.isFinite(c.left) && (c.since === null || (typeof c.since === 'number' && Number.isFinite(c.since)));
};
