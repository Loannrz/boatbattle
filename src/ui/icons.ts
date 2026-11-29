/** Tracés d'icônes (24x24, trait). Dessinés à la main dans l'esprit de Lucide. */
export const ICONS = {
  laser: '<circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  notes: '<path d="M4 4h12l4 4v12H4z"/><path d="M8 10l3 3M11 10l-3 3M14 14h3M14 10h3"/>',
  board: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  dice: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="16" cy="16" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  cross: '<path d="M6 6l12 12M18 6L6 18"/>',
  circle: '<circle cx="12" cy="12" r="7"/>',
  question: '<path d="M9 9a3 3 0 1 1 4 2.8c-.7.3-1 1-1 1.7V15"/><circle cx="12" cy="19" r=".8" fill="currentColor"/>',
  eraser: '<path d="M16 3l5 5-11 11H5l-2-2z"/><path d="M12 7l5 5M9 21h12"/>',
  shapes: '<path d="M4 20V10h6v10z"/><path d="M14 20l6-6v6z"/><rect x="13" y="4" width="7" height="6"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v7h14v-7"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  paste: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4V3h6v1M9 10h6M9 14h6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1" fill="currentColor"/><circle cx="3.5" cy="12" r="1" fill="currentColor"/><circle cx="3.5" cy="18" r="1" fill="currentColor"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 13a10 10 0 0 1 14 0M8.5 16.5a5 5 0 0 1 7 0"/><circle cx="12" cy="20" r="1" fill="currentColor"/>',
  wifiOff: '<path d="M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 5-2.8M14 10.3a10 10 0 0 1 5 2.7M2 9a15 15 0 0 1 4.5-3M10.7 5.1A15 15 0 0 1 22 9"/>',
  home: '<path d="M3 11l9-7 9 7v9h-6v-6H9v6H3z"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-6 7-6s7 2.5 7 6"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14c3 0 5 2 5 5"/>',
  robot: '<rect x="4" y="8" width="16" height="11" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16h6"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  chevronLeft: '<path d="M15 5l-7 7 7 7"/>',
  chevronRight: '<path d="M9 5l7 7-7 7"/>',
  book: '<path d="M4 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H4z"/><path d="M20 4h-4a3 3 0 0 0-3 3"/><path d="M20 4v14h-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  wand: '<path d="M5 19L17 7"/><path d="M15 5l4 4"/><path d="M19 2v3M17.5 3.5h3M6 3v2M5 4h2M21 14v2M20 15h2"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
} as const;

// ---------------------------------------------------------------------------------------------------------
// Icônes « 3D » (64 x 64) : volumes en dégradé, reflet, contour épais et ombre au sol.
// Les dégradés sont définis une seule fois (installIconDefs) ; l'or et le rouge suivent le thème (--gold-*, --ribbon*).
// Le contour (classe .o) est piloté par --outline dans arena.css. Pur SVG : aucune image, aucun filtre.
// ---------------------------------------------------------------------------------------------------------

const SH = '<ellipse class="sh" cx="32" cy="58" rx="19" ry="4"/>';
/** Étoile à `n` branches centrée en (cx, cy). */
function star(cx: number, cy: number, r: number, n = 5): string {
  const pts: string[] = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * i) / n - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    pts.push(`${(cx + Math.cos(a) * rr).toFixed(1)} ${(cy + Math.sin(a) * rr).toFixed(1)}`);
  }
  return `M${pts.join('L')}Z`;
}
function gear(): string {
  let teeth = '';
  for (let i = 0; i < 8; i++) teeth += `<rect class="o" x="27" y="9" width="10" height="13" rx="2.5" fill="url(#bbg-steel)" transform="rotate(${i * 45} 32 31)"/>`;
  return `${SH}${teeth}<circle class="o" cx="32" cy="31" r="18" fill="url(#bbg-steel)"/><circle class="o2" cx="32" cy="31" r="7.5" fill="#1b2750"/><path d="M19 22a16 16 0 0 1 11-8" class="gl"/>`;
}
/** Disque épais : une tranche plus sombre dessous, le dessus avec reflet. */
const disc = (fill: string, rim = 'url(#bbg-dark)') => `<circle class="o" cx="32" cy="36" r="25" fill="${rim}"/><circle class="o" cx="32" cy="31" r="25" fill="${fill}"/><path d="M13 22a22 22 0 0 1 17-11" class="gl"/>`;

export const ICONS3D = {
  cannon: `${SH}<path class="o" fill="url(#bbg-blue)" d="M11 55l5-15h32l5 15z"/><path class="hi" d="M18 43h28l1 3H17z"/><g transform="rotate(38 32 34)"><rect class="o" x="25" y="7" width="14" height="36" rx="7" fill="url(#bbg-steel)"/><rect class="o" x="22.5" y="30" width="19" height="7" rx="3" fill="url(#bbg-gold)"/><circle class="o" cx="32" cy="43" r="9.5" fill="url(#bbg-blue)"/><rect class="hi" x="28" y="11" width="3.4" height="17" rx="1.7"/><circle class="o2" cx="32" cy="6" r="4.2" fill="url(#bbg-red)"/></g><circle cx="52" cy="9" r="3.2" fill="#fff" opacity=".9"/>`,
  compass: `${disc('url(#bbg-gold)')}<circle class="o2" cx="32" cy="31" r="17.5" fill="url(#bbg-white)"/><path d="M32 16l3 3h-6zM32 46l3-3h-6zM17 31l3-3v6zM47 31l-3-3v6z" fill="#2459d6"/><g transform="rotate(45 32 31)"><path class="o2" d="M32 13L37.5 31h-11z" fill="url(#bbg-red)"/><path class="o2" d="M32 49L26.5 31h11z" fill="url(#bbg-steel)"/></g><circle class="o2" cx="32" cy="31" r="3.3" fill="url(#bbg-gold)"/>`,
  dice: `${SH}<path class="o" style="fill:var(--ribbon-lo)" d="M32 33l22-12v24L32 57z"/><path class="o" style="fill:var(--ribbon)" d="M32 33L10 21v24l22 12z"/><path class="o" style="fill:color-mix(in srgb,var(--ribbon) 62%,white)" d="M32 33L10 21 32 9l22 12z"/><ellipse cx="32" cy="21" rx="3.6" ry="2" fill="#fff"/><ellipse cx="22" cy="19" rx="2.5" ry="1.4" fill="#fff"/><ellipse cx="42" cy="23" rx="2.5" ry="1.4" fill="#fff"/><circle cx="17" cy="30" r="2.3" fill="#fff"/><circle cx="25" cy="44" r="2.3" fill="#fff"/><circle cx="21" cy="37" r="2.3" fill="#fff"/><circle cx="39" cy="40" r="2.3" fill="#fff"/><circle cx="47" cy="34" r="2.3" fill="#fff"/><path class="hi" d="M16 22l14-7"/>`,
  ship: `${SH}<path class="o" fill="url(#bbg-red)" d="M5 37h54l-8 15H14z"/><rect class="o" x="9" y="33" width="46" height="7" rx="3" fill="url(#bbg-white)"/><rect class="o" x="20" y="20" width="24" height="14" rx="3" fill="url(#bbg-white)"/><rect x="24" y="24" width="5" height="5" rx="1" fill="#2459d6"/><rect x="31" y="24" width="5" height="5" rx="1" fill="#2459d6"/><rect x="38" y="24" width="4" height="5" rx="1" fill="#2459d6"/><rect class="o" x="27" y="8" width="10" height="13" rx="2" fill="url(#bbg-blue)"/><rect x="27" y="12" width="10" height="3.5" fill="url(#bbg-gold)"/><path d="M5 55q6.8-4 13.5 0t13.5 0 13.5 0 13.5 0v5H5z" fill="#3b86ff" opacity=".92"/><path class="hi" d="M12 38h14"/>`,
  mirror: `${SH}<path class="o" fill="url(#bbg-blue)" d="M9 55V9l46 46z"/><path d="M13 13L51 51" stroke="var(--outline)" stroke-width="8" stroke-linecap="round"/><path d="M13 13L51 51" stroke="url(#bbg-ice)" stroke-width="4.5" stroke-linecap="round"/><path d="M62 29H31V3" fill="none" stroke="var(--outline)" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M62 29H31V3" fill="none" stroke="url(#bbg-red)" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M62 29H31V3" fill="none" stroke="#fff" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/><path class="hi" d="M13 24v22"/>`,
  crown: `${SH}<path class="o" fill="url(#bbg-gold)" d="M7 46L5 18l15 12 12-19 12 19 15-12-2 28z"/><rect class="o" x="7" y="45" width="50" height="10" rx="3" fill="url(#bbg-gold)"/><circle class="o2" cx="32" cy="38" r="4.2" fill="url(#bbg-red)"/><circle class="o2" cx="17" cy="39" r="3.2" fill="#3b86ff"/><circle class="o2" cx="47" cy="39" r="3.2" fill="#3b86ff"/><circle class="o2" cx="5" cy="16" r="3.4" fill="url(#bbg-gold)"/><circle class="o2" cx="32" cy="9" r="3.6" fill="url(#bbg-gold)"/><circle class="o2" cx="59" cy="16" r="3.4" fill="url(#bbg-gold)"/><path class="hi" d="M11 48h40"/>`,
  trophy: `${SH}<path d="M17 13H9c0 11 4 15 11 16" fill="none" stroke="var(--outline)" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M47 13h8c0 11-4 15-11 16" fill="none" stroke="var(--outline)" stroke-width="7.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 13H9c0 11 4 15 11 16M47 13h8c0 11-4 15-11 16" fill="none" stroke="url(#bbg-gold)" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/><path class="o" fill="url(#bbg-gold)" d="M16 6h32v17a16 16 0 0 1-32 0z"/><rect class="o" x="27" y="38" width="10" height="9" fill="url(#bbg-gold)"/><rect class="o" x="17" y="46" width="30" height="10" rx="3" fill="url(#bbg-blue)"/><path class="o2" d="${star(32, 21, 6.5)}" fill="#fff"/><path class="hi" d="M21 10v13"/>`,
  scroll: `${SH}<rect class="o" x="12" y="9" width="40" height="44" rx="4" fill="url(#bbg-parch)"/><rect class="o" x="7" y="5" width="50" height="10" rx="5" fill="url(#bbg-wood)"/><rect class="o" x="7" y="49" width="50" height="10" rx="5" fill="url(#bbg-wood)"/><path d="M19 24h26M19 31h26M19 38h16" stroke="#8a5a1f" stroke-width="3" stroke-linecap="round" opacity=".7"/><path class="hi" d="M12 17v3"/>`,
  gear: gear(),
  robot: `${SH}<path d="M32 15V8" stroke="var(--outline)" stroke-width="6.5" stroke-linecap="round"/><circle class="o2" cx="32" cy="7" r="4.2" fill="url(#bbg-red)"/><rect class="o" x="3" y="27" width="9" height="15" rx="4" fill="url(#bbg-blue)"/><rect class="o" x="52" y="27" width="9" height="15" rx="4" fill="url(#bbg-blue)"/><rect class="o" x="9" y="14" width="46" height="38" rx="11" fill="url(#bbg-steel)"/><rect class="o2" x="15" y="22" width="34" height="21" rx="8" fill="#14224a"/><circle cx="25" cy="32" r="4.6" fill="#5fe6ff"/><circle cx="39" cy="32" r="4.6" fill="#5fe6ff"/><circle cx="26.5" cy="30.4" r="1.4" fill="#fff"/><circle cx="40.5" cy="30.4" r="1.4" fill="#fff"/><path d="M27 39h10" stroke="#5fe6ff" stroke-width="2" stroke-linecap="round"/><path class="hi" d="M14 21a8 8 0 0 1 8-5"/>`,
  phone: `${SH}<rect class="o" x="17" y="4" width="30" height="52" rx="8" fill="url(#bbg-dark)"/><rect class="o2" x="21" y="11" width="22" height="38" rx="3.5" fill="url(#bbg-ice)"/><circle class="o2" cx="29" cy="25" r="4.4" fill="url(#bbg-gold)"/><circle class="o2" cx="36" cy="35" r="4.4" fill="url(#bbg-red)"/><rect x="27" y="7" width="10" height="2.2" rx="1.1" fill="#8aa0e0"/><path class="hi" d="M23 14l10 0"/>`,
  target: `<circle class="o" cx="32" cy="36" r="24" fill="url(#bbg-dark)"/><circle class="o" cx="32" cy="31" r="24" fill="url(#bbg-red)"/><circle class="o2" cx="32" cy="31" r="16.5" fill="url(#bbg-white)"/><circle class="o2" cx="32" cy="31" r="9.5" fill="url(#bbg-red)"/><circle class="o2" cx="32" cy="31" r="3.8" fill="url(#bbg-gold)"/><path d="M60 3L34 29" stroke="var(--outline)" stroke-width="6.5" stroke-linecap="round"/><path d="M60 3L34 29" stroke="url(#bbg-gold)" stroke-width="3" stroke-linecap="round"/><path class="o2" fill="url(#bbg-blue)" d="M62 10L52 12l-2-10 6 3z"/>`,
  book: `${SH}<path class="o" fill="url(#bbg-blue)" d="M2 16q15-5 30 1 15-6 30-1v36q-15-5-30 1-15-6-30-1z"/><path class="o2" fill="url(#bbg-parch)" d="M6 15q13-4 26 2v36q-13-6-26-2z"/><path class="o2" fill="url(#bbg-parch)" d="M58 15q-13-4-26 2v36q13-6 26-2z"/><path d="M11 25q7-2 15 1M11 32q7-2 15 1M38 26q8-3 15-1M38 33q8-3 15-1" stroke="#8a5a1f" stroke-width="2.4" stroke-linecap="round" fill="none" opacity=".7"/>`,
  wand: `${SH}<g transform="rotate(42 32 34)"><rect class="o" x="28" y="18" width="8" height="40" rx="3.5" fill="url(#bbg-wood)"/><rect class="o2" x="26.5" y="26" width="11" height="6" rx="2.5" fill="url(#bbg-gold)"/></g><path class="o" d="${star(47, 14, 12)}" fill="url(#bbg-gold)"/><path d="M12 12v8M8 16h8M52 40v6M49 43h6" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>`,
  play: `${disc('url(#bbg-green)')}<path class="o2" d="M26 19l19 12-19 12z" fill="#fff"/>`,
  check: `${disc('url(#bbg-green)')}<path d="M19 31l9 9 17-18" fill="none" stroke="var(--outline)" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/><path d="M19 31l9 9 17-18" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
  shapes: `<g transform="translate(0 4)"><rect class="o" x="22" y="9" width="21" height="21" rx="3" style="fill:var(--ribbon-lo)"/></g><rect class="o" x="22" y="6" width="21" height="21" rx="3" fill="url(#bbg-red)"/><g transform="translate(0 4)"><rect class="o" x="5" y="31" width="29" height="19" rx="3" fill="#143c9a"/></g><rect class="o" x="5" y="28" width="29" height="19" rx="3" fill="url(#bbg-blue)"/><g transform="translate(0 4)"><path class="o" d="M40 29L60 49H40z" fill="#4b2a8a"/></g><path class="o" d="M40 26L60 46H40z" fill="url(#bbg-purple)"/><path class="hi" d="M9 33h18M26 11h10"/>`,
} as const;
export type Icon3dName = keyof typeof ICONS3D;

/** Logo de l'accueil : un écu doré, un navire, un miroir et le fil du laser. */
export function logo3dSvg(): string {
  return `<svg viewBox="0 0 64 64" class="ic3d" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><ellipse class="sh" cx="32" cy="60" rx="20" ry="3.4"/><path class="o" fill="url(#bbg-gold)" d="M32 3l25 8v21c0 14-10 23-25 28C17 55 7 46 7 32V11z"/><path class="o2" fill="url(#bbg-blue)" d="M32 9l19 6v17c0 10-7 17-19 21C20 49 13 42 13 32V15z"/><path d="M15 38q5-3 8 0t9 0 9 0 8 0v6q-3 4-8 6-3 1-9 3-6-2-9-3-4-2-8-6z" fill="#7dc2ff" opacity=".35"/><path class="o2" fill="url(#bbg-white)" d="M18 36h28l-5 8H23z"/><rect class="o2" x="26" y="28" width="12" height="8" rx="2" fill="url(#bbg-white)"/><rect class="o2" x="30" y="20" width="5" height="8" rx="1" fill="url(#bbg-red)"/><path d="M14 24h22" stroke="var(--outline)" stroke-width="5" stroke-linecap="round"/><path d="M14 24h22" stroke="url(#bbg-red)" stroke-width="2.4" stroke-linecap="round"/><path d="M46 14l3 3-3 3z" fill="#fff" opacity=".9"/><path class="hi" d="M14 16l6-3"/></svg>`;
}

/** Icône 3D prête à insérer (élément SVG, décoratif sauf si `label`). */
export function icon3d(name: Icon3dName, label?: string): SVGSVGElement {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 64 64');
  el.setAttribute('class', 'ic3d');
  if (label) {
    el.setAttribute('role', 'img');
    el.setAttribute('aria-label', label);
  } else el.setAttribute('aria-hidden', 'true');
  el.innerHTML = ICONS3D[name];
  return el;
}

/** Dégradés partagés par les icônes 3D, posés une fois dans la page (à appeler au démarrage). */
export function installIconDefs(): void {
  if (typeof document === 'undefined' || document.getElementById('bb-icon-defs')) return;
  const g = (id: string, a: string, b: string, mid?: string) =>
    `<linearGradient id="bbg-${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:${a}"/>${mid ? `<stop offset=".5" style="stop-color:${mid}"/>` : ''}<stop offset="1" style="stop-color:${b}"/></linearGradient>`;
  const html = [
    g('gold', 'var(--gold-hi)', 'var(--gold-lo)', 'var(--gold)'),
    g('red', 'color-mix(in srgb,var(--ribbon) 65%,white)', 'var(--ribbon-lo)', 'var(--ribbon)'),
    g('blue', '#7cc0ff', '#2150c8', '#3d7ff0'),
    g('steel', '#f1f5ff', '#7c8bb0', '#bcc8e6'),
    g('dark', '#4b5a92', '#161f45', '#2c3a72'),
    g('white', '#ffffff', '#c3cde8'),
    g('ice', '#d9f6ff', '#4aa8e8', '#8fdcff'),
    g('parch', '#fff6d6', '#e8c777'),
    g('wood', '#d79a5a', '#7a4a22', '#b2763b'),
    g('green', '#8cf0a5', '#1f9a4d', '#45d070'),
    g('purple', '#d2a6ff', '#6a35c4', '#9b66f0'),
  ].join('');
  const holder = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  holder.setAttribute('id', 'bb-icon-defs');
  holder.setAttribute('width', '0');
  holder.setAttribute('height', '0');
  holder.setAttribute('aria-hidden', 'true');
  holder.setAttribute('style', 'position:absolute');
  holder.innerHTML = `<defs>${html}</defs>`;
  document.body.prepend(holder);
}
