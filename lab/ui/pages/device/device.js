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
})();
