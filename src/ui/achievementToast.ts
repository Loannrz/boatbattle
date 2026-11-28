/**
 * Notification de déblocage d'un succès : carte animée (le badge apparaît) en haut de l'écran.
 *
 * - Hôte à part (le toast de l'appli est limité à 2 messages, en bas, au-dessus des boutons de jeu).
 * - Non bloquante : ne capte aucun appui (pointer-events: none), disparaît seule, file d'attente
 *   (un succès à la fois, 4,4 s chacun), annoncée aux lecteurs d'écran (role=status).
 * - Mouvement : transform et opacity seulement ; prefers-reduced-motion : simple fondu (voir profile.css).
 * - `checkAchievementsSoon` calcule les succès une fois la partie enregistrée et n'annonce que les nouveaux
 *   (la mémoire de checkAchievements garantit qu'un succès n'est jamais annoncé deux fois).
 */

import './profile.css';
import { checkAchievements, RARITY_LABEL, type AchievementState } from '../game/achievements';
import { cosmeticName } from '../game/cosmetics';
import { h } from './dom';
import { badgeSvg } from './badgeSvg';
import { store } from './storage';

const SHOW_MS = 4400;
const rewardText = (s: AchievementState): string => {
  const r = s.def.reward;
  if (!r) return '';
  const kind = r.kind === 'frame' ? 'Cadre' : r.kind === 'banner' ? 'Bannière' : 'Titre';
  return `${kind} débloqué : ${cosmeticName(r.kind, r.id)}`;
};

let host: HTMLElement | null = null;
const queue: AchievementState[] = [];
/** Succès déjà affichés pendant cette session : si le stockage est plein, la mémoire des annonces ne s'écrit pas et le même succès reviendrait. */
const shown = new Set<string>();
let running = false;

function ensureHost(): HTMLElement {
  if (!host || !host.isConnected) {
    host = h('div', { class: 'ach-toasts', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
    document.body.append(host);
  }
  return host;
}

function next(): void {
  const s = queue.shift();
  if (!s) {
    running = false;
    return;
  }
  running = true;
  const card = h(
    'div',
    { class: `ach-toast rarity-${s.def.rarity}` },
    h('span', { class: 'ach-toast-badge', html: badgeSvg(s.def.glyph, s.def.rarity, { size: 56, uid: `t${Date.now().toString(36)}` }) }),
    h(
      'span',
      { class: 'ach-toast-text' },
      h('small', null, `Succès débloqué (${RARITY_LABEL[s.def.rarity].toLowerCase()})`),
      h('strong', null, s.def.name),
      rewardText(s) ? h('span', { class: 'ach-toast-reward' }, rewardText(s)) : null,
    ),
  );
  ensureHost().replaceChildren(card);
  requestAnimationFrame(() => requestAnimationFrame(() => card.classList.add('show')));
  setTimeout(() => {
    card.classList.remove('show');
    setTimeout(() => {
      card.remove();
      next();
    }, 320);
  }, SHOW_MS);
}

/** Affiche les notifications l'une après l'autre. */
export function showAchievementToasts(list: readonly AchievementState[]): void {
  const fresh = list.filter((s) => !shown.has(s.def.id));
  for (const s of fresh) shown.add(s.def.id);
  if (fresh.length === 0) return;
  queue.push(...fresh);
  if (!running) next();
}

/** Recalcule les succès et annonce les nouveaux. Ne lève jamais (un souci ici ne doit pas gêner la partie). */
export function announceNewAchievements(): void {
  try {
    const { newly } = checkAchievements(store);
    if (newly.length) showAchievementToasts(newly);
  } catch {
    /* le profil ne doit jamais gêner le jeu */
  }
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Même chose, un peu plus tard (la partie vient d'être enregistrée ; l'écran de fin s'affiche d'abord). */
export function checkAchievementsSoon(delayMs = 900): void {
  if (timer !== null) return;
  timer = setTimeout(() => {
    timer = null;
    announceNewAchievements();
  }, delayMs);
}
