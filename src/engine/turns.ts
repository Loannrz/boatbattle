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
 * - Options de mode (OrderOpts) :
 *   · quota (Chasse aux points) : nombre de tours par joueur. Un joueur qui a joué ses `quota` tours
 *     (voir turnsTakenAt) est sauté comme un éliminé. Un Gel ou un Saut retarde donc un tour, il ne le
 *     supprime pas : chacun joue exactement `quota` tours, sauf s'il est éliminé avant.
 *   · teams (Équipes 2 contre 2) : une Diversion vers le coéquipier du joueur obligé ne l'oblige à rien.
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

/** Options de l'ordre des tours qui dépendent du mode de jeu (voir l'en-tête). */
export interface OrderOpts {
  /** Tours par joueur (0 = illimité). */
  quota?: number;
  /** Équipes 2 contre 2 : places 1 et 3 contre places 2 et 4. */
  teams?: boolean;
}

/** Équipe d'une place en Équipes 2 contre 2 : 0 pour les places 1 et 3, 1 pour les places 2 et 4. */
export const teamOf = (p: number): 0 | 1 => (p % 2 === 0 ? 0 : 1);

/**
 * Le tour `e` fait-il passer la main (ou compte-t-il comme un tour joué) ? Non pour Gel, Tir de face,
 * Assurance, Écho et une déclaration fausse couverte par une Assurance. Oui pour tout le reste, tour
 * passé compris. `insured` (joueurs dont l'Assurance est armée) est mis à jour au passage. C'est la même
 * règle pour l'ordre des tours (orderAt) et le décompte des tours joués (turnsTakenAt).
 */
function takesTurn(e: TurnLike, insured: Set<number>): boolean {
  const r = e.result;
  if (r.kind === 'spell' && (r.spell === 'freeze' || r.spell === 'front' || r.spell === 'insurance' || r.spell === 'echo')) {
    if (r.spell === 'insurance') insured.add(e.by);
    return false;
  }
  if (r.kind === 'claim' && !r.ok && insured.delete(e.by)) return false;
  return true;
}

/** Tours joués par chaque joueur dans les `n` premiers tours du journal (index = place). */
export function turnsTakenAt(log: readonly TurnLike[], n: number = log.length): number[] {
  const taken = [0, 0, 0, 0];
  const insured = new Set<number>();
  for (let i = 0; i < n && i < log.length; i++) if (takesTurn(log[i], insured) && log[i].by < MAX_PLAYERS) taken[log[i].by]++;
  return taken;
}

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
export function orderAt(first: PlayerIndex, log: readonly TurnLike[], n: number, players: number, rules: Rules = RULES, opts: OrderOpts = {}): OrderState {
  const alive = Array.from({ length: Math.max(players, 2) }, () => true);
  const quota = opts.quota ?? 0;
  const taken = alive.map(() => 0); // tours joués (quota)
  /** Peut encore jouer : en jeu, et pas au bout de ses tours (quota). */
  const eligible = (p: number): boolean => alive[p] && !(quota > 0 && taken[p] >= quota);
  let cur: PlayerIndex = first;
  let dir: 1 | -1 = 1;
  let skips = 0; // joueurs suivants qui sautent leur tour (Saut, Double saut)
  const frozen = new Set<PlayerIndex>(); // joueurs qui sautent leur prochain tour (Gel)
  let relayTo: PlayerIndex | null = null;
  const insured = new Set<number>(); // joueurs dont l'Assurance est armée

  const stepAlive = (from: PlayerIndex): PlayerIndex => {
    let c = from;
    for (let g = 0; g < alive.length; g++) {
      c = ((((c + dir) % alive.length) + alive.length) % alive.length) as PlayerIndex;
      if (eligible(c)) return c;
    }
    return from;
  };
  const advance = (from: PlayerIndex): PlayerIndex => {
    // Sans quota : rien à faire s'il ne reste qu'un joueur. Avec quota : seulement si plus personne ne peut jouer.
    if (quota === 0 ? alive.filter(Boolean).length <= 1 : !alive.some((_, i) => eligible(i))) return from;
    if (relayTo !== null) {
      const to = relayTo;
      relayTo = null;
      if (eligible(to) && to !== from) {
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
    // Gel, Tir de face, Assurance, Écho, déclaration fausse assurée : la main ne passe pas (même règle que turnsTakenAt).
    const takes = takesTurn(e, insured);
    if (r.kind === 'spell' && r.spell === 'freeze' && e.target !== e.by) frozen.add(e.target);
    if (!takes) continue;
    if (e.by < taken.length) taken[e.by]++;
    if (r.kind === 'spell') {
      switch (r.spell) {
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
    // Un tour passé (r.kind === 'pass') n'est jamais « gardé » : la main passe toujours.
    const keep = !rules.correctClaimPassesTurn && r.kind === 'claim' && r.ok === true;
    // Chasse aux points : un joueur qui vient de jouer son dernier tour ne rejoue pas, même après une déclaration juste.
    if (!keep || (quota > 0 && !eligible(cur))) cur = advance(cur);
  }
  return { current: cur, alive, dir, frozen: [...frozen] };
}

/** Joueur qui doit jouer le tour n (0 = premier tour), d'après le journal. */
export function attackerAt(first: PlayerIndex, log: readonly TurnLike[], n: number, rules: Rules = RULES, players = 2, opts: OrderOpts = {}): PlayerIndex {
  return orderAt(first, log, n, players, rules, opts).current;
}

/**
 * Diversion : si le dernier tour joué par un AUTRE joueur est un sort « divert » désignant
 * un joueur encore en jeu différent de l'attaquant du tour n, ce dernier doit viser ce joueur.
 * Les Gels (et Assurances, déclarations fausses assurées) de l'attaquant (qui lui font rejouer) ne lèvent pas l'obligation.
 * Équipes (`opts.teams`) : une Diversion vers le coéquipier de l'attaquant n'oblige à rien.
 */
export function forcedTargetAt(first: PlayerIndex, log: readonly TurnLike[], n: number, players: number, rules: Rules = RULES, opts: OrderOpts = {}): PlayerIndex | null {
  if (n === 0 || n > log.length) return null;
  const attacker = attackerAt(first, log, n, rules, players, opts);
  let k = n - 1;
  while (k >= 0 && log[k].by === attacker && keepsTurnAt(log, k)) k--;
  if (k < 0) return null;
  const prev = log[k];
  if (prev.by === attacker || prev.result.kind !== 'spell' || prev.result.spell !== 'divert' || typeof prev.action.who !== 'number') return null;
  const who = prev.action.who as PlayerIndex;
  const alive = aliveOf(log, n, players);
  if (who >= players || !alive[who]) return null;
  if (opts.teams && teamOf(who) === teamOf(attacker)) return null; // Équipes : personne n'est obligé de viser son coéquipier
  return who === attacker ? null : who;
}
