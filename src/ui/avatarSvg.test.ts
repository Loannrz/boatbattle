/**
 * Rendu de l'avatar, des cadres, bannières, badges et de la carte : chaînes SVG valides
 * (pas de DOM sous Node : on vérifie la structure, l'équilibre des balises et l'absence de valeurs invalides).
 */
import { describe, expect, it } from 'vitest';
import { ACHIEVEMENTS } from '../game/achievements';
import { AVATAR_OPTIONS, DEFAULT_AVATAR, optionIds, withSpecies, type Avatar, type AvatarField } from '../game/avatar';
import { BANNERS, FRAMES } from '../game/cosmetics';
import { buildPublicProfile, defaultProfile } from '../game/profile';
import { avatarSvg } from './avatarSvg';
import { badgeSvg } from './badgeSvg';
import { cardSvg, fitFont, textWidth } from './cardSvg';
import { bannerSvg, framedAvatarSvg } from './cosmeticsSvg';

/** Balises équilibrées (les balises auto-fermantes et les déclarations sont ignorées). */
function balanced(svg: string): boolean {
  const stack: string[] = [];
  for (const m of svg.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    const [, close, tag, , self] = m;
    if (self) continue;
    if (close) {
      if (stack.pop() !== tag) return false;
    } else stack.push(tag);
  }
  return stack.length === 0;
}

function valid(svg: string): void {
  expect(svg.startsWith('<svg ')).toBe(true);
  expect(svg.endsWith('</svg>')).toBe(true);
  expect(svg).toContain('viewBox="');
  expect(svg).not.toMatch(/NaN|undefined|null|Infinity/);
  expect(balanced(svg)).toBe(true);
  expect(svg).not.toMatch(/var\(--/);
  expect(svg).not.toContain('foreignObject');
  expect(svg).not.toContain('<script');
}

describe('avatar : rendu', () => {
  it('chaque espèce produit un SVG valide avec un aria-label descriptif', () => {
    for (const sp of optionIds('species')) {
      const svg = avatarSvg(withSpecies(DEFAULT_AVATAR, sp), { size: 64 });
      valid(svg);
      expect(svg).toMatch(/aria-label="Avatar : [^"]+"/);
    }
  });
  it('chaque valeur de chaque champ, sur chaque espèce, reste valide', () => {
    for (const sp of optionIds('species')) {
      const base = withSpecies(DEFAULT_AVATAR, sp);
      for (const f of Object.keys(AVATAR_OPTIONS) as AvatarField[]) {
        for (const id of optionIds(f)) valid(avatarSvg({ ...base, [f]: id } as Avatar));
      }
    }
  });
  it('décoratif : aria-hidden, sans étiquette', () => {
    const svg = avatarSvg(DEFAULT_AVATAR, { label: null });
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).not.toContain('aria-label');
  });
  it('échappe une étiquette fournie', () => {
    expect(avatarSvg(DEFAULT_AVATAR, { label: 'a"<b>&' })).toContain('aria-label="a&quot;&lt;b&gt;&amp;"');
  });
  it('petit et grand : même dessin, identifiant de clip propre à l’avatar', () => {
    const a = avatarSvg(DEFAULT_AVATAR, { size: 24 });
    const b = avatarSvg({ ...DEFAULT_AVATAR, species: 'chien' }, { size: 160 });
    expect(a.match(/avc-[\w-]+/)?.[0]).not.toBe(b.match(/avc-[\w-]+/)?.[0]);
  });
});

describe('cadres, bannières, badges', () => {
  it('chaque cadre et chaque bannière est un SVG valide', () => {
    for (const f of FRAMES) valid(framedAvatarSvg(DEFAULT_AVATAR, f.id, '#24476b', { size: 120 }));
    for (const b of BANNERS) valid(bannerSvg(b.id));
  });
  it('chaque succès a un badge valide, verrouillé ou non', () => {
    for (const a of ACHIEVEMENTS) {
      valid(badgeSvg(a.glyph, a.rarity));
      valid(badgeSvg(a.glyph, a.rarity, { locked: true, label: a.name }));
    }
  });
});

describe('carte de combat', () => {
  const pub = (over: object = {}) => ({ ...buildPublicProfile({ ...defaultProfile(), featured: ['first-win', 'wins-10', 'streak-3'], cry: 'Feu à volonté sur toute la flotte !' }, 'Loann', 12, 30, 9), ...over });
  it('SVG autonome avec dimensions explicites', () => {
    const svg = cardSvg(pub());
    valid(svg);
    expect(svg).toContain('width="360"');
    expect(svg).toContain('height="232"');
    expect(svg).toContain('role="img"');
    valid(cardSvg(pub(), { share: { xpRatio: 0.4, xpText: '40 / 100 points', lines: ['a', 'b'] } }));
  });
  it('échappe le nom et le cri de guerre', () => {
    const svg = cardSvg(pub({ name: '<b>&"x', cry: '</text><script>' }));
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('&lt;b&gt;');
    valid(svg);
  });
  it('nom de 20 caractères larges et cri de 40 : tient (taille réduite ou texte forcé)', () => {
    const W = 'W'.repeat(20);
    const svg = cardSvg(pub({ name: W, cry: 'W'.repeat(40) }));
    valid(svg);
    const f = fitFont(W, 214, 26, 15);
    expect(f.size).toBe(15);
    expect(f.force).toBe(true);
    expect(svg).toContain('textLength="214"');
    expect(textWidth(W) * f.size).toBeGreaterThan(214);
    expect(fitFont('Zoé', 214, 26, 15).force).toBe(false);
  });
  it('sans succès en avant ni cri de guerre', () => {
    valid(cardSvg(pub({ featured: [], cry: '' })));
  });
});
