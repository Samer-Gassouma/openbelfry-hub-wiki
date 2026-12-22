"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

import type { Room, WikiPage } from "@/lib/db";
import {
  categoryClass,
  categoryColor,
  categoryLabel,
  isOutdoorPage,
  roleClass,
} from "@/lib/hub-constants";

type FloorFilter = "all" | "0" | "1" | "outdoor";
type ViewMode = "floorplan" | "scan";

interface HubMap3DProps {
  rooms: Room[];
  pages: WikiPage[];
  selectedSlug?: string | null;
  highlightedSlugs?: string[];
  focusNonce?: number;
  onSelectPage?: (slug: string | null) => void;
}

interface FlyState {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  start: number;
  duration: number;
}

interface PinEntry {
  group: THREE.Group;
  coreMat: THREE.MeshStandardMaterial;
  glow: THREE.Sprite;
  glowMat: THREE.SpriteMaterial;
  hit: THREE.Mesh;
  zoneKey: string;
  baseColor: THREE.Color;
  page: WikiPage;
  position: THREE.Vector3;
}

interface RoomEntry {
  group: THREE.Group;
  zoneKey: string;
}

interface MapEngine {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  controls: OrbitControls;
  floorplanRoot: THREE.Group;
  glbRoot: THREE.Group;
  pinRoot: THREE.Group;
  roomEntries: RoomEntry[];
  pinEntries: Map<string, PinEntry>;
  hitMeshes: THREE.Mesh[];
  raycaster: THREE.Raycaster;
  fly: FlyState | null;
  glbUrl: string | null;
}

function parseHexColor(color: string): { r: number; g: number; b: number } {
  const match = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return { r: 148, g: 163, b: 184 };
  const value = parseInt(match[1], 16);
  return {
    r: (value >> 16) & 255,
    g: (value >> 8) & 255,
    b: value & 255,
  };
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function makeLabelSprite(text: string, color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const { r, g, b } = parseHexColor(color);

  if (ctx) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "rgba(5, 11, 17, 0.84)";
    roundedRectPath(ctx, 8, 20, 496, 88, 22);
    ctx.fill();
    ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, 0.62)`;
    ctx.lineWidth = 3;
    roundedRectPath(ctx, 8, 20, 496, 88, 22);
    ctx.stroke();

    let fontSize = 42;
    const fontFor = (size: number) =>
      `600 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.font = fontFor(fontSize);
    while (ctx.measureText(text).width > 448 && fontSize > 20) {
      fontSize -= 2;
      ctx.font = fontFor(fontSize);
    }
    ctx.fillStyle = "#eef8ff";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 256, 65);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(4.7, 1.18, 1);
  sprite.renderOrder = 4;
  return sprite;
}

function makeGlowSprite(color: string): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const { r, g, b } = parseHexColor(color);
    const gradient = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    gradient.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.9)`);
    gradient.addColorStop(0.35, `rgba(${r}, ${g}, ${b}, 0.36)`);
    gradient.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 128, 128);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.15, 1.15, 1);
  sprite.renderOrder = 3;
  return sprite;
}

function disposeMaterial(material: THREE.Material): void {
  const candidate = material as THREE.Material & { map?: THREE.Texture | null };
  if (candidate.map) candidate.map.dispose();
  material.dispose();
}

function disposeObject3D(root: THREE.Object3D): void {
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(material)) {
      for (const item of material) disposeMaterial(item);
    } else if (material) {
      disposeMaterial(material);
    }
  });
}

function clearGroup(group: THREE.Group): void {
  for (let index = group.children.length - 1; index >= 0; index -= 1) {
    const child = group.children[index];
    group.remove(child);
    disposeObject3D(child);
  }
}

function zoneKeyForRoom(room: Room): string {
  return room.zoneType === "outdoor" ? "outdoor" : String(room.floor);
}

function zoneKeyForPage(page: WikiPage, room: Room | undefined): string {
  if (page.locationMode === "outdoor") return "outdoor";
  if (!room) return "0";
  return zoneKeyForRoom(room);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Interactive Three.js hub map: translucent room volumes, floor slabs, grid,
 * outdoor courtyard zone, floating labels, clickable wiki pins, camera fly-to,
 * floor filters, and optional .glb 3D scan loading.
 */
export function HubMap3D({
  rooms,
  pages,
  selectedSlug,
  highlightedSlugs = [],
  focusNonce = 0,
  onSelectPage,
}: HubMap3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MapEngine | null>(null);
  const [sceneVersion, setSceneVersion] = useState(0);
  const [floorFilter, setFloorFilter] = useState<FloorFilter>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("floorplan");
  const [localGlbUrl, setLocalGlbUrl] = useState<string | null>(null);
  const [localGlbName, setLocalGlbName] = useState<string | null>(null);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [fallbackSelected, setFallbackSelected] = useState<string | null>(null);

  const activeSlug = selectedSlug !== undefined ? selectedSlug : fallbackSelected;
  const highlightedSet = useMemo(() => new Set(highlightedSlugs), [highlightedSlugs]);
  const lastFlyKeyRef = useRef("");

  const handleSelect = useCallback(
    (slug: string | null) => {
      if (selectedSlug === undefined) setFallbackSelected(slug);
      onSelectPage?.(slug);
    },
    [selectedSlug, onSelectPage],
  );
  const selectRef = useRef(handleSelect);
  useEffect(() => {
    selectRef.current = handleSelect;
  }, [handleSelect]);

  // -------------------------------------------------------------------------
  // Scene setup / teardown
  // -------------------------------------------------------------------------
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    lastFlyKeyRef.current = "";

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 480;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#060a10");
    scene.fog = new THREE.FogExp2("#060a10", 0.012);

    const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 300);
    camera.position.set(13, 15, 19);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    const hemiLight = new THREE.HemisphereLight(0xa9dcff, 0x0a1016, 1.25);
    scene.add(hemiLight);
    const keyLight = new THREE.DirectionalLight(0xffffff, 1.7);
    keyLight.position.set(12, 24, 10);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0x4fd1c5, 0.45);
    fillLight.position.set(-14, 8, -12);
    scene.add(fillLight);
    const ambient = new THREE.AmbientLight(0x8fb4cc, 0.35);
    scene.add(ambient);

    // Ground plane + grid
    const groundGeometry = new THREE.PlaneGeometry(140, 140);
    const groundMaterial = new THREE.MeshStandardMaterial({
      color: 0x070d14,
      roughness: 1,
      metalness: 0,
    });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.1;
    scene.add(ground);

    const grid = new THREE.GridHelper(72, 72, 0x1f3d55, 0x11202e);
    grid.position.y = -0.02;
    const gridMaterial = grid.material as THREE.LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.7;
    scene.add(grid);

    const floorplanRoot = new THREE.Group();
    floorplanRoot.name = "floorplan";
    scene.add(floorplanRoot);

    const pinRoot = new THREE.Group();
    pinRoot.name = "pins";
    floorplanRoot.add(pinRoot);

    const glbRoot = new THREE.Group();
    glbRoot.name = "glb-scan";
    glbRoot.visible = false;
    scene.add(glbRoot);

    const roomEntries: RoomEntry[] = [];
    const roomById = new Map<string, Room>();
    for (const room of rooms) {
      roomById.set(room.id, room);
      const group = new THREE.Group();
      const key = zoneKeyForRoom(room);
      const isOutdoor = room.zoneType === "outdoor";
      const volumeHeight = isOutdoor ? 0.4 : 2.6;

      // Floor slab
      const slabGeometry = new THREE.BoxGeometry(room.width, 0.12, room.depth);
      const slabMaterial = new THREE.MeshStandardMaterial({
        color: room.color,
        transparent: true,
        opacity: isOutdoor ? 0.65 : 0.55,
        roughness: 0.82,
        metalness: 0.08,
        emissive: room.color,
        emissiveIntensity: 0.16,
      });
      const slab = new THREE.Mesh(slabGeometry, slabMaterial);
      slab.position.set(room.x, room.y + 0.06, room.z);
      group.add(slab);

      // Translucent room volume
      const volumeGeometry = new THREE.BoxGeometry(room.width, volumeHeight, room.depth);
      const volumeMaterial = new THREE.MeshStandardMaterial({
        color: room.color,
        transparent: true,
        opacity: isOutdoor ? 0.16 : 0.12,
        roughness: 0.5,
        metalness: 0.1,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const volume = new THREE.Mesh(volumeGeometry, volumeMaterial);
      volume.position.set(room.x, room.y + volumeHeight / 2 + 0.12, room.z);
      group.add(volume);

      // Crisp glow edges
      const edgesGeometry = new THREE.EdgesGeometry(volumeGeometry);
      const edgesMaterial = new THREE.LineBasicMaterial({
        color: room.color,
        transparent: true,
        opacity: 0.65,
      });
      const edges = new THREE.LineSegments(edgesGeometry, edgesMaterial);
      edges.position.copy(volume.position);
      group.add(edges);

      // Floating room name label
      const label = makeLabelSprite(room.name, room.color);
      label.position.set(
        room.x,
        room.y + volumeHeight + (isOutdoor ? 1.15 : 0.95),
        room.z,
      );
      group.add(label);

      floorplanRoot.add(group);
      roomEntries.push({ group, zoneKey: key });
    }

    // Wiki page pins
    const pinEntries = new Map<string, PinEntry>();
    const hitMeshes: THREE.Mesh[] = [];

    for (const page of pages) {
      const room = page.roomId ? roomById.get(page.roomId) : undefined;
      const color = categoryColor(page.category);
      const isZeroPin = page.pinX === 0 && page.pinY === 0 && page.pinZ === 0;
      const position = new THREE.Vector3(
        isZeroPin && room ? room.x : page.pinX,
        isZeroPin && room ? room.y + 0.9 : page.pinY,
        isZeroPin && room ? room.z : page.pinZ,
      );
      const floorY = room?.y ?? 0;
      if (position.y <= floorY + 0.06) {
        position.y = floorY + 0.6;
      }

      const group = new THREE.Group();
      group.position.copy(position);

      const baseColor = new THREE.Color(color);
      const coreGeometry = new THREE.OctahedronGeometry(0.32, 0);
      const coreMat = new THREE.MeshStandardMaterial({
        color: baseColor,
        emissive: baseColor,
        emissiveIntensity: 0.55,
        roughness: 0.32,
        metalness: 0.2,
      });
      const core = new THREE.Mesh(coreGeometry, coreMat);
      group.add(core);

      const stemGeometry = new THREE.CylinderGeometry(0.018, 0.018, 0.55, 6);
      const stemMaterial = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.45,
      });
      const stem = new THREE.Mesh(stemGeometry, stemMaterial);
      stem.position.y = -0.5;
      group.add(stem);

      const glow = makeGlowSprite(color);
      const glowMat = glow.material as THREE.SpriteMaterial;
      group.add(glow);

      const hitGeometry = new THREE.SphereGeometry(0.72, 12, 12);
      const hitMaterial = new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const hit = new THREE.Mesh(hitGeometry, hitMaterial);
      hit.userData.pageSlug = page.slug;
      group.add(hit);
      hitMeshes.push(hit);

      pinRoot.add(group);
      pinEntries.set(page.slug, {
        group,
        coreMat,
        glow,
        glowMat,
        hit,
        zoneKey: zoneKeyForPage(page, room),
        baseColor,
        page,
        position: position.clone(),
      });
    }

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 4;
    controls.maxDistance = 72;
    controls.maxPolarAngle = Math.PI * 0.48;
    controls.minPolarAngle = 0.12;
    controls.target.set(0, 1.1, 1.4);
    controls.update();

    const engine: MapEngine = {
      scene,
      camera,
      renderer,
      controls,
      floorplanRoot,
      glbRoot,
      pinRoot,
      roomEntries,
      pinEntries,
      hitMeshes,
      raycaster: new THREE.Raycaster(),
      fly: null,
      glbUrl: null,
    };
    engineRef.current = engine;

    // Pointer selection (ignore orbit drags)
    let downX = 0;
    let downY = 0;
    let downAt = 0;
    const onPointerDown = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      downX = event.clientX;
      downY = event.clientY;
      downAt = performance.now();
    };
    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const dx = event.clientX - downX;
      const dy = event.clientY - downY;
      if (dx * dx + dy * dy > 36 || performance.now() - downAt > 650) return;
      if (!engine.floorplanRoot.visible) return;
      const rect = renderer.domElement.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const pointer = new THREE.Vector2(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -((event.clientY - rect.top) / rect.height) * 2 + 1,
      );
      engine.raycaster.setFromCamera(pointer, camera);
      const hits = engine.raycaster.intersectObjects(hitMeshes, false);
      const visibleHit = hits.find((hit) => {
        let current: THREE.Object3D | null = hit.object;
        while (current) {
          if (!current.visible) return false;
          current = current.parent;
        }
        return true;
      });
      if (visibleHit) {
        const slug = visibleHit.object.userData.pageSlug as string | undefined;
        if (slug) {
          selectRef.current?.(slug);
          return;
        }
      }
      selectRef.current?.(null);
    };
    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointerup", onPointerUp);

    // Resize handling
    const resize = () => {
      const nextWidth = container.clientWidth || 800;
      const nextHeight = container.clientHeight || 480;
      renderer.setSize(nextWidth, nextHeight, false);
      camera.aspect = nextWidth / nextHeight;
      camera.updateProjectionMatrix();
    };
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);

    // Render loop with smooth camera fly-to
    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      if (engine.fly) {
        const fly = engine.fly;
        const t = Math.min(1, (now - fly.start) / fly.duration);
        const eased = easeInOutCubic(t);
        camera.position.lerpVectors(fly.fromPos, fly.toPos, eased);
        controls.target.lerpVectors(fly.fromTarget, fly.toTarget, eased);
        if (t >= 1) engine.fly = null;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    setSceneVersion((value) => value + 1);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      controls.dispose();
      disposeObject3D(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      engineRef.current = null;
    };
  }, [rooms, pages]);

  // -------------------------------------------------------------------------
  // Highlight / selection styling
  // -------------------------------------------------------------------------
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.pinEntries.forEach((entry, slug) => {
      const selected = slug === activeSlug;
      const highlighted = highlightedSet.has(slug);
      const scale = selected ? 1.55 : highlighted ? 1.3 : 1;
      entry.group.scale.setScalar(scale);
      if (selected) {
        entry.coreMat.color.set("#ffffff");
        entry.coreMat.emissive.set("#5eead4");
        entry.coreMat.emissiveIntensity = 1.15;
        entry.glowMat.color.set("#5eead4");
        entry.glow.scale.set(2.1, 2.1, 1);
      } else if (highlighted) {
        entry.coreMat.color.set("#fde68a");
        entry.coreMat.emissive.set("#f59e0b");
        entry.coreMat.emissiveIntensity = 0.95;
        entry.glowMat.color.set("#fbbf24");
        entry.glow.scale.set(1.75, 1.75, 1);
      } else {
        entry.coreMat.color.copy(entry.baseColor);
        entry.coreMat.emissive.copy(entry.baseColor);
        entry.coreMat.emissiveIntensity = 0.55;
        entry.glowMat.color.copy(entry.baseColor);
        entry.glow.scale.set(1.15, 1.15, 1);
      }
    });
  }, [activeSlug, highlightedSet, sceneVersion]);

  // -------------------------------------------------------------------------
  // Floor filter visibility
  // -------------------------------------------------------------------------
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    for (const entry of engine.roomEntries) {
      entry.group.visible = floorFilter === "all" || entry.zoneKey === floorFilter;
    }
    engine.pinEntries.forEach((entry) => {
      entry.group.visible = floorFilter === "all" || entry.zoneKey === floorFilter;
    });
  }, [floorFilter, sceneVersion]);

  // -------------------------------------------------------------------------
  // Camera fly-to selected pin
  // -------------------------------------------------------------------------
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !activeSlug) return;
    const entry = engine.pinEntries.get(activeSlug);
    if (!entry) return;

    if (floorFilter !== "all" && entry.zoneKey !== floorFilter) {
      setFloorFilter("all");
    }

    const flyKey = `${activeSlug}:${focusNonce}`;
    if (lastFlyKeyRef.current === flyKey) return;
    lastFlyKeyRef.current = flyKey;

    const target = entry.position.clone();
    const toPos = target.clone().add(new THREE.Vector3(6.4, 7.6, 8.4));
    engine.fly = {
      fromPos: engine.camera.position.clone(),
      toPos,
      fromTarget: engine.controls.target.clone(),
      toTarget: target,
      start: performance.now(),
      duration: 900,
    };
  }, [activeSlug, focusNonce, floorFilter, sceneVersion]);

  // -------------------------------------------------------------------------
  // Optional .glb 3D scan loading
  // -------------------------------------------------------------------------
  const roomScanUrl = useMemo(
    () => rooms.find((room) => Boolean(room.scanGlbUrl))?.scanGlbUrl ?? null,
    [rooms],
  );
  const scanUrl = localGlbUrl ?? roomScanUrl;
  const scanAvailable = Boolean(scanUrl);

  useEffect(() => {
    if (!localGlbUrl) return;
    return () => {
      if (localGlbUrl.startsWith("blob:")) URL.revokeObjectURL(localGlbUrl);
    };
  }, [localGlbUrl]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;

    if (viewMode !== "scan") {
      engine.floorplanRoot.visible = true;
      engine.glbRoot.visible = false;
      setScanLoading(false);
      return;
    }

    engine.floorplanRoot.visible = false;
    if (!scanUrl) {
      engine.glbRoot.visible = false;
      setScanLoading(false);
      setScanError("No .glb scan is linked to a room yet. Upload one from Rooms & 3D Scan or pick a local .glb file.");
      return;
    }

    if (engine.glbUrl === scanUrl && engine.glbRoot.children.length > 0) {
      engine.glbRoot.visible = true;
      setScanLoading(false);
      setScanError(null);
      return;
    }

    clearGroup(engine.glbRoot);
    engine.glbUrl = null;
    let cancelled = false;
    setScanLoading(true);
    setScanError(null);

    const loader = new GLTFLoader();
    loader.load(
      scanUrl,
      (gltf) => {
        if (cancelled || engineRef.current !== engine) {
          disposeObject3D(gltf.scene);
          return;
        }
        const model = gltf.scene;
        const box = new THREE.Box3().setFromObject(model);
        const size = box.getSize(new THREE.Vector3());
        const maxDimension = Math.max(size.x, size.y, size.z, 0.001);
        const factor = 14 / maxDimension;
        model.scale.setScalar(factor);
        const scaledBox = new THREE.Box3().setFromObject(model);
        const center = scaledBox.getCenter(new THREE.Vector3());
        model.position.x -= center.x;
        model.position.z -= center.z;
        model.position.y -= scaledBox.min.y;

        clearGroup(engine.glbRoot);
        engine.glbRoot.add(model);
        engine.glbRoot.visible = true;
        engine.glbUrl = scanUrl;
        setScanLoading(false);
      },
      undefined,
      (error) => {
        if (cancelled) return;
        setScanLoading(false);
        setScanError(
          error instanceof Error
            ? `Could not load .glb scan: ${error.message}`
            : "Could not load the .glb scan file.",
        );
      },
    );

    return () => {
      cancelled = true;
    };
  }, [viewMode, scanUrl, sceneVersion]);

  function handleGlbFile(file: File | undefined) {
    if (!file) return;
    if (!/\.glb$/i.test(file.name) && file.type !== "model/gltf-binary") {
      setScanError("Choose a binary glTF (.glb) file.");
      return;
    }
    const url = URL.createObjectURL(file);
    setLocalGlbName(file.name);
    setLocalGlbUrl(url);
    setScanError(null);
    setViewMode("scan");
  }

  const selectedPage = useMemo(
    () => (activeSlug ? pages.find((page) => page.slug === activeSlug) ?? null : null),
    [pages, activeSlug],
  );
  const selectedRoom = useMemo(
    () => (selectedPage?.roomId ? rooms.find((room) => room.id === selectedPage.roomId) ?? null : null),
    [rooms, selectedPage],
  );

  return (
    <div className="map-panel">
      <div className="map-toolbar">
        <div className="map-toolbar-group" role="group" aria-label="Floor filter">
          {(["all", "0", "1", "outdoor"] as FloorFilter[]).map((filter) => (
            <button
              key={filter}
              type="button"
              className={`map-btn${floorFilter === filter ? " is-active" : ""}`}
              onClick={() => setFloorFilter(filter)}
            >
              {filter === "all" ? "All" : filter === "outdoor" ? "Outdoor" : `Floor ${filter}`}
            </button>
          ))}
        </div>

        <div className="map-toolbar-group" role="group" aria-label="3D scan options">
          {scanAvailable ? (
            <>
              <button
                type="button"
                className={`map-btn${viewMode === "floorplan" ? " is-active" : ""}`}
                onClick={() => setViewMode("floorplan")}
              >
                Floorplan
              </button>
              <button
                type="button"
                className={`map-btn${viewMode === "scan" ? " is-active" : ""}`}
                onClick={() => setViewMode("scan")}
              >
                3D Scan
              </button>
            </>
          ) : null}
          <label className="map-btn map-file-btn" title="Load a local .glb scan into the scene">
            {localGlbName ? `Scan: ${localGlbName.slice(0, 18)}` : "Load .glb"}
            <input
              type="file"
              accept=".glb,model/gltf-binary"
              className="visually-hidden"
              onChange={(event) => {
                handleGlbFile(event.target.files?.[0]);
                event.target.value = "";
              }}
            />
          </label>
        </div>
      </div>

      <div className="map-stage">
        <div className="map-canvas" ref={containerRef} />

        <div className="map-hint">Drag to orbit · scroll to zoom · click a pin to preview</div>

        {scanLoading ? <div className="map-status">Loading 3D scan…</div> : null}
        {scanError ? <div className="map-status map-status-error">{scanError}</div> : null}

        {selectedPage ? (
          <aside className="map-preview" aria-live="polite">
            <div className="map-preview-top">
              <span className={`cat-badge ${categoryClass(selectedPage.category)}`}>
                {categoryLabel(selectedPage.category)}
              </span>
              <span className={`role-badge ${roleClass(selectedPage.requiredRole)}`}>
                {selectedPage.requiredRole}
              </span>
              <button
                type="button"
                className="map-preview-close"
                aria-label="Close pin preview"
                onClick={() => handleSelect(null)}
              >
                ×
              </button>
            </div>
            <h3>{selectedPage.title}</h3>
            <p>{selectedPage.summary || "No summary written yet."}</p>
            <div className="map-preview-meta">
              <span>
                {isOutdoorPage(selectedPage, selectedRoom)
                  ? "Outdoor"
                  : selectedRoom?.name ?? "Unassigned room"}
              </span>
              <span>{selectedPage.rules.length} rules</span>
              {selectedPage.highlights.length > 0 ? (
                <span>{selectedPage.highlights.length} highlights</span>
              ) : null}
            </div>
            <Link href={`/wiki/${selectedPage.slug}`} className="btn btn-primary btn-sm">
              Open Guide →
            </Link>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
