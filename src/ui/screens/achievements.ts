/**
 * Page Succès : grille de badges (rareté, progression chiffrée, date de déblocage, récompense),
 * filtres Tous, Débloqués, Verrouillés. Écran sans état serveur : reçoit les succès calculés.
 */

import { RARITY_LABEL, type AchievementState } from '../../game/achievements';
import { cosmeticName } from '../../game/cosmetics';
import { badgeSvg, RARITY_COLORS } from '../badgeSvg';
import { h, icon } from '../dom';
import { ICONS } from '../icons';
import { dateShort, fmt, progressBar } from '../profileUi';

type Filter = 'all' | 'done' | 'todo';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'Tous' },
  { id: 'done', label: 'Débloqués' },
  { id: 'todo', label: 'Verrouillés' },
];

const KIND = { frame: 'Cadre', banner: 'Bannière', title: 'Titre' } as const;

export function rewardLabel(s: AchievementState): string {
  const r = s.def.reward;
  return `${KIND[r.kind]} ${r.kind === 'title' ? '« ' + cosmeticName(r.kind, r.id) + ' »' : cosmeticName(r.kind, r.id)}`;
}

function card(s: AchievementState, index: number): HTMLElement {
  const d = s.def;
  const col = RARITY_COLORS[d.rarity];
  const progressText = `${fmt(s.progress)}/${fmt(d.target)}`;
  return h(
    'li',
    { class: `ach-card rarity-${d.rarity}${s.unlocked ? ' is-done' : ' is-todo'}` },
    h('span', { class: 'ach-badge', html: badgeSvg(d.glyph, d.rarity, { size: 64, locked: !s.unlocked, uid: `ach${index}` }) }),
    h(
      'div',
      { class: 'ach-body' },
      h('h3', { class: 'ach-name' }, d.name),
      h('span', { class: 'ach-rarity', style: { background: col.bg, color: col.ink } }, RARITY_LABEL[d.rarity]),
      h('p', { class: 'ach-desc' }, d.desc),
      s.unlocked
        ? h('p', { class: 'ach-status ok-text' }, s.at !== null ? `Débloqué le ${dateShort(s.at)}` : 'Débloqué')
        : h(
            'div',
            { class: 'ach-progress' },
            progressBar(s.progress / d.target, `Progression : ${progressText}`, 'ach-bar'),
            h('span', { class: 'ach-count' }, progressText),
          ),
      h('p', { class: 'ach-reward' }, h('span', { class: 'muted' }, 'Récompense : '), rewardLabel(s)),
    ),
  );
}

export function renderAchievements(opts: { states: AchievementState[]; onBack(): void; backLabel?: string }): HTMLElement {
  const { states } = opts;
  const done = states.filter((s) => s.unlocked).length;
  let filter: Filter = 'all';
  const list = h('ul', { class: 'ach-grid' });
  const empty = h('p', { class: 'muted center ach-empty', hidden: true });
  const buttons = new Map<Filter, HTMLButtonElement>();

  function paint(): void {
    const shown = states.filter((s) => (filter === 'all' ? true : filter === 'done' ? s.unlocked : !s.unlocked));
    list.replaceChildren(...shown.map((s) => card(s, states.indexOf(s))));
    empty.hidden = shown.length > 0;
    empty.textContent = filter === 'done' ? 'Aucun succès débloqué pour l’instant. Joue une partie, ou fais le tutoriel.' : 'Tout est débloqué, bravo !';
    for (const [id, b] of buttons) b.setAttribute('aria-pressed', id === filter ? 'true' : 'false');
  }

  const seg = h(
    'div',
    { class: 'segmented ach-filters', role: 'group', 'aria-label': 'Filtrer les succès' },
    ...FILTERS.map((f) => {
      const b = h('button', { type: 'button', class: 'seg', 'aria-pressed': f.id === filter ? 'true' : 'false', onclick: () => ((filter = f.id), paint()) }, f.label);
      buttons.set(f.id, b);
      return b;
    }),
  );

  const el = h(
    'div',
    { class: 'screen achievements' },
    h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': opts.backLabel ?? 'Retour', onclick: opts.onBack }, icon(ICONS.chevronLeft)), h('h1', { class: 'grow' }, 'Succès'), h('span', { class: 'icon-btn placeholder', 'aria-hidden': 'true' })),
    h(
      'main',
      { class: 'scroll' },
      h('div', { class: 'ach-summary' }, h('strong', null, `${done} sur ${states.length} débloqués`), progressBar(states.length ? done / states.length : 0, `${done} succès débloqués sur ${states.length}`, 'ach-bar')),
      seg,
      list,
      empty,
    ),
  );
  paint();
  return el;
}
