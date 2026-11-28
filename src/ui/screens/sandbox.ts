/**
 * Mode test (bac à sable) : bandeau « MODE TEST » et onglet « Test » de l'écran de jeu
 * (réglages, outils, vraie grille des robots avec le trajet des lasers, éditeur de pièces).
 * La logique est dans src/game/sandbox.ts ; les actions qui relancent la partie sont dans app.ts.
 */

import { sameEdge } from '../../engine';
import type { PlayerIndex } from '../../game/protocol';
import type { Sandbox } from '../../game/sandbox';
import type { PlayerSession } from '../../game/session';
import { describeTurn, type App, type GameCtx } from '../app';
import { createBoard, describePieces, type BoardPiece, type EdgeShade } from '../boardView';
import { h, icon, toast } from '../dom';
import { ICONS } from '../icons';
import { createPieceEditor } from '../pieceEditor';
import { spellOverlays } from '../spellVisual';
import '../sandbox.css';

/** Bandeau fixe en haut de l'écran de jeu. */
export function sandboxBanner(): HTMLElement {
  return h('div', { class: 'sandbox-banner', role: 'status' }, h('strong', null, 'MODE TEST'), h('span', null, 'partie non enregistrée'));
}

function toggle(label: string, hint: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
  return h(
    'label',
    { class: 'sbx-toggle' },
    h('input', { type: 'checkbox', checked, onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked) }),
    h('span', null, h('strong', null, label), h('small', { class: 'muted' }, hint)),
  );
}

/** Contenu de l'onglet « Test ». */
export function sandboxTab(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const sb = ctx.sandbox;
  if (!sb) return h('div', { class: 'tab-content' });
  if (sb.edit) return editView(app, sb);
  const started = session.state.log.length > 0;
  const robotLabel = (k: number) => sb.nameOfSlot(k);

  const settings = h(
    'div',
    { class: 'card sbx-card' },
    toggle('Voir la grille du robot', 'Ses vraies pièces et le trajet réel des lasers.', sb.showGrid, (v) => {
      sb.showGrid = v;
      app.render();
    }),
    toggle('Robot passe son tour', 'Le robot ne joue pas : tu rejoues tout de suite.', sb.botsPass, (v) => {
      sb.botsPass = v;
      sb.poke();
      app.render();
    }),
    h(
      'div',
      { class: 'field' },
      h('span', null, 'Robots'),
      h(
        'div',
        { class: 'segmented', role: 'group', 'aria-label': 'Nombre de robots' },
        ...([1, 2, 3] as const).map((n) =>
          h('button', { class: `seg ${sb.robots === n ? 'active' : ''}`, 'aria-pressed': sb.robots === n ? 'true' : 'false', onclick: () => void app.sandboxSetRobots(n) }, String(n)),
        ),
      ),
      h('small', { class: 'muted' }, sb.robots === 1 ? 'Partie à 2 joueurs.' : `Partie à ${sb.playerCount} joueurs : les sorts d’ordre des tours (Saut, Inversion…) deviennent possibles.`),
    ),
  );

  const tools = h(
    'div',
    { class: 'sbx-tools' },
    h(
      'button',
      {
        class: 'btn btn-secondary btn-sm',
        onclick: () => {
          sb.openEdit(0);
          app.setUi({ selectedPiece: null });
        },
      },
      icon(ICONS.shapes),
      'Modifier mes pièces',
    ),
    ...sb.bots.map((_, i) =>
      h(
        'button',
        {
          class: 'btn btn-secondary btn-sm',
          onclick: () => {
            sb.openEdit((i + 1) as PlayerIndex);
            app.setUi({ selectedPiece: null });
          },
        },
        icon(ICONS.shapes),
        sb.robots === 1 ? 'Modifier les pièces du robot' : `Pièces de ${robotLabel(i + 1)}`,
      ),
    ),
    h('button', { class: 'btn btn-secondary btn-sm', disabled: !sb.canUndo, onclick: () => app.sandboxUndo() }, icon(ICONS.rotate), 'Annuler le dernier coup'),
    h('button', { class: 'btn btn-secondary btn-sm', onclick: () => void app.sandboxRestart() }, icon(ICONS.dice), started ? 'Recommencer' : 'Nouveau placement du robot'),
  );

  return h(
    'div',
    { class: 'tab-content sandbox' },
    h('h2', { class: 'screen-title' }, 'Mode test'),
    h('p', { class: 'muted small' }, 'Essaie les règles, les sorts et les pièces spéciales. Tous les sorts sont dans ta réserve, ×99 chacun. Rien n’est enregistré.'),
    settings,
    tools,
    sb.showGrid ? h('div', { class: 'sbx-robots' }, ...sb.bots.map((_, i) => robotCard(app, sb, session, (i + 1) as PlayerIndex))) : null,
  );
}

/** Vraie grille d'un robot : pièces, coulées, trajet du tir choisi. */
function robotCard(app: App, sb: Sandbox, me: PlayerSession, k: PlayerIndex): HTMLElement {
  const bot = sb.sessions[k];
  const cat = bot.catalog;
  const name = sb.nameOfSlot(k);
  if (!cat) return h('div', { class: 'card' }, `${name} n’a pas encore placé ses pièces.`);
  const sunk = bot.mySunk;
  const broken = bot.myShieldBroken;
  const received = bot.state.log.filter((e) => e.target === k && e.by !== k);
  const viewed = received.find((e) => e.n === app.ui.viewTurn) ?? received[received.length - 1] ?? null;
  const pieces: BoardPiece[] = [...bot.state.placement]
    .sort((a, b) => Number(sunk.has(b.pieceId)) - Number(sunk.has(a.pieceId)))
    .map((p) => ({ ...p, style: sunk.has(p.pieceId) ? 'sunk' : 'normal', cracked: broken.has(p.pieceId) && !sunk.has(p.pieceId) }));
  const allPaths = viewed?.secret?.paths?.length ? viewed.secret.paths : viewed?.secret?.path?.length ? [viewed.secret.path] : [];
  const paths = allPaths.filter((p) => p.length).map((points) => ({ points }));
  const shades: EdgeShade[] = [];
  if (viewed && viewed.action.kind === 'shot' && viewed.result.kind === 'shot' && !viewed.result.reflected) {
    if (sameEdge(viewed.action.edge, viewed.result.exit)) shades.push({ edge: viewed.action.edge, kind: 'both-last' });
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
  const board = createBoard({
    catalog: cat,
    gutter: 'labels',
    label: `Vraie grille de ${name}`,
    description: describePieces(bot.state.placement, cat, sunk),
    pieces,
    paths,
    edgeShades: shades,
    overlays: viewed ? spellOverlays(viewed, cat.size) : [],
  });
  const total = bot.state.placement.length;
  const alive = total - bot.state.placement.filter((p) => sunk.has(p.pieceId)).length;
  return h(
    'section',
    { class: 'card sbx-robot' },
    h('div', { class: 'sbx-robot-head' }, h('strong', null, `Grille de ${name}`), h('span', { class: 'tag tag-muted' }, `${alive}/${total} à flot`)),
    board.root,
    viewed ? h('p', { class: 'muted small' }, `Tir n°${received.indexOf(viewed) + 1} : ${me.nameOf(viewed.by)} ${describeTurn(viewed, me)}`) : h('p', { class: 'muted small' }, 'Aucun tir reçu pour l’instant.'),
    received.length
      ? h(
          'div',
          { class: 'sbx-shots', role: 'group', 'aria-label': `Tirs reçus par ${name}` },
          ...received.map((e, i) => h('button', { class: `btn btn-sm ${e === viewed ? 'btn-primary' : 'btn-secondary'}`, 'aria-pressed': e === viewed ? 'true' : 'false', onclick: () => app.setUi({ viewTurn: e.n }) }, String(i + 1))),
        )
      : null,
  );
}

/** Éditeur de pièces (les miennes ou celles d'un robot) : seules les pièces à flot bougent. */
function editView(app: App, sb: Sandbox): HTMLElement {
  const edit = sb.edit!;
  const owner = edit.owner;
  const who = owner === 0 ? 'mes pièces' : `les pièces de ${sb.nameOfSlot(owner)}`;
  const { cat, sunk } = sb.layoutOf(owner);
  const fixed: BoardPiece[] = sunk.map((p) => ({ ...p, style: 'sunk' as const }));
  const aliveIds = sb.sessions[owner].state.placement.filter((p) => !sunk.some((s) => s.pieceId === p.pieceId)).map((p) => p.pieceId);
  const editor = createPieceEditor({
    key: `sbx-${owner}-${sb.sessions[owner].state.gameId}`,
    catalog: cat,
    board: { gutter: 'labels', label: owner === 0 ? 'Ma grille' : `Grille de ${sb.nameOfSlot(owner)}`, description: describePieces(edit.draft, cat) },
    placements: edit.draft,
    fixed,
    trayIds: aliveIds,
    trayTitle: 'Pièces à reposer',
    selectedId: app.ui.selectedPiece,
    isValid: (ps) => sb.validEdit(owner, ps),
    onCommit: (ps) => {
      edit.draft = ps;
      app.render();
    },
    onSelect: (id) => app.setUi({ selectedPiece: id }),
    setDragging: (d) => app.setDragging(d),
  });
  const ok = sb.canApplyEdit();
  return h(
    'div',
    { class: 'tab-content sandbox' },
    h('h2', { class: 'screen-title' }, `Modifier ${who}`),
    h('p', { class: 'muted small' }, `Déplace ou fais pivoter ${owner === 0 ? 'tes' : 'ses'} pièces à flot, avec les règles de placement normales. Les pièces coulées (en gris) restent en place.`),
    editor,
    h(
      'div',
      { class: 'btn-row' },
      h(
        'button',
        {
          class: 'btn btn-secondary',
          onclick: () => {
            sb.edit = null;
            app.setUi({ selectedPiece: null });
          },
        },
        'Annuler',
      ),
      h(
        'button',
        {
          class: 'btn btn-primary',
          disabled: !ok,
          onclick: () => {
            if (sb.applyEdit()) toast('Pièces déplacées.', 'ok', 1800);
            else toast('La partie a changé : recommence la modification.', 'warn', 2500);
            app.setUi({ selectedPiece: null });
          },
        },
        icon(ICONS.check),
        ok ? 'Valider' : 'Pose toutes les pièces',
      ),
    ),
  );
}
