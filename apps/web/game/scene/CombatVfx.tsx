"use client";

import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";
import type { CombatVfxEvent, CombatVfxProps } from "./types";

const MAX_PARTICLES = 160;
const MAX_RINGS = 24;
const MAX_GLINTS = 8;

interface ParticleSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  scale: number;
  r: number;
  g: number;
  b: number;
}

interface RingSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  startScale: number;
  endScale: number;
  tiltX: number;
  r: number;
  g: number;
  b: number;
}

interface GlintSlot {
  active: boolean;
  age: number;
  life: number;
  x: number;
  y: number;
  z: number;
  maxScaleY: number;
  r: number;
  g: number;
  b: number;
}

// Pre-allocated scratch objects — zero per-frame allocations inside useFrame.
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function createParticlePool(): ParticleSlot[] {
  return Array.from({ length: MAX_PARTICLES }, () => ({
    active: false,
    age: 0,
    life: 0.3,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    gravity: -9.8,
    scale: 0.08,
    r: 1,
    g: 1,
    b: 1,
  }));
}

function createRingPool(): RingSlot[] {
  return Array.from({ length: MAX_RINGS }, () => ({
    active: false,
    age: 0,
    life: 0.25,
    x: 0,
    y: 0,
    z: 0,
    startScale: 0.2,
    endScale: 1.5,
    tiltX: -Math.PI / 2,
    r: 1,
    g: 1,
    b: 1,
  }));
}

function createGlintPool(): GlintSlot[] {
  return Array.from({ length: MAX_GLINTS }, () => ({
    active: false,
    age: 0,
    life: 0.18,
    x: 0,
    y: 0,
    z: 0,
    maxScaleY: 1.8,
    r: 0.13,
    g: 0.83,
    b: 0.93,
  }));
}

export function CombatVfx({ eventsRef }: CombatVfxProps) {
  const particleMeshRef = useRef<THREE.InstancedMesh>(null);
  const ringMeshRef = useRef<THREE.InstancedMesh>(null);
  const glintMeshRef = useRef<THREE.InstancedMesh>(null);

  const particlesRef = useRef<ParticleSlot[]>(createParticlePool());
  const ringsRef = useRef<RingSlot[]>(createRingPool());
  const glintsRef = useRef<GlintSlot[]>(createGlintPool());
  const lastProcessedIdRef = useRef<number>(-1);
  const particleCursorRef = useRef<number>(0);
  const ringCursorRef = useRef<number>(0);
  const glintCursorRef = useRef<number>(0);

  const {
    particleGeo,
    particleMat,
    ringGeo,
    ringMat,
    glintGeo,
    glintMat,
  } = useMemo(() => {
    const pGeo = new THREE.OctahedronGeometry(0.06, 0);
    const pMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const rGeo = new THREE.RingGeometry(0.38, 0.5, 24);
    const rMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const gGeo = new THREE.PlaneGeometry(0.14, 1.0);
    const gMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    return {
      particleGeo: pGeo,
      particleMat: pMat,
      ringGeo: rGeo,
      ringMat: rMat,
      glintGeo: gGeo,
      glintMat: gMat,
    };
  }, []);

  useEffect(() => {
    return () => {
      particleGeo.dispose();
      particleMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      glintGeo.dispose();
      glintMat.dispose();
    };
  }, [particleGeo, particleMat, ringGeo, ringMat, glintGeo, glintMat]);

  const spawnParticle = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    scale: number,
    gravity: number,
    r: number,
    g: number,
    b: number,
  ) => {
    const pool = particlesRef.current;
    const idx = particleCursorRef.current;
    particleCursorRef.current = (idx + 1) % MAX_PARTICLES;
    const p = pool[idx];
    if (!p) return;
    p.active = true;
    p.age = 0;
    p.life = life;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = vx;
    p.vy = vy;
    p.vz = vz;
    p.gravity = gravity;
    p.scale = scale;
    p.r = r;
    p.g = g;
    p.b = b;
  };

  const spawnRing = (
    x: number,
    y: number,
    z: number,
    startScale: number,
    endScale: number,
    life: number,
    tiltX: number,
    r: number,
    g: number,
    b: number,
  ) => {
    const pool = ringsRef.current;
    const idx = ringCursorRef.current;
    ringCursorRef.current = (idx + 1) % MAX_RINGS;
    const ring = pool[idx];
    if (!ring) return;
    ring.active = true;
    ring.age = 0;
    ring.life = life;
    ring.x = x;
    ring.y = y;
    ring.z = z;
    ring.startScale = startScale;
    ring.endScale = endScale;
    ring.tiltX = tiltX;
    ring.r = r;
    ring.g = g;
    ring.b = b;
  };

  const spawnGlint = (
    x: number,
    y: number,
    z: number,
    maxScaleY: number,
    life: number,
    r: number,
    g: number,
    b: number,
  ) => {
    const pool = glintsRef.current;
    const idx = glintCursorRef.current;
    glintCursorRef.current = (idx + 1) % MAX_GLINTS;
    const glint = pool[idx];
    if (!glint) return;
    glint.active = true;
    glint.age = 0;
    glint.life = life;
    glint.x = x;
    glint.y = y;
    glint.z = z;
    glint.maxScaleY = maxScaleY;
    glint.r = r;
    glint.g = g;
    glint.b = b;
  };

  const emitEvent = (ev: CombatVfxEvent) => {
    const dirX = ev.dirX ?? 0;
    const dirZ = ev.dirZ ?? 1;
    const isHammer = ev.weapon === "great_sword";
    const heavyMult = ev.isHeavy ? 1.45 : 1.0;

    switch (ev.type) {
      case "HIT": {
        const count = isHammer ? 18 : 12;
        for (let i = 0; i < count; i++) {
          const spread = (Math.random() - 0.5) * 2.2;
          const speed = (2.8 + Math.random() * 3.8) * heavyMult;
          const vx = (dirX + spread * 0.7) * speed;
          const vy = 1.4 + Math.random() * 3.2;
          const vz = (dirZ + (Math.random() - 0.5) * 1.4) * speed;
          if (isHammer) {
            // Heavier amber sparks + dust puff
            spawnParticle(
              ev.x,
              ev.y,
              ev.z,
              vx,
              vy,
              vz,
              0.32 + Math.random() * 0.16,
              0.12 * heavyMult,
              -11.5,
              0.96,
              0.62,
              0.04,
            );
          } else {
            // White-gold sparks for sword_shield
            spawnParticle(
              ev.x,
              ev.y,
              ev.z,
              vx,
              vy,
              vz,
              0.24 + Math.random() * 0.12,
              0.09 * heavyMult,
              -10.0,
              1.0,
              0.92,
              0.55,
            );
          }
        }
        if (isHammer) {
          // Amber shockwave ring + ground dust puff
          spawnRing(ev.x, 0.08, ev.z, 0.3, 2.2 * heavyMult, 0.28, -Math.PI / 2, 0.96, 0.62, 0.04);
          for (let i = 0; i < 6; i++) {
            const ang = (i / 6) * Math.PI * 2;
            spawnParticle(
              ev.x,
              0.12,
              ev.z,
              Math.cos(ang) * 2.2,
              0.8 + Math.random() * 0.8,
              Math.sin(ang) * 2.2,
              0.38,
              0.18,
              -2.5,
              0.78,
              0.72,
              0.62,
            );
          }
        }
        break;
      }

      case "PARRY": {
        // Sharp expanding cyan (#22d3ee) shock ring + bright vertical glint flash
        spawnRing(ev.x, ev.y, ev.z, 0.25, 2.4, 0.24, -Math.PI / 2, 0.13, 0.83, 0.93);
        spawnGlint(ev.x, ev.y, ev.z, 2.2, 0.18, 0.55, 0.95, 1.0);
        for (let i = 0; i < 10; i++) {
          const ang = (i / 10) * Math.PI * 2;
          const spd = 3.2 + Math.random() * 2.4;
          spawnParticle(
            ev.x,
            ev.y,
            ev.z,
            Math.cos(ang) * spd,
            1.2 + Math.random() * 2.0,
            Math.sin(ang) * spd,
            0.22,
            0.09,
            -8.0,
            0.13,
            0.83,
            0.93,
          );
        }
        break;
      }

      case "BLOCKED": {
        // Compact steel-blue spark cone deflected toward attacker
        for (let i = 0; i < 9; i++) {
          const spd = 2.4 + Math.random() * 2.4;
          const vx = (-dirX + (Math.random() - 0.5) * 0.9) * spd;
          const vy = 0.9 + Math.random() * 1.8;
          const vz = (-dirZ + (Math.random() - 0.5) * 0.9) * spd;
          spawnParticle(
            ev.x,
            ev.y,
            ev.z,
            vx,
            vy,
            vz,
            0.2 + Math.random() * 0.1,
            0.08,
            -9.0,
            0.58,
            0.77,
            0.99,
          );
        }
        break;
      }

      case "GUARD_BREAK": {
        // Wide amber/red (#f59e0b) shattering ring + rising ember burst
        spawnRing(ev.x, ev.y * 0.5 + 0.1, ev.z, 0.35, 3.0, 0.34, -Math.PI / 2, 0.96, 0.62, 0.04);
        for (let i = 0; i < 16; i++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 1.6 + Math.random() * 2.6;
          spawnParticle(
            ev.x,
            ev.y,
            ev.z,
            Math.cos(ang) * spd,
            2.2 + Math.random() * 3.2,
            Math.sin(ang) * spd,
            0.42 + Math.random() * 0.18,
            0.11,
            -3.5,
            0.96,
            0.42,
            0.04,
          );
        }
        break;
      }

      case "DODGE": {
        // Brief translucent speed ring / dash dust trail at origin
        spawnRing(ev.x, 0.08, ev.z, 0.25, 1.35, 0.2, -Math.PI / 2, 0.8, 0.86, 0.94);
        for (let i = 0; i < 6; i++) {
          spawnParticle(
            ev.x + (Math.random() - 0.5) * 0.3,
            0.12,
            ev.z + (Math.random() - 0.5) * 0.3,
            -dirX * (1.2 + Math.random() * 1.4),
            0.4 + Math.random() * 0.7,
            -dirZ * (1.2 + Math.random() * 1.4),
            0.22,
            0.12,
            -1.5,
            0.75,
            0.82,
            0.9,
          );
        }
        break;
      }

      default:
        break;
    }
  };

  useFrame((_state, delta) => {
    const dt = Math.min(delta, 0.05);

    // 1. Consume any new events from eventsRef
    const events = eventsRef.current;
    if (events.length > 0) {
      let maxId = lastProcessedIdRef.current;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (!ev) continue;
        if (ev.id > lastProcessedIdRef.current) {
          emitEvent(ev);
          if (ev.id > maxId) maxId = ev.id;
        }
      }
      lastProcessedIdRef.current = maxId;
    }

    // 2. Update particles
    const pMesh = particleMeshRef.current;
    if (pMesh) {
      const pool = particlesRef.current;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const p = pool[i];
        if (!p || !p.active) {
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          pMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        p.age += dt;
        if (p.age >= p.life) {
          p.active = false;
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          pMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        p.vy += p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        const t = p.age / p.life;
        const s = p.scale * (1 - t);
        _dummy.position.set(p.x, p.y, p.z);
        _dummy.rotation.set(p.age * 8, p.age * 6, 0);
        _dummy.scale.set(s, s, s);
        _dummy.updateMatrix();
        pMesh.setMatrixAt(i, _dummy.matrix);
        _color.setRGB(p.r * (1 - t * 0.4), p.g * (1 - t * 0.4), p.b * (1 - t * 0.4));
        pMesh.setColorAt(i, _color);
      }
      pMesh.instanceMatrix.needsUpdate = true;
      if (pMesh.instanceColor) pMesh.instanceColor.needsUpdate = true;
    }

    // 3. Update rings
    const rMesh = ringMeshRef.current;
    if (rMesh) {
      const pool = ringsRef.current;
      for (let i = 0; i < MAX_RINGS; i++) {
        const r = pool[i];
        if (!r || !r.active) {
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          rMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        r.age += dt;
        if (r.age >= r.life) {
          r.active = false;
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          rMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const t = r.age / r.life;
        const easeOut = 1 - (1 - t) * (1 - t);
        const s = r.startScale + (r.endScale - r.startScale) * easeOut;
        const fade = 1 - t;
        _dummy.position.set(r.x, r.y, r.z);
        _dummy.rotation.set(r.tiltX, 0, 0);
        _dummy.scale.set(s, s, s);
        _dummy.updateMatrix();
        rMesh.setMatrixAt(i, _dummy.matrix);
        _color.setRGB(r.r * fade, r.g * fade, r.b * fade);
        rMesh.setColorAt(i, _color);
      }
      rMesh.instanceMatrix.needsUpdate = true;
      if (rMesh.instanceColor) rMesh.instanceColor.needsUpdate = true;
    }

    // 4. Update vertical parry glints
    const gMesh = glintMeshRef.current;
    if (gMesh) {
      const pool = glintsRef.current;
      for (let i = 0; i < MAX_GLINTS; i++) {
        const g = pool[i];
        if (!g || !g.active) {
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          gMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        g.age += dt;
        if (g.age >= g.life) {
          g.active = false;
          _dummy.position.set(0, -100, 0);
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          gMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        const t = g.age / g.life;
        const sy = g.maxScaleY * Math.sin(t * Math.PI);
        const sx = 1.0 - t * 0.6;
        _dummy.position.set(g.x, g.y, g.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(sx, sy, 1);
        _dummy.updateMatrix();
        gMesh.setMatrixAt(i, _dummy.matrix);
        _color.setRGB(g.r * (1 - t), g.g * (1 - t), g.b * (1 - t));
        gMesh.setColorAt(i, _color);
      }
      gMesh.instanceMatrix.needsUpdate = true;
      if (gMesh.instanceColor) gMesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group>
      <instancedMesh
        ref={particleMeshRef}
        args={[particleGeo, particleMat, MAX_PARTICLES]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={ringMeshRef}
        args={[ringGeo, ringMat, MAX_RINGS]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={glintMeshRef}
        args={[glintGeo, glintMat, MAX_GLINTS]}
        frustumCulled={false}
      />
    </group>
  );
}
