// Zoomed-in city labels and weather badges (issue #20).
//
// Thousands of cities, but only what is on screen gets a mesh: a fixed pool of planes is
// handed to the cities that win the declutter pass, and a plane is redrawn only when it
// changes city. Everything lives in the globe's cities group, in its coordinates, so it
// turns and tilts with the globe.
import * as THREE from 'three';
import { cappedCityScale, cityFontPx } from './labelScale';
import {
  MAX_DETAIL_LABELS, MAX_WEATHER_BADGES, badgeTemperature, byCityPriority, cityKey, detailLabelScale, fits, weatherGlyph,
} from './cityDetailLogic';
import type { Box, WeatherGlyph } from './cityDetailLogic';
import type { CityEntry } from './globe';

/** World size of a label plane, and the pixels it is laid out in (as in Globe.createCityLabel). */
const PLANE_W = 0.25, PLANE_H = 0.0625, LAYOUT_W = 256, LAYOUT_H = 64;
const TEXTURE_SCALE = 2; // sharper than 1:1 when zoomed in on a high-DPI screen
/** The badge line sits this far under the name (layout px), and is this tall. */
const BADGE_DROP = 17, BADGE_FONT = 13, BADGE_H = 16;

export interface CityWeather { icon: string; tempF: number }

export interface PlacedCity {
  city: CityEntry;
  /** On the unit sphere, in the group's coordinates. */
  dir: THREE.Vector3;
  east: THREE.Vector3;
  north: THREE.Vector3;
  textWidth: number; // layout px
  scale: number;     // before the zoom factor
  cap: number;       // most that scale may be, given the country's label
}

class Plane {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  content = '';
  owner: PlacedCity | null = null;

  constructor(geometry: THREE.PlaneGeometry) {
    const canvas = document.createElement('canvas');
    canvas.width = LAYOUT_W * TEXTURE_SCALE;
    canvas.height = LAYOUT_H * TEXTURE_SCALE;
    this.ctx = canvas.getContext('2d')!;
    this.ctx.scale(TEXTURE_SCALE, TEXTURE_SCALE);
    this.texture = new THREE.CanvasTexture(canvas);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      map: this.texture, transparent: true, depthWrite: false,
    }));
    this.mesh.visible = false;
  }

  draw(content: string, paint: (ctx: CanvasRenderingContext2D) => void): void {
    if (content === this.content) return;
    this.content = content;
    this.ctx.clearRect(0, 0, LAYOUT_W, LAYOUT_H);
    paint(this.ctx);
    this.texture.needsUpdate = true;
  }

  /** Flush with the globe, north up, `drop` layout px south of the city. */
  place(p: PlacedCity, radius: number, scale: number, drop: number): void {
    this.owner = p;
    const m = this.mesh;
    m.quaternion.setFromRotationMatrix(basis.makeBasis(p.east, p.north, p.dir));
    m.position.copy(p.dir).multiplyScalar(radius).addScaledVector(p.north, -drop * (PLANE_H / LAYOUT_H) * scale);
    m.scale.setScalar(scale);
    m.visible = true;
  }

  hide(): void {
    this.mesh.visible = false;
    this.owner = null;
  }
}

const basis = new THREE.Matrix4();
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();

export class CityLayer {
  private readonly root = new THREE.Group();
  private readonly labels: Plane[] = [];
  private readonly badges: Plane[] = [];
  private readonly geometry = new THREE.PlaneGeometry(PLANE_W, PLANE_H);
  private readonly measure = document.createElement('canvas').getContext('2d')!;
  private extra: PlacedCity[] = [];
  private weather = new Map<string, CityWeather>();
  private weatherOn = false;
  private unit: 'F' | 'C' = 'F';
  private toClip = new THREE.Matrix4();
  private camLocal = new THREE.Vector3();
  private horizon = 1;
  private factor = 1;
  private distance = 3;
  /** Cities labelled in the last pass, best first. */
  visible: CityEntry[] = [];

  constructor(private group: THREE.Group, private radius: number) {
    this.group.add(this.root);
  }

  get loaded(): boolean { return this.extra.length > 0; }

  setExtraCities(cities: CityEntry[], countryScale: (iso2: string) => number | undefined): void {
    this.extra = [...cities].sort(byCityPriority).map(c => this.prepare(c, EXTRA_SCALE, countryScale(c.iso2)));
  }

  prepare(city: CityEntry, scale: number, countryScale: number | undefined): PlacedCity {
    const lat = city.lat * Math.PI / 180, phi = (90 - city.lat) * Math.PI / 180;
    const theta = (city.lon + 180) * Math.PI / 180;
    const dir = new THREE.Vector3(-Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
    const north = new THREE.Vector3(0, 1, 0).addScaledVector(dir, -Math.sin(lat)).normalize();
    this.measure.font = nameFont(city.capital);
    return {
      city, dir, north, east: new THREE.Vector3().crossVectors(north, dir), scale,
      cap: cappedCityScale(Infinity, city.capital, countryScale),
      textWidth: Math.min(this.measure.measureText(city.name).width, LAYOUT_W),
    };
  }

  setWeatherOptions(on: boolean, unit: 'F' | 'C'): void {
    this.weatherOn = on;
    this.unit = unit;
    if (!on) this.weather.clear();
  }

  setWeather(key: string, weather: CityWeather): void {
    if (this.weatherOn) this.weather.set(key, weather);
  }

  hide(): void {
    for (const p of [...this.labels, ...this.badges]) p.hide();
    this.visible = [];
  }

  /** Call before screenBox / update, once per pass. */
  beginPass(camera: THREE.PerspectiveCamera, zoomFactor: number): void {
    this.group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    this.toClip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(this.group.matrixWorld);
    this.camLocal.copy(camera.position);
    this.group.worldToLocal(this.camLocal);
    // A point on a unit sphere is in front of the horizon when dir·camera > 1; the margin
    // drops labels seen almost edge-on.
    this.distance = this.camLocal.length();
    this.horizon = 1 + 0.35 * (this.distance - 1);
    this.factor = zoomFactor;
  }

  labelScale(p: PlacedCity): number {
    return detailLabelScale(p.scale, p.cap, this.factor, this.distance);
  }

  /** Between passes: keep the labels' size in step with a moving camera. */
  rescale(distance: number, zoomFactor: number): void {
    this.distance = distance;
    this.factor = zoomFactor;
    for (const l of this.labels) if (l.owner) l.place(l.owner, this.radius, this.labelScale(l.owner), 0);
    for (const b of this.badges) if (b.owner) b.place(b.owner, this.radius, this.labelScale(b.owner), BADGE_DROP);
  }

  /** The label's box on screen in NDC (with its badge line, when weather is on), or null if out of view. */
  screenBox(p: PlacedCity): Box | null {
    if (p.dir.dot(this.camLocal) < this.horizon) return null;
    const c = v1.copy(p.dir).multiplyScalar(this.radius);
    const s = this.labelScale(p) * (PLANE_H / LAYOUT_H);
    const top = 9, bottom = this.weatherOn ? BADGE_DROP + BADGE_H / 2 : 9;
    c.addScaledVector(p.north, s * (top - bottom) / 2);
    const e = v2.copy(c).addScaledVector(p.east, s * (Math.max(p.textWidth, this.weatherOn ? 46 : 0) / 2 + 4)).applyMatrix4(this.toClip);
    const n = v3.copy(c).addScaledVector(p.north, s * (top + bottom) / 2).applyMatrix4(this.toClip);
    c.applyMatrix4(this.toClip);
    if (Math.abs(c.x) > 1 || Math.abs(c.y) > 1) return null;
    return {
      x: c.x, y: c.y,
      hw: Math.abs(e.x - c.x) + Math.abs(n.x - c.x),
      hh: Math.abs(e.y - c.y) + Math.abs(n.y - c.y),
    };
  }

  /**
   * Label the extra cities that fit around what is already placed, then add weather badges.
   * `base` are the always-loaded cities whose labels are showing.
   */
  update(placed: Box[], base: PlacedCity[]): void {
    const shown: PlacedCity[] = [];
    for (const p of this.extra) {
      if (shown.length >= MAX_DETAIL_LABELS) break;
      const box = this.screenBox(p);
      if (!box || !fits(box, placed)) continue;
      placed.push(box);
      shown.push(p);
    }
    this.assign(this.labels, shown, 0, p => ({ content: p.city.name, paint: ctx => paintName(ctx, p.city) }));

    const all = [...base, ...shown];
    this.visible = all.map(p => p.city);
    const badged = this.weatherOn
      ? all.slice(0, MAX_WEATHER_BADGES).filter(p => this.badge(p) !== null) : [];
    this.assign(this.badges, badged, BADGE_DROP, p => {
      const { glyph, temp } = this.badge(p)!;
      return { content: `${glyph} ${temp}`, paint: ctx => paintBadge(ctx, glyph, temp) };
    });
  }

  private badge(p: PlacedCity): { glyph: WeatherGlyph; temp: string } | null {
    const w = this.weather.get(cityKey(p.city));
    const glyph = w ? weatherGlyph(w.icon) : null;
    return w && glyph && Number.isFinite(w.tempF) ? { glyph, temp: badgeTemperature(w.tempF, this.unit) } : null;
  }

  /** Give each city a plane, keeping the one it had so nothing is redrawn needlessly. */
  private assign(
    pool: Plane[], cities: PlacedCity[], drop: number,
    content: (p: PlacedCity) => { content: string; paint: (ctx: CanvasRenderingContext2D) => void }
  ): void {
    const wanted = new Set(cities);
    const owned = new Map<PlacedCity, Plane>();
    const free: Plane[] = [];
    for (const plane of pool) {
      if (plane.owner && wanted.has(plane.owner)) owned.set(plane.owner, plane);
      else { plane.hide(); free.push(plane); }
    }
    for (const p of cities) {
      let plane = owned.get(p) ?? free.pop();
      if (!plane) {
        plane = new Plane(this.geometry);
        pool.push(plane);
        this.root.add(plane.mesh);
      }
      const { content: text, paint } = content(p);
      plane.draw(text, paint);
      plane.place(p, this.radius, this.labelScale(p), drop);
      const { name, lat, lon, iso2 } = p.city;
      plane.mesh.userData = { isCity: true, pooled: true, cityName: name, cityLat: lat, cityLon: lon, cityIso2: iso2 };
    }
  }
}

/** Scale of the extra cities' labels: about that of a mid-size city in the base set. */
const EXTRA_SCALE = 0.45;

const nameFont = (capital: boolean): string => `bold ${cityFontPx(capital)}px Arial, sans-serif`;

function paintName(ctx: CanvasRenderingContext2D, city: CityEntry): void {
  ctx.font = nameFont(city.capital);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillText(city.name, 129, 33, LAYOUT_W);
  ctx.fillStyle = 'rgba(255,215,0,0.75)';
  ctx.fillText(city.name, 128, 32, LAYOUT_W);
}

function paintBadge(ctx: CanvasRenderingContext2D, glyph: WeatherGlyph, temp: string): void {
  ctx.font = `bold ${BADGE_FONT}px Arial, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const icon = 14, gap = 3;
  const x = 128 - (icon + gap + ctx.measureText(temp).width) / 2;
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  ctx.fillText(temp, x + icon + gap + 1, 33);
  ctx.fillStyle = 'rgba(255,255,255,0.9)';
  ctx.fillText(temp, x + icon + gap, 32);
  ctx.save();
  ctx.translate(x, 32 - icon / 2);
  paintGlyph(ctx, glyph);
  ctx.restore();
}

/** Weather glyphs in a 14×14 box: drawn, so they look the same on every OS and need no files. */
function paintGlyph(ctx: CanvasRenderingContext2D, glyph: WeatherGlyph): void {
  const SUN = '#FFD54A', CLOUD = '#E3E8EE', WATER = '#6CB8FF';
  ctx.lineCap = 'round';
  const disc = (x: number, y: number, r: number, fill: string) => {
    ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  };
  const line = (x1: number, y1: number, x2: number, y2: number, colour: string, w = 1.4) => {
    ctx.strokeStyle = colour; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  };
  const cloud = (y: number) => {
    disc(4, y, 3, CLOUD); disc(8, y - 2, 3.8, CLOUD); disc(11, y + 0.3, 2.7, CLOUD);
    ctx.fillRect(4, y, 7, 3);
  };
  const sun = (x: number, y: number, r: number, ray: number) => {
    disc(x, y, r, SUN);
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
      line(x + c * (r + 1.3), y + s * (r + 1.3), x + c * ray, y + s * ray, SUN, 1.2);
    }
  };
  switch (glyph) {
    case 'sun': sun(7, 7, 3.2, 6.4); break;
    case 'moon':
      disc(7, 7, 5, '#DCE3F0');
      ctx.globalCompositeOperation = 'destination-out';
      disc(9.6, 5.4, 4.3, '#000');
      ctx.globalCompositeOperation = 'source-over';
      break;
    case 'partly': sun(9.5, 4.5, 2.6, 5); cloud(9.5); break;
    case 'cloud': cloud(8); break;
    case 'rain': cloud(6); for (const x of [4, 7.5, 11]) line(x, 10.6, x - 1, 13, WATER); break;
    case 'storm':
      cloud(6);
      ctx.fillStyle = SUN; ctx.beginPath();
      ctx.moveTo(8, 8); ctx.lineTo(5, 11.4); ctx.lineTo(7, 11.4); ctx.lineTo(6, 14); ctx.lineTo(9.6, 10.3); ctx.lineTo(7.6, 10.3);
      ctx.closePath(); ctx.fill();
      break;
    case 'snow': cloud(6); for (const [x, y] of [[4, 11], [7.5, 12.6], [11, 11]]) disc(x, y, 1.1, '#FFFFFF'); break;
    case 'mist': for (const y of [3.5, 7, 10.5]) line(2, y, 12, y, CLOUD, 1.6); break;
  }
}
