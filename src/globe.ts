import * as THREE from 'three';
import gsap from 'gsap';
import earcut from 'earcut';
import type { CountryMesh, CameraAnimationConfig } from './types';
import { subsolarPoint } from './sun.mjs';
import { cappedCityScale } from './labelScale';
import { DEFAULT_ROTATION_RAD_S } from './rotationSpeed';
import { dragRadPerPixel } from './dragLogic';
import { CityLayer } from './cityLayer';
import { stormColour, stormGlyphSize } from './stormLogic';
import type { Storm } from './stormLogic';
import type { CityWeather, PlacedCity } from './cityLayer';
import { byCityPriority, cityDetailActive, cityKey, detailMarkerScale, fits } from './cityDetailLogic';

interface GeoJSONFeature {
  type: string;
  properties: {
    NAME: string;
    ISO_A2: string;
    ISO_A2_EH?: string;
    POP_EST: number;
  };
  geometry: {
    type: string;
    coordinates: number[][][] | number[][][][];
  };
}

interface GeoJSONData {
  type: string;
  features: GeoJSONFeature[];
}

export interface CityEntry {
  name: string;
  lat: number;
  lon: number;
  capital: boolean;
  iso2: string;
  pop: number;
}

export class Globe {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private globe: THREE.Mesh;
  // Day/night terminator lighting (issue #4)
  private dayMaterial!: THREE.MeshPhongMaterial;   // existing fixed-lighting material
  private nightMaterial!: THREE.MeshBasicMaterial; // day/night terminator material
  private sunUniform = { value: new THREE.Vector3(1, 0, 0) };
  private twilightUniform = { value: 0.10 };       // soft terminator half-band (~5.7°)
  private nightAmbientUniform = { value: 0.14 };    // night-side brightness floor
  // Black borders lose contrast against the dimmed night terrain, so they fade
  // toward a light slate on the dark side. Zero while the terminator is off.
  private dayNightOnUniform = { value: 0.0 };
  private borderNightUniform = { value: new THREE.Color(0x7f93a8) };
  private borderMaterial!: THREE.LineBasicMaterial;
  private dayNightEnabled = false;
  private sunTimer: number | null = null;
  // Cloud overlay (issue #5). Exists only while a cloud image is loaded — never a blank sphere.
  private cloudMesh: THREE.Mesh | null = null;
  private cloudOpacityUniform = { value: 0.6 };
  private bordersGroup: THREE.Group;
  private animationId: number | null = null;
  private rotationSpeed: number = DEFAULT_ROTATION_RAD_S; // rad/s (issue #23)
  private rotationClock = new THREE.Clock();
  private globeRadius: number = 1;
  private countryMeshMap: Map<string, THREE.Mesh> = new Map();
  private countriesGroup: THREE.Group;
  private raycaster: THREE.Raycaster;
  private isAnimating: boolean = false;
  private isPaused: boolean = false;
  private countryCentroids: Map<string, { lat: number; lon: number }> = new Map();
  private countryBorderLines: Map<string, THREE.Line[]> = new Map();
  private pickMaterial: THREE.MeshBasicMaterial | null = null;
  // Idle frame cap (issue #34): while nobody is interacting and the camera is still, the
  // globe only drifts (~10 px/s at ×300), so 30 fps looks the same as 60 at half the cost.
  private static readonly IDLE_FRAME_MS = 1000 / 30;
  private static readonly ACTIVE_HOLD_MS = 1500;
  private lastRenderMs = 0;
  private lastActiveMs = 0;
  private lastCamPos = new THREE.Vector3();
  private lastCamQuat = new THREE.Quaternion();
  private mergedBorders: THREE.LineSegments | null = null;
  private countryLabels: Map<string, THREE.Mesh> = new Map();
  private countryNames: Map<string, string> = new Map();
  private labelsGroup: THREE.Group;
  private citiesGroup: THREE.Group;
  private lastClickedPosition: THREE.Vector3 | null = null;


  // Drag-to-spin state
  private _mouseIsDown: boolean = false;
  private _dragStartX: number = 0;
  private _dragStartY: number = 0;
  private _dragLastX: number = 0;
  private _dragLastY: number = 0;
  private _isDragging: boolean = false;
  private readonly MAX_TILT = Math.PI / 2;

  public onInteractionStart: (() => void) | null = null;
  public onInteractionEnd: (() => void) | null = null;
  private readonly DRAG_THRESHOLD = 8;

  // Zoom state
  private cameraDistance: number = 3;
  private readonly MIN_ZOOM = 1.1;
  private readonly MAX_ZOOM = 5;
  private readonly ZOOM_STEP = 0.03;   // ~3% distance change per wheel notch
  // City labels/icons grow as the camera pulls back, so distant cities stay
  // readable without crowding a zoomed-in view. Driven off the live camera
  // distance each frame so it tracks GSAP fly-tos, not just their end state.
  // Labels are scaled in proportion to camera distance, which keeps their
  // on-screen size roughly constant instead of shrinking to nothing when zoomed
  // out. LABEL_REF_DISTANCE is the default camera distance, so f == LABEL_APPARENT
  // there. Both country and city labels use the same factor, so their size
  // ordering is identical at every zoom level.
  private readonly LABEL_REF_DISTANCE = 3;
  private readonly LABEL_APPARENT = 1.25;
  private readonly LABEL_SCALE_MIN = 0.40;
  private readonly LABEL_SCALE_MAX = 2.20;
  private zoomScaledCountry: Array<{ mesh: THREE.Mesh; base: number }> = [];
  private lastScaleDistance = -1;
  // Country label scale per ISO2, so a city label can be capped below its own
  // country's label (Singapore's city label must not dwarf "Singapore").
  private countryLabelScales: Map<string, number> = new Map();
  // City labels ranked for the screen-space declutter pass.
  private cityLabelMeshes: Array<{ mesh: THREE.Mesh; priority: number }> = [];
  // Zoomed-in city detail (issue #20)
  private cityLayer: CityLayer;
  // Tropical storm markers (issue #32), children of the globe so they turn with it
  private stormsGroup = new THREE.Group();
  private baseCities: Array<{ mesh: THREE.Mesh; marker: THREE.Mesh; base: number; placed: PlacedCity }> = [];
  private cityDetail = false;
  private visibleCityKeys = '';
  /** The camera crossed the detail threshold inwards and the extra cities aren't loaded yet. */
  public onCityDetailNeeded: (() => void) | null = null;
  /** The set of labelled cities changed (best first; empty when zoomed out). Fires often: debounce. */
  public onVisibleCitiesChanged: ((cities: CityEntry[]) => void) | null = null;
  private lastDeclutterMs = 0;
  // Normalized geographic extent per country (0 = tiny, 1 = continental) — used for zoom-to distance
  private countryNormalizedExtents: Map<string, number> = new Map();

  constructor(container: HTMLElement) {
    // Create scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    // Create camera
    this.camera = new THREE.PerspectiveCamera(
      45,
      window.innerWidth / window.innerHeight,
      0.02, // fully zoomed in, labels are 0.085 away
      1000
    );
    this.camera.position.z = 3;

    // Create renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(this.renderer.domElement);

    // Create borders group (will hold all country borders)
    this.bordersGroup = new THREE.Group();
    this.scene.add(this.bordersGroup);

    // Initialize countries group for interaction
    this.countriesGroup = new THREE.Group();
    this.scene.add(this.countriesGroup);

    // Initialize labels group for country name labels
    this.labelsGroup = new THREE.Group();
    this.scene.add(this.labelsGroup);

    // Initialize cities group for city markers and labels
    this.citiesGroup = new THREE.Group();
    this.scene.add(this.citiesGroup);
    this.cityLayer = new CityLayer(this.citiesGroup, this.globeRadius + 0.015);

    // Initialize raycaster for click detection
    this.raycaster = new THREE.Raycaster();

    // Create globe
    this.globe = this.createGlobe();
    this.scene.add(this.globe);

    // Add lighting
    this.setupLighting();

    // Handle window resize
    window.addEventListener('resize', this.onWindowResize.bind(this));

    // Drag-to-spin listeners
    this.renderer.domElement.addEventListener('mousedown', this.onMouseDown.bind(this));
    window.addEventListener('mousemove', this.onMouseMove.bind(this));
    window.addEventListener('mouseup', this.onMouseUp.bind(this));
    this.renderer.domElement.addEventListener('touchstart', this.onTouchStart.bind(this), { passive: true });
    window.addEventListener('touchmove', this.onTouchMove.bind(this), { passive: true });
    window.addEventListener('touchend', this.onTouchEnd.bind(this));

    // Zoom listener
    this.renderer.domElement.addEventListener('wheel', this.onWheel.bind(this), { passive: false });
    // Any input lifts the idle frame cap for ACTIVE_HOLD_MS.
    const markActive = () => { this.lastActiveMs = performance.now(); };
    for (const ev of ['mousedown', 'wheel', 'touchstart', 'touchmove', 'keydown'] as const) {
      window.addEventListener(ev, markActive, { passive: true });
    }
    window.addEventListener('mousemove', (e) => { if (e.buttons) markActive(); }, { passive: true });

    // Pause rendering when window/tab is hidden (saves CPU)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (this.animationId !== null) {
          cancelAnimationFrame(this.animationId);
          this.animationId = null;
        }
      } else {
        if (this.animationId === null) {
          this.animate();
        }
        // Correct the terminator instantly on wake/un-hide (machine sleep, tab
        // re-show) so lighting never lingers at the pre-sleep sun position.
        if (this.dayNightEnabled) {
          this.updateSunUniform();
        }
      }
    });

    // Also refresh on window focus (screensaver un-hide / interaction) for
    // instant correction without waiting for the 60s tick.
    window.addEventListener('focus', () => {
      if (this.dayNightEnabled) this.updateSunUniform();
    });

    // Start animation
    this.animate();
  }

  private createGlobe(): THREE.Mesh {
    // Create sphere geometry with high detail for texture
    const geometry = new THREE.SphereGeometry(this.globeRadius, 128, 128);

    // Load Earth texture
    const textureLoader = new THREE.TextureLoader();
    const earthTexture = textureLoader.load('/world-texture.jpg');

    // Create material with Earth texture (fixed-lighting "day" material)
    const material = new THREE.MeshPhongMaterial({
      map: earthTexture,
      shininess: 15,
      specular: 0x222222,
    });

    // Build the day/night terminator material from the same texture. It is a
    // MeshBasicMaterial (unlit — scene lights are irrelevant while it is active)
    // with a single multiply injected via onBeforeCompile: the object-space
    // surface normal is compared against the object-space sun direction, which
    // makes the lit hemisphere invariant to the cosmetic rotation.y spin/drag.
    const nightMat = new THREE.MeshBasicMaterial({ map: earthTexture });
    nightMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDirLocal  = this.sunUniform;
      shader.uniforms.uTwilight     = this.twilightUniform;
      shader.uniforms.uNightAmbient = this.nightAmbientUniform;

      // pass the object-space normal to the fragment shader
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObjNormal;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjNormal = normal;');

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',
          '#include <common>\nvarying vec3 vObjNormal;\n' +
          'uniform vec3 uSunDirLocal;\nuniform float uTwilight;\nuniform float uNightAmbient;')
        // multiply the final colour by the day/night factor, after the map is applied
        .replace('#include <dithering_fragment>',
          'float sunDot = dot(normalize(vObjNormal), normalize(uSunDirLocal));\n' +
          'float dayFactor = smoothstep(-uTwilight, uTwilight, sunDot);\n' +
          'gl_FragColor.rgb *= mix(uNightAmbient, 1.0, dayFactor);\n' +
          '#include <dithering_fragment>');
    };

    this.dayMaterial = material;
    this.nightMaterial = nightMat;

    return new THREE.Mesh(geometry, material);
  }

  // Convert lat/lon to 3D coordinates on sphere
  private latLonToVector3(lat: number, lon: number, radius: number): THREE.Vector3 {
    const phi = (90 - lat) * (Math.PI / 180);
    const theta = (lon + 180) * (Math.PI / 180);

    const x = -radius * Math.sin(phi) * Math.cos(theta);
    const y = radius * Math.cos(phi);
    const z = radius * Math.sin(phi) * Math.sin(theta);

    return new THREE.Vector3(x, y, z);
  }

  // Create a text label mesh for a country (surface-oriented, not billboard)
  // Shared by the Polygon and MultiPolygon branches of loadCountryBorders — the
  // only difference between them is which ring is representative of the country.
  private addCountryLabel(iso2: string, name: string | undefined, ring: number[][]): void {
    const centroid = this.calculateCentroid(ring);
    this.countryCentroids.set(iso2, centroid);

    const normalizedExtent = this.computeNormalizedExtent(ring);
    this.countryNormalizedExtents.set(iso2, normalizedExtent);

    const countryName = name || iso2;
    this.countryNames.set(iso2, countryName);

    const label = this.createCountryLabel(countryName);
    const geoScale = this.geographicLabelScale(normalizedExtent);
    label.scale.set(geoScale, geoScale, geoScale);
    // Natural Earth folds minor territories into their parent's ISO2 (Ashmore and
    // Cartier Is. -> AU), so keep the largest landmass's scale: otherwise a speck
    // of an island would clobber Australia's and shrink every Australian city label.
    const previous = this.countryLabelScales.get(iso2) ?? 0;
    if (geoScale > previous) this.countryLabelScales.set(iso2, geoScale);
    this.zoomScaledCountry.push({ mesh: label, base: geoScale });

    const labelPos = this.latLonToVector3(centroid.lat, centroid.lon, this.globeRadius + 0.015);
    label.position.copy(labelPos);
    // Orient flush with globe surface: -Z faces origin, text reads north-up
    const northTarget = this.latLonToVector3(centroid.lat + 0.5, centroid.lon, this.globeRadius);
    label.up.copy(northTarget.clone().sub(labelPos).normalize());
    label.lookAt(new THREE.Vector3(0, 0, 0));
    label.rotateY(Math.PI);
    this.labelsGroup.add(label);
    this.countryLabels.set(iso2, label);
  }

  private createCountryLabel(name: string): THREE.Mesh {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    canvas.width = 256;
    canvas.height = 64;

    // Clear canvas (transparent background)
    context.clearRect(0, 0, canvas.width, canvas.height);

    // Draw text with slight shadow for readability
    context.font = '20px Arial, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    // Subtle text shadow
    context.fillStyle = 'rgba(0, 0, 0, 0.5)';
    context.fillText(name, canvas.width / 2 + 1, canvas.height / 2 + 1);

    // Main text - semi-transparent white
    context.fillStyle = 'rgba(255, 255, 255, 0.6)';
    context.fillText(name, canvas.width / 2, canvas.height / 2);

    // Create texture and plane mesh
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    const geometry = new THREE.PlaneGeometry(0.25, 0.0625);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.visible = true;
    return mesh;
  }

  // Calculate centroid (average lat/lon) of a polygon ring
  private calculateCentroid(ring: number[][]): { lat: number; lon: number } {
    let sumLon = 0;
    let sumLat = 0;
    for (const coord of ring) {
      sumLon += coord[0];
      sumLat += coord[1];
    }
    return {
      lon: sumLon / ring.length,
      lat: sumLat / ring.length
    };
  }

  // Subdivide a polygon edge if it's too long (helps with sphere projection)
  private subdivideEdge(coord1: number[], coord2: number[], maxSegmentDegrees: number = 5): number[][] {
    const lon1 = coord1[0], lat1 = coord1[1];
    const lon2 = coord2[0], lat2 = coord2[1];

    const lonDiff = Math.abs(lon2 - lon1);
    const latDiff = Math.abs(lat2 - lat1);
    const maxDiff = Math.max(lonDiff, latDiff);

    if (maxDiff <= maxSegmentDegrees) {
      return [coord2]; // Edge is short enough, no subdivision needed
    }

    // Calculate number of segments needed
    const numSegments = Math.ceil(maxDiff / maxSegmentDegrees);
    const result: number[][] = [];

    for (let i = 1; i <= numSegments; i++) {
      const t = i / numSegments;
      const lon = lon1 + (lon2 - lon1) * t;
      const lat = lat1 + (lat2 - lat1) * t;
      result.push([lon, lat]);
    }

    return result;
  }

  // Subdivide a polygon ring to add more vertices (prevents gaps on sphere)
  private subdivideRing(ring: number[][]): number[][] {
    const subdivided: number[][] = [];

    for (let i = 0; i < ring.length - 1; i++) {
      subdivided.push(ring[i]);
      const intermediatePoints = this.subdivideEdge(ring[i], ring[i + 1]);
      subdivided.push(...intermediatePoints.slice(0, -1)); // Don't duplicate the end point
    }

    // Handle the closing edge (last point to first point)
    if (ring.length > 0) {
      const intermediatePoints = this.subdivideEdge(ring[ring.length - 1], ring[0]);
      subdivided.push(...intermediatePoints);
    }

    return subdivided;
  }

  // Create filled land mesh from polygon rings (first ring is outer, rest are holes)
  private createLandFill(rings: number[][][]): THREE.Mesh | null {
    if (rings.length === 0 || rings[0].length < 3) return null;

    try {
      // Subdivide the outer ring to add more vertices
      const subdividedRing = this.subdivideRing(rings[0]);

      // Flatten all coordinates for earcut (in 2D: lon, lat)
      const flatCoords: number[] = [];

      for (const coord of subdividedRing) {
        flatCoords.push(coord[0], coord[1]); // lon, lat
      }

      // Triangulate the 2D polygon using earcut
      const triangleIndices = earcut(flatCoords, undefined, 2);

      if (triangleIndices.length === 0) {
        return null;
      }

      // Convert 2D coordinates to 3D sphere points
      const vertices: number[] = [];
      for (let i = 0; i < flatCoords.length; i += 2) {
        const lon = flatCoords[i];
        const lat = flatCoords[i + 1];
        const point = this.latLonToVector3(lat, lon, this.globeRadius + 0.002);
        vertices.push(point.x, point.y, point.z);
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geometry.setIndex(Array.from(triangleIndices));
      geometry.computeVertexNormals();

      const material = new THREE.MeshPhongMaterial({
        color: 0x2d5016,      // Dark green terrain
        emissive: 0x1a3010,   // Slight green glow
        side: THREE.DoubleSide,
        flatShading: false,
      });

      return new THREE.Mesh(geometry, material);
    } catch (error) {
      console.error('Error creating land fill:', error);
      return null;
    }
  }

  // Create line geometry from coordinate array
  private createBorderLine(coordinates: number[][]): THREE.Line {
    const points: THREE.Vector3[] = [];

    // Convert each [lon, lat] pair to 3D coordinates
    for (const coord of coordinates) {
      const [lon, lat] = coord;
      const point = this.latLonToVector3(lat, lon, this.globeRadius + 0.005); // More elevation above globe
      points.push(point);
    }

    const geometry = new THREE.BufferGeometry().setFromPoints(points);

    return new THREE.Line(geometry, this.getBorderMaterial());
  }

  /**
   * The click-detection meshes are never drawn: `visible: false` keeps them out of the
   * render (and their geometry off the GPU), while Raycaster still intersects them —
   * it ignores material visibility. They used to be opacity-0 transparent double-sided
   * Phong meshes: 1,620 of them drawn twice a frame for nothing (issue #34 — that was
   * most of the idle CPU/GPU cost). DoubleSide still matters: it is what raycasting tests.
   */
  private getPickMaterial(): THREE.MeshBasicMaterial {
    this.pickMaterial ??= new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
    return this.pickMaterial;
  }

  /**
   * Merge every border ring into one LineSegments, so borders cost one draw call instead
   * of ~1,600 (issue #34). The per-country Line objects stay (hidden) for highlightCountry,
   * which shows just that country's lines in red on top of the merged ones.
   */
  private buildMergedBorders(): void {
    let segCount = 0;
    for (const lines of this.countryBorderLines.values()) {
      for (const line of lines) segCount += Math.max(0, line.geometry.attributes.position.count - 1);
    }
    const out = new Float32Array(segCount * 6);
    let o = 0;
    for (const lines of this.countryBorderLines.values()) {
      for (const line of lines) {
        const a = line.geometry.attributes.position.array as ArrayLike<number>;
        const n = line.geometry.attributes.position.count;
        for (let i = 0; i < n - 1; i++) {
          for (let k = 0; k < 6; k++) out[o++] = a[i * 3 + k];
        }
        line.visible = false;
      }
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(out, 3));
    this.mergedBorders = new THREE.LineSegments(geom, this.getBorderMaterial());
    this.bordersGroup.add(this.mergedBorders);
  }

  // One shared material for every border line. highlightCountry swaps the
  // material reference and clearHighlight restores it, so sharing is safe.
  private getBorderMaterial(): THREE.LineBasicMaterial {
    if (this.borderMaterial) return this.borderMaterial;

    const material = new THREE.LineBasicMaterial({
      color: 0x000000,  // Black
      linewidth: 1,     // Windows always draws 1px; Linux honours larger values (issue #58)
      opacity: 1.0,     // Fully opaque
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    // Border vertices sit on the unrotated sphere, so normalize(position) is the
    // object-space surface normal — the same terminator factor as the globe.
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDirLocal = this.sunUniform;
      shader.uniforms.uTwilight    = this.twilightUniform;
      shader.uniforms.uDayNightOn  = this.dayNightOnUniform;
      shader.uniforms.uBorderNight = this.borderNightUniform;

      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vObjPos;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObjPos = position;');

      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>',
          '#include <common>\nvarying vec3 vObjPos;\n' +
          'uniform vec3 uSunDirLocal;\nuniform float uTwilight;\n' +
          'uniform float uDayNightOn;\nuniform vec3 uBorderNight;')
        .replace('#include <dithering_fragment>',
          'float sunDot = dot(normalize(vObjPos), normalize(uSunDirLocal));\n' +
          'float dayFactor = smoothstep(-uTwilight, uTwilight, sunDot);\n' +
          'gl_FragColor.rgb = mix(gl_FragColor.rgb, uBorderNight, (1.0 - dayFactor) * uDayNightOn);\n' +
          '#include <dithering_fragment>');
    };

    this.borderMaterial = material;
    return material;
  }

  // Create filled mesh for country (for raycasting)
  private createCountryMesh(rings: number[][][], iso2: string): THREE.Mesh | null {
    if (rings.length === 0 || rings[0].length < 3) return null;

    try {
      const subdividedRing = this.subdivideRing(rings[0]);

      // Flatten coordinates for earcut
      const flatCoords: number[] = [];
      for (const coord of subdividedRing) {
        flatCoords.push(coord[0], coord[1]);
      }

      // Triangulate
      const triangleIndices = earcut(flatCoords, undefined, 2);
      if (triangleIndices.length === 0) return null;

      // Convert to 3D vertices
      const vertices: number[] = [];
      for (let i = 0; i < flatCoords.length; i += 2) {
        const lon = flatCoords[i];
        const lat = flatCoords[i + 1];
        const point = this.latLonToVector3(lat, lon, this.globeRadius + 0.003);
        vertices.push(point.x, point.y, point.z);
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
      geometry.setIndex(Array.from(triangleIndices));
      geometry.computeVertexNormals();

      const mesh = new THREE.Mesh(geometry, this.getPickMaterial());
      mesh.userData.iso2 = iso2;  // CRITICAL: Store ISO2 for identification

      return mesh;
    } catch (error) {
      console.error(`Error creating mesh for ${iso2}:`, error);
      return null;
    }
  }

  // Load and render country borders from GeoJSON
  public async loadCountryBorders(geojsonData: GeoJSONData): Promise<void> {
    console.log(`Loading ${geojsonData.features.length} countries...`);

    let bordersAdded = 0;
    let meshesAdded = 0;

    for (const feature of geojsonData.features) {
      const { geometry } = feature;
      // Natural Earth stores a non-ISO code for some features: "-99" (France,
      // Norway, Kosovo) and "CN-TW" (Taiwan). ISO_A2_EH carries the real code.
      // Matching on the shape rather than on "-99" catches Taiwan too, without
      // which cities.json's "TW" never resolves to Taiwan's country label.
      const rawIso = feature.properties.ISO_A2;
      const properties = {
        ...feature.properties,
        ISO_A2: /^[A-Z]{2}$/.test(rawIso) ? rawIso : (feature.properties.ISO_A2_EH ?? rawIso),
      };

      if (geometry.type === 'Polygon') {
        // Simple polygon - array of rings
        const coords = geometry.coordinates as number[][][];
        const countryLines: THREE.Line[] = [];

        // Create border lines (existing - keep this)
        for (const ring of coords) {
          const line = this.createBorderLine(ring);
          this.bordersGroup.add(line);
          countryLines.push(line);
          bordersAdded++;
        }

        // Store border lines for this country
        this.countryBorderLines.set(properties.ISO_A2, countryLines);

        // NEW: Create filled mesh for raycasting
        const mesh = this.createCountryMesh(coords, properties.ISO_A2);
        if (mesh) {
          this.countriesGroup.add(mesh);
          this.countryMeshMap.set(properties.ISO_A2, mesh);
          meshesAdded++;
        }

        // Store centroid for camera animation
        if (coords.length > 0 && coords[0].length > 0) {
          this.addCountryLabel(properties.ISO_A2, properties.NAME, coords[0]);
        }
      } else if (geometry.type === 'MultiPolygon') {
        // Multiple polygons - array of polygons, each containing rings
        const coords = geometry.coordinates as number[][][][];
        const countryLines: THREE.Line[] = [];

        // Create border lines (existing - keep this)
        for (const polygon of coords) {
          for (const ring of polygon) {
            const line = this.createBorderLine(ring);
            this.bordersGroup.add(line);
            countryLines.push(line);
            bordersAdded++;
          }
        }

        // Store border lines for this country
        this.countryBorderLines.set(properties.ISO_A2, countryLines);

        // Create filled mesh for ALL polygons (fixes archipelago click detection)
        if (coords.length > 0) {
          // Find largest polygon by outer ring coordinate count (for centroid/label)
          let largestIdx = 0;
          let largestSize = 0;
          for (let i = 0; i < coords.length; i++) {
            if (coords[i].length > 0 && coords[i][0].length > largestSize) {
              largestSize = coords[i][0].length;
              largestIdx = i;
            }
          }

          // Create a raycasting mesh for every polygon in the MultiPolygon
          let representativeMesh: THREE.Mesh | null = null;
          for (let i = 0; i < coords.length; i++) {
            if (coords[i].length === 0) continue;
            const mesh = this.createCountryMesh(coords[i], properties.ISO_A2);
            if (mesh) {
              this.countriesGroup.add(mesh);
              meshesAdded++;
              if (i === largestIdx) representativeMesh = mesh;
            }
          }
          // Store only one entry in the map (largest polygon) to keep getCountryCodes() duplicate-free
          if (representativeMesh) {
            this.countryMeshMap.set(properties.ISO_A2, representativeMesh);
          }

          // Use largest polygon's centroid for camera animation and label
          this.addCountryLabel(properties.ISO_A2, properties.NAME, coords[largestIdx][0]);
        }
      }
    }

    this.buildMergedBorders();
    console.log(`Added ${bordersAdded} border lines for ${geojsonData.features.length} countries`);
    console.log(`Created ${this.countryLabels.size} country labels`);
    console.log(`Added ${meshesAdded} country meshes to mesh map`);
  }

  private setupLighting(): void {
    // Ambient light
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    this.scene.add(ambientLight);

    // Directional light (sun)
    const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
    directionalLight.position.set(5, 3, 5);
    this.scene.add(directionalLight);
  }

  // Object-space sun direction for the current wall-clock instant.
  // latLonToVector3 returns coords on the UNROTATED sphere, so comparing this
  // against the object-space normal in the shader is invariant to rotation.y/x.
  private computeSunDirLocal(): THREE.Vector3 {
    const { lat, lon } = subsolarPoint(new Date());
    return this.latLonToVector3(lat, lon, 1).normalize();
  }

  private updateSunUniform(): void {
    this.sunUniform.value.copy(this.computeSunDirLocal());
  }

  // Enable/disable the day/night terminator live (no restart).
  public setDayNightLighting(enabled: boolean): void {
    this.dayNightEnabled = enabled;
    this.globe.material = enabled ? this.nightMaterial : this.dayMaterial;
    this.dayNightOnUniform.value = enabled ? 1.0 : 0.0;
    if (enabled) {
      this.updateSunUniform();                 // immediate, no wait for first tick
      if (this.sunTimer === null) {
        // Subsolar point moves 0.25°/60s, far under the twilight band — 60s is
        // imperceptibly smooth and effectively free. Never recompute per frame.
        this.sunTimer = window.setInterval(() => this.updateSunUniform(), 60_000);
      }
    } else if (this.sunTimer !== null) {
      clearInterval(this.sunTimer);
      this.sunTimer = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Cloud overlay (issue #5): a whole-world Web Mercator image (OWM clouds_new, z=2,
  // stitched by the backend) on a slightly larger sphere, reprojected per fragment.
  // It is a child of the globe mesh, so spin, drag and the close-time azimuth rebase
  // all carry it along. It is not in countriesGroup, so raycasting never sees it.
  // ---------------------------------------------------------------------------

  /** Show `image` as the cloud layer, or remove the layer entirely with null. */
  public setCloudImage(image: ImageBitmap | null): void {
    if (!image) {
      if (this.cloudMesh) {
        this.globe.remove(this.cloudMesh);
        this.cloudMesh.geometry.dispose();
        const mat = this.cloudMesh.material as THREE.ShaderMaterial;
        this.disposeCloudTexture(mat.uniforms.uCloudTex.value);
        mat.dispose();
        this.cloudMesh = null;
      }
      return;
    }

    const texture = new THREE.Texture(image);
    texture.flipY = false;                 // row 0 of the PNG (north) at v = 0, as mercatorV() assumes
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;

    if (this.cloudMesh) {
      const uniforms = (this.cloudMesh.material as THREE.ShaderMaterial).uniforms;
      this.disposeCloudTexture(uniforms.uCloudTex.value);
      uniforms.uCloudTex.value = texture;
      return;
    }

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uCloudTex: { value: texture },
        uOpacity: this.cloudOpacityUniform,
        uSunDirLocal: this.sunUniform,
        uTwilight: this.twilightUniform,
        uNightAmbient: this.nightAmbientUniform,
        uDayNightOn: this.dayNightOnUniform,
      },
      vertexShader: /* glsl */ `
        varying vec3 vObjPos;
        varying vec2 vUv;
        void main() {
          vObjPos = position;
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      // Keep the Mercator line in sync with mercatorV() in cloudLogic.ts (tests/clouds.test.mjs checks).
      fragmentShader: /* glsl */ `
        #define PI 3.141592653589793
        uniform sampler2D uCloudTex;
        uniform float uOpacity;
        uniform vec3 uSunDirLocal;
        uniform float uTwilight;
        uniform float uNightAmbient;
        uniform float uDayNightOn;
        varying vec3 vObjPos;
        varying vec2 vUv;
        void main() {
          vec3 n = normalize(vObjPos);
          float lat = asin(clamp(n.y, -1.0, 1.0));
          // No Mercator data beyond ±85.05°: clear sky, not a stretched smear.
          if (abs(degrees(lat)) > 85.05) discard;
          float vmer = 0.5 - log(tan(PI / 4.0 + lat / 2.0)) / (2.0 * PI);
          vec4 cloud = texture2D(uCloudTex, vec2(vUv.x, vmer));
          // Same terminator as the globe, so clouds don't glow on the night side.
          float dayFactor = smoothstep(-uTwilight, uTwilight, dot(n, normalize(uSunDirLocal)));
          float shade = mix(1.0, mix(uNightAmbient, 1.0, dayFactor), uDayNightOn);
          gl_FragColor = vec4(cloud.rgb * shade, cloud.a * uOpacity);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      depthTest: true,
    });

    // 1.012 sits above the border lines (1.005) so they never z-fight, and below the
    // labels / city markers (1.015). renderOrder -1 draws it before the other
    // transparent objects (labels), so they are composited on top of the clouds.
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(this.globeRadius * 1.012, 128, 64), material);
    mesh.renderOrder = -1;
    mesh.visible = this.cloudOpacityUniform.value > 0;
    mesh.name = 'cloudMesh';
    this.cloudMesh = mesh;
    this.globe.add(mesh);
  }

  private disposeCloudTexture(texture: THREE.Texture | null): void {
    if (!texture) return;
    texture.dispose();
    (texture.image as ImageBitmap | undefined)?.close?.(); // free the decoded 1024² bitmap now
  }

  /** Cloud layer opacity, 0–1 (multiplies the tiles' own alpha). 0 hides the mesh. */
  public setCloudOpacity(opacity: number): void {
    this.cloudOpacityUniform.value = Math.max(0, Math.min(1, opacity));
    if (this.cloudMesh) this.cloudMesh.visible = this.cloudOpacityUniform.value > 0;
  }

  public hasCloudLayer(): boolean {
    return this.cloudMesh !== null;
  }

  private onWindowResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private animate = (): void => {
    this.animationId = requestAnimationFrame(this.animate);

    // Time-based, so the speed doesn't depend on refresh rate (issue #23). Read the
    // delta every frame, and cap it so a hidden/throttled tab doesn't jump on return.
    const dt = Math.min(this.rotationClock.getDelta(), 0.1);

    // Rotate globe only if not paused, not animating camera, and user not dragging
    if (!this.isPaused && !this.isAnimating && !this._mouseIsDown) {
      const step = this.rotationSpeed * dt;
      this.globe.rotation.y += step;
      this.bordersGroup.rotation.y += step;
      this.countriesGroup.rotation.y += step;
      this.labelsGroup.rotation.y += step;
      this.citiesGroup.rotation.y += step;
    }

    // Read the camera's real distance rather than this.cameraDistance, which is
    // set up-front by animateCameraToCountry and would make labels pop.
    const dist = this.camera.position.length();
    if (Math.abs(dist - this.lastScaleDistance) > 0.001) {
      this.applyZoomScaling(dist);
      this.lastScaleDistance = dist;
    }

    // Labels drift as the globe spins, so re-run the declutter pass periodically
    // rather than per frame — 8Hz is imperceptible and keeps the cost off the
    // frame budget.
    const nowMs = performance.now();
    if (nowMs - this.lastDeclutterMs > 125) {
      this.declutterLabels();
      this.lastDeclutterMs = nowMs;
    }

    // Full rate while interacting, flying or zooming (camera moved); 30 fps when idle.
    if (!this.camera.position.equals(this.lastCamPos) || !this.camera.quaternion.equals(this.lastCamQuat)) {
      this.lastCamPos.copy(this.camera.position);
      this.lastCamQuat.copy(this.camera.quaternion);
      this.lastActiveMs = nowMs;
    }
    const active = this._mouseIsDown || this.isAnimating || nowMs - this.lastActiveMs < Globe.ACTIVE_HOLD_MS;
    // -2 ms of slack so a 60 Hz display renders every second frame, not every third.
    if (!active && nowMs - this.lastRenderMs < Globe.IDLE_FRAME_MS - 2) return;
    this.lastRenderMs = nowMs;

    this.renderer.render(this.scene, this.camera);
  };

  /** Speed in radians per second (not per frame). */
  public setRotationSpeed(radPerSec: number): void {
    this.rotationSpeed = Number.isFinite(radPerSec) && radPerSec >= 0 ? radPerSec : DEFAULT_ROTATION_RAD_S;
  }

  private onMouseDown(e: MouseEvent): void {
    this._mouseIsDown = true;
    this._isDragging = false;
    this._dragStartX = e.clientX;
    this._dragStartY = e.clientY;
    this._dragLastX = e.clientX;
    this._dragLastY = e.clientY;
    this.onInteractionStart?.();
  }

  /**
   * Shared by mouse and touch drags: once the pointer has moved past DRAG_THRESHOLD,
   * rotate every globe layer by the movement since the last event (tilt clamped).
   */
  private applyDragTo(x: number, y: number): void {
    const dx = x - this._dragLastX;
    const dy = y - this._dragLastY;
    const totalMoved = Math.abs(x - this._dragStartX) + Math.abs(y - this._dragStartY);
    if (totalMoved > this.DRAG_THRESHOLD) {
      this._isDragging = true;
    }
    if (this._isDragging) {
      // Slower the closer the camera is (issue #66)
      const radPerPixel = dragRadPerPixel(this.camera.position.length(), this.camera.fov, window.innerHeight);
      const deltaX = dx * radPerPixel;
      const deltaY = dy * radPerPixel;
      const newTilt = Math.max(-this.MAX_TILT, Math.min(this.MAX_TILT, this.globe.rotation.x + deltaY));
      for (const obj of [this.globe, this.bordersGroup, this.countriesGroup, this.labelsGroup, this.citiesGroup]) {
        obj.rotation.y += deltaX;
        obj.rotation.x = newTilt;
      }
    }
    this._dragLastX = x;
    this._dragLastY = y;
  }

  private onMouseMove(e: MouseEvent): void {
    if (!this._mouseIsDown || this.isAnimating) return;
    this.applyDragTo(e.clientX, e.clientY);
  }

  private onMouseUp(): void {
    if (this._isDragging) {
      this.isPaused = true;  // keep globe still after a drag; idle timer will resume it
    }
    this._mouseIsDown = false;
    this.onInteractionEnd?.();
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    // Exponential, so each notch changes distance by a fixed proportion, scaled by
    // the wheel delta so trackpads (many small deltas) and mice (one large delta)
    // feel alike. Clamped so a flung trackpad cannot cross the whole zoom range.
    const notches = Math.min(Math.abs(e.deltaY) / 100, 2);
    const zoomFactor = Math.exp(Math.sign(e.deltaY) * this.ZOOM_STEP * notches);
    this.cameraDistance = Math.min(this.MAX_ZOOM, Math.max(this.MIN_ZOOM, this.cameraDistance * zoomFactor));
    const dir = this.camera.position.clone().normalize();
    this.camera.position.copy(dir.multiplyScalar(this.cameraDistance));
  }

  private onTouchStart(e: TouchEvent): void {
    if (e.touches.length !== 1) return;
    this._mouseIsDown = true;
    this._isDragging = false;
    this._dragStartX = e.touches[0].clientX;
    this._dragStartY = e.touches[0].clientY;
    this._dragLastX = e.touches[0].clientX;
    this._dragLastY = e.touches[0].clientY;
    this.onInteractionStart?.();
  }

  private onTouchMove(e: TouchEvent): void {
    if (e.touches.length !== 1 || !this._mouseIsDown || this.isAnimating) return;
    this.applyDragTo(e.touches[0].clientX, e.touches[0].clientY);
  }

  private onTouchEnd(): void {
    if (this._isDragging) {
      this.isPaused = true;
    }
    this._mouseIsDown = false;
    this.onInteractionEnd?.();
  }

  public dispose(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
    }
    if (this.sunTimer !== null) {
      clearInterval(this.sunTimer);
      this.sunTimer = null;
    }
    window.removeEventListener('resize', this.onWindowResize.bind(this));
    window.removeEventListener('mousemove', this.onMouseMove.bind(this));
    window.removeEventListener('mouseup', this.onMouseUp.bind(this));
    window.removeEventListener('touchmove', this.onTouchMove.bind(this));
    window.removeEventListener('touchend', this.onTouchEnd.bind(this));
    this.setCloudImage(null);
    this.renderer.dispose();
    this.globe.geometry.dispose();
    if (this.globe.material instanceof THREE.Material) {
      this.globe.material.dispose();
    }
  }

  public getCountryAtPoint(x: number, y: number): string | null {
    // Don't allow clicks during animation
    if (this.isAnimating) {
      console.log('Ignoring click during animation');
      return null;
    }

    // If user was dragging, treat as drag-end not a click
    if (this._isDragging) {
      this._isDragging = false;
      return null;
    }

    // Convert screen coordinates to normalized device coordinates (-1 to +1)
    const mouse = new THREE.Vector2();
    mouse.x = (x / window.innerWidth) * 2 - 1;
    mouse.y = -(y / window.innerHeight) * 2 + 1;

    // Update raycaster
    this.raycaster.setFromCamera(mouse, this.camera);

    // Check intersections with country meshes (recursive to handle group hierarchy)
    const intersects = this.raycaster.intersectObjects(this.countriesGroup.children, true);

    if (intersects.length > 0) {
      // Accept the closest hit on the camera-facing hemisphere with a valid ISO code.
      // Natural Earth uses ISO_A2 = "-99" for disputed territories (Siachen Glacier etc.)
      // that overlay real countries — skip them so the underlying country is returned.
      const cameraDir = this.camera.position.clone().normalize();
      const validHit = intersects.find(hit => {
        if (hit.point.clone().normalize().dot(cameraDir) <= 0) return false;
        const iso2 = (hit.object as THREE.Mesh).userData.iso2 as string;
        return iso2 && iso2 !== '-99';
      });

      if (validHit) {
        const mesh = validHit.object as THREE.Mesh;
        const iso2 = mesh.userData.iso2 as string;
        console.log(`Raycasting detected: ${iso2} at distance ${validHit.distance}`);
        this.lastClickedPosition = validHit.point.clone();
        return iso2;
      }
    }

    console.log('No country detected at click position');
    return null;
  }

  public getCityAtPoint(x: number, y: number): { name: string; lat: number; lon: number; iso2: string } | null {
    if (this.isAnimating || this._isDragging) return null;

    const mouse = new THREE.Vector2(
      (x / window.innerWidth) * 2 - 1,
      -(y / window.innerHeight) * 2 + 1
    );
    this.raycaster.setFromCamera(mouse, this.camera);

    const intersects = this.raycaster.intersectObjects(this.citiesGroup.children, true);
    const cameraDir = this.camera.position.clone().normalize();
    const hit = intersects.find(i =>
      i.point.clone().normalize().dot(cameraDir) > 0 && i.object.userData.isCity
      && (i.object.visible || !i.object.userData.pooled) // a hidden pooled label belongs to no city
    );

    if (hit) {
      const { cityName, cityLat, cityLon, cityIso2 } = hit.object.userData;
      return { name: cityName, lat: cityLat, lon: cityLon, iso2: cityIso2 };
    }
    return null;
  }

  public getLastClickedPosition(): THREE.Vector3 | null {
    return this.lastClickedPosition ? this.lastClickedPosition.clone() : null;
  }

  public getCountryName(iso2: string): string | null {
    return this.countryNames.get(iso2) ?? null;
  }

  private highlightedCountryIso: string | null = null;
  private originalLineMaterials: Map<THREE.Line, THREE.Material> = new Map();

  public highlightCountry(iso2: string): void {
    // Clear previous highlight
    this.clearHighlight();

    // Get border lines for this country and make them red
    const borderLines = this.countryBorderLines.get(iso2);
    if (borderLines) {
      borderLines.forEach(line => {
        // Store original material
        this.originalLineMaterials.set(line, line.material as THREE.Material);
        // Apply red material
        line.material = new THREE.LineBasicMaterial({
          color: 0xff0000,  // Red
          linewidth: 1      // Same on every platform (issue #58)
        });
        // Drawn after the merged black borders, which share its depth.
        line.visible = true;
        line.renderOrder = 1;
      });
      this.highlightedCountryIso = iso2;
    }
  }

  public clearHighlight(): void {
    // Restore original materials for previously highlighted country
    if (this.highlightedCountryIso) {
      const borderLines = this.countryBorderLines.get(this.highlightedCountryIso);
      if (borderLines) {
        borderLines.forEach(line => {
          const originalMaterial = this.originalLineMaterials.get(line);
          if (originalMaterial) {
            (line.material as THREE.Material).dispose();
            line.material = originalMaterial;
          }
          line.visible = false; // the merged borders draw it in black
        });
      }

      this.originalLineMaterials.clear();
      this.highlightedCountryIso = null;
    }
  }

  public async animateCameraToCountry(iso2: string, duration: number = 1000, clickedPosition?: THREE.Vector3, keepDistance = false): Promise<void> {
    let targetPos: THREE.Vector3;

    // Compute target distance based on country geographic size:
    // tiny territories → 1.2, continental countries → 2.8
    // When keepDistance is true (auto-select), keep current zoom level
    const normalizedExtent = this.countryNormalizedExtents.get(iso2) ?? 0.5;
    const distance = keepDistance
      ? this.cameraDistance
      : Math.max(this.MIN_ZOOM, 1.2 + 1.6 * normalizedExtent);
    this.cameraDistance = distance;

    if (clickedPosition) {
      // Use the actual clicked point on the globe — already in world space
      targetPos = clickedPosition.clone().normalize().multiplyScalar(distance);
      console.log(`Animating camera to clicked position on ${iso2}:`, targetPos);
    } else {
      const centroid = this.countryCentroids.get(iso2);
      if (!centroid) {
        console.warn(`Country ${iso2} not found in centroid map`);
        return;
      }

      // Convert centroid lat/lon to 3D position (unrotated)
      const basePos = this.latLonToVector3(centroid.lat, centroid.lon, this.globeRadius);

      // Apply current globe rotation to get actual world position
      const rotationY = this.globe.rotation.y;
      const rotatedPos = new THREE.Vector3(
        basePos.x * Math.cos(rotationY) + basePos.z * Math.sin(rotationY),
        basePos.y,
        -basePos.x * Math.sin(rotationY) + basePos.z * Math.cos(rotationY)
      );

      targetPos = rotatedPos.clone().normalize().multiplyScalar(distance);
      console.log(`Animating camera to ${iso2} (lat: ${centroid.lat}, lon: ${centroid.lon}) at position:`, targetPos);
    }

    // Set animation flag to stop globe rotation
    this.isAnimating = true;

    // Animate camera position using GSAP
    return new Promise((resolve) => {
      gsap.to(this.camera.position, {
        x: targetPos.x,
        y: targetPos.y,
        z: targetPos.z,
        duration: duration / 1000,
        ease: 'power2.inOut',
        onUpdate: () => {
          this.camera.lookAt(0, 0, 0);  // Always look at globe center
        },
        onComplete: () => {
          this.isAnimating = false;
          console.log('Camera animation complete');
          resolve();
        },
        onInterrupt: () => resolve(), // killed by resetCamera (callout closed mid-flight)
      });
    });
  }

  public getCountryCodes(): string[] {
    return Array.from(this.countryMeshMap.keys());
  }

  /**
   * Project a country's centroid onto the screen.
   * Returns pixel coordinates {x, y} or null if the country is on the far side of the globe.
   */
  public getCountryScreenPosition(iso2: string): { x: number; y: number } | null {
    const centroid = this.countryCentroids.get(iso2);
    if (!centroid) return null;

    // Base 3D position (unrotated globe)
    const basePos = this.latLonToVector3(centroid.lat, centroid.lon, this.globeRadius);

    // Apply the globe's current rotation so we get the world-space position
    const rotMatrix = new THREE.Matrix4().makeRotationFromEuler(this.globe.rotation);
    const worldPos = basePos.clone().applyMatrix4(rotMatrix);

    // Reject points on the far side of the globe (behind it from camera's perspective)
    const cameraDir = this.camera.position.clone().normalize();
    if (worldPos.clone().normalize().dot(cameraDir) < 0.05) return null;

    // Project world position → NDC → pixel coords
    const ndc = worldPos.clone().project(this.camera);
    return {
      x: (ndc.x + 1) / 2 * window.innerWidth,
      y: (-ndc.y + 1) / 2 * window.innerHeight,
    };
  }

  // Compute the normalised geographic extent of a polygon ring (0 = tiny, 1 = continental).
  // Uses log scale so Russia doesn't dwarf everything else.
  private computeNormalizedExtent(ring: number[][]): number {
    let minLon = Infinity, maxLon = -Infinity;
    let minLat = Infinity, maxLat = -Infinity;
    for (const coord of ring) {
      if (coord[0] < minLon) minLon = coord[0];
      if (coord[0] > maxLon) maxLon = coord[0];
      if (coord[1] < minLat) minLat = coord[1];
      if (coord[1] > maxLat) maxLat = coord[1];
    }
    const lonSpan = maxLon - minLon;
    const latSpan = maxLat - minLat;
    const extent = Math.sqrt(lonSpan * latSpan);
    // log1p maps [0, ~90] → [0, ~4.5]; normalise against 90° reference
    return Math.min(Math.log1p(extent) / Math.log1p(90), 1.0);
  }

  // Compute label scale from normalised extent.
  // Larger countries get larger labels; micro-states get small ones.
  // Big countries (high normalized) receive up to 25% extra size.
  // Scale range: 0.25 (micro-states) -> 1.5625 (continental).
  // Takes the already-computed extent; callers need it anyway, and recomputing it
  // walked every ring twice.
  private geographicLabelScale(normalizedExtent: number): number {
    return (0.25 + 0.75 * normalizedExtent) * (1 + 0.25 * normalizedExtent);
  }

  private computeCityLabelScale(pop: number, isCapital: boolean): number {
    const norm = Math.min(1, Math.log(Math.max(pop, 50000)) / Math.log(20_000_000));
    return isCapital ? 0.35 + 0.55 * norm : 0.22 + 0.38 * norm;
  }

  // See src/labelScale.ts — a city label is capped below its own country's label.

  private createCityLabel(name: string, isCapital: boolean): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, 256, 64);
    const fontSize = isCapital ? 18 : 15;
    ctx.font = `bold ${fontSize}px Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillText(name, 129, 33);
    // Dimmer than the country labels' rgba(255,255,255,0.6) so cities recede.
    ctx.fillStyle = 'rgba(255, 215, 0, 0.5)';
    ctx.fillText(name, 128, 32);
    const texture = new THREE.CanvasTexture(canvas);
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });
    return new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.0625), material);
  }

  public loadCities(cities: CityEntry[]): void {
    this.citiesGroup.clear();
    this.cityLayer = new CityLayer(this.citiesGroup, this.globeRadius + 0.015);
    this.baseCities = [];
    this.cityLabelMeshes = [];

    for (const city of cities) {
      const rawScale = this.computeCityLabelScale(city.pop, city.capital) * 0.75;
      const scale = cappedCityScale(rawScale, city.capital, this.countryLabelScales.get(city.iso2));
      const markerSize = city.capital ? 0.014 * 0.20 : 0.009 * 0.50;

      // Marker — flat against the globe surface
      const markerGeom = city.capital
        ? new THREE.PlaneGeometry(markerSize, markerSize)
        : new THREE.CircleGeometry(markerSize / 2, 8);
      const markerMat = new THREE.MeshBasicMaterial({ color: 0xFFD700, side: THREE.DoubleSide, depthWrite: false });
      const marker = new THREE.Mesh(markerGeom, markerMat);
      const markerPos = this.latLonToVector3(city.lat, city.lon, this.globeRadius + 0.015);
      marker.position.copy(markerPos);
      marker.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), markerPos.clone().normalize());
      marker.userData.isCity = true;
      marker.userData.cityName = city.name;
      marker.userData.cityLat = city.lat;
      marker.userData.cityLon = city.lon;
      marker.userData.cityIso2 = city.iso2;
      this.citiesGroup.add(marker);

      // Label — same flush-surface orientation as country labels
      const label = this.createCityLabel(city.name, city.capital);
      label.scale.set(scale, scale, scale);
      const labelPos = this.latLonToVector3(city.lat, city.lon, this.globeRadius + 0.015);
      label.position.copy(labelPos);
      const northTarget = this.latLonToVector3(city.lat + 0.5, city.lon, this.globeRadius);
      label.up.copy(northTarget.clone().sub(labelPos).normalize());
      label.lookAt(new THREE.Vector3(0, 0, 0));
      label.rotateY(Math.PI);
      label.userData.isCity = true;
      label.userData.cityName = city.name;
      label.userData.cityLat = city.lat;
      label.userData.cityLon = city.lon;
      label.userData.cityIso2 = city.iso2;
      this.citiesGroup.add(label);
      this.baseCities.push({
        mesh: label, marker, base: scale,
        placed: this.cityLayer.prepare(city, rawScale, this.countryLabelScales.get(city.iso2)),
      });
      // Capitals outrank sheer population when the declutter pass picks winners.
      this.cityLabelMeshes.push({
        mesh: label,
        priority: city.pop + (city.capital ? 5_000_000 : 0),
      });

    }

    this.cityLabelMeshes.sort((a, b) => b.priority - a.priority);
    this.baseCities.sort((a, b) => byCityPriority(a.placed.city, b.placed.city));
    this.lastScaleDistance = -1;   // force a rescale on the next frame
  }

  // Scale labels in proportion to camera distance so their apparent (on-screen)
  // size stays roughly constant: a label's screen size goes as worldSize/distance,
  // so worldSize must grow with distance to hold it steady.
  private zoomScaleFactor(distance: number): number {
    const f = this.LABEL_APPARENT * (distance / this.LABEL_REF_DISTANCE);
    return Math.min(this.LABEL_SCALE_MAX, Math.max(this.LABEL_SCALE_MIN, f));
  }

  // ---- Screen-space label declutter ----
  // Labels are world-space meshes, so in clustered regions (the Caribbean, the
  // Gulf) they pile on top of each other once zoomed in. Project each label to a
  // screen-space box and greedily keep the highest-ranked non-overlapping ones.
  // Country labels always win: they reserve their boxes before any city is placed.
  //
  // The text never fills its plane, so the box is a fraction of the plane's size.
  private static readonly BOX_W_FRAC = 0.62;
  private static readonly BOX_H_FRAC = 0.55;
  private static readonly PLANE_W = 0.25;
  private static readonly PLANE_H = 0.0625;

  private labelScreenBox(
    mesh: THREE.Mesh,
    cameraDir: THREE.Vector3
  ): { x: number; y: number; hw: number; hh: number } | null {
    const worldPos = mesh.getWorldPosition(new THREE.Vector3());
    // Far side of the globe — depthTest already hides these; skip the maths.
    if (worldPos.clone().normalize().dot(cameraDir) < 0.05) return null;

    const ndc = worldPos.clone().project(this.camera);
    if (ndc.z > 1 || Math.abs(ndc.x) > 1.4 || Math.abs(ndc.y) > 1.4) return null;

    const quat = mesh.getWorldQuaternion(new THREE.Quaternion());
    const right = new THREE.Vector3(1, 0, 0)
      .applyQuaternion(quat)
      .multiplyScalar((Globe.PLANE_W * mesh.scale.x * Globe.BOX_W_FRAC) / 2);
    const up = new THREE.Vector3(0, 1, 0)
      .applyQuaternion(quat)
      .multiplyScalar((Globe.PLANE_H * mesh.scale.y * Globe.BOX_H_FRAC) / 2);

    const edgeX = worldPos.clone().add(right).project(this.camera);
    const edgeY = worldPos.clone().add(up).project(this.camera);
    return {
      x: ndc.x,
      y: ndc.y,
      hw: Math.abs(edgeX.x - ndc.x),
      hh: Math.abs(edgeY.y - ndc.y),
    };
  }

  private static overlaps(
    a: { x: number; y: number; hw: number; hh: number },
    b: { x: number; y: number; hw: number; hh: number }
  ): boolean {
    return Math.abs(a.x - b.x) < a.hw + b.hw && Math.abs(a.y - b.y) < a.hh + b.hh;
  }

  // ---- Tropical storms (issue #32) ----

  /** Replace the storm markers; [] removes them all. */
  public setStorms(storms: Storm[]): void {
    for (const child of this.stormsGroup.children) {
      const mesh = child as THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
    this.stormsGroup.clear();
    this.globe.add(this.stormsGroup);
    for (const storm of storms) {
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
        map: this.stormTexture(storm), transparent: true, depthWrite: false,
      }));
      // Above the clouds (1.012) and the labels (1.015), flat on the globe with north up
      const pos = this.latLonToVector3(storm.lat, storm.lon, this.globeRadius + 0.017);
      const out = pos.clone().normalize();
      const east = new THREE.Vector3(0, 1, 0).cross(out).normalize();
      mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east, out.clone().cross(east), out));
      mesh.position.copy(pos);
      mesh.renderOrder = 2;
      mesh.userData.storm = storm;
      this.stormsGroup.add(mesh);
    }
    this.scaleStorms(this.camera.position.length());
  }

  private scaleStorms(distance: number): void {
    for (const mesh of this.stormsGroup.children) {
      mesh.scale.setScalar(stormGlyphSize((mesh.userData.storm as Storm).alert, distance));
    }
  }

  /** The usual cyclone symbol: a ring with two arms, turning the way storms do in that hemisphere. */
  private stormTexture(storm: Storm): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.translate(64, 64);
    // Drawn for the south (clockwise, arms trailing); mirrored for the north
    if (storm.lat >= 0) ctx.scale(-1, 1);
    ctx.lineCap = 'round';
    const draw = (width: number, colour: string) => {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(0, 0, 21, 0, Math.PI * 2);
      ctx.stroke();
      for (const turn of [0, Math.PI]) {
        ctx.save();
        ctx.rotate(turn);
        ctx.beginPath();
        ctx.moveTo(21, 0);
        ctx.bezierCurveTo(22, -24, 8, -42, -20, -48);
        ctx.stroke();
        ctx.restore();
      }
    };
    draw(22, 'rgba(255,255,255,0.95)');
    draw(13, stormColour(storm.alert));
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  public getStormAtPoint(x: number, y: number): Storm | null {
    if (this.isAnimating || this._isDragging) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(
      (x / window.innerWidth) * 2 - 1,
      -(y / window.innerHeight) * 2 + 1
    ), this.camera);
    // The markers are one-sided, so those on the far side of the globe can't be hit.
    const hit = this.raycaster.intersectObjects(this.stormsGroup.children, false)[0];
    return hit ? hit.object.userData.storm as Storm : null;
  }

  /** Cities shown only when zoomed in (issue #20). Call after loadCities. */
  public setExtraCities(cities: CityEntry[]): void {
    this.cityLayer.setExtraCities(cities, iso2 => this.countryLabelScales.get(iso2));
  }

  /** The labelled cities on screen, best first. Empty unless zoomed in past CITY_DETAIL_ZOOM. */
  public getVisibleCities(): CityEntry[] {
    return this.cityLayer.visible;
  }

  public setCityWeatherOptions(on: boolean, unit: 'F' | 'C'): void {
    this.cityLayer.setWeatherOptions(on, unit);
  }

  public setCityWeather(city: { name: string; iso2: string }, weather: CityWeather): void {
    this.cityLayer.setWeather(cityKey(city), weather);
  }

  /** Declutter pass while zoomed in: base cities first, then the extra ones around them. */
  private declutterDetail(placed: Array<{ x: number; y: number; hw: number; hh: number }>): void {
    this.cityLayer.beginPass(this.camera, this.zoomScaleFactor(this.camera.position.length()));
    const shown: PlacedCity[] = [];
    for (const { mesh, marker, placed: city } of this.baseCities) {
      const box = this.cityLayer.screenBox(city);
      mesh.visible = box !== null && fits(box, placed);
      marker.visible = !mesh.visible; // the name is centred on the city, so the dot would cover it
      if (!box || !mesh.visible) continue;
      placed.push(box);
      shown.push(city);
    }
    this.cityLayer.update(placed, shown);
  }

  private updateCityDetail(): boolean {
    const was = this.cityDetail;
    this.cityDetail = cityDetailActive(this.camera.position.length(), was);
    if (this.cityDetail && !was && !this.cityLayer.loaded) this.onCityDetailNeeded?.();
    if (!this.cityDetail && was) {
      this.cityLayer.hide();
      for (const { marker } of this.baseCities) marker.visible = true;
    }
    if (this.cityDetail !== was) this.applyZoomScaling(this.camera.position.length());
    return this.cityDetail;
  }

  private notifyVisibleCities(): void {
    const keys = this.cityLayer.visible.map(cityKey).join('|');
    if (keys === this.visibleCityKeys) return;
    this.visibleCityKeys = keys;
    this.onVisibleCitiesChanged?.(this.cityLayer.visible);
  }

  private declutterLabels(): void {
    const cameraDir = this.camera.position.clone().normalize();
    const placed: Array<{ x: number; y: number; hw: number; hh: number }> = [];

    // Country labels reserve their boxes first — they are never hidden by cities.
    for (const label of this.countryLabels.values()) {
      const box = this.labelScreenBox(label, cameraDir);
      if (box) placed.push(box);
    }

    const detail = this.updateCityDetail();
    if (detail) this.declutterDetail(placed);
    this.notifyVisibleCities();
    if (detail) return;

    // cityLabelMeshes is pre-sorted by priority, so the first fit wins.
    for (const { mesh } of this.cityLabelMeshes) {
      const box = this.labelScreenBox(mesh, cameraDir);
      if (!box) { mesh.visible = true; continue; }   // far side: depthTest handles it
      const clashes = placed.some(p => Globe.overlaps(box, p));
      mesh.visible = !clashes;
      if (!clashes) placed.push(box);
    }
  }



  private applyZoomScaling(distance: number): void {
    const f = this.zoomScaleFactor(distance);
    for (const entry of this.zoomScaledCountry) {
      const s = entry.base * f;
      entry.mesh.scale.set(s, s, s);
    }
    if (this.cityDetail) this.cityLayer.rescale(distance, f);
    this.scaleStorms(distance);
    const markerScale = this.cityDetail ? detailMarkerScale(distance) : 1;
    for (const { mesh, marker, base, placed } of this.baseCities) {
      mesh.scale.setScalar(this.cityDetail ? this.cityLayer.labelScale(placed) : base * f);
      marker.scale.setScalar(markerScale);
    }
  }

  public pauseRotation(): void {
    this.isPaused = true;
  }

  public resumeRotation(): void {
    this.isPaused = false;
  }

  /**
   * Fold the camera's longitude (azimuth around the spin axis) into the globe's
   * rotation.y: rotate the camera back to the +z axis and the globe by the same
   * angle. On screen nothing moves, but the place being viewed now faces the
   * camera's home position, so zooming out and resuming the spin continues from
   * where the user was looking instead of swinging back to the pre-selection
   * longitude. (Exact while untilted; drag tilt is reset separately.)
   */
  private rebaseCameraAzimuth(): void {
    const p = this.camera.position;
    const theta = Math.atan2(p.x, p.z);
    if (!Number.isFinite(theta) || Math.abs(theta) < 1e-9) return;
    for (const obj of [this.globe, this.bordersGroup, this.countriesGroup, this.labelsGroup, this.citiesGroup]) {
      obj.rotation.y -= theta;
    }
    const r = Math.hypot(p.x, p.z);
    p.set(0, p.y, r);
    this.camera.lookAt(0, 0, 0);
  }

  public resetTilt(duration: number = 1000): void {
    const targets = [this.globe, this.bordersGroup, this.countriesGroup, this.labelsGroup, this.citiesGroup];
    targets.forEach(obj => {
      gsap.to(obj.rotation, {
        x: 0,
        duration: duration / 1000,
        ease: 'power2.inOut',
      });
    });
  }

  public resetCamera(duration: number = 1500): Promise<void> {
    this.cameraDistance = 3;
    // A close can land mid-flight; stop that tween so it can't fight this one.
    gsap.killTweensOf(this.camera.position);
    this.isAnimating = false;
    this.rebaseCameraAzimuth();
    return new Promise((resolve) => {
      gsap.to(this.camera.position, {
        x: 0,
        y: 0,
        z: 3,
        duration: duration / 1000,
        ease: 'power2.inOut',
        onUpdate: () => {
          this.camera.lookAt(0, 0, 0);
        },
        onComplete: () => {
                resolve();
        }
      });
    });
  }
}
