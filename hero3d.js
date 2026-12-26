/*
 * matchfinder® — hero football
 * ---------------------------------------------------------------------------
 * The hero shows a real match ball (assets/hero-ball.webp with a PNG
 * fallback). This module adds a light, GPU-friendly 3D tilt that follows the
 * pointer so the photo feels alive without any WebGL dependency. If the image
 * cannot load, the inline SVG fallback is revealed instead. Motion is skipped
 * for visitors who prefer reduced motion.
 */
window.MF_HERO3D = (function () {
  "use strict";

  var mounted = false;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function mount() {
    if (mounted) return;
    var visual = document.getElementById("heroVisual");
    var ball = document.getElementById("heroBall");
    var img = document.getElementById("heroBallImg");
    var fallback = visual ? visual.querySelector(".ball-fallback") : null;
    if (!visual || !ball || !img) return;
    mounted = true;

    var reduce = false;
    try {
      reduce = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    } catch (e) { reduce = false; }

    function showFallback() {
      visual.classList.add("is-fallback");
      if (fallback) fallback.hidden = false;
    }
    function showPhoto() {
      visual.classList.remove("is-fallback");
      if (fallback) fallback.hidden = true;
    }

    if (img.complete && img.naturalWidth > 0) showPhoto();
    else if (img.complete && img.naturalWidth === 0) showFallback();
    img.addEventListener("load", function () {
      if (img.naturalWidth > 0) showPhoto();
      else showFallback();
    });
    img.addEventListener("error", showFallback);

    if (reduce) return;

    var tx = 0, ty = 0, cx = 0, cy = 0, raf = 0, visible = true;

    function apply() {
      if (cx === 0 && cy === 0) {
        ball.style.transform = "";
        return;
      }
      // Pointer right tilts the ball to the right, pointer up tips it back.
      ball.style.transform =
        "perspective(1100px) rotateX(" + (-cy * 6).toFixed(2) + "deg) rotateY(" + (cx * 8).toFixed(2) + "deg) translateZ(0)";
    }

    function settle(force) {
      if (force) { cx = tx; cy = ty; apply(); return; }
      cx += (tx - cx) * 0.14;
      cy += (ty - cy) * 0.14;
      if (Math.abs(tx - cx) < 0.003 && Math.abs(ty - cy) < 0.003) {
        cx = tx; cy = ty;
        apply();
        if (cx === 0 && cy === 0) visual.classList.remove("is-tilting");
        return;
      }
      apply();
      raf = window.requestAnimationFrame(function () { raf = 0; settle(false); });
    }

    function kick() {
      if (raf) return;
      raf = window.requestAnimationFrame(function () { raf = 0; settle(false); });
    }

    function onPointer(e) {
      if (e.pointerType === "touch" || !visible || document.hidden) return;
      var r = visual.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var nx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      var ny = ((e.clientY - r.top) / r.height - 0.5) * 2;
      tx = clamp(nx, -1, 1);
      ty = clamp(ny, -1, 1);
      visual.classList.add("is-tilting");
      kick();
    }

    function reset() {
      tx = 0; ty = 0;
      visual.classList.add("is-tilting");
      kick();
    }

    window.addEventListener("pointermove", onPointer, { passive: true });
    document.documentElement.addEventListener("pointerleave", reset, { passive: true });
    window.addEventListener("blur", reset);

    if (typeof window.IntersectionObserver === "function") {
      try {
        var io = new window.IntersectionObserver(function (entries) {
          var entry = entries[0];
          visible = !!(entry && entry.isIntersecting);
          if (!visible) {
            if (raf) { window.cancelAnimationFrame(raf); raf = 0; }
            tx = 0; ty = 0; cx = 0; cy = 0;
            ball.style.transform = "";
            visual.classList.remove("is-tilting");
          }
        }, { threshold: 0.02 });
        io.observe(visual);
      } catch (e) { /* ignore */ }
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount, { once: true });
  } else {
    mount();
  }

  return { mount: mount };
})();
