import { ServerConfig } from '../shared/protocol.ts';

/** Set by the build: the same page runs from our server, from a file, or as a Claude artifact. */
declare const __TARGET__: 'standalone' | 'artifact';

interface Downloads {
  readonly save: (file: { filename: string; data: string }) => Promise<unknown>;
}
interface HotState {
  readonly snapshot?: (read: () => unknown) => void;
  readonly ready?: (start: (data: unknown) => void) => void;
  readonly data?: unknown;
}
interface ArtifactHost {
  readonly use?: (name: string) => Promise<Downloads | null>;
  readonly hot?: HotState;
}

function artifactHost(): ArtifactHost | null {
  if (__TARGET__ !== 'artifact') return null;
  return (window as Window & { readonly claude?: ArtifactHost }).claude ?? null;
}

/** The artifact frame blocks geolocation and printing, so their buttons are left out there. */
export const canLocate = __TARGET__ === 'standalone' && 'geolocation' in navigator;
export const canPrint = __TARGET__ === 'standalone';

export type SaveOutcome = 'saved' | 'copied' | 'failed';

async function copy(text: string): Promise<SaveOutcome> {
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}

/** Runs in the click that asked for the file. Nothing leaves the device. */
export async function saveFile(filename: string, text: string, type: string): Promise<SaveOutcome> {
  if (__TARGET__ === 'artifact') {
    try {
      const downloads = (await artifactHost()?.use?.('downloads')) ?? null;
      if (downloads) {
        await downloads.save({ filename, data: text });
        return 'saved';
      }
    } catch {
      // Declined or unavailable: the clipboard is the next best thing.
    }
    return copy(text);
  }
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Some browsers read the blob only after the click returns.
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
  return 'saved';
}

/** Keeps the plan while a new version of the artifact replaces the page. */
export function startWithState(start: (data: unknown) => void, read: () => unknown): void {
  const hot = artifactHost()?.hot;
  hot?.snapshot?.(read);
  if (hot?.ready) hot.ready(start);
  else start(hot?.data ?? null);
}

/* ---------- What the server offers ---------- */

const NO_SERVER: ServerConfig = { geocoding: false, tiles: false, credits: [] };

/** The server writes its abilities into a meta tag. Opened from a file, the page has none and works offline. */
export function readServerConfig(): ServerConfig {
  const content = document.querySelector<HTMLMetaElement>('meta[name="app-config"]')?.content ?? '';
  if (content === '') return NO_SERVER;
  try {
    const parsed = ServerConfig.safeParse(JSON.parse(content));
    return parsed.success ? parsed.data : NO_SERVER;
  } catch {
    return NO_SERVER;
  }
}
