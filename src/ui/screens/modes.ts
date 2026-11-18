/**
 * Réglages > Mode de jeu : liste des modes et fiche détaillée de chacun.
 * Tout le contenu vient de src/engine/modes.ts (définition unique).
 */

import { MODES, modeDef, type GameModeId, type PlayContext } from '../../engine/modes';
import { h, icon, toast } from '../dom';
import { ICONS } from '../icons';
import { gameModeSetting, saveGameMode } from '../library';

const CONTEXT_LABEL: Record<PlayContext, string> = {
  online: 'Plusieurs téléphones',
  local: 'Se passer le téléphone',
  bot: 'Contre le robot',
};
const CONTEXTS: PlayContext[] = ['online', 'local', 'bot'];

export function playersText(min: number, max: number): string {
  return min === max ? `${min} joueurs` : `${min} à ${max} joueurs`;
}

/** Section « Mode de jeu » de l'accueil des Réglages : une ligne par mode. */
export function modesSection(open: (id: GameModeId) => void): HTMLElement {
  const current = gameModeSetting();
  return h(
    'section',
    { class: 'paper-card modes-settings' },
    h('h2', { class: 'section-title' }, 'Mode de jeu'),
    h('p', { class: 'muted small' }, 'Touche un mode pour lire ses règles. En multijoueur, le mode de l’hôte s’applique à tout le monde.'),
    h(
      'ul',
      { class: 'mode-list' },
      ...MODES.map((m) =>
        h(
          'li',
          null,
          h(
            'button',
            { class: `mode-row${m.id === current ? ' active' : ''}`, onclick: () => open(m.id) },
            h('span', { class: 'set-name' }, h('strong', null, m.name), h('small', null, m.summary)),
            m.id === current ? h('span', { class: 'tag tag-ok' }, 'Choisi') : null,
            icon(ICONS.chevronRight),
          ),
        ),
      ),
    ),
  );
}

/** Fiche détaillée d'un mode, avec le bouton « Choisir ce mode ». */
export function modeSheet(id: GameModeId, onChanged: () => void): HTMLElement {
  const d = modeDef(id);
  const current = gameModeSetting() === id;
  const list = (items: string[]) => h('ul', { class: 'mode-points' }, ...items.map((t) => h('li', null, t)));
  const unavailable = CONTEXTS.filter((c) => !d.contexts[c]);
  return h(
    'main',
    { class: 'scroll mode-sheet' },
    h('h2', { class: 'screen-title' }, d.name),
    h('p', { class: 'muted' }, d.summary),
    h('h3', null, 'But'),
    h('p', null, d.goal),
    h('h3', null, 'Règles'),
    list(d.rules),
    h('h3', null, 'Ce que chacun voit'),
    list(d.sees),
    h('h3', null, 'Joueurs'),
    h('p', null, playersText(d.minPlayers, d.maxPlayers)),
    h('h3', null, 'Où jouer'),
    h(
      'ul',
      { class: 'mode-points' },
      ...CONTEXTS.map((c) => h('li', null, h('strong', null, CONTEXT_LABEL[c]), d.contexts[c] ? ' : oui' : ` : non. ${d.unavailable[c] ?? ''}`)),
    ),
    unavailable.length ? h('p', { class: 'muted small' }, 'Dans ces cas, la partie se joue en Standard, sans rien à régler.') : null,
    h(
      'button',
      {
        class: 'btn btn-primary btn-lg',
        disabled: current,
        onclick: () => {
          saveGameMode(id);
          toast(`Mode choisi : ${d.name}`, 'ok');
          onChanged();
        },
      },
      icon(ICONS.check),
      current ? 'Mode choisi' : 'Choisir ce mode',
    ),
  );
}
