import * as THREE from 'three';
import gsap from 'gsap';
import earcut from 'earcut';
import type { CountryMesh, CameraAnimationConfig } from './types';

interface GeoJSONFeature {
  type: string;
  properties: {
    NAME: string;
    ISO_A2: string;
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

export class Globe {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private globe: THREE.Mesh;
  private bordersGroup: THREE.Group;
  private animationId: number | null = null;
  private rotationSpeed: number = 0.001;
  private globeRadius: number = 1;
  private countryMeshMap: Map<string, THREE.Mesh> = new Map();
  private countriesGroup: THREE.Group;
  private raycaster: THREE.Raycaster;
  // highlightOutline kept for potential future use
  private highlightOutline: THREE.Line | null = null;
  private isAnimating: boolean = false;
  private isPaused: boolean = false;
  private countryCentroids: Map<string, { lat: number; lon: number }> = new Map();
  private countryBorderLines: Map<string, THREE.Line[]> = new Map();
  private countryLabels: Map<string, THREE.Sprite> = new Map();
  private countryNames: Map<string, string> = new Map();
  private labelsGroup: THREE.Group;

  constructor(container: HTMLElement) {
    // Create scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x000000);

    // Create camera
    this.camera = new THREE.PerspectiveCamera(
      45,
      window.innerWidth / window.innerHeight,
      0.1,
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

    // Initialize raycaster for click detection
    this.raycaster = new THREE.Raycaster();

    // Create globe
    this.globe = this.createGlobe();
    this.scene.add(this.globe);

    // Add lighting
    this.setupLighting();

    // Handle window resize
    window.addEventListener('resize', this.onWindowResize.bind(this));

    // Start animation
    this.animate();
  }

  private createGlobe(): THREE.Mesh {
    // Create sphere geometry with high detail for texture
    const geometry = new THREE.SphereGeometry(this.globeRadius, 128, 128);

    // Load Earth texture
    const textureLoader = new THREE.TextureLoader();
    const earthTexture = textureLoader.load('/world-texture.jpg');

    // Create material with Earth texture
    const material = new THREE.MeshPhongMaterial({
      map: earthTexture,
      shininess: 15,
      specular: 0x222222,
    });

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

  // Create a text label sprite for a country
  private createCountryLabel(name: string): THREE.Sprite {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d')!;
    canvas.width = 256;
    canvas.height = 64;

    // Clear canvas (transparent background)
    context.clearRect(0, 0, canvas.width, canvas.height);

    // Draw text with slight shadow for readability
    context.font = '24px Arial, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    // Subtle text shadow
    context.fillStyle = 'rgba(0, 0, 0, 0.5)';
    context.fillText(name, canvas.width / 2 + 1, canvas.height / 2 + 1);

    // Main text - semi-transparent white
    context.fillStyle = 'rgba(255, 255, 255, 0.6)';
    context.fillText(name, canvas.width / 2, canvas.height / 2);

    // Create texture and sprite
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: true,  // Only show on visible side of globe
      depthWrite: false
    });
    const sprite = new THREE.Sprite(material);
    sprite.scale.set(0.25, 0.0625, 1);  // 0.25 scale (4:1 aspect ratio)
    sprite.visible = true;
    return sprite;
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
    const material = new THREE.LineBasicMaterial({
      color: 0x00ffff,  // Bright cyan
      linewidth: 2,     // Note: linewidth may not work in WebGL
      opacity: 1.0,     // Fully opaque
      transparent: false,
      depthTest: true,
      depthWrite: true,
    });

    return new THREE.Line(geometry, material);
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

      const material = new THREE.MeshPhongMaterial({
        color: 0x2d5016,
        emissive: 0x000000,
        opacity: 0.0,  // Invisible by default - only used for raycasting
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,  // Don't interfere with rendering
      });

      const mesh = new THREE.Mesh(geometry, material);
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
      const { geometry, properties } = feature;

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
          const centroid = this.calculateCentroid(coords[0]);
          this.countryCentroids.set(properties.ISO_A2, centroid);

          // Create and position country label on globe surface
          const countryName = properties.NAME || properties.ISO_A2;
          this.countryNames.set(properties.ISO_A2, countryName);
          const label = this.createCountryLabel(countryName);
          const labelPos = this.latLonToVector3(centroid.lat, centroid.lon, this.globeRadius + 0.01);
          label.position.copy(labelPos);
          this.labelsGroup.add(label);
          this.countryLabels.set(properties.ISO_A2, label);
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

        // NEW: Create filled mesh for the first polygon (main landmass)
        if (coords.length > 0 && coords[0].length > 0) {
          const mesh = this.createCountryMesh(coords[0], properties.ISO_A2);
          if (mesh) {
            this.countriesGroup.add(mesh);
            this.countryMeshMap.set(properties.ISO_A2, mesh);
            meshesAdded++;
          }

          // Store centroid for camera animation (use first polygon)
          const centroid = this.calculateCentroid(coords[0][0]);
          this.countryCentroids.set(properties.ISO_A2, centroid);

          // Create and position country label on globe surface
          const countryName = properties.NAME || properties.ISO_A2;
          this.countryNames.set(properties.ISO_A2, countryName);
          const label = this.createCountryLabel(countryName);
          const labelPos = this.latLonToVector3(centroid.lat, centroid.lon, this.globeRadius + 0.01);
          label.position.copy(labelPos);
          this.labelsGroup.add(label);
          this.countryLabels.set(properties.ISO_A2, label);
        }
      }
    }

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

  private onWindowResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private animate = (): void => {
    this.animationId = requestAnimationFrame(this.animate);

    // Rotate globe only if not paused and not animating camera
    if (!this.isPaused && !this.isAnimating) {
      this.globe.rotation.y += this.rotationSpeed;
      this.bordersGroup.rotation.y += this.rotationSpeed;
      this.countriesGroup.rotation.y += this.rotationSpeed;
      this.labelsGroup.rotation.y += this.rotationSpeed;
    }

    this.renderer.render(this.scene, this.camera);
  };

  public setRotationSpeed(speed: number): void {
    this.rotationSpeed = speed;
  }

  public dispose(): void {
    if (this.animationId !== null) {
      cancelAnimationFrame(this.animationId);
    }
    window.removeEventListener('resize', this.onWindowResize.bind(this));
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

    // Convert screen coordinates to normalized device coordinates (-1 to +1)
    const mouse = new THREE.Vector2();
    mouse.x = (x / window.innerWidth) * 2 - 1;
    mouse.y = -(y / window.innerHeight) * 2 + 1;

    // Update world matrices to account for rotation
    this.countriesGroup.updateMatrixWorld(true);

    // Update raycaster
    this.raycaster.setFromCamera(mouse, this.camera);

    // Check intersections with country meshes (recursive to handle group hierarchy)
    const intersects = this.raycaster.intersectObjects(this.countriesGroup.children, true);

    if (intersects.length > 0) {
      const mesh = intersects[0].object as THREE.Mesh;
      const iso2 = mesh.userData.iso2 as string;
      console.log(`Raycasting detected: ${iso2} at distance ${intersects[0].distance}`);
      return iso2 || null;
    }

    console.log('No country detected at click position');
    return null;
  }

  private highlightedCountryIso: string | null = null;
  private originalLineMaterials: Map<THREE.Line, THREE.Material> = new Map();

  public highlightCountry(iso2: string): void {
    // Clear previous highlight
    this.clearHighlight();

    // Get border lines for this country and make them red and thick
    const borderLines = this.countryBorderLines.get(iso2);
    if (borderLines) {
      borderLines.forEach(line => {
        // Store original material
        this.originalLineMaterials.set(line, line.material as THREE.Material);
        // Apply red thick material
        line.material = new THREE.LineBasicMaterial({
          color: 0xff0000,  // Red
          linewidth: 3      // Thicker (note: linewidth > 1 only works on some systems)
        });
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
            line.material = originalMaterial;
          }
        });
      }

      this.originalLineMaterials.clear();
      this.highlightedCountryIso = null;
    }
  }

  public async animateCameraToCountry(iso2: string, duration: number = 1000): Promise<void> {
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

    // Calculate camera target position - move camera to 2.5 units in direction of country
    const distance = 2.5;
    const targetPos = rotatedPos.clone().normalize().multiplyScalar(distance);

    console.log(`Animating camera to ${iso2} (lat: ${centroid.lat}, lon: ${centroid.lon}) at position:`, targetPos);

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
        }
      });
    });
  }

  public getCountryCodes(): string[] {
    return Array.from(this.countryMeshMap.keys());
  }

  public pauseRotation(): void {
    this.isPaused = true;
  }

  public resumeRotation(): void {
    this.isPaused = false;
  }

  public resetCamera(duration: number = 1500): Promise<void> {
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
