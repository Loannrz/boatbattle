/**
 * Les 100 succès supplémentaires (catalogue 2) et leurs mesures. Module pur.
 *
 * Tout se lit dans les résumés de parties (career.ts) : les compteurs viennent de `tallyOf` (par partie) et de
 * l'agrégat `archive.x` (parties retirées), de sorte qu'un chiffre est le même avec ou sans agrégat et ne recule
 * jamais. Les champs ajoutés aux résumés (`gs`, `ps`, `sp`, `tn`, `lost`, `al`, `hn`, `hm`) manquent aux anciennes
 * parties : une partie sans eux ne compte pour aucun des succès qui en dépendent.
 *
 * Ce fichier n'importe que des TYPES de achievements.ts (qui le charge) : pas de cycle à l'exécution.
 */

import { MODE_IDS, SPELL_IDS } from '../engine';
import { GRID_SIZES, RUN_RULES, friendResults, tallyOf, type GameSummary, type RunKey } from './career';
import { shiftDay } from './puzzle';
import type { AchievementDef, CategoryId, Facts, Glyph, PuzzleDay, Rarity, Reward, Source } from './achievements';
import { levelFromXp, totalXp } from './xp';

export interface Category {
  id: CategoryId;
  label: string;
  hint: string;
}

export const CATEGORIES: readonly Category[] = [
  { id: 'parties', label: 'Parties et victoires', hint: 'Jouer, gagner, apprendre de ses défaites' },
  { id: 'series', label: 'Séries', hint: 'Enchaîner sans broncher' },
  { id: 'precision', label: 'Précision', hint: 'Déclarations justes et parties sans faute' },
  { id: 'rapidite', label: 'Rapidité', hint: 'Gagner en peu de tirs ou de tours' },
  { id: 'pieces', label: 'Pièces', hint: 'Couler, collectionner, ne rien perdre' },
  { id: 'sorts', label: 'Sorts', hint: 'Lancer chaque sort, devenir archimage' },
  { id: 'modes', label: 'Modes de jeu', hint: 'Standard, Brouillard, Course aux 3, Pluie, Munitions' },
  { id: 'grilles', label: 'Grilles et jeux de pièces', hint: 'Petites et grandes grilles, jeux perso' },
  { id: 'joueurs', label: 'Joueurs', hint: 'Amis, robot, revanches' },
  { id: 'puzzle', label: 'Puzzle et tutoriel', hint: 'Un casse-tête par jour' },
  { id: 'niveau', label: 'Niveau', hint: 'Grimper les échelons' },
  { id: 'secrets', label: 'Secrets', hint: 'Description cachée tant qu’ils ne sont pas débloqués' },
];

// ---------- mesures ----------

/** Plus longue suite de jours consécutifs parmi les puzzles joués le jour même. */
export function longestDayRun(days: readonly PuzzleDay[]): number {
  const set = new Set(days.filter((d) => d.counted).map((d) => d.date));
  let best = 0;
  for (const d of set) {
    if (set.has(shiftDay(d, -1))) continue; // pas le début d'une série
    let run = 1;
    let next = shiftDay(d, 1);
    while (set.has(next) && run < 100000) {
      run++;
      next = shiftDay(next, 1);
    }
    if (run > best) best = run;
  }
  return best;
}

/** Somme d'un compteur de parties (clé de TALLY_KEYS) : parties conservées + agrégat. */
export function tally(f: Facts, key: string): number {
  let n = f.archive?.x?.[key] ?? 0;
  for (const g of f.games) n += tallyOf(g)[key] ?? 0;
  return n;
}

const gamesCount = (f: Facts) => f.games.length + (f.archive?.games ?? 0);
const winsCount = (f: Facts) => f.games.reduce((n, g) => n + (g.won ? 1 : 0), 0) + (f.archive?.wins ?? 0);
const sumOf = (f: Facts, pick: (g: GameSummary) => number, archived: number | undefined) => f.games.reduce((n, g) => n + pick(g), 0) + (archived ?? 0);

/** Meilleure série d'une règle (voir RUN_RULES), parties conservées prolongeant celle de l'agrégat. */
export function runBest(f: Facts, key: RunKey): number {
  const st = f.archive?.sk?.[key];
  let best = st?.[0] ?? 0;
  let cur = st?.[1] ?? 0;
  for (const g of f.games) {
    cur = RUN_RULES[key](g) ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  return best;
}

const KNOWN_SPELLS = new Set(SPELL_IDS);
/** Sorts différents lancés. */
export function spellsCast(f: Facts): Set<string> {
  const s = new Set<string>();
  for (const id of f.archive?.sp ?? []) if (KNOWN_SPELLS.has(id)) s.add(id);
  for (const g of f.games) for (const id of g.sp ?? []) if (KNOWN_SPELLS.has(id)) s.add(id);
  return s;
}

/** Adversaires nommés rencontrés en ligne et victoires contre chacun. */
export function foesMet(f: Facts): Map<string, number> {
  const m = new Map<string, number>(Object.entries(f.archive?.fw ?? {}));
  for (const g of f.games) for (const r of friendResults(g)) m.set(r.k, (m.get(r.k) ?? 0) + (r.won ? 1 : 0));
  return m;
}

function modesPlayed(f: Facts): number {
  const s = new Set<string>();
  for (const [m, n] of Object.entries(f.archive?.modes ?? {})) if (n > 0) s.add(m);
  for (const g of f.games) s.add(g.gm);
  return MODE_IDS.filter((m) => s.has(m)).length;
}

function shapesCount(f: Facts): number {
  const s = new Set<string>(Object.keys(f.archive?.shapes ?? {}));
  for (const g of f.games) for (const n of g.sunk) s.add(n);
  return s.size;
}

const level = (f: Facts) => levelFromXp(totalXp(f.games, f.archive, f.puzzle));

// ---------- définitions ----------

const title = (id: string): Reward => ({ kind: 'title', id });
const frame = (id: string): Reward => ({ kind: 'frame', id });
const banner = (id: string): Reward => ({ kind: 'banner', id });

type Build = (
  id: string,
  cat: CategoryId,
  name: string,
  desc: string,
  rarity: Rarity,
  glyph: Glyph,
  target: number,
  source: Source,
  reward: Reward | null,
  progress: (f: Facts) => number,
  secret?: boolean,
) => AchievementDef;

const N: Build = (id, cat, name, desc, rarity, glyph, target, source, reward, progress, secret = false) => ({
  id, name, desc, rarity, glyph, target, source, reward, progress, cat, since: 2, ...(secret ? { secret: true } : {}),
});

const T = (key: string) => (f: Facts) => tally(f, key);
const spell = (id: string) => (f: Facts) => (spellsCast(f).has(id) ? 1 : 0);
const perfectPuzzles = (f: Facts) => f.puzzle.reduce((n, d) => n + (d.wrong === 0 ? 1 : 0), 0);

export const EXTRA_ACHIEVEMENTS: readonly AchievementDef[] = [
  // ----- Parties et victoires -----
  N('games-25', 'parties', 'Sorti du port', 'Joue 25 parties.', 'bronze', 'anchor', 25, 'games', title('baroudeur'), gamesCount),
  N('games-250', 'parties', 'Capitaine au long cours', 'Joue 250 parties.', 'or', 'wave', 250, 'games', banner('coucher'), gamesCount),
  N('games-1000', 'parties', 'Mille et une traversées', 'Joue 1 000 parties.', 'legendaire', 'anchor', 1000, 'games', title('doyen'), gamesCount),
  N('wins-25', 'parties', 'Gabier confirmé', 'Gagne 25 parties.', 'bronze', 'trophy', 25, 'games', title('gabier'), winsCount),
  N('wins-500', 'parties', 'Maître des sept mers', 'Gagne 500 parties.', 'legendaire', 'crown', 500, 'games', frame('perles'), winsCount),
  N('losses-10', 'parties', 'Beau joueur', 'Perds 10 parties : on apprend plus de ses défaites que de ses victoires.', 'bronze', 'wave', 10, 'games', title('beaujoueur'), (f) => gamesCount(f) - winsCount(f)),

  // ----- Séries -----
  N('streak-7', 'series', 'Sept lames', 'Gagne 7 parties d’affilée.', 'argent', 'flame', 7, 'games', title('septlames'), (f) => Math.max(f.archive?.bestStreak ?? 0, bestWinRun(f))),
  N('streak-15', 'series', 'Vent en poupe', 'Gagne 15 parties d’affilée.', 'or', 'flame', 15, 'games', title('ventpoupe'), (f) => Math.max(f.archive?.bestStreak ?? 0, bestWinRun(f))),
  N('streak-20', 'series', 'Armada invincible', 'Gagne 20 parties d’affilée.', 'legendaire', 'flame', 20, 'games', banner('tempete'), (f) => Math.max(f.archive?.bestStreak ?? 0, bestWinRun(f))),
  N('nobad-3', 'series', 'Œil de faucon', 'Fais 3 parties d’affilée avec au moins une déclaration juste et aucune ratée (gagnées ou non).', 'bronze', 'eye', 3, 'games', title('faucon'), (f) => runBest(f, 'nobad')),
  N('nobad-5', 'series', 'Main sûre', 'Fais 5 parties d’affilée avec au moins une déclaration juste et aucune ratée.', 'argent', 'eye', 5, 'games', null, (f) => runBest(f, 'nobad')),

  // ----- Précision -----
  N('claims-250', 'precision', 'Sniper des mers', 'Fais 250 déclarations justes.', 'argent', 'laser', 250, 'games', title('sniper'), (f) => sumOf(f, (g) => g.ok, f.archive?.ok)),
  N('claims-1000', 'precision', 'Télémètre sur pattes', 'Fais 1 000 déclarations justes.', 'or', 'laser', 1000, 'games', null, (f) => sumOf(f, (g) => g.ok, f.archive?.ok)),
  N('clean-10', 'precision', 'Impeccable', 'Gagne 10 parties sans aucune déclaration ratée.', 'argent', 'target', 10, 'games', title('impeccable'), (f) => cleanWins(f)),
  N('clean-25', 'precision', 'Zéro faute', 'Gagne 25 parties sans aucune déclaration ratée.', 'or', 'target', 25, 'games', null, (f) => cleanWins(f)),
  N('cleanbig', 'precision', 'Sans bavure', 'Gagne en faisant au moins 8 déclarations justes et aucune ratée.', 'argent', 'target', 1, 'games', title('sansbavure'), T('cleanbig')),
  N('ok24', 'precision', 'Mitrailleuse à déclarations', 'Fais 24 déclarations justes dans une seule partie.', 'or', 'eye', 1, 'games', null, T('ok24')),

  // ----- Rapidité -----
  N('fast-shots-30', 'rapidite', 'Coup de vent', 'Gagne une partie à 2 joueurs en 30 lasers ou moins (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3).', 'bronze', 'bolt', 1, 'games', null, T('fs30')),
  N('fast-shots-20', 'rapidite', 'Coup de foudre', 'Gagne une partie à 2 joueurs en 20 lasers ou moins (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3).', 'argent', 'bolt', 1, 'games', title('foudre'), T('fs20')),
  N('fast-shots-14', 'rapidite', 'Éclair de génie', 'Gagne une partie à 2 joueurs en 14 lasers ou moins (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3).', 'or', 'bolt', 1, 'games', null, T('fs14')),
  N('fast-turns-40', 'rapidite', 'Course contre la marée', 'Gagne une partie à 2 joueurs en 40 tours ou moins (tirs, déclarations et sorts) (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3). Seules comptent tes 50 dernières parties et les suivantes.', 'argent', 'clock', 1, 'games', null, T('ft40')),
  N('fast-turns-28', 'rapidite', 'Tempête éclair', 'Gagne une partie à 2 joueurs en 28 tours ou moins (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3). Seules comptent tes 50 dernières parties et les suivantes.', 'or', 'clock', 1, 'games', null, T('ft28')),
  N('fast-turns-20', 'rapidite', 'Vitesse lumière', 'Gagne une partie à 2 joueurs en 20 tours ou moins (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3). Seules comptent tes 50 dernières parties et les suivantes.', 'legendaire', 'clock', 1, 'games', frame('tonnerre'), T('ft20')),
  N('econome', 'rapidite', 'Tireur économe', 'Gagne en coulant au moins 6 pièces avec au plus 2 lasers par pièce coulée (jeu de 5 pièces ou plus, hors Munitions limitées et Course aux 3).', 'argent', 'target', 1, 'games', title('economet'), T('econ')),

  // ----- Pièces -----
  N('sunk-250', 'pieces', 'Casseur de coques', 'Coule 250 pièces.', 'argent', 'anchor', 250, 'games', title('coques'), (f) => sumOf(f, (g) => g.sunk.length, f.archive?.sunk)),
  N('sunk-1000', 'pieces', 'Terreur des abysses', 'Coule 1 000 pièces.', 'legendaire', 'skull', 1000, 'games', banner('abysses'), (f) => sumOf(f, (g) => g.sunk.length, f.archive?.sunk)),
  N('armored-5', 'pieces', 'Casse-noix', 'Coule 5 pièces blindées.', 'argent', 'shield', 5, 'games', title('cassenoix'), (f) => sumOf(f, (g) => g.armored, f.archive?.armored)),
  N('armored-25', 'pieces', 'Ouvre-boîtes', 'Coule 25 pièces blindées.', 'or', 'shield', 25, 'games', null, (f) => sumOf(f, (g) => g.armored, f.archive?.armored)),
  N('ghost-5', 'pieces', 'Exorciste', 'Coule 5 pièces fantômes.', 'argent', 'ghost', 5, 'games', title('exorciste'), (f) => sumOf(f, (g) => g.ghost, f.archive?.ghost)),
  N('ghost-25', 'pieces', 'Maître des spectres', 'Coule 25 pièces fantômes.', 'or', 'ghost', 25, 'games', null, (f) => sumOf(f, (g) => g.ghost, f.archive?.ghost)),
  N('tri-50', 'pieces', 'Pourfendeur de voiles', 'Coule 50 triangles (les pièces « Triangle »).', 'argent', 'sail', 50, 'games', title('voiles'), T('tri')),
  N('carre-25', 'pieces', 'Chasseur de carrés', 'Coule 25 carrés (la pièce d’une seule case).', 'bronze', 'target', 25, 'games', title('carres'), T('carre')),
  N('shapes-5', 'pieces', 'Collectionneur', 'Coule 5 formes de pièces différentes.', 'bronze', 'gem', 5, 'games', title('collec'), shapesCount),
  N('shapes-10', 'pieces', 'Muséum maritime', 'Coule 10 formes de pièces différentes (avec des jeux de pièces variés).', 'argent', 'gem', 10, 'games', null, shapesCount),
  N('armghost', 'pieces', 'Chasse spéciale', 'Coule une pièce blindée et une pièce fantôme dans la même partie.', 'argent', 'ghost', 1, 'games', null, T('armghost')),
  N('flawless-1', 'pieces', 'Coque intacte', 'Gagne sans perdre une seule pièce (jeu de 5 pièces ou plus). Seules comptent tes 50 dernières parties et les suivantes.', 'argent', 'shield', 1, 'games', title('coqueintacte'), T('flaw')),
  N('flawless-5', 'pieces', 'Intouchable', 'Gagne 5 parties sans perdre une seule pièce (jeu de 5 pièces ou plus). Seules comptent tes 50 dernières parties et les suivantes.', 'or', 'shield', 5, 'games', title('intouchable'), T('flaw')),
  N('last-5', 'pieces', 'Funambule des mers', 'Gagne 5 fois en n’ayant plus qu’une seule pièce à flot.', 'or', 'star', 5, 'games', null, (f) => f.games.reduce((n, g) => n + (g.won && g.left === 1 ? 1 : 0), 0) + (f.archive?.lastPiece ?? 0)),
  N('razzia', 'pieces', 'Razzia', 'Coule 8 pièces ou plus dans la même partie.', 'argent', 'skull', 1, 'games', title('razzia'), T('razzia')),

  // ----- Sorts -----
  N('spell-reflect', 'sorts', 'Miroir, mon beau miroir', 'Lance le sort Renvoi.', 'argent', 'wand', 1, 'games', title('miroir'), spell('reflect')),
  N('spell-insurance', 'sorts', 'Bon assureur', 'Lance le sort Assurance.', 'argent', 'wand', 1, 'games', title('assureur'), spell('insurance')),
  N('spell-counterspy', 'sorts', 'Agent double', 'Lance le sort Contre-espionnage.', 'argent', 'eye', 1, 'games', title('agentdouble'), spell('counterspy')),
  N('spell-snitch', 'sorts', 'Langue de vipère', 'Lance le sort Mouchard.', 'bronze', 'eye', 1, 'games', title('vipere'), spell('snitch')),
  N('spell-shuffle', 'sorts', 'Mer déchaînée', 'Lance le sort Tempête.', 'argent', 'wave', 1, 'games', title('tempetier'), spell('shuffle')),
  N('spell-revive', 'sorts', 'Retour des abysses', 'Lance le sort Résurrection.', 'argent', 'wand', 1, 'games', title('revenant'), spell('revive')),
  N('spell-addpiece', 'sorts', 'Renfort de dernière minute', 'Lance le sort Renfort.', 'bronze', 'wand', 1, 'games', title('renfort'), spell('addpiece')),
  N('spell-steal', 'sorts', 'Pirate de sorts', 'Lance le sort Vol de sort.', 'argent', 'wand', 1, 'games', title('pirate'), spell('steal')),
  N('spellset-5', 'sorts', 'Petit grimoire', 'Lance 5 sorts différents.', 'bronze', 'book', 5, 'games', null, (f) => spellsCast(f).size),
  N('spellset-10', 'sorts', 'Grimoire bien rempli', 'Lance 10 sorts différents.', 'argent', 'book', 10, 'games', title('grimoire'), (f) => spellsCast(f).size),
  N('spellset-20', 'sorts', 'Bibliothèque interdite', 'Lance 20 sorts différents.', 'or', 'book', 20, 'games', null, (f) => spellsCast(f).size),
  N('spellset-all', 'sorts', 'Archimage des mers', 'Lance tous les sorts du jeu, au moins une fois chacun.', 'legendaire', 'wand', SPELL_IDS.length, 'games', title('archimage'), (f) => spellsCast(f).size),
  N('spells-100', 'sorts', 'Alchimiste', 'Lance 100 sorts.', 'argent', 'wand', 100, 'games', title('alchimiste'), (f) => sumOf(f, (g) => g.spells, f.archive?.spells)),
  N('spells-250', 'sorts', 'Sorcier du large', 'Lance 250 sorts.', 'or', 'wand', 250, 'games', null, (f) => sumOf(f, (g) => g.spells, f.archive?.spells)),
  N('revive-win', 'sorts', 'Revenu d’entre les flots', 'Gagne une partie où tu as lancé Résurrection. Seules comptent tes 50 dernières parties et les suivantes.', 'argent', 'wand', 1, 'games', title('miracule'), T('revw')),
  N('nomagic', 'sorts', 'Puriste', 'Gagne 10 parties sans lancer le moindre sort.', 'argent', 'target', 10, 'games', title('puriste'), (f) => tally(f, 'nomagic')),

  // ----- Modes de jeu -----
  N('std-25', 'modes', 'Pur jus', 'Gagne 25 parties en mode Standard.', 'argent', 'mode', 25, 'games', title('marinclassique'), T('w_standard')),
  N('fog-10', 'modes', 'Marin de brume', 'Gagne 10 parties en mode Brouillard.', 'argent', 'fog', 10, 'games', title('brumeux'), T('w_fog')),
  N('fog-clean', 'modes', 'Radar intérieur', 'Gagne en mode Brouillard sans aucune déclaration ratée (jeu de 5 pièces ou plus).', 'or', 'fog', 1, 'games', null, T('fogclean')),
  N('race3-1', 'modes', 'Photo-finish', 'Gagne la Course aux 3.', 'bronze', 'flag', 1, 'games', title('photofinish'), T('w_race3')),
  N('race3-10', 'modes', 'Sprinteur', 'Gagne 10 Courses aux 3.', 'argent', 'flag', 10, 'games', title('sprinteur'), T('w_race3')),
  N('race3-clean', 'modes', 'Course sans faute', 'Gagne la Course aux 3 sans aucune déclaration ratée (jeu de 5 pièces ou plus).', 'or', 'flag', 1, 'games', null, T('race3clean')),
  N('rain-1', 'modes', 'Sous la pluie', 'Gagne une partie en Pluie de sorts.', 'bronze', 'wand', 1, 'games', title('pluie'), T('w_rain')),
  N('ammo-1', 'modes', 'Économe de poudre', 'Gagne une partie en Munitions limitées.', 'bronze', 'target', 1, 'games', title('poudre'), T('w_ammo')),
  N('ammo-10', 'modes', 'Chaque tir compte', 'Gagne 10 parties en Munitions limitées.', 'argent', 'target', 10, 'games', null, T('w_ammo')),
  N('ammo-left', 'modes', 'Munitions à revendre', 'Gagne en Munitions limitées avec au moins 3 tirs restants. Seules comptent tes 50 dernières parties et les suivantes.', 'or', 'target', 1, 'games', null, T('ammoleft')),
  N('modes-played', 'modes', 'Globe-trotter', `Joue au moins une partie dans chacun des ${MODE_IDS.length} modes.`, 'bronze', 'mode', MODE_IDS.length, 'games', null, modesPlayed),
  N('modes-3', 'modes', 'Maître de tous les modes', 'Gagne au moins 3 parties dans chacun des modes.', 'or', 'mode', 3, 'games', frame('corail'), (f) => Math.min(...MODE_IDS.map((m) => tally(f, `w_${m}`)))),

  // ----- Grilles et jeux de pièces -----
  N('g6-1', 'grilles', 'Petit bassin', 'Gagne une partie sur une grille de 6 × 6 (jeu de 5 pièces ou plus).', 'bronze', 'wave', 1, 'games', title('petitbassin'), T('wg6')),
  N('g6-10', 'grilles', 'Roi de la baignoire', 'Gagne 10 parties sur une grille de 6 × 6 (jeu de 5 pièces ou plus).', 'argent', 'wave', 10, 'games', null, T('wg6')),
  N('g14-1', 'grilles', 'Grand large', 'Gagne une partie sur une grille de 14 × 14 (jeu de 5 pièces ou plus).', 'argent', 'compass', 1, 'games', title('grandlarge'), T('wg14')),
  N('g14-10', 'grilles', 'Océan sans fin', 'Gagne 10 parties sur une grille de 14 × 14 (jeu de 5 pièces ou plus).', 'or', 'compass', 10, 'games', null, T('wg14')),
  N('sizes-3', 'grilles', 'Toutes les profondeurs', 'Gagne sur 3 tailles de grille différentes (jeu de 5 pièces ou plus).', 'argent', 'mode', 3, 'games', null, (f) => GRID_SIZES.filter((s) => tally(f, `wg${s}`) > 0).length),
  N('custom-1', 'grilles', 'Ingénieur naval', 'Gagne une partie avec un jeu de pièces personnalisé (jeu de 5 pièces ou plus).', 'argent', 'gem', 1, 'games', title('ingenieur'), T('wcustom')),
  N('custom-10', 'grilles', 'Chantier perso', 'Gagne 10 parties avec un jeu de pièces personnalisé (jeu de 5 pièces ou plus).', 'or', 'gem', 10, 'games', null, T('wcustom')),
  N('tri-1', 'grilles', 'Maître des miroirs', 'Gagne une partie avec le jeu Triangles.', 'bronze', 'sail', 1, 'games', title('miroitier'), T('wtri')),

  // ----- Joueurs -----
  N('win-3p-10', 'joueurs', 'Triumvirat', 'Gagne 10 parties à 3 joueurs.', 'argent', 'users', 10, 'games', title('triumvir'), (f) => f.games.reduce((n, g) => n + (g.won && g.n === 3 ? 1 : 0), 0) + (f.archive?.wins3 ?? 0)),
  N('win-4p-5', 'joueurs', 'Quatuor de choc', 'Gagne 5 parties à 4 joueurs.', 'or', 'users', 5, 'games', title('commodore'), (f) => f.games.reduce((n, g) => n + (g.won && g.n === 4 ? 1 : 0), 0) + (f.archive?.wins4 ?? 0)),
  N('foes-3', 'joueurs', 'Sociable', 'Affronte 3 amis différents en ligne (prénoms saisis dans le salon).', 'bronze', 'users', 3, 'games', title('sociable'), (f) => foesMet(f).size),
  N('foes-10', 'joueurs', 'Pote de ponton', 'Affronte 10 amis différents en ligne.', 'argent', 'users', 10, 'games', null, (f) => foesMet(f).size),
  N('duel-5', 'joueurs', 'Ennemi intime', 'Termine 5 fois devant le même ami en ligne.', 'argent', 'flag', 5, 'games', title('ennemiintime'), (f) => Math.max(0, ...foesMet(f).values())),
  N('hc-revenge-1', 'joueurs', 'Revanche prise', 'Gagne une revanche où le gagnant de la partie d’avant joue avec des pièces en moins.', 'bronze', 'flag', 1, 'games', null, T('hcr')),
  N('hc-revenge-5', 'joueurs', 'Revanchard', 'Gagne 5 revanches contre un joueur pénalisé.', 'argent', 'flag', 5, 'games', title('revanchard'), T('hcr')),
  N('hc-win', 'joueurs', 'Handicap ? Quel handicap !', 'Gagne alors que tu jouais avec des pièces en moins (revanche avec désavantage).', 'or', 'star', 1, 'games', title('insubmersible'), T('hcw')),
  N('bot-clean', 'joueurs', 'Robot sans pitié', 'Bats le robot sans aucune déclaration ratée (jeu de 5 pièces ou plus).', 'argent', 'robot', 1, 'games', title('sanspitie'), T('botclean')),
  N('bot-25', 'joueurs', 'Ferrailleur', 'Bats le robot 25 fois.', 'or', 'robot', 25, 'games', null, (f) => f.games.reduce((n, g) => n + (g.won && g.ctx === 'bot' ? 1 : 0), 0) + (f.archive?.botWins ?? 0)),
  N('online-1', 'joueurs', 'Cap sur le large', 'Gagne une partie en ligne contre un autre joueur.', 'bronze', 'users', 1, 'games', null, T('onlinew')),
  N('second-5', 'joueurs', 'Médaillé d’argent', 'Termine deuxième 5 fois dans une partie à 3 ou 4 joueurs.', 'bronze', 'trophy', 5, 'games', title('argentm'), T('second')),

  // ----- Puzzle et tutoriel -----
  N('puzzle-10', 'puzzle', 'Casse-tête chinois', 'Résous 10 puzzles du jour.', 'bronze', 'puzzle', 10, 'puzzle', title('finlimier'), (f) => f.puzzle.length),
  N('puzzle-30', 'puzzle', 'Abonné aux énigmes', 'Résous 30 puzzles du jour.', 'argent', 'puzzle', 30, 'puzzle', null, (f) => f.puzzle.length),
  N('puzzle-run-14', 'puzzle', 'Deux semaines d’énigmes', 'Résous le puzzle du jour 14 jours de suite, le jour même.', 'argent', 'puzzle', 14, 'puzzle', null, (f) => longestDayRun(f.puzzle)),
  N('puzzle-run-30', 'puzzle', 'Un mois, un casse-tête par jour', 'Résous le puzzle du jour 30 jours de suite, le jour même.', 'or', 'puzzle', 30, 'puzzle', title('enigmatique'), (f) => longestDayRun(f.puzzle)),
  N('puzzle-perfect-10', 'puzzle', 'Perfectionniste', 'Résous 10 puzzles du jour sans aucune déclaration fausse.', 'argent', 'puzzle', 10, 'puzzle', title('perfectionniste'), perfectPuzzles),

  // ----- Niveau -----
  N('level-15', 'niveau', 'Niveau 15', 'Atteins le niveau 15.', 'argent', 'star', 15, 'xp', null, level),
  N('level-30', 'niveau', 'Niveau 30', 'Atteins le niveau 30.', 'or', 'star', 30, 'xp', null, level),
  N('level-50', 'niveau', 'Niveau 50', 'Atteins le niveau 50.', 'legendaire', 'crown', 50, 'xp', title('grandamiral'), level),

  // ----- Secrets -----
  N('night', 'secrets', 'Hibou du large', 'Termine une partie entre minuit et 5 h du matin.', 'bronze', 'moon', 1, 'games', null, T('night'), true),
  N('dawn', 'secrets', 'Alouette des quais', 'Termine une partie entre 5 h et 7 h du matin.', 'bronze', 'sun', 1, 'games', null, T('dawn'), true),
  N('fri13', 'secrets', 'Mauvais présage', 'Gagne une partie un vendredi 13.', 'argent', 'skull', 1, 'games', null, T('fri13'), true),
  N('lose-5', 'secrets', 'Boire la tasse', 'Perds 5 parties d’affilée.', 'argent', 'wave', 5, 'games', null, (f) => runBest(f, 'lose'), true),
  N('last-place', 'secrets', 'Lanterne rouge', 'Termine dernier d’une partie à 4 joueurs.', 'bronze', 'flag', 1, 'games', null, T('last4'), true),
];

/** Victoires d'affilée dans les parties conservées, en prolongeant la série de l'agrégat. */
function bestWinRun(f: Facts): number {
  let cur = f.archive?.tailStreak ?? 0;
  let best = 0;
  for (const g of f.games) {
    cur = g.won ? cur + 1 : 0;
    if (cur > best) best = cur;
  }
  return best;
}

function cleanWins(f: Facts): number {
  return f.games.reduce((n, g) => n + (g.won && g.bad === 0 && g.ok >= 1 ? 1 : 0), 0) + (f.archive?.clean ?? 0);
}
