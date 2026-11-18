/**
 * Réactions émojis : bouton + panneau de choix, et bulles en haut à gauche.
 * Les bulles vivent dans un conteneur fixe, hors des écrans : elles survivent aux rendus.
 */

import type { PlayerSession } from '../game/session';
import { EMOTES } from '../game/emotes';
import { h, toast } from './dom';
import { emotesEnabled } from './storage';
import './emotes.css';

const MAX_BUBBLES = 3;
const BUBBLE_MS = 3000;

let bubbleHost: HTMLElement | null = null;

/** Affiche une bulle (3 au plus : la plus ancienne part). */
export function showEmote(name: string, color: string, id: number): void {
  const emoji = EMOTES[id];
  if (!emoji) return;
  if (!bubbleHost || !bubbleHost.isConnected) {
    bubbleHost = h('div', { class: 'emote-bubbles', 'aria-live': 'polite', role: 'status' });
    document.body.append(bubbleHost);
  }
  while (bubbleHost.children.length >= MAX_BUBBLES) bubbleHost.firstElementChild?.remove();
  const who = name.trim() || 'Joueur';
  const el = h(
    'div',
    { class: 'emote-bubble', 'aria-label': `${who} : réaction ${emoji}` },
    h('span', { class: 'pchip-dot emote-dot', style: { background: color }, 'aria-hidden': 'true' }, (who[0] ?? '?').toUpperCase()),
    h('span', { class: 'emote-name' }, who),
    h('span', { class: 'emote-emoji', 'aria-hidden': 'true' }, emoji),
  );
  bubbleHost.append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 260);
  }, BUBBLE_MS);
}

let openPanel: { close: () => void } | null = null;

function openEmotePanel(session: PlayerSession, anchor: HTMLElement): void {
  openPanel?.close();
  const close = () => {
    panel.remove();
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey);
    if (openPanel?.close === close) openPanel = null;
    anchor.setAttribute('aria-expanded', 'false');
  };
  const onOutside = (e: Event) => {
    if (!panel.contains(e.target as Node) && !anchor.contains(e.target as Node)) close();
  };
  const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
  const panel = h(
    'div',
    { class: 'emote-panel', role: 'dialog', 'aria-label': 'Réactions' },
    ...EMOTES.map((emoji, id) =>
      h(
        'button',
        {
          class: 'emote-pick',
          type: 'button',
          'aria-label': `Envoyer ${emoji}`,
          onclick: () => {
            close();
            const r = session.sendEmote(id);
            if (r === 'rate') toast('Doucement : un émoji par seconde.', 'info', 1500);
            else if (r === 'offline') toast('Hors ligne : l’émoji n’est pas parti.', 'warn', 2000);
          },
        },
        emoji,
      ),
    ),
  );
  document.body.append(panel);
  anchor.setAttribute('aria-expanded', 'true');
  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey);
  openPanel = { close };
}

/** Bouton 😀 de la barre du haut (parties en ligne seulement, et seulement si les réactions sont affichées). */
export function emoteButton(session: PlayerSession, online: boolean): HTMLElement | null {
  if (!online || !emotesEnabled()) return null;
  const btn = h('button', { class: 'icon-btn emote-btn', type: 'button', 'aria-label': 'Réagir avec un émoji', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' }, '😀');
  btn.addEventListener('click', () => (openPanel ? openPanel.close() : openEmotePanel(session, btn)));
  return btn;
}

/** Ferme le panneau et efface les bulles (changement de partie, retour à l'accueil). */
export function clearEmotes(): void {
  openPanel?.close();
  bubbleHost?.replaceChildren();
}
