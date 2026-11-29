/**
 * Ordre des tours à N joueurs (2 à 4), chacun pour soi.
 *
 * - Rotation parmi les joueurs encore en jeu (un joueur dont toutes les pièces sont
 *   coulées est éliminé : il ne joue plus et n'est plus ciblable).
 * - Par défaut chaque action fait passer la main. Si rules.correctClaimPassesTurn est
 *   faux, une déclaration juste permet de rejouer.
 * - Sorts qui changent l'ordre (tous publics, visibles de tous) :
 *   · Gel (freeze) : ne prend pas le tour du lanceur ; la cible saute son prochain tour.
 *   · Tir de face (front) : ne prend pas le tour non plus ; le lanceur tire juste après.
 *   · Saut (skip) : le joueur suivant saute son tour.
 *   · Double saut (doubleskip) : les deux joueurs suivants sautent leur tour.
 *   · Inversion (reverse) : le sens de rotation s'inverse.
 *   · Relais (relay) : le joueur désigné (`who`) joue juste après le lanceur ; la rotation
 *     reprend ensuite à partir de lui.
 *   · Diversion (divert) : le joueur suivant doit viser le joueur désigné (voir forcedTargetAt).
 *   · Assurance (insurance) : ne prend pas le tour ; la prochaine déclaration fausse du lanceur
 *     (y compris une juste refusée par Camouflage) ne lui fait pas perdre le tour (voir insuranceArmedAt).
 *   · Écho (echo) : ne prend pas le tour ; le lanceur récupère son dernier sort et rejoue.
 * - Tour passé (action `pass`, chrono écoulé) : un tour ordinaire pour la rotation, sans aucun effet
 *   sur une grille. Il avance donc la main exactement comme un tir : Gel, Saut, Double saut, Relais et
 *   Inversion en attente s'appliquent à la suite. Une obligation de Diversion qui pesait sur le joueur
 *   qui passe est consommée (le joueur suivant, lui, n'est pas concerné : voir forcedTargetAt).
 */

import { RULES, type Rules } from '../config/rules';

export type PlayerIndex = 0 | 1 | 2 | 3;
export const MAX_PLAYERS = 4;
export const PLAYER_INDICES: readonly PlayerIndex[] = [0, 1, 2, 3];

export interface TurnLike {
  by: PlayerIndex;
  /** Joueur visé (le lanceur lui-même pour un sort secret ou un sort d'ordre). */
  target: PlayerIndex;
  action: { kind: string; spell?: string; who?: number };
  result: { kind: string; ok?: boolean; spell?: string; eliminated?: boolean };
}

/** Sort qui ne prend pas le tour de son lanceur (Gel, Tir de face, Assurance, Écho) : il rejoue juste après. */
export const keepsTurn = (e: Pick<TurnLike, 'result'>): boolean => e.result.kind === 'spell' && (e.result.spell === 'freeze' || e.result.spell === 'front' || e.result.spell === 'insurance' || e.result.spell === 'echo');

/**
 * Assurance armée pour `by` avant le tour `n` : il a lancé Assurance et aucune déclaration fausse de
 * sa part n'a suivi (une déclaration juste, bouclier touché compris, ne la consomme pas ; une juste
 * refusée par Camouflage apparaît fausse, donc la consomme). Calculé sur le journal public seul.
 */
export function insuranceArmedAt(log: readonly TurnLike[], n: number, by: number): boolean {
  let armed = false;
  for (let i = 0; i < n && i < log.length; i++) {
    const e = log[i];
    if (e.by !== by) continue;
    if (e.result.kind === 'spell' && e.result.spell === 'insurance') armed = true;
    else if (armed && e.result.kind === 'claim' && !e.result.ok) armed = false;
  }
  return armed;
}

/** Le tour `i` est une déclaration fausse couverte par une Assurance : son auteur rejoue tout de suite. */
export function isInsuredMiss(log: readonly TurnLike[], i: number): boolean {
  const e = log[i];
  return !!e && e.result.kind === 'claim' && !e.result.ok && insuranceArmedAt(log, i, e.by);
}

/** Le tour `i` du journal ne fait pas passer la main (Gel, Tir de face, Assurance, déclaration fausse assurée). */
export const keepsTurnAt = (log: readonly TurnLike[], i: number): boolean => !!log[i] && (keepsTurn(log[i]) || isInsuredMiss(log, i));

export interface OrderState {
  /** Joueur qui doit jouer maintenant. */
  current: PlayerIndex;
  /** Joueurs encore en jeu. */
  alive: boolean[];
  /** Sens de rotation. */
  dir: 1 | -1;
  /** Joueurs gelés (ils sauteront leur prochain tour). */
  frozen: PlayerIndex[];
}

function aliveOf(log: readonly TurnLike[], upTo: number, players: number): boolean[] {
  const alive = Array.from({ length: players }, () => true);
  for (let i = 0; i < upTo && i < log.length; i++) {
    const e = log[i];
    if (e.result.kind === 'claim' && e.result.ok && e.result.eliminated && e.target < players) alive[e.target] = false;
  }
  return alive;
}

/** Joueurs encore en jeu après les `n` premiers tours du journal. */
export function alivePlayersAt(log: readonly TurnLike[], n: number, players: number): PlayerIndex[] {
  const alive = aliveOf(log, n, players);
  return PLAYER_INDICES.filter((i) => i < players && alive[i]);
}

/** Tour où le joueur `p` a été éliminé (null = encore en jeu). */
export function eliminatedAt(log: readonly TurnLike[], p: PlayerIndex): number | null {
  for (let i = 0; i < log.length; i++) {
    const e = log[i];
    if (e.target === p && e.result.kind === 'claim' && e.result.ok && e.result.eliminated) return i;
  }
  return null;
}

/** État de l'ordre après les `n` premiers tours du journal. */
export function orderAt(first: PlayerIndex, log: readonly TurnLike[], n: number, players: number, rules: Rules = RULES): OrderState {
  const alive = Array.from({ length: Math.max(players, 2) }, () => true);
  let cur: PlayerIndex = first;
  let dir: 1 | -1 = 1;
  let skips = 0; // joueurs suivants qui sautent leur tour (Saut, Double saut)
  const frozen = new Set<PlayerIndex>(); // joueurs qui sautent leur prochain tour (Gel)
  let relayTo: PlayerIndex | null = null;
  const insured = new Set<PlayerIndex>(); // joueurs dont l'Assurance est armée

  const stepAlive = (from: PlayerIndex): PlayerIndex => {
    let c = from;
    for (let g = 0; g < alive.length; g++) {
      c = ((((c + dir) % alive.length) + alive.length) % alive.length) as PlayerIndex;
      if (alive[c]) return c;
    }
    return from;
  };
  const advance = (from: PlayerIndex): PlayerIndex => {
    if (alive.filter(Boolean).length <= 1) return from;
    if (relayTo !== null) {
      const to = relayTo;
      relayTo = null;
      if (alive[to] && to !== from) {
        if (!frozen.has(to)) return to;
        frozen.delete(to);
        return advance(to);
      }
    }
    let c = from;
    for (let g = 0; g < alive.length * 4; g++) {
      c = stepAlive(c);
      if (skips > 0) {
        skips--;
        continue;
      }
      if (frozen.has(c)) {
        frozen.delete(c);
        continue;
      }
      return c;
    }
    return c;
  };

  for (let i = 0; i < n && i < log.length; i++) {
    const e = log[i];
    const r = e.result;
    const a = e.action;
    if (r.kind === 'claim' && r.ok && r.eliminated && e.target < alive.length) alive[e.target] = false;
    if (r.kind === 'spell') {
      switch (r.spell) {
        case 'freeze':
          if (e.target !== e.by) frozen.add(e.target);
          continue; // ne prend pas le tour
        case 'front':
          continue; // Tir de face : ne prend pas le tour (le lanceur tire juste après)
        case 'insurance':
          insured.add(e.by);
          continue; // Assurance : ne prend pas le tour
        case 'echo':
          continue; // Écho : ne prend pas le tour (le lanceur rejoue, son dernier sort revenu en réserve)
        case 'skip':
          skips += 1;
          break;
        case 'doubleskip':
          skips += 2;
          break;
        case 'reverse':
          dir = dir === 1 ? -1 : 1;
          break;
        case 'relay':
          if (typeof a.who === 'number' && a.who >= 0 && a.who < alive.length && a.who !== e.by) relayTo = a.who as PlayerIndex;
          break;
      }
    }
    // Déclaration fausse assurée : l'Assurance est consommée et le joueur rejoue (la main ne passe pas).
    if (r.kind === 'claim' && !r.ok && insured.delete(e.by)) continue;
    // Un tour passé (r.kind === 'pass') n'est jamais « gardé » : la main passe toujours.
    const keep = !rules.correctClaimPassesTurn && r.kind === 'claim' && r.ok === true;
    if (!keep) cur = advance(cur);
  }
  return { current: cur, alive, dir, frozen: [...frozen] };
}

/** Joueur qui doit jouer le tour n (0 = premier tour), d'après le journal. */
export function attackerAt(first: PlayerIndex, log: readonly TurnLike[], n: number, rules: Rules = RULES, players = 2): PlayerIndex {
  return orderAt(first, log, n, players, rules).current;
}

/**
 * Diversion : si le dernier tour joué par un AUTRE joueur est un sort « divert » désignant
 * un joueur encore en jeu différent de l'attaquant du tour n, ce dernier doit viser ce joueur.
 * Les Gels (et Assurances, déclarations fausses assurées) de l'attaquant (qui lui font rejouer) ne lèvent pas l'obligation.
 */
export function forcedTargetAt(first: PlayerIndex, log: readonly TurnLike[], n: number, players: number, rules: Rules = RULES): PlayerIndex | null {
  if (n === 0 || n > log.length) return null;
  const attacker = attackerAt(first, log, n, rules, players);
  let k = n - 1;
  while (k >= 0 && log[k].by === attacker && keepsTurnAt(log, k)) k--;
  if (k < 0) return null;
  const prev = log[k];
  if (prev.by === attacker || prev.result.kind !== 'spell' || prev.result.spell !== 'divert' || typeof prev.action.who !== 'number') return null;
  const who = prev.action.who as PlayerIndex;
  const alive = aliveOf(log, n, players);
  if (who >= players || !alive[who]) return null;
  return who === attacker ? null : who;
}
