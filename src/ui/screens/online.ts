/**
 * Écrans des parties en ligne : bloc de l'accueil (trois boutons et compteur en direct), créer et publier,
 * salle d'attente, liste des parties publiques avec fiche et code privé, recherche aléatoire.
 *
 * Tout ce qui est affiché ici et qui vient d'un autre téléphone (nom de partie, prénoms, profils) a déjà
 * été relu et modéré (game/lobby.ts) ; il est toujours posé comme du TEXTE, jamais comme du HTML. Les
 * avatars sont dessinés à partir de tables fixes.
 */

import '../online.css';
import { gridSizeOf, setStats } from '../../engine';
import { MODES, modeAllowed, modeDef, type GameModeId } from '../../engine/modes';
import { DEFAULT_AVATAR, type Avatar } from '../../game/avatar';
import { cosmeticName } from '../../game/cosmetics';
import { NO_FILTER, RateLimiter, SEAT_CHOICES, filterAds, freeSeats, normalizeCode, roomKeyOfCode, waitLabel, type AdFilter, type GameAd, type GridFilter } from '../../game/lobby';
import { MAX_GAME_NAME, gameNameError } from '../../game/moderation';
import { appFingerprint, type PlayerIndex } from '../../game/protocol';
import type { PlayerSession } from '../../game/session';
import { TURN_LIMITS, turnLimitLabel } from '../../game/turnClock';
import { askAd, type JoinHandle, type LobbyWatch, type RandomSearch } from '../../net/online';
import { noReasonText } from '../../net/signal';
import { avatarSvg } from '../avatarSvg';
import { framedAvatarSvg } from '../cosmeticsSvg';
import { buzz, confirmBox, h, icon, modal, toast } from '../dom';
import { ICONS, icon3d, type Icon3dName } from '../icons';
import { activeSet, activeSetId, allSets, gameModeSetting, isBuiltinSet, saveGameMode, saveSpellConfig, setActiveSet, setErrors, spellConfig } from '../library';
import { activeStyle, captureActiveStyle, loadStyles, useStyle } from '../../game/gameStyles';
import { LOCAL_TRIAL_TEXT, publicSetting, savePublic, saveSeats, seatsSetting } from '../onlineCtl';
import { saveTurnLimit, store, turnLimit } from '../storage';
import { headIcon } from '../headIcon';
import type { App, GameCtx } from '../app';
import { offlineBanner, topBar } from './game';
import { gridSizeLabel, setSummary } from './settings';
import { teamOf, turnLimitFor } from '../../engine'; // modes Blitz (chrono imposé) et Équipes (couleurs des places)
import { teamTag } from '../modeView';

export interface CreateForm {
  gameName: string;
  seats: number;
  pub: boolean;
}

// ---------- petits éléments communs ----------

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function trialBanner(app: App): HTMLElement | null {
  return app.online.local ? h('p', { class: 'trial-note', role: 'note' }, icon(ICONS.phone), h('span', null, LOCAL_TRIAL_TEXT)) : null;
}

function header(title: string, back: () => void): HTMLElement {
  return h('header', { class: 'topbar' }, h('button', { class: 'icon-btn', 'aria-label': 'Retour', onclick: back }, icon(ICONS.chevronLeft)), h('h1', null, headIcon(title), title));
}

let avatarSeq = 0;
function avatarBox(avatar: Avatar | null, size: number, className = ''): HTMLElement {
  return h('span', { class: `on-avatar ${className}`.trim(), 'aria-hidden': 'true', html: avatarSvg(avatar ?? DEFAULT_AVATAR, { size, label: null, uid: `on${(avatarSeq = (avatarSeq + 1) % 1e6).toString(36)}` }) });
}

/** Choix exclusif en boutons (chaque bouton dit s'il est choisi). */
function choice<T extends string | number>(label: string, options: { value: T; label: string }[], current: T, onPick: (v: T) => void): HTMLElement {
  const group = h('div', { class: 'segmented', role: 'group', 'aria-label': label });
  const paint = (value: T) => {
    for (const b of Array.from(group.children) as HTMLElement[]) {
      const on = b.dataset.value === String(value);
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  };
  for (const o of options) {
    group.append(
      h(
        'button',
        {
          class: 'seg',
          type: 'button',
          'data-value': String(o.value),
          onclick: () => {
            paint(o.value);
            onPick(o.value);
          },
        },
        o.label,
      ),
    );
  }
  paint(current);
  return group;
}

const modeLabel = (id: GameModeId) => modeDef(id).name;
const spellsLabel = (count: number) => (count > 0 ? `activés (${count})` : 'désactivés');
const limitLabel = (seconds: number) => (seconds ? `${turnLimitLabel(seconds)} par tour` : 'sans chrono');

/** Lignes « réglage : valeur » d'une partie (fiche et salle d'attente). */
function settingsList(rows: [string, string][]): HTMLElement {
  return h('dl', { class: 'on-settings' }, ...rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
}

// ---------- accueil : trois boutons et compteur en direct ----------

/** Compteur de l'accueil : un seul élément, gardé d'un affichage à l'autre, abonné tant qu'il est à l'écran et visible. */
let homeLive: { el: HTMLElement; text: HTMLElement; watch: LobbyWatch | null; timer: ReturnType<typeof setInterval> | null } | null = null;

function liveCount(app: App): HTMLElement {
  if (!homeLive) {
    const text = h('span', null, '');
    homeLive = { el: h('p', { class: 'live-count', role: 'status', 'aria-atomic': 'true' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), text), text, watch: null, timer: null };
    document.addEventListener('visibilitychange', () => sync());
  }
  const live = homeLive;
  const paint = () => {
    const view = live.watch?.view();
    let label: string;
    let state = 'off';
    if (!view) label = 'Parties en ligne indisponibles sur ce navigateur';
    else if (view.status === 'connecting') label = 'Recherche des parties en attente…';
    else if (view.status === 'offline') label = 'Parties en ligne injoignables pour l’instant';
    else {
      const n = view.ads.filter((ad) => freeSeats(ad) > 0).length;
      label = n === 0 ? 'Aucune partie en attente pour l’instant' : `${plural(n, 'partie', 'parties')} en attente`;
      state = n > 0 ? 'on' : 'idle';
    }
    if (live.text.textContent !== label) live.text.textContent = label;
    live.el.dataset.state = state;
  };
  /** Abonné seulement quand le compteur est affiché et la page au premier plan (une connexion de moins sinon). */
  function sync(): void {
    const wanted = live.el.isConnected && document.visibilityState === 'visible';
    if (wanted && !live.watch) {
      live.watch = app.online.watch(paint);
      live.timer = setInterval(sync, 5000); // les annonces périmées sortent du compte, et l'abonnement s'arrête quand on quitte l'accueil
    } else if (!wanted && live.watch) {
      live.watch.stop();
      live.watch = null;
      if (live.timer) clearInterval(live.timer);
      live.timer = null;
    }
    paint();
  }
  queueMicrotask(sync); // après l'insertion dans la page
  paint();
  return live.el;
}

/** Bloc « Jouer en ligne » de l'accueil. */
export function onlineHomeBlock(app: App, primary: boolean): HTMLElement[] {
  const big = (label: string, sub: string, ic: Icon3dName, onclick: () => void, kind = 'secondary') =>
    h('button', { class: `menu-btn btn-${kind}`, onclick }, icon3d(ic), h('span', { class: 'menu-text' }, h('strong', null, label), h('small', null, sub)));
  const set = activeSet();
  return [
    h('h2', { class: 'section-title' }, 'Jouer en ligne (2 à 4 joueurs)'),
    liveCount(app),
    trialBanner(app),
    big('Créer une partie', `Publique ou privée · jeu « ${set.name} », ${gridSizeLabel(set).toLowerCase()}`, 'cannon', () => app.openCreate(), primary ? 'primary' : 'secondary'),
    big('Rejoindre une partie', 'Liste en direct, ou code d’une partie privée', 'compass', () => app.openBrowse()),
    big('Partie aléatoire', 'La partie qui attend depuis le plus longtemps', 'dice', () => void app.openSeek()),
  ].filter((x): x is HTMLElement => x !== null);
}

// ---------- créer et publier ----------

export function renderCreate(app: App, defaultName: string, prefill?: { seats: number; pub: boolean }): { el: HTMLElement; dispose: () => void } {
  let seats = prefill?.seats ?? seatsSetting();
  let pub = prefill?.pub ?? publicSetting();
  let busy = false;

  const error = h('p', { class: 'error small', role: 'alert' });
  const counter = h('span', { class: 'muted small', 'aria-hidden': 'true' }, '');
  const nameInput = h('input', { class: 'input', id: 'game-name', type: 'text', maxlength: MAX_GAME_NAME, value: defaultName, autocomplete: 'off', enterkeyhint: 'done', 'aria-describedby': 'game-name-help' });
  const paintCounter = () => (counter.textContent = `${nameInput.value.length}/${MAX_GAME_NAME}`);
  nameInput.addEventListener('input', () => {
    paintCounter();
    error.textContent = '';
  });
  paintCounter();

  const visHelp = h('p', { class: 'muted small', id: 'vis-help' }, '');
  const paintVis = () => (visHelp.textContent = pub ? 'Tout le monde la voit dans la liste et peut la rejoindre.' : 'Absente de la liste : tes amis la rejoignent avec un code de 4 caractères.');
  paintVis();

  // Réglages de la partie : ce sont ceux des Réglages (jeu, mode, sorts, chrono), modifiables ici.
  const sets = allSets().filter((s) => isBuiltinSet(s.id) || setErrors(s).length === 0);
  const setInfo = h('p', { class: 'muted small' }, '');
  const modeInfo = h('p', { class: 'muted small' }, '');
  const setSelect = h('select', { class: 'input select', 'aria-label': 'Jeu de pièces' }, ...sets.map((s) => h('option', { value: s.id, selected: s.id === activeSetId() }, s.name)));
  const modeSelect = h('select', { class: 'input select', 'aria-label': 'Mode de jeu' });
  const paintSet = () => {
    const set = activeSet();
    setInfo.textContent = `${setSummary(set)}. La taille de la grille vient du jeu de pièces.`;
  };
  const paintModes = () => {
    const current = gameModeSetting();
    modeSelect.replaceChildren(...MODES.filter((m) => modeAllowed(m.id, 'online', seats)).map((m) => h('option', { value: m.id, selected: m.id === current }, m.name)));
    const shown = (modeSelect.value || 'standard') as GameModeId;
    const wanted = modeDef(current);
    // Mode des Réglages impossible avec ce nombre de joueurs (Équipes : 4) : on le dit au lieu de le cacher
    modeInfo.textContent = shown === current ? modeDef(shown).summary : `${modeDef(shown).summary} ${wanted.name} se joue à ${wanted.minPlayers === wanted.maxPlayers ? wanted.minPlayers : `${wanted.minPlayers} à ${wanted.maxPlayers}`} joueurs.`;
  };
  setSelect.addEventListener('change', () => {
    setActiveSet(setSelect.value);
    captureActiveStyle(store);
    paintSet();
  });
  modeSelect.addEventListener('change', () => {
    saveGameMode(modeSelect.value as GameModeId);
    captureActiveStyle(store);
    paintModes();
  });
  paintSet();
  paintModes();
  const limitSelect = h('select', { class: 'input select', 'aria-label': 'Chrono par tour' }, ...TURN_LIMITS.map((t) => h('option', { value: t, selected: t === turnLimit() }, turnLimitLabel(t))));
  limitSelect.addEventListener('change', () => {
    saveTurnLimit(Number(limitSelect.value));
    captureActiveStyle(store);
  });
  const cfg = spellConfig();
  const spellsInfo = h('p', { class: 'muted small' }, '');
  const paintSpells = () => {
    const c = spellConfig();
    spellsInfo.textContent = c.enabled ? `${plural(c.pool.length, 'sort possible', 'sorts possibles')}. Le détail se règle dans les Réglages.` : 'Partie sans sorts.';
  };
  paintSpells();

  // Style de partie : en charge les réglages (mode, sorts, jeu, chrono, joueurs). L'écran est redessiné avec ses valeurs.
  const stylesState = loadStyles(store);
  const styleSelect = h('select', { class: 'input select', 'aria-label': 'Style de partie' }, ...stylesState.styles.map((st) => h('option', { value: st.id, selected: st.id === activeStyle(stylesState).id }, st.name)));
  styleSelect.addEventListener('change', () => {
    const next = useStyle(store, styleSelect.value);
    app.reopenCreate(nameInput.value, { seats: activeStyle(next).seats, pub });
  });

  const publishBtn = h('button', { class: 'btn btn-primary btn-lg', type: 'submit' }, icon(ICONS.flag), 'Publier ma partie');
  const submit = async (ev: Event) => {
    ev.preventDefault();
    if (busy) return;
    const bad = gameNameError(nameInput.value);
    if (bad) {
      error.textContent = bad;
      nameInput.focus();
      return;
    }
    busy = true;
    publishBtn.disabled = true;
    saveSeats(seats);
    savePublic(pub);
    const failed = await app.publish({ gameName: nameInput.value, seats, pub });
    busy = false;
    publishBtn.disabled = false;
    if (failed) error.textContent = failed;
  };

  const el = h(
    'form',
    { class: 'screen settings online-screen', novalidate: true, onsubmit: (e: Event) => void submit(e) },
    header('Créer une partie', () => app.goHome()),
    h(
      'main',
      { class: 'scroll' },
      trialBanner(app),
      h('label', { class: 'field' }, h('span', null, 'Style de partie'), styleSelect),
      h('p', { class: 'muted small' }, 'Charge d’un coup le mode, les sorts, le jeu de pièces, le chrono et le nombre de joueurs. Ce que tu changes plus bas est enregistré dans ce style.'),
      h('label', { class: 'field', for: 'game-name' }, h('span', { class: 'field-row' }, h('span', null, 'Nom de la partie'), counter), nameInput),
      h('p', { class: 'muted small', id: 'game-name-help' }, 'Les autres joueurs le voient dans la liste.'),
      error,
      h('div', { class: 'field' }, h('span', null, 'Joueurs, toi compris'), choice('Nombre de joueurs', SEAT_CHOICES.map((n) => ({ value: n, label: String(n) })), seats, (n) => {
        seats = n;
        saveSeats(n);
        captureActiveStyle(store);
        paintModes();
      })),
      h('div', { class: 'field' }, h('span', null, 'Visibilité'), choice('Visibilité', [{ value: 'pub', label: 'Publique' }, { value: 'priv', label: 'Privée' }], pub ? 'pub' : 'priv', (v) => {
        pub = v === 'pub';
        paintVis();
      })),
      visHelp,
      h('h2', { class: 'section-title' }, 'Réglages de la partie'),
      h('label', { class: 'field' }, h('span', null, 'Jeu de pièces'), setSelect),
      setInfo,
      h('label', { class: 'field' }, h('span', null, 'Mode de jeu'), modeSelect),
      modeInfo,
      h('div', { class: 'field' }, h('span', null, 'Sorts'), choice('Sorts', [{ value: 'off', label: 'Désactivés' }, { value: 'on', label: 'Activés' }], cfg.enabled ? 'on' : 'off', (v) => {
        saveSpellConfig({ ...spellConfig(), enabled: v === 'on' });
        captureActiveStyle(store);
        paintSpells();
      })),
      spellsInfo,
      h('label', { class: 'field' }, h('span', null, 'Chrono par tour'), limitSelect),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => app.openStyles() }, icon(ICONS.shapes), 'Mes styles de partie (pièces, formes, sorts)'),
    ),
    h('footer', { class: 'actionbar' }, publishBtn),
  );
  return { el, dispose: () => undefined };
}

// ---------- liste des parties publiques, fiche, code ----------

const GRID_LABELS: Record<GridFilter, string> = { all: 'Toutes', small: 'Petite', medium: 'Standard', large: 'Grande' };

/** Fiche complète d'une partie : nom, créateur, joueurs en attente, places, réglages. */
function adSheet(ad: GameAd): HTMLElement {
  const host = ad.players[0];
  const free = freeSeats(ad);
  const hostAvatar = ad.host
    ? h('span', { class: 'on-avatar framed', 'aria-hidden': 'true', html: framedAvatarSvg(ad.host.avatar, ad.host.frame, ad.host.accent, { size: 72, label: null }) })
    : avatarBox(host.avatar, 64);
  return h(
    'div',
    { class: 'ad-sheet' },
    h(
      'div',
      { class: 'ad-host' },
      hostAvatar,
      h('div', null, h('div', { class: 'card-label' }, 'Créée par'), h('strong', null, host.name), h('div', { class: 'muted small' }, `Niveau ${ad.host?.level ?? host.level}${ad.host ? ` · ${cosmeticName('title', ad.host.title)}` : ''}`)),
    ),
    h('div', { class: 'card-label' }, `Joueurs · ${ad.players.length}/${ad.seats}`),
    h(
      'ul',
      { class: 'ad-players' },
      ...ad.players.map((p, i) => h('li', null, avatarBox(p.avatar, 36), h('span', null, p.name), i === 0 ? h('span', { class: 'tag tag-muted' }, 'hôte') : null)),
      ...Array.from({ length: free }, () => h('li', { class: 'is-free' }, h('span', { class: 'seat-empty small', 'aria-hidden': 'true' }), h('span', { class: 'muted' }, 'Place libre'))),
    ),
    settingsList([
      ['Mode', modeLabel(ad.mode)],
      ['Grille', `${ad.grid} × ${ad.grid}`],
      ['Jeu de pièces', `${ad.set.name} (${plural(ad.set.pieces, 'pièce', 'pièces')}, ${plural(ad.set.cells, 'case', 'cases')})`],
      ['Sorts', spellsLabel(ad.spells)],
      ['Chrono', limitLabel(turnLimitFor(ad.mode, ad.limit))],
    ]),
    h('p', { class: 'muted small' }, free > 0 ? 'En rejoignant, tu acceptes ce jeu de pièces et ces réglages.' : 'Cette partie est complète.'),
  );
}

export function renderBrowse(app: App): { el: HTMLElement; dispose: () => void } {
  let filter: AdFilter = { ...NO_FILTER };
  let joining: JoinHandle | null = null;
  let asking: { cancel(): void } | null = null;
  let disposed = false;
  const codeLimit = new RateLimiter(5, 6000);

  const status = h('p', { class: 'live-count', role: 'status', 'aria-atomic': 'true' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), h('span', null, ''));
  const list = h('ul', { class: 'ad-list' });
  const empty = h('div', { class: 'ad-empty' });
  const busy = h('div', { class: 'join-busy', role: 'status', 'aria-live': 'polite', hidden: true });

  const setBusy = (text: string | null, cancel?: () => void) => {
    busy.hidden = text === null;
    busy.replaceChildren();
    if (text === null) return;
    busy.append(h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('p', null, text), cancel ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: cancel }, 'Annuler') : '');
  };

  const join = async (ad: GameAd) => {
    if (joining || disposed) return;
    setBusy(`Connexion à « ${ad.name} »…`, () => joining?.cancel());
    const why = await app.joinGame(ad, (handle) => (joining = handle));
    joining = null;
    if (why === null || disposed) return; // rejoint : l'écran a changé
    setBusy(null);
    if (why !== 'cancelled') toast(noReasonText(why), 'warn', 6000);
  };

  const openSheet = async (ad: GameAd) => {
    const free = freeSeats(ad) > 0;
    const v = await modal(ad.name, adSheet(ad), free ? [{ label: 'Fermer', value: 'no' }, { label: 'Rejoindre', value: 'join', kind: 'primary' }] : [{ label: 'Fermer', value: 'no', kind: 'primary' }]);
    if (v === 'join') void join(ad);
  };

  const card = (ad: GameAd, now: number): HTMLElement => {
    const free = freeSeats(ad);
    return h(
      'li',
      null,
      h(
        'button',
        { class: 'ad-card', type: 'button', onclick: () => void openSheet(ad) },
        h('span', { class: 'ad-avatars' }, ...ad.players.slice(0, 4).map((p) => avatarBox(p.avatar, 34)), ...Array.from({ length: free }, () => h('span', { class: 'seat-empty small', 'aria-hidden': 'true' }))),
        h(
          'span',
          { class: 'ad-main' },
          h('strong', null, ad.name),
          h('small', null, `${ad.players[0].name} · ${ad.players.length}/${ad.seats} joueurs · ${plural(free, 'place libre', 'places libres')}`),
          h('span', { class: 'ad-tags' }, h('span', { class: 'tag tag-mode' }, modeLabel(ad.mode)), h('span', { class: 'tag tag-muted' }, `${ad.grid}×${ad.grid}`), ad.spells > 0 ? h('span', { class: 'tag tag-muted' }, 'sorts') : null, turnLimitFor(ad.mode, ad.limit) ? h('span', { class: 'tag tag-muted' }, `chrono ${turnLimitLabel(turnLimitFor(ad.mode, ad.limit))}`) : null),
        ),
        h('span', { class: 'ad-wait' }, icon(ICONS.clock), h('span', null, waitLabel(ad.since, now))),
      ),
    );
  };

  const watch = app.online.watch(() => paint());
  function paint(): void {
    if (disposed) return;
    const view = watch?.view();
    const label = status.lastElementChild as HTMLElement;
    if (!view) {
      label.textContent = 'Parties en ligne indisponibles sur ce navigateur.';
      status.dataset.state = 'off';
      list.replaceChildren();
      return;
    }
    const open = view.ads.filter((ad) => freeSeats(ad) > 0);
    const shown = filterAds(view.ads, filter);
    const now = Date.now();
    list.replaceChildren(...shown.map((ad) => card(ad, now)));
    let text: string;
    if (view.status === 'connecting') text = 'Recherche des parties en attente…';
    else if (view.status === 'offline') text = 'Point de rencontre injoignable. Vérifie ta connexion.';
    else if (open.length === 0) text = 'Aucune partie en attente pour l’instant.';
    else text = shown.length === open.length ? `${plural(open.length, 'partie', 'parties')} en attente, la plus ancienne en premier.` : `${shown.length} sur ${plural(open.length, 'partie', 'parties')} avec ces filtres.`;
    if (label.textContent !== text) label.textContent = text;
    status.dataset.state = view.status !== 'online' ? 'off' : open.length > 0 ? 'on' : 'idle';
    empty.replaceChildren();
    empty.hidden = shown.length > 0 || view.status !== 'online';
    if (!empty.hidden) {
      empty.append(
        h('p', null, open.length > 0 ? 'Aucune partie ne correspond à ces filtres.' : 'Personne n’attend pour le moment. Publie ta partie, ou lance une recherche : tu seras jumelé au prochain joueur.'),
        h('div', { class: 'btn-row' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => app.openCreate() }, 'Créer une partie'), h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => void app.openSeek() }, 'Partie aléatoire')),
      );
    }
    other.textContent = view.otherVersion > 0 ? `${plural(view.otherVersion, 'partie utilise', 'parties utilisent')} une autre version de l’appli. Recharge l’appli pour les voir.` : '';
    other.hidden = view.otherVersion === 0;
  }
  const other = h('p', { class: 'muted small', hidden: true });
  const tick = setInterval(paint, 15_000); // temps d'attente, annonces périmées

  // Code d'une partie privée
  const codeError = h('p', { class: 'error small', role: 'alert' });
  const codeInput = h('input', { class: 'input code-field', id: 'join-code', type: 'text', inputmode: 'text', maxlength: 8, autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'K7Q2', 'aria-describedby': 'join-code-help' });
  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.toUpperCase();
    codeError.textContent = '';
  });
  const codeBtn = h('button', { class: 'btn btn-secondary', type: 'submit' }, 'Voir la partie');
  const submitCode = async (ev: Event) => {
    ev.preventDefault();
    if (asking || joining) return;
    const code = normalizeCode(codeInput.value);
    const backend = app.online.deps()?.backend;
    if (!code) {
      codeError.textContent = 'Un code fait 4 lettres ou chiffres (sans O, I, L, S, Z, 0, 1, 5 ni 8).';
      codeInput.focus();
      return;
    }
    if (!backend) return;
    if (!codeLimit.allow('code')) {
      codeError.textContent = 'Trop d’essais d’affilée : patiente quelques secondes.';
      return;
    }
    codeBtn.disabled = true;
    const req = askAd(backend, roomKeyOfCode(code));
    asking = req;
    const ad = await req.done;
    asking = null;
    codeBtn.disabled = false;
    if (disposed) return;
    if (!ad) {
      codeError.textContent = noReasonText('absent');
      return;
    }
    if (ad.fp !== appFingerprint()) {
      codeError.textContent = noReasonText('version');
      return;
    }
    void openSheet(ad);
  };

  const modeSelect = h('select', { class: 'input select', 'aria-label': 'Filtrer par mode de jeu' }, h('option', { value: 'all' }, 'Tous les modes'), ...MODES.filter((m) => modeAllowed(m.id, 'online', 4) || modeAllowed(m.id, 'online', 2)).map((m) => h('option', { value: m.id }, m.name)));
  modeSelect.addEventListener('change', () => {
    filter = { ...filter, mode: modeSelect.value as AdFilter['mode'] };
    paint();
  });

  const el = h(
    'div',
    { class: 'screen settings online-screen' },
    header('Rejoindre une partie', () => app.goHome()),
    h(
      'main',
      { class: 'scroll' },
      trialBanner(app),
      h(
        'form',
        { class: 'paper-card code-form', novalidate: true, onsubmit: (e: Event) => void submitCode(e) },
        h('label', { class: 'field', for: 'join-code' }, h('span', null, 'J’ai un code (partie privée)'), h('span', { class: 'code-row' }, codeInput, codeBtn)),
        h('p', { class: 'muted small', id: 'join-code-help' }, 'Le code de 4 caractères affiché chez la personne qui a créé la partie.'),
        codeError,
      ),
      h('h2', { class: 'section-title' }, 'Parties publiques'),
      status,
      h(
        'div',
        { class: 'ad-filters' },
        h('label', { class: 'field' }, h('span', null, 'Mode'), modeSelect),
        h('div', { class: 'field' }, h('span', null, 'Places libres'), choice('Places libres', [{ value: 1, label: 'Toutes' }, { value: 2, label: '2 ou +' }, { value: 3, label: '3' }], filter.free, (n) => {
          filter = { ...filter, free: n };
          paint();
        })),
        h('div', { class: 'field' }, h('span', null, 'Taille de grille'), choice('Taille de grille', (Object.keys(GRID_LABELS) as GridFilter[]).map((g) => ({ value: g, label: GRID_LABELS[g] })), filter.grid, (g) => {
          filter = { ...filter, grid: g };
          paint();
        })),
      ),
      list,
      empty,
      other,
    ),
    busy,
  );
  paint();
  return {
    el,
    dispose: () => {
      disposed = true;
      clearInterval(tick);
      watch?.stop();
      asking?.cancel();
      joining?.cancel();
    },
  };
}

// ---------- recherche aléatoire ----------

export function renderSeek(app: App, search: RandomSearch, onCancel: () => void): { el: HTMLElement; dispose: () => void } {
  const text = h('p', { class: 'seek-status', role: 'status', 'aria-live': 'polite' }, '');
  const paint = () => {
    let label: string;
    switch (search.state) {
      case 'connecting':
        label = 'Connexion au point de rencontre…';
        break;
      case 'joining':
        label = 'Partie trouvée : connexion en cours…';
        break;
      case 'hosting':
        label = 'Un autre joueur cherche aussi : il te rejoint…';
        break;
      default:
        label = search.others > 0 ? `${plural(search.others, 'autre joueur cherche', 'autres joueurs cherchent')} aussi…` : 'En attente d’une partie ou d’un autre joueur…';
    }
    if (text.textContent !== label) text.textContent = label;
  };
  search.onState = paint;
  paint();
  const el = h(
    'div',
    { class: 'screen online-screen seek' },
    h(
      'main',
      { class: 'seek-box' },
      h('div', { class: 'sonar', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), icon(ICONS.laser)),
      h('h1', null, 'Recherche d’une partie'),
      text,
      h('p', { class: 'muted small' }, 'Tu rejoins la partie qui attend depuis le plus longtemps, quels que soient ses réglages. Si personne n’attend, tu es jumelé au prochain joueur qui cherche.'),
      trialBanner(app),
      h('button', { class: 'btn btn-secondary btn-lg', type: 'button', onclick: onCancel }, 'Annuler'),
    ),
  );
  return {
    el,
    dispose: () => {
      search.onState = null;
      search.cancel();
    },
  };
}

// ---------- salle d'attente ----------

/** Joueurs déjà montrés dans cette salle : seuls les nouveaux arrivent avec une animation. */
const seenSeats = new WeakMap<PlayerSession, Set<string>>();

async function shareCode(name: string, code: string): Promise<void> {
  const text = `Rejoins ma partie Boatbattle « ${name} » avec le code ${code}.`;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Boatbattle', text });
      return;
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(code);
    toast('Code copié.', 'ok');
  } catch {
    toast(`Code de la partie : ${code}`, 'info', 6000);
  }
}

/** Compte à rebours du lancement, par-dessus la salle : le chiffre suit l'échéance annoncée par l'hôte. */
function countdownOverlay(session: PlayerSession): HTMLElement | null {
  const end = session.countdownEnd;
  if (end === null) return null;
  const digit = h('span', { class: 'cd-digit' }, '');
  const el = h('div', { class: 'cd-overlay' }, h('div', { class: 'cd-panel', role: 'timer', 'aria-live': 'assertive', 'aria-atomic': 'true' }, h('span', { class: 'cd-label' }, 'La partie démarre dans'), digit));
  let shown = -1;
  const paint = () => {
    const left = Math.max(1, Math.ceil((end - Date.now()) / 1000));
    if (left === shown) return;
    shown = left;
    digit.textContent = String(left);
    digit.classList.remove('tick');
    void digit.offsetWidth; // relance l'animation du chiffre
    digit.classList.add('tick');
    buzz(15);
  };
  paint();
  const timer = setInterval(() => {
    if (!el.isConnected) return clearInterval(timer);
    paint();
  }, 100);
  return el;
}

export function renderOnlineLobby(app: App, ctx: GameCtx, session: PlayerSession): HTMLElement {
  const st = session.state;
  const host = st.me === 0;
  const room = app.hostRoom(session);
  const seats = session.seats;
  const present = st.players.map((_, i) => i as PlayerIndex);
  const online = present.filter((i) => session.isOnline(i) || i === st.me).length;
  const set = st.pieceSet ?? st.proposedSet;
  const counting = session.countdownEnd !== null;
  const canLaunch = host && st.players.length >= 2 && session.opponents.every((i) => session.isOnline(i)) && !session.launchBlocked; // Équipes : 4 joueurs exactement
  const teamOfSeat = (k: number) => (st.gameMode === 'teams' ? teamTag(teamOf(k), true) : null);
  const code = st.room && !st.room.pub ? st.room.key.slice(1) : null;
  const title = st.room?.name || 'Salon';

  let seen = seenSeats.get(session);
  if (!seen) seenSeats.set(session, (seen = new Set()));
  const seatEls: HTMLElement[] = [];
  for (let k = 0; k < seats; k++) {
    const i = k as PlayerIndex;
    if (k >= st.players.length) {
      seatEls.push(h('li', { class: 'seat is-free' }, h('span', { class: 'seat-empty', 'aria-hidden': 'true' }), h('span', { class: 'seat-name muted' }, 'Place libre'), teamOfSeat(k)));
      continue;
    }
    const prof = session.profileOf(i);
    const name = session.nameOf(i);
    const on = i === st.me || session.isOnline(i);
    const key = `${k}:${name}`;
    const fresh = !seen.has(key);
    seen.add(key);
    seatEls.push(
      h(
        'li',
        { class: `seat${fresh ? ' is-new' : ''}${on ? '' : ' is-off'}${i === st.me ? ' is-me' : ''}` },
        avatarBox(prof?.avatar ?? null, 64, 'av-live'),
        h('span', { class: 'seat-name' }, i === st.me ? `${name} (toi)` : name),
        h('span', { class: 'seat-sub muted small' }, i === 0 ? 'hôte' : on ? `niveau ${prof?.level ?? 1}` : 'hors ligne'),
        teamOfSeat(k),
        host && i !== 0 && !counting
          ? h(
              'button',
              {
                class: 'btn btn-ghost btn-sm danger-text',
                type: 'button',
                'aria-label': `Retirer ${name}`,
                onclick: async () => {
                  if (await confirmBox('Retirer ce joueur ?', `${name} sera renvoyé à l’accueil, et sa place sera libérée.`, 'Retirer', true)) room?.kick(i);
                },
              },
              'Retirer',
            )
          : null,
      ),
    );
  }

  let notice: HTMLElement | null = null;
  if (host && room) {
    if (room.idle) notice = h('p', { class: 'notice' }, 'Ta partie a été retirée de la liste après 10 minutes sans activité.');
    else if (!room.open && !counting) notice = h('p', { class: 'notice' }, st.room?.pub ? 'La partie n’est plus dans la liste : aucun nouveau joueur ne peut arriver.' : 'Le code est désactivé : aucun nouveau joueur ne peut arriver.');
  }
  const waitingText = host
    ? online >= seats
      ? 'Tout le monde est là.'
      : room?.open
        ? code
          ? 'Donne ce code à tes amis. La partie démarre toute seule quand elle est complète.'
          : 'Ta partie est dans la liste. Elle démarre toute seule quand elle est complète.'
        : (session.launchBlocked ?? 'Lance la partie quand tu veux (2 joueurs au moins).')
    : `La partie démarre toute seule quand elle est complète, ou quand ${session.nameOf(0)} la lance.`;

  return h(
    'div',
    { class: 'screen game online-lobby' },
    topBar(app, ctx, session),
    offlineBanner(app, ctx, session),
    h(
      'main',
      { class: 'scroll' },
      trialBanner(app),
      h('h2', { class: 'screen-title' }, title, h('span', { class: 'count' }, st.room ? (st.room.pub ? 'Partie publique' : 'Partie privée') : '')),
      h('p', { class: 'lobby-counter', role: 'status', 'aria-atomic': 'true', 'aria-label': `${plural(online, 'joueur', 'joueurs')} sur ${seats}` }, h('strong', null, String(online)), h('span', null, `/${seats}`)),
      h('ul', { class: `seats seats-${seats}` }, ...seatEls),
      code
        ? h(
            'div',
            { class: 'paper-card code-card' },
            h('div', { class: 'card-label' }, 'Code de la partie'),
            h('div', { class: 'code-big', 'aria-label': `Code ${code.split('').join(' ')}` }, ...code.split('').map((ch) => h('span', { 'aria-hidden': 'true' }, ch))),
            host ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => void shareCode(title, code) }, icon(ICONS.share), 'Partager le code') : null,
          )
        : null,
      h('div', { class: 'waiting' }, online < seats && !counting ? h('span', { class: 'spinner', 'aria-hidden': 'true' }) : null, h('p', null, waitingText)),
      notice,
      host && room && !room.open && !counting && online < seats ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => app.republish() }, icon(ICONS.rotate), 'Republier') : null,
      h(
        'section',
        { class: 'paper-card' },
        h('div', { class: 'card-label' }, 'Réglages de la partie'),
        settingsList([
          ['Mode', modeLabel(st.gameMode)],
          ['Grille', set ? `${gridSizeOf(set)} × ${gridSizeOf(set)}` : '…'],
          ['Jeu de pièces', set ? `${set.name} (${plural(setStats(set).pieces, 'pièce', 'pièces')}, ${plural(setStats(set).cells, 'case', 'cases')})` : '…'],
          ['Sorts', spellsLabel(st.spellCfg.enabled ? st.spellCfg.pool.length : 0)],
          ['Chrono', limitLabel(session.turnLimit)],
        ]),
        host && st.players.length === 1 ? h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: () => app.editPublication() }, icon(ICONS.settings), 'Modifier les réglages') : null,
        host && st.players.length > 1 ? h('p', { class: 'muted small' }, 'Les réglages ne changent plus dès qu’un joueur a rejoint.') : null,
      ),
    ),
    host
      ? h(
          'footer',
          { class: 'actionbar two' },
          h('button', { class: 'btn btn-secondary btn-lg', type: 'button', onclick: () => void app.leaveLobby() }, 'Annuler la publication'),
          h(
            'button',
            {
              class: 'btn btn-primary btn-lg',
              type: 'button',
              disabled: !canLaunch || counting,
              onclick: () => {
                if (!room?.launchNow()) toast(session.launchBlocked ?? 'Il faut au moins 2 joueurs, tous connectés.', 'warn');
              },
            },
            icon(ICONS.play),
            counting ? 'Lancement…' : st.players.length < 2 ? 'En attente…' : `Lancer à ${st.players.length}`,
          ),
        )
      : h('footer', { class: 'actionbar' }, h('button', { class: 'btn btn-secondary btn-lg', type: 'button', onclick: () => void app.leaveLobby() }, 'Quitter')),
    countdownOverlay(session),
  );
}
