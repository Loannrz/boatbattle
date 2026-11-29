/**
 * Styles de partie : liste (utiliser, modifier, renommer, dupliquer, supprimer, réordonner) et éditeur d'un
 * style (mode, joueurs, chrono, sorts, jeu de pièces). Logique dans `src/game/gameStyles.ts`.
 * Écran autonome (gère sa propre navigation interne), comme les Réglages.
 */

import '../gameStyles.css';
import { SPELLS } from '../../engine';
import { MODES, modeAllowed, modeDef, type GameModeId } from '../../engine/modes';
import {
  MAX_STYLE_NAME,
  MAX_STYLES,
  activeStyle,
  createStyle,
  deleteStyle,
  duplicateStyle,
  loadStyles,
  moveStyle,
  renameStyle,
  storeEnv,
  styleSummary,
  updateStyle,
  useStyle,
  type GameStyle,
} from '../../game/gameStyles';
import { SEAT_CHOICES } from '../../game/lobby';
import { TURN_LIMITS, turnLimitLabel } from '../../game/turnClock';
import { confirmBox, h, icon, modal, toast } from '../dom';
import { ICONS, icon3d } from '../icons';
import { store } from '../storage';
import { headIcon } from '../headIcon';
import { playersText } from './modes';
import { renderSettings, setSummary } from './settings';
import { allSets, isBuiltinSet, setErrors } from '../library';

type View = { kind: 'list' } | { kind: 'edit'; id: string; focusName?: boolean } | { kind: 'pieces'; id: string };

/** Fiche de règles d'un mode (fenêtre), lue dans le registre des modes. */
function modeRules(id: GameModeId): HTMLElement {
  const d = modeDef(id);
  const list = (items: string[]) => h('ul', { class: 'mode-points' }, ...items.map((t) => h('li', null, t)));
  return h('div', { class: 'mode-sheet' }, h('p', { class: 'muted' }, d.summary), h('h3', null, 'But'), h('p', null, d.goal), h('h3', null, 'Règles'), list(d.rules), h('h3', null, 'Joueurs'), h('p', null, playersText(d.minPlayers, d.maxPlayers)));
}

/** `start` : 'new' crée d'abord un style (copie du style actif) et ouvre son éditeur. */
export function renderStyles(onBack: () => void, start: 'list' | 'new' = 'list'): HTMLElement {
  const root = h('div', { class: 'screen settings styles-screen' });
  let view: View = { kind: 'list' };
  /** Annonce pour les lecteurs d'écran (réordonnancement…). */
  let liveText = '';
  /** Bouton à refocaliser après un redessin (identifiant `idStyle:action`). */
  let refocus: string | null = null;

  if (start === 'new') {
    const { created } = createStyle(store);
    view = { kind: 'edit', id: created.id, focusName: true };
  }

  const go = (v: View) => {
    view = v;
    liveText = '';
    refocus = null;
    render();
    root.querySelector('.scroll')?.scrollTo(0, 0);
  };

  const header = (title: string, back: () => void) =>
    h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': 'Retour', onclick: back }, icon(ICONS.chevronLeft)), h('h1', null, headIcon(title), title));

  const FOCUSABLE = 'input, select, textarea, button';

  /** Reconstruit l'écran en gardant le défilement et le focus (sauf si on change de vue, voir `go`). */
  function render() {
    const scrollTop = root.querySelector('.scroll')?.scrollTop ?? 0;
    const focusIdx = root.contains(document.activeElement) ? [...root.querySelectorAll(FOCUSABLE)].indexOf(document.activeElement as Element) : -1;
    build();
    const sc = root.querySelector('.scroll');
    if (sc) sc.scrollTop = scrollTop;
    if (refocus) {
      const target = root.querySelector<HTMLElement>(`[data-focus="${refocus}"]:not(:disabled)`) ?? root.querySelector<HTMLElement>(`[data-focus="${refocus.split(':')[0]}:use"]`);
      target?.focus({ preventScroll: false });
      refocus = null;
    } else if (focusIdx >= 0) (root.querySelectorAll(FOCUSABLE)[focusIdx] as HTMLElement | undefined)?.focus({ preventScroll: true });
  }

  function build() {
    if (view.kind === 'list') root.replaceChildren(header('Mes styles de partie', onBack), listView());
    else if (view.kind === 'edit') {
      const id = view.id;
      if (!loadStyles(store).styles.some((s) => s.id === id)) return go({ kind: 'list' });
      root.replaceChildren(header('Modifier le style', () => go({ kind: 'list' })), editView(id, view.focusName === true));
      view = { kind: 'edit', id };
    } else {
      const id = view.id;
      const el = renderSettings(() => go({ kind: 'edit', id }), {
        part: 'pieces',
        current: () => loadStyles(store).styles.find((s) => s.id === id)?.setId ?? '',
        onChoose: (setId) => void updateStyle(store, id, { setId }),
      });
      // l'écran des pièces garde ses propres redessins : on l'insère tel quel, sans boîte (ses enfants se placent dans la nôtre)
      el.className = 'styles-pieces';
      root.replaceChildren(el);
    }
  }

  // ---------- liste ----------
  function listView(): HTMLElement {
    const state = loadStyles(store);
    const env = storeEnv(store);
    const only = state.styles.length <= 1;
    const live = h('p', { class: 'muted small style-live', role: 'status', 'aria-live': 'polite' }, liveText);

    const card = (st: GameStyle, i: number) => {
      const active = st.id === state.activeId;
      const move = (delta: number, dir: 'up' | 'down') => () => {
        const next = moveStyle(store, st.id, delta);
        const pos = next.styles.findIndex((s) => s.id === st.id) + 1;
        liveText = `« ${st.name} » est en position ${pos} sur ${next.styles.length}.`;
        refocus = `${st.id}:${dir}`;
        render();
      };
      return h(
        'article',
        { class: `set-card style-card${active ? ' active' : ''}`, 'aria-label': st.name },
        h(
          'div',
          { class: 'style-head' },
          icon3d(active ? 'check' : 'shapes'),
          h('span', { class: 'set-name' }, h('strong', null, st.name), h('small', null, styleSummary(st, env))),
          h(
            'div',
            { class: 'style-move' },
            h('button', { class: 'icon-btn style-up', type: 'button', 'data-focus': `${st.id}:up`, 'aria-label': `Monter « ${st.name} »`, disabled: i === 0, onclick: move(-1, 'up') }, icon(ICONS.chevronLeft)),
            h('button', { class: 'icon-btn style-down', type: 'button', 'data-focus': `${st.id}:down`, 'aria-label': `Descendre « ${st.name} »`, disabled: i === state.styles.length - 1, onclick: move(1, 'down') }, icon(ICONS.chevronLeft)),
          ),
        ),
        active ? h('span', { class: 'tag tag-ok' }, 'Style actif') : null,
        h(
          'div',
          { class: 'card-actions' },
          h(
            'button',
            {
              class: `btn ${active ? 'btn-ghost' : 'btn-primary'} btn-sm`,
              type: 'button',
              'data-focus': `${st.id}:use`,
              disabled: active,
              onclick: () => {
                useStyle(store, st.id);
                toast(`Style « ${st.name} » actif`, 'ok');
                render();
              },
            },
            icon(ICONS.check),
            active ? 'Utilisé' : 'Utiliser',
          ),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => go({ kind: 'edit', id: st.id }) }, 'Modifier'),
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => void rename(st) }, 'Renommer'),
          h(
            'button',
            {
              class: 'btn btn-ghost btn-sm',
              type: 'button',
              disabled: state.styles.length >= MAX_STYLES,
              onclick: () => {
                const { created } = duplicateStyle(store, st.id);
                if (created) toast(`« ${created.name} » créé`, 'ok');
                render();
              },
            },
            'Dupliquer',
          ),
          h(
            'button',
            {
              class: 'btn btn-ghost btn-sm danger-text',
              type: 'button',
              disabled: only,
              title: only ? 'Il faut garder au moins un style.' : undefined,
              onclick: async () => {
                if (!(await confirmBox('Supprimer ce style ?', `« ${st.name} » sera supprimé de ce téléphone.${active ? ' Un autre style deviendra actif.' : ''}`, 'Supprimer', true))) return;
                const next = deleteStyle(store, st.id);
                if (active) toast(`Style actif : « ${activeStyle(next).name} »`, 'info');
                render();
              },
            },
            'Supprimer',
          ),
        ),
      );
    };

    return h(
      'main',
      { class: 'scroll' },
      h('p', { class: 'muted small style-note' }, 'Un style garde le mode, les sorts, le jeu de pièces, le chrono et le nombre de joueurs. Le style actif sert pour les nouvelles parties : en ligne, contre le robot ou à deux sur un téléphone.'),
      live,
      h('div', { class: 'style-list' }, ...state.styles.map(card)),
      h(
        'button',
        {
          class: 'btn btn-secondary',
          type: 'button',
          disabled: state.styles.length >= MAX_STYLES,
          onclick: () => {
            const { created } = createStyle(store);
            go({ kind: 'edit', id: created.id, focusName: true });
          },
        },
        icon(ICONS.plus),
        'Créer un style de partie',
      ),
    );
  }

  async function rename(st: GameStyle) {
    const input = h('input', { class: 'input', value: st.name, maxlength: MAX_STYLE_NAME, 'aria-label': 'Nom du style', autocomplete: 'off', enterkeyhint: 'done' });
    const v = await modal('Renommer le style', [h('label', { class: 'field' }, h('span', null, 'Nom (24 caractères au plus)'), input)], [
      { label: 'Annuler', value: 'no' },
      { label: 'Renommer', value: 'ok', kind: 'primary' },
    ]);
    if (v !== 'ok') return;
    renameStyle(store, st.id, input.value);
    render();
  }

  // ---------- éditeur ----------
  function editView(id: string, focusName: boolean): HTMLElement {
    const state = loadStyles(store);
    const st = state.styles.find((s) => s.id === id) as GameStyle;
    const env = storeEnv(store);
    const active = state.activeId === id;
    const update = (patch: Partial<Omit<GameStyle, 'id'>>) => {
      updateStyle(store, id, patch);
      render();
    };
    const cfg = st.spells;
    const setSpells = (patch: Partial<typeof cfg>) => update({ spells: { ...cfg, ...patch } });

    const check = (label: string, checked: boolean, onChange: (v: boolean) => void, hint?: string) =>
      h('label', { class: 'check-row' }, h('input', { type: 'checkbox', checked, onchange: (e: Event) => onChange((e.target as HTMLInputElement).checked) }), h('span', null, label, hint ? h('small', { class: 'muted' }, hint) : null));

    const nameInput = h('input', { class: 'input', value: st.name, maxlength: MAX_STYLE_NAME, 'aria-label': 'Nom du style', autocomplete: 'off' });
    nameInput.addEventListener('change', () => update({ name: nameInput.value }));
    if (focusName) setTimeout(() => (nameInput.focus(), nameInput.select()), 0);

    const sets = allSets().filter((s) => isBuiltinSet(s.id) || setErrors(s).length === 0);
    const grid = env.sets.find((s) => s.id === st.setId)?.grid ?? 10;
    const dMode = modeDef(st.mode);

    return h(
      'main',
      { class: 'scroll style-editor' },
      h('label', { class: 'field' }, h('span', null, 'Nom du style'), nameInput),
      active
        ? h('p', { class: 'small' }, h('span', { class: 'tag tag-ok' }, 'Style actif'), ' Tes changements s’appliquent tout de suite aux nouvelles parties.')
        : h(
            'button',
            {
              class: 'btn btn-primary',
              type: 'button',
              onclick: () => {
                useStyle(store, id);
                toast(`Style « ${st.name} » actif`, 'ok');
                render();
              },
            },
            icon(ICONS.check),
            'Utiliser ce style',
          ),

      // mode : la liste vient du registre MODES
      h(
        'section',
        { class: 'paper-card' },
        h('h2', { class: 'section-title' }, 'Mode de jeu'),
        h(
          'ul',
          { class: 'mode-list', role: 'radiogroup', 'aria-label': 'Mode de jeu' },
          ...MODES.map((m) =>
            h(
              'li',
              null,
              h(
                'button',
                { class: `mode-row${m.id === st.mode ? ' active' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(m.id === st.mode), onclick: () => update({ mode: m.id }) },
                h('span', { class: 'set-name' }, h('strong', null, m.name), h('small', null, m.summary)),
                m.id === st.mode ? h('span', { class: 'tag tag-ok' }, 'Choisi') : null,
              ),
            ),
          ),
        ),
        h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => void modal(dMode.name, modeRules(st.mode), [{ label: 'Compris', value: 'ok', kind: 'primary' }]) }, icon(ICONS.book), `Règles : ${dMode.name}`),
        !modeAllowed(st.mode, 'online', st.seats) ? h('p', { class: 'error small', role: 'alert' }, `Ce mode ne se joue pas à ${st.seats} joueurs en ligne (${playersText(dMode.minPlayers, dMode.maxPlayers)}) : la partie se jouerait en Standard.`) : null,
        !modeAllowed(st.mode, 'local') || !modeAllowed(st.mode, 'bot') ? h('p', { class: 'muted small' }, 'Sur un seul téléphone ou contre le robot, ce mode n’est pas disponible : la partie se joue en Standard.') : null,
      ),

      // joueurs et chrono
      h(
        'section',
        { class: 'paper-card' },
        h('h2', { class: 'section-title' }, 'Joueurs et chrono'),
        h(
          'div',
          { class: 'field' },
          h('span', null, 'Joueurs en ligne, toi compris'),
          h(
            'div',
            { class: 'segmented', role: 'radiogroup', 'aria-label': 'Joueurs en ligne' },
            ...SEAT_CHOICES.map((n) => h('button', { class: `seg${n === st.seats ? ' active' : ''}`, type: 'button', role: 'radio', 'aria-checked': String(n === st.seats), onclick: () => update({ seats: n }) }, String(n))),
          ),
        ),
        h(
          'label',
          { class: 'field' },
          h('span', null, 'Chrono par tour'),
          h('select', { class: 'input select', 'aria-label': 'Chrono par tour', onchange: (e: Event) => update({ turnLimit: Number((e.target as HTMLSelectElement).value) }) }, ...TURN_LIMITS.map((n) => h('option', { value: String(n), selected: n === st.turnLimit }, turnLimitLabel(n)))),
        ),
        h('p', { class: 'muted small' }, 'Si le temps est écoulé, le tour passe au joueur suivant. Contre le robot, seul ton tour est chronométré.'),
      ),

      // sorts
      h(
        'section',
        { class: 'paper-card spells-settings' },
        h('h2', { class: 'section-title' }, 'Sorts'),
        h('p', { class: 'muted small' }, 'Des pouvoirs spéciaux, gagnés en jouant. Lancer un sort remplace ton tir. Seul le téléphone qui crée la partie décide. Les sorts marqués « 3+ joueurs » n’apparaissent que dans les parties à 3 ou 4.'),
        check('Activer les sorts', cfg.enabled, (v) => setSpells({ enabled: v })),
        cfg.enabled
          ? h(
              'div',
              { class: 'style-spells' },
              h(
                'label',
                { class: 'field' },
                h('span', null, 'Gain d’un sort'),
                h(
                  'select',
                  { class: 'input select', 'aria-label': 'Fréquence des sorts', onchange: (e: Event) => setSpells({ everyTurns: Number((e.target as HTMLSelectElement).value) }) },
                  ...[0, 1, 2, 3, 4, 5, 6, 8, 10].map((n) => h('option', { value: String(n), selected: n === cfg.everyTurns }, n === 0 ? 'Jamais (pas de gain par tour)' : n === 1 ? 'Chaque tour' : `Tous les ${n} tours`)),
                ),
              ),
              check('Un sort à chaque pièce adverse coulée', cfg.onSink, (v) => setSpells({ onSink: v })),
              h('h3', null, `Sorts disponibles (${cfg.pool.length}/${SPELLS.length})`),
              h(
                'div',
                { class: 'btn-row' },
                h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => setSpells({ pool: SPELLS.map((s) => s.id) }) }, 'Tous'),
                h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => setSpells({ pool: [] }) }, 'Aucun'),
              ),
              ...SPELLS.map((sp) =>
                check(`${sp.name}${(sp.minPlayers ?? 2) > 2 ? ` (${sp.minPlayers}+ joueurs)` : ''}`, cfg.pool.includes(sp.id), (v) => setSpells({ pool: v ? [...cfg.pool, sp.id] : cfg.pool.filter((x) => x !== sp.id) }), sp.desc),
              ),
              cfg.pool.length === 0 ? h('p', { class: 'error small' }, 'Aucun sort n’apparaîtra tant que la liste est vide.') : null,
            )
          : null,
      ),

      // jeu de pièces
      h(
        'section',
        { class: 'paper-card' },
        h('h2', { class: 'section-title' }, 'Pièces et grille'),
        h(
          'div',
          { class: 'set-list compact', role: 'radiogroup', 'aria-label': 'Jeu de pièces' },
          ...sets.map((set) =>
            h(
              'button',
              { class: 'set-choose', type: 'button', role: 'radio', 'aria-checked': String(set.id === st.setId), onclick: () => update({ setId: set.id }) },
              h('span', { class: 'radio', 'aria-hidden': 'true' }),
              h('span', { class: 'set-name' }, h('strong', null, set.name), h('small', null, setSummary(set))),
            ),
          ),
        ),
        h('p', { class: 'muted small style-grid-note' }, `Grille de ${grid} × ${grid} : la taille vient du jeu de pièces.`),
        h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => go({ kind: 'pieces', id }) }, icon(ICONS.shapes), 'Créer ou modifier des pièces et des jeux'),
      ),
    );
  }

  build();
  return root;
}
