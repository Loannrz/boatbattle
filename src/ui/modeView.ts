/**
 * Affichage des modes de jeu : étiquette en haut de l'écran, compteurs (munitions, score),
 * fiche courte pour le salon, et filtre d'affichage du Brouillard.
 * Les règles et les textes viennent de src/engine/modes.ts.
 */

import { TEAMS, ammoLeft, isListedAt, modeDef, raceTargetFor, sunkBy, teamOf, type FogLevel } from '../engine';
import type { PlayerIndex } from '../game/protocol';
import type { PlayerSession, TurnEntry } from '../game/session';
import { h } from './dom';
import { pieceName } from './pieceEditor';
import { playerChip } from './screens/game';
import './modes.css';

/** Équipes 2 contre 2 : couleur de chaque équipe (Corail, Lagon), lisible sur tous les thèmes. */
export const TEAM_COLORS = ['#E8684A', '#2A9DB5'] as const;

/** Étiquette d'une équipe (nom sur sa couleur). */
export function teamTag(team: 0 | 1, short = false): HTMLElement {
  return h('span', { class: `tag team-tag team-${team}` }, short ? TEAMS[team].short : TEAMS[team].name);
}

/** Équipes : l'équipe de `p`, ou null dans les autres modes. */
export function teamOfIn(session: PlayerSession, p: PlayerIndex): 0 | 1 | null {
  return session.gameMode === 'teams' ? teamOf(p) : null;
}

/** Étiquette du mode (rien en Standard) et compteurs utiles au mode. */
export function modeBar(session: PlayerSession): HTMLElement | null {
  const mode = session.state.gameMode;
  if (mode === 'standard') return null;
  const log = session.state.log;
  const all = session.state.players.map((_, i) => i as PlayerIndex);
  const players = all.filter((i) => session.isAlive(i));
  const chips: (HTMLElement | null)[] = [];
  const chip = (i: PlayerIndex, text: string, title: string) => h('span', { class: 'mode-chip', title: `${session.nameOf(i)} : ${title}` }, playerChip(session, i, { name: false, small: true }), text);
  let note: string | null = null;
  const target = raceTargetFor(mode);
  if (mode === 'ammo') {
    for (const i of players) chips.push(chip(i, `${ammoLeft(log, i, session.gridSize)}`, `${ammoLeft(log, i, session.gridSize)} tirs restants`));
    note = 'tirs restants';
  } else if (target > 0) {
    // Course aux 3, Blitz : pièces coulées sur l'objectif
    for (const i of players) chips.push(chip(i, `${sunkBy(log, i)}/${target}`, `${sunkBy(log, i)} pièces coulées`));
    if (mode === 'blitz' && session.turnLimit > 0) note = `${session.turnLimit} s par tour`;
  } else if (mode === 'points') {
    // Chasse aux points : tout le monde a des points, éliminés compris
    for (const i of all) {
      const pts = session.pointsOf(i) ?? 0;
      const left = session.turnsLeftOf(i) ?? 0;
      chips.push(chip(i, `${pts} pt${pts > 1 ? 's' : ''} · ${left}`, `${pts} point${pts > 1 ? 's' : ''}, ${left} tour${left > 1 ? 's' : ''} restant${left > 1 ? 's' : ''}`));
    }
    note = 'points · tours restants';
  } else if (mode === 'admiral') {
    const id = session.admiral;
    const cat = session.catalog;
    if (id && cat && session.state.ready) chips.push(h('span', { class: 'mode-chip admiral-chip', title: 'Ton vaisseau amiral (toi seul le sais)' }, h('span', { class: 'admiral-star', 'aria-hidden': 'true' }, '★'), `Ton amiral : ${pieceName(id, cat)}`));
  } else if (mode === 'teams') {
    for (const team of [0, 1] as const) {
      const members = all.filter((i) => teamOf(i) === team);
      chips.push(h('span', { class: `mode-chip team-group team-${team}` }, teamTag(team, true), ...members.map((i) => playerChip(session, i, { name: false, small: true }))));
    }
  }
  return h('div', { class: `mode-bar mode-${mode}`, role: 'status' }, h('span', { class: 'tag tag-mode' }, modeDef(mode).name), note ? h('span', { class: 'muted small' }, note) : null, ...chips);
}

/** Fiche courte du mode (salon, acceptation du jeu) : nom, résumé, règles. */
export function modeCard(session: PlayerSession): HTMLElement {
  const d = modeDef(session.state.gameMode);
  return h(
    'div',
    { class: 'paper-card mode-card' },
    h('div', { class: 'card-label' }, 'Mode de jeu'),
    h('strong', null, d.name),
    h('p', { class: 'muted small' }, d.summary),
    d.id === 'standard' ? null : h('ul', { class: 'mode-points small' }, ...d.rules.slice(0, 4).map((t) => h('li', null, t))),
  );
}

export interface ShownTurn {
  e: TurnEntry;
  level: FogLevel;
}

/** Tours à afficher dans l'historique : en Brouillard, seulement mes tours, les tours passés et les éliminations. */
export function shownTurns(session: PlayerSession, entries: TurnEntry[]): ShownTurn[] {
  const out: ShownTurn[] = [];
  for (const e of entries) {
    const level = session.fogOf(e);
    if (!isListedAt(session.gameMode, level)) continue;
    out.push({ e, level });
  }
  return out;
}
