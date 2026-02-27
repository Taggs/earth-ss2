import * as THREE from 'three';

export interface CountryMesh {
  mesh: THREE.Mesh;
  iso2: string;
  name: string;
}

export interface SelectionState {
  selectedCountry: string | null;
  isAnimating: boolean;
}

export interface CameraAnimationConfig {
  duration: number;
  easing: 'linear' | 'easeInOut' | 'easeOut';
  offset: number;
}
