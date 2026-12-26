// Interactive 3D WebGL canvas for Franky's merino wool cap.
// Built with Three.js: a procedural low-poly cap (crown, panel seams, curved brim) that rotates 360 degrees.

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

function isWebGLAvailable() {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGLRenderingContext &&
      (canvas.getContext("webgl") || canvas.getContext("experimental-webgl")),
    );
  } catch {
    return false;
  }
}

export function Cap3DViewer({
  colorHex = "#faa21f",
  className = "",
}: {
  colorHex?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [webglSupported, setWebglSupported] = useState(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    if (!isWebGLAvailable()) {
      setWebglSupported(false);
      return;
    }

    // Scene & Camera
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(
      45,
      container.clientWidth / container.clientHeight,
      0.1,
      100,
    );
    camera.position.set(0, 1.3, 3.7);
    camera.lookAt(0, -0.3, 0); // Aim below the cap so it clears the drag hint

    // WebGL Renderer
    const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.shadowMap.enabled = false;
    renderer.domElement.style.touchAction = "pan-y";
    renderer.domElement.style.display = "block";
    container.appendChild(renderer.domElement);

    // Group for Cap Mesh
    const capGroup = new THREE.Group();
    scene.add(capGroup);

    // Lighting (Warm Arcade Setup)
    const ambientLight = new THREE.AmbientLight(0xffffff, 1.4);
    scene.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xfff5e6, 2.2);
    dirLight.position.set(3, 4, 3);
    dirLight.castShadow = true;
    scene.add(dirLight);

    const rimLight = new THREE.DirectionalLight(0xfaa21f, 1.2);
    rimLight.position.set(-3, 2, -3);
    scene.add(rimLight);

    // Materials
    const capColor = new THREE.Color(colorHex);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: capColor,
      roughness: 0.85,
      metalness: 0.05,
      flatShading: true, // Retro low-poly arcade look
    });

    bodyMat.side = THREE.DoubleSide; // The open underside shows when tilted

    const trimMat = new THREE.MeshStandardMaterial({
      color: capColor.clone().multiplyScalar(0.75),
      roughness: 0.95,
      metalness: 0.05,
      flatShading: true,
    });

    // Offset so crown + brim spin around their shared center
    const model = new THREE.Group();
    model.position.set(0, -0.4, -0.3);
    capGroup.add(model);

    // 1. Crown, slightly longer front to back
    const crown = new THREE.Group();
    crown.scale.set(1, 0.95, 1.12);
    model.add(crown);
    const domeGeo = new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2);
    crown.add(new THREE.Mesh(domeGeo, bodyMat));

    // 2. Panel seams over the crown
    const seamGeo = new THREE.TorusGeometry(1, 0.014, 6, 32, Math.PI);
    for (const angle of [Math.PI / 6, Math.PI / 2, (Math.PI * 5) / 6]) {
      const seam = new THREE.Mesh(seamGeo, trimMat);
      seam.rotation.y = angle;
      crown.add(seam);
    }

    // 3. Top button
    const buttonGeo = new THREE.SphereGeometry(0.09, 12, 8);
    const buttonMesh = new THREE.Mesh(buttonGeo, trimMat);
    buttonMesh.position.y = 0.97;
    model.add(buttonMesh);

    // 4. Brim: a flat box wrapped around the front of the crown, sides curving down
    const brimGeo = new THREE.BoxGeometry(2, 0.05, 1, 20, 1, 6);
    const brimPos = brimGeo.attributes.position;
    for (let i = 0; i < brimPos.count; i++) {
      const across = brimPos.getX(i); // -1..1, side to side
      const out = brimPos.getZ(i) + 0.5; // 0 at the crown, 1 at the front edge
      const angle = across * 1.25;
      const x = Math.sin(angle) * (0.98 + 0.04 * out);
      const reach = out * Math.sqrt(1 - across * across); // tapers to 0 at both ends
      const z = Math.cos(angle) * 1.1 + reach * 0.75;
      brimPos.setXYZ(i, x, brimPos.getY(i) + 0.03 - reach * (0.08 + 0.3 * x * x), z);
    }
    model.add(new THREE.Mesh(brimGeo, bodyMat));

    // Start at the same three-quarter angle as the product photos
    capGroup.rotation.set(0.15, -0.6, 0);

    // Orbit / Drag Controls
    let targetRotationY = -0.6;
    let targetRotationX = 0.15;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let isPointerDown = false;
    let prevPointerX = 0;
    let prevPointerY = 0;

    const onPointerDown = (e: PointerEvent) => {
      isPointerDown = true;
      setIsDragging(true);
      prevPointerX = e.clientX;
      prevPointerY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!isPointerDown) return;
      const deltaX = e.clientX - prevPointerX;
      const deltaY = e.clientY - prevPointerY;
      targetRotationY += deltaX * 0.008;
      targetRotationX = Math.max(-0.2, Math.min(0.6, targetRotationX + deltaY * 0.008));
      prevPointerX = e.clientX;
      prevPointerY = e.clientY;
    };

    const onPointerUp = () => {
      isPointerDown = false;
      setIsDragging(false);
    };

    const domEl = renderer.domElement;
    domEl.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);

    // Animation Loop
    let reqId: number | undefined;
    let isVisible = true;
    const animate = () => {
      if (!isVisible) {
        reqId = undefined;
        return;
      }

      // Auto rotation when idle
      if (!isPointerDown && !reducedMotion) {
        targetRotationY += 0.006;
      }

      // Smooth damping
      capGroup.rotation.y += (targetRotationY - capGroup.rotation.y) * 0.08;
      capGroup.rotation.x += (targetRotationX - capGroup.rotation.x) * 0.08;

      renderer.render(scene, camera);
      reqId = requestAnimationFrame(animate);
    };

    const visibilityObserver = new IntersectionObserver(
      ([entry]) => {
        isVisible = Boolean(entry?.isIntersecting);
        if (isVisible && reqId === undefined) {
          animate();
        }
      },
      { threshold: 0.01 },
    );
    visibilityObserver.observe(container);
    animate();

    // Resize handler
    const onResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / container.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener("resize", onResize);

    return () => {
      if (reqId !== undefined) cancelAnimationFrame(reqId);
      visibilityObserver.disconnect();
      window.removeEventListener("resize", onResize);
      domEl.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      domeGeo.dispose();
      seamGeo.dispose();
      brimGeo.dispose();
      buttonGeo.dispose();
      bodyMat.dispose();
      trimMat.dispose();
      renderer.dispose();
      if (container.contains(domEl)) {
        container.removeChild(domEl);
      }
    };
  }, [colorHex]);

  if (!webglSupported) {
    return (
      <div
        className={`relative w-full h-[220px] select-none flex flex-col items-center justify-center p-4 border border-dashed border-ink/40 rounded-card checker-bg text-center ${className}`}
        style={{ fontFamily: "var(--font-arcade)" }}
      >
        <span style={{ fontSize: 10, letterSpacing: 1 }} className="font-bold text-ink mb-1">
          3D ACCELERATION OFF
        </span>
        <span style={{ fontSize: 8 }} className="text-charcoal">
          ENABLE WEBGL IN BROWSER TO ROTATE 360°
        </span>
      </div>
    );
  }

  return (
    <div
      className={`relative w-full h-[220px] select-none flex items-center justify-center ${className}`}
    >
      <div
        ref={containerRef}
        className="w-full h-full cursor-grab active:cursor-grabbing touch-pan-y"
        aria-label="3D Interactive Merino Cap Viewer - Drag to rotate"
      />
      <span
        className="absolute bottom-2 text-ink pointer-events-none px-2.5 py-1 bg-cream/90 border border-ink shadow-arcade-sm rounded-btn text-[9px] font-bold tracking-wider"
        style={{ fontFamily: "var(--font-arcade)" }}
      >
        {isDragging ? "● ROTATING 360°" : "◄ DRAG TO ROTATE 360° ►"}
      </span>
    </div>
  );
}
