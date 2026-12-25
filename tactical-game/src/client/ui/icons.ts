/** Line drawings for buttons, 24 x 24, made for this project. */
const line = (d: string): string => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICON = {
  menu: line('<path d="M4 6.5h16M4 12h16M4 17.5h10"/>'),
  status: line('<path d="M3 20.5h18M6 17v-5M11 17V5M16 17V9"/>'),
  full: line('<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/>'),
  fire: line('<path d="M9.5 20.5h5M10 20.5v-9l-.6-1.5V8.2C9.4 5.6 10.6 4 12 3c1.4 1 2.6 2.6 2.6 5.2V10l-.6 1.5v9M10 12h4"/>'),
  ads: line('<circle cx="12" cy="12" r="6.5"/><path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5"/><circle cx="12" cy="12" r=".6" fill="currentColor"/>'),
  reload: line('<path d="M19.5 12.5a7.5 7.5 0 1 1-2.3-6M19.5 3.5v4h-4"/><path d="M10 9.5h4v6h-4zM10 12h4"/>'),
  crouch: line('<circle cx="14.5" cy="5.5" r="2"/><path d="M13 9l-4 3.5 4.5 2.5-1 5.5M9 12.5L5.5 16l-1 4.5M13 9l3.5 3 3-1"/>'),
  stand: line('<circle cx="12" cy="4.3" r="2"/><path d="M12 7.5v6.5M12 14l-3 7M12 14l3 7M7.5 11l4.5-3 4.5 3"/>'),
  jump: line('<path d="M5 20.5h14M12 16V4M7 9l5-5 5 5"/>'),
  sprint: line('<circle cx="15" cy="4.5" r="2"/><path d="M13.5 8L9 10.5l3.5 3.5-2 6.5M9 10.5L7 14M12.5 14l4 2.5 1 4M13.5 8l2.5 3h3.5M3 8h3M2.5 11.5h2.5"/>'),
  frag: line('<path d="M12 8.5c3.3 0 5 2.5 5 6s-2 6.5-5 6.5-5-3-5-6.5 1.7-6 5-6zM10 8.5V5h4v3.5M14 5.5l3.5 1.5v3M7.4 12.5h9.2M7.2 16.5h9.6M12 8.5V21"/><circle cx="8" cy="4.5" r="1.7"/>'),
  smoke: line('<path d="M8 11h7v9.5H8zM9.5 11V8h4v3M8 14h7"/><path d="M17.5 9.5c1.5-.5 2-2 1.2-3 .6-1.6-.8-3-2.2-2.6-.8-1-2.5-1-3.2.1"/>'),
  stun: line('<path d="M8.5 9h7v11.5h-7zM10 9V6h4v3M10.5 12.5h.01M13.5 12.5h.01M10.5 15h.01M13.5 15h.01M10.5 17.5h.01M13.5 17.5h.01"/><path d="M19 3v2.5M20.5 6.5H18M4 5l1.7 1.7"/>'),
  he: line('<path d="M8.5 20.5h7V12c0-4-1.5-7-3.5-8.5C10 5 8.5 8 8.5 12zM8.5 16h7M8.5 12h7"/>'),
  shellSmoke: line('<path d="M8.5 20.5h7V12c0-4-1.5-7-3.5-8.5C10 5 8.5 8 8.5 12zM8.5 12h7"/><path d="M10.5 17c0-1 3-.5 3-1.8"/>'),
  illum: line('<path d="M12 9.5v4M12 18.5v2.5M6.5 15h2.5M15 15h2.5M8 19l1.5-1.5M16 19l-1.5-1.5"/><path d="M5 8c0-3 3-5 7-5s7 2 7 5c-2-1-3.5-1-4.7 0-1.5-1-3-1-4.6 0C8.5 7 7 7 5 8zM9.7 8L12 12l2.3-4"/>'),
  charge: line('<rect x="4" y="7" width="11" height="13" rx="1"/><path d="M7 11h5M7 14h5M15 10h2.5a2 2 0 0 0 2-2V3.5M17.5 3.5h4"/>'),
  remote: line('<rect x="7" y="9" width="10" height="12" rx="1.5"/><path d="M12 9V3.5M10 13h4M12 17h.01M15.5 4a4 4 0 0 1 1.5 3M8.5 4A4 4 0 0 0 7 7"/>'),
  mode: line('<path d="M3 9h13l4-1.5v3L16 9M3 9v2.5h9M5 14.5h9v3H5zM14 14.5l3 1.5-3 1.5"/>'),
  door: line('<path d="M4.5 20V11l4.5-7h10v16zM7.2 11H19M9.8 6.5L7.2 11M15 14.5h2"/>'),
  leaf: line('<path d="M6.5 20.5V3.5h10v17M3.5 20.5h17M13.6 12.2v1.4"/>'),
  handbrake: line('<circle cx="12" cy="12" r="6.2"/><path d="M4.6 5.6a9.8 9.8 0 0 0 0 12.8M19.4 5.6a9.8 9.8 0 0 1 0 12.8M10.3 15.4V8.8h2.2a1.95 1.95 0 0 1 0 3.9h-2.2"/>'),
  person: line('<circle cx="12" cy="7" r="3"/><path d="M5.5 20.5c.4-5 3-7.5 6.5-7.5s6.1 2.5 6.5 7.5"/>'),
  shock: line('<circle cx="12" cy="12" r="3.4"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M5.5 18.5l2.1-2.1M16.4 7.6l2.1-2.1"/>'),
  slow: line('<path d="M5.5 5.5l6.5 5 6.5-5M5.5 13l6.5 5 6.5-5"/>'),
  wound: line('<path d="M12 3c3.6 4.7 5.8 7.7 5.8 11a5.8 5.8 0 0 1-11.6 0C6.2 10.7 8.4 7.7 12 3z"/><path d="M12 11.8v4.8M9.6 14.2h4.8"/>'),
  heart: line('<path d="M4 12h4l2-5 3.5 10L16 12h4"/>'),
  ammo: line('<path d="M7 20.5v-9L8.5 7 10 11.5v9zM14 20.5v-9L15.5 7 17 11.5v9z"/>'),
} as const;
export type IconName = keyof typeof ICON;
