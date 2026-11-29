/** Habillage visuel des sorts : résultat sur la grille, effets actifs, petites démonstrations. */

import { COLORS } from '../config/pieces';
import {
  DEFAULT_GRID_SIZE,
  centerCells,
  diagCells,
  frontCell,
  halfCells,
  ringCells,
  spellDef,
  zoneCells,
  type Cell,
  type Edge,
} from '../engine';
import type { PlayerSession, TurnEntry } from '../game/session';
import type { Overlay } from './boardView';
import { pieceColorCss } from './themes';
import { spellName } from './spellText';

/** Aplat d'une couleur de pièce (variable du thème, couleur d'origine en secours). */
const hex = (c: string | undefined | null) => (c && COLORS[c] ? pieceColorCss(c, COLORS[c].hex) : undefined);
const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
const middle = <T,>(a: T[]): T => a[Math.floor(a.length / 2)];
/** Case du carré (liste ligne par ligne) juste en haut à gauche de son centre : (1, 1) d'un 4 × 4, (0, 0) d'un 2 × 2. */
const squareMiddle = <T,>(a: T[]): T => {
  const span = Math.round(Math.sqrt(a.length));
  const m = Math.floor((span - 1) / 2);
  return a[m * span + m];
};

function withText(cells: Cell[], at: Cell | undefined, text: string): { r: number; c: number; text?: string }[] {
  return cells.map((c) => (at && c.r === at.r && c.c === at.c ? { ...c, text } : c));
}

const edgeBand = (e: Edge): Overlay => ({ kind: 'band', axis: e.side === 'top' || e.side === 'bottom' ? 'col' : 'row', index: e.index });

/** Ce qu'un sort lancé montre sur la grille (la même image pour le lanceur et pour la cible). `size` : côté de la grille de la partie. */
export function spellOverlays(e: TurnEntry, size: number, selfSpell?: string): Overlay[] {
  const a = e.action;
  const r = e.result;
  if (a.kind !== 'spell' || r.kind !== 'spell' || r.countered) return [];
  const count = r.count ?? 0;
  const at = { r: a.r ?? 0, c: a.c ?? 0 };
  switch (r.spell) {
    case 'reveal':
      return [r.occ ? { kind: 'cells', tone: 'found', cells: [{ ...at, fill: hex(r.colors?.[0]) }] } : { kind: 'cells', tone: 'empty', cells: [at] }];
    case 'loupe': {
      const cells = r.cells ?? [];
      return [
        { kind: 'cells', tone: 'found', cells: cells.filter((x) => x.color).map((x) => ({ r: x.r, c: x.c, fill: hex(x.color) })) },
        { kind: 'cells', tone: 'empty', cells: cells.filter((x) => !x.color) },
      ];
    }
    case 'radar':
      return [{ kind: 'band', axis: a.axis === 'col' ? 'col' : 'row', index: a.index ?? 0, text: String(count) }];
    case 'prisme':
      return [{ kind: 'band', axis: a.axis === 'col' ? 'col' : 'row', index: a.index ?? 0, text: (r.colors ?? []).map((c) => COLORS[c]?.letter ?? '?').join(' ') || '–' }];
    case 'histo':
      return [{ kind: 'bars', axis: a.opt === 'col' ? 'col' : 'row', counts: r.counts ?? [] }];
    case 'sonar': {
      const z = zoneCells(at.r, at.c, size);
      return [{ kind: 'cells', tone: 'zone', cells: withText(z, at, String(count)) }];
    }
    case 'hint':
      return r.r === undefined || r.c === undefined ? [] : [{ kind: 'cells', tone: 'found', cells: [{ r: r.r, c: r.c, fill: hex(r.colors?.[0]) }] }];
    case 'diag': {
      const d = diagCells(a.opt === 'anti' ? 'anti' : 'main', size);
      return [{ kind: 'cells', tone: 'zone', cells: withText(d, middle(d), String(count)) }];
    }
    case 'half': {
      const hc = halfCells((a.opt as 'top') ?? 'top', size);
      return [{ kind: 'cells', tone: 'zone', cells: withText(hc, middle(hc), String(count)) }];
    }
    case 'ring':
      return [{ kind: 'cells', tone: 'zone', cells: ringCells(size) }, { kind: 'caption', text: plural(count, 'case occupée', 'cases occupées') }];
    case 'center': {
      const cc = centerCells(size);
      return [{ kind: 'cells', tone: 'zone', cells: withText(cc, squareMiddle(cc), String(count)) }];
    }
    case 'colorscan':
      return [{ kind: 'caption', text: `${plural(count, 'case', 'cases')} ${(COLORS[a.color ?? '']?.name ?? '').toLowerCase()}` }];
    case 'double':
    case 'salve':
    case 'rafale':
      return (a.edges ?? []).map(edgeBand);
    case 'shuffle':
      return [{ kind: 'glyph', text: '⇄' }, { kind: 'caption', text: a.count ? `${plural(a.count, 'pièce déplacée', 'pièces déplacées')}, carnet conservé` : 'Pièces déplacées, carnet conservé' }];
    case 'revive':
      return [{ kind: 'cells', tone: 'empty', cells: (a.cells ?? []).map((x) => ({ r: x.r, c: x.c })) }, { kind: 'caption', text: 'Ressuscitée ailleurs, en secret' }];
    case 'spy':
      return [{ kind: 'caption', text: `${plural(count, 'sort', 'sorts')} en réserve` }];
    case 'snitch':
      return [{ kind: 'caption', text: r.last ? `${spellName(r.last.spell)}, tour n°${r.last.n + 1} (il y a ${plural(e.n - r.last.n, 'tour', 'tours')})` : 'Aucun sort secret lancé' }];
    case 'steal':
      return [{ kind: 'caption', text: r.got ? `Volé : ${spellName(r.got)}` : 'Réserve vide' }];
    case 'sabotage':
      return [{ kind: 'caption', text: r.got ? `Détruit : ${spellName(r.got)}` : 'Réserve vide' }];
    case 'silence':
      return [{ kind: 'caption', text: 'Silence' }];
    case 'freeze':
      return [{ kind: 'glyph', text: '❄' }, { kind: 'caption', text: 'Gel : la cible saute un tour' }];
    case 'front':
      return [{ kind: 'glyph', text: '⇥' }, { kind: 'caption', text: 'Tir de face armé' }];
    case 'addpiece':
      return [{ kind: 'caption', text: r.piece ? 'Une pièce de plus' : 'Renfort refusé' }];
    case 'self':
      return [{ kind: 'caption', text: selfSpell ? spellName(selfSpell) : 'Sort secret' }];
    case 'hidden':
      return [{ kind: 'glyph', text: '?' }, { kind: 'caption', text: 'Sort privé' }];
    case 'skip':
      return [{ kind: 'glyph', text: '↷' }, { kind: 'caption', text: 'Le suivant saute son tour' }];
    case 'doubleskip':
      return [{ kind: 'glyph', text: '↷↷' }, { kind: 'caption', text: 'Les deux suivants sautent' }];
    case 'reverse':
      return [{ kind: 'glyph', text: '⟲' }, { kind: 'caption', text: 'Sens des tours inversé' }];
    case 'relay':
      return [{ kind: 'glyph', text: '➜' }, { kind: 'caption', text: 'Relais' }];
    case 'divert':
      return [{ kind: 'glyph', text: '◎' }, { kind: 'caption', text: 'Diversion' }];
    case 'silenceall':
      return [{ kind: 'glyph', text: 'Zz' }, { kind: 'caption', text: 'Silence général' }];
    case 'insurance':
      return [{ kind: 'glyph', text: '☂' }, { kind: 'caption', text: 'Assurance prise' }];
    case 'mirrors':
      return [{ kind: 'band', axis: a.axis === 'col' ? 'col' : 'row', index: a.index ?? 0, text: `${count} ◩` }];
    case 'bounce':
      return a.edge ? [edgeBand(a.edge), { kind: 'caption', text: count ? plural(count, 'rebond', 'rebonds') : 'Aucun rebond' }] : [];
    case 'pierce': {
      if (r.reflected) return [];
      const colors = r.shots?.[0]?.colors ?? [];
      const edge = a.edges?.[0];
      return edge ? [{ ...edgeBand(edge), text: colors.map((c) => COLORS[c]?.letter ?? '?').join(' ') || '–' } as Overlay] : [];
    }
    case 'range': {
      if (r.reflected) return [];
      const len = r.shots?.[0]?.len;
      return [...(a.edges ?? []).map(edgeBand), ...(len !== undefined ? [{ kind: 'caption' as const, text: `Trajet de ${plural(len, 'case', 'cases')}` }] : [])];
    }
    case 'echo':
      return [{ kind: 'glyph', text: '↺' }, { kind: 'caption', text: 'Écho : dernier sort récupéré' }];
    default:
      return [];
  }
}

/** Ce qu'un Tir de face montre sur la grille : la case où il s'est arrêté, ou la ligne vide. */
export function shotOverlays(e: TurnEntry, size: number): Overlay[] {
  const a = e.action;
  const r = e.result;
  if (a.kind !== 'shot' || r.kind !== 'shot' || r.front === undefined) return [];
  if (!r.front) return [{ kind: 'band', axis: a.edge.side === 'top' || a.edge.side === 'bottom' ? 'col' : 'row', index: a.edge.index, text: 'rien' }];
  const cell = frontCell(a.edge, r.front.dist, size);
  return [{ kind: 'cells', tone: 'found', cells: [{ ...cell, fill: hex(r.front.color) }] }, { kind: 'caption', text: `Arrêté à ${plural(r.front.dist, 'case', 'cases')}` }];
}

/** Effets de sorts qui attendent mon prochain tir reçu (ou mon prochain tour). */
export function activeEffects(session: PlayerSession): string[] {
  const { fx, silenced } = session.state;
  const out: string[] = [];
  // Brouillard : Brume, Leurre et Camouflage disparaissent à la réception d'un coup, leur retrait en trahirait un
  const fog = session.gameMode === 'fog';
  if (fx.fog && !fog) out.push('Brume : le prochain tir traversera ta grille comme si elle était vide');
  if (fx.decoy && !fog) out.push('Leurre : le prochain tir annoncera une fausse couleur');
  if (fx.camouflage && !fog) out.push('Camouflage : la prochaine déclaration sera refusée');
  if (fx.warp && !fog) out.push('Miroir truqué : le prochain tir reçu qui touche une couleur annoncera une fausse sortie');
  if (fx.counterspy) out.push('Contre-espionnage : le prochain sort lancé sur toi ne donnera rien'); // visible même en Brouillard : quand il sert, tu en es averti de toute façon
  if (silenced) out.push('Silence : pas de sort à ton prochain tour');
  if (session.insuranceArmed) out.push('Assurance : ta prochaine déclaration fausse ne te coûtera pas ton tour');
  if (session.frontArmed) out.push('Tir de face armé : ton prochain tir s’arrête sur la première pièce (perdu si tu lances un autre sort ou déclares)');
  // Brouillard : pas de puce, sa disparition trahirait un tir reçu
  if (fx.reflect) out.push('Renvoi : le prochain tir reçu sera renvoyé sur la grille du tireur');
  return out;
}

// ---------- démonstrations (cartes de la liste des sorts) ----------
// Schémas dessinés sur une grille d'exemple de 10 × 10 (createBoard sans jeu : 10 par défaut).

const DEMO = DEFAULT_GRID_SIZE;
const found = (r: number, c: number, fill: string) => ({ r, c, fill });

export function demoOverlays(id: string): Overlay[] {
  const zone = (cells: Cell[], at?: Cell, text?: string): Overlay => ({ kind: 'cells', tone: 'zone', cells: at && text ? withText(cells, at, text) : cells });
  switch (id) {
    case 'reveal':
      return [{ kind: 'cells', tone: 'found', cells: [found(3, 4, '#d9a441')] }, { kind: 'cells', tone: 'empty', cells: [{ r: 6, c: 2 }] }];
    case 'loupe':
      return [{ kind: 'cells', tone: 'found', cells: [found(3, 3, '#4f8fd9'), found(4, 4, '#4f8fd9')] }, { kind: 'cells', tone: 'empty', cells: [{ r: 3, c: 4 }, { r: 4, c: 3 }] }];
    case 'radar':
      return [{ kind: 'band', axis: 'row', index: 4, text: '3' }];
    case 'prisme':
      return [{ kind: 'band', axis: 'col', index: 5, text: 'R B' }];
    case 'histo':
      return [{ kind: 'bars', axis: 'row', counts: [1, 3, 0, 2, 4, 1, 0, 2, 3, 1] }];
    case 'sonar':
      return [zone(zoneCells(4, 4, DEMO), { r: 4, c: 4 }, '4')];
    case 'hint':
      return [{ kind: 'cells', tone: 'found', cells: [found(6, 2, '#d94f4f')] }];
    case 'diag': {
      const d = diagCells('main', DEMO);
      return [zone(d, d[5], '3')];
    }
    case 'half': {
      const hc = halfCells('left', DEMO);
      return [zone(hc, hc[22], '9')];
    }
    case 'ring':
      return [zone(ringCells(DEMO))];
    case 'center': {
      const cc = centerCells(DEMO);
      return [zone(cc, cc[5], '5')];
    }
    case 'colorscan':
      return [{ kind: 'caption', text: '5 cases bleues' }];
    case 'double':
      return [{ kind: 'band', axis: 'col', index: 2 }, { kind: 'band', axis: 'row', index: 6 }];
    case 'salve':
      return [3, 4, 5].map((i) => ({ kind: 'band' as const, axis: 'col' as const, index: i }));
    case 'rafale':
      return [2, 3, 4, 5, 6].map((i) => ({ kind: 'band' as const, axis: 'row' as const, index: i }));
    case 'spy':
      return [{ kind: 'caption', text: '3 sorts' }];
    case 'snitch':
      return [{ kind: 'caption', text: 'Brume, tour n°4' }];
    case 'steal':
      return [{ kind: 'glyph', text: '⇠' }];
    case 'sabotage':
      return [{ kind: 'glyph', text: '✂' }];
    case 'silence':
      return [{ kind: 'glyph', text: 'Zz' }];
    case 'freeze':
      return [{ kind: 'glyph', text: '❄' }, { kind: 'caption', text: 'la cible saute un tour' }];
    case 'front':
      return [{ kind: 'band', axis: 'col', index: 3 }, { kind: 'cells', tone: 'found', cells: [found(4, 3, '#d94f4f')] }, { kind: 'caption', text: 's’arrête à 5 cases' }];
    case 'addpiece':
      return [{ kind: 'cells', tone: 'found', cells: [found(4, 4, '#6aa86a'), found(4, 5, '#6aa86a'), found(5, 4, '#6aa86a')] }, { kind: 'glyph', text: '+' }];
    case 'shuffle':
      return [{ kind: 'glyph', text: '⇄' }];
    case 'relocate':
      return [{ kind: 'cells', tone: 'found', cells: [found(2, 2, '#d9a441')] }, { kind: 'cells', tone: 'empty', cells: [{ r: 7, c: 7 }] }, { kind: 'glyph', text: '⇢' }];
    case 'pivot':
      return [{ kind: 'cells', tone: 'found', cells: [found(4, 4, '#4f8fd9'), found(4, 5, '#4f8fd9'), found(5, 4, '#4f8fd9')] }, { kind: 'glyph', text: '⟳' }];
    case 'revive':
      return [{ kind: 'cells', tone: 'found', cells: [found(4, 4, '#d94f4f'), found(4, 5, '#d94f4f')] }, { kind: 'glyph', text: '↺' }];
    case 'fog':
      return [{ kind: 'glyph', text: '≈' }];
    case 'decoy':
      return [{ kind: 'glyph', text: '?' }];
    case 'camouflage':
      return [{ kind: 'glyph', text: '✕' }];
    case 'draw':
      return [{ kind: 'glyph', text: '+2' }];
    case 'counterspy':
      return [{ kind: 'glyph', text: '⛨' }];
    case 'skip':
      return [{ kind: 'glyph', text: '↷' }, { kind: 'caption', text: '1 joueur saute' }];
    case 'doubleskip':
      return [{ kind: 'glyph', text: '↷↷' }, { kind: 'caption', text: '2 joueurs sautent' }];
    case 'reverse':
      return [{ kind: 'glyph', text: '⟲' }];
    case 'relay':
      return [{ kind: 'glyph', text: '➜' }, { kind: 'caption', text: 'à toi, puis lui' }];
    case 'divert':
      return [{ kind: 'glyph', text: '◎' }, { kind: 'caption', text: 'cible imposée' }];
    case 'silenceall':
      return [{ kind: 'glyph', text: 'Zz' }, { kind: 'caption', text: 'tous les adversaires' }];
    case 'insurance':
      return [{ kind: 'glyph', text: '☂' }, { kind: 'caption', text: 'une erreur offerte' }];
    case 'reflect':
      return [{ kind: 'glyph', text: '↩' }, { kind: 'caption', text: 'retour au tireur' }];
    case 'mirrors':
      return [{ kind: 'band', axis: 'row', index: 4, text: '2 ◩' }];
    case 'bounce':
      return [{ kind: 'band', axis: 'col', index: 6 }, { kind: 'caption', text: '3 rebonds' }];
    case 'pierce':
      return [{ kind: 'band', axis: 'row', index: 3, text: 'R B J' }, { kind: 'glyph', text: '⟶' }];
    case 'range':
      return [{ kind: 'band', axis: 'col', index: 2 }, { kind: 'caption', text: 'trajet de 12 cases' }];
    case 'warp':
      return [{ kind: 'glyph', text: '⤳' }, { kind: 'caption', text: 'fausse sortie' }];
    case 'echo':
      return [{ kind: 'glyph', text: '↺' }, { kind: 'caption', text: 'ton dernier sort revient' }];
    default:
      return spellDef(id) ? [] : [];
  }
}
