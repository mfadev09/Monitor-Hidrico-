import express from 'express';
import path from 'path';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DmhStationReading {
  id: string;
  station: string;
  river: string;
  date: string;
  levelM: number | null;
  variationCm: number | null;
  minHistory: string;
  maxHistory: string;
  code: string;
  gaugeZeroMsnm: number | null;
  estimatedWaterMsnm: number | null;
  alertStatus: 'Crítico' | 'Alerta' | 'Normal' | 'Bajo';
}

interface StationMeta {
  gaugeZeroMsnm: number;
  alertM: number;
  criticalM: number;
  lat: number;
  lon: number;
}

const KNOWN_STATION_META: Record<string, StationMeta> = {
  'bahía negra': {gaugeZeroMsnm: 73.0, alertM: 4.5, criticalM: 5.5, lat: -20.228, lon: -58.172},
  'bahia negra': {gaugeZeroMsnm: 73.0, alertM: 4.5, criticalM: 5.5, lat: -20.228, lon: -58.172},
  'fuerte olimpo': {gaugeZeroMsnm: 71.0, alertM: 5.0, criticalM: 6.0, lat: -21.038, lon: -57.874},
  'isla margarita': {gaugeZeroMsnm: 70.5, alertM: 5.0, criticalM: 6.0, lat: -21.69, lon: -57.9},
  'vallemi': {gaugeZeroMsnm: 65.5, alertM: 5.5, criticalM: 6.5, lat: -22.16, lon: -57.96},
  'concepción': {gaugeZeroMsnm: 57.5, alertM: 5.0, criticalM: 6.5, lat: -23.406, lon: -57.441},
  'concepcion': {gaugeZeroMsnm: 57.5, alertM: 5.0, criticalM: 6.5, lat: -23.406, lon: -57.441},
  'puerto antequera': {gaugeZeroMsnm: 55.5, alertM: 5.0, criticalM: 6.5, lat: -24.085, lon: -57.202},
  'rosario': {gaugeZeroMsnm: 54.5, alertM: 5.0, criticalM: 6.5, lat: -24.442, lon: -57.143},
  'asunción': {gaugeZeroMsnm: 52.8, alertM: 4.5, criticalM: 5.5, lat: -25.276, lon: -57.641},
  'asuncion': {gaugeZeroMsnm: 52.8, alertM: 4.5, criticalM: 5.5, lat: -25.276, lon: -57.641},
  'ita enramada': {gaugeZeroMsnm: 52.2, alertM: 4.5, criticalM: 5.5, lat: -25.351, lon: -57.641},
  'villeta': {gaugeZeroMsnm: 51.5, alertM: 4.5, criticalM: 5.5, lat: -25.509, lon: -57.568},
  'alberdi': {gaugeZeroMsnm: 44.5, alertM: 5.5, criticalM: 7.0, lat: -26.188, lon: -58.144},
  'pilar': {gaugeZeroMsnm: 40.5, alertM: 6.5, criticalM: 8.0, lat: -26.867, lon: -58.306},
  'humaitá': {gaugeZeroMsnm: 39.5, alertM: 5.5, criticalM: 6.5, lat: -27.053, lon: -58.554},
  'humaita': {gaugeZeroMsnm: 39.5, alertM: 5.5, criticalM: 6.5, lat: -27.053, lon: -58.554},
  'encarnación': {gaugeZeroMsnm: 73.0, alertM: 9.0, criticalM: 10.2, lat: -27.335, lon: -55.867},
  'encarnacion': {gaugeZeroMsnm: 73.0, alertM: 9.0, criticalM: 10.2, lat: -27.335, lon: -55.867},
  'coratei': {gaugeZeroMsnm: 53.5, alertM: 4.5, criticalM: 5.5, lat: -27.434, lon: -56.976},
  'panchito lópez': {gaugeZeroMsnm: 54.0, alertM: 4.5, criticalM: 5.5, lat: -27.367, lon: -56.667},
};

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/--&gt;/g, '→')
    .replace(/-->/g, '→')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseDmhHtml(html: string): DmhStationReading[] {
  const stations: DmhStationReading[] = [];
  const sectionRegex = /<h3>\s*([^<]+?)\s*<\/h3>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/gi;
  let secMatch: RegExpExecArray | null;

  while ((secMatch = sectionRegex.exec(html)) !== null) {
    const rawRiver = stripTags(secMatch[1]);
    const tbody = secMatch[2];
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRegex.exec(tbody)) !== null) {
      const rowHtml = rowMatch[1];
      const cellMatches = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)];
      if (cellMatches.length < 6) continue;

      const station = stripTags(cellMatches[0][1]);
      if (!station) continue;
      const date = stripTags(cellMatches[1][1]);
      const levelRaw = stripTags(cellMatches[2][1]);
      const varHtml = cellMatches[3][1];
      const varRaw = stripTags(varHtml);
      const minHistory = stripTags(cellMatches[4][1]);
      const maxHistory = stripTags(cellMatches[5][1]);

      const codeMatch = (cellMatches[6]?.[1] ?? rowHtml).match(/code=(\d+)/);
      const code = codeMatch ? codeMatch[1] : normalizeText(station).replace(/\s+/g, '-');

      const levelNumMatch = levelRaw.match(/-?\d+(?:[.,]\d+)?/);
      const levelM = levelNumMatch ? parseFloat(levelNumMatch[0].replace(',', '.')) : null;

      const varNumMatch = varRaw.match(/-?\d+/);
      let variationCm: number | null = varNumMatch ? parseInt(varNumMatch[0], 10) : null;
      if (variationCm !== null && /arrow-down/i.test(varHtml) && variationCm > 0) {
        variationCm = -variationCm;
      }

      const key = normalizeText(station);
      const meta = KNOWN_STATION_META[key];
      const gaugeZeroMsnm = meta ? meta.gaugeZeroMsnm : null;
      const estimatedWaterMsnm =
        gaugeZeroMsnm !== null && levelM !== null
          ? Number((gaugeZeroMsnm + levelM).toFixed(2))
          : null;

      let alertStatus: DmhStationReading['alertStatus'] = 'Normal';
      if (levelM !== null) {
        const crit = meta?.criticalM ?? 5.5;
        const alert = meta?.alertM ?? 4.5;
        if (levelM >= crit) alertStatus = 'Crítico';
        else if (levelM >= alert) alertStatus = 'Alerta';
        else if (levelM < 1.0) alertStatus = 'Bajo';
      }

      stations.push({
        id: `${normalizeText(rawRiver).replace(/\s+/g, '-')}-${code}`,
        station,
        river: rawRiver,
        date,
        levelM,
        variationCm,
        minHistory,
        maxHistory,
        code,
        gaugeZeroMsnm,
        estimatedWaterMsnm,
        alertStatus,
      });
    }
  }

  return stations;
}

interface DmhCacheEntry {
  fetchedAt: number;
  stations: DmhStationReading[];
}

let dmhCache: DmhCacheEntry | null = null;
const DMH_CACHE_TTL_MS = 10 * 60 * 1000;

interface GlofasCacheEntry {
  fetchedAt: number;
  payload: unknown;
}
const glofasCache = new Map<string, GlofasCacheEntry>();
const GLOFAS_CACHE_TTL_MS = 15 * 60 * 1000;

async function fetchDmhStations(): Promise<{
  stations: DmhStationReading[];
  fetchedAt: string;
  cached: boolean;
}> {
  const now = Date.now();
  if (dmhCache && now - dmhCache.fetchedAt < DMH_CACHE_TTL_MS) {
    return {
      stations: dmhCache.stations,
      fetchedAt: new Date(dmhCache.fetchedAt).toISOString(),
      cached: true,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const resp = await fetch(
      'https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php',
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'GEO-Lab-Paraguay-Hydrology/1.0',
          Accept: 'text/html,application/xhtml+xml',
        },
      }
    );
    if (!resp.ok) {
      throw new Error(`DMH respondió HTTP ${resp.status}`);
    }
    const html = await resp.text();
    const stations = parseDmhHtml(html);
    if (stations.length === 0) {
      throw new Error('No se encontraron filas hidrométricas en el portal DMH');
    }
    dmhCache = {fetchedAt: now, stations};
    return {
      stations,
      fetchedAt: new Date(now).toISOString(),
      cached: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  const port = 3000;
  app.set('trust proxy', 1);

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  app.get('/api/hydrology/dmh', async (_req, res) => {
    try {
      const data = await fetchDmhStations();
      res.json({
        source: 'DMH / DINAC Paraguay (Estaciones Convencionales)',
        sourceUrl: 'https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php',
        ...data,
      });
    } catch (err) {
      if (dmhCache) {
        res.json({
          source: 'DMH / DINAC Paraguay (Caché reciente)',
          sourceUrl: 'https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php',
          stations: dmhCache.stations,
          fetchedAt: new Date(dmhCache.fetchedAt).toISOString(),
          cached: true,
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Error al consultar el portal de la DMH';
      res.status(502).json({error: message});
    }
  });

  app.get('/api/hydrology/glofas', async (req, res) => {
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);

    if (
      !Number.isFinite(latRaw) ||
      !Number.isFinite(lonRaw) ||
      latRaw < -28.5 ||
      latRaw > -18.5 ||
      lonRaw < -63.5 ||
      lonRaw > -53.5
    ) {
      res.status(400).json({
        error: 'Coordenadas fuera de los límites válidos para Paraguay',
      });
      return;
    }

    const lat = Number(latRaw.toFixed(3));
    const lon = Number(lonRaw.toFixed(3));
    const cacheKey = `${lat},${lon}`;
    const now = Date.now();
    const hit = glofasCache.get(cacheKey);
    if (hit && now - hit.fetchedAt < GLOFAS_CACHE_TTL_MS) {
      res.json(hit.payload);
      return;
    }

    // Query a 5-point local cross (~5 km spacing) so urban coordinates snap to the main river channel cell
    const probeOffsets = [
      [0, 0],
      [0, -0.05],
      [0, 0.05],
      [-0.05, 0],
      [0.05, 0],
    ];
    const lats = probeOffsets.map(([dLat]) => (lat + dLat).toFixed(4)).join(',');
    const lons = probeOffsets.map(([, dLon]) => (lon + dLon).toFixed(4)).join(',');

    const url = new URL('https://flood-api.open-meteo.com/v1/flood');
    url.searchParams.set('latitude', lats);
    url.searchParams.set('longitude', lons);
    url.searchParams.set(
      'daily',
      'river_discharge,river_discharge_mean,river_discharge_max'
    );
    url.searchParams.set('past_days', '7');
    url.searchParams.set('forecast_days', '14');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const resp = await fetch(url.toString(), {
        signal: controller.signal,
        headers: {'User-Agent': 'GEO-Lab-Paraguay-Hydrology/1.0'},
      });
      if (!resp.ok) {
        throw new Error(`Open-Meteo Flood API respondió HTTP ${resp.status}`);
      }
      const rawJson = (await resp.json()) as unknown;
      const candidates = Array.isArray(rawJson) ? rawJson : [rawJson];

      let best = candidates[0] as {
        latitude: number;
        longitude: number;
        elevation?: number;
        daily: {
          time: string[];
          river_discharge: Array<number | null>;
          river_discharge_mean?: Array<number | null>;
          river_discharge_max?: Array<number | null>;
        };
      };
      let bestScore = -1;

      for (const item of candidates) {
        const cand = item as typeof best;
        const series = cand?.daily?.river_discharge ?? [];
        const maxFlow = series.reduce<number>(
          (acc, v) => (typeof v === 'number' && v > acc ? v : acc),
          0
        );
        if (maxFlow > bestScore) {
          bestScore = maxFlow;
          best = cand;
        }
      }

      if (!best?.daily?.time) {
        throw new Error('Respuesta sin serie diaria de caudal en GloFAS');
      }

      const times = best.daily.time;
      const discharges = best.daily.river_discharge ?? [];
      const means = best.daily.river_discharge_mean ?? [];
      const maxes = best.daily.river_discharge_max ?? [];

      const todayIso = new Date().toISOString().slice(0, 10);
      let todayIdx = times.indexOf(todayIso);
      if (todayIdx === -1) {
        todayIdx = Math.min(7, times.length - 1);
      }

      const series = times.map((date, idx) => ({
        date,
        dischargeM3s: discharges[idx] ?? null,
        meanM3s: means[idx] ?? null,
        maxM3s: maxes[idx] ?? null,
        isForecast: idx > todayIdx,
      }));

      const currentDischargeM3s = series[todayIdx]?.dischargeM3s ?? null;
      const prevDischargeM3s = todayIdx > 0 ? series[todayIdx - 1]?.dischargeM3s : null;
      const forecastPeakM3s = series
        .slice(todayIdx)
        .reduce<number | null>((acc, pt) => {
          if (pt.dischargeM3s === null) return acc;
          return acc === null || pt.dischargeM3s > acc ? pt.dischargeM3s : acc;
        }, null);

      const payload = {
        source: 'Copernicus GloFAS v4 · Open-Meteo Flood API',
        gridLat: best.latitude,
        gridLon: best.longitude,
        gridElevationM: best.elevation ?? null,
        todayDate: times[todayIdx] ?? todayIso,
        currentDischargeM3s,
        prevDischargeM3s,
        forecastPeakM3s,
        series,
        fetchedAt: new Date(now).toISOString(),
      };

      glofasCache.set(cacheKey, {fetchedAt: now, payload});
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error al consultar GloFAS Flood API';
      res.status(502).json({error: message});
    } finally {
      clearTimeout(timeout);
    }
  });

  // Official Paraguay ADM2 District Boundaries (INE / DGEEC via geoBoundaries)
  interface GeoFeature {
    type: 'Feature';
    properties: {
      shapeName?: string;
      shapeID?: string;
      shapeGroup?: string;
      shapeType?: string;
      [key: string]: unknown;
    };
    geometry: {
      type: 'Polygon' | 'MultiPolygon';
      coordinates: unknown;
    };
  }

  interface GeoDistrictCache {
    fetchedAt: number;
    sourceUrl: string;
    features: Array<{
      feature: GeoFeature;
      normName: string;
      centerLat: number;
      centerLon: number;
      minLat: number;
      maxLat: number;
      minLon: number;
      maxLon: number;
    }>;
  }

  let geoDistrictCache: GeoDistrictCache | null = null;
  const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const FALLBACK_PRY_ADM2_GJ =
    'https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/PRY/ADM2/geoBoundaries-PRY-ADM2_simplified.geojson';

  const extractPolygonRings = (geom: GeoFeature['geometry']): number[][][] => {
    if (geom.type === 'Polygon') {
      return geom.coordinates as number[][][];
    }
    const multi = geom.coordinates as number[][][][];
    return multi.flat();
  };

  const pointInRing = (lon: number, lat: number, ring: number[][]): boolean => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect =
        yi > lat !== yj > lat &&
        lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const pointInGeoFeature = (
    lon: number,
    lat: number,
    geom: GeoFeature['geometry']
  ): boolean => {
    if (geom.type === 'Polygon') {
      const rings = geom.coordinates as number[][][];
      if (rings.length === 0 || !pointInRing(lon, lat, rings[0])) return false;
      for (let i = 1; i < rings.length; i++) {
        if (pointInRing(lon, lat, rings[i])) return false;
      }
      return true;
    }
    const polys = geom.coordinates as number[][][][];
    for (const rings of polys) {
      if (rings.length > 0 && pointInRing(lon, lat, rings[0])) {
        let inHole = false;
        for (let i = 1; i < rings.length; i++) {
          if (pointInRing(lon, lat, rings[i])) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return true;
      }
    }
    return false;
  };

  async function loadParaguayDistrictsGeo(): Promise<GeoDistrictCache> {
    const now = Date.now();
    if (geoDistrictCache && now - geoDistrictCache.fetchedAt < GEO_CACHE_TTL_MS) {
      return geoDistrictCache;
    }

    let gjUrl = FALLBACK_PRY_ADM2_GJ;
    const metaCtrl = new AbortController();
    const metaTimer = setTimeout(() => metaCtrl.abort(), 8000);
    try {
      const metaResp = await fetch(
        'https://www.geoboundaries.org/api/current/gbOpen/PRY/ADM2/',
        {
          signal: metaCtrl.signal,
          headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
        }
      );
      if (metaResp.ok) {
        const metaJson = (await metaResp.json()) as {
          simplifiedGeometryGeoJSON?: string;
          gjDownloadURL?: string;
        };
        if (metaJson.simplifiedGeometryGeoJSON) {
          gjUrl = metaJson.simplifiedGeometryGeoJSON;
        }
      }
    } catch {
      // Fall back to snapshot URL
    } finally {
      clearTimeout(metaTimer);
    }

    const gjCtrl = new AbortController();
    const gjTimer = setTimeout(() => gjCtrl.abort(), 18000);
    try {
      const gjResp = await fetch(gjUrl, {
        signal: gjCtrl.signal,
        headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
      });
      if (!gjResp.ok) {
        throw new Error(`geoBoundaries respondió HTTP ${gjResp.status}`);
      }
      const fc = (await gjResp.json()) as {features?: GeoFeature[]};
      const rawFeatures = fc.features ?? [];
      if (rawFeatures.length === 0) {
        throw new Error('GeoJSON sin polígonos distritales');
      }

      const indexed = rawFeatures.map((feature) => {
        const rings = extractPolygonRings(feature.geometry);
        let minLat = 90;
        let maxLat = -90;
        let minLon = 180;
        let maxLon = -180;
        for (const ring of rings) {
          for (const [x, y] of ring) {
            if (x < minLon) minLon = x;
            if (x > maxLon) maxLon = x;
            if (y < minLat) minLat = y;
            if (y > maxLat) maxLat = y;
          }
        }
        const normName = normalizeText(String(feature.properties?.shapeName ?? '')).replace(
          /[^a-z0-9]+/g,
          ' '
        ).trim();
        return {
          feature,
          normName,
          centerLat: (minLat + maxLat) / 2,
          centerLon: (minLon + maxLon) / 2,
          minLat,
          maxLat,
          minLon,
          maxLon,
        };
      });

      geoDistrictCache = {
        fetchedAt: now,
        sourceUrl: gjUrl,
        features: indexed,
      };
      return geoDistrictCache;
    } finally {
      clearTimeout(gjTimer);
    }
  }

  app.get('/api/geo/district', async (req, res) => {
    const nameRaw = typeof req.query.name === 'string' ? req.query.name : '';
    const altRaw = typeof req.query.alt === 'string' ? req.query.alt : '';
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);

    if (
      !Number.isFinite(latRaw) ||
      !Number.isFinite(lonRaw) ||
      latRaw < -28.5 ||
      latRaw > -18.5 ||
      lonRaw < -63.5 ||
      lonRaw > -53.5
    ) {
      res.status(400).json({error: 'Coordenadas fuera de Paraguay'});
      return;
    }

    try {
      const cache = await loadParaguayDistrictsGeo();
      const normQuery = normalizeText(nameRaw).replace(/[^a-z0-9]+/g, ' ').trim();
      const normAlt = normalizeText(altRaw).replace(/[^a-z0-9]+/g, ' ').trim();

      // 1. Exact normalized name match (disambiguated by proximity if multiple)
      const exactMatches = cache.features.filter(
        (item) =>
          (normQuery && item.normName === normQuery) ||
          (normAlt && item.normName === normAlt)
      );

      let chosen: (typeof cache.features)[number] | undefined = exactMatches[0];
      if (exactMatches.length > 1 && chosen) {
        chosen = exactMatches.reduce((best, cand) => {
          const dBest = Math.hypot(best.centerLat - latRaw, best.centerLon - lonRaw);
          const dCand = Math.hypot(cand.centerLat - latRaw, cand.centerLon - lonRaw);
          return dCand < dBest ? cand : best;
        });
      }

      // 2. Spatial point-in-polygon fallback (handles spelling variations like Salto del Guairá / San Pedro del Ycuamandiyú)
      if (!chosen) {
        chosen = cache.features.find(
          (item) =>
            latRaw >= item.minLat &&
            latRaw <= item.maxLat &&
            lonRaw >= item.minLon &&
            lonRaw <= item.maxLon &&
            pointInGeoFeature(lonRaw, latRaw, item.feature.geometry)
        );
      }

      // 3. Nearest centroid fallback inside Paraguay
      if (!chosen && cache.features.length > 0) {
        chosen = cache.features.reduce((best, cand) => {
          const dBest = Math.hypot(best.centerLat - latRaw, best.centerLon - lonRaw);
          const dCand = Math.hypot(cand.centerLat - latRaw, cand.centerLon - lonRaw);
          return dCand < dBest ? cand : best;
        });
      }

      if (!chosen) {
        res.status(404).json({error: 'Distrito no encontrado'});
        return;
      }

      res.json({
        source: 'INE / DGEEC Paraguay (geoBoundaries ADM2)',
        shapeName: chosen.feature.properties?.shapeName ?? nameRaw,
        feature: chosen.feature,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error al cargar límite distrital';
      res.status(502).json({error: message});
    }
  });

  // Same-origin proxy for AWS Terrarium SRTM elevation PNG tiles (allows CORS-free pixel elevation decoding)
  const terrariumTileCache = new Map<string, {fetchedAt: number; buf: Buffer}>();
  const TERRARIUM_MAX_TILES = 300;

  app.get('/api/geo/terrarium/:z/:x/:y.png', async (req, res) => {
    const z = Number.parseInt(req.params.z, 10);
    const x = Number.parseInt(req.params.x, 10);
    const y = Number.parseInt(req.params.y, 10);

    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 5 ||
      z > 15 ||
      x < 0 ||
      y < 0 ||
      x >= 1 << z ||
      y >= 1 << z
    ) {
      res.status(400).send('Invalid tile coordinates');
      return;
    }

    const key = `${z}/${x}/${y}`;
    const hit = terrariumTileCache.get(key);
    if (hit) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(hit.buf);
      return;
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const upstream = await fetch(
        `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
        {signal: ctrl.signal}
      );
      if (!upstream.ok) {
        res.status(upstream.status).send('Tile unavailable');
        return;
      }
      const arrayBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (terrariumTileCache.size >= TERRARIUM_MAX_TILES) {
        const oldestKey = terrariumTileCache.keys().next().value;
        if (oldestKey) terrariumTileCache.delete(oldestKey);
      }
      terrariumTileCache.set(key, {fetchedAt: Date.now(), buf});
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).send('Upstream elevation tile error');
    } finally {
      clearTimeout(timer);
    }
  });

  // Real building footprints (OpenStreetMap via Overpass) for Paraguay districts
  interface RealBuildingFootprint {
    id: string;
    centerLat: number;
    centerLon: number;
    areaM2: number;
    unitsEstimated: number;
    vertices: Array<{lat: number; lon: number}>;
  }

  interface BuildingsCacheEntry {
    fetchedAt: number;
    buildings: RealBuildingFootprint[];
  }

  const buildingsCache = new Map<string, BuildingsCacheEntry>();
  const BUILDINGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const OVERPASS_ENDPOINTS = [
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ];

  function computeFootprintMetrics(
    geom: Array<{lat: number; lon: number}>
  ): {centerLat: number; centerLon: number; areaM2: number} {
    const n = geom.length;
    if (n < 3) return {centerLat: 0, centerLon: 0, areaM2: 0};
    let sumLat = 0;
    let sumLon = 0;
    for (const pt of geom) {
      sumLat += pt.lat;
      sumLon += pt.lon;
    }
    const centerLat = sumLat / n;
    const centerLon = sumLon / n;

    let shoelace = 0;
    for (let i = 0; i < n; i++) {
      const a = geom[i];
      const b = geom[(i + 1) % n];
      const ax = (a.lon - centerLon) * 100620;
      const ay = (a.lat - centerLat) * 110780;
      const bx = (b.lon - centerLon) * 100620;
      const by = (b.lat - centerLat) * 110780;
      shoelace += ax * by - bx * ay;
    }
    const areaM2 = Math.round(Math.abs(shoelace) / 2);
    return {centerLat, centerLon, areaM2};
  }

  app.get('/api/geo/buildings', async (req, res) => {
    const south = Number(req.query.south);
    const west = Number(req.query.west);
    const north = Number(req.query.north);
    const east = Number(req.query.east);

    if (
      !Number.isFinite(south) ||
      !Number.isFinite(west) ||
      !Number.isFinite(north) ||
      !Number.isFinite(east) ||
      south >= north ||
      west >= east ||
      south < -28.5 ||
      north > -18.5 ||
      west < -63.5 ||
      east > -53.5
    ) {
      res.status(400).json({error: 'Bounding box inválido para Paraguay'});
      return;
    }

    // Clamp query window around box center to max ~0.07° (~7.7 km) to keep responses fast
    const midLat = (south + north) / 2;
    const midLon = (west + east) / 2;
    const halfLat = Math.min(0.035, (north - south) / 2);
    const halfLon = Math.min(0.035, (east - west) / 2);
    const qSouth = Number((midLat - halfLat).toFixed(3));
    const qNorth = Number((midLat + halfLat).toFixed(3));
    const qWest = Number((midLon - halfLon).toFixed(3));
    const qEast = Number((midLon + halfLon).toFixed(3));

    const cacheKey = `${qSouth},${qWest},${qNorth},${qEast}`;
    const now = Date.now();
    const hit = buildingsCache.get(cacheKey);
    if (hit && now - hit.fetchedAt < BUILDINGS_CACHE_TTL_MS) {
      res.json({
        source: 'OpenStreetMap (Overpass) · Huellas Edificadas Reales',
        bbox: [qWest, qSouth, qEast, qNorth],
        count: hit.buildings.length,
        buildings: hit.buildings,
        cached: true,
      });
      return;
    }

    const query = `[out:json][timeout:14];way["building"](${qSouth},${qWest},${qNorth},${qEast});out 2000 geom;`;
    let parsedElements: Array<{
      id: number;
      geometry?: Array<{lat: number; lon: number}>;
    }> | null = null;
    let lastError = 'No se pudo consultar huellas edificadas';

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 16000);
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          },
          body: new URLSearchParams({data: query}).toString(),
        });
        if (!resp.ok) {
          lastError = `Overpass HTTP ${resp.status}`;
          continue;
        }
        const json = (await resp.json()) as {
          elements?: Array<{
            id: number;
            geometry?: Array<{lat: number; lon: number}>;
          }>;
        };
        if (Array.isArray(json.elements)) {
          parsedElements = json.elements;
          break;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Timeout de red';
      } finally {
        clearTimeout(timer);
      }
    }

    if (!parsedElements) {
      res.status(502).json({error: lastError});
      return;
    }

    const buildings: RealBuildingFootprint[] = [];
    for (const el of parsedElements) {
      const rawGeom = el.geometry;
      if (!rawGeom || rawGeom.length < 3) continue;
      // Simplify slightly if a huge building has many vertices
      const vertices =
        rawGeom.length > 14
          ? rawGeom.filter((_, idx) => idx % 2 === 0 || idx === rawGeom.length - 1)
          : rawGeom;
      const {centerLat, centerLon, areaM2} = computeFootprintMetrics(vertices);
      if (areaM2 < 12) continue;
      buildings.push({
        id: `osm-bldg-${el.id}`,
        centerLat: Number(centerLat.toFixed(6)),
        centerLon: Number(centerLon.toFixed(6)),
        areaM2,
        unitsEstimated: Math.max(1, Math.round(areaM2 / 115)),
        vertices: vertices.map((v) => ({
          lat: Number(v.lat.toFixed(6)),
          lon: Number(v.lon.toFixed(6)),
        })),
      });
    }

    if (buildingsCache.size >= 80) {
      const oldest = buildingsCache.keys().next().value;
      if (oldest) buildingsCache.delete(oldest);
    }
    buildingsCache.set(cacheKey, {fetchedAt: now, buildings});

    res.json({
      source: 'OpenStreetMap (Overpass) · Huellas Edificadas Reales',
      bbox: [qWest, qSouth, qEast, qNorth],
      count: buildings.length,
      buildings,
      cached: false,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
