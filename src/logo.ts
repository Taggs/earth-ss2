// Logo overlay: the user's uploaded logo (or the bundled default) fades into a
// random free corner, hops to a different corner after every country selection,
// and opens a configurable URL in the default browser when clicked.
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-shell';
import defaultLogoUrl from './assets/default-logo.png';
import {
  DEFAULT_ACCENT_COLOR,
  DEFAULT_LOGO_LINK,
  dominantColor,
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
let currentUrl: string | null = null;    // URL on screen right now (null = hidden)
let currentCorner: LogoCorner | null = null;
let moveTimer: number | null = null;
let customUrl: string | null = null;     // blob: URL of the user's saved logo, if any
let enabled = true;                      // Settings → Branding → "Show logo"
let linkUrl: string = DEFAULT_LOGO_LINK; // '' = not clickable

/** Bundled default logo, shown until the user uploads their own. */
export const DEFAULT_LOGO_URL: string = defaultLogoUrl;

let accentToken = 0;

/** Side of the canvas the logo is sampled at; plenty to find its main colour. */
const ACCENT_SAMPLE_PX = 128;

/** Dominant colour of the image at `url` (null if it has no coloured pixels or can't be read). */
export async function logoAccentColor(url: string): Promise<string | null> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const { width, height } = fitWithin(img.naturalWidth, img.naturalHeight, ACCENT_SAMPLE_PX);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  return dominantColor(ctx.getImageData(0, 0, width, height).data);
}

/**
 * Set `--accent` (the callout outline, issue #40) from the user's logo, or the default green when
 * there is no custom logo or it has no clear colour. Runs whenever the custom logo changes.
 */
async function applyAccent(): Promise<void> {
  const token = ++accentToken;
  let color = DEFAULT_ACCENT_COLOR;
  if (customUrl) {
    try {
      color = (await logoAccentColor(customUrl)) ?? DEFAULT_ACCENT_COLOR;
    } catch (error) {
      console.warn('Could not read the logo colour:', error);
    }
  }
  if (token === accentToken) document.documentElement.style.setProperty('--accent', color);
}

function el(): HTMLImageElement {
  if (!logoEl) {
    logoEl = document.getElementById('brand-logo') as HTMLImageElement | null;
    if (!logoEl) {
      logoEl = document.createElement('img');
      logoEl.id = 'brand-logo';
      logoEl.className = 'brand-logo';
      logoEl.alt = '';
      document.getElementById('app')?.appendChild(logoEl);
    }
    logoEl.addEventListener('click', onLogoClick);
    logoEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onLogoClick(e); }
    });
  }
  return logoEl;
}

function onLogoClick(e: Event): void {
  e.stopPropagation(); // never also counts as a globe click
  if (!linkUrl || !currentUrl) return;
  open(linkUrl).catch(error => console.error('Failed to open logo link:', error));
}

/** Reflect `linkUrl` on the element: clickable + accessible only when there is a link. */
function applyLink(): void {
  const img = el();
  if (linkUrl) {
    img.classList.add('linked');
    img.setAttribute('role', 'link');
    img.tabIndex = 0;
    img.title = linkUrl;
    img.alt = `Open ${linkUrl}`;
    img.removeAttribute('aria-hidden');
  } else {
    img.classList.remove('linked');
    img.removeAttribute('role');
    img.removeAttribute('tabindex');
    img.removeAttribute('title');
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
  }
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

/** The user's saved logo (for the Settings preview), or null when the default is in use. */
export function getCustomLogoUrl(): string | null {
  return customUrl;
}

/** Fade `url` in (0.5s) at a random corner. */
function showLogo(url: string): void {
  cancelMove();
  const img = el();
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

/** Fade the logo out. */
function hideLogo(): void {
  cancelMove();
  const img = el();
  img.classList.remove('visible');
  currentUrl = null;
  currentCorner = null;
  window.setTimeout(() => { if (!currentUrl) img.removeAttribute('src'); }, LOGO_FADE_MS);
}

/** Show whichever logo should be on screen (custom > default), or nothing if disabled. */
function refresh(): void {
  const want = enabled ? (customUrl ?? DEFAULT_LOGO_URL) : null;
  if (want === currentUrl) return;
  if (want) showLogo(want); else hideLogo();
}

/**
 * Replace the user's logo (`url` is a blob: URL the overlay now owns) or pass
 * null to go back to the default logo.
 */
export function setCustomLogo(url: string | null): void {
  const old = customUrl;
  customUrl = url;
  refresh();
  void applyAccent();
  if (old && old !== url) window.setTimeout(() => URL.revokeObjectURL(old), LOGO_FADE_MS);
}

/** Show or hide the logo overlay entirely. */
export function setLogoEnabled(on: boolean): void {
  enabled = on;
  refresh();
}

/** Where clicking the logo currently goes ('' = not clickable). */
export function getLogoLink(): string {
  return linkUrl;
}

/** Set where clicking the logo goes ('' = not clickable). Callers pass a normalised URL. */
export function setLogoLink(url: string): void {
  linkUrl = url;
  applyLink();
}

/**
 * Move the logo to one of the other corners: fade out, jump, fade in (0.5s each).
 * Called on every country selection; a no-op when no logo is shown.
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

/** Apply the saved logo settings and show the saved logo (or the default). */
export async function initLogo(opts: { enabled?: boolean; link?: string } = {}): Promise<void> {
  enabled = opts.enabled ?? true;
  setLogoLink(opts.link ?? DEFAULT_LOGO_LINK);
  try {
    const bytes = await invoke<ArrayBuffer>('load_logo');
    if (bytes && bytes.byteLength > 0) {
      customUrl = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
    }
  } catch (error) {
    console.warn('No saved logo loaded:', error);
  }
  refresh();
  void applyAccent();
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
