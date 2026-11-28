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
/** Déclaration ratée : la forme vacille puis coule (reveal.css, `sk-*`) ; toutes les animations (forme, ondes, bulles, étiquette) finissent au plus tard à 1380 ms. */
export const SINK_MS = 1400;

/** Bouclier touché : secousse, étincelle, fissure (reveal.css, `sk-shock`). */
export const SHOCK_MS = 800;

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

const SINK_LABELS = ['Raté !', 'Glouglou…', 'Perdu !', 'À l’eau !'];

/** Petit mot de la bulle d'une déclaration ratée, choisi d'après la clé (stable d'un rendu à l'autre). */
export function sinkLabel(key: string): string {
  let n = 0;
  for (let i = 0; i < key.length; i++) n = (n * 31 + key.charCodeAt(i)) >>> 0;
  return SINK_LABELS[n % SINK_LABELS.length];
}

/** Ce qu'il faut lire d'un tour du journal pour animer une déclaration (structure minimale, sans DOM). */
export interface ClaimLogTurn {
  n: number;
  by: number;
  target: number;
  action: { kind: string; claim?: unknown };
  result: { kind: string; ok?: boolean; shield?: boolean };
}

export interface ClaimFxEntry<C> {
  key: string;
  /** `sink` : déclaration ratée (la forme coule). `shield` : bouclier touché (choc sur la pièce). */
  kind: 'sink' | 'shield';
  claim: C;
}

/**
 * Déclarations à animer sur la grille de `owner`, vues par `viewer` : les ratées et les boucliers touchés.
 * Standard : toutes celles du journal public. Brouillard : seulement celles de `viewer` (les coups des
 * autres sont cachés, aucune fuite). Le Camouflage arrive ici comme une déclaration ratée : même animation.
 */
export function claimFxOn<C>(log: readonly ClaimLogTurn[], gameId: string, owner: number, viewer: number, fog: boolean): ClaimFxEntry<C>[] {
  const out: ClaimFxEntry<C>[] = [];
  for (const e of log) {
    if (e.target !== owner || e.by === owner || e.action.kind !== 'claim' || e.result.kind !== 'claim' || !e.action.claim) continue;
    if (fog && e.by !== viewer) continue;
    const kind = e.result.ok === false ? 'sink' : e.result.ok && e.result.shield ? 'shield' : null;
    if (kind) out.push({ key: claimKey(gameId, e.n), kind, claim: e.action.claim as C });
  }
  return out;
}

export class RevealTracker {
  private born = new Map<string, number>();
  private primed = false;

  /**
   * À appeler à chaque rendu avec toutes les déclarations visibles (justes, ratées, boucliers touchés). Au premier appel (début de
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
  elapsed(key: string, now: number, duration = REVEAL_MS): number | undefined {
    const t = this.born.get(key);
    if (t === undefined) return undefined;
    const e = now - t;
    return e >= 0 && e < duration ? e : undefined;
  }
}
