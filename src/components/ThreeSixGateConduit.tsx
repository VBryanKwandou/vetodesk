"use client";

import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { AgentRole } from "@/lib/desk/types";

interface SixGateProps {
  activeGate?: AgentRole;
  onSelectGate?: (role: AgentRole) => void;
  summary?: {
    rejected: number;
    challenged: number;
    awaitingApproval: number;
    openPositions: number;
  };
}

const GATES: Array<{ role: AgentRole; colorHex: number; x: number; label: string }> = [
  { role: "SCOUT", colorHex: 0x3d414a, x: -5.0, label: "01 SCOUT" },
  { role: "ANALYST", colorHex: 0x1f549e, x: -3.0, label: "02 ANALYST" },
  { role: "SKEPTIC", colorHex: 0xc84b24, x: -1.0, label: "03 SKEPTIC" },
  { role: "RISK", colorHex: 0x9f6000, x: 1.0, label: "04 RISK" },
  { role: "EXECUTOR", colorHex: 0x0f7b53, x: 3.0, label: "05 EXECUTOR" },
  { role: "LOGGER", colorHex: 0x141518, x: 5.0, label: "06 LOGGER" },
];

export default function ThreeSixGateConduit({
  activeGate = "SKEPTIC",
  onSelectGate,
  summary,
}: SixGateProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState<AgentRole>(activeGate);
  const selectedGateRef = useRef<AgentRole>(activeGate);

  useEffect(() => {
    setSelectedLabel(activeGate);
    selectedGateRef.current = activeGate;
  }, [activeGate]);

  useEffect(() => {
    selectedGateRef.current = selectedLabel;
  }, [selectedLabel]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(mq.matches);
    const onChange = () => setReducedMotion(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    const container = containerRef.current;
    if (!container) return;

    let width = container.clientWidth || 640;
    let height = container.clientHeight || 420;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 100);
    camera.position.set(0.6, 3.3, 10.6);
    camera.lookAt(0, -0.1, 0);

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      setReducedMotion(true);
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    const ambient = new THREE.AmbientLight(0xffffff, 1.35);
    scene.add(ambient);
    const dirLight = new THREE.DirectionalLight(0xfff7ed, 1.4);
    dirLight.position.set(6, 10, 8);
    scene.add(dirLight);

    // Base ledger rail
    const railGeo = new THREE.BoxGeometry(11.6, 0.08, 1.8);
    const railMat = new THREE.MeshStandardMaterial({
      color: 0x3d414a,
      roughness: 0.7,
      metalness: 0.15,
      transparent: true,
      opacity: 0.35,
    });
    const rail = new THREE.Mesh(railGeo, railMat);
    rail.position.set(0, -0.95, 0);
    scene.add(rail);

    // Veto deflection chute beneath SKEPTIC & RISK
    const chuteGeo = new THREE.BoxGeometry(4.2, 0.06, 1.2);
    const chuteMat = new THREE.MeshStandardMaterial({
      color: 0xc84b24,
      roughness: 0.5,
      transparent: true,
      opacity: 0.45,
    });
    const chute = new THREE.Mesh(chuteGeo, chuteMat);
    chute.position.set(-0.2, -1.7, 1.15);
    chute.rotation.z = -0.22;
    chute.rotation.x = 0.2;
    scene.add(chute);

    // Six clearing gate frames
    const gateMeshes: Array<{
      role: AgentRole;
      colorHex: number;
      group: THREE.Group;
      ring: THREE.Mesh;
      ringMat: THREE.MeshStandardMaterial;
      paneMat: THREE.MeshStandardMaterial;
      pillarMat: THREE.MeshStandardMaterial;
      geometries: THREE.BufferGeometry[];
    }> = [];
    GATES.forEach((g) => {
      const group = new THREE.Group();
      group.position.set(g.x, 0, 0);

      const pillarGeo = new THREE.BoxGeometry(0.18, 2.2, 0.22);
      const pillarMat = new THREE.MeshStandardMaterial({
        color: g.colorHex,
        roughness: 0.35,
        metalness: 0.25,
      });
      const leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
      leftPillar.position.set(0, 0.1, -0.82);
      const rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
      rightPillar.position.set(0, 0.1, 0.82);

      const lintelGeo = new THREE.BoxGeometry(0.22, 0.18, 1.86);
      const lintel = new THREE.Mesh(lintelGeo, pillarMat);
      lintel.position.set(0, 1.2, 0);

      const paneGeo = new THREE.BoxGeometry(0.05, 1.9, 1.45);
      const paneMat = new THREE.MeshStandardMaterial({
        color: g.colorHex,
        transparent: true,
        opacity: g.role === selectedGateRef.current ? 0.32 : 0.13,
        roughness: 0.2,
      });
      const pane = new THREE.Mesh(paneGeo, paneMat);
      pane.position.set(0, 0.1, 0);

      const ringGeo = new THREE.TorusGeometry(0.32, 0.035, 10, 28);
      const ringMat = new THREE.MeshStandardMaterial({
        color: g.role === selectedGateRef.current ? 0xc84b24 : g.colorHex,
        roughness: 0.3,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(0, 0.1, 0);

      group.add(leftPillar, rightPillar, lintel, pane, ring);
      scene.add(group);
      gateMeshes.push({
        role: g.role,
        colorHex: g.colorHex,
        group,
        ring,
        ringMat,
        paneMat,
        pillarMat,
        geometries: [pillarGeo, lintelGeo, paneGeo, ringGeo],
      });
    });

    // Animated signal blocks moving along the 6-gate conduit
    interface Packet {
      mesh: THREE.Mesh;
      mat: THREE.MeshStandardMaterial;
      progress: number;
      speed: number;
      vetoedAtGate: "NONE" | "SKEPTIC" | "RISK";
    }

    const packetGeo = new THREE.BoxGeometry(0.36, 0.36, 0.36);
    const packets: Packet[] = Array.from({ length: 7 }).map((_, idx) => {
      const vetoedAtGate: Packet["vetoedAtGate"] =
        idx % 3 === 0 ? "SKEPTIC" : idx % 3 === 1 ? "RISK" : "NONE";
      const mat = new THREE.MeshStandardMaterial({
        color: vetoedAtGate === "NONE" ? 0x0f7b53 : 0xc84b24,
        roughness: 0.3,
        metalness: 0.2,
      });
      const mesh = new THREE.Mesh(packetGeo, mat);
      scene.add(mesh);
      return {
        mesh,
        mat,
        progress: (idx / 7) % 1,
        speed: 0.085 + (idx % 3) * 0.012,
        vetoedAtGate,
      };
    });

    let isVisible = true;
    let isTabVisible = document.visibilityState === "visible";
    let dragX = 0;
    let targetYaw = 0.06;
    let isDragging = false;
    let lastClientX = 0;

    const onPointerDown = (e: PointerEvent) => {
      isDragging = true;
      lastClientX = e.clientX;
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!isDragging) return;
      const dx = e.clientX - lastClientX;
      lastClientX = e.clientX;
      dragX = Math.max(-0.45, Math.min(0.45, dragX + dx * 0.003));
      targetYaw = dragX;
    };
    const onPointerUp = () => {
      isDragging = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    const observer = new IntersectionObserver(
      (entries) => {
        isVisible = entries[0]?.isIntersecting ?? true;
      },
      { threshold: 0.05 }
    );
    observer.observe(container);

    const onVisChange = () => {
      isTabVisible = document.visibilityState === "visible";
    };
    document.addEventListener("visibilitychange", onVisChange);

    const onResize = () => {
      if (!container) return;
      width = container.clientWidth || 640;
      height = container.clientHeight || 420;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    let prevTime = performance.now();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, (now - prevTime) / 1000);
      prevTime = now;

      if (!isVisible || !isTabVisible) return;

      // Subtle camera sway + user drag yaw
      const yaw = targetYaw + Math.sin(now * 0.0004) * 0.05;
      camera.position.x = Math.sin(yaw) * 10.6;
      camera.position.z = Math.cos(yaw) * 10.6;
      camera.lookAt(0, -0.1, 0);

      for (const gm of gateMeshes) {
        const isCurrent = gm.role === selectedGateRef.current;
        gm.ring.rotation.x += dt * (isCurrent ? 1.8 : 0.45);
        gm.group.position.y = isCurrent ? Math.sin(now * 0.004) * 0.06 : 0;
        gm.paneMat.opacity = isCurrent ? 0.32 : 0.13;
        gm.ringMat.color.setHex(isCurrent ? 0xc84b24 : gm.colorHex);
      }

      for (const pkt of packets) {
        pkt.progress = (pkt.progress + dt * pkt.speed) % 1;
        const t = pkt.progress;
        // Map t [0..1] across x [-5.8 .. 5.8]
        const x = -5.8 + t * 11.6;
        let y = 0.1;
        let z = 0;

        if (pkt.vetoedAtGate === "SKEPTIC" && x > -1.0) {
          const drop = Math.min(1, (x + 1.0) / 3.0);
          y = 0.1 - drop * 2.1;
          z = drop * 1.65;
          pkt.mat.color.setHex(0xb82937);
        } else if (pkt.vetoedAtGate === "RISK" && x > 1.0) {
          const drop = Math.min(1, (x - 1.0) / 2.8);
          y = 0.1 - drop * 2.0;
          z = drop * 1.55;
          pkt.mat.color.setHex(0x9f6000);
        } else {
          pkt.mat.color.setHex(x > 3.0 ? 0x0f7b53 : 0x1f549e);
        }

        pkt.mesh.position.set(x, y, z);
        pkt.mesh.rotation.x += dt * 1.4;
        pkt.mesh.rotation.y += dt * 1.1;
      }

      renderer.render(scene, camera);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("resize", onResize);
      dom.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      railGeo.dispose();
      railMat.dispose();
      chuteGeo.dispose();
      chuteMat.dispose();
      packetGeo.dispose();
      packets.forEach((p) => p.mat.dispose());
      gateMeshes.forEach((gm) => {
        gm.geometries.forEach((geo) => geo.dispose());
        gm.pillarMat.dispose();
        gm.paneMat.dispose();
        gm.ringMat.dispose();
      });
      renderer.dispose();
    };
  }, [reducedMotion]);

  return (
    <div className="ledger-card relative overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5" style={{ borderColor: "var(--border-hairline)" }}>
        <div className="flex items-center gap-2">
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: "var(--data-cleared)" }}
          />
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider">
            6-Gate Clearing Conduit (Interactive WebGL)
          </span>
        </div>
        <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
          Drag to orbit · Select gate below
        </span>
      </div>

      {reducedMotion ? (
        <div className="flex h-[340px] flex-col justify-center gap-4 p-6">
          <p className="font-mono text-xs uppercase" style={{ color: "var(--ink-muted)" }}>
            Reduced-motion schematic mode
          </p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {GATES.map((g) => (
              <div
                key={g.role}
                className="ledger-sunken p-3 text-center font-mono text-xs font-semibold"
              >
                {g.label}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={containerRef}
          className="h-[340px] w-full cursor-grab active:cursor-grabbing"
          aria-label="Interactive 3D visualization of the six sequential trading desk gates"
        />
      )}

      <div
        className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5"
        style={{
          borderColor: "var(--border-hairline)",
          backgroundColor: "var(--bg-sunken)",
        }}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {GATES.map((g) => {
            const active = selectedLabel === g.role;
            return (
              <button
                key={g.role}
                type="button"
                onClick={() => {
                  setSelectedLabel(g.role);
                  onSelectGate?.(g.role);
                }}
                className="rounded px-2 py-1 font-mono text-[10px] font-semibold uppercase transition-colors"
                style={{
                  backgroundColor: active ? "var(--action-primary)" : "var(--bg-surface)",
                  color: active ? "var(--on-action-primary)" : "var(--ink-secondary)",
                  border: "1px solid var(--border-hairline)",
                }}
              >
                {g.label}
              </button>
            );
          })}
        </div>

        {summary && (
          <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
            <span style={{ color: "var(--data-rejected)" }}>
              VETOED: {summary.rejected + summary.challenged}
            </span>
            <span style={{ color: "var(--data-cleared)" }}>
              CLEARED: {summary.awaitingApproval + summary.openPositions}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
