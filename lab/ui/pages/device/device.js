// The old /device pages' only behaviour, without React: a gallery thumbnail shows its photo in the big frame (and takes
// the selected ring), and the header's Menu button opens the phone nav. <details> stay native.
(() => {
  const ON = ["border-[color:var(--aqua)]", "ring-1", "ring-[color:var(--aqua)]"];
  const OFF = ["border-[color:var(--line)]", "hover:border-[color:var(--nav-hover-border)]"];
  document.addEventListener("click", (e) => {
    const thumb = e.target.closest("button[data-thumb]");
    if (thumb) {
      const gallery = thumb.parentElement.parentElement;
      const main = gallery.querySelector("img[data-main]");
      const img = thumb.querySelector("img");
      if (main && img) main.src = img.getAttribute("src");
      for (const b of gallery.querySelectorAll("button[data-thumb]")) {
        b.classList.remove(...(b === thumb ? OFF : ON));
        b.classList.add(...(b === thumb ? ON : OFF));
      }
      return;
    }
    const menu = e.target.closest('button[aria-controls="mobile-site-nav"]');
    const nav = document.getElementById("mobile-site-nav");
    if (menu && nav) {
      nav.hidden = !nav.hidden;
      menu.setAttribute("aria-expanded", String(!nav.hidden));
    } else if (nav && e.target.closest("#mobile-site-nav a")) {
      nav.hidden = true;
    }
  });

  // Device demo films on /device: muted, looped, loaded only on screen, never on reduced motion or Save-Data.
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches || (navigator.connection && navigator.connection.saveData);
  if (!still) {
    document.querySelectorAll("video[data-dev-film]").forEach((v) => {
      let seen = false;
      const sync = () => {
        const on = seen && !document.hidden;
        if (on) {
          if (!v.src) v.src = v.dataset.devFilm;
          v.play().catch(() => {});
        } else if (v.src && !v.paused) {
          v.pause();
        }
      };
      document.addEventListener("visibilitychange", sync);
      if ("IntersectionObserver" in window) {
        new IntersectionObserver((es) => { seen = es[0].isIntersecting; sync(); }, { rootMargin: "200px 0px" }).observe(v);
      } else {
        seen = true;
      }
      ["pointerdown", "keydown", "touchstart"].forEach((ev) => addEventListener(ev, () => { if (v.paused) sync(); }, { passive: true }));
      sync();
    });
  }
})();
