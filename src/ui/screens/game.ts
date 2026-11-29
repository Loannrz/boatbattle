/**
 * Écrans de partie : salon, acceptation du jeu, placement, attente, jeu (onglets), fin.
 * À 3 ou 4 joueurs, les onglets Tirer et Carnet montrent une grille par adversaire ;
 * toucher une grille l'agrandit (c'est là qu'on choisit sa cible).
 */

import { COLORS } from '../../config/pieces';
import { RULES } from '../../config/rules';
import { TEAMS, raceTargetFor, sunkBy, teamOf } from '../../engine';
import {
  cellKey,
  cellLabel,
  claimPieces,
  claimPosition,
  edgeLabel,
  frontCell,
  pieceDef,
  placementParts,
  sameEdge,
  setStats,
  validatePlacement,
  type Catalog,
  type Claim,
  type Edge,
  type Part,
  type PieceDef,
  type Side,
} from '../../engine';
import type { GuessShape, NoteMark, PlayerSession, ShieldInfo, TurnEntry } from '../../game/session';
import { myShotHistory } from '../historyFilter';
import type { PlayerIndex } from '../../game/protocol';
import { isReflected } from '../../game/protocol';
import { createBoard, describePieces, edgeAt, type BoardPiece, type EdgeShade, type SinkFx } from '../boardView';
import { applyDrag, attachMarkDrag, inGrid } from '../markDrag';
import { confirmBox, h, icon, modal, toast } from '../dom';
import { ICONS, icon3d } from '../icons';
import { pieceColorCss } from '../themes';
import { allSets, isBuiltinSet, setErrors } from '../library';
import { createPieceEditor, pieceName } from '../pieceEditor';
import { gridSizeLabel, gridSizeSentence, setDetails, setSummary } from './settings';
import { spellsTab } from './spells';
import { sandboxTab } from './sandbox';
import { modeBar, modeCard, shownTurns, teamTag } from '../modeView';
import { describeSpell, frontResultText, ghostNote, reflectText, shotEdges } from '../spellText';
import { activeEffects, shotOverlays, spellOverlays } from '../spellVisual';
import { clockBadge, timeoutNote } from '../turnClockView';
import { turnLimitLabel } from '../../game/turnClock';
import { playerColor, type App, type GameCtx } from '../app';
import { emoteButton } from '../emotes';
import { fx } from '../fx';
import { playOverFx, playTurnFx } from '../fxRun';
import { RevealTracker, SHOCK_MS, SINK_MS, claimFxOn, claimKey, revealLabel, sinkLabel } from '../reveal';
import '../reveal.css';
import '../versus.css';
import { avatarSvg } from '../avatarSvg';
import type { PublicProfile } from '../../game/profile';
import { dockedLegendItems, handicapBar, handicapNotice, handicapRematchButton } from '../handicapView';

// ---------- textes ----------

export function claimRuleText(armored = false): string {
  const base = RULES.correctClaimPassesTurn
    ? 'Si c’est juste, la pièce est coulée et c’est ensuite au tour du joueur suivant. Si c’est faux, tu perds ton tour.'
    : 'Si c’est juste, la pièce est coulée et tu rejoues. Si c’est faux, tu perds ton tour.';
  return armored ? `${base} Une pièce blindée doit être déclarée juste deux fois : la première brise son bouclier.` : base;
}

function claimText(c: Claim, catalog: Catalog | null): string {
  const shape = catalog?.shapes[c.shape]?.name ?? c.shape;
  return `${shape} ${(COLORS[c.color]?.name ?? c.color).toLowerCase()} en ${c.cells.map(cellLabel).join(', ')}`;
}

function colorChips(colors: string[], ghosts?: number): HTMLElement {
  const ghost = ghosts ? h('span', { class: 'chip chip-phantom' }, h('span', { class: 'chip-dot chip-dot-phantom' }, '?'), ghostNote(ghosts)) : null;
  if (colors.length === 0 && !ghost) return h('span', { class: 'muted' }, 'rien touché');
  return h(
    'span',
    { class: 'chips' },
    ...colors.map((c) => {
      const col = COLORS[c];
      return h('span', { class: 'chip' }, h('span', { class: 'chip-dot', style: { background: pieceColorCss(c, col?.hex) } }, col?.letter ?? '?'), col?.name ?? c);
    }),
    ghost,
  );
}

/** Mini-avatars des pastilles : un dessin par profil reçu (objet), refait seulement si le profil change. */
const miniAvatars = new WeakMap<PublicProfile, string>();
const MINI_UID = 'MINIUIDX';
let miniSeq = 0;
/** Le SVG est mis en cache, mais chaque pastille reçoit ses propres ids (clipPath, dégradés) : jamais deux fois le même id dans la page. */
const miniAvatar = (p: PublicProfile): string => {
  let svg = miniAvatars.get(p);
  if (svg === undefined) {
    svg = avatarSvg(p.avatar, { label: null, uid: MINI_UID });
    miniAvatars.set(p, svg);
  }
  return svg.split(MINI_UID).join(`m${(miniSeq++).toString(36)}`);
};

/** Pastille d'un joueur : mini-avatar (profil reçu) ou initiale, sur sa couleur (barrée s'il est éliminé). */
export function playerChip(session: PlayerSession, i: PlayerIndex, opts: { name?: boolean; small?: boolean } = {}): HTMLElement {
  const name = session.nameOf(i);
  const me = i === session.state.me;
  const dead = !session.isAlive(i);
  const off = !session.isOnline(i);
  const prof = session.profileOf(i);
  const team = session.gameMode === 'teams' ? teamOf(i) : null; // Équipes : anneau de la couleur de l'équipe
  const cls = ['pchip', me ? 'is-me' : '', dead ? 'is-dead' : '', off ? 'is-off' : '', opts.small ? 'small' : '', team === null ? '' : `team-${team}`].filter(Boolean).join(' ');
  const teamText = team === null ? '' : ` · ${TEAMS[team].name}`;
  return h(
    'span',
    {
      class: cls,
      title: `${name}${me ? ' (toi)' : ''}${teamText}${dead ? ' · éliminé' : ''}${off ? ' · hors ligne' : ''}`,
      // Sans le nom écrit à côté, la pastille garde un texte accessible.
      ...(opts.name === false ? { role: 'img', 'aria-label': `${name}${me ? ' (toi)' : ''}${team === null ? '' : `, ${TEAMS[team].name}`}${dead ? ', éliminé' : ''}${off ? ', hors ligne' : ''}` } : {}),
    },
    prof
      ? h('span', { class: 'pchip-dot has-av', style: { background: playerColor(i) }, html: miniAvatar(prof) })
      : h('span', { class: 'pchip-dot', style: { background: playerColor(i) } }, (name.trim()[0] ?? '?').toUpperCase()),
    opts.name === false ? null : h('span', { class: 'pchip-name' }, me ? 'Toi' : name),
  );
}

export function turnSummary(e: TurnEntry, catalog: Catalog | null, session: PlayerSession): HTMLElement {
  if (e.action.kind === 'pass') {
    if (session.state.sandbox) return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-muted' }, 'Passe'), ' ', `${session.nameOf(e.by)} passe son tour (mode test)`);
    return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-bad' }, 'Temps écoulé'), ' ', `${session.nameOf(e.by)} a pris trop de temps`);
  }
  if (isReflected(e.result)) return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-spell' }, 'Renvoi'), ' ', reflectText(e, (i) => session.nameOf(i), session.state.me));
  if (e.action.kind === 'spell') {
    const self = e.by === session.state.me ? session.state.selfLog[String(e.n)] : undefined;
    return h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-spell' }, 'Sort'), ' ', describeSpell(e, catalog, self, (i) => session.nameOf(i), session.state.me));
  }
  if (e.action.kind === 'shot' && e.result.kind === 'shot' && e.result.front !== undefined) {
    // Tir de face : seulement la couleur et la distance (jamais le type de pièce ni la sortie)
    const f = e.result.front;
    const col = f ? COLORS[f.color] : null;
    return h(
      'span',
      { class: 'turn-desc' },
      h('span', { class: 'tag tag-spell' }, 'Tir de face'),
      ' ',
      h('strong', null, edgeLabel(e.action.edge)),
      ' · ',
      f
        ? h('span', { class: 'chips' }, h('span', { class: 'chip' }, h('span', { class: 'chip-dot', style: { background: pieceColorCss(f.color, col?.hex) } }, col?.letter ?? '?'), `${col?.name ?? f.color} à ${f.dist} case${f.dist > 1 ? 's' : ''}`), e.result.ghosts ? h('span', { class: 'chip chip-phantom' }, h('span', { class: 'chip-dot chip-dot-phantom' }, '?'), ghostNote(e.result.ghosts)) : null)
        : h('span', { class: 'muted' }, frontResultText(null, e.result.ghosts)),
    );
  }
  if (e.action.kind === 'shot' && e.result.kind === 'shot' && !e.result.reflected) {
    const same = sameEdge(e.action.edge, e.result.exit);
    const warp = e.target === session.state.me ? e.secret?.warp : undefined; // Miroir truqué : moi seul connais la vraie sortie
    return h(
      'span',
      { class: 'turn-desc' },
      h('strong', null, edgeLabel(e.action.edge)),
      ' → ',
      same ? h('span', null, 'revient au départ') : h('span', null, 'ressort en ', h('strong', null, edgeLabel(e.result.exit))),
      ' · ',
      colorChips(e.result.colors, e.result.ghosts),
      warp ? h('span', { class: 'tag tag-spell' }, `Miroir truqué : vraie sortie ${edgeLabel(warp.exit)}`) : null,
    );
  }
  if (e.action.kind === 'claim' && e.result.kind === 'claim') {
    return h(
      'span',
      { class: 'turn-desc' },
      'Déclare ',
      h('strong', null, claimText(e.action.claim, catalog)),
      ' · ',
      e.result.ok
        ? e.result.shield
          ? h('span', { class: 'tag tag-ok' }, 'Bouclier touché')
          : h('span', { class: 'tag tag-ok' }, e.result.admiral ? 'amiral coulé, éliminé !' : e.result.eliminated ? 'coulée, éliminé !' : 'coulée')
        : h('span', { class: 'tag tag-bad' }, 'ratée'),
    );
  }
  return h('span', null, '?');
}

/** « Qui → qui » d'un tour (à deux : Toi / nom). */
function turnWho(e: TurnEntry, session: PlayerSession): HTMLElement {
  if (session.playerCount === 2) return h('span', { class: 'who' }, e.by === session.state.me ? 'Toi' : session.nameOf(e.by));
  return h('span', { class: 'who who-multi' }, playerChip(session, e.by, { name: false }), e.target !== e.by ? h('span', { class: 'arrow', 'aria-label': 'vise' }, '→') : null, e.target !== e.by ? playerChip(session, e.target, { name: false }) : null);
}

function historyList(entries: TurnEntry[], session: PlayerSession, catalog: Catalog | null): HTMLElement {
  const st = session.state;
  return h(
    'ol',
    { class: 'history-list' },
    ...shownTurns(session, entries).map(({ e, level }) => {
      // Brouillard : seule l'élimination des autres est annoncée, sans détail
      if (level === 'elim') return h('li', { class: 'theirs' }, h('span', { class: 'turn-desc' }, h('span', { class: 'tag tag-bad' }, 'Élimination'), e.target === st.me ? ' Tu es éliminé' : ` ${session.nameOf(e.target)} est éliminé`));
      return h('li', { class: e.by === st.me ? 'mine' : e.target === st.me ? 'theirs at-me' : 'theirs' }, turnWho(e, session), turnSummary(e, catalog, session));
    }),
  );
}

/** Retrouve la position (case de départ et rotation) d'une pièce du jeu qui correspond à une déclaration, dans l'orientation déclarée. */
function placeClaim(c: Claim, def: PieceDef, catalog: Catalog): BoardPiece | null {
  const shape = catalog.shapes[def.shape];
  const pos = shape ? claimPosition(c, shape) : null;
  return pos ? { pieceId: def.id, ...pos, style: 'normal' } : null;
}

/**
 * Retrouve, pour chaque pièce coulée, une pièce du jeu et sa position. `guesses` (formes supposées du
 * carnet) : entre pièces identiques, la coulée est celle qu'on a déclarée, les autres formes ne bougent pas.
 */
export function sunkAsPlacements(claims: Claim[], catalog: Catalog, guesses: readonly GuessShape[] = []): { placements: BoardPiece[]; ids: Set<string> } {
  const ids = new Set<string>();
  const placements: BoardPiece[] = [];
  claimPieces(claims, catalog, guesses).forEach((def, i) => {
    const found = def ? placeClaim(claims[i], def, catalog) : null;
    if (def && found) {
      ids.add(def.id);
      placements.push(found);
    }
  });
  return { placements, ids };
}

/**
 * Pièces blindées dont le bouclier est brisé : dessinées fissurées là où elles ont été déclarées
 * (sauf si leur position n'est plus sûre après une Tempête : on garde alors seulement `ids`).
 * `taken` = pièces déjà coulées, à ne pas reprendre.
 */
export function shieldAsPlacements(infos: ShieldInfo[], catalog: Catalog, taken: ReadonlySet<string>, guesses: readonly GuessShape[] = []): { placements: BoardPiece[]; ids: Set<string> } {
  const ids = new Set<string>();
  const placements: BoardPiece[] = [];
  claimPieces(infos.map((x) => x.claim), catalog, guesses, (p) => p.armored === true && !taken.has(p.id)).forEach((def, i) => {
    if (!def) return;
    ids.add(def.id);
    const found = infos[i].stale ? null : placeClaim(infos[i].claim, def, catalog);
    if (found) placements.push({ ...found, cracked: true });
  });
  return { placements, ids };
}

// ---------- pièces découvertes : petite animation d'apparition ----------

const revealTrackers = new WeakMap<PlayerSession, RevealTracker>();

/** Numéro de tour de chaque déclaration juste : les `Claim` de `visibleSunkClaimsOf` sont les mêmes objets que ceux du journal. */
function claimKeys(session: PlayerSession, claims: readonly Claim[]): (string | undefined)[] {
  const turnOf = new Map<Claim, number>();
  for (const e of session.state.log) if (e.action.kind === 'claim') turnOf.set(e.action.claim, e.n);
  return claims.map((c) => {
    const n = turnOf.get(c);
    return n === undefined ? undefined : claimKey(session.state.gameId, n);
  });
}

/** Note les déclarations justes visibles sur toutes les grilles adverses (à chaque rendu de la partie). Le premier appel ne rejoue rien. */
function syncReveals(session: PlayerSession): void {
  let tracker = revealTrackers.get(session);
  if (!tracker) revealTrackers.set(session, (tracker = new RevealTracker()));
  const keys = session.opponents.flatMap((o) => claimKeys(session, session.visibleSunkClaimsOf(o)));
  // déclarations ratées et boucliers touchés : même suivi (rien n'est rejoué au premier rendu)
  for (const o of session.opponents) keys.push(...claimFxEntries(session, o).map((f) => f.key));
  tracker.sync(keys.filter((k): k is string => k !== undefined), performance.now());
}

/**
 * Déclarations ratées et boucliers touchés sur la grille de `owner`, telles que je peux les voir.
 * Standard : celles de tout le monde (journal public). Brouillard : seulement les miennes (voir claimFxOn).
 * Un Camouflage arrive ici comme une déclaration ratée : même animation, rien de révélé.
 */
function claimFxEntries(session: PlayerSession, owner: PlayerIndex) {
  return claimFxOn<Claim>(session.state.log, session.state.gameId, owner, session.state.me, session.gameMode === 'fog');
}

/** Déclarations ratées en cours d'animation sur la grille de `owner` (la forme coule). */
function sinksFor(session: PlayerSession, owner: PlayerIndex, label: boolean): SinkFx[] {
  if (!fx('claim-fail')) return [];
  const tracker = revealTrackers.get(session);
  if (!tracker) return [];
  const now = performance.now();
  const out: SinkFx[] = [];
  for (const f of claimFxEntries(session, owner)) {
    if (f.kind !== 'sink') continue;
    const elapsed = tracker.elapsed(f.key, now, SINK_MS);
    if (elapsed !== undefined) out.push({ cells: f.claim.cells, color: f.claim.color, elapsed, label: label ? sinkLabel(f.key) : undefined });
  }
  return out;
}

/** Pièces blindées dont le bouclier vient d'être touché : petit choc sur la pièce fissurée. */
function withShocks(session: PlayerSession, owner: PlayerIndex, shield: { placements: BoardPiece[] }, catalog: Catalog): BoardPiece[] {
  if (!fx('reveal')) return shield.placements;
  const tracker = revealTrackers.get(session);
  if (!tracker || !shield.placements.length) return shield.placements;
  const now = performance.now();
  const cellsOf = (cells: readonly { r: number; c: number }[]) => cells.map((c) => `${c.r},${c.c}`).sort().join('|');
  const fresh = new Map<string, number>();
  for (const f of claimFxEntries(session, owner)) {
    const elapsed = f.kind === 'shield' ? tracker.elapsed(f.key, now, SHOCK_MS) : undefined;
    if (elapsed !== undefined) fresh.set(cellsOf(f.claim.cells), elapsed);
  }
  if (!fresh.size) return shield.placements;
  return shield.placements.map((p) => {
    const elapsed = fresh.get(cellsOf(placementParts(p, catalog)));
    return elapsed === undefined ? p : { ...p, shock: { elapsed } };
  });
}

/** Ajoute l'animation aux pièces tout juste découvertes (lecture seule : les positions ne bougent pas). */
function withReveals(session: PlayerSession, claims: Claim[], sunk: { placements: BoardPiece[] }, catalog: Catalog, guesses: readonly GuessShape[], label: boolean): BoardPiece[] {
  const tracker = revealTrackers.get(session);
  if (!tracker || !fx('reveal')) return sunk.placements;
  const now = performance.now();
  const keys = claimKeys(session, claims);
  const keyOf = new Map<string, string>(); // pieceId -> clé de la déclaration qui l'a coulée
  claimPieces(claims, catalog, guesses).forEach((def, i) => {
    const k = keys[i];
    if (def && k) keyOf.set(def.id, k);
  });
  return sunk.placements.map((p) => {
    const key = keyOf.get(p.pieceId);
    const elapsed = key === undefined ? undefined : tracker.elapsed(key, now);
    return elapsed === undefined || key === undefined ? p : { ...p, reveal: { elapsed, label: label ? revealLabel(key) : undefined } };
  });
}

/** Tirs reçus par la grille de `owner` (simples ou multiples), par tour : entrée, sortie, tireur. */
function shotsOn(session: PlayerSession, owner: PlayerIndex, onlyMine: boolean): { by: PlayerIndex; shots: { edge: Edge; exit: Edge; dist?: number }[] }[] {
  const groups: { by: PlayerIndex; shots: { edge: Edge; exit: Edge; dist?: number }[] }[] = [];
  for (const e of session.state.log) {
    // Renvoi : le tir de `owner` renvoyé par mon sort repart sur SA grille ; seul moi connais le résultat (comme un tir à moi)
    if (e.by === owner && e.target === session.state.me && e.reflectIn) {
      const edges = shotEdges(e.action);
      groups.push({ by: session.state.me, shots: e.reflectIn.map((sh, i) => ({ edge: edges[i], exit: sh.exit, dist: sh.front?.dist })).filter((x) => x.edge) });
      continue;
    }
    if (e.target !== owner || e.by === owner) continue;
    if (onlyMine && e.by !== session.state.me) continue;
    if (session.gameMode === 'fog' && e.by !== session.state.me) continue; // Brouillard : seulement mes tirs
    // Miroir truqué : sur MA grille, je vois la vraie sortie (le tireur a lu la fausse)
    const warp = e.target === session.state.me ? e.secret?.warp : undefined;
    const exitOf = (i: number, announced: Edge) => (warp && warp.i === i ? warp.exit : announced);
    if (e.action.kind === 'shot' && e.result.kind === 'shot' && !e.result.reflected) groups.push({ by: e.by, shots: [{ edge: e.action.edge, exit: exitOf(0, e.result.exit), dist: e.result.front?.dist }] });
    else if (e.action.kind === 'spell' && e.result.kind === 'spell' && e.result.shots && e.action.edges) {
      const edges = e.action.edges;
      groups.push({ by: e.by, shots: e.result.shots.map((sh, i) => ({ edge: edges[i], exit: exitOf(i, sh.exit) })).filter((x) => x.edge) });
    }
  }
  return groups;
}

function shotShades(session: PlayerSession, owner: PlayerIndex, onlyMine: boolean): EdgeShade[] {
  const groups = shotsOn(session, owner, onlyMine);
  const out: EdgeShade[] = [];
  const multi = session.playerCount > 2;
  const lastMineIdx = groups.map((g) => g.by).lastIndexOf(session.state.me);
  groups.forEach((g, i) => {
    const last = i === lastMineIdx;
    const color = multi && g.by !== session.state.me ? playerColor(g.by) : undefined;
    for (const { edge, exit, dist } of g.shots) {
      if (dist) {
        // Tir de face qui a touché une pièce : une flèche avec la distance, pas de sortie
        out.push({ edge, kind: last ? 'front-last' : 'front', dist, color });
        continue;
      }
      if (sameEdge(edge, exit)) {
        out.push({ edge, kind: last ? 'both-last' : 'in', color }, ...(last ? [] : [{ edge, kind: 'out' as const, color }]));
        continue;
      }
      out.push({ edge, kind: last ? 'in-last' : 'in', color });
      out.push({ edge: exit, kind: last ? 'out-last' : 'out', color });
    }
  });
  return out;
}

const SIDES: { side: Side; label: string }[] = [
  { side: 'top', label: 'Haut' },
  { side: 'right', label: 'Droite' },
  { side: 'bottom', label: 'Bas' },
  { side: 'left', label: 'Gauche' },
];

/** Bord voisin (au clavier ou avec les flèches), en restant dans une grille de `size` cases. */
function stepEdge(e: Edge | null, delta: number, size: number): Edge {
  if (!e) return { side: 'top', index: 0 };
  return { side: e.side, index: (e.index + delta + size) % size };
}

/** Adversaire agrandi dans Tirer / Carnet (à deux : toujours l'adversaire). */
function focusOf(app: App, session: PlayerSession): PlayerIndex | null {
  if (session.playerCount === 2) return session.opp;
  const t = app.ui.target;
  return t !== null && t !== session.state.me && t < session.playerCount ? t : null;
}

// ---------- barre du haut ----------

export function topBar(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const st = session.state;
  const phase = session.phase;
  let status: string;
  if (phase === 'lobby') status = 'Salon';
  else if (phase === 'review') status = 'Jeu de pièces';
  else if (phase === 'setup') status = 'Placement';
  else if (phase === 'waiting') status = 'En attente';
  else if (phase === 'over') status = 'Partie terminée';
  else if (st.pending) status = 'Coup envoyé…';
  else if (session.amEliminated) status = 'Éliminé · tu regardes';
  else status = session.isMyTurn ? 'À toi de jouer' : `Au tour de ${session.nameOf(session.attackerOf(st.log.length) ?? session.opp)}`;
  const online = ctx.mode === 'online';
  // Hôte seul dans son salon : personne à qui être relié, ce n'est pas une coupure.
  const connected = session.connected || (st.me === 0 && st.players.length < 2);
  const players = Array.from({ length: Math.max(st.players.length, 1) }, (_, i) => i as PlayerIndex);
  return h(
    'header',
    { class: 'topbar game-top' },
    h('button', { class: 'icon-btn', 'aria-label': 'Menu', onclick: () => app.openMenu() }, icon(ICONS.home)),
    h(
      'div',
      { class: 'top-center' },
      h('div', { class: 'players' }, ...players.map((i) => playerChip(session, i, { small: true, name: st.players.length <= 2 }))),
      h('div', { class: `turn ${session.isMyTurn && !st.pending ? 'turn-me' : ''}`, 'aria-live': 'polite' }, status),
    ),
    emoteButton(session, online),
    online
      ? h(
          'button',
          {
            class: `icon-btn conn ${connected ? 'conn-ok' : 'conn-off'}`,
            'aria-label': connected ? 'Connecté' : 'Hors ligne : reconnecter',
            onclick: () => (connected ? toast(st.me !== 0 ? 'Connecté à l’hôte' : st.players.length < 2 ? 'En attente de joueurs' : 'Connecté aux joueurs', 'ok') : app.reconnect()),
          },
          icon(connected ? ICONS.wifi : ICONS.wifiOff),
        )
      : h('span', { class: 'icon-btn placeholder', 'aria-hidden': 'true' }),
  );
}

/** Bandeau fixe (hors défilement) : à qui de jouer, visible depuis tous les onglets. */
const ACTIVITY_TEXT: Record<string, { ic: string; text: string }> = {
  shoot: { ic: ICONS.laser, text: 'étudie les grilles' },
  aim: { ic: ICONS.laser, text: 'règle son tir' },
  notes: { ic: ICONS.notes, text: 'consulte son carnet' },
  spells: { ic: ICONS.wand, text: 'feuillette ses sorts' },
  'spell-pick': { ic: ICONS.wand, text: 'prépare un sort' },
  board: { ic: ICONS.board, text: 'inspecte son plateau' },
};

function turnBanner(ctx: GameCtx, session: PlayerSession): HTMLElement {
  const text = turnBannerText(session);
  const badge = clockBadge(session);
  if (badge) text.append(badge);
  const wrap = h('div', { class: 'turn-wrap' }, text, timeoutNote(session));
  const cur = session.attackerOf(session.state.log.length);
  const a = cur !== null && cur !== session.state.me ? session.activities[cur] : undefined;
  const rawAct = ctx.mode === 'online' && session.connected && a ? ACTIVITY_TEXT[a] : undefined;
  const fog = session.gameMode === 'fog';
  const act = rawAct && fog ? { ic: ICONS.question, text: 'réfléchit' } : rawAct; // Brouillard : ni le texte ni l'icône ne disent ce que fait l'autre
  if (act && cur !== null) {
    wrap.append(
      h(
        'div',
        { class: `activity act-${fog ? 'fog' : a}`, role: 'status', 'aria-live': 'polite' },
        h('span', { class: 'act-icon' }, icon(act.ic)),
        h('span', { class: 'act-text' }, `${session.nameOf(cur)} ${act.text}`),
        h('span', { class: 'dots', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      ),
    );
  }
  return wrap;
}

function turnBannerText(session: PlayerSession): HTMLElement {
  const st = session.state;
  const mine = session.isMyTurn && !st.pending;
  const cur = session.attackerOf(st.log.length);
  let text: string;
  if (st.pending) text = 'Coup envoyé, en attente du résultat…';
  else if (mine) text = 'À toi de jouer !';
  else if (session.amEliminated) text = `Tu es éliminé · tour de ${cur === null ? '…' : session.nameOf(cur)}`;
  else text = `Tour de ${cur === null ? '…' : session.nameOf(cur)}`;
  const chip = cur !== null && !mine && !st.pending ? playerChip(session, cur, { name: false, small: true }) : null;
  return h('div', { class: `turn-banner${mine ? ' mine' : ''}`, role: 'status', 'aria-live': 'polite' }, chip, text);
}

export function offlineBanner(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement | null {
  if (ctx.mode !== 'online') return null;
  const st = session.state;
  if (!session.connected) {
    // Hôte : les joueurs reviennent d'eux-mêmes par leur canal de reprise. Invité : la reprise est automatique.
    if (st.me === 0) return st.players.length > 1 ? h('div', { class: 'banner banner-warn', role: 'status' }, h('span', null, 'Aucun joueur connecté. Ils reviennent tout seuls dès qu’ils retrouvent du réseau : garde l’appli ouverte.')) : null;
    const state = app.reconnectState(session);
    const text =
      state === 'absent'
        ? 'L’hôte n’est plus là. La partie reprendra dès qu’il rouvre l’appli.'
        : state === 'refused'
          ? 'Reprise impossible : l’hôte a refusé la connexion.'
          : 'Connexion perdue avec l’hôte. Reconnexion en cours…';
    return h('div', { class: 'banner banner-warn', role: 'alert' }, h('span', null, text), h('button', { class: 'btn btn-sm btn-primary', onclick: () => app.reconnect() }, 'Réessayer'));
  }
  const offline = session.opponents.filter((i) => !session.isOnline(i) && session.isAlive(i));
  if (!offline.length) return null;
  const names = offline.map((i) => session.nameOf(i)).join(', ');
  return h(
    'div',
    { class: 'banner banner-info', role: 'status' },
    h('span', null, `${names} ${offline.length > 1 ? 'sont hors ligne' : 'est hors ligne'}. ${offline.length > 1 ? 'Ils reviendront' : 'Il reviendra'} tout seul${offline.length > 1 ? 's' : ''} dès que possible.`),
  );
}

/** Hôte : un invité a refusé le jeu, ou n'a pas encore répondu. */
function setStatusBanner(session: PlayerSession): HTMLElement | null {
  const st = session.state;
  if (st.me !== 0 || st.mode !== 'online') return null;
  const refused = session.opponents.filter((i) => st.players[i].refused);
  if (refused.length) {
    return h(
      'div',
      { class: 'banner banner-warn', role: 'alert' },
      h('span', null, `${refused.map((i) => session.nameOf(i)).join(', ')} ${refused.length > 1 ? 'ont' : 'a'} refusé ce jeu de pièces.`),
      h('button', { class: 'btn btn-sm btn-primary', onclick: () => proposeOtherSet(session) }, 'Proposer un autre jeu'),
    );
  }
  const pending = session.opponents.filter((i) => st.players[i].setHash !== session.mySetHash && st.players[i].name);
  if (pending.length) {
    return h('div', { class: 'banner banner-info' }, h('span', null, `${pending.map((i) => session.nameOf(i)).join(', ')} ${pending.length > 1 ? 'regardent' : 'regarde'} le jeu de pièces proposé…`));
  }
  return null;
}

async function proposeOtherSet(session: PlayerSession): Promise<void> {
  const sets = allSets().filter((s) => isBuiltinSet(s.id) || setErrors(s).length === 0);
  let chosen: string | null = null;
  const list = h(
    'div',
    { class: 'set-list compact' },
    ...sets.map((set) =>
      h(
        'button',
        {
          class: 'set-choose',
          onclick: (ev: Event) => {
            chosen = set.id;
            (ev.currentTarget as HTMLElement).closest('.overlay')?.querySelector<HTMLButtonElement>('.btn-primary')?.click();
          },
        },
        h('span', { class: 'set-name' }, h('strong', null, set.name), h('small', null, setSummary(set))),
      ),
    ),
  );
  const v = await modal('Proposer un autre jeu', [h('p', { class: 'muted small' }, 'Une nouvelle partie démarre avec ce jeu ; les autres joueurs devront l’accepter.'), list], [
    { label: 'Annuler', value: 'no' },
    { label: 'OK', value: 'ok', kind: 'primary' },
  ]);
  const set = sets.find((s) => s.id === chosen);
  if (v === 'ok' && set) session.startNewGame(set);
}

// ---------- acceptation du jeu (invité) ----------

export function renderReview(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const st = session.state;
  const set = st.proposedSet;
  const refused = set && st.refusedHash !== null;
  let body: HTMLElement;
  if (!set) {
    body = h('div', { class: 'waiting' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('p', null, `En attente du jeu de pièces de ${session.nameOf(0)}…`));
  } else {
    const { pieces, cells } = setStats(set);
    body = h(
      'div',
      { class: 'tab-content' },
      h('h2', { class: 'screen-title' }, `Jeu proposé : ${set.name}`, h('span', { class: 'count' }, `${pieces} pièces · ${cells} cases · ${gridSizeLabel(set).toLowerCase()}`)),
      h('p', { class: 'muted small' }, `${session.nameOf(0)} propose de jouer avec ces pièces. Chacun aura les mêmes. ${gridSizeSentence(set)}`),
      modeCard(session),
      handicapNotice(session),
      h('div', { class: 'paper-card' }, setDetails(set)),
      session.turnLimit ? h('p', { class: 'muted small' }, `Chrono par tour : ${turnLimitLabel(session.turnLimit)}${st.gameMode === 'blitz' ? ' (imposé par le Blitz)' : ''}. Si le temps est écoulé, le tour passe au joueur suivant.`) : null,
      refused ? h('p', { class: 'notice' }, 'Tu as refusé ce jeu. En attente d’une autre proposition…') : null,
    );
  }
  return h(
    'div',
    { class: 'screen game' },
    topBar(app, ctx, session),
    offlineBanner(app, ctx, session),
    h('main', { class: 'scroll' }, body),
    set
      ? h(
          'footer',
          { class: 'actionbar two' },
          h('button', { class: 'btn btn-secondary btn-lg', disabled: !!refused, onclick: () => session.refuseProposedSet() }, 'Refuser'),
          h('button', { class: 'btn btn-primary btn-lg', onclick: () => session.acceptProposedSet() }, icon(ICONS.check), 'Accepter'),
        )
      : null,
  );
}

// ---------- placement ----------

/** Mode Amiral : choix secret du vaisseau amiral, au placement. */
function admiralPicker(session: PlayerSession): HTMLElement | null {
  if (session.gameMode !== 'admiral') return null;
  const cat = session.myCatalog;
  if (!cat) return null;
  const current = session.admiral;
  return h(
    'section',
    { class: 'paper-card admiral-pick' },
    h('div', { class: 'card-label' }, h('span', { class: 'admiral-star', 'aria-hidden': 'true' }, '★'), ' Ton vaisseau amiral'),
    h('p', { class: 'muted small' }, 'Choisis en secret la pièce qui te garde en jeu : si elle coule, tu es éliminé. Personne d’autre ne la connaît.'),
    h(
      'div',
      { class: 'choices', role: 'group', 'aria-label': 'Vaisseau amiral' },
      ...cat.pieces.map((p) =>
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-pressed': p.id === current ? 'true' : 'false', onclick: () => session.setAdmiral(p.id === current ? null : p.id) }, pieceName(p.id, cat)),
      ),
      h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => session.setAdmiral(session.randomAdmiral()) }, icon(ICONS.dice), 'Amiral au hasard'),
    ),
  );
}

export function renderPlacement(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const cat = session.myCatalog!; // revanche avec désavantage : sans mes pièces retirées
  const placements = session.state.placement;
  const placed = validatePlacement(placements, cat, { requireAll: true }).length === 0;
  const needAdmiral = session.gameMode === 'admiral' && !session.admiralValid(session.admiral);
  const complete = placed && !needAdmiral;
  const left = cat.pieces.length - placements.length;
  const editor = createPieceEditor({
    key: `place-${session.state.me}-${session.mySetHash}${session.handicap ? `-hc${session.handicap.p}.${session.handicap.ids.join(',')}` : ''}`,
    catalog: cat,
    board: { gutter: 'labels', label: 'Ma grille', description: describePieces(placements, cat) },
    placements,
    trayIds: cat.pieces.map((p) => p.id),
    trayTitle: 'Pièces à placer',
    selectedId: app.ui.selectedPiece,
    isValid: (ps) => validatePlacement(ps, cat).length === 0,
    onCommit: (ps) => session.setPlacement(ps),
    onSelect: (id) => app.setUi({ selectedPiece: id }),
    setDragging: (d) => app.setDragging(d),
  });

  return h(
    'div',
    { class: 'screen game' },
    topBar(app, ctx, session),
    offlineBanner(app, ctx, session),
    modeBar(session),
    setStatusBanner(session),
    h(
      'main',
      { class: 'scroll' },
      h('h2', { class: 'screen-title' }, ctx.mode === 'local' ? `${session.state.myName}, place tes pièces` : 'Place tes pièces', h('span', { class: 'count' }, `${placements.length}/${cat.pieces.length}`)),
      h('p', { class: 'muted small' }, `Jeu « ${cat.set.name} ». ${session.playerCount > 2 ? 'Tes adversaires ne verront' : 'Ton adversaire ne verra'} jamais ce placement.`),
      handicapNotice(session),
      editor,
      h(
        'div',
        { class: 'btn-row' },
        h(
          'button',
          {
            class: 'btn btn-secondary',
            onclick: () => {
              session.setPlacement(session.randomMyPlacement());
              app.setUi({ selectedPiece: null });
            },
          },
          icon(ICONS.dice),
          'Au hasard',
        ),
        h(
          'button',
          {
            class: 'btn btn-secondary',
            disabled: placements.length === 0,
            onclick: () => {
              session.setPlacement([]);
              app.setUi({ selectedPiece: null });
            },
          },
          icon(ICONS.trash),
          'Tout retirer',
        ),
      ),
      admiralPicker(session),
    ),
    h(
      'footer',
      { class: 'actionbar' },
      h(
        'button',
        {
          class: 'btn btn-primary btn-lg',
          disabled: !complete,
          onclick: async () => {
            if (!(await confirmBox('Prêt ?', 'Ton placement sera verrouillé jusqu’à la fin de la partie.', 'Je suis prêt'))) return;
            if (session.markReady()) {
              app.setUi({ selectedPiece: null });
              app.afterReady(session);
            }
          },
        },
        icon(ICONS.check),
        complete ? 'Prêt' : !placed ? `Place encore ${left} pièce${left > 1 ? 's' : ''}` : 'Choisis ton amiral',
      ),
    ),
  );
}

// ---------- attente ----------

export function renderWaiting(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const cat = session.catalog!;
  const st = session.state;
  const board = createBoard({ catalog: cat, gutter: 'labels', label: 'Mon plateau', pieces: st.placement, description: describePieces(st.placement, cat) });
  const waitingFor = session.opponents.filter((i) => !st.players[i].ready);
  return h(
    'div',
    { class: 'screen game' },
    topBar(app, ctx, session),
    offlineBanner(app, ctx, session),
    modeBar(session),
    handicapBar(session),
    setStatusBanner(session),
    h(
      'main',
      { class: 'scroll' },
      h('div', { class: 'waiting' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('p', null, waitingFor.length ? `En attente de ${waitingFor.map((i) => session.nameOf(i)).join(', ')}…` : 'Tirage au sort du premier joueur…')),
      session.playerCount > 2
        ? h('ul', { class: 'lobby-list' }, ...session.opponents.map((i) => h('li', null, playerChip(session, i), h('span', { class: 'grow' }), h('span', { class: `tag ${st.players[i].ready ? 'tag-ok' : 'tag-muted'}` }, st.players[i].ready ? 'prêt' : 'place ses pièces'))))
        : null,
      h('p', { class: 'muted small center' }, 'La partie commence dès que tout le monde est prêt. Le premier joueur est tiré au sort.'),
      board.root,
    ),
  );
}

// ---------- jeu ----------

export function renderPlaying(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  syncReveals(session);
  playTurnFx(session); // sons et secousse des tours arrivés depuis le dernier affichage
  const tab = app.ui.tab;
  let content: HTMLElement;
  if (tab === 'notes') content = notesTab(app, session);
  else if (tab === 'spells' && session.state.spellCfg.enabled) content = spellsTab(app, session);
  else if (tab === 'board') content = boardTab(app, session);
  else if (tab === 'test' && ctx.sandbox) content = sandboxTab(app, ctx, session);
  else content = shootTab(app, ctx, session);

  const tabBtn = (id: typeof tab, label: string, ic: string, badge?: boolean) =>
    h(
      'button',
      { role: 'tab', class: `tab ${tab === id ? 'active' : ''}`, 'aria-selected': tab === id ? 'true' : 'false', onclick: () => app.setUi({ tab: id, selectedPiece: null }) },
      icon(ic),
      h('span', null, label),
      badge ? h('span', { class: 'badge', 'aria-label': 'nouveau' }) : null,
    );

  return h(
    'div',
    { class: 'screen game' },
    topBar(app, ctx, session),
    modeBar(session),
    handicapBar(session),
    turnBanner(ctx, session),
    offlineBanner(app, ctx, session),
    h('main', { class: 'scroll', id: 'game-scroll' }, content),
    h(
      'nav',
      { class: 'tabbar', role: 'tablist', 'aria-label': 'Navigation' },
      tabBtn('shoot', 'Tirer', ICONS.laser),
      tabBtn('notes', 'Carnet', ICONS.notes),
      session.state.spellCfg.enabled ? tabBtn('spells', 'Sorts', ICONS.wand, session.state.spells.length > 0 && session.isMyTurn && !session.state.pending) : null,
      tabBtn('board', 'Mon plateau', ICONS.board, app.ui.unseenIncoming),
      ctx.sandbox ? tabBtn('test', 'Test', ICONS.settings) : null,
    ),
  );
}

/** Vignette d'une grille adverse (vue d'ensemble à 3 ou 4 joueurs). */
function boardCard(app: App, session: PlayerSession, owner: PlayerIndex, mode: 'shoot' | 'notes'): HTMLElement {
  const cat = session.catalogFor(owner)!; // sans ses pièces retirées (désavantage) : une coulée n'est jamais une absente
  const notes = session.notesFor(owner);
  const sunkClaims = session.visibleSunkClaimsOf(owner);
  const sunk = sunkAsPlacements(sunkClaims, cat, notes.guesses);
  const shield = shieldAsPlacements(session.visibleShieldClaimsOf(owner), cat, sunk.ids, notes.guesses);
  const guesses: BoardPiece[] = mode === 'notes' ? notes.guesses.filter((g) => !sunk.ids.has(g.pieceId) && pieceDef(g.pieceId, cat)).map((g) => ({ ...g, style: 'guess' })) : [];
  const dead = !session.isAlive(owner);
  const forced = session.forcedTarget;
  const board = createBoard({
    catalog: cat,
    gutter: 'labels',
    label: `Grille de ${session.nameOf(owner)}`,
    className: 'mini-board',
    pieces: [...(mode === 'shoot' ? withReveals(session, sunkClaims, sunk, cat, notes.guesses, false) : sunk.placements), ...(mode === 'shoot' ? withShocks(session, owner, shield, cat) : shield.placements), ...guesses],
    sinks: mode === 'shoot' ? sinksFor(session, owner, false) : undefined,
    marks: mode === 'notes' ? notes.marks : {},
    edgeShades: shotShades(session, owner, mode === 'notes'),
  });
  const total = session.piecesOf(owner).length;
  const mate = session.isTeammate(owner) ? 'coéquipier · ' : ''; // Équipes : sa grille se regarde, elle ne se vise pas
  const info = dead ? 'éliminé' : mate + (session.gameMode === 'fog' ? `${sunk.placements.length} coulée${sunk.placements.length > 1 ? 's' : ''} par toi` : `${sunk.placements.length}/${total} coulée${sunk.placements.length > 1 ? 's' : ''}`);
  return h(
    'button',
    {
      class: `board-card${dead ? ' is-dead' : ''}${forced === owner ? ' is-forced' : ''}`,
      'aria-label': `${session.nameOf(owner)} : ${info}. Toucher pour agrandir.`,
      onclick: () => app.setUi({ target: owner, selectedPiece: null }),
    },
    h('div', { class: 'board-card-head' }, playerChip(session, owner), h('span', { class: `tag ${dead ? 'tag-bad' : 'tag-muted'}` }, info)),
    board.root,
    forced === owner ? h('span', { class: 'tag tag-ok forced-tag' }, 'Diversion : cible imposée') : null,
  );
}

function overview(app: App, session: PlayerSession, mode: 'shoot' | 'notes'): HTMLElement {
  return h('div', { class: `boards-grid n${session.opponents.length}` }, ...session.opponents.map((i) => boardCard(app, session, i, mode)));
}

function backToAll(app: App, session: PlayerSession, target: PlayerIndex): HTMLElement {
  return h(
    'div',
    { class: 'focus-head' },
    h('button', { class: 'btn btn-ghost btn-sm', onclick: () => app.setUi({ target: null, selectedPiece: null }) }, icon(ICONS.chevronLeft), 'Toutes les grilles'),
    h('span', { class: 'focus-title' }, 'Grille de ', playerChip(session, target)),
  );
}

/** Notes à poser après un Tir de face : la case touchée (occupée) et les cases d'avant (vides, sauf fantôme traversé). */
function frontMarks(edge: Edge, front: { dist: number } | null, ghosts: number | undefined, size: number): Record<string, NoteMark> {
  const out: Record<string, NoteMark> = {};
  const emptyUpTo = front ? front.dist - 1 : size;
  if (!ghosts) for (let d = 1; d <= emptyUpTo; d++) out[cellKey(frontCell(edge, d, size))] = 'o';
  if (front) out[cellKey(frontCell(edge, front.dist, size))] = 'x';
  return out;
}

/** Bouton « Marquer dans le carnet » après mon Tir de face (la case est connue : ligne et distance depuis le bord). */
function frontNoteButton(app: App, session: PlayerSession, e: TurnEntry): HTMLElement | null {
  void app;
  if (e.by !== session.state.me || e.action.kind !== 'shot' || e.result.kind !== 'shot' || e.result.front === undefined) return null;
  const size = session.gridSize;
  const marks = frontMarks(e.action.edge, e.result.front, e.result.ghosts, size);
  const notes = session.notesFor(e.target);
  if (Object.keys(marks).length === 0 || Object.entries(marks).every(([k, v]) => notes.marks[k] === v)) return null;
  const label = e.result.front ? `Marquer ${cellLabel(frontCell(e.action.edge, e.result.front.dist, size))} dans le carnet` : 'Marquer la ligne vide dans le carnet';
  return h(
    'button',
    {
      class: 'btn btn-secondary btn-sm',
      onclick: () => {
        session.setNotes(e.target, { ...notes, marks: { ...notes.marks, ...marks } });
        toast('Carnet mis à jour', 'ok', 1600);
      },
    },
    icon(ICONS.notes),
    label,
  );
}

function shootTab(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const st = session.state;
  const cat = session.catalog!;
  const multi = session.playerCount > 2;
  const target = focusOf(app, session);
  const parts: (HTMLElement | null)[] = [];
  const myTurn = session.isMyTurn && !st.pending;

  if (st.pending) {
    parts.push(
      h(
        'div',
        { class: 'card card-busy' },
        h('span', { class: 'spinner', 'aria-hidden': 'true' }),
        h('span', null, st.pending.action.kind === 'shot' ? `${st.pending.action.front ? 'Tir de face' : 'Tir'} ${edgeLabel(st.pending.action.edge)} envoyé à ${session.nameOf(st.pending.target)}, en attente du résultat…` : st.pending.action.kind === 'spell' ? `Sort lancé sur ${session.nameOf(st.pending.target)}, en attente du résultat…` : 'Déclaration envoyée, vérification…'),
        ctx.mode === 'online' ? h('button', { class: 'btn btn-sm btn-ghost', onclick: () => session.resendPending() }, 'Renvoyer') : null,
      ),
    );
  } else if (!session.isMyTurn) {
    const cur = session.attackerOf(st.log.length);
    if (ctx.mode === 'local') {
      parts.push(h('button', { class: 'btn btn-primary btn-lg handoff-btn', onclick: () => app.handoff((1 - st.me) as PlayerIndex) }, icon(ICONS.phone), `Passer le téléphone à ${session.nameOf(session.opp)}`));
    } else if (session.amEliminated) {
      parts.push(h('div', { class: 'card card-wait' }, h('span', null, 'Tu es éliminé : tu suis la partie jusqu’au bout.')));
    } else {
      parts.push(h('div', { class: 'card card-wait' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, `${cur === null ? 'L’adversaire' : session.nameOf(cur)} réfléchit…`)));
    }
  }

  const lastMine = [...st.log].reverse().find((e) => e.by === st.me);
  if (lastMine) parts.push(h('div', { class: 'card card-result' }, h('div', { class: 'card-label' }, multi && lastMine.target !== st.me ? `Ton dernier coup (sur ${session.nameOf(lastMine.target)})` : 'Ton dernier coup'), turnSummary(lastMine, cat, session)));

  if (myTurn && session.frontArmed) {
    parts.push(
      h(
        'div',
        { class: 'card card-result card-front' },
        h('div', { class: 'card-label' }, 'Tir de face armé'),
        h('p', { class: 'small' }, 'Ton prochain tir s’arrête sur la première pièce rencontrée : tu apprends sa couleur et sa distance, rien d’autre. Si tu lances un autre sort ou si tu déclares une pièce, l’effet est perdu.'),
      ),
    );
  }
  const frontBtn = lastMine ? frontNoteButton(app, session, lastMine) : null;
  if (frontBtn) parts.push(frontBtn);

  if (myTurn && session.ammoOf() === 0) {
    parts.push(
      h(
        'div',
        { class: 'card card-wait' },
        h('span', null, 'Plus de munitions. Tu peux déclarer une pièce, lancer un sort qui ne tire pas, ou passer.'),
        h('button', { class: 'btn btn-secondary btn-sm', onclick: () => session.pass() }, 'Passer mon tour'),
      ),
    );
  }

  if (multi && target === null) {
    const forced = session.forcedTarget;
    parts.push(h('p', { class: 'muted small' }, myTurn ? (forced !== null ? `Diversion : tu dois viser ${session.nameOf(forced)}. Touche sa grille.` : 'Touche la grille d’un adversaire pour l’agrandir et choisir ta cible.') : (session.gameMode === 'fog' ? 'Toutes les grilles adverses, avec tes tirs. Touche une grille pour l’agrandir.' : 'Toutes les grilles adverses, avec les tirs de tout le monde. Touche une grille pour l’agrandir.')));
    parts.push(overview(app, session, 'shoot'));
  } else if (target !== null) {
    parts.push(...focusedShoot(app, ctx, session, target, lastMine));
  }

  const lastTheirs = [...st.log].reverse().find((e) => e.target === st.me && e.by !== st.me);
  if (lastTheirs && session.gameMode !== 'fog') {
    parts.push(
      h(
        'button',
        { class: 'card card-incoming', onclick: () => app.setUi({ tab: 'board', viewTurn: lastTheirs.n }) },
        h('div', { class: 'card-label' }, `Dernier coup reçu, de ${session.nameOf(lastTheirs.by)}`),
        turnSummary(lastTheirs, cat, session),
        h('span', { class: 'card-link' }, icon(ICONS.eye), 'Voir sur mon plateau'),
      ),
    );
  }

  // Historique court : seulement mes coups (sur la grille ouverte s'il y en a une). Les coups reçus sont dans « Mon plateau ».
  // À deux, `target` est toujours l'adversaire : sans filtre de grille, mes sorts sur moi-même (Tempête, Écho…) restent listés.
  const hist = myShotHistory(st.log, st.me, multi ? target : null);
  const histTitle = multi && target !== null ? `Mes coups sur ${session.nameOf(target)}` : 'Mes coups';
  parts.push(
    h(
      'section',
      { class: 'history' },
      h('h3', null, histTitle),
      hist.recent.length === 0 ? h('p', { class: 'muted small' }, 'Aucun coup pour l’instant.') : historyList(hist.recent, session, cat),
      hist.older.length
        ? olderHistory(app, `Coups plus anciens (${hist.older.length})`, historyList(hist.older, session, cat))
        : null,
      session.gameMode !== 'fog' ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => app.setUi({ tab: 'board' }) }, icon(ICONS.eye), 'Coups reçus : voir Mon plateau') : null,
    ),
  );
  return h('div', { class: 'tab-content' }, ...parts);
}

/** « Coups plus anciens » : reste ouvert d'un rendu à l'autre (l'écran est redessiné à chaque message reçu). */
function olderHistory(app: App, title: string, list: HTMLElement): HTMLElement {
  const d = h('details', { class: 'history-older' }, h('summary', null, title), list) as HTMLDetailsElement;
  d.open = app.ui.historyOpen === true;
  d.addEventListener('toggle', () => (app.ui.historyOpen = d.open));
  return d;
}

/** Grille adverse agrandie : viser et tirer. */
function focusedShoot(app: App, ctx: GameCtx, session: PlayerSession, target: PlayerIndex, lastMine: TurnEntry | undefined): (HTMLElement | null)[] {
  const st = session.state;
  const cat = session.catalogFor(target)!; // sans ses pièces retirées (désavantage)
  const multi = session.playerCount > 2;
  const blocked = session.targetBlocked(target);
  const canAct = session.isMyTurn && !st.pending && !blocked;
  const notes = session.notesFor(target);
  const sunkClaims = session.visibleSunkClaimsOf(target);
  const sunk = sunkAsPlacements(sunkClaims, cat, notes.guesses);
  const shield = shieldAsPlacements(session.visibleShieldClaimsOf(target), cat, sunk.ids, notes.guesses);
  const guesses: BoardPiece[] = notes.guesses.filter((g) => !sunk.ids.has(g.pieceId)).map((g) => ({ ...g, style: 'guess' }));
  const selected = canAct ? app.ui.selectedEdge : null;
  const parts: (HTMLElement | null)[] = [];

  const fire = () => {
    if (!selected) return;
    if (session.ammoOf() === 0) toast('Plus de munitions : déclare une pièce, lance un sort qui ne tire pas, ou passe ton tour.', 'warn');
    else if (session.shoot(selected, target)) app.setUi({ selectedEdge: null });
  };

  const lastOnThis = lastMine && lastMine.target === target && lastMine.action.kind === 'spell' ? lastMine : null;
  const lastFront = lastMine && lastMine.target === target && lastMine.action.kind === 'shot' ? lastMine : null;
  const board = createBoard({
    catalog: cat,
    gutter: 'buttons',
    label: canAct ? `Grille de ${session.nameOf(target)} : touche un bord pour viser. Au clavier : flèches pour choisir, Entrée pour tirer.` : `Grille de ${session.nameOf(target)}`,
    className: 'target',
    pieces: [...withReveals(session, sunkClaims, sunk, cat, notes.guesses, true), ...withShocks(session, target, shield, cat), ...guesses],
    sinks: sinksFor(session, target, true),
    marks: notes.marks,
    edgeShades: shotShades(session, target, false),
    selectedEdge: selected,
    overlays: [...(lastOnThis ? spellOverlays(lastOnThis, cat.size, st.selfLog[String(lastOnThis.n)]) : []), ...(lastFront ? shotOverlays(lastFront, cat.size) : [])],
  });
  board.svg.setAttribute('tabindex', '0');
  board.svg.addEventListener('click', (e) => {
    const cell = board.rawCellAt(e.clientX, e.clientY);
    const edge = cell && edgeAt(cell, board.size);
    if (!edge) return;
    if (!canAct) {
      toast(st.pending ? 'Coup en cours…' : blocked && session.isMyTurn ? blocked : 'Ce n’est pas ton tour', 'info', 1800);
      return;
    }
    app.setUi({ selectedEdge: edge });
  });
  board.svg.addEventListener('keydown', (e) => {
    if (!canAct) return;
    const map: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    if (e.key in map) {
      e.preventDefault();
      const next = selected ? stepEdge(selected, map[e.key], cat.size) : { side: 'top' as Side, index: 0 };
      app.setUi({ selectedEdge: next });
      requestAnimationFrame(() => document.querySelector<SVGElement>('svg.target')?.focus());
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fire();
    }
  });

  if (multi) parts.push(backToAll(app, session, target));
  if (multi && !session.isAlive(target)) parts.push(h('p', { class: 'notice' }, `${session.nameOf(target)} est éliminé : sa grille reste visible, mais on ne peut plus la viser.`));
  else if (multi && blocked && session.isMyTurn && !st.pending) parts.push(h('p', { class: 'notice' }, blocked));
  if (multi) parts.push(h('p', { class: 'muted small' }, session.gameMode === 'fog' ? 'Dans la marge : tes tirs seulement (point = entrée, rond = sortie ; en rouge : ton dernier tir).' : 'Dans la marge : les tirs de tout le monde (point = entrée, rond = sortie, à la couleur du tireur ; en rouge : ton dernier tir).'));
  parts.push(board.root);

  if (canAct) {
    parts.push(
      h(
        'div',
        { class: 'aim-panel' },
        h(
          'div',
          { class: 'segmented sides', role: 'radiogroup', 'aria-label': 'Côté du tir' },
          ...SIDES.map(({ side, label }) =>
            h(
              'button',
              {
                class: `seg${selected?.side === side ? ' active' : ''}`,
                role: 'radio',
                'aria-checked': selected?.side === side ? 'true' : 'false',
                onclick: () => app.setUi({ selectedEdge: { side, index: selected?.index ?? 0 } }),
              },
              label,
            ),
          ),
        ),
        h(
          'div',
          { class: 'aimbar' },
          h('button', { class: 'icon-btn big', 'aria-label': 'Position précédente', onclick: () => app.setUi({ selectedEdge: stepEdge(selected, -1, cat.size) }) }, icon(ICONS.chevronLeft)),
          h('div', { class: 'aim-label', 'aria-live': 'polite' }, selected ? edgeLabel(selected) : 'Choisis un bord'),
          h('button', { class: 'icon-btn big', 'aria-label': 'Position suivante', onclick: () => app.setUi({ selectedEdge: stepEdge(selected, 1, cat.size) }) }, icon(ICONS.chevronRight)),
          h('button', { class: 'btn btn-primary btn-fire', disabled: !selected, onclick: fire }, session.frontArmed ? (multi ? `Tir de face sur ${session.nameOf(target)}` : 'Tir de face') : multi ? `Tirer sur ${session.nameOf(target)}` : 'Tirer'),
        ),
      ),
      h('button', { class: 'btn btn-secondary', onclick: () => app.setUi({ tab: 'notes', tool: 'shapes', selectedPiece: null, target: multi ? target : null }) }, icon(ICONS.flag), 'Déclarer une pièce (au lieu de tirer)'),
    );
  }
  void ctx;
  return parts;
}

function notesTab(app: App, session: PlayerSession): HTMLElement {
  const st = session.state;
  const cat = session.catalog!;
  const multi = session.playerCount > 2;
  const target = focusOf(app, session);
  if (target === null) {
    return h(
      'div',
      { class: 'tab-content' },
      h('p', { class: 'muted small' }, 'Ton carnet, grille par grille : seulement tes tirs et tes notes. Touche une grille pour l’ouvrir.'),
      overview(app, session, 'notes'),
    );
  }
  const notes = session.notesFor(target);
  const tool = app.ui.tool;
  const ownerCat = session.catalogFor(target)!; // sans ses pièces retirées (désavantage)
  const sunk = sunkAsPlacements(session.visibleSunkClaimsOf(target), ownerCat, notes.guesses);
  const shield = shieldAsPlacements(session.visibleShieldClaimsOf(target), ownerCat, sunk.ids, notes.guesses);
  const guesses = notes.guesses.filter((g) => !sunk.ids.has(g.pieceId) && pieceDef(g.pieceId, cat));
  const canAct = session.isMyTurn && !st.pending && !session.targetBlocked(target);
  const setNotes = (n: typeof notes) => session.setNotes(target, n);

  const tools: { id: typeof tool; label: string; ic: string }[] = [
    { id: 'x', label: 'Croix', ic: ICONS.cross },
    { id: 'o', label: 'Vide', ic: ICONS.circle },
    { id: '?', label: 'Doute', ic: ICONS.question },
    { id: 'erase', label: 'Gomme', ic: ICONS.eraser },
    { id: 'shapes', label: 'Formes', ic: ICONS.shapes },
  ];
  const toolbar = h(
    'div',
    { class: 'toolbar', role: 'toolbar', 'aria-label': 'Outils du carnet' },
    ...tools.map((t) =>
      h('button', { class: `tool ${tool === t.id ? 'active' : ''}`, 'aria-pressed': tool === t.id ? 'true' : 'false', onclick: () => app.setUi({ tool: t.id, selectedPiece: null }) }, icon(t.ic), h('span', null, t.label)),
    ),
  );

  let boardEl: HTMLElement;
  if (tool === 'shapes') {
    const trayIds = session.piecesOf(target).map((p) => p.id).filter((id) => !sunk.ids.has(id));
    boardEl = createPieceEditor({
      key: `notes-${st.me}-${target}-${session.mySetHash}`,
      catalog: cat,
      board: { gutter: 'labels', label: `Carnet sur ${session.nameOf(target)} : formes supposées`, marks: notes.marks, edgeShades: shotShades(session, target, true) },
      placements: guesses,
      fixed: [...sunk.placements, ...shield.placements],
      editableStyle: 'guess',
      trayIds,
      trayTitle: `Pièces de ${session.nameOf(target)}`,
      selectedId: app.ui.selectedPiece,
      isValid: (ps) => {
        // Une pièce coulée n'occupe plus sa place (le défenseur peut poser dessus) : seules deux formes supposées ne se chevauchent pas.
        const seen = new Set<string>();
        for (const p of ps)
          for (const c of placementParts(p, cat)) {
            const k = cellKey(c);
            if (seen.has(k)) return false;
            seen.add(k);
          }
        return true;
      },
      onCommit: (ps) => setNotes({ ...notes, guesses: ps as GuessShape[] }),
      onSelect: (id) => app.setUi({ selectedPiece: id }),
      setDragging: (d) => app.setDragging(d),
      extraActions: (id, placed) => {
        if (!placed) return [];
        const g = guesses.find((x) => x.pieceId === id)!;
        return [h('button', { class: 'btn btn-primary btn-sm', disabled: !canAct, title: canAct ? undefined : (session.targetBlocked(target) ?? 'Seulement à ton tour'), onclick: () => declare(app, session, g, target) }, icon(ICONS.flag), 'Déclarer')];
      },
    });
  } else {
    const board = createBoard({
      catalog: cat,
      gutter: 'labels',
      label: `Carnet sur ${session.nameOf(target)} : touche une case pour la marquer`,
      className: 'notes-board',
      pieces: [...sunk.placements, ...shield.placements, ...guesses.map((g) => ({ ...g, style: 'guess' as const }))],
      marks: notes.marks,
      edgeShades: shotShades(session, target, true),
    });
    const covered = (g: GuessShape, erased: ReadonlySet<string>) => placementParts(g, cat).some((c) => erased.has(cellKey(c)));
    attachMarkDrag(board, {
      tool,
      marks: notes.marks,
      piecesWithout: (erased) => [...sunk.placements, ...shield.placements, ...guesses.filter((g) => !covered(g, erased)).map((g) => ({ ...g, style: 'guess' as const }))],
      setDragging: (d) => app.setDragging(d),
      onCommit: (r) => {
        const cur = session.notesFor(target); // l'état du moment : des notes ont pu arriver pendant le geste
        setNotes({ marks: applyDrag(cur.marks, r), guesses: r.erased.size ? cur.guesses.filter((g) => !covered(g, r.erased)) : cur.guesses });
      },
    });
    board.svg.addEventListener('click', (e) => {
      const cell = board.rawCellAt(e.clientX, e.clientY);
      if (!cell || !inGrid(cell, board.size)) return;
      const k = cellKey(cell);
      const marks = { ...notes.marks };
      if (tool === 'erase') {
        delete marks[k];
        setNotes({ marks, guesses: notes.guesses.filter((g) => !placementParts(g, cat).some((c) => cellKey(c) === k)) });
      } else {
        const m = tool as NoteMark;
        if (marks[k] === m) delete marks[k];
        else marks[k] = m;
        setNotes({ ...notes, marks });
      }
    });
    boardEl = board.root;
  }

  const legend = h(
    'section',
    { class: 'legend' },
    h('h3', null, multi ? `Pièces de ${session.nameOf(target)}` : 'Pièces adverses'),
    h(
      'ul',
      { class: 'legend-list' },
      ...session.piecesOf(target).map((p) => {
        const state = sunk.ids.has(p.id) ? 'coulée' : shield.ids.has(p.id) ? 'bouclier brisé' : guesses.some((g) => g.pieceId === p.id) ? 'supposée' : p.armored ? 'blindée' : '';
        return h(
          'li',
          { class: state === 'coulée' ? 'is-sunk' : '' },
          h('span', { class: 'swatch', style: { background: pieceColorCss(p.color, COLORS[p.color]?.hex) } }, COLORS[p.color]?.letter ?? '?'),
          h('span', null, pieceName(p.id, cat)),
          state ? h('span', { class: `tag ${state === 'coulée' || state === 'bouclier brisé' ? 'tag-ok' : 'tag-muted'}` }, state) : null,
        );
      }),
      ...dockedLegendItems(session, target),
    ),
  );

  return h(
    'div',
    { class: 'tab-content' },
    multi ? backToAll(app, session, target) : null,
    toolbar,
    tool === 'shapes'
      ? h('p', { class: 'muted small' }, canAct ? `Pose une forme supposée, sélectionne-la puis « Déclarer ». ${claimRuleText(cat.pieces.some((p) => p.armored))}` : 'Pose les formes que tu soupçonnes. Tu pourras les déclarer à ton tour.')
      : h('p', { class: 'muted small' }, 'Touche une case pour la marquer, ou glisse pour en marquer plusieurs (appui long sur téléphone). Dans la marge : point = entrée de tes tirs, rond = sortie (en rouge : ton dernier tir).'),
    boardEl,
    legend,
    h(
      'button',
      {
        class: 'btn btn-ghost',
        onclick: async () => {
          if (await confirmBox('Effacer le carnet ?', `Toutes tes marques et formes supposées sur ${session.nameOf(target)} seront effacées.`, 'Effacer', true)) setNotes({ marks: {}, guesses: [] });
        },
      },
      icon(ICONS.trash),
      'Effacer ce carnet',
    ),
  );
}

async function declare(app: App, session: PlayerSession, g: GuessShape, target: PlayerIndex): Promise<void> {
  const cat = session.catalog!;
  const def = pieceDef(g.pieceId, cat)!;
  const cells: Part[] = placementParts(g, cat);
  const claim: Claim = { color: def.color, shape: def.shape, cells };
  const who = session.playerCount > 2 ? ` chez ${session.nameOf(target)}` : '';
  const ok = await confirmBox('Déclarer cette pièce ?', `${claimText(claim, cat)}${who}. ${claimRuleText(def.armored === true)}`, 'Déclarer');
  if (!ok) return;
  if (session.claim(claim, target)) app.setUi({ selectedPiece: null, tab: 'shoot' });
  else toast(session.targetBlocked(target) ?? 'Impossible maintenant (ce n’est pas ton tour).', 'warn');
}

function boardTab(app: App, session: PlayerSession): HTMLElement {
  const st = session.state;
  const cat = session.catalog!;
  // Affichage : en Brouillard, ma grille reste comme je l'ai placée (ni coulée ni fissurée)
  const sunk = session.shownMySunk;
  const broken = session.shownMyShieldBroken;
  const fog = session.gameMode === 'fog';
  const received = fog ? [] : st.log.filter((e) => e.target === st.me && e.by !== st.me); // Brouillard : aucun coup des autres, même sur ma grille
  const viewN = app.ui.viewTurn ?? received[received.length - 1]?.n ?? null;
  const viewed = received.find((e) => e.n === viewN) ?? null;

  // Les pièces coulées sont dessinées d'abord : une pièce à flot posée dessus reste lisible. Le tri
  // suit le vrai état (même en Brouillard, où toutes les pièces s'affichent en style normal).
  const realSunk = session.mySunk;
  const pieces: BoardPiece[] = [...st.placement]
    .sort((a, b) => Number(realSunk.has(b.pieceId)) - Number(realSunk.has(a.pieceId)))
    .map((p) => ({ ...p, style: sunk.has(p.pieceId) ? 'sunk' : 'normal', cracked: broken.has(p.pieceId) && !sunk.has(p.pieceId), admiral: p.pieceId === session.admiral }));
  const allPaths = viewed?.secret?.paths?.length ? viewed.secret.paths : viewed?.secret?.path?.length ? [viewed.secret.path] : [];
  const paths = allPaths.filter((p) => p.length).map((points) => ({ points }));
  const shades: EdgeShade[] = [];
  if (viewed && viewed.action.kind === 'shot' && viewed.result.kind === 'shot' && !viewed.result.reflected) {
    if (viewed.result.front?.dist) shades.push({ edge: viewed.action.edge, kind: 'front-last', dist: viewed.result.front.dist });
    else if (sameEdge(viewed.action.edge, viewed.result.exit)) shades.push({ edge: viewed.action.edge, kind: 'both-last' });
    else shades.push({ edge: viewed.action.edge, kind: 'in-last' }, { edge: viewed.result.exit, kind: 'out-last' });
  }
  if (viewed && viewed.action.kind === 'spell' && viewed.result.kind === 'spell' && viewed.result.shots && viewed.action.edges) {
    viewed.result.shots.forEach((sh, i) => {
      const edge = viewed.action.kind === 'spell' ? viewed.action.edges?.[i] : undefined;
      if (!edge) return;
      if (sameEdge(edge, sh.exit)) shades.push({ edge, kind: 'both-last' });
      else shades.push({ edge, kind: 'in-last' }, { edge: sh.exit, kind: 'out-last' });
    });
  }
  const claimCells = viewed?.action.kind === 'claim' ? viewed.action.claim.cells : [];
  const board = createBoard({
    catalog: cat,
    gutter: 'labels',
    label: 'Mon plateau',
    description: describePieces(st.placement, cat, sunk),
    pieces,
    paths,
    edgeShades: shades,
    overlays: viewed ? [...spellOverlays(viewed, cat.size), ...shotOverlays(viewed, cat.size)] : [],
    marks: Object.fromEntries(claimCells.map((c) => [cellKey(c), '?' as NoteMark])),
  });

  const effects = activeEffects(session);
  const remaining = st.placement.length - st.placement.filter((p) => sunk.has(p.pieceId)).length;
  const multi = session.playerCount > 2;
  return h(
    'div',
    { class: 'tab-content' },
    h('h2', { class: 'screen-title' }, 'Mon plateau', h('span', { class: 'count' }, fog ? `${st.placement.length} pièces` : `${remaining}/${st.placement.length} pièces à flot`)),
    viewed
      ? h('div', { class: 'card card-result' }, h('div', { class: 'card-label' }, `Coup reçu n°${received.indexOf(viewed) + 1}, de ${session.nameOf(viewed.by)}`), turnSummary(viewed, cat, session))
      : h('p', { class: 'muted small' }, fog ? 'Brouillard : ta grille reste comme tu l’as placée, les coups des autres sont cachés.' : 'Tu n’as encore reçu aucun tir.'),
    effects.length ? h('div', { class: 'effects' }, ...effects.map((x) => h('div', { class: 'effect-chip' }, x))) : null,
    board.root,
    received.length
      ? h(
          'section',
          { class: 'history' },
          h('h3', null, 'Coups reçus (touche pour voir le trajet)'),
          h(
            'ol',
            { class: 'history-list selectable' },
            ...[...received].reverse().map((e) =>
              h(
                'li',
                { class: e.n === viewN ? 'active' : '' },
                h(
                  'button',
                  { class: 'history-btn', 'aria-pressed': e.n === viewN ? 'true' : 'false', onclick: () => app.setUi({ viewTurn: e.n }) },
                  h('span', { class: 'who' }, `n°${received.indexOf(e) + 1}`),
                  multi ? playerChip(session, e.by, { name: false, small: true }) : null,
                  turnSummary(e, cat, session),
                ),
              ),
            ),
          ),
        )
      : null,
  );
}

// ---------- fin ----------

export function renderOver(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const st = session.state;
  const cat = session.catalog!;
  const winner = session.winner!;
  const won = session.isWinner(st.me); // Équipes : les deux joueurs de l'équipe gagnante
  playOverFx(session, won); // dernier tour, puis sons et confettis de victoire (une fois par partie)
  const multi = session.playerCount > 2;
  const mine = st.log.filter((e) => e.by === st.me);
  const shots = mine.filter((e) => e.action.kind === 'shot').length;
  const claimsOk = mine.filter((e) => e.result.kind === 'claim' && e.result.ok).length;
  const claimsBad = mine.filter((e) => e.result.kind === 'claim' && !e.result.ok).length;
  const board = createBoard({ catalog: cat, gutter: 'labels', label: 'Mon plateau', pieces: st.placement.map((p) => ({ ...p, style: session.mySunk.has(p.pieceId) ? 'sunk' : 'normal', cracked: session.myShieldBroken.has(p.pieceId) && !session.mySunk.has(p.pieceId), admiral: p.pieceId === session.admiral })) });
  const team = session.outcome.team; // Équipes 2 contre 2 : équipe gagnante
  const winnerName = team !== undefined ? TEAMS[team].name : ctx.mode === 'local' || multi ? session.nameOf(winner) : null;
  const ranking = session.ranking;
  const hostHere = ctx.mode !== 'online' || st.me === 0;
  const reason = session.outcome.reason;
  const scored = reason === 'race' || reason === 'ammo' || reason === 'points';
  const who = winner === st.me ? 'Tu as' : `${session.nameOf(winner)} a`;
  const pts = (i: PlayerIndex) => session.pointsOf(i) ?? 0;
  const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;
  const mates = (t: 0 | 1) => ranking.filter((i) => teamOf(i) === t).map((i) => (i === st.me ? 'toi' : session.nameOf(i))).join(' et ');
  const subtitle = reason === 'race'
    ? `${who} coulé ${raceTargetFor(st.gameMode)} pièces en premier.`
    : reason === 'ammo'
      ? `Plus aucune munition : ${who} coulé le plus de pièces (${sunkBy(st.log, winner)}).`
      : reason === 'points'
        ? `${session.alivePlayers.length <= 1 ? 'Un seul joueur à flot : les points décident.' : 'Tous les tours sont joués.'} ${who} le plus de points (${plural(pts(winner), 'point', 'points')}).`
        : reason === 'team' && team !== undefined
          ? `${TEAMS[team].name} gagne : ${mates(team)}.`
          : multi
            ? winner === st.me
              ? 'Tu es le dernier à flot.'
              : `${session.nameOf(winner)} est le dernier à flot.`
            : winner === st.me
              ? 'Toutes les pièces adverses sont coulées.'
              : `${session.nameOf(winner)} a coulé toutes ${ctx.mode === 'local' ? 'les pièces de ' + st.myName : 'tes pièces'}.`;
  const admiralNote = st.gameMode === 'admiral' && session.admiral ? `Ton vaisseau amiral : ${pieceName(session.admiral, cat)}${session.mySunk.has(session.admiral) ? ' (coulé)' : ' (à flot)'}.` : null;
  const rankText = (i: PlayerIndex): string => {
    const t = session.eliminatedTurn(i);
    const out = t === null ? '' : `éliminé au coup ${t + 1}`;
    if (reason === 'points') return [plural(pts(i), 'point', 'points'), out].filter(Boolean).join(' · ');
    if (scored) return `${sunkBy(st.log, i)} coulée${sunkBy(st.log, i) > 1 ? 's' : ''}${out ? ` · ${out}` : ''}`;
    if (team !== undefined) return teamOf(i) === team ? (out ? `gagnant · ${out}` : 'gagnant') : out;
    return t === null ? 'vainqueur' : out;
  };
  return h(
    'div',
    { class: 'screen game over' },
    h(
      'main',
      { class: 'scroll' },
      h(
        'div',
        { class: `result-hero ${won ? 'won' : 'lost'}` },
        icon3d(won ? 'trophy' : 'ship'),
        h('h1', null, winnerName && !won ? `${winnerName} gagne` : won ? 'Victoire' : 'Défaite'),
        h('p', null, subtitle),
        admiralNote ? h('p', { class: 'small' }, admiralNote) : null,
      ),
      modeBar(session),
      handicapBar(session),
      multi || scored
        ? h(
            'ol',
            { class: 'ranking' },
            ...ranking.map((i, k) => h('li', { class: i === st.me ? 'is-me' : '' }, h('span', { class: 'rank' }, `${k + 1}.`), playerChip(session, i), team !== undefined ? teamTag(teamOf(i), true) : null, h('span', { class: 'grow' }), h('span', { class: 'muted small' }, rankText(i)))),
          )
        : null,
      h(
        'dl',
        { class: 'stats' },
        h('div', null, h('dt', null, 'Tirs'), h('dd', null, String(shots))),
        h('div', null, h('dt', null, 'Déclarations justes'), h('dd', null, String(claimsOk))),
        h('div', null, h('dt', null, 'Déclarations ratées'), h('dd', null, String(claimsBad))),
        h('div', null, h('dt', null, 'Coups joués'), h('dd', null, String(st.log.length))),
      ),
      h('h3', null, ctx.mode === 'local' ? `Plateau de ${st.myName}` : 'Mon plateau'),
      board.root,
      ctx.sandbox ? null : h('button', { class: 'btn btn-secondary', onclick: () => app.reviewCurrent() }, icon(ICONS.eye), 'Revoir la partie'),
      handicapRematchButton(app, ctx, session, hostHere),
      ctx.mode === 'online' && hostHere && session.opponents.some((i) => !session.isOnline(i))
        ? h('button', { class: 'btn btn-secondary', onclick: () => app.republish() }, icon(ICONS.rotate), `Republier : ${session.opponents.filter((i) => !session.isOnline(i)).map((i) => session.nameOf(i)).join(', ')} ${session.opponents.filter((i) => !session.isOnline(i)).length > 1 ? 'sont partis' : 'est parti'}, remettre la place libre`)
        : null,
      ctx.mode === 'online' && hostHere
        ? h('button', { class: 'btn btn-ghost', onclick: () => app.rematch(true) }, icon(ICONS.users), 'Revanche en changeant les joueurs (retour au salon)')
        : null,
      ctx.mode === 'online' && !hostHere ? h('p', { class: 'muted small center' }, `Seul ${session.nameOf(0)} (l’hôte) peut lancer la revanche. Reste connecté.`) : null,
    ),
    h(
      'footer',
      { class: 'actionbar two' },
      h('button', { class: 'btn btn-secondary btn-lg', onclick: () => app.goHome() }, icon(ICONS.home), 'Accueil'),
      h(
        'button',
        {
          class: 'btn btn-primary btn-lg',
          disabled: !hostHere,
          onclick: () => {
            if (ctx.mode === 'online' && !session.connected) {
              toast('Aucun joueur n’est connecté : attends leur retour, ou republie la partie.', 'warn', 5000);
              return;
            }
            app.rematch();
          },
        },
        icon(ICONS.rotate),
        'Revanche',
      ),
    ),
  );
}

// ---------- passage du téléphone (mode un seul appareil) ----------

export function renderHandoff(app: App, name: string, info: string | null): HTMLElement {
  return h(
    'div',
    { class: 'screen handoff' },
    h(
      'main',
      { class: 'handoff-box' },
      icon(ICONS.phone),
      h('h1', null, `Passe le téléphone à ${name}`),
      h('p', { class: 'muted' }, 'L’autre joueur ne doit pas regarder l’écran.'),
      info ? h('p', { class: 'card' }, info) : null,
      h('button', { class: 'btn btn-primary btn-lg', onclick: () => app.endHandoff() }, `C’est moi, ${name}`),
    ),
  );
}
