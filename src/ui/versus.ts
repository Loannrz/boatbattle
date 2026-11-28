/**
 * Écran de combat : plein écran d'environ 3 s au lancement d'une partie.
 *
 * Purement visuel : il ne touche ni à la session ni au réseau. Un toucher (ou Échap, ou Entrée) le ferme ;
 * sinon il se ferme seul. Les cartes sont dessinées en HTML avec les fonctions SVG du profil (avatar, cadre,
 * bannière, badges). Couleurs fixes (celles du papier et des données du profil), donc lisible sur les 6 thèmes.
 * Mouvement : transform et opacity seulement ; prefers-reduced-motion : simple fondu (voir versus.css).
 */

import './versus.css';
import { achievementById } from '../game/achievements';
import { cosmeticName, inkOn } from '../game/cosmetics';
import { recordText, winPercent, type VersusCard } from '../game/versus';
import { h } from './dom';
import { badgeSvg } from './badgeSvg';
import { bannerSvg, framedAvatarSvg } from './cosmeticsSvg';

/** Durée d'affichage avant fermeture automatique (l'animation d'entrée dure environ 1,5 s, le reste est la lecture). */
export const VERSUS_MS = 4200;

export interface VersusHandle {
  /** Remplace le contenu des cartes (un profil est arrivé après l'ouverture) sans rejouer l'animation. */
  update(cards: VersusCard[]): void;
  close(): void;
}

let current: { root: HTMLElement; close: () => void } | null = null;

const signature = (cards: VersusCard[]): string => JSON.stringify(cards.map((c) => [c.name, c.profile, c.me, c.record, c.fallback]));

const cardLabel = (c: VersusCard): string => `${c.name}${c.me ? ' (toi)' : ''}${c.fallback ? ' : profil indisponible' : ''}`;

/** Éléments rendus inertes par un écran de combat (compteur : un écran peut en remplacer un autre pendant son fondu). */
const inertCount = new Map<HTMLElement, number>();

/** Chaque enfant direct de <body> sauf les toasts (annoncés au lecteur d'écran) devient inerte ; retourne ce qu'il faut relâcher. */
function lockPage(): HTMLElement[] {
  const locked: HTMLElement[] = [];
  for (const el of Array.from(document.body.children)) {
    if (!(el instanceof HTMLElement) || el.classList.contains('toasts') || el.tagName === 'SCRIPT') continue;
    const n = inertCount.get(el) ?? 0;
    if (n === 0 && el.hasAttribute('inert')) continue; // déjà inerte pour une autre raison : on n'y touche pas
    inertCount.set(el, n + 1);
    el.setAttribute('inert', '');
    locked.push(el);
  }
  return locked;
}

function unlockPage(locked: HTMLElement[]): void {
  for (const el of locked) {
    const n = (inertCount.get(el) ?? 1) - 1;
    if (n > 0) inertCount.set(el, n);
    else {
      inertCount.delete(el);
      el.removeAttribute('inert');
    }
  }
}

/** Durée de la fermeture en fondu (voir versus.css) et délai pendant lequel un toucher est avalé après la fermeture. */
const FADE_MS = 260;
const SWALLOW_MS = 420;

/** Corps d'une carte (tout sauf l'enveloppe animée). */
function cardBody(c: VersusCard, uid: string): Node[] {
  return rawBody(c, uid).filter((x): x is Node => x !== null);
}

function rawBody(c: VersusCard, uid: string): (Node | null)[] {
  const p = c.profile;
  const accent = p.accent;
  const title = cosmeticName('title', p.title);
  const feats = p.featured
    .map((id) => achievementById(id))
    .filter((a): a is NonNullable<typeof a> => !!a)
    .slice(0, 3);
  const total = p.wins + p.losses;
  return [
    h('div', { class: 'vs-banner', html: bannerSvg(p.banner, { uid: `${uid}n` }) }),
    c.me ? h('span', { class: 'vs-me' }, 'Toi') : null,
    h(
      'div',
      { class: 'vs-head' },
      h('div', { class: 'vs-avatar av-live fr-live', html: framedAvatarSvg(p.avatar, p.frame, accent, { label: null, uid: `${uid}a` }) }),
      h(
        'div',
        { class: 'vs-id' },
        h('strong', { class: 'vs-name' }, c.name),
        h('span', { class: 'vs-title' }, title),
        c.fallback ? null : h('span', { class: 'vs-level', style: { background: accent, color: inkOn(accent) } }, `Niveau ${p.level}`),
      ),
    ),
    // Profil absent ou refusé : on ne montre pas « niveau 1, 0 victoire » comme s'ils étaient vrais.
    c.fallback
      ? h('p', { class: 'vs-unavail' }, 'Profil indisponible')
      : h(
          'div',
          { class: 'vs-badges', 'aria-label': 'Succès en avant' },
          ...feats.map((a, i) => h('span', { class: 'vs-badge', title: a.name, html: badgeSvg(a.glyph, a.rarity, { label: a.name, uid: `${uid}b${i}` }) })),
          feats.length === 0 ? h('span', { class: 'vs-nobadge' }, 'Aucun succès en avant') : null,
        ),
    c.fallback
      ? null
      : h(
          'dl',
          { class: 'vs-stats', 'aria-label': `${p.wins} victoires, ${p.losses} défaites` },
          h('div', null, h('dt', null, 'Victoires'), h('dd', null, String(p.wins))),
          h('div', null, h('dt', null, 'Défaites'), h('dd', null, String(p.losses))),
          h('div', null, h('dt', null, total === 0 ? 'Ratio' : 'Ratio V/D'), h('dd', null, winPercent(p.wins, p.losses))),
        ),
    !c.fallback && p.cry ? h('p', { class: 'vs-cry' }, `« ${p.cry} »`) : null,
    c.record ? h('p', { class: 'vs-record' }, recordText(c.record, c.name)) : null,
  ];
}

/** Positions de départ (hors écran) de chaque carte, selon leur nombre. */
function fromOf(i: number, n: number): { x: string; y: string; r: string } {
  if (n === 2) return i === 0 ? { x: '0vw', y: '-120vh', r: '-4deg' } : { x: '0vw', y: '120vh', r: '4deg' };
  const corners = [
    { x: '-120vw', y: '-60vh', r: '-8deg' },
    { x: '120vw', y: '-60vh', r: '8deg' },
    { x: '-120vw', y: '60vh', r: '8deg' },
    { x: '120vw', y: '60vh', r: '-8deg' },
  ];
  return corners[i] ?? corners[0];
}

/** Ouvre l'écran de combat. Un écran déjà ouvert est remplacé. */
export function showVersus(initial: VersusCard[], onDone?: () => void): VersusHandle {
  current?.close();
  const n = Math.max(1, Math.min(4, initial.length));
  let cards = initial.slice(0, 4);
  let sig = signature(cards);
  let closed = false;
  const seed = Date.now().toString(36);

  const cardEls = cards.map((c, i) => {
    const el = h('article', {
      class: `vs-card${c.me ? ' is-me' : ''}`,
      'aria-label': cardLabel(c),
    });
    el.append(...cardBody(c, `${seed}${i}`));
    return el;
  });
  // Variables CSS (le helper `h` ne pose pas les propriétés personnalisées).
  cardEls.forEach((el, i) => {
    const from = fromOf(i, n);
    el.style.setProperty('--fx', from.x);
    el.style.setProperty('--fy', from.y);
    el.style.setProperty('--fr', from.r);
    el.style.setProperty('--i', String(i));
  });

  const sparks = Array.from({ length: 14 }, (_, k) => {
    const a = (k / 14) * Math.PI * 2 + (k % 2) * 0.2;
    const d = 90 + (k % 3) * 40;
    const sp = h('i', { class: 'vs-spark' });
    sp.style.setProperty('--dx', `${Math.round(Math.cos(a) * d)}px`);
    sp.style.setProperty('--dy', `${Math.round(Math.sin(a) * d)}px`);
    return sp;
  });

  const names = cards.map((c) => c.name).join(' contre ');
  const tap = h('button', { class: 'vs-tap', type: 'button', 'aria-label': 'Passer l’écran de combat' });
  const root = h(
    'div',
    { class: `versus n${n}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': `Écran de combat : ${names}` },
    tap,
    h('div', { class: 'vs-lasers', 'aria-hidden': 'true' }),
    h('div', { class: 'vs-stage' }, ...cardEls),
    h('div', { class: 'vs-clash', 'aria-hidden': 'true' }, h('div', { class: 'vs-flash' }), ...sparks, h('div', { class: 'vs-badge-vs' }, 'VS')),
    h('p', { class: 'vs-hint' }, 'Touche pour continuer'),
  );

  let timer: ReturnType<typeof setTimeout> | null = null;
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const hint = root.querySelector('.vs-hint');

  // Le reste de la page est inerte tant que l'écran est ouvert.
  const inerted = lockPage();

  const onKey = (e: KeyboardEvent) => {
    if (closed) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === 'Tab') {
      // Piège de focus : le seul élément actif est le bouton « passer ».
      e.preventDefault();
      tap.focus({ preventScroll: true });
    }
    // Entrée et Espace activent le bouton (clic natif). Quelqu'un qui navigue au clavier lit à son rythme : plus de fermeture automatique.
    if (e.key !== 'Shift' && timer) {
      clearTimeout(timer);
      timer = null;
      if (hint) hint.textContent = 'Appuie sur Entrée pour continuer';
    }
  };
  const swallow = (e: Event) => {
    e.stopPropagation();
    e.preventDefault();
  };
  function close(): void {
    if (closed) return;
    closed = true;
    if (timer) clearTimeout(timer);
    document.removeEventListener('keydown', onKey, true);
    if (current?.root === root) current = null;
    // Le voile reste cliquable pendant le fondu et un toucher tardif est avalé : rien n'arrive sur l'écran de dessous.
    root.classList.add('vs-out');
    document.addEventListener('click', swallow, true);
    setTimeout(() => document.removeEventListener('click', swallow, true), SWALLOW_MS);
    setTimeout(() => {
      root.remove();
      unlockPage(inerted);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    }, FADE_MS);
    onDone?.();
  }
  tap.addEventListener('click', close);
  document.addEventListener('keydown', onKey, true);
  timer = setTimeout(close, reduced ? VERSUS_MS * 2 : VERSUS_MS);
  document.body.append(root);
  tap.focus({ preventScroll: true });
  current = { root, close };

  return {
    close,
    update(next) {
      if (closed) return;
      const s = signature(next);
      if (s === sig || next.length !== cardEls.length) return;
      sig = s;
      cards = next.slice(0, 4);
      cards.forEach((c, i) => {
        cardEls[i].classList.toggle('is-me', c.me);
        cardEls[i].setAttribute('aria-label', cardLabel(c));
        cardEls[i].replaceChildren(...cardBody(c, `${seed}${i}u${Date.now().toString(36)}`));
      });
    },
  };
}
