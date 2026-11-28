/**
 * Éditeur d'avatar : aperçu en grand en direct, onglets, rangées de choix avec miniatures,
 * bouton « Au hasard » et « Annuler » (retour à l'état précédent).
 *
 * Clavier : les onglets se parcourent aux flèches (Début et Fin aussi), chaque choix est un bouton.
 * Les changements sont appliqués EN PLACE (aperçu, aria-pressed, miniatures) : le focus et le défilement
 * ne sont jamais perdus pendant qu'on essaie des variantes.
 */

import {
  AVATAR_OPTIONS, EARS_LABELS, describeAvatar, optionLabel, randomAvatar, relevantFields, withSpecies,
  type Avatar, type AvatarField,
} from '../game/avatar';
import { avatarSvg, AVATAR_SWATCH } from './avatarSvg';
import { h, icon } from './dom';
import { ICONS } from './icons';
import { PI, choiceGrid, type ChoiceGrid, type ChoiceItem } from './profileUi';

type TabId = 'espece' | 'visage' | 'yeux' | 'bouche' | 'accessoires' | 'fond';

const TABS: { id: TabId; label: string }[] = [
  { id: 'espece', label: 'Espèce' },
  { id: 'visage', label: 'Visage' },
  { id: 'yeux', label: 'Yeux' },
  { id: 'bouche', label: 'Bouche' },
  { id: 'accessoires', label: 'Accessoires' },
  { id: 'fond', label: 'Fond' },
];

const TAB_FIELDS: Record<TabId, AvatarField[]> = {
  espece: ['species'],
  visage: ['face', 'skin', 'hair', 'hairColor', 'beard', 'fur', 'pattern', 'ears'],
  yeux: ['eyes', 'eyeColor'],
  bouche: ['mouth', 'cheeks'],
  accessoires: ['hat', 'eyewear', 'neck', 'accColor'],
  fond: ['bgShape', 'bgColor', 'bgPattern', 'outfit'],
};

const FIELD_TITLE: Record<AvatarField, string> = {
  species: 'Espèce', face: 'Forme du visage', skin: 'Teinte de peau', hair: 'Coiffure', hairColor: 'Couleur des cheveux', beard: 'Barbe et moustache',
  fur: 'Couleur du pelage', pattern: 'Motif', ears: 'Forme des oreilles', eyes: 'Yeux', eyeColor: 'Couleur des yeux', mouth: 'Bouche', cheeks: 'Joues',
  hat: 'Couvre-chef', eyewear: 'Lunettes et cache-œil', neck: 'Cou', accColor: 'Couleur des accessoires', outfit: 'Couleur de la tenue',
  bgShape: 'Forme du fond', bgColor: 'Couleur du fond', bgPattern: 'Motif du fond',
};

/** Champs affichés en pastilles de couleur plutôt qu'en miniatures du personnage. */
const SWATCH_FIELDS = new Set<AvatarField>(['skin', 'hairColor', 'fur', 'eyeColor', 'accColor', 'outfit', 'bgColor']);

const UNDO_LIMIT = 40;

export interface AvatarEditor {
  el: HTMLElement;
  /** Place le focus sur le premier onglet (à l'ouverture de l'écran). */
  focus(): void;
}

export function renderAvatarEditor(opts: { avatar: Avatar; onChange(a: Avatar): void; onDone(): void }): AvatarEditor {
  let avatar: Avatar = { ...opts.avatar };
  const undo: Avatar[] = [];
  let tab: TabId = 'espece';
  let grids: { field: AvatarField; grid: ChoiceGrid }[] = [];

  const preview = h('div', { class: 'ed-preview av-live fr-live' });
  const desc = h('p', { class: 'ed-desc muted small' });
  const live = h('p', { class: 'sr-only', role: 'status', 'aria-live': 'polite' });
  const undoBtn = h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => doUndo() }, icon(PI.undo), 'Annuler');
  const diceBtn = h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => randomize() }, icon(ICONS.dice), 'Au hasard');
  const doneBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => opts.onDone() }, icon(PI.check), 'Terminé');
  const panel = h('div', { class: 'ed-panel', role: 'tabpanel' });
  const tabsEl = h('div', { class: 'ed-tabs', role: 'tablist', 'aria-label': 'Parties de l’avatar' });
  const scrollEl = h('main', { class: 'scroll ed-scroll' }, panel, live);
  const tabButtons = new Map<TabId, HTMLButtonElement>();

  function paintPreview(): void {
    preview.innerHTML = avatarSvg(avatar, { size: 168, uid: 'edit', className: 'ed-avatar' });
    const d = describeAvatar(avatar).replace('Avatar : ', '');
    desc.textContent = d.charAt(0).toUpperCase() + d.slice(1);
    undoBtn.disabled = undo.length === 0;
  }

  /** Miniature d'un choix : le personnage actuel avec ce champ changé, ou une pastille de couleur. */
  function thumb(field: AvatarField, id: string): string {
    if (SWATCH_FIELDS.has(field)) {
      const hex = AVATAR_SWATCH[field]?.[id] ?? '#ccc';
      return `<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" focusable="false"><circle cx="20" cy="20" r="16" fill="${hex}" stroke="#2b2233" stroke-width="3"/><path d="M11 14a11 11 0 0 1 9-5" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="2.4" stroke-linecap="round"/></svg>`;
    }
    const next = field === 'species' ? withSpecies(avatar, id) : { ...avatar, [field]: id };
    return avatarSvg(next, { size: 52, label: null });
  }

  function itemsFor(field: AvatarField): ChoiceItem[] {
    return AVATAR_OPTIONS[field].map((o) => ({
      id: o.id,
      label: field === 'ears' ? (EARS_LABELS[avatar.species]?.[o.id === 'a' ? 0 : 1] ?? o.label) : o.label,
      visual: () => thumb(field, o.id),
    }));
  }

  function setField(field: AvatarField, id: string): void {
    if (avatar[field] === id) return;
    commit(field === 'species' ? withSpecies(avatar, id) : { ...avatar, [field]: id });
    live.textContent = field === 'species' ? `Espèce : ${optionLabel(field, id)}` : `${FIELD_TITLE[field]} : ${optionLabel(field, id)}`;
    if (field === 'species') {
      buildPanel(); // les rangées affichées dépendent de l'espèce
      // Le panneau est reconstruit : le bouton choisi est un nouveau bouton, on lui redonne le focus.
      const grid = grids.find((g) => g.field === field)?.grid;
      const at = AVATAR_OPTIONS[field].findIndex((o) => o.id === id);
      (grid?.el.querySelectorAll('button')[at] as HTMLElement | undefined)?.focus();
    }
  }

  function commit(next: Avatar): void {
    undo.push(avatar);
    if (undo.length > UNDO_LIMIT) undo.shift();
    avatar = next;
    opts.onChange(avatar);
    refresh();
  }

  function refresh(): void {
    paintPreview();
    for (const g of grids) {
      g.grid.update(avatar[g.field]);
      g.grid.refresh();
    }
  }

  function doUndo(): void {
    const prev = undo.pop();
    if (!prev) return;
    const speciesChanged = prev.species !== avatar.species;
    avatar = prev;
    opts.onChange(avatar);
    if (speciesChanged) buildPanel();
    refresh();
    live.textContent = 'Retour à l’état précédent';
  }

  function randomize(): void {
    commit(randomAvatar(Math.random));
    buildPanel();
    refresh();
    live.textContent = 'Nouvel avatar tiré au hasard';
  }

  function buildPanel(): void {
    const keep = new Set<AvatarField>(['species', ...relevantFields(avatar.species)]); // l'espèce est toujours proposée
    const fields = TAB_FIELDS[tab].filter((f) => keep.has(f));
    grids = [];
    const rows = fields.map((f) => {
      const grid = choiceGrid({
        label: FIELD_TITLE[f],
        items: itemsFor(f),
        current: avatar[f],
        className: SWATCH_FIELDS.has(f) ? 'swatches' : '',
        showLabels: !SWATCH_FIELDS.has(f),
        onPick: (id) => setField(f, id),
      });
      grids.push({ field: f, grid });
      return h('section', { class: 'ed-row' }, h('h3', { class: 'ed-row-title' }, FIELD_TITLE[f]), grid.el);
    });
    panel.replaceChildren(...rows);
    panel.setAttribute('aria-labelledby', `edtab-${tab}`);
  }

  function selectTab(id: TabId, focus: boolean): void {
    tab = id;
    for (const [tid, b] of tabButtons) {
      b.setAttribute('aria-selected', tid === id ? 'true' : 'false');
      b.tabIndex = tid === id ? 0 : -1;
    }
    buildPanel();
    scrollEl.scrollTop = 0;
    if (focus) tabButtons.get(id)?.focus();
  }

  TABS.forEach((t, i) => {
    const b = h(
      'button',
      {
        type: 'button',
        class: 'ed-tab',
        role: 'tab',
        id: `edtab-${t.id}`,
        'aria-selected': t.id === tab ? 'true' : 'false',
        tabindex: t.id === tab ? 0 : -1,
        onclick: () => selectTab(t.id, false),
        onkeydown: (e: Event) => {
          const k = (e as KeyboardEvent).key;
          let n = -1;
          if (k === 'ArrowRight') n = (i + 1) % TABS.length;
          else if (k === 'ArrowLeft') n = (i - 1 + TABS.length) % TABS.length;
          else if (k === 'Home') n = 0;
          else if (k === 'End') n = TABS.length - 1;
          if (n >= 0) {
            e.preventDefault();
            selectTab(TABS[n].id, true);
          }
        },
      },
      t.label,
    );
    tabButtons.set(t.id, b);
    tabsEl.append(b);
  });

  const el = h(
    'div',
    { class: 'screen avatar-editor' },
    h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': 'Retour au profil', onclick: () => opts.onDone() }, icon(ICONS.chevronLeft)), h('h1', { class: 'grow' }, 'Mon avatar'), h('span', { class: 'icon-btn placeholder', 'aria-hidden': 'true' })),
    h('div', { class: 'ed-head' }, h('div', { class: 'ed-stage' }, preview, desc), tabsEl),
    scrollEl,
    h('div', { class: 'ed-actions' }, diceBtn, undoBtn, doneBtn),
  );
  paintPreview();
  buildPanel();
  return { el, focus: () => tabButtons.get(tab)?.focus() };
}
