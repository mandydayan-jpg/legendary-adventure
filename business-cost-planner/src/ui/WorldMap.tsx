import { useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent, type PointerEvent } from 'react';
import type { LocationSelection } from '../engine/schema.ts';
import { allCities, urbanRadius, type City } from '../geo/gazetteer.ts';
import { geodesicCircle, type LatLon } from '../geo/geodesy.ts';
import {
  clampView,
  fitBounds,
  fitCircle,
  landPath,
  pan,
  placeLabels,
  projectLand,
  scaleBar,
  tilesFor,
  toPoint,
  toScreen,
  zoomAt,
  type Land,
  type LabelRequest,
  type Pixel,
  type Size,
  type View,
} from '../geo/mapview.ts';
import { boundsOf, centerOf, countryOutlines } from '../geo/outlines.ts';
import { countryName } from '../geo/names.ts';
import { chainOf, cityLabel, curatedOf, curatedPlaces } from '../geo/places.ts';
import { Credits } from './controls.tsx';
import { distance } from './format.ts';
import type { Credit } from '../shared/protocol.ts';

export interface MapPin {
  readonly id: string;
  readonly text: string;
  readonly location: LocationSelection;
  readonly active: boolean;
}

interface WorldMapProps {
  readonly pins: readonly MapPin[];
  /** Null when no location is chosen yet. */
  readonly selection: LocationSelection | null;
  readonly tiles: boolean;
  readonly credits: readonly Credit[];
  readonly onPick: (point: LatLon) => void;
}

const WORLD: View = { x: 0.52, y: 0.4, zoom: 0 };
const DRAG_THRESHOLD = 5;
const KEY_STEP = 60;
/** Street tiles say more than outlines from this zoom on. */
const TILE_ZOOM = 6;

let landCache: readonly Land[] | undefined;
const land = (): readonly Land[] => (landCache ??= projectLand(countryOutlines()));

function viewOf(selection: LocationSelection | null, size: Size): View {
  if (!selection) return clampView(WORLD, size);
  if (selection.radius_m !== null) return fitCircle(selection, selection.radius_m, size);
  if (selection.precision === 'country') {
    const box = boundsOf(selection.country);
    return box ? fitBounds(box, size) : fitCircle(selection, 200_000, size);
  }
  if (selection.precision === 'region') return fitCircle(selection, 250_000, size);
  if (selection.precision === 'neighborhood') return fitCircle(selection, 2500, size);
  if (selection.precision === 'city') return fitCircle(selection, cityRadius(selection), size);
  return fitCircle(selection, 1500, size);
}

function cityRadius({ place_id: id }: LocationSelection): number {
  const curated = curatedPlaces().find((place) => place.id === id);
  if (curated) return curated.radius_m;
  const city = allCities().find((entry) => `g-${entry.id}` === id);
  return Math.max(3000, city ? urbanRadius(city.population) : 10_000);
}

const isVisible = ({ x, y }: Pixel, { width, height }: Size): boolean => x >= 0 && x <= width && y >= 0 && y <= height;

/** Smaller cities appear as the view comes closer. */
const smallestCity = (zoom: number): number => (zoom >= 10 ? 0 : zoom >= 8 ? 40_000 : zoom >= 6 ? 200_000 : zoom >= 4.5 ? 900_000 : Number.POSITIVE_INFINITY);

/** A curated city may stand for several gazetteer rows. Its name goes on the main one; Jaffa stays Jaffa. */
function labelOf(city: City): string {
  const curated = curatedOf(city);
  return curated?.rows[0] === city.id ? curated.name : cityLabel(city);
}

function labelsFor(view: View, size: Size): readonly LabelRequest[] {
  if (view.zoom < 4.5) {
    return land().flatMap(({ code, shapes }): (LabelRequest & { area: number })[] => {
      const center = code === '' ? null : centerOf(code);
      if (!center) return [];
      const area = Math.max(...shapes.map((shape) => (shape.east - shape.west) * (shape.south - shape.north)));
      // A label needs a country wide enough to hold it at this zoom.
      return area * 4 ** view.zoom < 0.012 ? [] : [{ id: code, text: countryName(code), ...center, dot: false, area }];
    }).toSorted((a, b) => b.area - a.area);
  }
  const districts: LabelRequest[] =
    view.zoom < 11.5
      ? []
      : curatedPlaces()
          .filter((place) => place.scope === 'neighborhood')
          .map((place) => ({ id: place.id, text: place.name, lat: place.lat, lon: place.lon, dot: false }));
  const threshold = smallestCity(view.zoom);
  const cities = allCities()
    .filter((city) => city.population >= threshold && isVisible(toScreen(city, view, size), size))
    // Neighbourhoods with data are drawn as areas with their own names.
    .filter((city) => curatedOf(city)?.scope !== 'neighborhood')
    .toSorted((a, b) => b.population - a.population)
    .map((city): LabelRequest => ({ id: city.id, text: labelOf(city), lat: city.lat, lon: city.lon, dot: true }));
  return [...districts, ...cities];
}

const ringPath = (center: LatLon, radius: number, view: View, size: Size): string => {
  const middle = toScreen(center, view, size);
  // Drawn around the centre's own position, so a ring across the date line stays whole.
  const points = geodesicCircle(center, radius).map((point) => {
    const { x, y } = toScreen(point, view, size);
    const world = 256 * 2 ** view.zoom;
    const nearest = x - Math.round((x - middle.x) / world) * world;
    return `${nearest.toFixed(1)},${y.toFixed(1)}`;
  });
  return `M${points.join('L')}Z`;
};

export function WorldMap({ pins, selection, tiles, credits, onPick }: WorldMapProps): JSX.Element {
  const helpId = useId();
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 640, height: 420 });
  const [view, setView] = useState<View>(() => viewOf(selection, { width: 640, height: 420 }));
  const [shown, setShown] = useState({ selection, size });
  const [picked, setPicked] = useState<LatLon | null>(null);
  const [byKeyboard, setByKeyboard] = useState(false);

  // A location chosen elsewhere brings the map to it; a click on the map leaves the view alone.
  if (shown.selection !== selection || shown.size !== size) {
    const own = picked !== null && selection?.lat === picked.lat && selection.lon === picked.lon && selection.radius_m === shown.selection?.radius_m;
    setShown({ selection, size });
    setView(own && shown.size === size ? view : viewOf(selection, size));
  }

  useEffect(() => {
    const element = frame.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize((old) => (old.width === width && old.height === height ? old : { width, height }));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  // Ctrl or a pinch on a trackpad zooms; a plain wheel keeps scrolling the page.
  useEffect(() => {
    const element = frame.current;
    if (!element) return undefined;
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const anchor = { x: event.clientX - box.left, y: event.clientY - box.top };
      const step = Math.max(-1, Math.min(1, -event.deltaY / 120));
      setView((current) => zoomAt(current, step * 0.6, anchor, size));
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
    };
  }, [size]);

  /* Pointers: one drags, two pinch, and a press without movement chooses a point. */
  const pointers = useRef(new Map<number, Pixel>());
  const travelled = useRef(0);

  const position = (event: PointerEvent): Pixel => {
    const box = frame.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const pick = (pixel: Pixel): void => {
    const { lat, lon } = toPoint(pixel, view, size);
    const point = { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
    setPicked(point);
    onPick(point);
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    if (pointers.current.size === 0) travelled.current = 0;
    pointers.current.set(event.pointerId, position(event));
    event.currentTarget.setPointerCapture(event.pointerId);
    setByKeyboard(false);
  };
  const onPointerMove = (event: PointerEvent): void => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const now = position(event);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, now);
    travelled.current += Math.hypot(now.x - before.x, now.y - before.y);
    if (other) {
      const zoom = Math.log2(Math.max(1, Math.hypot(now.x - other.x, now.y - other.y)) / Math.max(1, Math.hypot(before.x - other.x, before.y - other.y)));
      const middle = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 };
      travelled.current += DRAG_THRESHOLD;
      setView((current) => pan(zoomAt(current, zoom, middle, size), (now.x - before.x) / 2, (now.y - before.y) / 2, size));
    } else if (travelled.current > DRAG_THRESHOLD) {
      setView((current) => pan(current, now.x - before.x, now.y - before.y, size));
    }
  };
  const onPointerUp = (event: PointerEvent): void => {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size === 0 && travelled.current <= DRAG_THRESHOLD) pick(position(event));
  };

  const center = { x: size.width / 2, y: size.height / 2 };
  const zoomBy = (delta: number): void => {
    setView((current) => zoomAt(current, delta, center, size));
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    const moves: Readonly<Record<string, readonly [number, number]>> = {
      ArrowUp: [0, KEY_STEP],
      ArrowDown: [0, -KEY_STEP],
      ArrowLeft: [KEY_STEP, 0],
      ArrowRight: [-KEY_STEP, 0],
    };
    const move = moves[event.key];
    if (move) setView((current) => pan(current, move[0], move[1], size));
    else if (event.key === '+' || event.key === '=') zoomBy(1);
    else if (event.key === '-') zoomBy(-1);
    else if (event.key === 'Enter' || event.key === ' ') pick(center);
    else return;
    event.preventDefault();
    setByKeyboard(true);
  };

  const showTiles = tiles && view.zoom >= TILE_ZOOM;
  const drawing = useMemo(() => {
    const country = selection?.country;
    const paths = land().map((entry) => ({ code: entry.code, path: landPath(entry, view, size) }));
    return {
      rest: paths.filter(({ code }) => code !== country).map(({ path }) => path).join(''),
      own: paths.filter(({ code }) => code === country).map(({ path }) => path).join(''),
    };
  }, [selection?.country, view, size]);
  const labels = useMemo(() => placeLabels(labelsFor(view, size), view, size, 26), [view, size]);
  const pinned = pins.map((pin) => toScreen(pin.location, view, size));
  /** A name gives way to a pin at the same spot. */
  const labelOffset = ({ x, y, dot }: Pixel & { readonly dot: boolean }): number =>
    pinned.some((pin) => Math.abs(pin.x - x) < 40 && Math.abs(pin.y - y) < 14) ? 26 : dot ? 16 : 4;
  const zones = view.zoom < 11 ? [] : curatedPlaces().filter((place) => place.scope === 'neighborhood');
  const radius = selection?.radius_m ?? null;
  const bar = scaleBar(view, 90);
  const activePlace = selection ? chainOf(selection.place_id, selection.country)[0]?.name : undefined;

  return (
    <div className="map">
      {/* The map is a widget with keys of its own. Every place can also be reached through the search field. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={frame}
        className="map-frame"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        role="application"
        aria-roledescription="מפה"
        aria-label={activePlace === undefined ? 'מפת העולם' : `מפה, מסומן: ${activePlace}`}
        aria-describedby={helpId}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => {
          setByKeyboard(false);
        }}
      >
        <svg width={size.width} height={size.height} viewBox={`0 0 ${String(size.width)} ${String(size.height)}`} aria-hidden="true">
          {showTiles ? (
            tilesFor(view, size).map((tile) => (
              <image
                key={tile.key}
                href={`/api/tiles/${String(tile.z)}/${String(tile.column)}/${String(tile.row)}`}
                x={tile.x}
                y={tile.y}
                width={tile.size + 0.5}
                height={tile.size + 0.5}
              />
            ))
          ) : (
            <>
              <path className="map-land" d={drawing.rest} />
              <path className="map-land map-land-own" d={drawing.own} />
            </>
          )}
          {zones.map((zone) => (
            <path key={zone.id} className="map-zone" d={ringPath(zone, zone.radius_m, view, size)} />
          ))}
          {!showTiles &&
            labels.map((label) => (
              <g key={label.id}>
                {label.dot && <circle className="map-dot" cx={label.x} cy={label.y} r={2} />}
                <text className={label.dot ? 'map-label' : 'map-label map-label-area'} x={label.x} y={label.y + labelOffset(label)}>
                  {label.text}
                </text>
              </g>
            ))}
          {selection && radius !== null && <path className="map-radius" d={ringPath(selection, radius, view, size)} />}
          {pins.map((pin) => {
            const at = toScreen(pin.location, view, size);
            return (
              <g key={pin.id} className={pin.active ? 'map-pin map-pin-active' : 'map-pin'} transform={`translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`}>
                <circle r={pin.active ? 9 : 8} />
                {pins.length > 1 && <text y={4}>{pin.text}</text>}
              </g>
            );
          })}
          {byKeyboard && (
            <path className="map-cross" d={`M${String(center.x - 14)},${String(center.y)}h28M${String(center.x)},${String(center.y - 14)}v28`} />
          )}
        </svg>
      </div>
      <div className="map-zoom">
        <button type="button" aria-label="התקרבות" onClick={() => { zoomBy(1); }}>
          <span aria-hidden="true">+</span>
        </button>
        <button type="button" aria-label="התרחקות" onClick={() => { zoomBy(-1); }}>
          <span aria-hidden="true">−</span>
        </button>
      </div>
      <div className="map-scale" aria-hidden="true">
        <span ref={(element) => { element?.style.setProperty('inline-size', `${bar.pixels.toFixed(0)}px`); }} />
        {distance(bar.meters)}
      </div>
      <p className="map-note" id={helpId}>
        {showTiles ? <Credits credits={credits} /> : 'מפת מתאר, ללא רחובות'}. לחצו על המפה כדי לסמן נקודה; גררו כדי להזיז.
        <span className="visually-hidden"> במקלדת: חצים להזזה, פלוס ומינוס לזום, Enter לסימון מרכז המפה.</span>
      </p>
    </div>
  );
}
