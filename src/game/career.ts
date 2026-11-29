/**
 * Carrière : résumés compacts des parties terminées, conservés au-delà de l'historique.
 *
 * L'historique (history.ts) ne garde que les 50 dernières parties et l'utilisateur peut en supprimer.
 * Les statistiques, l'expérience et les succès ne doivent ni plafonner ni reculer : chaque partie
 * est donc résumée UNE fois (clé : identifiant de la partie) dans une liste à part, plafonnée
 * à MAX_CAREER entrées. Le format de l'historique n'est pas touché ; le calcul reste reproductible,
 * puisqu'un résumé ne dépend que de la partie qu'il décrit (`summarizeGame`).
 *
 * Les parties « un seul téléphone » ne sont pas résumées : il n'y a pas de « moi » dans une partie
 * qu'on se passe de main en main (comme l'écran Mes parties, qui n'y parle ni de victoire ni de défaite).
 */

import { DEFAULT_MODE, MAX_GRID_SIZE, MIN_GRID_SIZE, MODE_IDS, gridSizeOf, isPass, lasersIn, parseMode, sameTeam, wonGame, type GameModeId, type PieceSet } from '../engine';
import { finalRanking, fogActive, loadHistory, replaySession, type HistGame } from './history';
import type { KeyValueStore } from './session';
import { gameXp } from './xp';

export const CAREER_KEY = 'bb.career';
export const CAREER_VERSION = 1;
export const MAX_CAREER = 1000;
/**
 * Version du calcul d'un résumé. Un résumé d'une version plus ancienne est refait depuis l'historique (s'il y est
 * encore) : 2 = sorts secrets lus dans le journal privé, tours passés exclus des sorts, lasers, pièces perdues
 * lues dans le journal, nombre de pièces du jeu.
 */
export const SUMMARY_VERSION = 2;
/** Jeu d'au moins ce nombre de pièces pour les succès de rapidité, « sans faute », de grille et de jeu perso. */
export const MIN_PIECES = 5;
export const MAX_NAME = 20;
/** Taille maximale (en caractères) d'une carrière enregistrée, lue ou importée. */
export const MAX_CAREER_CHARS = 1_500_000;

export interface Foe {
  /** Prénom de l'adversaire, tel qu'il s'est présenté. */
  name: string;
  /** Sa place finale (1 = vainqueur). */
  rank: number;
}

export interface GameSummary {
  id: string;
  /** Date de fin (ms). */
  t: number;
  ctx: 'online' | 'bot';
  /** Nombre de joueurs. */
  n: number;
  gm: GameModeId;
  won: boolean;
  /** Ma place finale (1 = vainqueur). */
  rank: number;
  /** Mes déclarations justes (une pièce blindée touchée compte) et ratées. */
  ok: number;
  bad: number;
  /** Lasers tirés (un tir = 1, un sort à plusieurs lasers = autant). */
  shots: number;
  /** Sorts lancés (un tour passé n'en est pas un). */
  spells: number;
  /** Noms des formes que j'ai coulées. */
  sunk: string[];
  armored: number;
  ghost: number;
  /** Mes pièces encore à flot à la fin (null : inconnu). */
  left: number | null;
  foes: Foe[];
  /**
   * Champs ajoutés avec les 100 succès supplémentaires : ABSENTS des anciens résumés. Un champ absent ne
   * satisfait jamais une condition (rien n'est deviné pour une partie plus ancienne).
   */
  /** Version du calcul du résumé (voir SUMMARY_VERSION) ; absent : 1. */
  sv?: number;
  /** Nombre de pièces du jeu (par joueur). */
  pc?: number;
  /** Côté de la grille. */
  gs?: number;
  /** Jeu de pièces : Classique (c), Triangles (t) ou personnalisé (x : créé, dupliqué ou reçu d'un ami). */
  ps?: 'c' | 't' | 'x';
  /** Sorts différents que j'ai lancés. */
  sp?: string[];
  /** Mes tours joués (tirs, déclarations, sorts, passages). */
  tn?: number;
  /** Mes pièces coulées par les autres (même si une résurrection les a remises à flot). */
  lost?: number;
  /** Munitions restantes (Munitions limitées seulement). */
  al?: number;
  /** Pièces retirées par une revanche avec désavantage (à un joueur de la partie), et true si c'est moi. */
  hn?: number;
  hm?: true;
}

// eslint-disable-next-line no-control-regex
const cleanName = (s: unknown): string => (typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffe\uffff]/g, '').trim().slice(0, MAX_NAME) : '');

/** Mode réellement joué : le Brouillard n'existe qu'en ligne (une ancienne partie robot réglée sur Brouillard n'en avait pas). */
function effectiveMode(g: HistGame): GameModeId {
  const gm = parseMode(g.gm) ?? DEFAULT_MODE;
  return gm === 'fog' && !fogActive(g) ? DEFAULT_MODE : gm;
}

/** Résume une partie terminée. null pour une partie à un seul téléphone. */
export function summarizeGame(g: HistGame, set: PieceSet): GameSummary | null {
  if (g.mode === 'local') return null;
  const me = g.me;
  const sunk: string[] = [];
  let ok = 0;
  let bad = 0;
  let shots = 0;
  let spells = 0;
  let armored = 0;
  let ghost = 0;
  let turns = 0;
  let lostCount = 0;
  const cast = new Set<string>();
  const secret = g.views?.[String(me)]?.self;
  for (const e of g.log) {
    if (e.by !== me) {
      // Pièce que l'on m'a coulée : déclaration juste sur ma grille, hors bouclier brisé (même si une résurrection l'a remise à flot).
      if (e.target === me && e.action.kind === 'claim' && e.result.kind === 'claim' && e.result.ok && !e.result.shield) lostCount++;
      continue;
    }
    turns++;
    shots += lasersIn(e.action);
    if (e.action.kind === 'spell') {
      if (isPass(e)) continue; // un tour passé n'est pas un sort
      spells++;
      // Un sort secret est journalisé `self` : son vrai nom est dans mon journal privé (absent : ignoré).
      const id = e.action.spell === 'self' ? secret?.[String(e.n)] : e.action.spell;
      if (typeof id === 'string' && SPELL_ID.test(id)) cast.add(id);
    } else if (e.action.kind === 'claim' && e.result.kind === 'claim') {
      if (!e.result.ok) {
        bad++;
        continue;
      }
      ok++;
      if (e.result.shield) continue; // bouclier brisé : juste, mais pas coulée
      const c = e.action.claim;
      const shape = set.shapes.find((s) => s.id === c.shape);
      sunk.push((shape?.name ?? c.shape).slice(0, 40));
      if (shape?.ghost === true) ghost++;
      if (set.entries.some((x) => x.shape === c.shape && x.color === c.color && x.armored === true)) armored++;
    }
  }
  const ranking = finalRanking(g);
  const rankOf = (i: number) => ranking.indexOf(i as never) + 1 || g.names.length;
  let left: number | null = null;
  let ammo: number | undefined;
  try {
    const s = replaySession(g, set, me, g.log.length);
    const cat = s.catalog;
    // Mes pièces à moi : sans les Renforts des autres, sans celles retirées par un désavantage de revanche
    if (cat) left = Math.max(0, s.myPieces.length - s.mySunk.size);
    const am = s.ammoOf(me);
    if (am !== null) ammo = Math.max(0, Math.min(200, am));
  } catch {
    left = null;
  }
  const foes: Foe[] = [];
  g.names.forEach((name, i) => {
    if (i !== me && !sameTeam(effectiveMode(g), me, i)) foes.push({ name: cleanName(name) || `Joueur ${i + 1}`, rank: rankOf(i) }); // Équipes : le coéquipier n'est pas un adversaire
  });
  return {
    id: g.id,
    t: g.t,
    ctx: g.mode === 'bot' ? 'bot' : 'online',
    n: g.names.length,
    gm: effectiveMode(g),
    won: wonGame(effectiveMode(g), g.win, me, g.names.length), // Équipes : les deux joueurs de l'équipe gagnante
    rank: rankOf(me),
    ok,
    bad,
    shots,
    spells,
    sunk: sunk.slice(0, 30),
    armored,
    ghost,
    left,
    foes,
    sv: SUMMARY_VERSION,
    pc: Math.max(1, Math.min(200, set.entries.reduce((n, x) => n + (Number.isInteger(x.count) && x.count > 0 ? x.count : 0), 0))),
    gs: gridSizeOf(set),
    ps: set.id === 'classique' ? 'c' : set.id === 'triangles' ? 't' : 'x',
    sp: [...cast].slice(0, 60),
    tn: Math.min(5000, turns),
    lost: Math.min(200, lostCount),
    ...(ammo !== undefined ? { al: ammo } : {}),
    ...(g.hc && g.hc.ids.length > 0 ? { hn: Math.min(100, g.hc.ids.length), ...(g.hc.p === me ? { hm: true as const } : {}) } : {}),
  };
}

const SPELL_ID = /^[a-z0-9]{1,24}$/i;

// ---------- validation ----------

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const isInt = (x: unknown, min: number, max: number): x is number => Number.isInteger(x) && (x as number) >= min && (x as number) <= max;

/** Résumé bien formé (stockage ou import : tout est non fiable). Retourne une copie nettoyée, ou null. */
export function cleanSummary(x: unknown): GameSummary | null {
  if (!isObj(x)) return null;
  if (typeof x.id !== 'string' || !x.id || x.id.length > 64) return null;
  if (typeof x.t !== 'number' || !Number.isFinite(x.t) || x.t < 0 || x.t > 8.64e15) return null;
  if (x.ctx !== 'online' && x.ctx !== 'bot') return null;
  if (!isInt(x.n, 2, 4) || typeof x.won !== 'boolean' || !isInt(x.rank, 1, 4)) return null;
  const gm = parseMode(x.gm);
  if (gm === null) return null;
  if (!isInt(x.ok, 0, 500) || !isInt(x.bad, 0, 500) || !isInt(x.shots, 0, 5000) || !isInt(x.spells, 0, 5000)) return null;
  if (!isInt(x.armored, 0, 100) || !isInt(x.ghost, 0, 100)) return null;
  if (x.left !== null && !isInt(x.left, 0, 200)) return null;
  if (!Array.isArray(x.sunk) || x.sunk.length > 30 || !x.sunk.every((s) => typeof s === 'string' && s.length <= 40)) return null;
  if (!Array.isArray(x.foes) || x.foes.length > 3 || !x.foes.every((f) => isObj(f) && typeof f.name === 'string' && f.name.length <= MAX_NAME && isInt(f.rank, 1, 4))) return null;
  // Champs facultatifs (absents des anciens résumés) : bien formés ou le résumé est refusé.
  const extra: Partial<GameSummary> = {};
  if (x.sv !== undefined) {
    if (!isInt(x.sv, 1, 99)) return null;
    extra.sv = x.sv;
  }
  if (x.pc !== undefined) {
    if (!isInt(x.pc, 1, 200)) return null;
    extra.pc = x.pc;
  }
  if (x.gs !== undefined) {
    if (!isInt(x.gs, MIN_GRID_SIZE, MAX_GRID_SIZE)) return null;
    extra.gs = x.gs;
  }
  if (x.ps !== undefined) {
    if (x.ps !== 'c' && x.ps !== 't' && x.ps !== 'x') return null;
    extra.ps = x.ps;
  }
  if (x.sp !== undefined) {
    if (!Array.isArray(x.sp) || x.sp.length > 60 || !x.sp.every((s) => typeof s === 'string' && SPELL_ID.test(s))) return null;
    extra.sp = [...new Set(x.sp as string[])];
  }
  if (x.tn !== undefined) {
    if (!isInt(x.tn, 0, 5000)) return null;
    extra.tn = x.tn;
  }
  if (x.lost !== undefined) {
    if (!isInt(x.lost, 0, 200)) return null;
    extra.lost = x.lost;
  }
  if (x.al !== undefined) {
    if (!isInt(x.al, 0, 200)) return null;
    extra.al = x.al;
  }
  if (x.hn !== undefined) {
    if (!isInt(x.hn, 1, 100)) return null;
    extra.hn = x.hn;
  }
  if (x.hm !== undefined) {
    if (x.hm !== true || extra.hn === undefined) return null;
    extra.hm = true;
  }
  return {
    id: x.id,
    t: x.t,
    ctx: x.ctx,
    n: x.n,
    gm,
    won: x.won,
    rank: x.rank,
    ok: x.ok,
    bad: x.bad,
    shots: x.shots,
    spells: x.spells,
    sunk: [...(x.sunk as string[])],
    armored: x.armored,
    ghost: x.ghost,
    left: x.left as number | null,
    foes: (x.foes as Foe[]).map((f) => ({ name: cleanName(f.name), rank: f.rank })),
    ...extra,
  };
}

// ---------- agrégat des parties retirées ----------

/**
 * Cumul des parties qui ont quitté la liste (au-delà de MAX_CAREER) : tout ce que comptent l'expérience,
 * les statistiques et les succès y est conservé, pour que rien ne recule après 1000 parties.
 * Seul le bilan par ami ignore ces très anciennes parties (il ne garde pas de noms d'adversaires).
 */
export interface Archive {
  games: number;
  wins: number;
  xp: number;
  ok: number;
  bad: number;
  shots: number;
  spells: number;
  /** Pièces coulées (nombre de noms de formes dans `sunk`). */
  sunk: number;
  armored: number;
  ghost: number;
  /** Victoires sans déclaration ratée (avec au moins une juste). */
  clean: number;
  botWins: number;
  wins3: number;
  wins4: number;
  fogWins: number;
  /** Victoires avec une seule pièce à flot. */
  lastPiece: number;
  /** Modes dans lesquels j'ai gagné. */
  modesWon: string[];
  /** Parties par mode. */
  modes: Record<string, number>;
  /** Pièces coulées par nom de forme (200 formes au plus). */
  shapes: Record<string, number>;
  bestStreak: number;
  /** Série de victoires en cours à la fin de l'agrégat (elle se prolonge dans les parties conservées). */
  tailStreak: number;
  /** Date de la plus récente partie cumulée (ms), 0 si vide. */
  t: number;
  /** Compteurs des succès supplémentaires (clés de TALLY_KEYS, voir `gameTallies`). Absent des anciens enregistrements. */
  x: Record<string, number>;
  /** Sorts différents lancés. */
  sp: string[];
  /** Adversaires (prénoms en ligne, en minuscules) rencontrés et victoires contre chacun (200 au plus). */
  fw: Record<string, number>;
  /** Séries (meilleure, en cours) des règles de RUN_RULES. */
  sk: Record<string, [number, number]>;
}

const MAX_SHAPES = 200;
const MAX_SPELLS = 80;
const MAX_FRIENDS = 200;

/** Séries autres que les victoires : une partie prolonge la série si la règle est vraie, sinon elle la casse. */
export const RUN_RULES = {
  /** Au moins une déclaration juste et aucune ratée (victoire ou non). */
  nobad: (g: GameSummary) => g.bad === 0 && g.ok >= 1,
  lose: (g: GameSummary) => !g.won,
} as const;
export type RunKey = keyof typeof RUN_RULES;
export const RUN_KEYS = Object.keys(RUN_RULES) as RunKey[];

export const GRID_SIZES: readonly number[] = Array.from({ length: MAX_GRID_SIZE - MIN_GRID_SIZE + 1 }, (_, i) => MIN_GRID_SIZE + i);

/** Compteurs additifs par partie (les seuls que l'agrégat et les succès supplémentaires lisent). */
export const TALLY_KEYS: readonly string[] = [
  'loss', ...MODE_IDS.map((m) => `w_${m}`), 'fogclean', 'race3clean', 'ammoleft', 'cleanbig', 'ok24', 'fs30', 'fs20', 'fs14', 'ft40', 'ft28', 'ft20', 'econ', 'razzia',
  'armghost', 'flaw', 'tri', 'carre', ...GRID_SIZES.map((s) => `wg${s}`), 'wcustom', 'wtri', 'second', 'last4', 'botclean', 'onlinew', 'hcw', 'hcr', 'nomagic', 'revw',
  'night', 'dawn', 'fri13',
];
const TALLY_SET = new Set(TALLY_KEYS);

/** Modes exclus des succès de rapidité (peu de tirs, peu de tours). */
const QUICK_MODES: readonly GameModeId[] = ['ammo', 'race3', 'blitz', 'points', 'admiral'];

/** Ce qu'une partie ajoute à chaque compteur (les champs absents d'un ancien résumé ne comptent jamais). */
export function gameTallies(g: GameSummary): Record<string, number> {
  const t: Record<string, number> = {};
  const put = (k: string, v = 1) => {
    if (v > 0) t[k] = v;
  };
  const w = g.won;
  const clean = g.bad === 0 && g.ok >= 1;
  // Un jeu d'une ou deux pièces (robot compris) ne doit pas tout débloquer : champ absent = jeu inconnu = ne compte pas.
  const big = g.pc !== undefined && g.pc >= MIN_PIECES;
  // Rapidité : sans les modes qui finissent tôt par construction (Munitions limitées, Course aux 3, Blitz : 2 pièces,
  // Amiral : une déclaration peut suffire) ni la Chasse aux points (toujours le même nombre de tours).
  const timed = big && !QUICK_MODES.includes(g.gm);
  if (!w) put('loss');
  if (w) put(`w_${g.gm}`);
  if (w && g.gm === 'fog' && clean && big) put('fogclean');
  if (w && g.gm === 'race3' && clean && big) put('race3clean');
  if (w && g.gm === 'ammo' && g.al !== undefined && g.al >= 3) put('ammoleft');
  if (w && g.bad === 0 && g.ok >= 8) put('cleanbig');
  if (g.ok >= 24) put('ok24');
  const two = w && g.n === 2 && timed;
  if (two && g.shots <= 30) put('fs30');
  if (two && g.shots <= 20) put('fs20');
  if (two && g.shots <= 14) put('fs14');
  if (two && g.tn !== undefined && g.tn <= 40) put('ft40');
  if (two && g.tn !== undefined && g.tn <= 28) put('ft28');
  if (two && g.tn !== undefined && g.tn <= 20) put('ft20');
  if (w && timed && g.sunk.length >= 6 && g.shots <= 2 * g.sunk.length) put('econ');
  if (g.sunk.length >= 8) put('razzia');
  if (g.armored >= 1 && g.ghost >= 1) put('armghost');
  if (w && big && g.lost !== undefined && g.lost === 0) put('flaw');
  put('tri', g.sunk.filter((n) => n.toLocaleLowerCase('fr-FR').startsWith('triangle')).length);
  put('carre', g.sunk.filter((n) => n.toLocaleLowerCase('fr-FR') === 'carré').length);
  if (w && big && g.gs !== undefined) put(`wg${g.gs}`);
  if (w && big && g.ps === 'x') put('wcustom');
  if (w && g.ps === 't') put('wtri');
  if (g.n >= 3 && g.rank === 2) put('second');
  if (g.n === 4 && g.rank === 4) put('last4');
  if (w && g.ctx === 'bot' && clean && big) put('botclean');
  if (w && g.ctx === 'online') put('onlinew');
  if (w && g.hm === true) put('hcw');
  if (w && g.hn !== undefined && g.hm !== true) put('hcr');
  if (w && g.spells === 0) put('nomagic');
  if (w && g.sp?.includes('revive')) put('revw');
  const d = new Date(g.t);
  const hour = d.getHours();
  if (hour < 5) put('night');
  else if (hour < 7) put('dawn');
  if (w && d.getDay() === 5 && d.getDate() === 13) put('fri13');
  return t;
}

const tallyMemo = new WeakMap<GameSummary, Record<string, number>>();
/** `gameTallies` mémorisé (les résumés ne changent pas) : les succès le relisent à chaque calcul. */
export function tallyOf(g: GameSummary): Record<string, number> {
  let t = tallyMemo.get(g);
  if (!t) {
    t = gameTallies(g);
    tallyMemo.set(g, t);
  }
  return t;
}

export const foeKey = (name: string): string => name.trim().toLocaleLowerCase('fr-FR');
/** Noms que l'appli donne quand personne n'a saisi de prénom. */
export const isDefaultFoe = (key: string): boolean => key === 'invité' || key === 'invite' || /^joueur( \d+)?$/.test(key);

/** Adversaires nommés d'une partie EN LIGNE, et si je les ai battus (classement meilleur que le leur). */
export function friendResults(g: GameSummary): { k: string; won: boolean }[] {
  if (g.ctx !== 'online') return [];
  const seen = new Set<string>();
  const out: { k: string; won: boolean }[] = [];
  for (const f of g.foes) {
    const k = foeKey(f.name);
    if (!k || k.length > 40 || isDefaultFoe(k) || seen.has(k)) continue;
    seen.add(k);
    out.push({ k, won: g.rank < f.rank });
  }
  return out;
}

export const emptyArchive = (): Archive => ({
  games: 0, wins: 0, xp: 0, ok: 0, bad: 0, shots: 0, spells: 0, sunk: 0, armored: 0, ghost: 0, clean: 0, botWins: 0, wins3: 0, wins4: 0,
  fogWins: 0, lastPiece: 0, modesWon: [], modes: {}, shapes: {}, bestStreak: 0, tailStreak: 0, t: 0, x: {}, sp: [], fw: {}, sk: {},
});

/** Ajoute une partie (la plus ancienne de celles qui restent) à une copie de l'agrégat. */
export function foldGame(a: Archive, g: GameSummary): Archive {
  const out: Archive = { ...a, modesWon: [...a.modesWon], modes: { ...a.modes }, shapes: { ...a.shapes }, x: { ...a.x }, sp: [...a.sp], fw: { ...a.fw }, sk: { ...a.sk } };
  for (const [k, v] of Object.entries(gameTallies(g))) out.x[k] = (out.x[k] ?? 0) + v;
  for (const s of g.sp ?? []) if (!out.sp.includes(s) && out.sp.length < MAX_SPELLS) out.sp.push(s);
  for (const f of friendResults(g)) {
    if (f.k in out.fw) out.fw[f.k] += f.won ? 1 : 0;
    else if (Object.keys(out.fw).length < MAX_FRIENDS) out.fw[f.k] = f.won ? 1 : 0;
  }
  for (const key of RUN_KEYS) {
    const [best, tail] = out.sk[key] ?? [0, 0];
    const next = RUN_RULES[key](g) ? tail + 1 : 0;
    out.sk[key] = [Math.max(best, next), next];
  }
  out.games++;
  out.xp += gameXp(g);
  out.ok += g.ok;
  out.bad += g.bad;
  out.shots += g.shots;
  out.spells += g.spells;
  out.sunk += g.sunk.length;
  out.armored += g.armored;
  out.ghost += g.ghost;
  out.modes[g.gm] = (out.modes[g.gm] ?? 0) + 1;
  for (const name of g.sunk) {
    if (name in out.shapes) out.shapes[name]++;
    else if (Object.keys(out.shapes).length < MAX_SHAPES) out.shapes[name] = 1;
  }
  if (g.won) {
    out.wins++;
    out.tailStreak++;
    if (out.tailStreak > out.bestStreak) out.bestStreak = out.tailStreak;
    if (g.bad === 0 && g.ok >= 1) out.clean++;
    if (g.ctx === 'bot') out.botWins++;
    if (g.n === 3) out.wins3++;
    if (g.n === 4) out.wins4++;
    if (g.gm === 'fog') out.fogWins++;
    if (g.left === 1) out.lastPiece++;
    if (!out.modesWon.includes(g.gm)) out.modesWon.push(g.gm);
  } else {
    out.tailStreak = 0;
  }
  out.t = Math.max(out.t, g.t);
  return out;
}

const COUNTERS = ['games', 'wins', 'xp', 'ok', 'bad', 'shots', 'spells', 'sunk', 'armored', 'ghost', 'clean', 'botWins', 'wins3', 'wins4', 'fogWins', 'lastPiece', 'bestStreak', 'tailStreak'] as const;
const ARCHIVE_KEYS = [...COUNTERS, 'modesWon', 'modes', 'shapes', 't'];
/** Clés ajoutées avec les succès supplémentaires : facultatives (un ancien agrégat ne les a pas). */
const ARCHIVE_NEW_KEYS = ['x', 'sp', 'fw', 'sk'];

/** Agrégat bien formé (stockage ou import : tout est non fiable), ou null. */
export function cleanArchive(x: unknown): Archive | null {
  if (!isObj(x)) return null;
  const keys = Object.keys(x);
  if (!ARCHIVE_KEYS.every((k) => keys.includes(k)) || !keys.every((k) => ARCHIVE_KEYS.includes(k) || ARCHIVE_NEW_KEYS.includes(k))) return null;
  const out = emptyArchive();
  for (const k of COUNTERS) {
    const v = x[k];
    if (!isInt(v, 0, 1_000_000_000)) return null;
    out[k] = v;
  }
  if (out.wins > out.games || out.tailStreak > out.bestStreak) return null;
  if (typeof x.t !== 'number' || !Number.isFinite(x.t) || x.t < 0 || x.t > 8.64e15) return null;
  out.t = x.t;
  if (!Array.isArray(x.modesWon) || x.modesWon.length > 30) return null;
  for (const m of x.modesWon) {
    const id = parseMode(m);
    if (id === null) return null;
    if (!out.modesWon.includes(id)) out.modesWon.push(id);
  }
  if (!isObj(x.modes) || Object.keys(x.modes).length > 30) return null;
  for (const [k, v] of Object.entries(x.modes)) {
    if (parseMode(k) === null || !isInt(v, 0, 1_000_000_000)) return null;
    out.modes[k] = v;
  }
  if (!isObj(x.shapes) || Object.keys(x.shapes).length > MAX_SHAPES) return null;
  for (const [k, v] of Object.entries(x.shapes)) {
    if (k.length > 40 || !isInt(v, 0, 1_000_000_000)) return null;
    out.shapes[k] = v;
  }
  // Champs ajoutés plus tard : une valeur abîmée ne jette que son champ (ou son entrée), jamais tout l'agrégat.
  if (isObj(x.x)) {
    for (const [k, v] of Object.entries(x.x).slice(0, 200)) {
      if (isInt(v, 0, 1_000_000_000) && TALLY_SET.has(k)) out.x[k] = v; // clé inconnue (version plus récente) : ignorée
    }
  }
  if (Array.isArray(x.sp)) {
    out.sp = [...new Set(x.sp.filter((s): s is string => typeof s === 'string' && SPELL_ID.test(s)))].slice(0, MAX_SPELLS);
  }
  if (isObj(x.fw)) {
    for (const [k, v] of Object.entries(x.fw)) {
      if (Object.keys(out.fw).length >= MAX_FRIENDS) break;
      if (k.length > 0 && k.length <= 40 && isInt(v, 0, 1_000_000_000)) out.fw[k] = v;
    }
  }
  if (isObj(x.sk)) {
    for (const [k, v] of Object.entries(x.sk).slice(0, 20)) {
      if ((RUN_KEYS as string[]).includes(k) && Array.isArray(v) && v.length === 2 && isInt(v[0], 0, 1_000_000_000) && isInt(v[1], 0, 1_000_000_000) && v[1] <= v[0]) out.sk[k] = [v[0], v[1]];
    }
  }
  return out;
}

export interface CareerFile {
  v: typeof CAREER_VERSION;
  /** Du plus ancien au plus récent. */
  games: GameSummary[];
  /** Cumul des parties retirées de la liste (rien ne recule après MAX_CAREER parties). */
  archive: Archive;
}

/**
 * Fusionne des listes de résumés (clé : id), du plus ancien au plus récent. Au-delà de MAX_CAREER, les plus
 * anciennes sont cumulées dans l'agrégat. Une partie plus ancienne que la dernière partie déjà cumulée
 * est considérée comme déjà comptée (un import ne la recompte pas).
 */
export function mergeCareer(archive: Archive, ...lists: GameSummary[][]): { games: GameSummary[]; archive: Archive } {
  const byId = new Map<string, GameSummary>();
  for (const list of lists) {
    for (const g of list) {
      if (archive.games > 0 && g.t <= archive.t) continue;
      const prev = byId.get(g.id);
      if (!prev || (g.sv ?? 1) > (prev.sv ?? 1)) byId.set(g.id, g); // même partie : le résumé le plus récemment calculé
    }
  }
  const all = [...byId.values()].sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1));
  if (all.length <= MAX_CAREER) return { games: all, archive };
  let arc = archive;
  for (const g of all.slice(0, all.length - MAX_CAREER)) arc = foldGame(arc, g);
  return { games: all.slice(all.length - MAX_CAREER), archive: arc };
}

/** Fusionne des listes de résumés (clé : id), du plus ancien au plus récent, au plus MAX_CAREER (sans agrégat). */
export function mergeSummaries(...lists: GameSummary[][]): GameSummary[] {
  return mergeCareer(emptyArchive(), ...lists).games;
}

/** Lit la carrière ; valeur absente, abîmée ou d'une autre version : liste vide. Ne lève jamais. */
export function loadCareer(store: KeyValueStore): CareerFile {
  const empty: CareerFile = { v: CAREER_VERSION, games: [], archive: emptyArchive() };
  try {
    const raw = store.getItem(CAREER_KEY);
    if (!raw || raw.length > MAX_CAREER_CHARS) return empty;
    const f = JSON.parse(raw) as unknown;
    if (!isObj(f) || f.v !== CAREER_VERSION || !Array.isArray(f.games)) return empty;
    const games: GameSummary[] = [];
    for (const g of f.games.slice(0, MAX_CAREER * 2)) {
      const c = cleanSummary(g);
      if (c) games.push(c);
    }
    const archive = (f.archive === undefined ? null : cleanArchive(f.archive)) ?? emptyArchive();
    return { v: CAREER_VERSION, ...mergeCareer(archive, games) };
  } catch {
    return empty;
  }
}

/**
 * Texte enregistré de la carrière, sous MAX_CAREER_CHARS (au-delà, `loadCareer` l'ignorerait et tout serait perdu) :
 * si c'est trop gros, les plus vieux résumés sont pliés dans l'agrégat par paquets. Jamais de carrière vide :
 * le dernier résumé reste.
 */
function fitCareer(file: { games: GameSummary[]; archive: Archive }): string {
  let { games, archive } = file;
  let text = JSON.stringify({ v: CAREER_VERSION, games, archive });
  while (text.length > MAX_CAREER_CHARS && games.length > 1) {
    const k = Math.min(games.length - 1, Math.max(1, Math.ceil(games.length / 10)));
    for (const g of games.slice(0, k)) archive = foldGame(archive, g);
    games = games.slice(k);
    text = JSON.stringify({ v: CAREER_VERSION, games, archive });
  }
  return text;
}

/** Enregistre la carrière. Retourne false si l'écriture a échoué (stockage plein ou bloqué). */
export function saveCareer(store: KeyValueStore, games: GameSummary[], archive: Archive = emptyArchive()): boolean {
  try {
    store.setItem(CAREER_KEY, fitCareer(mergeCareer(archive, games)));
    return true;
  } catch {
    return false; // le prochain passage recalculera depuis l'historique
  }
}

let memo: { raw: string | null; careerRaw: string | null; file: CareerFile } | null = null;

/**
 * Ajoute à la carrière les parties de l'historique qui n'y sont pas encore, puis la retourne
 * (du plus ancien au plus récent) avec l'agrégat des parties retirées. Un résumé déjà enregistré
 * n'est jamais recalculé. Mémorisé tant que l'historique et la carrière enregistrés ne changent pas.
 */
export function syncCareerFull(store: KeyValueStore, historyKey = 'bb.hist'): CareerFile {
  let raw: string | null = null;
  let careerRaw: string | null = null;
  try {
    raw = store.getItem(historyKey);
    careerRaw = store.getItem(CAREER_KEY);
  } catch {
    /* lecture impossible */
  }
  if (memo && memo.raw === raw && memo.careerRaw === careerRaw) return memo.file;
  const career = loadCareer(store);
  const known = new Map(career.games.map((g) => [g.id, g]));
  const fresh: GameSummary[] = [];
  const upgraded = new Map<string, GameSummary>();
  const hist = loadHistory(store);
  for (const g of hist.games) {
    const old = known.get(g.id);
    if (old && (old.sv ?? 1) >= SUMMARY_VERSION) continue;
    const set = hist.sets[g.set];
    if (!set) continue;
    try {
      const s = summarizeGame(g, set);
      // Un résumé d'une version plus ancienne du calcul est refait depuis l'historique, s'il y est encore (remplacé, jamais ajouté en double).
      if (s && old) upgraded.set(s.id, s);
      else if (s) fresh.push(s);
    } catch {
      /* une partie illisible ne bloque pas les autres */
    }
  }
  let file = career;
  if (fresh.length || upgraded.size) {
    const games = upgraded.size ? career.games.map((c) => upgraded.get(c.id) ?? c) : career.games;
    file = { v: CAREER_VERSION, ...mergeCareer(career.archive, games, fresh) };
    saveCareer(store, file.games, file.archive);
  }
  let after: string | null = null;
  try {
    after = store.getItem(CAREER_KEY);
  } catch {
    after = null;
  }
  memo = { raw, careerRaw: after, file };
  return file;
}

/** Les parties de la carrière (sans l'agrégat), du plus ancien au plus récent. */
export function syncCareer(store: KeyValueStore, historyKey = 'bb.hist'): GameSummary[] {
  return syncCareerFull(store, historyKey).games;
}

/** Oublie la mémoire de syncCareer (tests, import). */
export function resetCareerMemo(): void {
  memo = null;
}
