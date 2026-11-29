/**
 * Effets légers : fonctions pures (sans DOM) qui décident quoi dessiner.
 * - confettis de victoire ;
 * - éclats d'une pièce coulée ;
 * - événements d'un tour (son, secousse) ;
 * - tracé du laser (animé une seule fois par trajet).
 */

/** Petit générateur pseudo-aléatoire déterministe (même graine, mêmes valeurs). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Graine stable à partir d'un texte (identifiant de partie, clé de tour…). */
export function seedOf(text: string): number {
  let n = 2166136261;
  for (let i = 0; i < text.length; i++) n = Math.imul(n ^ text.charCodeAt(i), 16777619) >>> 0;
  return n;
}

// ---------- confettis ----------

export const CONFETTI_COLORS = ['accent', 'thread', 'ok', 'warn', 'spell'] as const;
export const CONFETTI_MAX = 60;
export const CONFETTI_DEFAULT = 36;

export interface ConfettiPiece {
  /** Position de départ, en % de la largeur. */
  x: number;
  /** Dérive horizontale pendant la chute, en vw. */
  drift: number;
  /** Retard (ms) et durée (ms) de la chute. */
  delay: number;
  duration: number;
  /** Rotation finale (degrés). */
  spin: number;
  /** Largeur en px ; la hauteur en vaut 0,6. */
  size: number;
  /** Une des couleurs de `CONFETTI_COLORS` (variables du thème). */
  color: (typeof CONFETTI_COLORS)[number];
  round: boolean;
}

/** Confettis d'une chute : nombre borné (léger sur téléphone), valeurs dans des bornes sûres. */
export function confettiPieces(count: number, seed: number): ConfettiPiece[] {
  const n = Math.max(0, Math.min(CONFETTI_MAX, Math.floor(Number.isFinite(count) ? count : 0)));
  const rnd = seeded(seed);
  const out: ConfettiPiece[] = [];
  for (let i = 0; i < n; i++) {
    out.push({
      x: Math.round(rnd() * 100),
      drift: Math.round((rnd() - 0.5) * 30),
      delay: Math.round(rnd() * 700),
      duration: 1800 + Math.round(rnd() * 1400),
      spin: Math.round((rnd() - 0.5) * 1080),
      size: 6 + Math.round(rnd() * 6),
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      round: rnd() < 0.3,
    });
  }
  return out;
}

/** Durée totale (ms) après laquelle tous les confettis sont finis. */
export function confettiSpan(pieces: readonly ConfettiPiece[]): number {
  return pieces.reduce((m, p) => Math.max(m, p.delay + p.duration), 0);
}

// ---------- éclats d'une pièce coulée ----------

export interface Shard {
  /** Déplacement final, en unités de la grille. */
  dx: number;
  dy: number;
  /** Rotation finale (degrés) et taille (unités). */
  spin: number;
  size: number;
}

/** Éclats répartis sur tout le tour, déterministes (le rendu reste stable d'un affichage à l'autre). */
export function shardVectors(count: number, reach: number, seed = 1): Shard[] {
  const n = Math.max(0, Math.min(16, Math.floor(Number.isFinite(count) ? count : 0)));
  const r = Math.max(0, Number.isFinite(reach) ? reach : 0);
  const rnd = seeded(seed);
  const out: Shard[] = [];
  for (let i = 0; i < n; i++) {
    const a = (Math.PI * 2 * i) / n + (rnd() - 0.5) * 0.5;
    const d = r * (0.6 + rnd() * 0.5);
    out.push({
      dx: Math.round(Math.cos(a) * d * 10) / 10 + 0,
      dy: Math.round(Math.sin(a) * d * 10) / 10 + 0,
      spin: Math.round((rnd() - 0.5) * 360),
      size: Math.round((0.9 + rnd() * 0.9) * 10) / 10,
    });
  }
  return out;
}

// ---------- événements d'un tour ----------

/** `impact` : une de mes pièces est touchée ou coulée (secousse). Les autres servent aux sons. */
export type TurnFxEvent = 'shot' | 'hit' | 'sunk' | 'impact';

/** Ce qu'il faut lire d'un tour du journal (structure minimale, sans DOM). */
export interface TurnLike {
  by: number;
  target: number;
  result: { kind: string; ok?: boolean; shield?: boolean; reflected?: unknown; colors?: readonly string[]; front?: unknown };
}

/**
 * Événements d'une série de tours nouveaux, vus par le joueur `me`.
 * - mon tir : `shot`, puis `hit` s'il touche quelque chose ;
 * - une déclaration juste : `sunk` (pièce coulée) ou `hit` (bouclier touché, pièce pas coulée) ;
 * - `impact` si le tour touche ou coule une de MES pièces (tir ou déclaration d'un autre).
 * Les tirs renvoyés (Renvoi) et les autres résultats (sorts, tour passé) ne font rien.
 */
export function turnEvents(turns: readonly TurnLike[], me: number): TurnFxEvent[] {
  const out: TurnFxEvent[] = [];
  let impact = false;
  for (const t of turns) {
    const r = t.result;
    if (r.kind === 'shot' && !r.reflected) {
      const touched = (r.colors?.length ?? 0) > 0 || !!r.front;
      if (t.by === me) out.push('shot');
      if (touched) {
        out.push('hit');
        if (t.target === me && t.by !== me) impact = true;
      }
    } else if (r.kind === 'claim' && r.ok) {
      out.push(r.shield ? 'hit' : 'sunk');
      if (t.target === me && t.by !== me) impact = true;
    }
  }
  if (impact) out.push('impact');
  return out;
}

/**
 * Suit un journal qui grandit : rend les tours arrivés depuis le dernier appel.
 * Le premier appel (début de partie, rechargement) ne rejoue rien. Un journal qui rétrécit (annulation) est suivi sans rien rejouer.
 */
export class TurnWatcher {
  private seen: number | null = null;

  take<T>(log: readonly T[]): T[] {
    const before = this.seen;
    this.seen = log.length;
    if (before === null || log.length < before) return [];
    return log.slice(before);
  }
}

// ---------- tracé du laser ----------

/** Trajets déjà tracés : un trajet ne s'anime qu'à sa première apparition (l'écran est reconstruit à chaque changement d'état). */
const drawn = new Set<string>();
const DRAWN_MAX = 400;

/** `true` à la première demande pour cette signature de trajet, `false` ensuite. */
export function firstDraw(signature: string): boolean {
  if (drawn.has(signature)) return false;
  if (drawn.size >= DRAWN_MAX) drawn.clear();
  drawn.add(signature);
  return true;
}

/** Réinitialise la mémoire des trajets (tests). */
export function forgetDrawn(): void {
  drawn.clear();
}
