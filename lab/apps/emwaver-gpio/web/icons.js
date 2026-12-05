// EMWaver GPIO icons: the EMWaver app's set (24 px grid, 1.5 px stroke, currentColor; style.css svg.ico) plus the header.
const P = {
  gpio: '<rect x="3" y="6" width="18" height="12" rx="1.5"/><circle cx="7" cy="10" r="1.2"/><circle cx="10.33" cy="10" r="1.2"/><circle cx="13.67" cy="10" r="1.2"/><circle cx="17" cy="10" r="1.2"/><circle cx="7" cy="14" r="1.2"/><circle cx="10.33" cy="14" r="1.2"/><circle cx="13.67" cy="14" r="1.2"/><circle cx="17" cy="14" r="1.2"/>',
  capture: '<path d="M2.5 16.5h3v-9h3.5v9H12v-9h2.5v9h3.5v-9h3.5"/>',
  settings: '<path d="M4 6h8.5M16.5 6H20M4 12h2.5M10.5 12H20M4 18h10.5M18.5 18H20"/><circle cx="14.5" cy="6" r="2"/><circle cx="8.5" cy="12" r="2"/><circle cx="16.5" cy="18" r="2"/>',
  record: '<circle cx="12" cy="12" r="5.5" style="fill:currentColor;stroke:none"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" style="fill:currentColor;stroke:none"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;
}
