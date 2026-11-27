/**
 * Affichage des modes de jeu : étiquette en haut de l'écran, compteurs (munitions, score),
 * fiche courte pour le salon, et filtre d'affichage du Brouillard.
 * Les règles et les textes viennent de src/engine/modes.ts.
 */

import { MODE_PARAMS, ammoLeft, isListedAt, modeDef, sunkBy, type FogLevel } from '../engine/modes';
import type { PlayerIndex } from '../game/protocol';
import type { PlayerSession, TurnEntry } from '../game/session';
import { h } from './dom';
import { playerChip } from './screens/game';
import { spellName } from './spellText';

/** Étiquette du mode (rien en Standard) et compteurs utiles au mode. */
export function modeBar(session: PlayerSession): HTMLElement | null {
  const mode = session.state.gameMode;
  if (mode === 'standard') return null;
  const log = session.state.log;
  const players = session.state.players.map((_, i) => i as PlayerIndex).filter((i) => session.isAlive(i));
  const chips: HTMLElement[] = [];
  if (mode === 'ammo') {
    for (const i of players) chips.push(h('span', { class: 'mode-chip', title: `${session.nameOf(i)} : ${ammoLeft(log, i, session.gridSize)} tirs restants` }, playerChip(session, i, { name: false, small: true }), `${ammoLeft(log, i, session.gridSize)}`));
  } else if (mode === 'race3') {
    for (const i of players) chips.push(h('span', { class: 'mode-chip', title: `${session.nameOf(i)} : ${sunkBy(log, i)} pièces coulées` }, playerChip(session, i, { name: false, small: true }), `${sunkBy(log, i)}/${MODE_PARAMS.raceTarget}`));
  }
  return h('div', { class: `mode-bar mode-${mode}`, role: 'status' }, h('span', { class: 'tag tag-mode' }, modeDef(mode).name), mode === 'ammo' ? h('span', { class: 'muted small' }, 'tirs restants') : null, ...chips);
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

/** Brouillard : texte d'un sort public dont la cible est cachée. */
export function fogOrderText(e: TurnEntry, session: PlayerSession): string {
  const a = e.action;
  if (a.kind !== 'spell') return '';
  const me = session.state.me;
  switch (a.spell) {
    case 'freeze':
      return e.target === me && e.by !== me ? `Gel : tu sautes ton prochain tour ; ${session.nameOf(e.by)} rejoue tout de suite` : 'Gel : il rejoue tout de suite, un joueur saute son prochain tour';
    case 'relay':
      return a.who === me ? 'Relais : tu joues juste après' : 'Relais : un joueur désigné joue juste après';
    case 'divert':
      return a.who === me ? 'Diversion : le joueur suivant doit te viser' : 'Diversion : le joueur suivant doit viser un joueur désigné';
    case 'revive':
      return 'Résurrection : une pièce revient en jeu à un emplacement secret';
    default:
      return spellName(a.spell);
  }
}

export interface ShownTurn {
  e: TurnEntry;
  level: FogLevel;
}

/** Tours à afficher dans l'historique : en Brouillard, seulement les miens, les éliminations et les sorts publics. */
export function shownTurns(session: PlayerSession, entries: TurnEntry[]): ShownTurn[] {
  const out: ShownTurn[] = [];
  for (const e of entries) {
    const level = session.fogOf(e);
    if (!isListedAt(session.gameMode, level)) continue;
    out.push({ e, level });
  }
  return out;
}
