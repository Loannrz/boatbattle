/**
 * Pièces découvertes : suivi de ce qui a déjà été animé (logique pure, sans DOM).
 *
 * L'écran est reconstruit à chaque rendu. L'animation ne dépend donc pas de l'élément : chaque pièce
 * découverte a une heure de naissance, et chaque rendu relit le temps écoulé (l'animation CSS reprend
 * là où elle en était grâce à un délai négatif). Passé REVEAL_MS, la pièce est dessinée fixe.
 */

/** Durée totale de l'animation, effets compris (reveal.css : la dernière bulle finit vers 1440 ms). */
export const REVEAL_MS = 1500;

/**
 * Clé « déjà jouée » : la partie et le numéro du tour de la déclaration. Elle survit à une revanche (autre
 * partie), à une Résurrection ou à une Tempête (autre tour), même si la pièce retombe aux mêmes cases.
 */
export function claimKey(gameId: string, turn: number): string {
  return `${gameId}#${turn}`;
}

const LABELS = ['Plouf !', 'Coucou !', 'Trouvée !', 'Hop là !', 'Surprise !', 'Ha ha !'];

/** Petit mot de la bulle, choisi d'après la clé (stable d'un rendu à l'autre). */
export function revealLabel(key: string): string {
  let n = 0;
  for (let i = 0; i < key.length; i++) n = (n * 31 + key.charCodeAt(i)) >>> 0;
  return LABELS[n % LABELS.length];
}

export class RevealTracker {
  private born = new Map<string, number>();
  private primed = false;

  /**
   * À appeler à chaque rendu avec toutes les déclarations justes visibles. Au premier appel (début de
   * partie, rechargement de la page), tout ce qui est déjà coulé est noté comme déjà joué. Une reconnexion
   * réseau sans rechargement ne passe pas par là : les tours rattrapés naissent à `now`.
   * Ensuite, une déclaration inconnue naît à l'heure `now`.
   */
  sync(keys: readonly string[], now: number): void {
    for (const k of keys) {
      if (this.born.has(k)) continue;
      this.born.set(k, this.primed ? now : Number.NEGATIVE_INFINITY);
    }
    this.primed = true;
  }

  /** Millisecondes écoulées si la pièce est en cours d'animation, sinon `undefined` (dessin fixe). */
  elapsed(key: string, now: number): number | undefined {
    const t = this.born.get(key);
    if (t === undefined) return undefined;
    const e = now - t;
    return e >= 0 && e < REVEAL_MS ? e : undefined;
  }
}
