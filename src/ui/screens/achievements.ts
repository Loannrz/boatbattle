/**
 * Page Succès : 134 succès rangés en catégories repliables (<details>), avec compteur global et par
 * catégorie, progression vers le prochain palier, filtres Tous, Débloqués, Verrouillés. Les succès
 * secrets cachent leur description (« ??? ») tant qu'ils ne sont pas débloqués. Écran sans état
 * serveur : reçoit les succès calculés.
 */

import '../achievements.css';
import { CATEGORIES, RARITY_LABEL, type AchievementState, type CategoryId } from '../../game/achievements';
import { cosmeticName } from '../../game/cosmetics';
import { badgeSvg, RARITY_COLORS } from '../badgeSvg';
import { h, icon } from '../dom';
import { ICONS } from '../icons';
import { headIcon } from '../headIcon';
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
  if (!r) return 'Aucune';
  return `${KIND[r.kind]} ${r.kind === 'title' ? '« ' + cosmeticName(r.kind, r.id) + ' »' : cosmeticName(r.kind, r.id)}`;
}

/** Le palier non débloqué le plus avancé (compteur à plusieurs étapes, secrets exclus), ou null. */
export function nextMilestone(states: readonly AchievementState[]): AchievementState | null {
  let best: AchievementState | null = null;
  for (const s of states) {
    if (s.unlocked || s.def.secret || s.def.target <= 1 || s.progress <= 0) continue;
    if (!best || s.progress / s.def.target > best.progress / best.def.target) best = s;
  }
  return best;
}

const milestoneText = (s: AchievementState) => `${s.def.name} : ${fmt(s.progress)}/${fmt(s.def.target)}`;

function card(s: AchievementState, index: number): HTMLElement {
  const d = s.def;
  const col = RARITY_COLORS[d.rarity];
  const progressText = `${fmt(s.progress)}/${fmt(d.target)}`;
  const hidden = d.secret === true && !s.unlocked;
  return h(
    'li',
    { class: `ach-card rarity-${d.rarity}${s.unlocked ? ' is-done' : ' is-todo'}${hidden ? ' is-secret' : ''}` },
    h('span', { class: 'ach-badge', html: badgeSvg(d.glyph, d.rarity, { size: 64, locked: !s.unlocked, uid: `ach${index}` }) }),
    h(
      'div',
      { class: 'ach-body' },
      h('h3', { class: 'ach-name' }, d.name),
      h('span', { class: 'ach-rarity', style: { background: col.bg, color: col.ink } }, RARITY_LABEL[d.rarity]),
      d.secret ? h('span', { class: 'ach-secret-tag' }, 'Secret') : null,
      h('p', { class: 'ach-desc' }, hidden ? '???' : d.desc),
      s.unlocked
        ? h('p', { class: 'ach-status ok-text' }, s.at !== null ? `Débloqué le ${dateShort(s.at)}` : 'Débloqué')
        : hidden
          ? null
          : d.target > 1
            ? h('div', { class: 'ach-progress' }, progressBar(s.progress / d.target, `Progression : ${progressText}`, 'ach-bar'), h('span', { class: 'ach-count' }, progressText))
            : h('p', { class: 'ach-status muted' }, 'Pas encore débloqué'),
      d.reward ? h('p', { class: 'ach-reward' }, h('span', { class: 'muted' }, 'Récompense : '), rewardLabel(s)) : null,
    ),
  );
}

export function renderAchievements(opts: { states: AchievementState[]; onBack(): void; backLabel?: string }): HTMLElement {
  const { states } = opts;
  const done = states.filter((s) => s.unlocked).length;
  let filter: Filter = 'all';
  const buttons = new Map<Filter, HTMLButtonElement>();
  const open = new Set<CategoryId>([CATEGORIES[0].id]);
  const sections = CATEGORIES.map((c) => ({ cat: c, items: states.filter((s) => s.def.cat === c.id) })).filter((x) => x.items.length > 0);
  const sectionBox = h('div', { class: 'ach-sections' });
  const status = h('p', { class: 'muted small ach-status-line', role: 'status' });
  const empty = h('p', { class: 'muted center ach-empty', hidden: true });

  function section(cat: { id: CategoryId; label: string; hint: string }, items: AchievementState[]): HTMLElement | null {
    const shown = items.filter((s) => (filter === 'all' ? true : filter === 'done' ? s.unlocked : !s.unlocked));
    if (shown.length === 0) return null;
    const got = items.filter((s) => s.unlocked).length;
    const next = nextMilestone(items);
    const details = h(
      'details',
      { class: 'ach-cat', ...(open.has(cat.id) ? { open: true } : {}) },
      h(
        'summary',
        { class: 'ach-cat-head' },
        h(
          'span',
          { class: 'ach-cat-title' },
          h('h2', { class: 'ach-cat-name' }, cat.label, h('span', { class: 'ach-chev', 'aria-hidden': 'true' }, '▾')),
          h('span', { class: 'ach-cat-count' }, h('span', { 'aria-hidden': 'true' }, `${got} / ${items.length}`), h('span', { class: 'sr-only' }, `${got} débloqués sur ${items.length}`)),
        ),
        progressBar(got / items.length, `${cat.label} : ${got} sur ${items.length}`, 'ach-bar'),
        h('small', { class: 'muted ach-cat-next' }, got === items.length ? 'Catégorie terminée' : next ? `Prochain palier : ${milestoneText(next)}` : cat.hint),
      ),
      h('ul', { class: 'ach-grid' }, ...shown.map((s) => card(s, states.indexOf(s)))),
    );
    details.addEventListener('toggle', () => {
      if (details.open) open.add(cat.id);
      else open.delete(cat.id);
    });
    return details;
  }

  function paint(): void {
    const els = sections.map((x) => section(x.cat, x.items)).filter((x): x is HTMLElement => x !== null);
    sectionBox.replaceChildren(...els);
    empty.hidden = els.length > 0;
    empty.textContent = filter === 'done' ? 'Aucun succès débloqué pour l’instant. Joue une partie, ou fais le tutoriel.' : 'Tout est débloqué, bravo !';
    const n = states.filter((s) => (filter === 'all' ? true : filter === 'done' ? s.unlocked : !s.unlocked)).length;
    status.textContent = `${n} succès affichés`;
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

  const near = nextMilestone(states);
  const el = h(
    'div',
    { class: 'screen achievements' },
    h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': opts.backLabel ?? 'Retour', onclick: opts.onBack }, icon(ICONS.chevronLeft)), h('h1', { class: 'grow' }, headIcon('Succès'), 'Succès'), h('span', { class: 'icon-btn placeholder', 'aria-hidden': 'true' })),
    h(
      'main',
      { class: 'scroll' },
      h(
        'div',
        { class: 'ach-summary' },
        h('p', { class: 'ach-total' }, h('strong', null, `${done} / ${states.length}`), h('span', { class: 'muted' }, ' succès débloqués')),
        progressBar(states.length ? done / states.length : 0, `${done} succès débloqués sur ${states.length}`, 'ach-bar'),
        near ? h('small', { class: 'muted' }, `Le plus avancé : ${milestoneText(near)}`) : null,
      ),
      seg,
      status,
      sectionBox,
      empty,
    ),
  );
  paint();
  return el;
}
