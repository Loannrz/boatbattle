/**
 * Revanche avec désavantage (module pur).
 *
 * Dans une revanche avec désavantage, le gagnant de la partie précédente joue avec des pièces
 * en moins ; les autres ont le jeu normal. La « série » se lit dans le désavantage de la partie
 * qui vient de finir, il n'y a rien d'autre à garder :
 *  - la partie était une revanche avec désavantage ET son joueur pénalisé gagne encore :
 *    une pièce de moins en plus (2, puis 3…) ;
 *  - sinon (autre gagnant, revanche simple, nouvelle partie) : le gagnant aura 1 pièce de moins.
 * Plafond : il reste toujours au moins 1 pièce au joueur pénalisé.
 *
 * Le désavantage est un RETRAIT par joueur (le pendant des pièces ajoutées par Renfort) : le
 * catalogue de la partie reste complet (les autres joueurs ont toutes les pièces), seules les
 * pièces de `ids` manquent au joueur `p`. Il est public : annoncé à tous avant le placement.
 *
 * Les pièces retirées sont tirées au hasard par l'hôte au lancement de la revanche ; le tirage
 * (la liste des ids) voyage avec la configuration de la partie, comme le mode de jeu.
 */

import { COLORS } from '../config/pieces';
import { LIMITS, catalogOf, type PieceSet } from '../engine/pieces';
import { MAX_PLAYERS, type PlayerIndex } from '../engine/turns';

export interface Handicap {
  /** Joueur pénalisé (sa place dans la partie). */
  p: PlayerIndex;
  /** Pièces retirées de SON jeu (ids des pièces du jeu de base, sans doublon, au moins une pièce restante). */
  ids: string[];
}

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

/** Combien de pièces on peut retirer au plus avec ce jeu (il en reste toujours une). */
export function maxRemovable(set: PieceSet): number {
  return Math.max(0, catalogOf(set).pieces.length - 1);
}

/**
 * Pièces en moins du gagnant `winner` à la prochaine revanche avec désavantage, d'après le
 * désavantage de la partie qui vient de finir (null = revanche simple ou nouvelle partie).
 * 0 = impossible (jeu d'une seule pièce).
 */
export function nextHandicapCount(current: Handicap | null | undefined, winner: PlayerIndex, set: PieceSet): number {
  const want = current && current.p === winner ? current.ids.length + 1 : 1;
  return Math.min(want, maxRemovable(set));
}

/**
 * Tire `count` pièces à retirer au joueur `p`, au hasard parmi les pièces du jeu. Entre
 * exemplaires identiques (même forme, même couleur), on retire toujours les derniers numéros :
 * le résultat ne dépend que des lignes du jeu tirées. Ids rendus dans l'ordre du jeu.
 * Retourne null si c'est impossible (count < 1 ou plus que maxRemovable).
 */
export function drawHandicap(set: PieceSet, p: PlayerIndex, count: number, random: () => number): Handicap | null {
  const pieces = catalogOf(set).pieces;
  if (!Number.isInteger(count) || count < 1 || count > pieces.length - 1) return null;
  const idx = pieces.map((_, i) => i);
  for (let i = 0; i < count; i++) {
    const j = i + Math.min(idx.length - i - 1, Math.floor(random() * (idx.length - i)));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const perGroup = new Map<string, number>();
  for (const i of idx.slice(0, count)) {
    const key = `${pieces[i].shape}|${pieces[i].color}`;
    perGroup.set(key, (perGroup.get(key) ?? 0) + 1);
  }
  const removed = new Set<string>();
  for (const [key, n] of perGroup) {
    const group = pieces.filter((d) => `${d.shape}|${d.color}` === key);
    for (const d of group.slice(group.length - n)) removed.add(d.id);
  }
  return { p, ids: pieces.filter((d) => removed.has(d.id)).map((d) => d.id) };
}

/** Forme d'un désavantage reçu (réseau, sauvegarde, historique), sans connaître le jeu ni les joueurs. */
export function isHandicapShape(x: unknown): x is Handicap {
  if (!isObj(x)) return false;
  if (!(Number.isInteger(x.p) && (x.p as number) >= 0 && (x.p as number) < MAX_PLAYERS)) return false;
  if (!Array.isArray(x.ids) || x.ids.length < 1 || x.ids.length > LIMITS.maxPieces - 1) return false;
  if (!x.ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 120)) return false;
  return new Set(x.ids).size === x.ids.length; // pas de doublon
}

/**
 * Désavantage valide pour CETTE partie : joueur existant, pièces du jeu de base (jamais une pièce
 * ajoutée par Renfort), sans doublon, au moins une pièce restante. Retourne la raison, ou null.
 */
export function handicapError(h: unknown, set: PieceSet | null, playerCount: number): string | null {
  if (!isHandicapShape(h)) return 'désavantage mal formé';
  if (h.p >= playerCount) return 'joueur pénalisé inconnu';
  if (!set) return 'désavantage sans jeu de pièces';
  const base = catalogOf(set).pieces;
  if (!h.ids.every((id) => base.some((d) => d.id === id))) return 'pièce retirée absente du jeu';
  if (h.ids.length > base.length - 1) return 'il doit rester au moins une pièce';
  return null;
}

/** Copie propre d'un désavantage déjà validé (pas de champ en trop). */
export function cleanHandicap(h: Handicap): Handicap {
  return { p: h.p, ids: [...h.ids] };
}

/** Pièces retirées au joueur `owner` (vide s'il n'est pas pénalisé). */
export function removedOf(h: Handicap | null | undefined, owner: PlayerIndex): ReadonlySet<string> {
  return h && h.p === owner ? new Set(h.ids) : new Set();
}

// ---------- textes ----------

const plural = (n: number) => `${n} pièce${n > 1 ? 's' : ''} de moins`;

/** Nom lisible d'une pièce du jeu : « Barre de 3 rouge ». */
export function removedPieceName(set: PieceSet, id: string): string {
  const d = catalogOf(set).pieces.find((x) => x.id === id);
  if (!d) return id;
  const shape = set.shapes.find((s) => s.id === d.shape)?.name ?? d.shape;
  return `${shape} ${(COLORS[d.color]?.name ?? d.color).toLowerCase()}`;
}

/** « Léa joue avec 2 pièces de moins » ; `name` null = c'est moi (« Tu joues… »). */
export function handicapLine(name: string | null, count: number): string {
  return name === null ? `Tu joues avec ${plural(count)}` : `${name} joue avec ${plural(count)}`;
}

/** Annonce complète : « Léa joue avec 2 pièces de moins : Barre de 3 rouge, Triangle bleu ». */
export function handicapText(h: Handicap, set: PieceSet, name: string | null): string {
  return `${handicapLine(name, h.ids.length)} : ${h.ids.map((id) => removedPieceName(set, id)).join(', ')}`;
}

/** Bouton de fin de partie : « Léa jouera avec 2 pièces de moins » (`name` null = moi). */
export function nextHandicapLine(name: string | null, count: number): string {
  return name === null ? `Tu joueras avec ${plural(count)}` : `${name} jouera avec ${plural(count)}`;
}
