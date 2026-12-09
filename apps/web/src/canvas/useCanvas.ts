/**
 * Gemeinsame Canvas-Infrastruktur: Größe/DPI, Zeichenschleife, Zoom und
 * Verschieben der Ansicht. Werkzeuge erhalten Zeigerereignisse in
 * Weltkoordinaten.
 */
import { useCallback, useEffect, useRef } from "react";
import { Viewport, type Vec } from "./viewport";

export interface PointerInfo {
  screen: Vec;
  world: Vec;
  button: number;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  /** Finger input, so tools can use bigger hit areas. */
  touch: boolean;
}

export interface CanvasHandlers {
  draw(ctx: CanvasRenderingContext2D, vp: Viewport): void;
  onPointerDown?(e: PointerInfo): void;
  onPointerMove?(e: PointerInfo): void;
  onPointerUp?(e: PointerInfo): void;
  /** A touch drag was interrupted; drop it without applying. */
  onPointerCancel?(): void;
  onDoubleClick?(e: PointerInfo): void;
  onViewportChange?(vp: Viewport): void;
  /**
   * Opts the canvas into touch gestures and says what a one-finger drag does:
   * 'pan' moves the view, 'tool' drags like a mouse, 'aim' moves the preview and clicks on release.
   */
  onTouchDrag?(start: PointerInfo): "pan" | "tool" | "aim";
  /** Touch acts as if Shift were held (taps toggle, drags add a selection box). */
  touchShift?(): boolean;
  /** Mausrad für Werkzeuge; liefert true, wenn das Rad verbraucht wurde (dann kein Zoom). */
  onWheel?(e: PointerInfo & { deltaY: number }): boolean;
  /** Liefert true, solange jedes Bild neu gezeichnet werden soll (Animation). */
  animating?(): boolean;
  /** Wird bei laufender Animation einmal je Bild mit der Zeit seit dem letzten Bild aufgerufen. */
  onFrame?(dtS: number): void;
}

export function useCanvas(handlers: CanvasHandlers) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const vpRef = useRef(new Viewport());
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const dirty = useRef(true);

  // Stabile Identität: wird in Effekt-Abhängigkeiten verwendet.
  const requestDraw = useCallback(() => {
    dirty.current = true;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const vp = vpRef.current;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    let panning: { x: number; y: number } | null = null;
    let spaceDown = false;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      vp.width = rect.width;
      vp.height = rect.height;
      dirty.current = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    let last = performance.now();
    const loop = () => {
      const now = performance.now();
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      if (handlersRef.current.animating?.()) {
        handlersRef.current.onFrame?.(dt);
        dirty.current = true;
      }
      if (dirty.current) {
        dirty.current = false;
        const dpr = window.devicePixelRatio || 1;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, vp.width, vp.height);
        handlersRef.current.draw(ctx, vp);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    const info = (e: PointerEvent | MouseEvent): PointerInfo => {
      const rect = canvas.getBoundingClientRect();
      const screen = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      return {
        screen,
        world: vp.toWorld(screen),
        button: e.button,
        shift:
          e.shiftKey ||
          ("pointerType" in e &&
            e.pointerType === "touch" &&
            !!handlersRef.current.touchShift?.()),
        ctrl: e.ctrlKey || e.metaKey,
        alt: e.altKey,
        touch: "pointerType" in e && e.pointerType === "touch",
      };
    };

    // Touch: nothing acts on finger-down, so a second finger can still turn it into a pinch.
    const fingers = new Map<number, Vec>();
    let gesture: {
      id: number;
      start: PointerInfo;
      at: Vec;
      mode: "wait" | "pan" | "tool" | "aim" | "done";
    } | null = null;
    const isTouch = (e: PointerEvent) =>
      e.pointerType === "touch" && !!handlersRef.current.onTouchDrag;
    const local = (e: PointerEvent): Vec => {
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };
    const changed = () => {
      handlersRef.current.onViewportChange?.(vp);
      dirty.current = true;
    };
    const touchDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, local(e));
      if (fingers.size === 1)
        gesture = {
          id: e.pointerId,
          start: info(e),
          at: local(e),
          mode: "wait",
        };
      else if (gesture) {
        if (gesture.mode === "tool") handlersRef.current.onPointerCancel?.();
        gesture.mode = "done";
      }
    };
    const touchMove = (e: PointerEvent) => {
      const before = fingers.get(e.pointerId);
      if (!before) return;
      const now = local(e);
      if (fingers.size >= 2) {
        const pair = () => {
          const [a, b] = [...fingers.values()] as [Vec, Vec];
          return {
            mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            dist: Math.hypot(a.x - b.x, a.y - b.y),
          };
        };
        const p = pair();
        fingers.set(e.pointerId, now);
        const q = pair();
        vp.panBy(q.mid.x - p.mid.x, q.mid.y - p.mid.y);
        if (p.dist > 0) vp.zoomAt(q.mid, q.dist / p.dist);
        changed();
        return;
      }
      fingers.set(e.pointerId, now);
      const g = gesture;
      if (!g || g.id !== e.pointerId || g.mode === "done") return;
      if (g.mode === "wait") {
        if (Math.hypot(now.x - g.start.screen.x, now.y - g.start.screen.y) < 10)
          return;
        handlersRef.current.onPointerMove?.(g.start);
        g.mode = handlersRef.current.onTouchDrag!(g.start);
        if (g.mode === "tool") handlersRef.current.onPointerDown?.(g.start);
      }
      if (g.mode === "pan") {
        vp.panBy(now.x - g.at.x, now.y - g.at.y);
        changed();
      } else handlersRef.current.onPointerMove?.(info(e));
      g.at = now;
      dirty.current = true;
    };
    const touchEnd = (e: PointerEvent, cancelled: boolean) => {
      if (!fingers.delete(e.pointerId)) return;
      const g = gesture;
      if (!g || g.id !== e.pointerId) return;
      gesture = null;
      const h = handlersRef.current;
      if (cancelled) {
        if (g.mode === "tool") h.onPointerCancel?.();
      } else if (g.mode === "tool") h.onPointerUp?.(info(e));
      else if (g.mode === "wait" || g.mode === "aim") {
        const at = g.mode === "wait" ? g.start : info(e);
        h.onPointerMove?.(at);
        h.onPointerDown?.(at);
        h.onPointerUp?.(at);
      }
      dirty.current = true;
    };
    const onCancel = (e: PointerEvent) => touchEnd(e, true);

    const onDown = (e: PointerEvent) => {
      canvas.focus();
      if (isTouch(e)) return touchDown(e);
      if (e.button === 1 || e.button === 2 || (e.button === 0 && spaceDown)) {
        panning = { x: e.clientX, y: e.clientY };
        canvas.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      canvas.setPointerCapture(e.pointerId);
      handlersRef.current.onPointerDown?.(info(e));
      dirty.current = true;
    };
    const onMove = (e: PointerEvent) => {
      if (isTouch(e)) return touchMove(e);
      if (panning) {
        vp.panBy(e.clientX - panning.x, e.clientY - panning.y);
        panning = { x: e.clientX, y: e.clientY };
        handlersRef.current.onViewportChange?.(vp);
        dirty.current = true;
        return;
      }
      handlersRef.current.onPointerMove?.(info(e));
      dirty.current = true;
    };
    const onUp = (e: PointerEvent) => {
      if (isTouch(e)) return touchEnd(e, false);
      if (canvas.hasPointerCapture(e.pointerId))
        canvas.releasePointerCapture(e.pointerId);
      if (panning) {
        panning = null;
        return;
      }
      handlersRef.current.onPointerUp?.(info(e));
      dirty.current = true;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // Umschalt + Rad liefert in manchen Browsern deltaX statt deltaY
      // Zeilen- bzw. Seitenmodus (z. B. Firefox) in Pixel umrechnen
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 100 : 1;
      if (
        handlersRef.current.onWheel?.({
          ...info(e),
          deltaY: (e.deltaY || e.deltaX) * unit,
        })
      ) {
        dirty.current = true;
        return;
      }
      const rect = canvas.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      vp.zoomAt({ x: e.clientX - rect.left, y: e.clientY - rect.top }, factor);
      handlersRef.current.onViewportChange?.(vp);
      dirty.current = true;
    };
    const onDbl = (e: MouseEvent) =>
      handlersRef.current.onDoubleClick?.(info(e));
    const onContext = (e: MouseEvent) => e.preventDefault();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && document.activeElement === canvas) {
        spaceDown = true;
        canvas.style.cursor = "grab";
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        spaceDown = false;
        canvas.style.cursor = "";
      }
    };

    if (handlersRef.current.onTouchDrag) canvas.style.touchAction = "none";
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDbl);
    canvas.addEventListener("contextmenu", onContext);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDbl);
      canvas.removeEventListener("contextmenu", onContext);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);

  return { canvasRef, viewport: vpRef.current, requestDraw };
}
