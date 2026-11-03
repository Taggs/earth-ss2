// Custom logo overlay: an uploaded square logo that fades into a random free
// corner and hops to a different corner after every country selection.
import { invoke } from '@tauri-apps/api/core';
import {
  LOGO_CORNERS,
  LOGO_FADE_MS,
  LOGO_MAX_UPLOAD_BYTES,
  LogoCorner,
  fitWithin,
  isRoughlySquare,
  pickInitialCorner,
  pickNextCorner,
} from './logoLogic';

let logoEl: HTMLImageElement | null = null;
let currentUrl: string | null = null;
let currentCorner: LogoCorner | null = null;
let moveTimer: number | null = null;

function el(): HTMLImageElement {
  if (!logoEl) {
    logoEl = document.getElementById('brand-logo') as HTMLImageElement | null;
    if (!logoEl) {
      logoEl = document.createElement('img');
      logoEl.id = 'brand-logo';
      logoEl.className = 'brand-logo';
      logoEl.alt = '';
      logoEl.setAttribute('aria-hidden', 'true');
      document.getElementById('app')?.appendChild(logoEl);
    }
  }
  return logoEl;
}

function setCorner(corner: LogoCorner): void {
  const img = el();
  for (const c of LOGO_CORNERS) img.classList.remove(`corner-${c}`);
  img.classList.add(`corner-${corner}`);
  img.dataset.corner = corner;
  currentCorner = corner;
}

function cancelMove(): void {
  if (moveTimer !== null) {
    clearTimeout(moveTimer);
    moveTimer = null;
  }
}

/** URL of the logo currently shown (for the Settings preview), or null. */
export function getCurrentLogoUrl(): string | null {
  return currentUrl;
}

/** Show `url` as the logo, fading in (0.5s) at a random corner. */
export function showLogo(url: string): void {
  cancelMove();
  const img = el();
  if (currentUrl && currentUrl !== url && currentUrl.startsWith('blob:')) URL.revokeObjectURL(currentUrl);
  currentUrl = url;
  img.classList.remove('visible');
  setCorner(pickInitialCorner());
  img.src = url;
  img.decode()
    .then(() => {
      // Two frames: the img just left display:none, so let opacity:0 be computed
      // first — otherwise the browser skips the 0.5s fade.
      if (currentUrl === url) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (currentUrl === url) img.classList.add('visible');
        }));
      }
    })
    .catch(error => console.warn('Logo image failed to load:', error));
}

/** Fade the logo out and forget it. */
export function hideLogo(): void {
  cancelMove();
  const img = el();
  img.classList.remove('visible');
  if (currentUrl?.startsWith('blob:')) {
    const old = currentUrl;
    window.setTimeout(() => URL.revokeObjectURL(old), LOGO_FADE_MS);
  }
  currentUrl = null;
  currentCorner = null;
  window.setTimeout(() => { if (!currentUrl) img.removeAttribute('src'); }, LOGO_FADE_MS);
}

/**
 * Move the logo to one of the other corners: fade out, jump, fade in (0.5s each).
 * Called on every country selection; a no-op when no logo is set.
 */
export function moveLogoToNextCorner(): void {
  if (!currentUrl || !currentCorner) return;
  const img = el();
  const next = pickNextCorner(currentCorner);
  currentCorner = next; // reserve now so rapid selections keep choosing a *different* corner
  cancelMove();
  img.classList.remove('visible');
  moveTimer = window.setTimeout(() => {
    moveTimer = null;
    setCorner(next);
    requestAnimationFrame(() => img.classList.add('visible'));
  }, LOGO_FADE_MS);
}

/** Load the saved logo (if any) from the backend and show it. */
export async function initLogo(): Promise<void> {
  try {
    const bytes = await invoke<ArrayBuffer>('load_logo');
    if (bytes && bytes.byteLength > 0) {
      showLogo(URL.createObjectURL(new Blob([bytes], { type: 'image/png' })));
    }
  } catch (error) {
    console.warn('No saved logo loaded:', error);
  }
}

export interface PreparedLogo {
  bytes: Uint8Array;  // PNG, longest side ≤ LOGO_MAX_PX
  url: string;        // blob: URL of the PNG, for preview/display
  square: boolean;    // false → it will be letterboxed in the square slot
}

/**
 * Decode an uploaded image and re-encode it as a PNG no larger than 512px.
 * Normalising here keeps the stored file small, accepts any format the webview
 * can decode (PNG, JPEG, WebP, SVG, GIF…), and flattens SVGs to pixels.
 */
export async function prepareLogoFile(file: File): Promise<PreparedLogo> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
  if (file.size > LOGO_MAX_UPLOAD_BYTES) throw new Error('That image is over 10 MB. Please choose a smaller one.');

  const srcUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = srcUrl;
    try {
      await img.decode();
    } catch {
      throw new Error('That image could not be read. Try a PNG or JPEG.');
    }
    const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not process the image.');
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Could not process the image.');
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      url: URL.createObjectURL(blob),
      square: isRoughlySquare(img.naturalWidth, img.naturalHeight),
    };
  } finally {
    URL.revokeObjectURL(srcUrl);
  }
}
