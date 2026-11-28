/** Textes français des sorts (historique, notifications). */

import { COLORS } from '../config/pieces';
import { COL_LABELS, cellLabel, edgeLabel, spellDef, type Catalog, type Edge, type PlayerIndex } from '../engine';
import type { Action, ShotOutcome } from '../game/protocol';
import type { TurnEntry } from '../game/session';

export function spellName(id: string): string {
  if (id === 'self') return 'Sort secret';
  if (id === 'hidden') return 'Sort privé';
  return spellDef(id)?.name ?? id;
}

const colorName = (c: string) => (COLORS[c]?.name ?? c).toLowerCase();
const colorList = (cs: string[] | undefined) => (cs && cs.length ? cs.map(colorName).join(', ') : 'aucune couleur');
/** « fantôme traversé » : seulement le nombre de fantômes, jamais leur couleur. */
export function ghostNote(n: number | undefined): string {
  return !n ? '' : n === 1 ? 'fantôme traversé' : `${n} fantômes traversés`;
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * Résultat d'un Tir de face, sans sortie ni type de pièce : « rouge à 3 cases » ou « rien touché »
 * (avec « fantôme traversé » si besoin). `front` = null : rien touché.
 */
export function frontResultText(front: { color: string; dist: number } | null, ghosts?: number): string {
  const ghost = ghostNote(ghosts);
  const main = front ? `${colorName(front.color)} à ${plural(front.dist, 'case', 'cases')}` : 'rien touché';
  return ghost ? `${main}, ${ghost}` : main;
}

/** « Tir de face en E bas : rouge à 3 cases ». */
export function frontShotText(edge: Edge, front: { color: string; dist: number } | null, ghosts?: number): string {
  return `Tir de face en ${edgeLabel(edge)} : ${frontResultText(front, ghosts)}`;
}

/** Bords d'entrée d'un tir (un par laser) : tir simple ou tir multiple. */
export function shotEdges(a: Action): Edge[] {
  return a.kind === 'shot' ? [a.edge] : a.kind === 'spell' ? (a.edges ?? []) : [];
}

/** Résultat privé d'un tir renvoyé, laser par laser : « H3 → D bas (rouge) » ou « Tir de face en H3 : rouge à 3 cases ». */
export function reflectShotsText(edges: Edge[], shots: ShotOutcome[]): string {
  return shots
    .map((s, i) => {
      const edge = edges[i] ?? s.exit;
      if (s.front !== undefined) return frontShotText(edge, s.front, s.ghosts);
      return `${edgeLabel(edge)} → ${edgeLabel(s.exit)} (${[s.colors.length ? s.colors.map(colorName).join(', ') : s.ghosts ? '' : 'rien', ghostNote(s.ghosts)].filter(Boolean).join(', ')})`;
    })
    .join(' · ');
}

/**
 * Tir renvoyé par Renvoi, selon qui regarde (`me`) : le lanceur du Renvoi (la cible du tour) voit le
 * résultat sur la grille du tireur ; le tireur et les autres voient seulement que le tir a été renvoyé.
 */
export function reflectText(e: TurnEntry, nameOf: (i: PlayerIndex) => string, me?: PlayerIndex): string {
  if (me === e.target) {
    const head = `Tir de ${nameOf(e.by)} renvoyé sur sa grille`;
    return e.reflectIn ? `${head} : ${reflectShotsText(shotEdges(e.action), e.reflectIn)}` : `${head}, résultat en attente`;
  }
  if (me === e.by) return `Tir renvoyé par ${nameOf(e.target)} : seul ${nameOf(e.target)} voit le résultat`;
  return `Tir renvoyé par ${nameOf(e.target)}`;
}

/**
 * Description courte d'un tour « sort ». `selfSpell` = sort secret lancé par moi (connu de
 * moi seul). `nameOf` donne le nom d'un joueur (Relais, Diversion, sort privé masqué).
 */
export function describeSpell(e: TurnEntry, catalog: Catalog | null, selfSpell?: string, nameOf?: (i: PlayerIndex) => string, me?: PlayerIndex): string {
  const a = e.action;
  const r = e.result;
  if (a.kind !== 'spell' || r.kind !== 'spell') return '';
  const cells = (n: number | undefined) => plural(n ?? 0, 'case occupée', 'cases occupées');
  const who = (i: PlayerIndex | undefined) => (i === undefined ? '?' : nameOf ? nameOf(i) : `Joueur ${i + 1}`);
  if (r.countered) {
    // Contre-espionnage de la cible : le lanceur ne sait rien de plus, la cible sait quel sort est tombé dans le piège
    if (me !== undefined && e.target === me) return `${who(e.by)} a lancé ${spellName(r.spell)} sur toi : contré, il n’a rien appris`;
    return `Contré par Contre-espionnage : ton sort n’a rien donné (${spellName(r.spell)})`;
  }
  switch (r.spell) {
    case 'self':
      if (a.opt === 'pass') return 'Passe son tour (plus de munitions)';
      return selfSpell ? `Sort secret : ${spellName(selfSpell)}` : 'Lance un sort secret';
    case 'hidden':
      return `Sort privé sur ${who(e.target)} (détail connu du lanceur et de la cible)`;
    case 'reveal':
      return `Révélation en ${cellLabel({ r: a.r ?? 0, c: a.c ?? 0 })} : ${r.occ ? `occupée (${colorList(r.colors)})` : 'vide'}`;
    case 'radar':
      return `Radar ${a.axis === 'col' ? `colonne ${COL_LABELS[a.index ?? 0]}` : `ligne ${(a.index ?? 0) + 1}`} : ${cells(r.count)}`;
    case 'prisme':
      return `Prisme ${a.axis === 'col' ? `colonne ${COL_LABELS[a.index ?? 0]}` : `ligne ${(a.index ?? 0) + 1}`} : ${colorList(r.colors)}`;
    case 'sonar':
      return `Sonar autour de ${cellLabel({ r: a.r ?? 0, c: a.c ?? 0 })} : ${cells(r.count)} (${colorList(r.colors)})`;
    case 'hint':
      return r.r === undefined || r.c === undefined ? 'Indice : rien à révéler' : `Indice : une case occupée en ${cellLabel({ r: r.r, c: r.c })} (${colorList(r.colors)})`;
    case 'diag':
      return `Diagonale ${a.opt === 'anti' ? '↗' : '↘'} : ${cells(r.count)}`;
    case 'half': {
      const name = { top: 'haut', bottom: 'bas', left: 'gauche', right: 'droite' }[a.opt as 'top'] ?? '';
      return `Moitié ${name} : ${cells(r.count)}`;
    }
    case 'colorscan':
      return `Détecteur ${a.color ? colorName(a.color) : ''} : ${plural(r.count ?? 0, 'case', 'cases')}`;
    case 'double':
    case 'salve':
    case 'rafale': {
      if (r.reflected) return `${spellName(r.spell)} : ${reflectText(e, who, me).replace(/^T/, 't')}`;
      const shots = (r.shots ?? []).map((s, i) => `${edgeLabel(a.edges?.[i] ?? s.exit)} → ${edgeLabel(s.exit)} (${[s.colors.length ? s.colors.map(colorName).join(', ') : s.ghosts ? '' : 'rien', ghostNote(s.ghosts)].filter(Boolean).join(', ')})`);
      return `${spellName(r.spell)} : ${shots.join(' · ')}`;
    }
    case 'loupe': {
      const cs = (r.cells ?? []).map((x) => `${cellLabel(x)} ${x.color ? colorName(x.color) : 'vide'}`);
      return `Loupe : ${cs.join(' · ')}`;
    }
    case 'histo': {
      const names = a.opt === 'col' ? COL_LABELS : Array.from({ length: (r.counts ?? []).length }, (_, i) => String(i + 1));
      return `Histogramme ${a.opt === 'col' ? 'des colonnes' : 'des lignes'} : ${(r.counts ?? []).map((n, i) => `${names[i]}=${n}`).join(' ')}`;
    }
    case 'ring':
      return `Périmètre : ${cells(r.count)}`;
    case 'center':
      return `Centre : ${cells(r.count)}`;
    case 'spy':
      return `Espion : ${plural(r.count ?? 0, 'sort', 'sorts')} en réserve`;
    case 'snitch': {
      const you = me !== undefined && e.target === me;
      const name = you ? 'tu' : who(e.target);
      if (!r.last) return `Mouchard : ${you ? 'tu n’as' : `${name} n’a`} lancé aucun sort secret`;
      const ago = plural(e.n - r.last.n, 'tour', 'tours');
      const has = you ? 'tu as' : `${name} a`;
      if (r.last.spell === 'unknown') return `Mouchard : ${has} lancé un sort secret au tour n°${r.last.n + 1} (il y a ${ago}), sans qu’on sache lequel`;
      return `Mouchard : ${has} lancé ${spellName(r.last.spell)} au tour n°${r.last.n + 1} (il y a ${ago})`;
    }
    case 'sabotage':
      return r.got ? `Sabotage : ${spellName(r.got)} détruit` : 'Sabotage : réserve vide';
    case 'addpiece': {
      if (!r.piece) return 'Renfort : refusé';
      const shape = catalog?.shapes[r.piece.shape]?.name ?? r.piece.shape;
      return `Renfort : une pièce de plus (${shape} ${colorName(r.piece.color)})`;
    }
    case 'shuffle':
      return a.count ? `Tempête : ${plural(a.count, 'pièce déplacée', 'pièces déplacées')} en secret` : 'Tempête : des pièces ont été déplacées en secret';
    case 'revive': {
      const shape = catalog?.shapes[a.shape ?? '']?.name ?? a.shape ?? 'pièce';
      return `Résurrection : ${shape} ${a.color ? colorName(a.color) : ''} (coulée en ${(a.cells ?? []).map(cellLabel).join(', ')}) revient en jeu à un emplacement secret`;
    }
    case 'steal':
      return r.got ? `Vol de sort : ${spellName(r.got)} volé` : 'Vol de sort : réserve vide';
    case 'silence':
      return 'Silence : pas de sort au prochain tour';
    case 'freeze':
      return `Gel : rejoue tout de suite, ${who(e.target)} saute son prochain tour`;
    case 'front':
      return 'Tir de face armé : il tire juste après, le tir s’arrêtera sur la première pièce';
    case 'skip':
      return 'Saut : le joueur suivant saute son tour';
    case 'doubleskip':
      return 'Double saut : les deux joueurs suivants sautent leur tour';
    case 'reverse':
      return 'Inversion : le sens des tours est inversé';
    case 'relay':
      return `Relais : ${who(a.who)} joue juste après`;
    case 'divert':
      return `Diversion : le joueur suivant doit viser ${who(a.who)}`;
    case 'silenceall':
      return 'Silence général : aucun adversaire ne peut lancer de sort à son prochain tour';
    case 'insurance':
      return me !== undefined && e.by === me ? 'Assurance : ta prochaine déclaration fausse ne te coûtera pas ton tour' : `${who(e.by)} a pris une Assurance : sa prochaine déclaration fausse ne lui coûtera pas son tour`;
    default:
      return spellName(r.spell);
  }
}
