// EMWaver app icons: one set, 24 px grid, 1.5 px stroke, currentColor (style.css: svg.ico).
const P = {
  home: '<path d="M4 10.2 12 4l8 6.2V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z"/>',
  remotes: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><circle cx="12" cy="7" r="1.6"/><path d="M9.75 11.5h1M13.25 11.5h1M9.75 14.75h1M13.25 14.75h1M9.75 18h4.5"/>',
  sampler: '<path d="M2.5 16.5h3v-9h3.5v9H12v-9h2.5v9h3.5v-9h3.5"/>',
  subghz: '<circle cx="12" cy="9.5" r="1.6"/><path d="M12 11.1V21M9 21h6M8.8 6.3a4.5 4.5 0 0 0 0 6.4M15.2 6.3a4.5 4.5 0 0 1 0 6.4M6 3.5a8.5 8.5 0 0 0 0 12M18 3.5a8.5 8.5 0 0 1 0 12"/>',
  packet: '<rect x="3" y="4" width="18" height="5" rx="1"/><rect x="3" y="11" width="18" height="5" rx="1"/><path d="M7.5 4v5M7.5 11v5M4 19.5h16"/>',
  settings: '<path d="M4 6h8.5M16.5 6H20M4 12h2.5M10.5 12H20M4 18h10.5M18.5 18H20"/><circle cx="14.5" cy="6" r="2"/><circle cx="8.5" cy="12" r="2"/><circle cx="16.5" cy="18" r="2"/>',
  record: '<circle cx="12" cy="12" r="5.5" style="fill:currentColor;stroke:none"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" style="fill:currentColor;stroke:none"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;
}
