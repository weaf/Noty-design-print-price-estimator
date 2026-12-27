import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

type Props = {
  /** triangle soup in millimetres, Z-up; null shows an empty stage */
  positions: Float32Array | null;
  /** linear-sRGB RGB per vertex for a coloured model; null renders neutral */
  vertexColors?: Float32Array | null;
  modelKey: string;
};

type SceneState = {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  group: THREE.Group;
  material: THREE.MeshStandardMaterial;
  colorMaterial: THREE.MeshStandardMaterial;
  grid: THREE.GridHelper | null;
  mesh: THREE.Mesh | null;
};

export function ModelViewer({ positions, vertexColors, modelKey }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<SceneState | null>(null);

  // Build the renderer, scene, lights and controls once.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth || 1, host.clientHeight || 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.touchAction = "none";
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0c0e);

    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 20000);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.85;
    controls.zoomSpeed = 0.9;
    controls.minPolarAngle = 0.06;
    controls.maxPolarAngle = Math.PI / 2 - 0.02;
    controls.screenSpacePanning = true;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x14171b, 2.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.4);
    key.position.set(1, 1.6, 1.1);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xbcd2ff, 1.5);
    rim.position.set(-1.2, 0.9, -0.8);
    scene.add(rim);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-0.4, -0.6, 0.9);
    scene.add(fill);

    const group = new THREE.Group();
    group.rotation.x = -Math.PI / 2; // STL/3MF are Z-up; three.js is Y-up
    scene.add(group);

    const material = new THREE.MeshStandardMaterial({
      color: 0xd7dbe2,
      roughness: 0.52,
      metalness: 0.12,
      flatShading: true,
      side: THREE.DoubleSide,
    });

    const colorMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.52,
      metalness: 0.05,
      flatShading: true,
      side: THREE.DoubleSide,
    });

    const state: SceneState = { scene, camera, renderer, controls, group, material, colorMaterial, grid: null, mesh: null };
    stateRef.current = state;

    const resize = () => {
      const w = host.clientWidth || 1;
      const h = host.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let frame = 0;
    const tick = () => {
      frame = requestAnimationFrame(tick);
      controls.update();
      renderer.render(scene, camera);
    };
    tick();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      if (state.mesh) {
        state.group.remove(state.mesh);
        state.mesh.geometry.dispose();
      }
      if (state.grid) {
        state.scene.remove(state.grid);
        state.grid.dispose();
      }
      material.dispose();
      colorMaterial.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      stateRef.current = null;
    };
  }, []);

  // Swap in the current model and frame it.
  useEffect(() => {
    const state = stateRef.current;
    if (!state) return;

    if (state.mesh) {
      state.group.remove(state.mesh);
      state.mesh.geometry.dispose();
      state.mesh = null;
    }
    if (state.grid) {
      state.scene.remove(state.grid);
      state.grid.dispose();
      state.grid = null;
    }

    if (!positions || positions.length < 9) return;

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const colored = vertexColors && vertexColors.length === positions.length;
    if (colored) geometry.setAttribute("color", new THREE.BufferAttribute(vertexColors, 3));
    geometry.computeBoundingBox();
    const box = geometry.boundingBox ?? new THREE.Box3();
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);
    // Centre on the plate: X/Y middle, resting on Z = 0.
    geometry.translate(-center.x, -center.y, -box.min.z);
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, colored ? state.colorMaterial : state.material);
    state.group.add(mesh);
    state.mesh = mesh;

    const span = Math.max(size.x, size.y, size.z, 1);
    const gridSize = Math.max(span * 3, 80);
    const grid = new THREE.GridHelper(gridSize, 24, 0x2b3038, 0x1b1f24);
    const gridMaterial = grid.material as THREE.Material;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.55;
    gridMaterial.depthWrite = false;
    state.scene.add(grid);
    state.grid = grid;

    const camera = state.camera;
    const fov = (camera.fov * Math.PI) / 180;
    const distance = (span / 2 / Math.tan(fov / 2)) * 1.7 + span * 0.25;
    const target = new THREE.Vector3(0, size.z * 0.42, 0);
    camera.near = Math.max(span / 200, 0.05);
    camera.far = span * 60 + 1000;
    camera.position.set(distance * 0.78, size.z * 0.55 + distance * 0.42, distance * 0.95);
    camera.updateProjectionMatrix();
    state.controls.target.copy(target);
    state.controls.minDistance = span * 0.35;
    state.controls.maxDistance = span * 6;
    state.controls.update();
  }, [positions, vertexColors, modelKey]);

  return <div ref={hostRef} className="h-full w-full" aria-label="3D model preview" />;
}
