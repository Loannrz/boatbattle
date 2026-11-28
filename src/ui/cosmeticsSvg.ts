/**
 * Dessin des cadres d'avatar et des bannières de profil (chaînes SVG pures, sans DOM).
 * Cadre : boîte de 120 × 120 avec une marge de 12 pour les flammes et ornements (viewBox -12 -12 144 144), l'avatar (100 × 100) est placé au centre. Bannière : 360 × 100.
 * Les animations (classes `fr-*`) ne tournent que sous un conteneur `.fr-live` (voir profile.css)
 * et sont coupées par prefers-reduced-motion.
 */

import { avatarInner } from './avatarSvg';
import { describeAvatar, type Avatar } from '../game/avatar';
import { DEFAULT_ACCENT } from '../game/cosmetics';

const OUT = '#2b2233';
const n1 = (x: number) => String(Math.round(x * 10) / 10);
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function starPath(cx: number, cy: number, r: number, k = 0.45): string {
  const p: string[] = [];
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * k;
    const t = -Math.PI / 2 + (i * Math.PI) / 5;
    p.push(`${n1(cx + rr * Math.cos(t))} ${n1(cy + rr * Math.sin(t))}`);
  }
  return `M${p.join('L')}Z`;
}

const grad = (id: string, stops: [number, string][], x2 = 1, y2 = 1) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;

function metal(id: string, stops: [number, string][], rim: string): { back: string; front: string } {
  const g = `${id}`;
  const gems = [0, 90, 180, 270].map((a) => `<circle cx="60" cy="5.2" r="2.6" fill="${rim}" stroke="${OUT}" stroke-width="1.4" transform="rotate(${a} 60 60)"/>`).join('');
  return {
    back: `<defs>${grad(g, stops)}</defs><circle cx="60" cy="60" r="55.5" fill="none" stroke="${OUT}" stroke-width="9.6"/><circle cx="60" cy="60" r="55.5" fill="none" stroke="url(#${g})" stroke-width="6.4"/>`,
    front: gems,
  };
}

/** Éléments à dessiner derrière puis devant l'avatar. */
export function frameParts(id: string, accent: string, uid: string): { back: string; front: string } {
  const g = (s: string) => `${uid}-${s}`;
  switch (id) {
    case 'bronze':
      return metal(g('bz'), [[0, '#f0b27a'], [0.5, '#b86f37'], [1, '#e4a066']], '#f6c9a0');
    case 'argent':
      return metal(g('ag'), [[0, '#ffffff'], [0.5, '#a9b0bd'], [1, '#e9edf3']], '#ffffff');
    case 'or':
      return metal(g('or'), [[0, '#ffe58a'], [0.5, '#e0a41d'], [1, '#fff0a8']], '#fff7c9');
    case 'flammes': {
      const fl = Array.from({ length: 12 }, (_, i) => {
        const a = i * 30;
        const big = i % 2 === 0;
        const d = big ? 'M0 2C-8 -6 -6 -18 0 -30C6 -18 8 -6 0 2Z' : 'M0 2C-6 -4 -4 -12 0 -20C4 -12 6 -4 0 2Z';
        const inner = big ? 'M0 0C-4 -5 -3 -11 0 -18C3 -11 4 -5 0 0Z' : 'M0 0C-3 -3 -2 -8 0 -12C2 -8 3 -3 0 0Z';
        return `<g transform="rotate(${a} 60 60)"><g transform="translate(60 11) scale(.7)"><g class="fr-flame" style="animation-delay:${(i * 0.17).toFixed(2)}s"><path d="${d}" fill="#f5622d" stroke="${OUT}" stroke-width="2" stroke-linejoin="round"/><path d="${inner}" fill="#ffd34d"/></g></g></g>`;
      }).join('');
      return { back: `<circle cx="60" cy="60" r="54" fill="none" stroke="${OUT}" stroke-width="9"/><circle cx="60" cy="60" r="54" fill="none" stroke="#e5482d" stroke-width="5.6"/>${fl}`, front: '' };
    }
    case 'lasers': {
      const beams = [0, 90, 180, 270].map((a) => `<g transform="rotate(${a + 45} 60 60)"><path d="M60 2V16" stroke="${OUT}" stroke-width="7" stroke-linecap="round"/><path d="M60 2V16" stroke="#ff3b4d" stroke-width="3.6" stroke-linecap="round"/></g>`).join('');
      return {
        back: `<circle cx="60" cy="60" r="55" fill="none" stroke="${OUT}" stroke-width="9.6"/><circle cx="60" cy="60" r="55" fill="none" stroke="#3a3350" stroke-width="6.4"/><g class="fr-spin"><circle cx="60" cy="60" r="55" fill="none" stroke="#ff3b4d" stroke-width="3.4" stroke-dasharray="14 29" stroke-linecap="round"/></g>`,
        front: beams,
      };
    }
    case 'etoiles': {
      const pts: [number, number, number][] = [[60, 5, 6], [105, 30, 4.4], [112, 76, 5.2], [84, 108, 4.4], [34, 110, 5.4], [8, 72, 4.4], [14, 28, 5.2]];
      const st = pts.map(([x, y, r], i) => `<path class="fr-twinkle" style="animation-delay:${(i * 0.3).toFixed(1)}s" d="${starPath(x, y, r)}" fill="#ffd84d" stroke="${OUT}" stroke-width="1.6" stroke-linejoin="round"/>`).join('');
      return { back: `<circle cx="60" cy="60" r="54.6" fill="none" stroke="${OUT}" stroke-width="9.4"/><circle cx="60" cy="60" r="54.6" fill="none" stroke="#2c3170" stroke-width="6.2"/>`, front: st };
    }
    case 'brume': {
      const puffs = (cx: number, cy: number, s: number) => `<g transform="translate(${cx} ${cy}) scale(${s})"><circle cx="-9" cy="2" r="8" fill="#fff"/><circle cx="0" cy="-3" r="10" fill="#fff"/><circle cx="10" cy="2" r="8" fill="#fff"/></g>`;
      return {
        back: `<circle cx="60" cy="60" r="55" fill="none" stroke="${OUT}" stroke-width="9"/><circle cx="60" cy="60" r="55" fill="none" stroke="#c5d3e2" stroke-width="5.6"/>`,
        front: `<g fill="#fff" fill-opacity=".92" stroke="${OUT}" stroke-width="0"><g class="fr-drift">${puffs(24, 104, 0.9)}${puffs(98, 100, 0.8)}</g><g class="fr-drift2">${puffs(18, 22, 0.7)}${puffs(104, 18, 0.62)}</g></g>`,
      };
    }
    case 'vagues': {
      const wave = (y: number, c: string, cls: string) => `<g class="${cls}"><path d="M-12 ${y}q8 -9 16 0t16 0t16 0t16 0t16 0t16 0t16 0t16 0t16 0t16 0V132H-12Z" fill="${c}"/></g>`;
      return {
        back: `<circle cx="60" cy="60" r="55" fill="none" stroke="${OUT}" stroke-width="9"/><circle cx="60" cy="60" r="55" fill="none" stroke="#2f8fd0" stroke-width="5.6"/>`,
        front: `<clipPath id="${g('wc')}"><circle cx="60" cy="60" r="54"/></clipPath><g clip-path="url(#${g('wc')})">${wave(94, '#b7e4fa', 'fr-wave')}${wave(101, '#4fb0e8', 'fr-wave2')}</g><circle cx="60" cy="60" r="55" fill="none" stroke="${OUT}" stroke-width="2"/>`,
      };
    }
    case 'barre': {
      const spokes = Array.from({ length: 8 }, (_, i) => `<g transform="rotate(${i * 45} 60 60)"><path d="M60 4V-1" stroke="${OUT}" stroke-width="8" stroke-linecap="round"/><path d="M60 4V-1" stroke="#a9693a" stroke-width="4.6" stroke-linecap="round"/><circle cx="60" cy="-1.4" r="3.6" fill="#d9a066" stroke="${OUT}" stroke-width="1.8"/></g>`).join('');
      return { back: `<g transform="translate(0 4)">${spokes}</g><circle cx="60" cy="64" r="52" fill="none" stroke="${OUT}" stroke-width="10"/><circle cx="60" cy="64" r="52" fill="none" stroke="#b97a45" stroke-width="6.4"/>`, front: '' };
    }
    case 'legende': {
      const g1 = g('lg');
      const sp = [[60, 4, 6], [112, 60, 5], [60, 116, 5.4], [8, 60, 5]].map(([x, y, r], i) => `<path class="fr-twinkle" style="animation-delay:${(i * 0.4).toFixed(1)}s" d="${starPath(x, y, r + 2, 0.3)}" fill="#fff" stroke="${OUT}" stroke-width="1.6" stroke-linejoin="round"/>`).join('');
      return {
        back: `<defs>${grad(g1, [[0, '#ff5f9e'], [0.25, '#ffb84d'], [0.5, '#7be88a'], [0.75, '#4fb6ff'], [1, '#b57bff']])}</defs><circle cx="60" cy="60" r="55.5" fill="none" stroke="${OUT}" stroke-width="10.4"/><circle cx="60" cy="60" r="55.5" fill="none" stroke="url(#${g1})" stroke-width="7.2"/>`,
        front: sp,
      };
    }
    case 'corail': {
      const branch = (a: number, big: boolean) => {
        const d = big ? 'M0 2V-12M0 -6L-6 -14M0 -9L6 -17' : 'M0 2V-8M0 -4L-4 -10';
        return `<g transform="rotate(${a} 60 60)"><g transform="translate(60 6)"><path d="${d}" fill="none" stroke="${OUT}" stroke-width="6.4" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${big ? '#ff6f61' : '#ff9b8a'}" stroke-width="3.2" stroke-linecap="round"/></g></g>`;
      };
      const br = Array.from({ length: 12 }, (_, i) => branch(i * 30 + 15, i % 2 === 0)).join('');
      return {
        back: `<circle cx="60" cy="60" r="54" fill="none" stroke="${OUT}" stroke-width="9"/><circle cx="60" cy="60" r="54" fill="none" stroke="#f4a08f" stroke-width="5.6"/>`,
        front: `<g class="fr-drift">${br}</g>`,
      };
    }
    case 'tonnerre': {
      const bolt = (a: number) => `<g transform="rotate(${a} 60 60)"><path class="fr-twinkle" style="animation-delay:${((a / 90) * 0.35).toFixed(2)}s" transform="translate(60 6)" d="M3 -9L-5 2H0L-3 11L6 -1H1Z" fill="#ffe14d" stroke="${OUT}" stroke-width="1.6" stroke-linejoin="round"/></g>`;
      return {
        back: `<circle cx="60" cy="60" r="55" fill="none" stroke="${OUT}" stroke-width="9.6"/><circle cx="60" cy="60" r="55" fill="none" stroke="#2a2f55" stroke-width="6.4"/><circle cx="60" cy="60" r="55" fill="none" stroke="#7aa7ff" stroke-width="1.6" stroke-dasharray="3 7"/>`,
        front: [0, 90, 180, 270].map(bolt).join(''),
      };
    }
    case 'perles': {
      const g1 = g('pl');
      const pearls = Array.from({ length: 12 }, (_, i) => {
        const t = (i * Math.PI) / 6;
        return `<circle cx="${n1(60 + 55.5 * Math.sin(t))}" cy="${n1(60 - 55.5 * Math.cos(t))}" r="${i % 3 === 0 ? 5 : 3.8}" fill="url(#${g1})" stroke="${OUT}" stroke-width="1.5"/>`;
      }).join('');
      return {
        back: `<defs><radialGradient id="${g1}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#f1e4f2"/><stop offset="1" stop-color="#c9b3d6"/></radialGradient></defs><circle cx="60" cy="60" r="55.5" fill="none" stroke="${OUT}" stroke-width="8"/><circle cx="60" cy="60" r="55.5" fill="none" stroke="#7fb7c9" stroke-width="4.6"/>`,
        front: pearls,
      };
    }
    default:
      return { back: `<circle cx="60" cy="60" r="54.6" fill="none" stroke="${OUT}" stroke-width="7.6"/><circle cx="60" cy="60" r="54.6" fill="none" stroke="${accent}" stroke-width="4.4"/>`, front: '' };
  }
}

export interface FramedOptions {
  size?: number;
  label?: string | null;
  className?: string;
  uid?: string;
}

let seq = 0;

/** Avatar dans son cadre : une image SVG de 120 × 120. */
export function framedAvatarSvg(a: Avatar, frame: string, accent: string = DEFAULT_ACCENT, opts: FramedOptions = {}): string {
  const uid = opts.uid ?? `f${(seq = (seq + 1) % 1e6).toString(36)}`;
  const parts = frameParts(frame, accent, uid);
  const size = opts.size ? ` width="${opts.size}" height="${opts.size}"` : '';
  const aria = opts.label === null ? ' aria-hidden="true" focusable="false"' : ` role="img" aria-label="${esc(opts.label ?? describeAvatar(a))}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 144 144"${size} class="avatar-framed${opts.className ? ` ${esc(opts.className)}` : ''}"${aria}>${parts.back}<svg x="10" y="10" width="100" height="100" viewBox="0 0 100 100">${avatarInner(a, `${uid}a`)}</svg>${parts.front}</svg>`;
}

/** Contenu d'une vignette de cadre (pour la grille de choix) : le cadre seul, au centre un disque neutre. */
export function frameSwatchSvg(frame: string, accent: string, locked = false): string {
  const uid = `s${frame}`;
  const parts = frameParts(frame, accent, uid);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-12 -12 144 144" class="frame-swatch${locked ? ' is-locked' : ''}" aria-hidden="true" focusable="false">${parts.back}<circle cx="60" cy="60" r="44" fill="#e9e3d6" stroke="${OUT}" stroke-width="3"/><circle cx="60" cy="52" r="14" fill="#bdb5a4"/><path d="M30 100C32 78 88 78 90 100Z" fill="#bdb5a4"/>${parts.front}</svg>`;
}

// ---------- bannières ----------

/** Contenu d'une bannière dans une boîte de 360 × 100 (à placer dans un <svg> ou un groupe). */
export function bannerInner(id: string, uid: string): string {
  const g = (s: string) => `${uid}-${s}`;
  const stars = (pts: [number, number, number][], fill = '#fff') => pts.map(([x, y, r], i) => `<path class="fr-twinkle" style="animation-delay:${(i * 0.37).toFixed(2)}s" d="${starPath(x, y, r, 0.4)}" fill="${fill}"/>`).join('');
  switch (id) {
    case 'vagues':
      return `<defs>${grad(g('a'), [[0, '#8fd6f7'], [1, '#e8f7ff']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><circle cx="296" cy="30" r="15" fill="#ffd84d"/><g class="fr-wave"><path d="M-20 62q15 -12 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0V100H-20Z" fill="#4fb0e8"/></g><g class="fr-wave2"><path d="M-20 76q15 -10 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0V100H-20Z" fill="#2f8fd0"/></g>`;
    case 'flammes': {
      const tongues = Array.from({ length: 14 }, (_, i) => `<path class="fr-flame" style="animation-delay:${(i * 0.21).toFixed(2)}s" d="M${i * 28 - 6} 100C${i * 28 - 4} 78 ${i * 28 + 6} 70 ${i * 28 + 8} ${50 + (i % 3) * 8}C${i * 28 + 16} 70 ${i * 28 + 24} 78 ${i * 28 + 22} 100Z" fill="${i % 2 ? '#ff8a2b' : '#ffb42e'}"/>`).join('');
      return `<defs>${grad(g('a'), [[0, '#3a0f1c'], [1, '#c2331f']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/>${tongues}`;
    }
    case 'laser':
      return `<rect width="360" height="100" fill="#1a1d3a"/><path d="M0 70H120L180 20H360" fill="none" stroke="#ff3b4d" stroke-width="3" stroke-opacity=".5"/><path d="M0 70H120L180 20H360" fill="none" stroke="#ff3b4d" stroke-width="1.4"/><path d="M0 90H240L290 40H360" fill="none" stroke="#ff7a86" stroke-width="1.4" stroke-opacity=".8"/><path d="M114 76L126 64L132 76Z M174 14L186 26L174 26Z" fill="#9ec5ff"/><path d="M240 96L250 86L256 96Z" fill="#9ec5ff"/>${stars([[40, 24, 3], [320, 78, 3], [260, 16, 2.4]], '#9ec5ff')}`;
    case 'brume': {
      const c = (x: number, y: number, rx: number, ry: number, o: number) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="#fff" fill-opacity="${o}"/>`;
      return `<defs>${grad(g('a'), [[0, '#9fb3c8'], [1, '#d9e3ee']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><g class="fr-drift">${c(60, 70, 70, 16, 0.6)}${c(220, 56, 90, 14, 0.5)}${c(330, 80, 70, 14, 0.6)}</g><g class="fr-drift2">${c(140, 82, 80, 14, 0.7)}${c(20, 36, 50, 10, 0.5)}${c(280, 28, 60, 10, 0.45)}</g>`;
    }
    case 'etoiles':
      return `<defs>${grad(g('a'), [[0, '#141a4a'], [1, '#3b2a73']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><path d="M300 16a18 18 0 1 0 14 30a14 14 0 1 1 -14 -30Z" fill="#ffe9a8"/>${stars([[30, 20, 4], [80, 60, 3], [130, 18, 3.4], [180, 70, 4.6], [220, 30, 3], [262, 74, 3.4], [340, 70, 3], [110, 84, 2.4], [60, 88, 2.4], [200, 10, 2.4]])}`;
    case 'aurore':
      return `<defs>${grad(g('a'), [[0, '#06242c'], [1, '#0e4a4f']], 0, 1)}${grad(g('b'), [[0, '#46f0a0'], [1, '#2aa6d9']], 0, 1)}${grad(g('c'), [[0, '#b36bff'], [1, '#46c9ff']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><g class="fr-drift"><path d="M-10 60C50 10 100 90 170 40S290 10 370 50V0H-10Z" fill="url(#${g('b')})" fill-opacity=".75"/></g><g class="fr-drift2"><path d="M-10 80C60 40 120 100 200 60S300 30 370 70V30C300 10 240 40 190 36C120 30 60 20 -10 50Z" fill="url(#${g('c')})" fill-opacity=".55"/></g>${stars([[40, 16, 2.4], [150, 12, 2], [300, 20, 2.4], [250, 8, 2]])}`;
    case 'or':
      return `<defs>${grad(g('a'), [[0, '#ffe58a'], [0.5, '#e0a41d'], [1, '#fff0a8']], 1, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><path d="M0 50L45 0L90 50L45 100ZM90 50L135 0L180 50L135 100ZM180 50L225 0L270 50L225 100ZM270 50L315 0L360 50L315 100Z" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="2"/><path d="M-20 100L60 0H90L10 100Z" fill="#fff" fill-opacity=".28" class="fr-drift"/>`;
    case 'legende':
      return `<defs>${grad(g('a'), [[0, '#3a1f78'], [0.5, '#9b3fa8'], [1, '#e8745a']], 1, 0)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/>${stars([[40, 24, 5], [100, 70, 3.6], [160, 20, 4.6], [210, 64, 6], [270, 28, 4], [330, 74, 5], [310, 16, 3], [70, 90, 2.6], [240, 92, 2.6]], '#ffe9a8')}<path d="M180 6L186 44L224 50L186 56L180 94L174 56L136 50L174 44Z" fill="#fff" fill-opacity=".14"/>`;
    case 'coucher':
      return `<defs>${grad(g('a'), [[0, '#3b2a73'], [0.5, '#e8745a'], [1, '#ffd27a']], 0, 1)}${grad(g('s'), [[0, '#f9b24d'], [1, '#2f5f9a']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><circle cx="250" cy="58" r="24" fill="#fff1b8"/><rect y="58" width="360" height="42" fill="url(#${g('s')})"/><g class="fr-wave"><path d="M-20 74q15 -8 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0V100H-20Z" fill="#2a4f86" fill-opacity=".7"/></g><path d="M226 66h48M232 72h36M238 78h24" stroke="#fff1b8" stroke-width="2" stroke-linecap="round" stroke-opacity=".7"/>${stars([[40, 18, 2.4], [110, 10, 2], [320, 22, 2.4]], '#ffe9a8')}`;
    case 'abysses': {
      const bub = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#9fe3ff" stroke-width="1.2" stroke-opacity=".8"/>`;
      return `<defs>${grad(g('a'), [[0, '#06223f'], [1, '#02060f']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><g class="fr-drift">${bub(40, 70, 5)}${bub(52, 48, 3)}${bub(300, 62, 6)}${bub(318, 34, 3.4)}${bub(120, 82, 3)}</g><g class="fr-drift2"><path d="M150 54q16 -14 32 0q-16 14 -32 0ZM182 54l12 -8v16Z" fill="#46d2ff" fill-opacity=".85"/><circle cx="160" cy="52" r="2" fill="#02060f"/></g>${stars([[220, 20, 2.6], [90, 24, 2], [260, 78, 2.4]], '#9fe3ff')}<path d="M0 100V88q20 -10 40 0t40 -4v16Z M280 100V90q20 -12 40 -2t40 -6v18Z" fill="#0b2b4a"/>`;
    }
    case 'tempete': {
      const cloud = (x: number, y: number, s: number) => `<g transform="translate(${x} ${y}) scale(${s})" fill="#4a5568"><circle cx="-18" cy="4" r="12"/><circle cx="0" cy="-4" r="16"/><circle cx="20" cy="4" r="12"/><rect x="-30" y="4" width="62" height="12" rx="6"/></g>`;
      const rain = Array.from({ length: 22 }, (_, i) => `<path d="M${i * 17 + 4} ${30 + (i % 5) * 9}l-5 14" stroke="#9fb6d9" stroke-width="1.4" stroke-linecap="round" stroke-opacity=".7"/>`).join('');
      return `<defs>${grad(g('a'), [[0, '#1b2236'], [1, '#3a4766']], 0, 1)}</defs><rect width="360" height="100" fill="url(#${g('a')})"/><g class="fr-drift">${cloud(70, 20, 1)}${cloud(250, 14, 1.2)}</g>${rain}<path class="fr-twinkle" d="M172 22L156 56h12l-6 26l24 -38h-13l9 -22Z" fill="#ffe14d" stroke="#fff6b0" stroke-width="1"/><g class="fr-wave"><path d="M-20 90q15 -10 30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0t30 0V100H-20Z" fill="#1d3b63"/></g>`;
    }
    default: {
      // Quadrille : feuille, carreaux et fil rouge
      const lines: string[] = [];
      for (let x = 0; x <= 360; x += 20) lines.push(`M${x} 0V100`);
      for (let y = 0; y <= 100; y += 20) lines.push(`M0 ${y}H360`);
      return `<rect width="360" height="100" fill="#f6f1e4"/><path d="${lines.join('')}" stroke="#9a937f" stroke-width=".8" stroke-opacity=".55" fill="none"/><path d="M0 70H140V30H260V80H360" fill="none" stroke="#b3261e" stroke-width="2.4" stroke-linejoin="round"/><path d="M200 30H260V50H200Z" fill="#3f6fae" fill-opacity=".85" stroke="#27466f" stroke-width="1.2"/><path d="M40 20L80 20L80 50Z" fill="#9a6daf" fill-opacity=".85" stroke="#5f3f70" stroke-width="1.2"/>`;
    }
  }
}

export function bannerSvg(id: string, opts: { className?: string; uid?: string } = {}): string {
  const uid = opts.uid ?? `b${(seq = (seq + 1) % 1e6).toString(36)}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 100" preserveAspectRatio="xMidYMid slice" class="banner-art${opts.className ? ` ${esc(opts.className)}` : ''}" aria-hidden="true" focusable="false">${bannerInner(id, uid)}</svg>`;
}
