/**
 * Dessin des avatars : fonctions pures qui renvoient une chaîne SVG (aucun DOM, aucun CSS importé),
 * donc testables sous Node et réutilisables pour l'image PNG de la carte.
 *
 * Style « autocollant » : forme pleine, contour épais prune, bord blanc et ombre légère, couleurs vives.
 * Toutes les couleurs sortent de tables ci-dessous (jamais d'une valeur reçue telle quelle).
 * Dessiné dans une boîte de 100 × 100 ; le personnage est réduit à 90 % pour rester dans le fond.
 */

import { describeAvatar, isHuman, type Avatar } from '../game/avatar';

const OUT = '#2b2233';
const WHITE = '#ffffff';

const SKIN: Record<string, string> = { porcelaine: '#fbe0cf', claire: '#f6cba8', doree: '#e9b27f', mate: '#cf9468', caramel: '#b0714a', brune: '#8a5334', ebene: '#5b3524' };
const HAIR: Record<string, string> = { noir: '#2f2a33', brun: '#5a3a28', chatain: '#8a5a38', blond: '#f0c75e', roux: '#d9622b', gris: '#c9ccd4', rose: '#f27fb0', bleu: '#4f8de0', vert: '#4fb36b' };
const FUR: Record<string, string> = { roux: '#ea8a3a', miel: '#e6b45c', creme: '#f3e2b8', blanc: '#fbfaf6', gris: '#a9adb6', anthracite: '#4a4658', brun: '#8a5a3b', rose: '#f29ab8', bleu: '#6fa8e8', vert: '#7bc47f' };
const EYE: Record<string, string> = { noir: '#2b2233', brun: '#6b3f26', bleu: '#3d7fd6', vert: '#2f9a5a', violet: '#7b4fc4', gris: '#6c7381' };
const ACC: Record<string, string> = { rouge: '#e5484d', orange: '#f5922f', jaune: '#f6c945', vert: '#3fb36f', bleu: '#3d7fd6', violet: '#8b5cd6', rose: '#f27fb0', blanc: '#fbfaf6' };
const BG: Record<string, string> = { ciel: '#9ed8f5', menthe: '#a8e6c8', soleil: '#ffd75e', corail: '#ff9f8a', lavande: '#c9b5f2', rose: '#ffb5d0', sable: '#f2d9a8', ocean: '#5cb6e8', citron: '#e6f27a', nuit: '#7f84d6' };

/** Couleurs de fond (pour les pastilles de l'éditeur) et de pelage, lisibles depuis l'extérieur. */
export const AVATAR_SWATCH: Record<string, Record<string, string>> = { skin: SKIN, hairColor: HAIR, fur: FUR, eyeColor: EYE, accColor: ACC, outfit: ACC, bgColor: BG };

function hex(c: string): [number, number, number] {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
/** Mélange de a vers b (t de 0 à 1). */
function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hex(a);
  const [r2, g2, b2] = hex(b);
  const f = (x: number, y: number) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
  return `#${f(r1, r2)}${f(g1, g2)}${f(b1, b2)}`;
}
const light = (c: string, t = 0.5) => mix(c, '#ffffff', t);
const dark = (c: string, t = 0.3) => mix(c, OUT, t);

const n1 = (x: number) => String(Math.round(x * 10) / 10);

/** Tracé avec contour. */
function path(d: string, fill: string, sw = 3.2, extra = ''): string {
  return `<path d="${d}" fill="${fill}" stroke="${OUT}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"${extra}/>`;
}
function ell(cx: number, cy: number, rx: number, ry: number, fill: string, sw = 3.2, extra = ''): string {
  return `<ellipse cx="${n1(cx)}" cy="${n1(cy)}" rx="${n1(rx)}" ry="${n1(ry)}" fill="${fill}" stroke="${sw ? OUT : 'none'}" stroke-width="${sw}"${extra}/>`;
}
function line(d: string, stroke = OUT, sw = 3, extra = ''): string {
  return `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
}
/** Nuage de cercles sans contour intérieur : contours d'abord, aplats ensuite. */
function cloud(circles: [number, number, number][], fill: string): string {
  const c = (x: number, y: number, r: number, sw: number) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${sw ? OUT : 'none'}" stroke-width="${sw}"/>`;
  return circles.map(([x, y, r]) => c(x, y, r, 3.2)).join('') + circles.map(([x, y, r]) => c(x, y, r - 0.3, 0)).join('');
}

// ---------- fond ----------

function scallop(): string {
  const pts: string[] = [];
  for (let i = 0; i < 96; i++) {
    const t = (i / 96) * Math.PI * 2;
    const r = 39 + 2.8 * Math.cos(12 * t);
    pts.push(`${n1(50 + r * Math.cos(t))} ${n1(50 + r * Math.sin(t))}`);
  }
  return `M${pts.join('L')}Z`;
}
const SHAPES: Record<string, string> = {
  rond: 'M50 9A41 41 0 1 1 49.99 9Z',
  carre: 'M35 9H65C82 9 91 18 91 35V65C91 82 82 91 65 91H35C18 91 9 82 9 65V35C9 18 18 9 35 9Z',
  etoile: scallop(),
  hexagone: 'M50 8L86.4 29V71L50 92L13.6 71V29Z',
  ecusson: 'M50 9C64 9 78 12 90 17V52C90 74 72 88 50 94C28 88 10 74 10 52V17C22 12 36 9 50 9Z',
};

function backdrop(a: Avatar, cid: string): { under: string; over: string } {
  const d = SHAPES[a.bgShape] ?? SHAPES.rond;
  const fill = BG[a.bgColor] ?? BG.ciel;
  const under =
    `<path d="${d}" transform="translate(0 3)" fill="${OUT}" fill-opacity=".22" stroke="${OUT}" stroke-opacity=".22" stroke-width="9" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="${WHITE}" stroke="${WHITE}" stroke-width="9" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="${fill}"/>`;
  let motif = '';
  if (a.bgPattern === 'pois') {
    const dots: string[] = [];
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) dots.push(`<circle cx="${14 + x * 18 + (y % 2) * 9}" cy="${14 + y * 18}" r="3.4"/>`);
    motif = `<g fill="#fff" fill-opacity=".38">${dots.join('')}</g>`;
  } else if (a.bgPattern === 'rayons') {
    const w: string[] = [];
    for (let i = 0; i < 12; i += 2) {
      const a1 = (i / 12) * Math.PI * 2;
      const a2 = ((i + 1) / 12) * Math.PI * 2;
      w.push(`M50 50L${n1(50 + 80 * Math.cos(a1))} ${n1(50 + 80 * Math.sin(a1))}L${n1(50 + 80 * Math.cos(a2))} ${n1(50 + 80 * Math.sin(a2))}Z`);
    }
    motif = `<path d="${w.join('')}" fill="#fff" fill-opacity=".3"/>`;
  }
  const clipped = `<clipPath id="${cid}"><path d="${d}"/></clipPath>`;
  return { under: clipped + under + (motif ? `<g clip-path="url(#${cid})">${motif}</g>` : ''), over: `<path d="${d}" fill="none" stroke="${OUT}" stroke-width="3.6" stroke-linejoin="round"/>` };
}

// ---------- yeux ----------

interface EyeCtx {
  a: Avatar;
  /** Le visage est sombre autour des yeux (panda, masque, robot) : traits blancs. */
  onDark: boolean;
}

function star(cx: number, cy: number, r: number): string {
  const p: string[] = [];
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 === 0 ? r : r * 0.45;
    const t = -Math.PI / 2 + (i * Math.PI) / 5;
    p.push(`${n1(cx + rr * Math.cos(t))} ${n1(cy + rr * Math.sin(t))}`);
  }
  return `<path d="M${p.join('L')}Z" fill="#f6c945" stroke="${OUT}" stroke-width="1.8" stroke-linejoin="round"/>`;
}

function oneEye(style: string, cx: number, cy: number, s: number, side: -1 | 1, ctx: EyeCtx): string {
  const iris = EYE[ctx.a.eyeColor] ?? EYE.noir;
  const ink = ctx.onDark ? WHITE : OUT;
  const back = ctx.onDark && !['etoiles', 'coeurs'].includes(style) ? ell(cx, cy, 6.2 * s, 6.4 * s, WHITE, 0) : '';
  switch (style) {
    case 'grands':
      return back + ell(cx, cy, 5.4 * s, 6.6 * s, ctx.onDark ? OUT : iris, ctx.onDark ? 0 : 2) +
        `<ellipse cx="${n1(cx)}" cy="${n1(cy + 1.2 * s)}" rx="${n1(2.6 * s)}" ry="${n1(3.2 * s)}" fill="${OUT}"/>` +
        `<circle cx="${n1(cx + 1.8 * s)}" cy="${n1(cy - 2.2 * s)}" r="${n1(2 * s)}" fill="#fff"/><circle cx="${n1(cx - 1.8 * s)}" cy="${n1(cy + 2.6 * s)}" r="${n1(1 * s)}" fill="#fff"/>`;
    case 'blancs':
      return ell(cx, cy, 6.2 * s, 6.6 * s, WHITE, 2.4) + `<circle cx="${n1(cx - side * 1.2 * s)}" cy="${n1(cy + 0.4 * s)}" r="${n1(3.2 * s)}" fill="${iris}"/><circle cx="${n1(cx - side * 1.2 * s)}" cy="${n1(cy + 0.4 * s)}" r="${n1(1.6 * s)}" fill="${OUT}"/><circle cx="${n1(cx - side * 0.2 * s)}" cy="${n1(cy - 1 * s)}" r="${n1(0.9 * s)}" fill="#fff"/>`;
    case 'contents':
      return line(`M${n1(cx - 5 * s)} ${n1(cy + 2.4 * s)}Q${n1(cx)} ${n1(cy - 6 * s)} ${n1(cx + 5 * s)} ${n1(cy + 2.4 * s)}`, ink, 3.2);
    case 'endormis':
      return line(`M${n1(cx - 5 * s)} ${n1(cy - 1 * s)}Q${n1(cx)} ${n1(cy + 5.5 * s)} ${n1(cx + 5 * s)} ${n1(cy - 1 * s)}`, ink, 3.2);
    case 'clin':
      return side === 1
        ? line(`M${n1(cx - 5 * s)} ${n1(cy + 2.4 * s)}Q${n1(cx)} ${n1(cy - 6 * s)} ${n1(cx + 5 * s)} ${n1(cy + 2.4 * s)}`, ink, 3.2)
        : (ctx.onDark ? ell(cx, cy, 5.6 * s, 5.8 * s, WHITE, 0) : '') + ell(cx, cy, ctx.onDark ? 3.6 * s : 4.4 * s, ctx.onDark ? 3.8 * s : 5.2 * s, OUT, 0) + `<circle cx="${n1(cx + 1.4 * s)}" cy="${n1(cy - 1.8 * s)}" r="${n1(1.4 * s)}" fill="#fff"/>`;
    case 'etoiles':
      return star(cx, cy, 7.2 * s);
    case 'coeurs': {
      const x = cx;
      const y = cy;
      return `<path d="M${n1(x)} ${n1(y + 5.6 * s)}C${n1(x - 9 * s)} ${n1(y - 1 * s)} ${n1(x - 4.6 * s)} ${n1(y - 7.6 * s)} ${n1(x)} ${n1(y - 2.8 * s)}C${n1(x + 4.6 * s)} ${n1(y - 7.6 * s)} ${n1(x + 9 * s)} ${n1(y - 1 * s)} ${n1(x)} ${n1(y + 5.6 * s)}Z" fill="#e5484d" stroke="${OUT}" stroke-width="1.8" stroke-linejoin="round"/>`;
    }
    case 'fatigues':
      return (ctx.onDark ? ell(cx, cy, 5.8 * s, 5.8 * s, WHITE, 0) : '') + `<path d="M${n1(cx - 5 * s)} ${n1(cy - 1 * s)}H${n1(cx + 5 * s)}A${n1(5 * s)} ${n1(5 * s)} 0 0 1 ${n1(cx - 5 * s)} ${n1(cy - 1 * s)}Z" fill="${OUT}" stroke="${OUT}" stroke-width="1.6" stroke-linejoin="round"/>`;
    default:
      return back + ell(cx, cy, 4.2 * s, 5.2 * s, ctx.onDark ? OUT : OUT, 0) + `<circle cx="${n1(cx + 1.4 * s)}" cy="${n1(cy - 1.8 * s)}" r="${n1(1.5 * s)}" fill="#fff"/>`;
  }
}

function eyes(cx: number, cy: number, dx: number, s: number, ctx: EyeCtx): string {
  const st = ctx.a.eyes;
  return `<g class="av-eyes">${oneEye(st, cx - dx, cy, s, -1, ctx)}${oneEye(st, cx + dx, cy, s, 1, ctx)}</g>`;
}

// ---------- bouche, joues ----------

function mouth(style: string, x: number, y: number, w: number): string {
  const X = (v: number) => n1(x + v * w);
  const Y = (v: number) => n1(y + v);
  switch (style) {
    case 'grand':
      return `<path d="M${X(-9)} ${Y(-1.5)}Q${X(0)} ${Y(-2.5)} ${X(9)} ${Y(-1.5)}Q${X(8)} ${Y(10)} ${X(0)} ${Y(10)}Q${X(-8)} ${Y(10)} ${X(-9)} ${Y(-1.5)}Z" fill="#7a2d3b" stroke="${OUT}" stroke-width="2.8" stroke-linejoin="round"/><ellipse cx="${X(0)}" cy="${Y(7.6)}" rx="${n1(4.2 * w)}" ry="2.4" fill="#ff7f93"/>`;
    case 'ouvert':
      return `<ellipse cx="${X(0)}" cy="${Y(3)}" rx="${n1(4 * w)}" ry="5.2" fill="#7a2d3b" stroke="${OUT}" stroke-width="2.8"/><ellipse cx="${X(0)}" cy="${Y(5.2)}" rx="${n1(2.4 * w)}" ry="1.8" fill="#ff7f93"/>`;
    case 'langue':
      return line(`M${X(-8)} ${Y(0)}Q${X(0)} ${Y(7)} ${X(8)} ${Y(0)}`, OUT, 3) +
        `<path d="M${X(1)} ${Y(4.2)}V${Y(8.6)}A${n1(3.6 * w)} 3.6 0 0 0 ${X(8.2)} ${Y(8.6)}V${Y(2.4)}Z" fill="#ff7f93" stroke="${OUT}" stroke-width="2.2" stroke-linejoin="round"/>`;
    case 'neutre':
      return line(`M${X(-5)} ${Y(1)}H${X(5)}`, OUT, 3.2);
    case 'dents':
      return `<path d="M${X(-9)} ${Y(-1)}H${X(9)}Q${X(8)} ${Y(9)} ${X(0)} ${Y(9)}Q${X(-8)} ${Y(9)} ${X(-9)} ${Y(-1)}Z" fill="#fff" stroke="${OUT}" stroke-width="2.8" stroke-linejoin="round"/>` + line(`M${X(0)} ${Y(-1)}V${Y(9)}M${X(-9)} ${Y(3.6)}H${X(9)}`, OUT, 1.4);
    case 'moue':
      return line(`M${X(-6)} ${Y(4)}Q${X(0)} ${Y(-3)} ${X(6)} ${Y(4)}`, OUT, 3.2);
    case 'chat':
      return line(`M${X(-7)} ${Y(0)}Q${X(-3.5)} ${Y(6.5)} ${X(0)} ${Y(0)}Q${X(3.5)} ${Y(6.5)} ${X(7)} ${Y(0)}`, OUT, 3) + line(`M${X(0)} ${Y(-4)}V${Y(0)}`, OUT, 2.6);
    default:
      return line(`M${X(-8)} ${Y(0)}Q${X(0)} ${Y(7.5)} ${X(8)} ${Y(0)}`, OUT, 3.2);
  }
}

function cheeks(style: string, cx: number, y: number, dx: number): string {
  if (style === 'roses') return `<g fill="#ff6f91" fill-opacity=".6"><ellipse cx="${n1(cx - dx)}" cy="${n1(y)}" rx="5.4" ry="3.4"/><ellipse cx="${n1(cx + dx)}" cy="${n1(y)}" rx="5.4" ry="3.4"/></g>`;
  if (style === 'rousseurs') {
    const dots = [-3.5, 0, 3.5].map((k, i) => [`<circle cx="${n1(cx - dx + k)}" cy="${n1(y + (i % 2 ? 2.2 : -1.2))}" r="1.15"/>`, `<circle cx="${n1(cx + dx + k)}" cy="${n1(y + (i % 2 ? 2.2 : -1.2))}" r="1.15"/>`].join(''));
    return `<g fill="#a55a35">${dots.join('')}</g>`;
  }
  if (style === 'rayures') {
    const one = (x: number) => line(`M${n1(x - 4)} ${n1(y + 2)}l2.6 -4.6M${n1(x - 0.6)} ${n1(y + 2.4)}l2.6 -4.6M${n1(x + 2.8)} ${n1(y + 2.8)}l2.6 -4.6`, '#e8506f', 1.6);
    return one(cx - dx) + one(cx + dx);
  }
  return '';
}

// ---------- visage humain ----------

const FACES: Record<string, string> = {
  rond: 'M23 50C23 33 35 23 50 23S77 33 77 50C77 67 65 79 50 79S23 67 23 50Z',
  ovale: 'M25 48C25 32 36 22 50 22S75 32 75 48C75 66 66 83 50 83S25 66 25 48Z',
  carre: 'M23 46C23 30 35 23 50 23S77 30 77 46V62C77 74 68 80 50 80S23 74 23 62Z',
  coeur: 'M23 46C23 31 35 23 50 23S77 31 77 46C77 62 66 73 50 83C34 73 23 62 23 46Z',
};

interface HairParts {
  back: string;
  front: string;
}
function hairParts(style: string, c: string, tie: string): HairParts {
  const fill = (d: string) => path(d, c, 3.2);
  const shine = line('M35 26Q43 20 54 21', '#fff', 2.6, ' stroke-opacity=".55"');
  const sweep = 'M21 52C18 30 32 15 50 15S82 30 79 52C76 44 72 38 64 35C56 40 42 40 36 35C28 38 24 44 21 52Z';
  const pulled = 'M21 52C18 30 32 15 50 15S82 30 79 52C74 42 66 34 50 34C34 34 26 42 21 52Z';
  switch (style) {
    case 'long':
      return { back: fill('M19 56C16 28 32 14 50 14S84 28 81 56C82 72 84 84 88 96H12C16 84 18 72 19 56Z'), front: fill('M21 56C18 30 32 15 50 15S82 30 79 56C77 46 74 38 66 33C58 40 40 40 32 33C28 40 23 48 21 56Z') + shine };
    case 'carre':
      return { back: fill('M19 56C16 28 32 14 50 14S84 28 81 56C83 66 82 74 78 78Q50 84 22 78C18 74 17 66 19 56Z'), front: fill('M21 54C18 30 32 15 50 15S82 30 79 54C72 44 64 40 50 40C36 40 28 44 21 54Z') + shine };
    case 'boucle':
      return {
        back: cloud([[24, 38, 12], [36, 24, 13], [50, 19, 13], [64, 24, 13], [76, 38, 12], [20, 52, 9], [80, 52, 9]], c),
        front: cloud([[31, 37, 8], [41, 31, 8], [53, 30, 8], [64, 33, 8], [71, 40, 6.5], [27, 43, 6]], c),
      };
    case 'queue':
      return { back: fill('M70 30C92 26 98 52 88 68C84 76 77 68 80 58C82 48 78 42 70 38Z') + `<circle cx="74" cy="33" r="3.6" fill="${tie}" stroke="${OUT}" stroke-width="2"/>`, front: fill(pulled) + shine };
    case 'chignon':
      return { back: cloud([[50, 14, 11.5]], c), front: fill(pulled) + shine };
    case 'tresses': {
      const br = (x: number) => [64, 75, 86].map((y, i) => ell(x + (i % 2 ? 0.8 : -0.8), y, 6, 6.6, c, 2.8)).join('') + `<circle cx="${x}" cy="94" r="3.4" fill="${tie}" stroke="${OUT}" stroke-width="2"/>`;
      return { back: path('M20 54C17 28 32 14 50 14S83 28 80 54Z', c, 3.2) + br(21) + br(79), front: fill('M21 54C18 30 32 15 50 15S82 30 79 54C76 44 70 36 62 32C58 38 54 40 50 40C46 40 42 38 38 32C30 36 24 44 21 54Z') + shine };
    }
    case 'crete':
      return { back: '', front: fill('M35 34L33 11L43 20L50 1L57 20L67 11L65 34Z') };
    case 'pique':
      return { back: '', front: fill('M21 52C19 36 22 26 28 20L31 8L38 20L46 6L52 18L60 6L64 20L72 8L74 22C80 30 81 40 79 52C74 44 70 38 62 36C54 40 44 40 36 36C28 38 24 44 21 52Z') + shine };
    case 'rase':
      return { back: '', front: '' };
    default:
      return { back: '', front: fill(sweep) + shine };
  }
}

function humanHead(a: Avatar, uid: string): { back: string; neck: string; head: string; face: string; hairFront: string; geo: Geo } {
  const skin = SKIN[a.skin] ?? SKIN.doree;
  const hairC = HAIR[a.hairColor] ?? HAIR.brun;
  const tie = ACC[a.accColor] ?? ACC.rouge;
  const hp = hairParts(a.hair, hairC, tie);
  const ears = ell(22.5, 54, 5.6, 6.4, skin, 3) + ell(77.5, 54, 5.6, 6.4, skin, 3);
  const faceD = FACES[a.face] ?? FACES.rond;
  const neck = `<path d="M41 68H59V90H41Z" fill="${dark(skin, 0.18)}" stroke="${OUT}" stroke-width="3" stroke-linejoin="round"/>`;
  let beard = '';
  let stache = '';
  if (a.beard === 'barbe') {
    beard = path('M22 52C22 74 34 88 50 88S78 74 78 52C73 62 68 66 62 66C58 64 42 64 38 66C32 66 27 62 22 52Z', hairC, 3.2) + `<ellipse cx="50" cy="70" rx="11.5" ry="7" fill="${skin}"/>`;
  } else if (a.beard === 'bouc') {
    beard = path('M40 73C40 83 45 88 50 88S60 83 60 73C55 76 45 76 40 73Z', hairC, 3);
  }
  if (a.beard === 'moustache' || a.beard === 'barbe') stache = path('M50 63.5C46 59.5 38 60.5 36 65.5C40 66.5 46 66.5 50 64.5C54 66.5 60 66.5 64 65.5C62 60.5 54 59.5 50 63.5Z', hairC, 2.4);
  const browY = a.eyes === 'etoiles' || a.eyes === 'coeurs' ? 41 : 42.5;
  const brows = a.hair === 'rase' && a.hairColor === 'blond' ? '' : line(`M30 ${browY + 1}Q37 ${browY - 3} 45 ${browY}M55 ${browY}Q63 ${browY - 3} 70 ${browY + 1}`, dark(hairC, 0.2), 2.8);
  const nose = line('M47.6 59.5Q50 62.4 52.4 59.5', dark(skin, 0.45), 2.2);
  const onDark = false;
  const face =
    brows + eyes(50, 52, 12, 1, { a, onDark }) + nose + beard + mouth(a.mouth, 50, a.beard === 'bouc' ? 68 : 68.5, 1) + stache + cheeks(a.cheeks, 50, 61, 20);
  void uid;
  return { back: hp.back, neck, head: ears + path(faceD, skin, 3.4), face, hairFront: hp.front, geo: { topY: 22, sideX: 23 } };
}

interface Geo {
  topY: number;
  sideX: number;
}

// ---------- visages animaux et autres ----------

interface Critter {
  back: string;
  head: string;
  face: string;
  front: string;
  geo: Geo;
  /** Corps : null = tenue par défaut, sinon dessin propre à l'espèce. */
  body?: string;
}

function patterns(a: Avatar, fur: string): { under: string; maskDark: boolean } {
  const pc = dark(fur, 0.4);
  if (a.pattern === 'taches') return { under: `<g fill="${pc}"><circle cx="33" cy="37" r="6.4"/><circle cx="67" cy="33" r="5"/><circle cx="64" cy="45" r="3.2"/><circle cx="29" cy="50" r="2.6"/></g>`, maskDark: false };
  if (a.pattern === 'rayures') return { under: line('M50 25V37M41.5 26Q40 32 42.5 38M58.5 26Q60 32 57.5 38M24 53h8M25.5 59.5h7M76 53h-8M74.5 59.5h-7', pc, 3.4), maskDark: false };
  if (a.pattern === 'masque') return { under: `<path d="M23 46Q50 38 77 46V57Q50 52 23 57Z" fill="${dark(fur, 0.62)}"/>`, maskDark: true };
  return { under: '', maskDark: false };
}

function critter(a: Avatar): Critter {
  const sp = a.species;
  const F = FUR[a.fur] ?? FUR.roux;
  const L = light(F, 0.6);
  const D = dark(F, 0.35);
  const b = a.ears === 'b';
  const pat = patterns(a, F);
  const ctx = (onDark: boolean): EyeCtx => ({ a, onDark: onDark || pat.maskDark });
  const roundHead = 'M21 52C21 34 34 24 50 24S79 34 79 52C79 68 66 79 50 79S21 68 21 52Z';
  const nose = (cx: number, cy: number, rx = 5.2, ry = 3.6, fill = OUT) => `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${OUT}" stroke-width="1.8"/><ellipse cx="${n1(cx - rx * 0.3)}" cy="${n1(cy - ry * 0.35)}" rx="${n1(rx * 0.3)}" ry="${n1(ry * 0.28)}" fill="#fff" fill-opacity=".7"/>`;
  const shine = line('M34 30Q42 26 52 26.5', '#fff', 2.6, ' stroke-opacity=".5"');

  switch (sp) {
    case 'chien': {
      const back = b
        ? path('M24 40L19 16L44 30Z', D, 3.2) + path('M76 40L81 16L56 30Z', D, 3.2)
        : ell(19, 50, 10, 18, D, 3.2, ' transform="rotate(8 19 50)"') + ell(81, 50, 10, 18, D, 3.2, ' transform="rotate(-8 81 50)"');
      return {
        back, head: path(roundHead, F, 3.4), geo: { topY: 24, sideX: 21 },
        face: pat.under + ell(50, 65, 15, 11, L, 0) + eyes(50, 50, 13, 1, ctx(false)) + nose(50, 59.4, 5.6, 4) + mouth(a.mouth, 50, 67.5, 0.85) + cheeks(a.cheeks, 50, 60, 24) + shine,
        front: '',
      };
    }
    case 'chat': {
      const tall = !b;
      const earL = tall ? path('M22 44L22 14L45 28Z', F, 3.2) + path('M27 38L27 23L37 29Z', '#ff9fb5', 0) : ell(27, 29, 10, 10, F, 3.2) + ell(27, 30, 5, 5.4, '#ff9fb5', 0);
      const earR = tall ? path('M78 44L78 14L55 28Z', F, 3.2) + path('M73 38L73 23L63 29Z', '#ff9fb5', 0) : ell(73, 29, 10, 10, F, 3.2) + ell(73, 30, 5, 5.4, '#ff9fb5', 0);
      const wh = line('M30 62L13 59M30 66L12 67M31 70L16 75M70 62L87 59M70 66L88 67M69 70L84 75', OUT, 1.8);
      return {
        back: earL + earR, head: path('M20 54C20 36 33 25 50 25S80 36 80 54C80 70 67 80 50 80S20 70 20 54Z', F, 3.4), geo: { topY: 25, sideX: 20 },
        face: pat.under + ell(50, 67, 11, 8, L, 0) + eyes(50, 52, 13, 1, ctx(false)) + wh + `<path d="M46 59.5h8l-4 4.4z" fill="#ff7f9f" stroke="${OUT}" stroke-width="1.8" stroke-linejoin="round"/>` + mouth(a.mouth, 50, 68.4, 0.8) + cheeks(a.cheeks, 50, 62, 24) + shine,
        front: '',
      };
    }
    case 'renard': {
      const h2 = b ? 0 : 6;
      const earL = path(`M20 40L16 ${14 - h2}L45 27Z`, F, 3.2) + path(`M24 34L22 ${22 - h2 / 2}L38 28Z`, OUT, 0);
      const earR = path(`M80 40L84 ${14 - h2}L55 27Z`, F, 3.2) + path(`M76 34L78 ${22 - h2 / 2}L62 28Z`, OUT, 0);
      const headD = 'M17 42C17 31 30 24 50 24S83 31 83 42C83 58 66 84 50 84C34 84 17 58 17 42Z';
      return {
        back: earL + earR, head: path(headD, F, 3.4), geo: { topY: 24, sideX: 17 },
        face: pat.under + `<path d="M18 44C30 52 38 58 50 58C62 58 70 52 82 44C80 62 66 84 50 84C34 84 20 62 18 44Z" fill="${L}"/>` + eyes(50, 50, 14, 1, ctx(false)) + nose(50, 70.4, 4.4, 3.2) + mouth(a.mouth, 50, 75, 0.72) + cheeks(a.cheeks, 50, 60, 28) + shine,
        front: '',
      };
    }
    case 'ours':
    case 'panda': {
      const panda = sp === 'panda';
      const P = panda ? FUR[a.fur] ?? FUR.anthracite : F;
      const Hd = panda ? '#fbfaf6' : F;
      const r = b ? 7.5 : 10.5;
      const back = ell(27, 28, r, r, P, 3.2) + ell(73, 28, r, r, P, 3.2) + (panda ? '' : ell(27, 28.5, r * 0.5, r * 0.5, L, 0) + ell(73, 28.5, r * 0.5, r * 0.5, L, 0));
      const patch = panda ? `<ellipse cx="36.5" cy="51" rx="8.2" ry="10" transform="rotate(20 36.5 51)" fill="${P}"/><ellipse cx="63.5" cy="51" rx="8.2" ry="10" transform="rotate(-20 63.5 51)" fill="${P}"/>` : '';
      return {
        back, head: path(roundHead, Hd, 3.4), geo: { topY: 24, sideX: 21 },
        face: (panda ? '' : pat.under) + patch + ell(50, 64.5, 14, 10.5, panda ? '#f0eee8' : L, 0) + eyes(50, 51, panda ? 13.5 : 13, 1, ctx(panda)) + nose(50, 59, 5.8, 4.2, panda ? P : OUT) + mouth(a.mouth, 50, 67.2, 0.85) + cheeks(a.cheeks, 50, 62, 25) + (panda ? '' : shine),
        front: '',
      };
    }
    case 'lapin': {
      const back = b
        ? ell(18, 52, 8.5, 18, F, 3.2, ' transform="rotate(10 18 52)"') + ell(82, 52, 8.5, 18, F, 3.2, ' transform="rotate(-10 82 52)"') + ell(18.5, 54, 4, 11, '#ffb3c6', 0, ' transform="rotate(10 18 52)"') + ell(81.5, 54, 4, 11, '#ffb3c6', 0, ' transform="rotate(-10 82 52)"')
        : ell(35, 22, 8.4, 19.5, F, 3.2, ' transform="rotate(-6 35 22)"') + ell(65, 22, 8.4, 19.5, F, 3.2, ' transform="rotate(6 65 22)"') + ell(35, 24, 4.2, 12.5, '#ffb3c6', 0, ' transform="rotate(-6 35 22)"') + ell(65, 24, 4.2, 12.5, '#ffb3c6', 0, ' transform="rotate(6 65 22)"');
      return {
        back, head: path('M20 53C20 35 33 25 50 25S80 35 80 53C80 69 67 80 50 80S20 69 20 53Z', F, 3.4), geo: { topY: 25, sideX: 20 },
        face: pat.under + ell(50, 66, 12.5, 9.5, L, 0) + eyes(50, 51, 13, 1, ctx(false)) + nose(50, 59.6, 3.8, 2.8, '#ff7f9f') + mouth(a.mouth, 50, 67.6, 0.8) + cheeks(a.cheeks, 50, 62, 25) + shine,
        front: '',
      };
    }
    case 'pingouin': {
      const belly = ell(50, 106, 22, 22, '#fbfaf6', 3);
      return {
        back: '', head: path(roundHead, F, 3.4), geo: { topY: 24, sideX: 21 },
        face: `<path d="M29 47C29 38 40 36 50 44C60 36 71 38 71 47C71 63 61 77 50 77C39 77 29 63 29 47Z" fill="#fbfaf6" stroke="${OUT}" stroke-width="2.4" stroke-linejoin="round"/>` + eyes(50, 50, 11, 0.95, ctx(false)) + `<path d="M43.6 58.5L50 55L56.4 58.5L50 66Z" fill="#f5922f" stroke="${OUT}" stroke-width="2.2" stroke-linejoin="round"/>` + mouth(a.mouth, 50, 69.4, 0.7) + cheeks(a.cheeks, 50, 61, 19) + line('M36 29Q43 25 52 26', '#fff', 2.6, ' stroke-opacity=".35"'),
        front: '', body: path('M10 112C10 90 26 82 50 82S90 90 90 112Z', F, 3.4) + belly,
      };
    }
    case 'poulpe': {
      const t = (d: string) => `<path d="${d}" fill="none" stroke="${OUT}" stroke-width="13" stroke-linecap="round"/><path d="${d}" fill="none" stroke="${F}" stroke-width="7.4" stroke-linecap="round"/>`;
      const tent = t('M31 70C27 82 19 82 17 94') + t('M42 74C42 86 36 90 34 100') + t('M58 74C58 86 64 90 66 100') + t('M69 70C73 82 81 82 83 94');
      return {
        back: tent, head: path('M18 56C18 30 32 16 50 16S82 30 82 56C82 66 76 73 70 75H30C24 73 18 66 18 56Z', F, 3.4), geo: { topY: 16, sideX: 18 },
        face: (a.pattern === 'taches' ? `<g fill="${dark(F, 0.35)}"><circle cx="34" cy="30" r="5.4"/><circle cx="62" cy="26" r="4.2"/><circle cx="70" cy="38" r="3"/></g>` : a.pattern === 'rayures' ? line('M50 18V30M40 19Q38 26 40 32M60 19Q62 26 60 32', dark(F, 0.35), 3.4) : a.pattern === 'masque' ? `<path d="M19 46Q50 38 81 46V58Q50 53 19 58Z" fill="${dark(F, 0.62)}"/>` : '') +
          eyes(50, 52, 14, 1.15, ctx(false)) + mouth(a.mouth, 50, 66.5, 0.9) + cheeks(a.cheeks, 50, 62, 26) + line('M31 26Q40 20 52 21', '#fff', 2.8, ' stroke-opacity=".5"'),
        front: '', body: '',
      };
    }
    case 'robot': {
      const metal = F;
      const ant = b
        ? line('M36 28V12M64 28V12', OUT, 3.2) + `<circle cx="36" cy="11" r="4" fill="${ACC.rouge}" stroke="${OUT}" stroke-width="2.4"/><circle cx="64" cy="11" r="4" fill="${ACC.jaune}" stroke="${OUT}" stroke-width="2.4"/>`
        : line('M50 28V14', OUT, 3.2) + `<circle cx="50" cy="12" r="4.6" fill="${ACC.rouge}" stroke="${OUT}" stroke-width="2.4"/>`;
      const bolts = ell(18, 54, 5.5, 9, D, 3) + ell(82, 54, 5.5, 9, D, 3);
      return {
        back: ant + bolts, head: `<rect x="21" y="26" width="58" height="56" rx="13" fill="${metal}" stroke="${OUT}" stroke-width="3.4"/>`, geo: { topY: 26, sideX: 21 },
        face: `<rect x="28" y="36" width="44" height="30" rx="9" fill="#2f3447" stroke="${OUT}" stroke-width="2.4"/>` + eyes(50, 51, 11, 0.95, ctx(true)) + mouth(a.mouth, 50, 72.4, 0.75) + cheeks(a.cheeks, 50, 70, 20) + line('M30 31Q40 28 52 29', '#fff', 2.4, ' stroke-opacity=".5"'),
        front: '',
      };
    }
    case 'grenouille': {
      const bumps = ell(33, 33, 12.4, 12, F, 3.2) + ell(67, 33, 12.4, 12, F, 3.2);
      return {
        back: bumps, head: path('M17 58C17 42 31 34 50 34S83 42 83 58C83 72 68 81 50 81S17 72 17 58Z', F, 3.4), geo: { topY: 22, sideX: 17 },
        face: ell(50, 71, 23, 9, light(F, 0.55), 0) + (a.pattern === 'taches' ? `<g fill="${dark(F, 0.32)}"><circle cx="47" cy="46" r="3"/><circle cx="58" cy="44" r="2.4"/><circle cx="25" cy="58" r="3"/><circle cx="76" cy="60" r="2.6"/></g>` : a.pattern === 'rayures' ? line('M23 52Q30 58 26 66M77 52Q70 58 74 66', dark(F, 0.32), 3.2) : '') +
          `<g fill="${dark(F, 0.55)}"><circle cx="46" cy="51" r="1.5"/><circle cx="54" cy="51" r="1.5"/></g>` + eyes(50, 32, 17, 1.05, { a, onDark: false }) + mouth(a.mouth, 50, 62, 1.45) + cheeks(a.cheeks, 50, 60, 28),
        front: '',
      };
    }
    case 'alien': {
      const ant = b
        ? line('M50 24Q48 13 54 8', OUT, 3.2) + `<circle cx="55" cy="7.5" r="4.4" fill="${ACC.rose}" stroke="${OUT}" stroke-width="2.4"/>`
        : line('M38 25Q32 14 27 11M62 25Q68 14 73 11', OUT, 3.2) + `<circle cx="26" cy="10.5" r="4.2" fill="${ACC.rose}" stroke="${OUT}" stroke-width="2.4"/><circle cx="74" cy="10.5" r="4.2" fill="${ACC.rose}" stroke="${OUT}" stroke-width="2.4"/>`;
      return {
        back: ant, head: path('M20 44C20 29 33 21 50 21S80 29 80 44C80 64 66 84 50 84S20 64 20 44Z', F, 3.4), geo: { topY: 21, sideX: 20 },
        face: eyes(50, 50, 14, 1.25, ctx(false)) + `<g fill="${dark(F, 0.5)}"><circle cx="48" cy="62" r="1.2"/><circle cx="52" cy="62" r="1.2"/></g>` + mouth(a.mouth, 50, 71, 0.8) + cheeks(a.cheeks, 50, 63, 21) + line('M33 31Q41 26 51 27', '#fff', 2.6, ' stroke-opacity=".45"'),
        front: '',
      };
    }
    default:
      return critter({ ...a, species: 'chat' });
  }
}

// ---------- accessoires ----------

function hatSvg(a: Avatar, topY: number, human: boolean): string {
  const c = ACC[a.accColor] ?? ACC.rouge;
  const hy = topY - 22; // décalage par rapport à la tête de référence
  const g = (s: string) => (hy ? `<g transform="translate(0 ${n1(hy)})">${s}</g>` : s);
  void human;
  switch (a.hat) {
    case 'capitaine':
      return g(path('M26 38C26 20 38 13 50 13S74 20 74 38Z', c === ACC.blanc ? '#fbfaf6' : c, 3.2) + `<rect x="24" y="33" width="52" height="9" rx="3" fill="#26334d" stroke="${OUT}" stroke-width="2.8"/>` + path('M28 41Q50 52 72 41L70 45Q50 57 30 45Z', '#1d2433', 2.8) + `<circle cx="50" cy="22" r="4.6" fill="#f2b630" stroke="${OUT}" stroke-width="2.2"/>` + line('M47.6 22.4L50 19.6L52.4 22.4M50 19.8V25', OUT, 1.2));
    case 'bandana':
      return g(path('M22 46C21 27 34 18 50 18S79 27 78 46C70 38 62 34 50 34S30 38 22 46Z', c, 3.2) + `<g fill="#fff" fill-opacity=".85"><circle cx="38" cy="26" r="1.9"/><circle cx="50" cy="23" r="1.9"/><circle cx="62" cy="26" r="1.9"/><circle cx="44" cy="31" r="1.7"/><circle cx="57" cy="31" r="1.7"/></g>` + path('M77 40L90 33L88 47Z', c, 2.8) + path('M77 42L88 54L80 52Z', c, 2.6));
    case 'chapeau':
      return g(path('M33 36C33 14 67 14 67 36Z', '#ecc569', 3.2) + `<rect x="33" y="29" width="34" height="6.4" fill="${c}" stroke="${OUT}" stroke-width="2.4"/>` + ell(50, 37, 38, 8.4, '#ecc569', 3.2));
    case 'couronne':
      return g(path('M29 36L27 12L40 23L50 7L60 23L73 12L71 36Z', '#f6c032', 3.2) + `<circle cx="50" cy="29" r="3.6" fill="${c}" stroke="${OUT}" stroke-width="1.8"/><circle cx="27" cy="12" r="2.6" fill="${c}" stroke="${OUT}" stroke-width="1.6"/><circle cx="73" cy="12" r="2.6" fill="${c}" stroke="${OUT}" stroke-width="1.6"/><circle cx="50" cy="7" r="2.6" fill="${c}" stroke="${OUT}" stroke-width="1.6"/>`);
    case 'bonnet':
      return g(path('M23 40C23 17 77 17 77 40Z', c, 3.2) + `<rect x="21" y="34" width="58" height="10" rx="5" fill="${dark(c, 0.12)}" stroke="${OUT}" stroke-width="3"/>` + line('M33 36v6M42 36v6M50 36v6M58 36v6M67 36v6', OUT, 1.4, ' stroke-opacity=".5"') + `<circle cx="50" cy="13.5" r="6.4" fill="#fbfaf6" stroke="${OUT}" stroke-width="2.8"/>`);
    case 'casque':
      return `<path d="M22 56C19 14 81 14 78 56" fill="none" stroke="${OUT}" stroke-width="9.4" stroke-linecap="round"/><path d="M22 56C19 14 81 14 78 56" fill="none" stroke="#4a4658" stroke-width="4.6" stroke-linecap="round"/>` + `<rect x="13" y="45" width="12" height="22" rx="6" fill="${c}" stroke="${OUT}" stroke-width="3"/><rect x="75" y="45" width="12" height="22" rx="6" fill="${c}" stroke="${OUT}" stroke-width="3"/>`;
    case 'tricorne':
      return g(path('M10 40C22 36 28 20 50 17C72 20 78 36 90 40C72 46 28 46 10 40Z', '#2d2a3a', 3.2) + line('M16 40C30 44 70 44 84 40', '#f2b630', 2.4) + `<circle cx="50" cy="31" r="4" fill="#fbfaf6" stroke="${OUT}" stroke-width="2"/><path d="M47.6 30.4h4.8M48.2 33l1.8-1.6 1.8 1.6" fill="none" stroke="${OUT}" stroke-width="1.2" stroke-linecap="round"/>`);
    case 'fleur': {
      const petals = [0, 72, 144, 216, 288].map((d) => `<circle cx="${n1(31 + 6.2 * Math.cos((d * Math.PI) / 180))}" cy="${n1(29 + 6.2 * Math.sin((d * Math.PI) / 180))}" r="4.8" fill="${c}" stroke="${OUT}" stroke-width="2"/>`).join('');
      return g(petals + `<circle cx="31" cy="29" r="3.6" fill="#f6c945" stroke="${OUT}" stroke-width="2"/>`);
    }
    default:
      return '';
  }
}

function eyewearSvg(a: Avatar, y: number, dx: number): string {
  switch (a.eyewear) {
    case 'rondes':
      return `<g fill="#fff" fill-opacity=".28" stroke="${OUT}" stroke-width="2.8"><circle cx="${50 - dx}" cy="${y}" r="9.4"/><circle cx="${50 + dx}" cy="${y}" r="9.4"/></g>` + line(`M${50 - dx + 9.4} ${y - 1}Q50 ${y - 4} ${50 + dx - 9.4} ${y - 1}M${50 - dx - 9.4} ${y - 1}L${50 - dx - 13} ${y - 3}M${50 + dx + 9.4} ${y - 1}L${50 + dx + 13} ${y - 3}`, OUT, 2.6);
    case 'soleil':
      return path(`M${50 - dx - 10} ${y - 6}H${50 - dx + 10}V${y + 3}Q${50 - dx + 10} ${y + 10} ${50 - dx} ${y + 10}Q${50 - dx - 10} ${y + 10} ${50 - dx - 10} ${y + 3}Z`, '#2b2233', 2.6) + path(`M${50 + dx - 10} ${y - 6}H${50 + dx + 10}V${y + 3}Q${50 + dx + 10} ${y + 10} ${50 + dx} ${y + 10}Q${50 + dx - 10} ${y + 10} ${50 + dx - 10} ${y + 3}Z`, '#2b2233', 2.6) + line(`M${50 - dx + 10} ${y - 4}H${50 + dx - 10}M${50 - dx - 10} ${y - 4}L${50 - dx - 13} ${y - 6}M${50 + dx + 10} ${y - 4}L${50 + dx + 13} ${y - 6}`, OUT, 2.6) + line(`M${50 - dx - 6} ${y - 3}l4 -1.4M${50 + dx - 6} ${y - 3}l4 -1.4`, '#fff', 1.8, ' stroke-opacity=".7"');
    case 'monocle':
      return `<circle cx="${50 + dx}" cy="${y}" r="9.6" fill="#fff" fill-opacity=".25" stroke="#e0a82a" stroke-width="3"/>` + line(`M${50 + dx + 8} ${y + 7}Q${50 + dx + 14} ${y + 18} ${50 + dx + 6} ${y + 26}`, '#e0a82a', 1.8);
    case 'cache':
      return line(`M23 ${y - 12}L${50 - dx} ${y}L77 ${y - 18}`, OUT, 2.6) + ell(50 - dx, y + 0.5, 8.6, 7.8, '#26222f', 2.6);
    default:
      return '';
  }
}

function neckSvg(a: Avatar): string {
  const c = ACC[a.accColor] ?? ACC.rouge;
  switch (a.neck) {
    case 'foulard':
      return path('M29 81Q50 94 71 81L73 90Q50 103 27 90Z', c, 3.2) + path('M60 91L70 106L60 105L56 96Z', c, 2.8);
    case 'noeud':
      return path('M50 88L36 80V96Z', c, 2.8) + path('M50 88L64 80V96Z', c, 2.8) + `<rect x="46" y="83" width="8" height="10" rx="2.5" fill="${dark(c, 0.15)}" stroke="${OUT}" stroke-width="2.4"/>`;
    case 'bouee':
      return `<ellipse cx="50" cy="90" rx="30" ry="9.6" fill="none" stroke="${OUT}" stroke-width="13.4"/><ellipse cx="50" cy="90" rx="30" ry="9.6" fill="none" stroke="#fff" stroke-width="9"/><ellipse cx="50" cy="90" rx="30" ry="9.6" fill="none" stroke="#e5484d" stroke-width="9" stroke-dasharray="14 33" stroke-dashoffset="-6"/>`;
    default:
      return '';
  }
}

// ---------- assemblage ----------

function hashOf(a: Avatar): string {
  let h = 5381;
  const s = Object.values(a).join('|');
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface AvatarSvgOptions {
  /** Côté en pixels (attributs width et height). Absent : la taille vient du CSS. */
  size?: number;
  /** aria-label. Absent : description automatique. `null` : décoratif (aria-hidden). */
  label?: string | null;
  /** Préfixe d'identifiants (si plusieurs avatars identiques doivent cohabiter avec des clips distincts). */
  uid?: string;
  /** Classe CSS ajoutée (animations de clignement si le conteneur a `av-live`). */
  className?: string;
}

/** Contenu du dessin (sans balise svg) : à imbriquer dans une autre image, par exemple la carte. */
export function avatarInner(a: Avatar, uid?: string): string {
  const human = isHuman(a.species);
  const cid = `avc-${uid ?? hashOf(a)}`;
  const bg = backdrop(a, cid);
  let body: string;
  let back = '';
  let head = '';
  let face = '';
  let front = '';
  let topY = 22;
  let eyeY = 51;
  let eyeDx = 13;
  if (human) {
    const p = humanHead(a, cid);
    const skin = SKIN[a.skin] ?? SKIN.doree;
    const out = ACC[a.outfit] ?? ACC.bleu;
    body = p.neck + path('M10 112C10 91 26 82 50 82S90 91 90 112Z', out, 3.4) + `<path d="M40.5 82.4Q50 96 59.5 82.4Z" fill="${dark(skin, 0.18)}" stroke="${OUT}" stroke-width="2.6" stroke-linejoin="round"/>`;
    back = p.back;
    head = p.head;
    face = p.face;
    front = p.hairFront;
    topY = p.geo.topY;
    eyeY = 52;
    eyeDx = 12;
  } else {
    const c = critter(a);
    body = c.body !== undefined ? c.body : path('M10 112C10 91 26 82 50 82S90 91 90 112Z', ACC[a.outfit] ?? ACC.bleu, 3.4);
    back = c.back;
    head = c.head;
    face = c.face;
    front = c.front;
    topY = c.geo.topY;
    if (a.species === 'grenouille') {
      eyeY = 32;
      eyeDx = 17;
    }
    if (a.species === 'robot') eyeY = 51;
  }
  const hat = hatSvg(a, topY, human);
  const glasses = eyewearSvg(a, eyeY, eyeDx);
  const neckItem = a.species === 'poulpe' ? '' : neckSvg(a);
  const neck = neckItem ? `<g transform="translate(0 1)">${neckItem}</g>` : '';
  const character = `<g class="av-bob"><g class="av-body" transform="translate(5 9) scale(.9)">${back}${body}${head}${face}${front}${glasses}${neck}${hat}</g></g>`;
  return `<g>${bg.under}<g clip-path="url(#${cid})">${character}</g>${bg.over}</g>`;
}

/** Avatar complet : une image SVG de 100 × 100. */
export function avatarSvg(a: Avatar, opts: AvatarSvgOptions = {}): string {
  const size = opts.size ? ` width="${opts.size}" height="${opts.size}"` : '';
  const cls = `avatar${opts.className ? ` ${esc(opts.className)}` : ''}`;
  const aria = opts.label === null ? ' aria-hidden="true" focusable="false"' : ` role="img" aria-label="${esc(opts.label ?? describeAvatar(a))}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"${size} class="${cls}"${aria}>${avatarInner(a, opts.uid)}</svg>`;
}
