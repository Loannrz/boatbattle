/**
 * Carte de combat et carte de profil partageable : UNE seule chaîne SVG autonome, utilisée telle quelle
 * pour l'aperçu à l'écran et pour l'image PNG (SVG vers canvas).
 *
 * Contraintes de l'image : largeur et hauteur explicites, aucune variable CSS, aucune police web (pile
 * système avec repli), aucun foreignObject, tout texte échappé et mesuré pour ne jamais déborder.
 * Boîte de 360 × 232 (carte de combat) ou 360 × 324 (carte à partager, avec niveau et statistiques).
 */

import { achievementById } from '../game/achievements';
import { cosmeticName, contrastRatio, inkOn } from '../game/cosmetics';
import type { PublicProfile } from '../game/profile';
import { badgeInner } from './badgeSvg';
import { bannerInner, frameParts } from './cosmeticsSvg';
import { avatarInner } from './avatarSvg';

const OUT = '#2b2233';
const PAPER = '#fbf8f1';
const INK = '#23201b';
const MUTED = '#5f594f';
const SERIF = "Newsreader, Georgia, 'Times New Roman', serif";
const SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export const CARD_W = 360;
export const CARD_H = 232;
export const SHARE_H = 324;

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Largeur estimée d'un texte (en unités de taille de police) : assez prudente pour une pile de polices inconnue. */
export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) {
    if ('iIl.,:;\'"!|ji '.includes(ch)) w += 0.32;
    else if ('mwMW@'.includes(ch)) w += 0.9;
    else if (ch >= 'A' && ch <= 'Z') w += 0.68;
    else if ((ch.codePointAt(0) ?? 0) > 0x2000) w += 1;
    else w += 0.56;
  }
  return w;
}

/** Taille de police pour que `s` tienne dans `avail` unités, entre min et max ; `fit` : texte à forcer s'il tient encore trop large. */
export function fitFont(s: string, avail: number, max: number, min: number): { size: number; force: boolean } {
  const need = textWidth(s) || 1;
  const size = Math.max(min, Math.min(max, Math.floor(avail / need)));
  return { size, force: need * size > avail };
}

function text(s: string, x: number, y: number, o: { size: number; weight?: number; fill: string; family?: string; anchor?: 'start' | 'middle' | 'end'; style?: string; avail?: number; force?: boolean }): string {
  const forced = o.force && o.avail ? ` textLength="${o.avail}" lengthAdjust="spacingAndGlyphs"` : '';
  return `<text x="${x}" y="${y}" font-size="${o.size}" font-weight="${o.weight ?? 400}" font-family="${o.family ?? SANS}" fill="${o.fill}" text-anchor="${o.anchor ?? 'start'}"${o.style ? ` font-style="${o.style}"` : ''}${forced}>${esc(s)}</text>`;
}

/** Couleur d'accent assombrie jusqu'à être lisible (4,5 : 1) sur le papier de la carte. */
export function readableOnPaper(accent: string): string {
  let c = accent;
  for (let i = 0; i < 12 && contrastRatio(c, PAPER) < 4.5; i++) {
    const n = parseInt(c.slice(1), 16);
    const f = (v: number) => Math.max(0, Math.round(v * 0.82)).toString(16).padStart(2, '0');
    c = `#${f((n >> 16) & 255)}${f((n >> 8) & 255)}${f(n & 255)}`;
  }
  return c;
}

export interface ShareExtras {
  /** Avancement dans le niveau, de 0 à 1. */
  xpRatio: number;
  xpText: string;
  /** Deux ou trois lignes de statistiques. */
  lines: string[];
}

export interface CardOptions {
  /** Préfixe d'identifiants (dégradés, clips) : à rendre unique si plusieurs cartes cohabitent. */
  uid?: string;
  share?: ShareExtras;
  /** Libellé accessible ; sinon une description automatique. */
  label?: string;
}

/** Description lisible de la carte (aria-label et texte alternatif). */
export function describeCard(p: PublicProfile): string {
  const total = p.wins + p.losses;
  return `Carte de combat de ${p.name}, ${cosmeticName('title', p.title)}, niveau ${p.level}, ${p.wins} victoire${p.wins > 1 ? 's' : ''} et ${p.losses} défaite${p.losses > 1 ? 's' : ''} sur ${total} partie${total > 1 ? 's' : ''}${p.cry ? `, cri de guerre : ${p.cry}` : ''}`;
}

/** Chaîne SVG complète de la carte. */
export function cardSvg(p: PublicProfile, opts: CardOptions = {}): string {
  const uid = opts.uid ?? 'card';
  const share = opts.share;
  const H = share ? SHARE_H : CARD_H;
  const accent = p.accent;
  const ink = inkOn(accent);
  const title = cosmeticName('title', p.title);
  const ratio = p.losses === 0 ? (p.wins > 0 ? `${p.wins}:0` : '-') : (Math.round((p.wins / p.losses) * 10) / 10).toLocaleString('fr-FR');

  // Nom, titre
  const nameFit = fitFont(p.name, 214, 26, 15);
  const titleFit = fitFont(title, 214, 14, 11);

  // Pastille de niveau
  const lvlText = `Niveau ${p.level}`;
  const lvlW = Math.round(textWidth(lvlText) * 12 + 22);

  // Succès en avant
  const feats = p.featured
    .map((id) => achievementById(id))
    .filter((a): a is NonNullable<typeof a> => !!a)
    .slice(0, 3);
  const badges = feats
    .map((a, i) => `<g transform="translate(${14 + i * 42} 148) scale(.62)">${badgeInner(a.glyph, a.rarity, false, `${uid}b${i}`)}</g>`)
    .join('');
  const noBadges = feats.length === 0 ? text('Succès à choisir', 16, 172, { size: 11, fill: MUTED, style: 'italic' }) : '';

  // Chiffres
  const chip = (x: number, big: string, small: string) => `<g transform="translate(${x} 148)"><rect width="56" height="40" rx="9" fill="#efe8d8" stroke="${OUT}" stroke-opacity=".35" stroke-width="1.4"/>${text(big, 28, 20, { size: 16, weight: 700, fill: INK, anchor: 'middle', family: SERIF })}${text(small, 28, 34, { size: 10.5, fill: MUTED, anchor: 'middle' })}</g>`;
  const stats = chip(176, String(p.wins), 'victoires') + chip(236, String(p.losses), 'défaites') + chip(296, ratio, 'ratio');

  // Cri de guerre
  const quote = p.cry ? `« ${p.cry} »` : '';
  const cryFit = fitFont(quote, 326, 14, 10);
  const cry = p.cry
    ? text(quote, 180, 211, { size: cryFit.size, fill: INK, anchor: 'middle', family: SERIF, style: 'italic', avail: 326, force: cryFit.force })
    : text('Pas encore de cri de guerre', 180, 211, { size: 12, fill: MUTED, anchor: 'middle', style: 'italic' });

  const frame = frameParts(p.frame, accent, `${uid}f`);
  const av = `<g transform="translate(14 26) scale(.7)"><g transform="translate(0 0)">${frame.back}<svg x="10" y="10" width="100" height="100" viewBox="0 0 100 100">${avatarInner(p.avatar, `${uid}a`)}</svg>${frame.front}</g></g>`;

  let extra = '';
  if (share) {
    const bw = 328;
    const filled = Math.max(0, Math.min(1, share.xpRatio)) * bw;
    extra =
      `<line x1="16" y1="226" x2="344" y2="226" stroke="${OUT}" stroke-opacity=".18" stroke-width="1.4"/>` +
      text(`Niveau ${p.level}`, 16, 247, { size: 13, weight: 700, fill: INK }) +
      text(share.xpText, 344, 247, { size: 11.5, fill: MUTED, anchor: 'end' }) +
      `<rect x="16" y="254" width="${bw}" height="10" rx="5" fill="#e4dccb" stroke="${OUT}" stroke-opacity=".4" stroke-width="1.2"/>` +
      (filled > 1 ? `<rect x="16" y="254" width="${Math.max(10, filled).toFixed(1)}" height="10" rx="5" fill="${accent}"/>` : '') +
      share.lines.slice(0, 2).map((l, i) => text(l, 16, 284 + i * 17, { size: 12, fill: INK, avail: 328, force: textWidth(l) * 12 > 328 })).join('') +
      text('Boatbattle', 344, 312, { size: 11, weight: 700, fill: MUTED, anchor: 'end', family: SERIF });
  }

  const clip = `${uid}-clip`;
  const label = opts.label ?? describeCard(p);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${CARD_W} ${H}" width="${CARD_W}" height="${H}" class="battle-card" role="img" aria-label="${esc(label)}">` +
    `<defs><clipPath id="${clip}"><rect x="1.5" y="1.5" width="${CARD_W - 3}" height="${H - 3}" rx="18"/></clipPath></defs>` +
    `<rect x="4" y="6" width="${CARD_W - 6}" height="${H - 6}" rx="18" fill="${OUT}" fill-opacity=".18"/>` +
    `<g clip-path="url(#${clip})"><rect width="${CARD_W}" height="${H}" fill="${PAPER}"/>` +
    `<g><svg x="0" y="0" width="${CARD_W}" height="74" viewBox="0 0 360 100" preserveAspectRatio="xMidYMid slice">${bannerInner(p.banner, `${uid}n`)}</svg></g>` +
    `<rect x="0" y="73" width="${CARD_W}" height="3" fill="${accent}"/>` +
    av +
    text(p.name, 134, 100, { size: nameFit.size, weight: 700, fill: INK, family: SERIF, avail: 214, force: nameFit.force }) +
    text(title, 134, 118, { size: titleFit.size, weight: 600, fill: readableOnPaper(accent), avail: 214, force: titleFit.force }) +
    `<g transform="translate(134 126)"><rect width="${lvlW}" height="22" rx="11" fill="${accent}" stroke="${OUT}" stroke-opacity=".5" stroke-width="1.2"/>${text(lvlText, lvlW / 2, 15.5, { size: 12, weight: 700, fill: ink, anchor: 'middle' })}</g>` +
    badges +
    noBadges +
    stats +
    `<line x1="16" y1="196" x2="344" y2="196" stroke="${OUT}" stroke-opacity=".18" stroke-width="1.4"/>` +
    cry +
    extra +
    `</g><rect x="1.5" y="1.5" width="${CARD_W - 3}" height="${H - 3}" rx="18" fill="none" stroke="${OUT}" stroke-width="3"/></svg>`
  );
}
