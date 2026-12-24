// Shows the pictures of the instruments one below the other: signs, dials, displays, plan of the village.
import '@fontsource/ibm-plex-sans-hebrew/latin-500.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-600.css';
import '@fontsource/ibm-plex-sans-hebrew/latin-700.css';
import { clusterFace, FONT, InfoPanel, NavPanel, plan, RESTING, signAtlas } from '../../src/client/render/dials.ts';
import { generateVillage } from '../../src/shared/village.ts';

const ICONS = ['hazard', 'defrost', 'rear', 'ac', 'recirc', 'fan', 'auto', 'volume', 'power', 'lights', 'start', 'P', 'R', 'N', 'D', '2H', '4H', '4L', 'brake', 'window', 'lock', 'unlock', 'horn', 'plus', 'minus', 'next', 'back', 'ok', 'cruise', 'usb', 'lamp', 'seat', 'left', 'right', 'low', 'high', 'engine', 'battery', 'oil', 'belt', 'door', 'parking', 'heat', 'fuel'];
const w = window as unknown as { ready: boolean; info: unknown };
Promise.all([500, 600, 700].map((x) => document.fonts.load(`${x} 40px ${FONT}`))).then(() => {
  const info = new InfoPanel(300);
  info.draw({ ...RESTING, speed: 42.3, gear: 'D', trip: 3.4 });
  const nav = new NavPanel(512);
  nav.draw({ ...RESTING, heading: 33 }, 140);
  document.body.append(signAtlas(ICONS, 128), clusterFace(1024), info.canvas, nav.canvas, plan(generateVillage(), 768, 150));
  w.info = [...document.fonts].filter((f) => f.status === 'loaded').length;
  w.ready = true;
});
