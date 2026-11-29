/**
 * Écran Profil : tout est modifiable et enregistré sur ce téléphone (clé `bb.profile`, via le wrapper `store`).
 * Sous-écrans gérés ici : éditeur d'avatar, page Succès. Le prénom est celui de l'appli (`bb.name`),
 * lu et écrit par l'hôte (App.myName / App.setMyName) : il n'existe pas de second nom.
 */

import type { AchievementState } from '../../game/achievements';
import { describeAvatar } from '../../game/avatar';
import { ACCENTS, BANNERS, FRAMES, TITLES, cosmeticName, inkOn, type Cosmetic, type CosmeticKind } from '../../game/cosmetics';
import { ratioText } from '../../game/playerStats';
import { MAX_CRY, MAX_IMPORT_CHARS, MAX_NAME, applyImport, buildExport, cleanCry, exportToJson, parseProfileImport, saveProfile, type Profile } from '../../game/profile';
import { loadProfileView, publicProfileOf, type ProfileView } from '../../game/profileView';
import { showAchievementToasts } from '../achievementToast';
import { badgeSvg } from '../badgeSvg';
import { renderAvatarEditor } from '../avatarEditor';
import { cardSvg, describeCard, esc, SHARE_H, CARD_W } from '../cardSvg';
import { downloadBlob, shareImage, svgToPngBlob } from '../cardShare';
import { bannerSvg, framedAvatarSvg, frameSwatchSvg } from '../cosmeticsSvg';
import { confirmBox, h, icon, toast } from '../dom';
import { ICONS } from '../icons';
import { PI, choiceGrid, fmt, plural, progressBar, svgBox, type ChoiceGrid, type ChoiceItem } from '../profileUi';
import { store } from '../storage';
import { headIcon } from '../headIcon';
import { renderAchievements } from './achievements';

/** Ce que l'écran demande à l'appli. */
export interface ProfileHost {
  myName(): string;
  setMyName(name: string): void;
  goHome(): void;
}

type View = 'profile' | 'avatar' | 'achievements';

const KIND_LABEL: Record<CosmeticKind, string> = { frame: 'cadre', banner: 'bannière', title: 'titre' };

/** Sélecteur de succès à mettre en avant : fenêtre à la manière des autres modales de l'appli. */
function pickAchievement(screen: HTMLElement, unlocked: AchievementState[], taken: string[], current: string | null): Promise<string | null | 'remove'> {
  return new Promise((resolve) => {
    const origin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    let closed = false;
    // Si l'écran change pendant que la fenêtre est ouverte (le bouton d'origine disparaît), on la ferme.
    const watcher = new MutationObserver(() => {
      if (origin && !origin.isConnected) close(null, false);
    });
    const close = (v: string | null | 'remove', restoreFocus = true) => {
      if (closed) return;
      closed = true;
      watcher.disconnect();
      overlay.classList.remove('show');
      document.removeEventListener('keydown', onKey);
      setTimeout(() => overlay.remove(), 200);
      if (restoreFocus && origin?.isConnected) origin.focus();
      resolve(v);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close(null);
        return;
      }
      if (e.key !== 'Tab') return;
      // Le focus reste dans la fenêtre : Tab boucle entre ses boutons.
      const items = [...dialog.querySelectorAll<HTMLElement>('button:not([disabled])')];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialog.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && active === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    const titleId = `pk${Math.random().toString(36).slice(2)}`;
    const choices = unlocked.filter((s) => s.def.id === current || !taken.includes(s.def.id));
    const body =
      choices.length === 0
        ? h('p', { class: 'muted' }, 'Aucun autre succès débloqué pour l’instant.')
        : h(
            'ul',
            { class: 'pk-list' },
            ...choices.map((s, i) =>
              h(
                'li',
                null,
                h(
                  'button',
                  { type: 'button', class: 'pk-item', 'aria-pressed': s.def.id === current ? 'true' : 'false', onclick: () => close(s.def.id) },
                  h('span', { html: badgeSvg(s.def.glyph, s.def.rarity, { size: 44, uid: `pk${i}` }) }),
                  h('span', { class: 'pk-text' }, h('strong', null, s.def.name), h('small', null, s.def.desc)),
                ),
              ),
            ),
          );
    const dialog = h(
      'div',
      { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('h2', { id: titleId }, 'Mettre un succès en avant'),
      h('div', { class: 'modal-body' }, body),
      h(
        'div',
        { class: 'modal-actions' },
        h('button', { class: 'btn btn-secondary', onclick: () => close(null) }, 'Annuler'),
        current ? h('button', { class: 'btn btn-danger', onclick: () => close('remove') }, 'Retirer') : null,
      ),
    );
    const overlay = h('div', { class: 'overlay', onclick: (e: Event) => e.target === overlay && close(null) }, dialog);
    document.body.append(overlay);
    document.addEventListener('keydown', onKey);
    watcher.observe(screen, { childList: true, subtree: true });
    requestAnimationFrame(() => {
      overlay.classList.add('show');
      ((dialog.querySelector('.pk-item') ?? dialog.querySelector('button')) as HTMLElement | null)?.focus();
    });
  });
}

export function renderProfileScreen(host: ProfileHost, start: View = 'profile'): HTMLElement {
  const root = h('div', { class: 'profile-root' });
  let view: ProfileView = loadProfileView(store);
  let profile: Profile = view.profile;
  if (view.newly.length) showAchievementToasts(view.newly);

  const name = () => host.myName().trim();
  const pub = () => publicProfileOf({ profile, level: view.level, stats: view.stats }, name());
  const persist = () => saveProfile(store, profile);

  // ---------- éléments mis à jour en place ----------
  let heroAvatar: HTMLElement;
  let heroBanner: HTMLElement;
  let heroTitle: HTMLElement;
  let cardBox: HTMLElement;
  let frameGrid: ChoiceGrid;
  let bannerGrid: ChoiceGrid;
  let titleGrid: ChoiceGrid;
  let accentGrid: ChoiceGrid;
  let featuredBox: HTMLElement;
  let cryCount: HTMLElement;

  function paintHero(): void {
    heroAvatar.innerHTML = framedAvatarSvg(profile.avatar, profile.frame, profile.accent, { size: 136, className: 'pf-avatar-art', uid: 'hero' });
    heroAvatar.setAttribute('aria-label', `Modifier mon avatar. ${describeAvatar(profile.avatar)}`);
    heroBanner.innerHTML = bannerSvg(profile.banner, { uid: 'herob' });
    heroTitle.textContent = cosmeticName('title', profile.title);
    heroTitle.style.background = profile.accent;
    heroTitle.style.color = inkOn(profile.accent);
  }

  function paintCard(): void {
    cardBox.innerHTML = cardSvg(pub(), { uid: 'pv' });
  }

  function paintFeatured(): void {
    const slots = [0, 1, 2].map((i) => {
      const id = profile.featured[i];
      const s = id ? view.states.find((x) => x.def.id === id) : undefined;
      return h(
        'button',
        {
          type: 'button',
          class: `pf-slot${s ? ' is-set' : ''}`,
          'aria-label': s ? `Succès en avant ${i + 1} : ${s.def.name}. Changer` : `Succès en avant ${i + 1} : vide. Choisir`,
          onclick: () => void editSlot(i),
        },
        s ? svgBox(badgeSvg(s.def.glyph, s.def.rarity, { size: 56, uid: `fs${i}` }), 'pf-slot-art') : h('span', { class: 'pf-slot-plus', 'aria-hidden': 'true' }, icon(ICONS.plus)),
        h('span', { class: 'pf-slot-name' }, s ? s.def.name : 'Choisir'),
      );
    });
    featuredBox.replaceChildren(...slots);
  }

  async function editSlot(i: number): Promise<void> {
    const unlocked = view.states.filter((s) => s.unlocked);
    if (unlocked.length === 0) {
      toast('Débloque d’abord un succès : joue une partie ou fais le tutoriel.', 'info');
      return;
    }
    const cur = profile.featured[i] ?? null;
    const taken = profile.featured.filter((_, k) => k !== i);
    const pick = await pickAchievement(root, unlocked, taken, cur);
    if (pick === null) return;
    const next = [...profile.featured];
    if (pick === 'remove') next.splice(i, 1);
    else if (i < next.length) next[i] = pick;
    else next.push(pick);
    profile = { ...profile, featured: next.slice(0, 3) };
    persist();
    paintFeatured();
    paintCard();
    (featuredBox.children[Math.min(i, featuredBox.children.length - 1)] as HTMLElement | undefined)?.focus();
  }

  // ---------- cosmétiques ----------

  function lockedHint(kind: CosmeticKind, c: Cosmetic): string | undefined {
    const a = achNameFor(kind, c.id);
    return a ? `Succès : ${a}` : undefined;
  }
  function achNameFor(kind: CosmeticKind, id: string): string | null {
    const s = view.states.find((x) => x.def.reward?.kind === kind && x.def.reward.id === id);
    return s ? s.def.name : null;
  }
  const explain = (kind: CosmeticKind) => (it: ChoiceItem) => toast(`Ce ${KIND_LABEL[kind]} se débloque avec le succès « ${achNameFor(kind, it.id) ?? '?'} ».`, 'info');

  function items(kind: CosmeticKind, list: readonly Cosmetic[], visual: (c: Cosmetic, locked: boolean) => string): ChoiceItem[] {
    return list.map((c) => {
      const locked = !view.unlocked[kind].has(c.id);
      return { id: c.id, label: c.name, locked, hint: locked ? lockedHint(kind, c) : undefined, visual: () => visual(c, locked) };
    });
  }

  function setCosmetic(kind: CosmeticKind, id: string): void {
    profile = { ...profile, [kind]: id };
    persist();
    paintHero();
    paintCard();
    if (kind === 'frame') frameGrid.update(id);
    if (kind === 'banner') bannerGrid.update(id);
    if (kind === 'title') titleGrid.update(id);
  }

  function setAccent(hex: string): void {
    profile = { ...profile, accent: hex };
    persist();
    accentGrid.update(hex);
    frameGrid.refresh();
    paintHero();
    paintCard();
  }

  // ---------- sauvegarde, partage ----------

  async function shareCard(btn: HTMLButtonElement): Promise<void> {
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Création de l’image…';
    try {
      const l = view.level;
      const s = view.stats;
      const lines = [
        `${plural(s.games, 'partie', 'parties')}, ${plural(s.wins, 'victoire', 'victoires')}, record de ${plural(s.bestStreak, 'victoire', 'victoires')} d’affilée`,
        s.accuracy === null ? 'Aucune déclaration pour l’instant' : `Précision des déclarations : ${Math.round(s.accuracy * 100)} %`,
      ];
      const p = pub();
      const svg = cardSvg(p, { uid: 'share', label: describeCard(p), share: { xpRatio: l.ratio, xpText: l.need > 0 ? `${fmt(l.into)} / ${fmt(l.need)} points` : `${fmt(l.xp)} points`, lines } });
      const blob = await svgToPngBlob(svg, CARD_W, SHARE_H, 3);
      const out = await shareImage(blob, 'boatbattle-carte.png', `Ma carte Boatbattle : ${p.name}`);
      if (out === 'downloaded') toast('Image enregistrée dans tes téléchargements.', 'ok');
    } catch {
      toast('Impossible de créer l’image de la carte sur ce navigateur.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
      btn.prepend(icon(PI.share));
    }
  }

  function doExport(): void {
    try {
      const text = exportToJson(buildExport(store, name()));
      downloadBlob(new Blob([text], { type: 'application/json' }), 'boatbattle-profil.json');
      toast('Profil exporté dans un fichier JSON.', 'ok');
    } catch {
      toast('L’export a échoué.', 'error');
    }
  }

  async function doImport(file: File | undefined): Promise<void> {
    if (!file) return;
    if (file.size > MAX_IMPORT_CHARS) {
      toast('Ce fichier est trop gros pour être un profil Boatbattle.', 'error');
      return;
    }
    let text = '';
    try {
      text = await file.text();
    } catch {
      toast('Impossible de lire ce fichier.', 'error');
      return;
    }
    const res = parseProfileImport(text);
    if (!res.ok) {
      toast(res.error, 'error', 5000);
      return;
    }
    const d = res.data;
    const ok = await confirmBox(
      'Importer ce profil ?',
      `Profil de « ${d.name || 'sans prénom'} », ${plural(d.career.length, 'partie', 'parties')} de carrière. Ton avatar, ton titre et tes cosmétiques seront remplacés ; les statistiques et les succès des deux profils sont réunis.`,
      'Importer',
    );
    if (!ok) return;
    let r: ReturnType<typeof applyImport>;
    try {
      r = applyImport(store, d);
    } catch {
      toast('L’import a échoué : ce profil n’a pas pu être appliqué. Rien n’a été confirmé, vérifie ton profil.', 'error', 6000);
      reload();
      return;
    }
    if (r.name) host.setMyName(r.name);
    reload();
    if (r.saved) toast('Profil importé.', 'ok');
    else toast('Import incomplet : le stockage du navigateur est plein ou bloqué, une partie du profil n’a pas été enregistrée.', 'error', 7000);
  }

  // ---------- page principale ----------

  function stat(label: string, value: string, sub?: string): HTMLElement {
    return h('div', { class: 'pf-stat' }, h('dt', null, label), h('dd', null, value, sub ? h('small', null, sub) : null));
  }

  function build(): HTMLElement {
    const s = view.stats;
    const l = view.level;

    heroAvatar = h('button', { type: 'button', class: 'pf-avatar av-live fr-live', onclick: () => show('avatar') });
    heroBanner = h('div', { class: 'pf-banner fr-live' });
    heroTitle = h('span', { class: 'pf-title' });

    const nameInput = h('input', {
      id: 'pf-name',
      class: 'input',
      type: 'text',
      maxlength: MAX_NAME,
      autocomplete: 'given-name',
      value: host.myName(),
      placeholder: 'Ton prénom',
      oninput: (e: Event) => {
        host.setMyName((e.target as HTMLInputElement).value);
        paintCard();
      },
    });

    const cryInput = h('input', {
      id: 'pf-cry',
      class: 'input',
      type: 'text',
      maxlength: MAX_CRY,
      value: profile.cry,
      placeholder: 'Une phrase courte pour tes adversaires',
      'aria-describedby': 'pf-cry-count',
      oninput: (e: Event) => {
        const v = (e.target as HTMLInputElement).value;
        cryCount.textContent = `${v.length} / ${MAX_CRY}`;
        profile = { ...profile, cry: cleanCry(v) };
        persist();
        paintCard();
      },
    });
    cryCount = h('span', { id: 'pf-cry-count', class: 'pf-count muted small' }, `${profile.cry.length} / ${MAX_CRY}`);

    accentGrid = choiceGrid({
      label: 'Couleur d’accent',
      items: ACCENTS.map((a) => ({ id: a.hex, label: a.name, visual: () => `<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true" focusable="false"><circle cx="20" cy="20" r="16" fill="${a.hex}" stroke="#2b2233" stroke-width="3"/><path class="tick" d="M12 20.5l5.5 5.5L28 15" fill="none" stroke="${inkOn(a.hex)}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>` })),
      current: profile.accent,
      className: 'swatches accents',
      showLabels: false,
      onPick: setAccent,
    });

    frameGrid = choiceGrid({
      label: 'Cadre d’avatar',
      items: items('frame', FRAMES, (c, locked) => frameSwatchSvg(c.id, profile.accent, locked)),
      current: profile.frame,
      className: 'frames',
      onPick: (id) => setCosmetic('frame', id),
      onLocked: explain('frame'),
    });
    bannerGrid = choiceGrid({
      label: 'Bannière de profil',
      items: items('banner', BANNERS, (c) => bannerSvg(c.id, { uid: `bs${c.id}` })),
      current: profile.banner,
      className: 'banners',
      onPick: (id) => setCosmetic('banner', id),
      onLocked: explain('banner'),
    });
    titleGrid = choiceGrid({
      label: 'Titre',
      items: items('title', TITLES, (c) => `<span class="title-chip">${esc(c.name)}</span>`),
      current: profile.title,
      className: 'titles',
      showLabels: false,
      onPick: (id) => setCosmetic('title', id),
      onLocked: explain('title'),
    });

    featuredBox = h('div', { class: 'pf-slots' });
    cardBox = h('div', { class: 'pf-card' });

    const last5 = s.last5.length
      ? h(
          'ol',
          { class: 'pf-last5', 'aria-label': 'Cinq dernières parties, de la plus récente à la plus ancienne' },
          ...s.last5.map((w) => h('li', { class: w ? 'is-win' : 'is-loss', 'aria-label': w ? 'Victoire' : 'Défaite' }, w ? 'V' : 'D')),
        )
      : null;

    const friendsEl =
      view.friends.length === 0
        ? h('p', { class: 'muted' }, 'Pas encore d’adversaire. Joue en ligne avec des amis : leurs prénoms et vos scores apparaîtront ici.')
        : h(
            'div',
            null,
            view.rival
              ? h('p', { class: 'pf-rival' }, h('strong', null, 'Ton rival : '), `${view.rival.name}, ${plural(view.rival.games, 'partie', 'parties')} (${view.rival.wins} V, ${view.rival.losses} D)`)
              : h('p', { class: 'muted small' }, 'Ton rival apparaît après deux parties contre la même personne.'),
            h(
              'ul',
              { class: 'pf-friends' },
              ...view.friends.slice(0, 12).map((f) =>
                h(
                  'li',
                  null,
                  h('span', { class: 'pf-friend-name' }, f.name),
                  h('span', { class: 'pf-friend-score' }, `${f.wins} V, ${f.losses} D`),
                  progressBar(f.games ? f.wins / f.games : 0, `${f.name} : ${f.wins} victoires, ${f.losses} défaites`, 'pf-friend-bar'),
                ),
              ),
            ),
          );

    const shareBtn = h('button', { type: 'button', class: 'btn btn-primary', onclick: () => void shareCard(shareBtn) }, icon(PI.share), 'Partager ma carte');
    const importInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'sr-only', tabindex: -1, 'aria-hidden': 'true', onchange: (e: Event) => { const t = e.target as HTMLInputElement; void doImport(t.files?.[0]); t.value = ''; } });

    const el = h(
      'div',
      { class: 'screen profile' },
      h(
        'header',
        { class: 'topbar' },
        h('button', { class: 'icon-btn', 'aria-label': 'Retour à l’accueil', onclick: () => host.goHome() }, icon(ICONS.chevronLeft)),
        h('h1', { class: 'grow' }, headIcon('Profil'), 'Profil'),
        h('button', { class: 'icon-btn', 'aria-label': 'Voir les succès', onclick: () => show('achievements') }, icon(PI.trophy)),
      ),
      h(
        'main',
        { class: 'scroll' },
        h(
          'section',
          { class: 'pf-hero', 'aria-label': 'Mon profil' },
          heroBanner,
          heroAvatar,
          h(
            'div',
            { class: 'pf-hero-body' },
            h('button', { type: 'button', class: 'btn btn-secondary btn-sm pf-edit', onclick: () => show('avatar') }, icon(PI.edit), 'Modifier l’avatar'),
            h('label', { class: 'field', for: 'pf-name' }, h('span', null, 'Prénom (aussi utilisé dans le salon)'), nameInput),
            h('p', { class: 'pf-title-line' }, heroTitle),
            h(
              'div',
              { class: 'pf-level' },
              h('strong', { class: 'pf-level-num' }, `Niveau ${l.level}`),
              progressBar(l.ratio, `Expérience : ${l.need > 0 ? `${l.into} sur ${l.need}` : 'niveau maximal'}`),
              h('span', { class: 'muted small' }, l.need > 0 ? `${fmt(l.into)} / ${fmt(l.need)} points pour le niveau ${l.level + 1}` : `${fmt(l.xp)} points, niveau maximal`),
              h('span', { class: 'muted small' }, 'Points : 10 par partie, 30 de plus pour une victoire (5 pour une défaite), 2 par déclaration juste. Le puzzle du jour rapporte 15, plus des bonus (sans faute, bon score, série de jours).'),
            ),
          ),
        ),
        h('h2', { class: 'section-title' }, 'Ma carte de combat'),
        h('p', { class: 'muted small pf-note' }, 'C’est ce que verront tes adversaires quand une partie se lance. Elle se met à jour en direct.'),
        cardBox,
        h('div', { class: 'btn-row' }, shareBtn),
        h('h2', { class: 'section-title' }, 'Personnaliser'),
        h('label', { class: 'field', for: 'pf-cry' }, h('span', null, 'Cri de guerre'), cryInput, cryCount),
        h('div', { class: 'pf-block' }, h('h3', null, 'Couleur d’accent'), accentGrid.el),
        h('div', { class: 'pf-block' }, h('h3', null, 'Cadre d’avatar'), h('p', { class: 'muted small' }, 'Les cadres verrouillés se gagnent avec des succès.'), frameGrid.el),
        h('div', { class: 'pf-block' }, h('h3', null, 'Bannière'), bannerGrid.el),
        h('div', { class: 'pf-block' }, h('h3', null, 'Titre'), h('p', { class: 'muted small' }, 'Affiché sous ton nom. Les titres verrouillés se gagnent avec des succès.'), titleGrid.el),
        h('h2', { class: 'section-title' }, 'Succès en avant'),
        h('p', { class: 'muted small pf-note' }, `Choisis jusqu’à 3 succès parmi les ${view.states.filter((x) => x.unlocked).length} débloqués. Ils s’affichent sur ta carte.`),
        featuredBox,
        h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => show('achievements') }, icon(PI.trophy), `Tous les succès (${view.states.filter((x) => x.unlocked).length} sur ${view.states.length})`),
        h('h2', { class: 'section-title' }, 'Statistiques'),
        s.games === 0
          ? h('p', { class: 'muted' }, 'Aucune partie terminée pour l’instant. Les parties contre le robot et en ligne comptent ; le mode « un seul téléphone » ne compte pas.')
          : h(
              'div',
              null,
              h(
                'dl',
                { class: 'pf-stats' },
                stat('Parties', fmt(s.games)),
                stat('Victoires', fmt(s.wins)),
                stat('Défaites', fmt(s.losses)),
                stat('Ratio V / D', ratioText(s)),
                stat('Série en cours', fmt(s.streak), s.streak > 1 ? ' victoires' : ' victoire'),
                stat('Meilleure série', fmt(s.bestStreak)),
                stat('Précision', s.accuracy === null ? '-' : `${Math.round(s.accuracy * 100)} %`, s.accuracy === null ? '' : ' des déclarations'),
                stat('Tirs par pièce coulée', s.shotsPerSunk === null ? '-' : (Math.round(s.shotsPerSunk * 10) / 10).toLocaleString('fr-FR')),
              ),
              h('div', { class: 'pf-last' }, h('span', { class: 'muted small' }, '5 dernières parties'), last5),
            ),
        h('h2', { class: 'section-title' }, 'Habitudes'),
        h(
          'div',
          { class: 'pf-pair' },
          h('div', { class: 'pf-tile' }, h('span', { class: 'muted small' }, 'Pièce fétiche'), h('strong', null, view.shape ? view.shape.name : 'Pas encore'), h('small', { class: 'muted' }, view.shape ? `Coulée ${plural(view.shape.count, 'fois', 'fois')}` : 'La forme que tu coules le plus')),
          h('div', { class: 'pf-tile' }, h('span', { class: 'muted small' }, 'Mode préféré'), h('strong', null, view.mode ? view.mode.name : 'Pas encore'), h('small', { class: 'muted' }, view.mode ? `${plural(view.mode.count, 'partie', 'parties')}` : 'Le mode que tu joues le plus')),
        ),
        h('h2', { class: 'section-title' }, 'Bilan contre tes amis'),
        friendsEl,
        h('h2', { class: 'section-title' }, 'Sauvegarde du profil'),
        h('p', { class: 'muted small pf-note' }, 'Un fichier pour retrouver ton profil sur un autre navigateur : avatar, titre, cadre, statistiques et succès. L’import réunit les deux profils.'),
        h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'btn btn-secondary', onclick: doExport }, icon(PI.download), 'Exporter'), h('button', { type: 'button', class: 'btn btn-secondary', onclick: () => importInput.click() }, icon(PI.upload), 'Importer'), importInput),
        h('p', { class: 'muted small pf-note' }, 'Ton profil reste sur ce téléphone. Seule ta carte de combat est montrée à tes adversaires.'),
      ),
    );
    paintHero();
    paintCard();
    paintFeatured();
    return el;
  }

  // ---------- navigation entre sous-écrans ----------

  function reload(): void {
    view = loadProfileView(store);
    profile = view.profile;
    if (view.newly.length) showAchievementToasts(view.newly);
    show('profile');
  }

  function show(v: View): void {
    if (v === 'avatar') {
      const ed = renderAvatarEditor({
        avatar: profile.avatar,
        onChange: (a) => {
          profile = { ...profile, avatar: a };
          persist();
        },
        onDone: () => {
          show('profile');
          root.querySelector<HTMLElement>('.pf-edit')?.focus(); // retour sur « Modifier l'avatar »
        },
      });
      root.replaceChildren(ed.el);
      ed.focus();
      return;
    }
    if (v === 'achievements') {
      view = loadProfileView(store);
      if (view.newly.length) showAchievementToasts(view.newly); // loadProfileView les a marqués annoncés : on les affiche
      root.replaceChildren(renderAchievements({ states: view.states, onBack: () => (start === 'profile' ? show('profile') : host.goHome()), backLabel: start === 'profile' ? 'Retour au profil' : 'Retour à l’accueil' }));
      return;
    }
    const scroll = root.querySelector('.scroll')?.scrollTop ?? 0;
    root.replaceChildren(build());
    const sc = root.querySelector('.scroll');
    if (sc && scroll) sc.scrollTop = scroll;
  }

  // Écran d'ouverture
  if (start === 'achievements') show('achievements');
  else show('profile');

  return root;
}
