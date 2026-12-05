// EMWaver RFID icons: the EMWaver app's set (24 px grid, 1.5 px stroke, currentColor; style.css svg.ico).
const P = {
  reader: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><rect x="7.5" y="7" width="9" height="9" rx="1"/><rect x="10" y="9.5" width="4" height="4" rx=".5"/><path d="M8 21v-2M11 21v-2M14 21v-2M17 21v-2"/>',
  card: '<rect x="3" y="5.5" width="18" height="13" rx="1.5"/><path d="M6.5 15h4"/><path d="M14.5 9.5a3 3 0 0 1 0 4M17 8a5.5 5.5 0 0 1 0 7"/>',
  write: '<path d="M4 20h4.5L19 9.5 14.5 5 4 15.5z"/><path d="M12.5 7l4.5 4.5"/>',
  settings: '<path d="M4 6h8.5M16.5 6H20M4 12h2.5M10.5 12H20M4 18h10.5M18.5 18H20"/><circle cx="14.5" cy="6" r="2"/><circle cx="8.5" cy="12" r="2"/><circle cx="16.5" cy="18" r="2"/>',
};

export function icon(name, cls = '') {
  return `<svg class="ico${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${P[name] || ''}</svg>`;
}
