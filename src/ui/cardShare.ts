/**
 * Image PNG de la carte (SVG vers canvas) et partage : API Web Share avec fichier si le navigateur le permet,
 * sinon téléchargement. Texte : français, jamais d'erreur muette.
 */

import { CARD_W, SHARE_H } from './cardSvg';

/** Convertit la chaîne SVG de la carte en PNG (échelle 3 : net sur un écran de téléphone). */
export async function svgToPngBlob(svg: string, width = CARD_W, height = SHARE_H, scale = 3): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image illisible'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Export impossible'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Télécharge un fichier (bouton invisible). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled';

/** Partage l'image si possible (feuille de partage du téléphone), sinon la télécharge. Lève en cas d'échec de génération. */
export async function shareImage(blob: Blob, filename: string, title: string): Promise<ShareOutcome> {
  const file = new File([blob], filename, { type: 'image/png' });
  try {
    if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }) && typeof navigator.share === 'function') {
      await navigator.share({ files: [file], title });
      return 'shared';
    }
  } catch (e) {
    if ((e as { name?: string })?.name === 'AbortError') return 'cancelled';
    /* partage refusé : repli sur le téléchargement */
  }
  downloadBlob(blob, filename);
  return 'downloaded';
}
