/**
 * Historique de l'onglet « Tirer » : seulement MES coups, pour qu'il reste court.
 * Les coups reçus sont listés dans « Mon plateau » (Coups reçus), le dernier en carte sur l'onglet Tirer.
 * Quand une grille adverse est ouverte (`focus`), seuls mes coups sur cette grille sont gardés.
 * Rendu : du plus récent au plus ancien ; au-delà de HISTORY_RECENT, les plus anciens sont repliés.
 */

/** Nombre de coups affichés d'office ; les autres sont dans « Coups plus anciens ». */
export const HISTORY_RECENT = 8;

export function myShotHistory<T extends { by: number; target: number }>(log: readonly T[], me: number, focus: number | null): { recent: T[]; older: T[] } {
  const mine = log.filter((e) => e.by === me && (focus === null || e.target === focus)).reverse();
  return { recent: mine.slice(0, HISTORY_RECENT), older: mine.slice(HISTORY_RECENT) };
}
