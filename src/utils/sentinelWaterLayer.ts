import L from 'leaflet';

export interface S2SceneItem {
  id: string;
  mgrsTile: string;
  datetime: string;
  cloud: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
}

export interface S2WaterScenesResponse {
  source: string;
  novemberDate: string | null;
  novemberCloudPct: number | null;
  novemberItems: S2SceneItem[];
  currentDate: string | null;
  currentCloudPct: number | null;
  currentItems: S2SceneItem[];
}

export type SatelliteWaterViewMode = 'both' | 'november' | 'current';

export interface SentinelWaterConfig {
  enabled: boolean;
  viewMode: SatelliteWaterViewMode;
  novItems: S2SceneItem[];
  curItems: S2SceneItem[];
}

function tileCenterLonLat(z: number, x: number, y: number): {lat: number; lon: number} {
  const n = Math.pow(2, z);
  const lon = ((x + 0.5) / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n)));
  const lat = (latRad * 180) / Math.PI;
  return {lat, lon};
}

function pickSceneForTile(
  items: S2SceneItem[],
  z: number,
  x: number,
  y: number
): S2SceneItem | null {
  if (!items || items.length === 0) return null;
  const {lat, lon} = tileCenterLonLat(z, x, y);
  const containing = items.filter((item) => {
    const [w, s, e, n] = item.bbox;
    return lon >= w && lon <= e && lat >= s && lat <= n;
  });
  if (containing.length > 0) {
    return containing[0];
  }
  // Fallback: nearest bbox center
  let best = items[0];
  let bestDist = Infinity;
  for (const item of items) {
    const [w, s, e, n] = item.bbox;
    const cx = (w + e) / 2;
    const cy = (s + n) / 2;
    const d = Math.hypot(lon - cx, lat - cy);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best;
}

const sclPixelsCache = new Map<string, Promise<Uint8ClampedArray | null>>();

function fetchSclTilePixels(
  z: number,
  x: number,
  y: number,
  itemId: string
): Promise<Uint8ClampedArray | null> {
  const key = `${itemId}:${z}/${x}/${y}`;
  const cached = sclPixelsCache.get(key);
  if (cached) return cached;

  const promise = new Promise<Uint8ClampedArray | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const ctx = c.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 256, 256);
        resolve(ctx.getImageData(0, 0, 256, 256).data);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = `/api/geo/s2-scl/${z}/${x}/${y}.png?item=${encodeURIComponent(itemId)}`;
  });

  if (sclPixelsCache.size > 260) {
    const first = sclPixelsCache.keys().next().value;
    if (first) sclPixelsCache.delete(first);
  }
  sclPixelsCache.set(key, promise);
  return promise;
}

export class SentinelWaterOverlayLayer extends L.GridLayer {
  private cfg: SentinelWaterConfig;

  constructor(cfg: SentinelWaterConfig, options?: L.GridLayerOptions) {
    super({
      tileSize: 256,
      maxNativeZoom: 13,
      maxZoom: 18,
      minZoom: 6,
      ...options,
    });
    this.cfg = cfg;
  }

  public updateConfig(next: SentinelWaterConfig): void {
    const sameMode = this.cfg.viewMode === next.viewMode;
    const sameEnabled = this.cfg.enabled === next.enabled;
    const sameNov =
      this.cfg.novItems.map((i) => i.id).join(',') ===
      next.novItems.map((i) => i.id).join(',');
    const sameCur =
      this.cfg.curItems.map((i) => i.id).join(',') ===
      next.curItems.map((i) => i.id).join(',');
    this.cfg = next;
    if (!sameMode || !sameEnabled || !sameNov || !sameCur) {
      this.redraw();
    }
  }

  public createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement('canvas');
    const size = this.getTileSize();
    tile.width = size.x;
    tile.height = size.y;

    const cfgSnap = this.cfg;
    if (!cfgSnap.enabled) {
      setTimeout(() => done(undefined, tile), 0);
      return tile;
    }

    const novScene = pickSceneForTile(
      cfgSnap.novItems,
      coords.z,
      coords.x,
      coords.y
    );
    const curScene = pickSceneForTile(
      cfgSnap.curItems,
      coords.z,
      coords.x,
      coords.y
    );

    const needNov =
      (cfgSnap.viewMode === 'both' || cfgSnap.viewMode === 'november') &&
      Boolean(novScene);
    const needCur =
      (cfgSnap.viewMode === 'both' || cfgSnap.viewMode === 'current') &&
      Boolean(curScene);

    if (!needNov && !needCur) {
      setTimeout(() => done(undefined, tile), 0);
      return tile;
    }

    Promise.all([
      needNov && novScene
        ? fetchSclTilePixels(coords.z, coords.x, coords.y, novScene.id)
        : Promise.resolve(null),
      needCur && curScene
        ? fetchSclTilePixels(coords.z, coords.x, coords.y, curScene.id)
        : Promise.resolve(null),
    ])
      .then(([novPixels, curPixels]) => {
        const ctx = tile.getContext('2d');
        if (!ctx || (!novPixels && !curPixels)) {
          done(undefined, tile);
          return;
        }

        const w = tile.width;
        const h = tile.height;
        const out = ctx.createImageData(w, h);
        const outData = out.data;

        for (let i = 0; i < w * h; i++) {
          const p = i * 4;
          const novWater =
            novPixels !== null &&
            novPixels[p + 3] > 128 &&
            novPixels[p] === 6; // ESA Sen2Cor SCL Class 6 = Water
          const curWater =
            curPixels !== null &&
            curPixels[p + 3] > 128 &&
            curPixels[p] === 6;

          if (!novWater && !curWater) continue;

          if (cfgSnap.viewMode === 'november') {
            if (novWater) {
              // Flujo normal (Noviembre): Azul intenso
              outData[p] = 29;
              outData[p + 1] = 78;
              outData[p + 2] = 216;
              outData[p + 3] = 195;
            }
          } else if (cfgSnap.viewMode === 'current') {
            if (curWater) {
              // Agua actual: Celeste claro brillante
              outData[p] = 103;
              outData[p + 1] = 232;
              outData[p + 2] = 249;
              outData[p + 3] = 220;
            }
          } else {
            // Comparativa simultánea
            if (!novWater && curWater) {
              // Expansión / agua actual fuera del cauce normal de noviembre -> Celeste más claro
              outData[p] = 103;
              outData[p + 1] = 232;
              outData[p + 2] = 249;
              outData[p + 3] = 235;
            } else if (novWater && curWater) {
              // Flujo de agua normal (Noviembre + presente hoy) -> Azul normal
              outData[p] = 29;
              outData[p + 1] = 78;
              outData[p + 2] = 216;
              outData[p + 3] = 195;
            } else {
              // Agua presente en noviembre que se retiró -> Azul marino suave
              outData[p] = 30;
              outData[p + 1] = 64;
              outData[p + 2] = 175;
              outData[p + 3] = 135;
            }
          }
        }

        ctx.putImageData(out, 0, 0);
        done(undefined, tile);
      })
      .catch(() => {
        done(undefined, tile);
      });

    return tile;
  }
}
