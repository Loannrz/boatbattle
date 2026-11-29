/**
 * Entrées de l'accueil : bouton Profil (mini-avatar et niveau) et bouton Succès.
 * Une seule fonction, branchée en une ligne dans home.ts. Recalcule aussi les succès : si l'un d'eux vient
 * d'être débloqué (tutoriel, puzzle du jour), la notification apparaît à l'arrivée sur l'accueil.
 */

import { cosmeticName } from '../../game/cosmetics';
import { loadProfileView } from '../../game/profileView';
import { avatarSvg } from '../avatarSvg';
import { showAchievementToasts } from '../achievementToast';
import { h } from '../dom';
import { icon3d } from '../icons';
import { plural } from '../profileUi';
import { store } from '../storage';
import type { App } from '../app';

export function profileHomeBlock(app: App): HTMLElement[] {
  try {
    const view = loadProfileView(store);
    if (view.newly.length) showAchievementToasts(view.newly);
    const name = app.myName().trim();
    const done = view.states.filter((s) => s.unlocked).length;
    return [
      h(
        'div',
        { class: 'home-tiles' },
        h(
          'button',
          { class: 'menu-btn tile pf-entry', onclick: () => app.openProfile() },
          h('span', { class: 'pf-entry-avatar av-live', html: avatarSvg(view.profile.avatar, { size: 48, label: null, uid: 'home' }) }),
          h('span', { class: 'menu-text' }, h('strong', null, name || 'Mon profil'), h('small', null, `Niveau ${view.level.level}, ${cosmeticName('title', view.profile.title)}`)),
        ),
        h(
          'button',
          { class: 'menu-btn tile', onclick: () => app.openAchievements() },
          icon3d('trophy'),
          h('span', { class: 'menu-text' }, h('strong', null, 'Succès'), h('small', null, `${done} sur ${view.states.length} débloqués${view.stats.games === 0 ? '' : `, ${plural(view.stats.wins, 'victoire', 'victoires')}`}`)),
        ),
      ),
    ];
  } catch {
    return []; // le profil ne doit jamais empêcher l'accueil de s'afficher
  }
}
