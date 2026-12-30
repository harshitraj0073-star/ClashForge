"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { SwingTrailProps } from "./types";

const SEGMENTS = 14;
const ARC_SPAN = Math.PI * 0.85;
const LIGHT_SLOT_COLORS = {
  0: new THREE.Color("#38bdf8"),
  1: new THREE.Color("#fbbf24"),
} as const;
const HEAVY_SLOT_COLORS = {
  0: new THREE.Color("#f97316"), // Bright orange
  1: new THREE.Color("#ef4444"), // Bright crimson
} as const;

/**
 * Procedural tapered curved arc ribbon oriented along the fighter's facing direction
 * during ATTACK_ACTIVE. Zero per-frame allocations; clean unmount disposal.
 */
export function SwingTrail({ slot, stateRef }: SwingTrailProps) {
  const meshRef = useRef<THREE.Mesh>(null);

  const { geometry, material } = useMemo(() => {
    const vertexCount = (SEGMENTS + 1) * 2;
    const positions = new Float32Array(vertexCount * 3);
    const indices: number[] = [];

    for (let i = 0; i < SEGMENTS; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);

    const color = slot === 0 ? "#38bdf8" : "#fbbf24";
    const mat = new THREE.MeshBasicMaterial({
      color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
      blending: THREE.NormalBlending, // additive washes out on bright sunlit sandstone
      depthWrite: false,
      toneMapped: false,
    });

    return { geometry: geo, material: mat };
  }, [slot]);

  useEffect(() => {
    return () => {
      geometry.dispose();
      material.dispose();
    };
  }, [geometry, material]);

  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const f = stateRef.current;
    // Unarmed iron_gauntlets punches do not render a floating blade ribbon
    const isActive = f.action === "ATTACK_ACTIVE" && f.weapon !== "iron_gauntlets";
    mesh.visible = isActive;
    if (!isActive) return;

    // Track fighter position and facing (local +X aligns with facing when rotation.y = -facing)
    mesh.position.set(f.x, 1.05, f.z);
    mesh.rotation.y = -f.facing;

    const isHeavy = f.activeAttack === "heavy";
    material.color.copy(isHeavy ? HEAVY_SLOT_COLORS[slot] : LIGHT_SLOT_COLORS[slot]);
    material.opacity = isHeavy ? 0.94 : 0.85;

    const isGreatSword = f.weapon === "great_sword";
    const isBattleAxe = f.weapon === "battle_axe";
    const outerRadius = isGreatSword ? 1.95 : isBattleAxe ? 1.65 : 1.35;
    const baseWidth = isGreatSword ? 0.54 : isBattleAxe ? 0.4 : 0.3;
    const maxWidth = isHeavy ? baseWidth * 1.25 : baseWidth;

    const posAttr = geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;

    for (let i = 0; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS;
      const angle = -ARC_SPAN * 0.5 + t * ARC_SPAN;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      // Taper from 0 at tail (t=0) to full width near head (t=0.85), then slight taper at tip
      const taper = Math.sin(t * Math.PI * 0.92);
      const innerR = outerRadius - maxWidth * taper;

      const idx = i * 6;
      arr[idx] = cos * innerR;
      arr[idx + 1] = 0;
      arr[idx + 2] = sin * innerR;

      arr[idx + 3] = cos * outerRadius;
      arr[idx + 4] = 0;
      arr[idx + 5] = sin * outerRadius;
    }

    posAttr.needsUpdate = true;
  });

  return <mesh ref={meshRef} geometry={geometry} material={material} visible={false} frustumCulled={false} />;
}
