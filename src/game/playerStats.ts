/**
 * Statistiques du joueur, bilan contre chaque adversaire, pièce fétiche et mode préféré.
 * Fonctions pures sur les résumés de parties (career.ts), du plus ancien au plus récent.
 */

import { modeDef, type GameModeId } from '../engine';
import type { Archive, GameSummary } from './career';

export interface PlayerStats {
  games: number;
  wins: number;
  losses: number;
  /** Victoires divisées par défaites (null sans défaite). */
  ratio: number | null;
  /** Part de victoires, de 0 à 1 (null sans partie). */
  winRate: number | null;
  /** Victoires d'affilée en ce moment, et record. */
  streak: number;
  bestStreak: number;
  /** Déclarations justes sur déclarations faites (null sans déclaration). */
  accuracy: number | null;
  claimsOk: number;
  claimsBad: number;
  shots: number;
  spells: number;
  sunk: number;
  /** Tirs moyens par pièce coulée (null si aucune pièce coulée). */
  shotsPerSunk: number | null;
  /** Les 5 dernières parties, la plus récente d'abord (true = victoire). */
  last5: boolean[];
}

export function computeStats(games: readonly GameSummary[], archive?: Archive): PlayerStats {
  const a = archive;
  let wins = a?.wins ?? 0;
  let streak = a?.tailStreak ?? 0;
  let best = a?.bestStreak ?? 0;
  let ok = a?.ok ?? 0;
  let bad = a?.bad ?? 0;
  let shots = a?.shots ?? 0;
  let spells = a?.spells ?? 0;
  let sunk = a?.sunk ?? 0;
  for (const g of games) {
    if (g.won) {
      wins++;
      streak++;
      if (streak > best) best = streak;
    } else {
      streak = 0;
    }
    ok += g.ok;
    bad += g.bad;
    shots += g.shots;
    spells += g.spells;
    sunk += g.sunk.length;
  }
  const total = games.length + (a?.games ?? 0);
  const losses = total - wins;
  return {
    games: total,
    wins,
    losses,
    ratio: losses > 0 ? wins / losses : null,
    winRate: total > 0 ? wins / total : null,
    streak,
    bestStreak: best,
    accuracy: ok + bad > 0 ? ok / (ok + bad) : null,
    claimsOk: ok,
    claimsBad: bad,
    shots,
    spells,
    sunk,
    shotsPerSunk: sunk > 0 ? shots / sunk : null,
    last5: games.slice(-5).reverse().map((g) => g.won),
  };
}

export interface FavoriteShape {
  name: string;
  count: number;
}

/** Pièce fétiche : la forme que tu as le plus souvent coulée (à égalité, la plus récemment coulée). */
export function favoriteShape(games: readonly GameSummary[], archive?: Archive): FavoriteShape | null {
  const count = new Map<string, number>();
  const last = new Map<string, number>();
  for (const [name, c] of Object.entries(archive?.shapes ?? {})) {
    count.set(name, c);
    last.set(name, -1); // plus ancien que toute partie conservée
  }
  let order = 0;
  for (const g of games) {
    for (const name of g.sunk) {
      count.set(name, (count.get(name) ?? 0) + 1);
      last.set(name, order++);
    }
  }
  let best: FavoriteShape | null = null;
  let bestLast = -1;
  for (const [name, c] of count) {
    const l = last.get(name) ?? 0;
    if (!best || c > best.count || (c === best.count && l > bestLast)) {
      best = { name, count: c };
      bestLast = l;
    }
  }
  return best;
}

export interface FavoriteMode {
  id: GameModeId;
  name: string;
  count: number;
}

/** Mode le plus joué (à égalité, le plus récent). */
export function favoriteMode(games: readonly GameSummary[], archive?: Archive): FavoriteMode | null {
  const count = new Map<GameModeId, number>();
  const last = new Map<GameModeId, number>();
  for (const [id, c] of Object.entries(archive?.modes ?? {})) {
    if (c > 0) {
      count.set(id as GameModeId, c);
      last.set(id as GameModeId, -1);
    }
  }
  games.forEach((g, i) => {
    count.set(g.gm, (count.get(g.gm) ?? 0) + 1);
    last.set(g.gm, i);
  });
  let best: GameModeId | null = null;
  for (const [id, c] of count) {
    if (best === null || c > (count.get(best) ?? 0) || (c === count.get(best) && (last.get(id) ?? 0) > (last.get(best) ?? 0))) best = id;
  }
  return best === null ? null : { id: best, name: modeDef(best).name, count: count.get(best) ?? 0 };
}

export interface FriendRecord {
  name: string;
  wins: number;
  losses: number;
  games: number;
}

const keyOf = (name: string) => name.trim().toLocaleLowerCase('fr-FR');
/** Noms que l'appli donne quand personne n'a saisi de prénom. */
const isDefaultName = (key: string) => key === 'invité' || key === 'invite' || /^joueur( \d+)?$/.test(key);

/**
 * Bilan contre chaque adversaire, d'après les parties EN LIGNE seulement (le robot et le téléphone
 * passé n'ont pas d'« ami »). Contre un adversaire donné, une partie est gagnée si ma place finale
 * est meilleure que la sienne : à deux, c'est le vainqueur ; à trois ou quatre, la comparaison des
 * classements finaux. Les adversaires sont regroupés par prénom (sans tenir compte des majuscules).
 * Les noms par défaut (« Joueur 2 », « Invité ») ne sont pas des amis. Une partie ne compte qu'une fois
 * par prénom, même avec deux homonymes. Les parties cumulées dans l'agrégat de carrière (au-delà des
 * 1000 plus récentes) n'y figurent pas : on n'y garde pas les noms.
 */
export function friendRecords(games: readonly GameSummary[]): FriendRecord[] {
  const map = new Map<string, FriendRecord & { last: number }>();
  games.forEach((g, i) => {
    if (g.ctx !== 'online') return;
    const seen = new Set<string>();
    for (const f of g.foes) {
      const k = keyOf(f.name);
      if (!k || isDefaultName(k) || seen.has(k)) continue;
      seen.add(k);
      const rec = map.get(k) ?? { name: f.name, wins: 0, losses: 0, games: 0, last: 0 };
      rec.name = f.name; // dernière graphie rencontrée
      rec.games++;
      if (g.rank < f.rank) rec.wins++;
      else rec.losses++;
      rec.last = i;
      map.set(k, rec);
    }
  });
  return [...map.values()]
    .sort((a, b) => b.games - a.games || b.last - a.last || (a.name < b.name ? -1 : 1))
    .map(({ name, wins, losses, games: n }) => ({ name, wins, losses, games: n }));
}

/** Rival : l'adversaire le plus affronté, à partir de 2 parties (à égalité, le premier de la liste triée). */
export function rivalOf(records: readonly FriendRecord[]): FriendRecord | null {
  const top = records[0];
  return top && top.games >= 2 ? top : null;
}

/** Texte du ratio : « 1,5 », « 3 sans défaite » ou « - » sans partie. */
export function ratioText(s: Pick<PlayerStats, 'games' | 'wins' | 'losses' | 'ratio'>): string {
  if (s.games === 0) return '-';
  if (s.ratio === null) return `${s.wins} sans défaite`;
  return (Math.round(s.ratio * 10) / 10).toLocaleString('fr-FR');
}
