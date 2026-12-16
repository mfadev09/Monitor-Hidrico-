export interface ParsedBuildingFootprint {
  id: string;
  centerLat: number;
  centerLon: number;
  areaM2: number;
  unitsEstimated: number;
  vertices: Array<{lat: number; lon: number}>;
}

function computePolygonMetrics(
  vertices: Array<{lat: number; lon: number}>
): {centerLat: number; centerLon: number; areaM2: number} {
  const n = vertices.length;
  if (n < 3) return {centerLat: 0, centerLon: 0, areaM2: 0};
  let sumLat = 0;
  let sumLon = 0;
  for (const v of vertices) {
    sumLat += v.lat;
    sumLon += v.lon;
  }
  const centerLat = sumLat / n;
  const centerLon = sumLon / n;

  let shoelace = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const ax = (a.lon - centerLon) * 100620;
    const ay = (a.lat - centerLat) * 110780;
    const bx = (b.lon - centerLon) * 100620;
    const by = (b.lat - centerLat) * 110780;
    shoelace += ax * by - bx * ay;
  }
  return {
    centerLat: Number(centerLat.toFixed(6)),
    centerLon: Number(centerLon.toFixed(6)),
    areaM2: Math.round(Math.abs(shoelace) / 2),
  };
}

function parseRingCoords(
  ring: unknown
): Array<{lat: number; lon: number}> | null {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const pts: Array<{lat: number; lon: number}> = [];
  const step = ring.length > 16 ? 2 : 1;
  for (let i = 0; i < ring.length; i += step) {
    const coord = ring[i];
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const lon = Number(coord[0]);
    const lat = Number(coord[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      pts.push({lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6))});
    }
  }
  return pts.length >= 3 ? pts : null;
}

function parseGeoJsonBuildings(
  rawText: string,
  maxCount: number
): ParsedBuildingFootprint[] {
  const parsed = JSON.parse(rawText) as {
    type?: string;
    features?: Array<{
      id?: string | number;
      properties?: Record<string, unknown>;
      geometry?: {type?: string; coordinates?: unknown} | null;
    }>;
  };
  const features = Array.isArray(parsed.features) ? parsed.features : [];
  const results: ParsedBuildingFootprint[] = [];

  for (let i = 0; i < features.length && results.length < maxCount; i++) {
    const feat = features[i];
    const geom = feat?.geometry;
    if (!geom) continue;

    const conf = Number(feat.properties?.confidence ?? 1);
    if (Number.isFinite(conf) && conf < 0.6) continue;

    let outerRing: unknown = null;
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      outerRing = geom.coordinates[0];
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      const firstPoly = geom.coordinates[0];
      if (Array.isArray(firstPoly)) outerRing = firstPoly[0];
    }

    const vertices = parseRingCoords(outerRing);
    if (!vertices) continue;

    const metrics = computePolygonMetrics(vertices);
    if (metrics.areaM2 < 8) continue;

    const propArea = Number(feat.properties?.area_in_meters);
    const areaM2 =
      Number.isFinite(propArea) && propArea > 0
        ? Math.round(propArea)
        : metrics.areaM2;

    results.push({
      id: `ob-gj-${feat.id ?? i}`,
      centerLat: metrics.centerLat,
      centerLon: metrics.centerLon,
      areaM2,
      unitsEstimated: Math.max(1, Math.round(areaM2 / 110)),
      vertices,
    });
  }

  return results;
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current);
  return cols;
}

function parseWktPolygon(
  wkt: string
): Array<{lat: number; lon: number}> | null {
  const match = wkt.match(/POLYGON\s*\(\(([^()]+)\)/i);
  if (!match) return null;
  const pairs = match[1].split(',');
  const vertices: Array<{lat: number; lon: number}> = [];
  for (const pair of pairs) {
    const parts = pair.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      vertices.push({lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6))});
    }
  }
  return vertices.length >= 3 ? vertices : null;
}

function parseOpenBuildingsCsv(
  rawText: string,
  maxCount: number
): ParsedBuildingFootprint[] {
  const lines = rawText.split(/\r?\n/);
  if (lines.length < 2) return [];

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const latIdx = header.indexOf('latitude');
  const lonIdx = header.indexOf('longitude');
  const areaIdx = header.indexOf('area_in_meters');
  const confIdx = header.indexOf('confidence');
  const geomIdx =
    header.indexOf('geometry') !== -1
      ? header.indexOf('geometry')
      : header.indexOf('.geo');

  const results: ParsedBuildingFootprint[] = [];

  for (let i = 1; i < lines.length && results.length < maxCount; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCsvLine(line);

    if (confIdx !== -1) {
      const conf = Number(cols[confIdx]);
      if (Number.isFinite(conf) && conf < 0.6) continue;
    }

    let vertices: Array<{lat: number; lon: number}> | null = null;
    if (geomIdx !== -1 && cols[geomIdx]) {
      const rawGeom = cols[geomIdx].trim();
      if (rawGeom.startsWith('{')) {
        try {
          const g = JSON.parse(rawGeom) as {
            type?: string;
            coordinates?: unknown;
          };
          if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
            vertices = parseRingCoords(g.coordinates[0]);
          }
        } catch {
          // Ignore malformed inline GeoJSON
        }
      } else {
        vertices = parseWktPolygon(rawGeom);
      }
    }

    if (!vertices && latIdx !== -1 && lonIdx !== -1) {
      const lat = Number(cols[latIdx]);
      const lon = Number(cols[lonIdx]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const dLat = 0.000045;
        const dLon = 0.00005;
        vertices = [
          {lat: lat - dLat, lon: lon - dLon},
          {lat: lat - dLat, lon: lon + dLon},
          {lat: lat + dLat, lon: lon + dLon},
          {lat: lat + dLat, lon: lon - dLon},
        ];
      }
    }

    if (!vertices) continue;
    const metrics = computePolygonMetrics(vertices);
    const csvArea = areaIdx !== -1 ? Number(cols[areaIdx]) : NaN;
    const areaM2 =
      Number.isFinite(csvArea) && csvArea > 0
        ? Math.round(csvArea)
        : metrics.areaM2;
    if (areaM2 < 8) continue;

    results.push({
      id: `ob-csv-${i}`,
      centerLat: metrics.centerLat,
      centerLon: metrics.centerLon,
      areaM2,
      unitsEstimated: Math.max(1, Math.round(areaM2 / 110)),
      vertices,
    });
  }

  return results;
}

export function parseOpenBuildingsFile(
  fileName: string,
  text: string,
  maxCount = 25000
): ParsedBuildingFootprint[] {
  const trimmed = text.trim();
  if (
    fileName.toLowerCase().endsWith('.json') ||
    fileName.toLowerCase().endsWith('.geojson') ||
    trimmed.startsWith('{')
  ) {
    return parseGeoJsonBuildings(trimmed, maxCount);
  }
  return parseOpenBuildingsCsv(trimmed, maxCount);
}
