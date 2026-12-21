// =============================================================================
// FRONTLINES: WORLD 3D — HD GRAPHICS & VECTOR-SHARP GLOBE ENGINE (visuals.js v11)
// Standalone visual upgrade module that hooks cleanly into index.html.
// Features:
//   • Crisp 2× (2880×1440) Natural Earth 50m vector coastlines, borders & microstates
//   • Official Natural Earth 50m Great Lakes carved across ALL eras + unified naval basin
//   • Accurate tiny footprints for Vatican, San Marino, Liechtenstein, Maldives & islands
//   • Smooth spherical-Euclidean ocean bathymetry (Mid-Atlantic Ridge, trenches, shelves & 3D seafloor relief)
//   • Compact, non-intrusive mobile Diplomacy panel styling
//   • Borders & coastlines rendered crisp ON TOP of relief (never washed out)
//   • Strictly water-only, toned-down side-angled orbital sun gleam (0% glare on land)
//   • Geo-accurate shaded mountain relief (35 real mountain belts) with zero bump-map moiré
//   • Clouds hidden during play — only fade in once zoomed ≥80% of the way out
//   • Tight edge-only orbital atmosphere rim & multi-spectral Milky Way starfield
//   • Built-in live HD / Classic toggle in the Game menu
// =============================================================================

(function initFrontlinesVisuals() {
  'use strict';

  if (
    typeof THREE === 'undefined' ||
    typeof scene === 'undefined' ||
    typeof camera === 'undefined' ||
    typeof renderer === 'undefined' ||
    typeof globeMesh === 'undefined' ||
    typeof state === 'undefined'
  ) {
    console.warn('[Frontlines Visuals] Core globals not found; skipping visual upgrade.');
    return;
  }

  const VISUAL_OPTS = {
    hdEnabled: true,
    reliefEnabled: true,
    cloudsEnabled: true,
    atmosphereEnabled: true,
    starsEnabled: true,
    cloudStartZoomFrac: 0.80, // Clouds stay 100% hidden until zoomed 80% of the way out
    cloudMaxOpacity: 0.34
  };

  // High-res static geography canvas (exact 2× of 1440×720 simulation grid)
  const GEO_W = GRID_W * 2; // 2880
  const GEO_H = GRID_H * 2; // 1440
  const HALF_W = GRID_W >> 1; // 720
  const HALF_H = GRID_H >> 1; // 360
  const HALF_SIZE = HALF_W * HALF_H;

  // Preserve original classic material & scene objects for instant HD <-> Classic switching
  const classicOceanBuffer32 = new Uint32Array(state.oceanBuffer32);
  let globeClassicMat = null;
  let globeHDMat = null;
  let hdUniforms = null;

  let geoTexture = null;
  let vectorOwnerTexture = null;
  let ownerTexture = null;
  let paletteTexture = null;
  let ownerData = new Uint8Array(GRID_SIZE * 4);
  let paletteData = new Uint8Array(256 * 4 * 4);
  let uniformOwner = new Int16Array(256);

  // Reusable scratch buffers for fast 2-pixel coastal color/owner dilation (zero GC)
  let dilSrcOwner = new Uint8Array(GRID_SIZE);
  let dilDstOwner = new Uint8Array(GRID_SIZE);
  let dilSrcFlash = new Uint8Array(GRID_SIZE);
  let dilDstFlash = new Uint8Array(GRID_SIZE);
  let dilSrcFlags = new Uint8Array(GRID_SIZE);
  let dilDstFlags = new Uint8Array(GRID_SIZE);
  let dilSrcCtrl = new Uint8Array(GRID_SIZE);
  let dilDstCtrl = new Uint8Array(GRID_SIZE);

  let geoBaked = false;
  let vectorBakeStarted = false;
  let vectorLandMask = null; // Uint8Array(GEO_W * GEO_H) from Natural Earth 50m vector polygons
  let greatLakesMask2x = null; // Uint8Array(GEO_W * GEO_H) for the 5 North American Great Lakes
  let greatLakesMask1440 = null; // Uint8Array(GRID_SIZE) downsampled Great Lakes simulation water mask
  let vectorOwner2026 = null; // Cached 2026 2880×1440 dilated owner grid for instant era switching
  let customScenarioActive = false;
  let hasVectorOwner = false;
  let vectorReadyResolve = null;
  const vectorReadyPromise = new Promise(resolve => { vectorReadyResolve = resolve; });

  let cloudMesh = null;
  let cloudMat = null;
  let innerAtmosMesh = null;
  let innerAtmosUniforms = null;
  let starFieldMesh = null;
  let classicStarsObj = null;

  // Pulse-skip cache so 60 FPS red/blue border flashing doesn't stall the CPU
  let lastOwnerSyncState = {
    tick: -1,
    phase: '',
    hover: -2,
    diplo: -2,
    displayMode: '',
    alliances: -1,
    truces: -1,
    offLen: -1,
    redSize: -1,
    blueSize: -1,
    flashRebuild: -1
  };

  // ===========================================================================
  // 0. HOOK MICROSTATE STAMPING BEFORE loadRealMap() RUNS
  //    Prevents index.html from stamping giant 5×5 circles/diamonds over real
  //    Natural Earth 50m islands & landlocked microstates.
  // ===========================================================================
  if (typeof window.stampMicrostateDisc === 'function') {
    window.stampMicrostateDisc = function accurateMicrostateStamp(grid, defIdx, lon, lat) {
      const pt = lonLatToGrid(lon, lat);
      const cy = Math.max(1, Math.min(GRID_H - 2, pt.y));

      // Fast local check first: if Natural Earth 50m already gave this nation real cells, keep them!
      const minY = Math.max(0, cy - 24);
      const maxY = Math.min(GRID_H - 1, cy + 24);
      for (let y = minY; y <= maxY; y++) {
        const row = y * GRID_W;
        for (let dx = -24; dx <= 24; dx++) {
          if (grid[row + wrapX(pt.x + dx)] === defIdx) return;
        }
      }
      // Full-grid check for wide archipelagos (e.g. Kiribati, Maldives, Marshall Is.)
      for (let i = 0; i < GRID_SIZE; i++) {
        if (grid[i] === defIdx) return;
      }

      // Only if Natural Earth 50m had 0 pixels at 1440×720, stamp a single accurate 1×1 cell
      grid[cy * GRID_W + pt.x] = defIdx;
    };
  }

  // ===========================================================================
  // 1. DETERMINISTIC 3D SPHERICAL NOISE (ZERO SEAMS AT DATELINE OR POLES)
  // ===========================================================================
  const PERM = new Uint8Array(512);
  (function buildPermTable() {
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    let seed = 13374209;
    for (let i = 255; i > 0; i--) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const j = seed % (i + 1);
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
  })();

  function fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  function lerp(a, b, t) {
    return a + t * (b - a);
  }

  function grad3(hash, x, y, z) {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }

  function noise3D(x, y, z) {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;
    const xf = x - Math.floor(x);
    const yf = y - Math.floor(y);
    const zf = z - Math.floor(z);
    const u = fade(xf);
    const v = fade(yf);
    const w = fade(zf);

    const A = PERM[X] + Y;
    const AA = PERM[A] + Z;
    const AB = PERM[A + 1] + Z;
    const B = PERM[X + 1] + Y;
    const BA = PERM[B] + Z;
    const BB = PERM[B + 1] + Z;

    return lerp(
      lerp(
        lerp(grad3(PERM[AA], xf, yf, zf), grad3(PERM[BA], xf - 1, yf, zf), u),
        lerp(grad3(PERM[AB], xf, yf - 1, zf), grad3(PERM[BB], xf - 1, yf - 1, zf), u),
        v
      ),
      lerp(
        lerp(grad3(PERM[AA + 1], xf, yf, zf - 1), grad3(PERM[BA + 1], xf - 1, yf, zf - 1), u),
        lerp(grad3(PERM[AB + 1], xf, yf - 1, zf - 1), grad3(PERM[BB + 1], xf - 1, yf - 1, zf - 1), u),
        v
      ),
      w
    );
  }

  function fbm3D(x, y, z, octaves) {
    let sum = 0;
    let amp = 0.52;
    let freq = 1.0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      sum += noise3D(x * freq, y * freq, z * freq) * amp;
      norm += amp;
      freq *= 2.06;
      amp *= 0.5;
    }
    return Math.max(0, Math.min(1, 0.5 + (sum / norm) * 1.42));
  }

  function ridged3D(x, y, z, octaves) {
    let sum = 0;
    let amp = 0.55;
    let freq = 1.0;
    let norm = 0;
    for (let o = 0; o < octaves; o++) {
      const n = 1.0 - Math.min(1.0, Math.abs(noise3D(x * freq, y * freq, z * freq)) * 1.55);
      sum += n * n * amp;
      norm += amp;
      freq *= 2.12;
      amp *= 0.48;
    }
    return sum / norm;
  }

  // ===========================================================================
  // 2. REAL-WORLD MOUNTAIN RANGES & PLATEAUS (GEO-ACCURATE RELIEF)
  // Format: [lonDeg, latDeg, radLonDeg, radLatDeg, peakWeight, tiltDeg]
  // ===========================================================================
  const MOUNTAIN_BELTS = [
    [86.0, 29.0, 13.5, 4.4, 1.00, -18],   // Himalayas
    [89.5, 34.0, 15.5, 7.2, 0.84, -5],    // Tibetan Plateau
    [73.5, 36.8, 9.5, 5.2, 0.94, 16],     // Karakoram / Pamir / Hindu Kush
    [82.5, 41.8, 12.5, 3.6, 0.78, 8],     // Tian Shan
    [92.0, 48.5, 11.5, 4.2, 0.68, -16],   // Altai Mountains
    [136.0, 64.5, 17.0, 7.5, 0.60, -12],  // Verkhoyansk / East Siberia
    [138.0, 36.5, 3.2, 4.4, 0.70, 28],    // Japanese Alps
    [101.5, 25.0, 6.5, 7.5, 0.65, -14],   // Hengduan / Yunnan Highlands
    [-75.5, -5.0, 4.5, 13.0, 0.92, -18],  // Northern Andes
    [-68.8, -20.0, 5.2, 11.5, 0.98, -8],  // Central Andes & Altiplano
    [-71.5, -40.5, 3.8, 13.5, 0.90, 5],   // Southern Patagonian Andes
    [-46.0, -18.0, 8.5, 7.5, 0.44, 20],   // Brazilian Highlands
    [-112.5, 46.5, 9.5, 13.5, 0.86, -28], // Rocky Mountains
    [-145.5, 62.0, 14.5, 5.0, 0.82, -10], // Alaska Range & Yukon
    [-120.5, 40.5, 4.5, 9.5, 0.74, -14],  // Cascades & Sierra Nevada
    [-103.5, 23.0, 6.5, 8.8, 0.72, -25],  // Sierra Madre
    [-80.0, 37.5, 4.2, 7.8, 0.48, 32],    // Appalachians
    [10.5, 46.5, 6.5, 2.8, 0.92, 12],     // Alps
    [0.5, 42.6, 3.8, 1.9, 0.68, -10],     // Pyrenees
    [13.5, 42.5, 2.3, 4.6, 0.56, -32],    // Apennines
    [23.5, 44.5, 6.8, 4.4, 0.62, -20],    // Carpathians & Balkans
    [13.8, 64.5, 5.6, 8.8, 0.72, 24],     // Scandinavian Mountains
    [44.0, 42.5, 5.8, 2.5, 0.86, -22],    // Caucasus
    [59.5, 60.0, 3.4, 11.5, 0.56, 4],     // Ural Mountains
    [35.0, 39.0, 8.8, 3.2, 0.66, 4],      // Anatolian Plateau & Taurus
    [51.5, 32.5, 9.8, 5.6, 0.78, -32],    // Zagros & Iranian Plateau
    [-4.0, 32.5, 9.2, 2.9, 0.70, 15],     // Atlas Mountains
    [39.0, 9.5, 5.8, 5.6, 0.82, 10],      // Ethiopian Highlands
    [35.0, -3.5, 4.6, 8.8, 0.66, 8],      // East African Rift
    [28.5, -29.5, 4.6, 4.2, 0.60, 20],    // Drakensberg
    [148.5, -28.0, 4.2, 11.5, 0.50, 10],  // Great Dividing Range
    [170.5, -43.5, 3.2, 4.4, 0.80, 32],   // New Zealand Southern Alps
    [141.0, -5.2, 7.8, 2.6, 0.74, -12],   // New Guinea Highlands
    [-42.0, 72.5, 16.0, 9.5, 0.70, 0],    // Greenland Ice Dome
    [45.0, -80.5, 95.0, 12.5, 0.72, 0]    // Antarctic Polar Plateau
  ].map(b => {
    const rad = (b[5] * Math.PI) / 180;
    return {
      lon: b[0],
      lat: b[1],
      invRx: 1.0 / b[2],
      invRy: 1.0 / b[3],
      weight: b[4],
      cosA: Math.cos(rad),
      sinA: Math.sin(rad)
    };
  });

  function evaluateMountainWeight(lonDeg, latDeg) {
    let maxW = 0;
    for (let i = 0; i < MOUNTAIN_BELTS.length; i++) {
      const m = MOUNTAIN_BELTS[i];
      let dLon = lonDeg - m.lon;
      if (dLon > 180) dLon -= 360;
      else if (dLon < -180) dLon += 360;
      const dLat = latDeg - m.lat;
      const rx = (dLon * m.cosA + dLat * m.sinA) * m.invRx;
      const ry = (-dLon * m.sinA + dLat * m.cosA) * m.invRy;
      const d2 = rx * rx + ry * ry;
      if (d2 < 2.4) {
        const w = Math.exp(-d2 * 1.35) * m.weight;
        if (w > maxW) maxW = w;
      }
    }
    return maxW;
  }

  // ===========================================================================
  // 2B. GEO-ACCURATE OCEAN BATHYMETRY (MID-OCEAN RIDGES, TRENCHES & SHELVES)
  // ===========================================================================
  const OCEAN_RIDGES = [
    // Mid-Atlantic Ridge (Iceland -> Azores -> Equatorial -> South Atlantic -> Bouvet)
    { width: 5.8, height: 0.27, pts: [[-18, 65], [-28, 54], [-30, 39], [-43, 24], [-40, 11], [-30, 1], [-14, -3], [-13, -22], [-12, -38], [0, -54]] },
    // Southwest & Central Indian Ridge -> Carlsberg Ridge
    { width: 5.5, height: 0.24, pts: [[0, -54], [35, -44], [60, -32], [68, -22], [66, -7], [60, 5], [50, 12]] },
    // Southeast Indian & Pacific-Antarctic Ridge
    { width: 6.2, height: 0.24, pts: [[68, -22], [82, -36], [115, -49], [146, -53], [178, -60], [-145, -56], [-115, -37]] },
    // East Pacific Rise
    { width: 6.0, height: 0.25, pts: [[-115, -37], [-110, -23], [-104, -5], [-104, 10], [-108, 22]] },
    // Hawaiian-Emperor Seamount Chain
    { width: 3.4, height: 0.22, pts: [[-155, 19], [-178, 28], [170, 42], [166, 52]] },
    // Ninety East Ridge (Indian Ocean)
    { width: 3.2, height: 0.19, pts: [[90, 5], [89, -15], [88, -32]] },
    // Walvis Ridge (South Atlantic)
    { width: 3.6, height: 0.19, pts: [[-12, -37], [3, -27], [12, -19]] }
  ];

  const OCEAN_TRENCHES = [
    // Mariana & Izu-Bonin Trench
    { width: 2.3, depth: 0.24, pts: [[142, 34], [147, 22], [145, 13], [139, 9]] },
    // Japan & Kuril-Kamchatka Trench
    { width: 2.4, depth: 0.22, pts: [[143, 35], [146, 41], [155, 47], [163, 55]] },
    // Aleutian Trench
    { width: 2.5, depth: 0.21, pts: [[166, 54], [-178, 50.5], [-160, 53.5], [-148, 58]] },
    // Tonga-Kermadec Trench
    { width: 2.3, depth: 0.23, pts: [[-173, -15], [-174.5, -24], [-176.5, -35]] },
    // Peru-Chile Trench
    { width: 2.4, depth: 0.21, pts: [[-81.5, -5], [-76.5, -15], [-72, -25], [-74, -40]] },
    // Puerto Rico & Cayman Trench
    { width: 2.2, depth: 0.20, pts: [[-82, 19], [-74, 19.5], [-66, 19.8], [-61, 16]] },
    // Java (Sunda) Trench
    { width: 2.4, depth: 0.21, pts: [[95, 2], [103, -7], [115, -11], [124, -10]] },
    // Philippine Trench
    { width: 2.2, depth: 0.21, pts: [[127.5, 14], [127.5, 5]] }
  ];

  // Real broad shallow continental shelves & banks [lon, lat, radLon, radLat, boost]
  const SHALLOW_BANKS = [
    [-51.0, 45.5, 7.5, 4.2, 0.42],  // Grand Banks of Newfoundland
    [3.5, 56.0, 6.2, 4.5, 0.50],    // North Sea Shelf
    [-4.5, 49.8, 5.5, 3.0, 0.42],   // Celtic Sea & English Channel
    [19.5, 58.5, 6.5, 4.5, 0.45],   // Baltic Sea
    [46.0, 73.0, 16.0, 5.5, 0.44],  // Barents & Kara Shelf
    [152.0, 72.5, 22.0, 4.8, 0.42], // East Siberian Shelf
    [-168.0, 60.5, 12.0, 5.5, 0.44],// Bering Sea Shelf
    [-85.0, 60.0, 9.5, 5.2, 0.46],  // Hudson Bay
    [-77.0, 24.0, 5.2, 3.2, 0.46],  // Bahamas & Florida Banks
    [-90.5, 22.0, 5.0, 3.0, 0.40],  // Campeche / Yucatan Bank
    [-63.0, -46.0, 6.8, 7.5, 0.48], // Patagonian & Falkland Shelf
    [108.0, 3.0, 8.5, 7.0, 0.50],   // Sunda Shelf (South China / Java Sea)
    [123.0, 33.5, 6.5, 5.5, 0.46],  // Yellow & East China Sea
    [132.5, -10.5, 9.5, 4.5, 0.48], // Sahul / Arafura Shelf
    [51.5, 26.5, 5.2, 2.6, 0.52],   // Persian Gulf
    [14.5, 34.5, 5.5, 2.8, 0.34]    // Strait of Sicily / Tunisian Shelf
  ];

  // Point-to-segment distance in spherical-tangent degrees (handles ±180° dateline wrap)
  function evalPolylineFeature(lonDeg, latDeg, list, isTrench) {
    const cosLat = Math.max(0.22, Math.cos((latDeg * Math.PI) / 180));
    let best = 0;
    for (let f = 0; f < list.length; f++) {
      const feat = list[f];
      const pts = feat.pts;
      const invW = 1.0 / feat.width;
      const amp = isTrench ? feat.depth : feat.height;
      let minD2 = 1e9;

      for (let i = 0; i < pts.length - 1; i++) {
        const ax = pts[i][0], ay = pts[i][1];
        let bx = pts[i + 1][0], by = pts[i + 1][1];
        // Unwrap segment across antimeridian if needed
        if (bx - ax > 180) bx -= 360;
        else if (bx - ax < -180) bx += 360;

        let px = lonDeg;
        if (px - ax > 180) px -= 360;
        else if (px - ax < -180) px += 360;

        const abx = (bx - ax) * cosLat;
        const aby = by - ay;
        const apx = (px - ax) * cosLat;
        const apy = latDeg - ay;
        const abLen2 = abx * abx + aby * aby;
        const t = abLen2 > 1e-6 ? Math.max(0, Math.min(1, (apx * abx + apy * aby) / abLen2)) : 0;
        const dx = apx - abx * t;
        const dy = apy - aby * t;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) minD2 = d2;
      }

      const normD2 = minD2 * invW * invW;
      if (normD2 < 4.5) {
        const v = Math.exp(-normD2 * 1.45) * amp;
        if (v > best) best = v;
      }
    }
    return best;
  }

  function evalShallowBanks(lonDeg, latDeg) {
    let best = 0;
    for (let i = 0; i < SHALLOW_BANKS.length; i++) {
      const b = SHALLOW_BANKS[i];
      let dLon = lonDeg - b[0];
      if (dLon > 180) dLon -= 360;
      else if (dLon < -180) dLon += 360;
      const dLat = latDeg - b[1];
      const rx = dLon / b[2];
      const ry = dLat / b[3];
      const d2 = rx * rx + ry * ry;
      if (d2 < 3.0) {
        const v = Math.exp(-d2 * 1.55) * b[4];
        if (v > best) best = v;
      }
    }
    return best;
  }

  // Exact O(N) 1D Squared Euclidean Distance Transform (Felzenszwalb-Huttenlocher)
  // Produces 100% circular, organic coastal contours — zero Manhattan diamonds!
  function dt1D(f, n, out, vBuf, zBuf) {
    let k = 0;
    vBuf[0] = 0;
    zBuf[0] = -1e20;
    zBuf[1] = 1e20;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[vBuf[k]] + vBuf[k] * vBuf[k])) / (2 * q - 2 * vBuf[k]);
      while (k > 0 && s <= zBuf[k]) {
        k--;
        s = ((f[q] + q * q) - (f[vBuf[k]] + vBuf[k] * vBuf[k])) / (2 * q - 2 * vBuf[k]);
      }
      k++;
      vBuf[k] = q;
      zBuf[k] = s;
      zBuf[k + 1] = 1e20;
    }
    k = 0;
    for (let q = 0; q < n; q++) {
      while (zBuf[k + 1] < q) k++;
      const d = q - vBuf[k];
      out[q] = d * d + f[vBuf[k]];
    }
  }

  // ===========================================================================
  // 3. CRISP 2× (2880×1440) STATIC GEOGRAPHY TEXTURE (uGeoTex)
  //    R = Vector Coastline Land Mask (anti-aliased Natural Earth 50m)
  //    G = Smooth Directional Hillshade (land mountains / 3D ocean floor topography)
  //    B = Mountain Elevation (land) / True Euclidean Bathymetric Depth (water)
  //    A = 255 (always opaque so no GPU/browser can ever premultiply lowlands away)
  // ===========================================================================
  function bakeGeoTexture(hiResLandMask) {
    try {
      const baseGrid = state.baseOwnerGrid;

      // 1. Build 720×360 binary land mask & local landmass density (continents vs tiny volcanic islands)
      const landHalf = new Float32Array(HALF_SIZE);
      for (let hy = 0; hy < HALF_H; hy++) {
        const hRow = hy * HALF_W;
        const latDegH = 90 - ((hy + 0.5) / HALF_H) * 180;
        const inLakesLat = latDegH >= 41.0 && latDegH <= 49.5;
        for (let hx = 0; hx < HALF_W; hx++) {
          let isLand = 0;
          if (hiResLandMask) {
            const gy0 = hy * 4;
            const gx0 = hx * 4;
            let sum = 0;
            for (let dy = 0; dy < 4; dy++) {
              const gRow = (gy0 + dy) * GEO_W + gx0;
              sum += hiResLandMask[gRow] + hiResLandMask[gRow + 1] + hiResLandMask[gRow + 2] + hiResLandMask[gRow + 3];
            }
            const lonDegH = ((hx + 0.5) / HALF_W) * 360 - 180;
            const inGreatLakesBox = inLakesLat && lonDegH >= -93.5 && lonDegH <= -75.0;
            // Use 50% majority threshold inside the Great Lakes so Lake Erie & Ontario keep crisp water interiors
            if (sum >= (inGreatLakesBox ? 2040 : 256)) isLand = 1;
          } else {
            const by = hy * 2;
            const bx = hx * 2;
            if (
              baseGrid[by * GRID_W + bx] !== WATER_ID ||
              baseGrid[by * GRID_W + bx + 1] !== WATER_ID ||
              baseGrid[(by + 1) * GRID_W + bx] !== WATER_ID ||
              baseGrid[(by + 1) * GRID_W + bx + 1] !== WATER_ID
            ) {
              isLand = 1;
            }
          }
          landHalf[hRow + hx] = isLand;
        }
      }

      // Separable blur of landHalf (radius 10) to measure continental mass vs tiny mid-ocean islands
      // Continents get broad shelves; volcanic islands (Cabo Verde, Azores, Pacific) get tight, realistic rims!
      const blurTmp = new Float32Array(HALF_SIZE);
      const landDensity = new Float32Array(HALF_SIZE);
      const BLUR_R = 10;
      const BLUR_INV = 1.0 / (BLUR_R * 2 + 1);
      for (let hy = 0; hy < HALF_H; hy++) {
        const row = hy * HALF_W;
        let acc = 0;
        for (let dx = -BLUR_R; dx <= BLUR_R; dx++) {
          acc += landHalf[row + ((dx + HALF_W) % HALF_W)];
        }
        for (let hx = 0; hx < HALF_W; hx++) {
          blurTmp[row + hx] = acc * BLUR_INV;
          acc -= landHalf[row + ((hx - BLUR_R + HALF_W) % HALF_W)];
          acc += landHalf[row + ((hx + BLUR_R + 1) % HALF_W)];
        }
      }
      for (let hx = 0; hx < HALF_W; hx++) {
        let acc = 0;
        for (let dy = -BLUR_R; dy <= BLUR_R; dy++) {
          const cy = Math.max(0, Math.min(HALF_H - 1, dy));
          acc += blurTmp[cy * HALF_W + hx];
        }
        for (let hy = 0; hy < HALF_H; hy++) {
          landDensity[hy * HALF_W + hx] = acc * BLUR_INV;
          const prevY = Math.max(0, hy - BLUR_R);
          const nextY = Math.min(HALF_H - 1, hy + BLUR_R + 1);
          acc -= blurTmp[prevY * HALF_W + hx];
          acc += blurTmp[nextY * HALF_W + hx];
        }
      }

      // 2. Exact 2D Spherical-Tangent Euclidean Distance Transform on 720×360
      const INF = 1e7;
      const vertDistSq = new Float32Array(HALF_SIZE);
      const euclidDist = new Float32Array(HALF_SIZE);
      const colIn = new Float32Array(HALF_H);
      const colOut = new Float32Array(HALF_H);
      const PAD = 72;
      const rowLen = HALF_W + PAD * 2;
      const rowIn = new Float32Array(rowLen);
      const rowOut = new Float32Array(rowLen);
      const vBuf = new Int32Array(Math.max(HALF_H, rowLen));
      const zBuf = new Float32Array(Math.max(HALF_H, rowLen) + 1);

      // Vertical pass (meridional distance)
      for (let hx = 0; hx < HALF_W; hx++) {
        for (let hy = 0; hy < HALF_H; hy++) {
          colIn[hy] = landHalf[hy * HALF_W + hx] > 0.5 ? 0 : INF;
        }
        dt1D(colIn, HALF_H, colOut, vBuf, zBuf);
        for (let hy = 0; hy < HALF_H; hy++) {
          vertDistSq[hy * HALF_W + hx] = colOut[hy];
        }
      }

      // Horizontal pass (periodic wrap + cosine-latitude correction so high-latitude shelves are truly circular)
      for (let hy = 0; hy < HALF_H; hy++) {
        const latRad = (0.5 - (hy + 0.5) / HALF_H) * Math.PI;
        const cosLat = Math.max(0.18, Math.cos(latRad));
        const cos2 = cosLat * cosLat;
        const invCos2 = 1.0 / cos2;
        const hRow = hy * HALF_W;

        for (let i = 0; i < rowLen; i++) {
          const sx = (i - PAD + HALF_W) % HALF_W;
          rowIn[i] = vertDistSq[hRow + sx] * invCos2;
        }
        dt1D(rowIn, rowLen, rowOut, vBuf, zBuf);
        for (let hx = 0; hx < HALF_W; hx++) {
          euclidDist[hRow + hx] = Math.sqrt(Math.max(0, rowOut[hx + PAD] * cos2));
        }
      }

      // 3. Compute high-detail mountain elevation & authentic ocean floor bathymetry on 720×360
      const halfLandElev = new Float32Array(HALF_SIZE);
      const halfOceanElev = new Float32Array(HALF_SIZE);

      for (let hy = 0; hy < HALF_H; hy++) {
        const latDeg = 90 - ((hy + 0.5) / HALF_H) * 180;
        const latRad = (latDeg * Math.PI) / 180;
        const cosLat = Math.cos(latRad);
        const sy = Math.sin(latRad);
        const hRow = hy * HALF_W;

        for (let hx = 0; hx < HALF_W; hx++) {
          const idx = hRow + hx;
          const lonDeg = ((hx + 0.5) / HALF_W) * 360 - 180;
          const lonRad = (lonDeg * Math.PI) / 180;
          const sx = Math.cos(lonRad) * cosLat;
          const sz = Math.sin(lonRad) * cosLat;

          // Land mountains
          const mtnBelt = evaluateMountainWeight(lonDeg, latDeg);
          const ridge = ridged3D(sx * 10.5, sy * 10.5, sz * 10.5, 4);
          const broad = fbm3D(sx * 4.2 + 3.1, sy * 4.2 - 1.7, sz * 4.2 + 2.4, 3);
          halfLandElev[idx] = Math.min(1.0, broad * 0.20 + ridge * (0.22 + mtnBelt * 0.85) + mtnBelt * 0.36);

          // Ocean floor topography: domain-warped multi-scale abyssal terrain + real ridges/trenches/shelves
          const wX = (fbm3D(sx * 3.4 + 2.1, sy * 3.4 - 1.5, sz * 3.4 + 0.7, 2) - 0.5) * 0.42;
          const wY = (fbm3D(sx * 3.4 - 1.8, sy * 3.4 + 2.6, sz * 3.4 - 1.2, 2) - 0.5) * 0.42;
          const abyssBasin = fbm3D((sx + wX) * 5.8, (sy + wY) * 5.8, (sz - wX) * 5.8, 4);
          const fractureRidge = ridged3D((sx + wY) * 9.5 + 1.2, (sy - wX) * 9.5 - 2.1, (sz + wX) * 9.5 + 0.8, 3);
          const fineSeamount = ridged3D(sx * 18.0 - 3.0, sy * 18.0 + 1.7, sz * 18.0 - 2.4, 2);

          // Real mid-ocean ridges & trenches (with organic rocky texture)
          const realRidge = evalPolylineFeature(lonDeg, latDeg, OCEAN_RIDGES, false);
          const realTrench = evalPolylineFeature(lonDeg, latDeg, OCEAN_TRENCHES, true);
          const shallowBank = evalShallowBanks(lonDeg, latDeg);

          // Organic continental shelf from smooth Euclidean distance + landmass-size scaling
          const d = euclidDist[idx];
          const shelfWarp = (fbm3D(sx * 11.0 + 4.3, sy * 11.0 - 2.1, sz * 11.0 + 1.9, 3) - 0.5) * 4.2;
          const massScale = Math.max(0.28, Math.min(1.0, landDensity[idx] * 2.65));
          const maxShelfRadius = 3.2 + 13.5 * massScale; // Tiny islands ~4px; continents ~17px (~8.5° smooth slope)
          const effD = Math.max(0, d + shelfWarp * massScale);
          const shelfT = Math.max(0, 1.0 - effD / maxShelfRadius);
          const shelfBoost = Math.pow(shelfT, 1.65) * (0.42 + 0.28 * massScale);

          // Combine into physical bathymetric height (0 = Mariana Trench, 0.26 = abyss, 0.52 = ridge, 0.85+ = shelf)
          let bathy = 0.14 + abyssBasin * 0.19 + fractureRidge * 0.13 + fineSeamount * 0.05;
          bathy += realRidge * (0.68 + 0.62 * fractureRidge);
          bathy -= realTrench * (0.85 + 0.30 * (1.0 - abyssBasin));
          bathy += Math.max(shelfBoost, shallowBank * (0.72 + 0.45 * abyssBasin));
          // Sculpted freshwater basin gradient inside the Great Lakes (turquoise shores -> deep sapphire center)
          if (landHalf[idx] < 0.5 && lonDeg >= -93.5 && lonDeg <= -75.0 && latDeg >= 41.0 && latDeg <= 49.5) {
            const lakeDepthT = Math.min(1.0, d / 4.2);
            bathy = 0.86 - lakeDepthT * 0.40 + abyssBasin * 0.06;
          }
          if (landHalf[idx] > 0.5) bathy = Math.max(bathy, 0.94);

          halfOceanElev[idx] = Math.max(0.0, Math.min(1.0, bathy));
        }
      }

      // 4. Compute smooth 3D directional hillshade for BOTH land mountains AND ocean floor relief
      const halfLandShade = new Float32Array(HALF_SIZE);
      const halfOceanShade = new Float32Array(HALF_SIZE);

      for (let hy = 0; hy < HALF_H; hy++) {
        const row = hy * HALF_W;
        const upRow = Math.max(0, hy - 1) * HALF_W;
        const dnRow = Math.min(HALF_H - 1, hy + 1) * HALF_W;
        for (let hx = 0; hx < HALF_W; hx++) {
          const idx = row + hx;
          const lx = (hx - 1 + HALF_W) % HALF_W;
          const rx = (hx + 1) % HALF_W;

          // Land mountain hillshade
          const ldx = (halfLandElev[row + rx] - halfLandElev[row + lx]) * 6.8;
          const ldy = (halfLandElev[dnRow + hx] - halfLandElev[upRow + hx]) * 6.8;
          const lInv = 1.0 / Math.sqrt(ldx * ldx + ldy * ldy + 1.0);
          const lDiff = (-ldx * -0.62 - ldy * -0.58 + 0.52) * lInv;
          const lLift = (halfLandElev[idx] - 0.35) * 0.32;
          halfLandShade[idx] = Math.max(0.0, Math.min(1.0, 0.24 + Math.max(0, lDiff) * 0.66 + lLift));

          // Ocean seafloor topography hillshade (brings out Mid-Atlantic Ridge, trenches & slope drop-offs!)
          const odx = (halfOceanElev[row + rx] - halfOceanElev[row + lx]) * 11.5;
          const ody = (halfOceanElev[dnRow + hx] - halfOceanElev[upRow + hx]) * 11.5;
          const oInv = 1.0 / Math.sqrt(odx * odx + ody * ody + 1.0);
          const oDiff = (-odx * -0.64 - ody * -0.56 + 0.52) * oInv;
          halfOceanShade[idx] = Math.max(0.0, Math.min(1.0, 0.20 + Math.max(0, oDiff) * 0.78));
        }
      }

      // Smooth bilinear sampler from 720×360 -> 2880×1440
      function sampleHalf(arr, gx, gy) {
        const fx = gx * 0.25 - 0.5;
        const fy = gy * 0.25 - 0.5;
        const x0 = ((Math.floor(fx) % HALF_W) + HALF_W) % HALF_W;
        const x1 = (x0 + 1) % HALF_W;
        const y0 = Math.max(0, Math.min(HALF_H - 1, Math.floor(fy)));
        const y1 = Math.min(HALF_H - 1, y0 + 1);
        const tx = fx - Math.floor(fx);
        const ty = Math.max(0, Math.min(1, fy - y0));
        const r0 = y0 * HALF_W;
        const r1 = y1 * HALF_W;
        return (arr[r0 + x0] * (1 - tx) + arr[r0 + x1] * tx) * (1 - ty) +
               (arr[r1 + x0] * (1 - tx) + arr[r1 + x1] * tx) * ty;
      }

      // 5. Pack raw 2880×1440 RGBA DataTexture for uGeoTex (alpha always 255)
      const geoBytes = new Uint8Array(GEO_W * GEO_H * 4);

      for (let gy = 0; gy < GEO_H; gy++) {
        const gRow = gy * GEO_W;
        const by = gy >> 1;
        const bRow = by * GRID_W;
        for (let gx = 0; gx < GEO_W; gx++) {
          const gIdx = gRow + gx;
          let landVal;
          if (hiResLandMask) {
            landVal = hiResLandMask[gIdx];
          } else {
            const bx = gx >> 1;
            landVal = baseGrid[bRow + bx] !== WATER_ID ? 255 : 0;
          }

          const isLand = landVal >= 128;
          const gChannel = isLand
            ? Math.round(sampleHalf(halfLandShade, gx, gy) * 255)
            : Math.round(sampleHalf(halfOceanShade, gx, gy) * 255);
          const bChannel = isLand
            ? Math.round(sampleHalf(halfLandElev, gx, gy) * 255)
            : Math.round(sampleHalf(halfOceanElev, gx, gy) * 255);

          const p = gIdx * 4;
          geoBytes[p]     = landVal;
          geoBytes[p + 1] = gChannel;
          geoBytes[p + 2] = bChannel;
          geoBytes[p + 3] = 255;
        }
      }

      if (geoTexture) geoTexture.dispose();
      geoTexture = new THREE.DataTexture(geoBytes, GEO_W, GEO_H, THREE.RGBAFormat, THREE.UnsignedByteType);
      geoTexture.minFilter = THREE.LinearFilter;
      geoTexture.magFilter = THREE.LinearFilter;
      geoTexture.generateMipmaps = false;
      geoTexture.flipY = false;
      geoTexture.premultiplyAlpha = false;
      geoTexture.wrapS = THREE.RepeatWrapping;
      geoTexture.wrapT = THREE.ClampToEdgeWrapping;
      geoTexture.needsUpdate = true;

      if (hdUniforms) {
        hdUniforms.uGeoTex.value = geoTexture;
        hdUniforms.uHasVectorMask.value = hiResLandMask ? 1.0 : 0.0;
      }

      geoBaked = true;
    } catch (err) {
      console.error('[Frontlines Visuals] Geo texture bake error:', err);
      geoBaked = true;
    }
  }

  // Scanline polygon helpers for artifact-free 2× (2880×1440) country ID rasterization
  function collectRingsProjected(feature, proj) {
    const rings = [];
    let currentRing = null;
    const sink = {
      polygonStart() {},
      polygonEnd() {},
      lineStart() { currentRing = []; },
      lineEnd() {
        if (currentRing && currentRing.length >= 3) rings.push(currentRing);
        currentRing = null;
      },
      point(x, y) {
        if (currentRing) currentRing.push([x, y]);
      },
      sphere() {}
    };
    d3.geoStream(feature, proj.stream(sink));
    return rings;
  }

  function rasterizeRingsToByteGrid(rings, value, grid, w, h) {
    if (!rings || rings.length === 0) return;
    let minY = h;
    let maxY = -1;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      for (let k = 0; k < ring.length; k++) {
        const py = ring[k][1];
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
    }
    const startY = Math.max(0, Math.floor(minY));
    const endY = Math.min(h - 1, Math.ceil(maxY));

    for (let y = startY; y <= endY; y++) {
      const sy = y + 0.5;
      const nodes = [];
      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        const n = ring.length;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const x1 = ring[j][0], y1 = ring[j][1];
          const x2 = ring[i][0], y2 = ring[i][1];
          if ((y1 <= sy && y2 > sy) || (y2 <= sy && y1 > sy)) {
            nodes.push(x1 + ((sy - y1) / (y2 - y1)) * (x2 - x1));
          }
        }
      }
      if (nodes.length < 2) continue;
      nodes.sort((a, b) => a - b);
      const row = y * w;
      for (let k = 0; k + 1 < nodes.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(nodes[k] - 0.5));
        const xEnd = Math.min(w - 1, Math.floor(nodes[k + 1] - 0.5));
        for (let x = xStart; x <= xEnd; x++) {
          grid[row + x] = value;
        }
      }
    }
  }

  // Offline fallback vector polygons for the 5 Great Lakes (used ONLY if Natural Earth 50m lakes CDN is unreachable)
  const GREAT_LAKES_FALLBACK = [
    {
      type: 'Feature', properties: { name: 'Lake Superior' },
      geometry: { type: 'Polygon', coordinates: [[[-92.1, 46.78], [-90.8, 47.4], [-89.2, 48.25], [-87.5, 48.85], [-85.9, 48.78], [-84.9, 48.0], [-84.4, 46.9], [-84.6, 46.48], [-86.6, 46.45], [-88.3, 46.9], [-89.9, 46.62], [-91.2, 46.65], [-92.1, 46.78]]] }
    },
    {
      type: 'Feature', properties: { name: 'Lake Michigan' },
      geometry: { type: 'Polygon', coordinates: [[[-87.9, 45.8], [-86.8, 45.95], [-85.1, 45.9], [-84.85, 45.78], [-85.6, 45.15], [-86.4, 44.1], [-86.35, 42.9], [-86.85, 41.72], [-87.55, 41.72], [-87.85, 42.5], [-87.85, 43.8], [-87.4, 45.0], [-87.9, 45.8]]] }
    },
    {
      type: 'Feature', properties: { name: 'Lake Huron' },
      geometry: { type: 'Polygon', coordinates: [[[-84.7, 45.85], [-83.5, 46.15], [-81.7, 46.15], [-80.1, 45.3], [-79.9, 44.6], [-81.2, 44.6], [-81.7, 43.7], [-82.4, 43.02], [-82.65, 43.55], [-83.35, 44.05], [-83.9, 43.65], [-83.4, 44.8], [-84.2, 45.55], [-84.7, 45.85]]] }
    },
    {
      type: 'Feature', properties: { name: 'Lake Erie' },
      geometry: { type: 'Polygon', coordinates: [[[-83.45, 41.72], [-82.5, 42.1], [-81.1, 42.65], [-79.2, 42.88], [-78.88, 42.85], [-79.85, 42.2], [-81.4, 41.55], [-82.75, 41.42], [-83.45, 41.72]]] }
    },
    {
      type: 'Feature', properties: { name: 'Lake Ontario' },
      geometry: { type: 'Polygon', coordinates: [[[-79.8, 43.3], [-79.2, 43.72], [-77.5, 44.05], [-76.15, 44.18], [-76.15, 43.65], [-77.4, 43.28], [-79.05, 43.22], [-79.8, 43.3]]] }
    }
  ];

  // Checks if a Natural Earth 50m lake feature belongs to the North American Great Lakes
  function isGreatLakesFeature(feat) {
    if (!feat || !feat.geometry) return false;
    const p = feat.properties || {};
    const nameStr = String(p.name_en || p.name || p.NAME || p.label || '').toLowerCase();
    if (!/(superior|michigan|huron|erie|ontario|st\.?\s*clair)/.test(nameStr)) return false;

    // Verify coordinates fall strictly inside the North American Great Lakes bounding box
    const g = feat.geometry;
    const sampleRing = g.type === 'Polygon'
      ? (g.coordinates && g.coordinates[0])
      : (g.type === 'MultiPolygon' && g.coordinates && g.coordinates[0] ? g.coordinates[0][0] : null);
    if (!sampleRing || sampleRing.length === 0) return false;

    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (let i = 0; i < sampleRing.length; i++) {
      const lon = sampleRing[i][0];
      const lat = sampleRing[i][1];
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    return minLon >= -94.0 && maxLon <= -74.5 && minLat >= 40.5 && maxLat <= 50.5;
  }

  // Winding-safe direct equirectangular Canvas2D polygon fill (preserves islands like Manitoulin & Isle Royale)
  function drawDirectEquiFeature(ctx, feature, w, h) {
    const geom = feature && feature.geometry;
    if (!geom) return;
    const polys = geom.type === 'Polygon'
      ? [geom.coordinates]
      : (geom.type === 'MultiPolygon' ? geom.coordinates : []);
    ctx.beginPath();
    for (let p = 0; p < polys.length; p++) {
      const rings = polys[p];
      for (let r = 0; r < rings.length; r++) {
        const ring = rings[r];
        for (let i = 0; i < ring.length; i++) {
          const x = ((ring[i][0] + 180) / 360) * w;
          const y = ((90 - ring[i][1]) / 180) * h;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
    }
    ctx.fill('evenodd');
  }

  async function fetchGreatLakesFeatures() {
    const urls = [
      'https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@master/geojson/ne_50m_lakes.geojson',
      'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_lakes.geojson'
    ];
    for (let i = 0; i < urls.length; i++) {
      try {
        const res = await fetch(urls[i]);
        if (!res.ok) continue;
        const geo = await res.json();
        if (geo && Array.isArray(geo.features)) {
          const lakes = geo.features.filter(isGreatLakesFeature);
          if (lakes.length >= 4) return lakes;
        }
      } catch (e) { /* try fallback */ }
    }
    return GREAT_LAKES_FALLBACK;
  }

  // Links all 5 Great Lakes into one unified navigable inland sea basin on the coarse A* ocean mesh
  function connectGreatLakesSeaBasin() {
    if (typeof buildSeaNavGrid !== 'function') return;
    buildSeaNavGrid();
    if (typeof carveStraitCorridor !== 'function' || typeof seaNavWater === 'undefined' || typeof seaBasinGrid === 'undefined') {
      return;
    }

    // Ensure narrow Lake Erie / Ontario centers register as navigable water & link the 4 Great Lakes channels
    const lakeChannels = [
      [-87.5, 47.7, -85.0, 46.8, 0], // Lake Superior spine
      [-84.8, 46.5, -83.8, 46.0, 0], // St. Marys River (Superior <-> Huron)
      [-85.4, 45.8, -84.2, 45.8, 0], // Straits of Mackinac (Michigan <-> Huron)
      [-82.4, 43.1, -83.0, 41.9, 0], // St. Clair & Detroit River (Huron <-> Erie)
      [-82.8, 41.9, -79.1, 42.8, 0], // Lake Erie spine
      [-79.1, 42.8, -79.1, 43.4, 0], // Niagara River (Erie <-> Ontario)
      [-79.2, 43.5, -76.5, 43.8, 0]  // Lake Ontario spine
    ];
    for (let i = 0; i < lakeChannels.length; i++) {
      const ch = lakeChannels[i];
      carveStraitCorridor(ch[0], ch[1], ch[2], ch[3], ch[4]);
    }

    // Re-run 8-connected sea basin flood-fill so all 5 Great Lakes share a single unified Basin ID
    seaBasinGrid.fill(0);
    let nextBasin = 1;
    const queue = new Int32Array(NAV_SIZE);
    for (let i = 0; i < NAV_SIZE; i++) {
      if (!seaNavWater[i] || seaBasinGrid[i] !== 0) continue;
      const bId = nextBasin++;
      let head = 0, tail = 0;
      queue[tail++] = i;
      seaBasinGrid[i] = bId;

      while (head < tail) {
        const curr = queue[head++];
        const cx = curr % NAV_W;
        const cy = (curr - cx) / NAV_W;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = cy + dy;
          if (ny < 0 || ny >= NAV_H) continue;
          const row = ny * NAV_W;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nIdx = row + wrapNavX(cx + dx);
            if (seaNavWater[nIdx] && seaBasinGrid[nIdx] === 0) {
              seaBasinGrid[nIdx] = bId;
              queue[tail++] = nIdx;
            }
          }
        }
      }
    }
  }

  // Carves the Great Lakes water mask into 1440×720 simulation grids across any era & keeps capitals on dry land
  function carveGreatLakesIntoSimGrids(forceLiveSync) {
    if (!greatLakesMask1440) return;

    let baseModified = false;
    let liveModified = false;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (!greatLakesMask1440[i]) continue;
      if (state.baseOwnerGrid[i] !== WATER_ID) {
        state.baseOwnerGrid[i] = WATER_ID;
        baseModified = true;
      }
      if (forceLiveSync || state.ownerGrid[i] !== WATER_ID) {
        if (state.ownerGrid[i] !== WATER_ID) liveModified = true;
        state.ownerGrid[i] = WATER_ID;
        state.controlGrid[i] = WATER_ID;
      }
    }

    // Re-snap any COUNTRY_DEFS capital (e.g. Toronto on Lake Ontario) if it landed on a carved lake pixel
    if (baseModified && typeof COUNTRY_DEFS !== 'undefined' && typeof snapToEmpireCell === 'function') {
      for (let i = 0; i < COUNTRY_DEFS.length; i++) {
        const def = COUNTRY_DEFS[i];
        if (!def || !def._projCap) continue;
        const cIdx = def._projCap.y * GRID_W + def._projCap.x;
        if (state.baseOwnerGrid[cIdx] !== i) {
          def._projCap = snapToEmpireCell(i, def._projCap.x, def._projCap.y, state.baseOwnerGrid);
        }
      }
    }

    if (baseModified) {
      connectGreatLakesSeaBasin();
    }

    if ((liveModified || forceLiveSync) && state.empires && state.empires.length > 0) {
      if (typeof snapToEmpireCell === 'function' && typeof gridToVec3 === 'function') {
        for (let i = 0; i < state.empires.length; i++) {
          const emp = state.empires[i];
          if (!emp || !emp.alive) continue;
          const cIdx = emp.capY * GRID_W + emp.capX;
          if (state.ownerGrid[cIdx] !== emp.id) {
            const pt = snapToEmpireCell(emp.id, emp.capX, emp.capY, state.ownerGrid);
            emp.capX = pt.x;
            emp.capY = pt.y;
            emp.capVec = gridToVec3(emp.capX, emp.capY, GLOBE_RADIUS * 1.004);
          }
        }
      }
      if (typeof rebuildComponents === 'function') rebuildComponents();
      if (typeof recomputeStats === 'function') recomputeStats(state.phase === 'selecting');
      state.frontierCache = null;
      state.homeFrontierCache = null;
    }
  }

  // Draws crisp 2× (2880×1440) Natural Earth 50m coastlines, Great Lakes & exact country border polygons
  // without stamping giant fake circles over microstates or island nations
  async function bakeVectorCoastlinesAsync() {
    if (vectorBakeStarted || typeof d3 === 'undefined' || typeof topojson === 'undefined') return;
    vectorBakeStarted = true;
    try {
      const urls = [
        'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json',
        'https://unpkg.com/world-atlas@2/countries-50m.json'
      ];
      const lakesPromise = fetchGreatLakesFeatures();
      let world = null;
      for (let i = 0; i < urls.length; i++) {
        try {
          const res = await fetch(urls[i]);
          if (res.ok) {
            world = await res.json();
            break;
          }
        } catch (e) { /* try fallback */ }
      }
      const greatLakesFeats = await lakesPromise;
      if (!world) return;

      const countriesGeo = topojson.feature(world, world.objects.countries);
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = GEO_W;
      maskCanvas.height = GEO_H;
      const mCtx = maskCanvas.getContext('2d');
      mCtx.fillStyle = '#000000';
      mCtx.fillRect(0, 0, GEO_W, GEO_H);

      const hiProj = d3.geoEquirectangular()
        .scale(GEO_W / (2 * Math.PI))
        .translate([GEO_W / 2, GEO_H / 2]);
      const pathGen = d3.geoPath(hiProj, mCtx);

      // 1. Render pure anti-aliased Natural Earth 50m coastlines (zero fake giant circles!)
      mCtx.fillStyle = '#ffffff';
      mCtx.beginPath();
      pathGen(countriesGeo);
      mCtx.fill();

      // 1B. Carve the 5 North American Great Lakes out of the 2880×1440 land mask & build 1440×720 water mask
      const vecSize = GEO_W * GEO_H;
      if (greatLakesFeats && greatLakesFeats.length > 0) {
        const lakeCanvas = document.createElement('canvas');
        lakeCanvas.width = GEO_W;
        lakeCanvas.height = GEO_H;
        const lCtx = lakeCanvas.getContext('2d');
        lCtx.fillStyle = '#000000';
        lCtx.fillRect(0, 0, GEO_W, GEO_H);
        lCtx.fillStyle = '#ffffff';

        mCtx.fillStyle = '#000000';
        for (let i = 0; i < greatLakesFeats.length; i++) {
          drawDirectEquiFeature(mCtx, greatLakesFeats[i], GEO_W, GEO_H);
          drawDirectEquiFeature(lCtx, greatLakesFeats[i], GEO_W, GEO_H);
        }

        const lakeImg = lCtx.getImageData(0, 0, GEO_W, GEO_H).data;
        greatLakesMask2x = new Uint8Array(vecSize);
        for (let i = 0, p = 0; i < vecSize; i++, p += 4) {
          greatLakesMask2x[i] = lakeImg[p];
        }

        // Downsample 2880×1440 lakes -> 1440×720 simulation water mask (cell is lake if ≥2 of 4 subpixels are lake)
        greatLakesMask1440 = new Uint8Array(GRID_SIZE);
        for (let y = 0; y < GRID_H; y++) {
          const sRow = y * GRID_W;
          const gRow0 = (y * 2) * GEO_W;
          const gRow1 = gRow0 + GEO_W;
          for (let x = 0; x < GRID_W; x++) {
            const gx = x * 2;
            const hits =
              (greatLakesMask2x[gRow0 + gx] >= 128 ? 1 : 0) +
              (greatLakesMask2x[gRow0 + gx + 1] >= 128 ? 1 : 0) +
              (greatLakesMask2x[gRow1 + gx] >= 128 ? 1 : 0) +
              (greatLakesMask2x[gRow1 + gx + 1] >= 128 ? 1 : 0);
            if (hits >= 2) greatLakesMask1440[sRow + x] = 1;
          }
        }
      }

      // 2. Scanline-rasterize exact 2× (2880×1440) country IDs (normal states first, microstates/enclaves on top)
      const vecOwner = new Uint8Array(vecSize);
      vecOwner.fill(255);

      if (typeof COUNTRY_DEFS !== 'undefined') {
        const defByIso = new Map();
        const defByName = new Map();
        COUNTRY_DEFS.forEach((def, idx) => {
          defByIso.set(def.iso, idx);
          defByName.set(def.name.toLowerCase(), idx);
          if (def.altNames) {
            def.altNames.forEach(an => defByName.set(an.toLowerCase(), idx));
          }
        });

        const microPass = [];
        const enclaveNames = new Set(['Lesotho', 'Eswatini', 'Gambia', 'Brunei', 'Cyprus']);

        for (let i = 0; i < countriesGeo.features.length; i++) {
          const feat = countriesGeo.features[i];
          const isoStr = feat.id != null ? String(feat.id).padStart(3, '0') : '';
          const propName = (feat.properties && feat.properties.name) ? feat.properties.name.toLowerCase() : '';

          if (isoStr === '010' || propName.includes('antarctica')) {
            rasterizeRingsToByteGrid(collectRingsProjected(feat, hiProj), 254, vecOwner, GEO_W, GEO_H);
            continue;
          }

          let defIdx = defByIso.has(isoStr) ? defByIso.get(isoStr) : undefined;
          if (defIdx === undefined && defByName.has(propName)) {
            defIdx = defByName.get(propName);
          }
          if (defIdx === undefined) continue;

          const def = COUNTRY_DEFS[defIdx];
          if (def.microstateRadius || enclaveNames.has(def.name)) {
            microPass.push({ feat, defIdx });
          } else {
            rasterizeRingsToByteGrid(collectRingsProjected(feat, hiProj), defIdx, vecOwner, GEO_W, GEO_H);
          }
        }

        // Paint microstates & enclaves cleanly on top so they're never overwritten by neighbors
        for (let i = 0; i < microPass.length; i++) {
          const item = microPass[i];
          rasterizeRingsToByteGrid(collectRingsProjected(item.feat, hiProj), item.defIdx, vecOwner, GEO_W, GEO_H);
        }

        // Count real 2× pixels per country; ONLY stamp a tiny ~1.05px dot if Natural Earth 50m had 0 pixels
        const vecCounts = new Int32Array(COUNTRY_DEFS.length);
        for (let i = 0; i < vecSize; i++) {
          const v = vecOwner[i];
          if (v < COUNTRY_DEFS.length) vecCounts[v]++;
        }

        const preMask = mCtx.getImageData(0, 0, GEO_W, GEO_H).data;
        for (let idx = 0; idx < COUNTRY_DEFS.length; idx++) {
          if (vecCounts[idx] > 0) continue;
          const def = COUNTRY_DEFS[idx];
          const pt = def._projCap || lonLatToGrid(def.coords[0], def.coords[1]);
          const cx = Math.max(1, Math.min(GEO_W - 2, pt.x * 2 + 1));
          const cy = Math.max(1, Math.min(GEO_H - 2, pt.y * 2 + 1));

          // Compact 5-pixel miniature dot (proportional to tiny real 50m islands, never a giant blob)
          vecOwner[cy * GEO_W + cx] = idx;
          vecOwner[cy * GEO_W + ((cx - 1 + GEO_W) % GEO_W)] = idx;
          vecOwner[cy * GEO_W + ((cx + 1) % GEO_W)] = idx;
          vecOwner[(cy - 1) * GEO_W + cx] = idx;
          vecOwner[(cy + 1) * GEO_W + cx] = idx;

          // Only add a tiny island speck to vectorLandMask if Natural Earth 50m has no land nearby
          let hasNearbyLand = false;
          for (let dy = -3; dy <= 3 && !hasNearbyLand; dy++) {
            const py = Math.max(0, Math.min(GEO_H - 1, cy + dy));
            const pRow = py * GEO_W;
            for (let dx = -3; dx <= 3; dx++) {
              const px = (cx + dx + GEO_W) % GEO_W;
              if (preMask[(pRow + px) * 4] >= 128) {
                hasNearbyLand = true;
                break;
              }
            }
          }
          if (!hasNearbyLand) {
            mCtx.beginPath();
            mCtx.arc(cx + 0.5, cy + 0.5, 1.15, 0, Math.PI * 2);
            mCtx.fill();
          }
        }

        // Heal 1-pixel inter-country sliver gaps inside continents
        const healed = new Uint8Array(vecOwner);
        for (let y = 1; y < GEO_H - 1; y++) {
          const row = y * GEO_W;
          for (let x = 0; x < GEO_W; x++) {
            const idx = row + x;
            if (vecOwner[idx] !== 255) continue;
            const nL = vecOwner[row + (x === 0 ? GEO_W - 1 : x - 1)];
            const nR = vecOwner[row + (x === GEO_W - 1 ? 0 : x + 1)];
            const nU = vecOwner[idx - GEO_W];
            const nD = vecOwner[idx + GEO_W];
            let cnt = 0, first = 255;
            if (nL < 254) { cnt++; first = nL; }
            if (nR < 254) { cnt++; if (first === 255) first = nR; }
            if (nU < 254) { cnt++; if (first === 255) first = nU; }
            if (nD < 254) { cnt++; if (first === 255) first = nD; }
            if (cnt >= 3) healed[idx] = first;
          }
        }
        vecOwner.set(healed);

        // Carve Great Lakes out of 2026 2× vector owner BEFORE water dilation so lake shores get crisp country outlines
        if (greatLakesMask2x) {
          for (let i = 0; i < vecSize; i++) {
            if (greatLakesMask2x[i] >= 128) vecOwner[i] = 255;
          }
        }

        // 2-pass water-only dilation so anti-aliased 2× shorelines never sample ocean fallback
        let dilA = vecOwner;
        let dilB = new Uint8Array(vecSize);
        for (let pass = 0; pass < 2; pass++) {
          const src = pass === 0 ? dilA : dilB;
          const dst = pass === 0 ? dilB : dilA;
          for (let y = 0; y < GEO_H; y++) {
            const row = y * GEO_W;
            const upRow = y > 0 ? row - GEO_W : row;
            const dnRow = y < GEO_H - 1 ? row + GEO_W : row;
            for (let x = 0; x < GEO_W; x++) {
              const idx = row + x;
              const v = src[idx];
              if (v !== 255) {
                dst[idx] = v;
                continue;
              }
              const lx = x === 0 ? GEO_W - 1 : x - 1;
              const rx = x === GEO_W - 1 ? 0 : x + 1;
              let pick = 255;
              if (src[row + lx] !== 255) pick = src[row + lx];
              else if (src[row + rx] !== 255) pick = src[row + rx];
              else if (src[upRow + x] !== 255) pick = src[upRow + x];
              else if (src[dnRow + x] !== 255) pick = src[dnRow + x];
              else if (src[upRow + lx] !== 255) pick = src[upRow + lx];
              else if (src[upRow + rx] !== 255) pick = src[upRow + rx];
              else if (src[dnRow + lx] !== 255) pick = src[dnRow + lx];
              else if (src[dnRow + rx] !== 255) pick = src[dnRow + rx];
              dst[idx] = pick;
            }
          }
        }

        vectorOwner2026 = new Uint8Array(dilA);
        if (!customScenarioActive) {
          uploadVectorOwnerData(vectorOwner2026, true);
        }
      }

      const maskData = mCtx.getImageData(0, 0, GEO_W, GEO_H).data;
      vectorLandMask = new Uint8Array(vecSize);
      for (let i = 0, p = 0; i < vecSize; i++, p += 4) {
        vectorLandMask[i] = maskData[p];
      }

      // Carve Great Lakes into live 1440×720 simulation grids & link unified Great Lakes naval basin
      carveGreatLakesIntoSimGrids(true);

      bakeGeoTexture(vectorLandMask);
      syncOwnerAndPaletteTextures(true);
    } catch (err) {
      console.warn('[Frontlines Visuals] Vector coastline enhancement skipped:', err);
    } finally {
      if (vectorReadyResolve) {
        vectorReadyResolve(vectorLandMask);
        vectorReadyResolve = null;
      }
    }
  }

  // Uploads any 2880×1440 scenario owner grid (0..252 = nation, 254 = ICE, 255 = WATER) into the HD shader
  function uploadVectorOwnerData(rawOwnerArr, alreadyDilated) {
    const vecSize = GEO_W * GEO_H;
    if (!rawOwnerArr || rawOwnerArr.length !== vecSize) return;

    let finalArr;
    if (alreadyDilated) {
      finalArr = rawOwnerArr;
    } else {
      let dilA = new Uint8Array(rawOwnerArr);
      if (greatLakesMask2x) {
        for (let i = 0; i < vecSize; i++) {
          if (greatLakesMask2x[i] >= 128) dilA[i] = 255;
        }
      }
      let dilB = new Uint8Array(vecSize);
      for (let pass = 0; pass < 2; pass++) {
        const src = pass === 0 ? dilA : dilB;
        const dst = pass === 0 ? dilB : dilA;
        for (let y = 0; y < GEO_H; y++) {
          const row = y * GEO_W;
          const upRow = y > 0 ? row - GEO_W : row;
          const dnRow = y < GEO_H - 1 ? row + GEO_W : row;
          for (let x = 0; x < GEO_W; x++) {
            const idx = row + x;
            const v = src[idx];
            if (v !== 255) {
              dst[idx] = v;
              continue;
            }
            const lx = x === 0 ? GEO_W - 1 : x - 1;
            const rx = x === GEO_W - 1 ? 0 : x + 1;
            let pick = 255;
            if (src[row + lx] !== 255) pick = src[row + lx];
            else if (src[row + rx] !== 255) pick = src[row + rx];
            else if (src[upRow + x] !== 255) pick = src[upRow + x];
            else if (src[dnRow + x] !== 255) pick = src[dnRow + x];
            else if (src[upRow + lx] !== 255) pick = src[upRow + lx];
            else if (src[upRow + rx] !== 255) pick = src[upRow + rx];
            else if (src[dnRow + lx] !== 255) pick = src[dnRow + lx];
            else if (src[dnRow + rx] !== 255) pick = src[dnRow + rx];
            dst[idx] = pick;
          }
        }
      }
      finalArr = dilA;
    }

    if (vectorOwnerTexture) vectorOwnerTexture.dispose();
    vectorOwnerTexture = new THREE.DataTexture(
      finalArr,
      GEO_W,
      GEO_H,
      THREE.LuminanceFormat,
      THREE.UnsignedByteType
    );
    vectorOwnerTexture.minFilter = THREE.NearestFilter;
    vectorOwnerTexture.magFilter = THREE.NearestFilter;
    vectorOwnerTexture.wrapS = THREE.RepeatWrapping;
    vectorOwnerTexture.wrapT = THREE.ClampToEdgeWrapping;
    vectorOwnerTexture.flipY = false;
    vectorOwnerTexture.generateMipmaps = false;
    vectorOwnerTexture.unpackAlignment = 1;
    vectorOwnerTexture.needsUpdate = true;
    hasVectorOwner = true;

    if (hdUniforms) {
      hdUniforms.uVectorOwnerTex.value = vectorOwnerTexture;
      hdUniforms.uHasVectorOwner.value = 1.0;
    }
  }

  // ===========================================================================
  // 4. FAST GPU PALETTE & DILATED OWNER DATA SYNC (ZERO COASTAL BLEED)
  // ===========================================================================
  function computeUniformOwners() {
    uniformOwner.fill(-2); // -2 = unseen, -1 = split by Border Peace, >=0 = uniform owner
    const bGrid = state.baseOwnerGrid;
    const oGrid = state.ownerGrid;
    for (let i = 0; i < GRID_SIZE; i++) {
      const base = bGrid[i];
      if (base >= ICE_ID) continue;
      const cur = oGrid[i];
      const u = uniformOwner[base];
      if (u === -2) uniformOwner[base] = cur;
      else if (u !== cur) uniformOwner[base] = -1;
    }
  }

  function syncPaletteTexture() {
    const allianceOverlay = (state.displayMode === 'alliances' && typeof computeAllianceOverlayMap === 'function')
      ? computeAllianceOverlayMap()
      : null;
    state.allianceOverlayCache = allianceOverlay;

    for (let id = 0; id < state.empires.length && id < 253; id++) {
      const emp = state.empires[id];
      if (!emp) continue;

      let er, eg, eb;
      let isVassalOutline = false;
      if (allianceOverlay && allianceOverlay[id]) {
        const st = allianceOverlay[id];
        er = st.rgb[0];
        eg = st.rgb[1];
        eb = st.rgb[2];
        isVassalOutline = st.isVassal;
      } else {
        const colorOwner = (emp.overlordId >= 0 && state.empires[emp.overlordId]?.alive)
          ? state.empires[emp.overlordId]
          : emp;
        er = colorOwner.rgb[0];
        eg = colorOwner.rgb[1];
        eb = colorOwner.rgb[2];
      }

      // Row 0 (v = 0.125): Rich, high-contrast Paradox land fill
      const p0 = id * 4;
      paletteData[p0]     = Math.min(255, Math.round(er * 0.42 + 8));
      paletteData[p0 + 1] = Math.min(255, Math.round(eg * 0.42 + 10));
      paletteData[p0 + 2] = Math.min(255, Math.round(eb * 0.42 + 15));
      paletteData[p0 + 3] = 255;

      // Row 1 (v = 0.375): Crisp bright country border color (gold-yellow for vassals in Alliance mode)
      const p1 = (256 + id) * 4;
      paletteData[p1]     = isVassalOutline ? 253 : Math.min(255, Math.round(er * 1.16 + 44));
      paletteData[p1 + 1] = isVassalOutline ? 224 : Math.min(255, Math.round(eg * 1.16 + 44));
      paletteData[p1 + 2] = isVassalOutline ? 71  : Math.min(255, Math.round(eb * 1.16 + 44));
      paletteData[p1 + 3] = 255;

      // Row 2 (v = 0.625): Live metadata for 2× vector borders (flash, hovered/alive, uniform owner remap)
      const inRed = state.flashRedSet && state.flashRedSet.has(id);
      const inBlue = !inRed && state.flashBlueSet && state.flashBlueSet.has(id);
      const flashByte = inRed ? 255 : (inBlue ? 128 : 0);
      const metaFlags = (id === state.hoveredEmpId ? 1 : 0) | (emp.alive ? 2 : 0);
      const uOwn = uniformOwner[id];
      const remapByte = (uOwn >= 0 && uOwn < 253) ? uOwn : id;

      const p2 = (512 + id) * 4;
      paletteData[p2]     = flashByte;
      paletteData[p2 + 1] = metaFlags;
      paletteData[p2 + 2] = remapByte;
      paletteData[p2 + 3] = 255;
    }

    // Reset unused slots when switching to historical scenarios with fewer than 196 nations
    for (let id = state.empires.length; id < 254; id++) {
      const p0 = id * 4;
      paletteData[p0] = 7; paletteData[p0 + 1] = 15; paletteData[p0 + 2] = 32; paletteData[p0 + 3] = 255;
      const p1 = (256 + id) * 4;
      paletteData[p1] = 24; paletteData[p1 + 1] = 52; paletteData[p1 + 2] = 88; paletteData[p1 + 3] = 255;
      const p2 = (512 + id) * 4;
      paletteData[p2] = 0; paletteData[p2 + 1] = 0; paletteData[p2 + 2] = id; paletteData[p2 + 3] = 255;
    }

    // Index 254 = Antarctica glacial ice sheet
    const ice0 = 254 * 4;
    paletteData[ice0] = 28; paletteData[ice0 + 1] = 44; paletteData[ice0 + 2] = 66; paletteData[ice0 + 3] = 255;
    const ice1 = (256 + 254) * 4;
    paletteData[ice1] = 74; paletteData[ice1 + 1] = 108; paletteData[ice1 + 2] = 148; paletteData[ice1 + 3] = 255;
    const ice2 = (512 + 254) * 4;
    paletteData[ice2] = 0; paletteData[ice2 + 1] = 2; paletteData[ice2 + 2] = 254; paletteData[ice2 + 3] = 255;

    // Index 255 = Water fallback
    const w0 = 255 * 4;
    paletteData[w0] = 7; paletteData[w0 + 1] = 15; paletteData[w0 + 2] = 32; paletteData[w0 + 3] = 255;
    const w1 = (256 + 255) * 4;
    paletteData[w1] = 24; paletteData[w1 + 1] = 52; paletteData[w1 + 2] = 88; paletteData[w1 + 3] = 255;
    const w2 = (512 + 255) * 4;
    paletteData[w2] = 0; paletteData[w2 + 1] = 0; paletteData[w2 + 2] = 255; paletteData[w2 + 3] = 255;

    paletteTexture.needsUpdate = true;
  }

  function syncOwnerAndPaletteTextures(forceFull) {
    const cur = {
      tick: state.tickCount,
      phase: state.phase,
      hover: state.hoveredEmpId,
      diplo: state.selectedDiploId,
      displayMode: state.displayMode,
      alliances: state.alliances ? state.alliances.size : 0,
      truces: state.truces ? state.truces.size : 0,
      offLen: state.offensives ? state.offensives.length : 0,
      redSize: state.flashRedSet ? state.flashRedSet.size : 0,
      blueSize: state.flashBlueSet ? state.flashBlueSet.size : 0,
      flashRebuild: state.lastFlashRebuild || 0
    };

    // Skip heavy 1440×720 owner texture upload ONLY when index.html set mapDirty purely for flash pulse
    if (
      !forceFull &&
      cur.flashRebuild !== lastOwnerSyncState.flashRebuild &&
      cur.tick === lastOwnerSyncState.tick &&
      cur.phase === lastOwnerSyncState.phase &&
      cur.hover === lastOwnerSyncState.hover &&
      cur.diplo === lastOwnerSyncState.diplo &&
      cur.alliances === lastOwnerSyncState.alliances &&
      cur.truces === lastOwnerSyncState.truces &&
      cur.offLen === lastOwnerSyncState.offLen &&
      cur.redSize === lastOwnerSyncState.redSize &&
      cur.blueSize === lastOwnerSyncState.blueSize
    ) {
      lastOwnerSyncState.flashRebuild = cur.flashRebuild;
      syncPaletteTexture();
      return;
    }
    lastOwnerSyncState = cur;

    computeUniformOwners();
    syncPaletteTexture();

    // Precompute per-empire flash code & flags for O(1) lookup inside pixel loop
    const flashByEmp = new Uint8Array(256);
    const flagByEmp = new Uint8Array(256);
    if (state.flashRedSet) {
      state.flashRedSet.forEach(id => { if (id >= 0 && id < 253) flashByEmp[id] = 255; });
    }
    if (state.flashBlueSet) {
      state.flashBlueSet.forEach(id => { if (id >= 0 && id < 253 && flashByEmp[id] === 0) flashByEmp[id] = 128; });
    }
    if (state.hoveredEmpId >= 0 && state.hoveredEmpId < 253) {
      flagByEmp[state.hoveredEmpId] |= 1;
    }

    const bGrid = state.baseOwnerGrid;
    const oGrid = state.ownerGrid;
    const cGrid = state.controlGrid;

    for (let i = 0; i < GRID_SIZE; i++) {
      const own = oGrid[i];
      if (own === WATER_ID) {
        dilSrcOwner[i] = 255;
        dilSrcFlash[i] = 0;
        dilSrcFlags[i] = 0;
        dilSrcCtrl[i] = 255;
      } else if (own === ICE_ID) {
        dilSrcOwner[i] = 254;
        dilSrcFlash[i] = 0;
        dilSrcFlags[i] = 0;
        dilSrcCtrl[i] = 254;
      } else {
        dilSrcOwner[i] = own;
        dilSrcFlash[i] = flashByEmp[own];
        const ctrl = cGrid[i];
        const occupied = (ctrl !== own && ctrl < ICE_ID);
        const baseOwn = bGrid[i];
        // Flag bit 1 (value 2) ONLY on countries sliced across multiple owners by a partial Border Peace
        const isSplit = (baseOwn < ICE_ID && uniformOwner[baseOwn] === -1);
        dilSrcFlags[i] = flagByEmp[own] | (isSplit ? 2 : 0) | (occupied ? 4 : 0);
        dilSrcCtrl[i] = occupied ? ctrl : own;
      }
    }

    // 2-pass nearest-neighbor dilation of land IDs into adjacent water pixels
    // Guarantees the crisp 2× vector coastline mask NEVER picks up ocean pixels or staircase coast edges!
    for (let pass = 0; pass < 2; pass++) {
      const sO = pass === 0 ? dilSrcOwner : dilDstOwner;
      const dO = pass === 0 ? dilDstOwner : dilSrcOwner;
      const sF = pass === 0 ? dilSrcFlash : dilDstFlash;
      const dF = pass === 0 ? dilDstFlash : dilSrcFlash;
      const sG = pass === 0 ? dilSrcFlags : dilDstFlags;
      const dG = pass === 0 ? dilDstFlags : dilSrcFlags;
      const sC = pass === 0 ? dilSrcCtrl : dilDstCtrl;
      const dC = pass === 0 ? dilDstCtrl : dilSrcCtrl;

      for (let y = 0; y < GRID_H; y++) {
        const row = y * GRID_W;
        const upRow = y > 0 ? row - GRID_W : row;
        const dnRow = y < GRID_H - 1 ? row + GRID_W : row;
        for (let x = 0; x < GRID_W; x++) {
          const idx = row + x;
          const own = sO[idx];
          if (own !== 255) {
            dO[idx] = own;
            dF[idx] = sF[idx];
            dG[idx] = sG[idx];
            dC[idx] = sC[idx];
            continue;
          }
          const lx = x === 0 ? GRID_W - 1 : x - 1;
          const rx = x === GRID_W - 1 ? 0 : x + 1;
          let pick = -1;
          if (sO[row + lx] !== 255) pick = row + lx;
          else if (sO[row + rx] !== 255) pick = row + rx;
          else if (sO[upRow + x] !== 255) pick = upRow + x;
          else if (sO[dnRow + x] !== 255) pick = dnRow + x;
          else if (sO[upRow + lx] !== 255) pick = upRow + lx;
          else if (sO[upRow + rx] !== 255) pick = upRow + rx;
          else if (sO[dnRow + lx] !== 255) pick = dnRow + lx;
          else if (sO[dnRow + rx] !== 255) pick = dnRow + rx;

          if (pick !== -1) {
            dO[idx] = sO[pick];
            dF[idx] = sF[pick];
            dG[idx] = sG[pick];
            dC[idx] = sC[pick];
          } else {
            dO[idx] = 255;
            dF[idx] = 0;
            dG[idx] = 0;
            dC[idx] = 255;
          }
        }
      }
    }

    // After 2 passes, results live in dilSrc*
    for (let i = 0, p = 0; i < GRID_SIZE; i++, p += 4) {
      ownerData[p]     = dilSrcOwner[i];
      ownerData[p + 1] = dilSrcFlash[i];
      ownerData[p + 2] = dilSrcFlags[i];
      ownerData[p + 3] = dilSrcCtrl[i];
    }

    ownerTexture.needsUpdate = true;
  }

  // ===========================================================================
  // 5. CUSTOM HD GLOBE SHADER MATERIAL
  //    • Vector-sharp 2× coastlines + dark shoreline ink outline
  //    • Exact 2× Natural Earth 50m country & microstate borders (dynamic conquests!)
  //    • Crisp high-res diagonal occupation stripes
  //    • Strictly WATER-ONLY side-angled specular reflection (zero glare on land)
  //    • Unwashed, high-contrast borders rendered ON TOP of mountain relief
  // ===========================================================================
  function buildHDGlobeMaterial() {
    ownerTexture = new THREE.DataTexture(ownerData, GRID_W, GRID_H, THREE.RGBAFormat, THREE.UnsignedByteType);
    ownerTexture.minFilter = THREE.NearestFilter;
    ownerTexture.magFilter = THREE.NearestFilter;
    ownerTexture.wrapS = THREE.RepeatWrapping;
    ownerTexture.wrapT = THREE.ClampToEdgeWrapping;
    ownerTexture.flipY = false;
    ownerTexture.generateMipmaps = false;

    paletteTexture = new THREE.DataTexture(paletteData, 256, 4, THREE.RGBAFormat, THREE.UnsignedByteType);
    paletteTexture.minFilter = THREE.NearestFilter;
    paletteTexture.magFilter = THREE.NearestFilter;
    paletteTexture.wrapS = THREE.ClampToEdgeWrapping;
    paletteTexture.wrapT = THREE.ClampToEdgeWrapping;
    paletteTexture.flipY = false;
    paletteTexture.generateMipmaps = false;

    // 1×1 dummy placeholders until initial textures finish baking
    const dummyGeo = new THREE.DataTexture(new Uint8Array([0, 128, 0, 255]), 1, 1, THREE.RGBAFormat);
    dummyGeo.needsUpdate = true;
    const dummyVecOwner = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.LuminanceFormat, THREE.UnsignedByteType);
    dummyVecOwner.needsUpdate = true;

    hdUniforms = {
      uGeoTex:         { value: dummyGeo },
      uVectorOwnerTex: { value: dummyVecOwner },
      uOwnerTex:       { value: ownerTexture },
      uPaletteTex:     { value: paletteTexture },
      uSunDir:         { value: new THREE.Vector3(0.75, 0.42, 0.50).normalize() },
      uFlashPulse:     { value: 0.0 },
      uReliefEnabled:  { value: 1.0 },
      uHasVectorMask:  { value: 0.0 },
      uHasVectorOwner: { value: 0.0 }
    };

    const vertexShader = `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `;

    const fragmentShader = `
      uniform sampler2D uGeoTex;
      uniform sampler2D uVectorOwnerTex;
      uniform sampler2D uOwnerTex;
      uniform sampler2D uPaletteTex;
      uniform vec3 uSunDir;
      uniform float uFlashPulse;
      uniform float uReliefEnabled;
      uniform float uHasVectorMask;
      uniform float uHasVectorOwner;

      varying vec2 vUv;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;

      const vec2 GRID_SIZE_F = vec2(1440.0, 720.0);
      const vec2 VEC_SIZE_F  = vec2(2880.0, 1440.0);

      bool sameId(float a, float b) {
        return abs(a - b) < 0.0019;
      }

      vec3 getFillColor(float idNorm) {
        float idx = floor(idNorm * 255.0 + 0.5);
        return texture2D(uPaletteTex, vec2((idx + 0.5) / 256.0, 0.125)).rgb;
      }

      vec3 getBorderColor(float idNorm) {
        float idx = floor(idNorm * 255.0 + 0.5);
        return texture2D(uPaletteTex, vec2((idx + 0.5) / 256.0, 0.375)).rgb;
      }

      vec4 getEmpMeta(float idNorm) {
        float idx = floor(idNorm * 255.0 + 0.5);
        return texture2D(uPaletteTex, vec2((idx + 0.5) / 256.0, 0.625));
      }

      float remapVectorId(float rawId) {
        return getEmpMeta(rawId).b;
      }

      void main() {
        vec3 N = normalize(vWorldNormal);
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Flip Y for DataTexture lookups (row 0 = North Pole -> vUv.y = 1.0)
        vec2 oUv = vec2(vUv.x, 1.0 - vUv.y);
        vec4 geo = texture2D(uGeoTex, oUv);
        float landMaskRaw = geo.r;   // 2× anti-aliased Natural Earth 50m land mask
        float reliefOrSea = geo.g;   // Hillshade on land, seafloor relief on water
        float bathyOrElev = geo.b;   // Mountain elevation on land, coastal bathymetry on water
        float alpinePeak  = smoothstep(0.64, 0.92, bathyOrElev) * smoothstep(0.90, 0.99, landMaskRaw);

        vec2 coord = oUv * GRID_SIZE_F - 0.5;
        vec2 base = floor(coord);
        vec2 f = fract(coord);

        vec4 s00 = texture2D(uOwnerTex, (base + vec2(0.5, 0.5)) / GRID_SIZE_F);
        vec4 s10 = texture2D(uOwnerTex, (base + vec2(1.5, 0.5)) / GRID_SIZE_F);
        vec4 s01 = texture2D(uOwnerTex, (base + vec2(0.5, 1.5)) / GRID_SIZE_F);
        vec4 s11 = texture2D(uOwnerTex, (base + vec2(1.5, 1.5)) / GRID_SIZE_F);

        float w00 = (1.0 - f.x) * (1.0 - f.y);
        float w10 = f.x * (1.0 - f.y);
        float w01 = (1.0 - f.x) * f.y;
        float w11 = f.x * f.y;

        // Live 1440×720 reconstruction (for occupation stripes & Border-Peace-split countries)
        float lid0 = s00.r;
        float lid1 = s10.r;
        float lid2 = s01.r;
        float lid3 = s11.r;

        float lwt0 = w00 + (sameId(lid1, lid0) ? w10 : 0.0) + (sameId(lid2, lid0) ? w01 : 0.0) + (sameId(lid3, lid0) ? w11 : 0.0);
        float lwt1 = (sameId(lid0, lid1) ? w00 : 0.0) + w10 + (sameId(lid2, lid1) ? w01 : 0.0) + (sameId(lid3, lid1) ? w11 : 0.0);
        float lwt2 = (sameId(lid0, lid2) ? w00 : 0.0) + (sameId(lid1, lid2) ? w10 : 0.0) + w01 + (sameId(lid3, lid2) ? w11 : 0.0);
        float lwt3 = (sameId(lid0, lid3) ? w00 : 0.0) + (sameId(lid1, lid3) ? w10 : 0.0) + (sameId(lid2, lid3) ? w01 : 0.0) + w11;

        vec4 liveBest = s00;
        float liveBestWt = lwt0;
        if (lwt1 > liveBestWt) { liveBestWt = lwt1; liveBest = s10; }
        if (lwt2 > liveBestWt) { liveBestWt = lwt2; liveBest = s01; }
        if (lwt3 > liveBestWt) { liveBestWt = lwt3; liveBest = s11; }

        float fl0 = floor(s00.b * 255.0 + 0.5);
        float fl1 = floor(s10.b * 255.0 + 0.5);
        float fl2 = floor(s01.b * 255.0 + 0.5);
        float fl3 = floor(s11.b * 255.0 + 0.5);
        float anySplit = max(
          max(mod(floor(fl0 * 0.5), 2.0), mod(floor(fl1 * 0.5), 2.0)),
          max(mod(floor(fl2 * 0.5), 2.0), mod(floor(fl3 * 0.5), 2.0))
        );

        // ---------------------------------------------------------------------
        // A. SUB-PIXEL SMOOTH TERRITORY & INTERNAL BORDER RECONSTRUCTION
        //    Uses exact 2× (2880×1440) Natural Earth 50m polygons everywhere except
        //    inside countries sliced by a partial Border Peace Treaty.
        // ---------------------------------------------------------------------
        float bestId = liveBest.r;
        float internalBorder = 0.0;
        float myFlash = liveBest.g;
        float f0 = s00.g;
        float f1 = s10.g;
        float f2 = s01.g;
        float f3 = s11.g;
        float fw00 = w00;
        float fw10 = w10;
        float fw01 = w01;
        float fw11 = w11;

        bool useVector = (uHasVectorOwner > 0.5) && (anySplit < 0.5);

        if (useVector) {
          vec2 vCoord = oUv * VEC_SIZE_F - 0.5;
          vec2 vBase = floor(vCoord);
          vec2 vf = fract(vCoord);

          float vid0 = remapVectorId(texture2D(uVectorOwnerTex, (vBase + vec2(0.5, 0.5)) / VEC_SIZE_F).r);
          float vid1 = remapVectorId(texture2D(uVectorOwnerTex, (vBase + vec2(1.5, 0.5)) / VEC_SIZE_F).r);
          float vid2 = remapVectorId(texture2D(uVectorOwnerTex, (vBase + vec2(0.5, 1.5)) / VEC_SIZE_F).r);
          float vid3 = remapVectorId(texture2D(uVectorOwnerTex, (vBase + vec2(1.5, 1.5)) / VEC_SIZE_F).r);

          float vw00 = (1.0 - vf.x) * (1.0 - vf.y);
          float vw10 = vf.x * (1.0 - vf.y);
          float vw01 = (1.0 - vf.x) * vf.y;
          float vw11 = vf.x * vf.y;

          float vwt0 = vw00 + (sameId(vid1, vid0) ? vw10 : 0.0) + (sameId(vid2, vid0) ? vw01 : 0.0) + (sameId(vid3, vid0) ? vw11 : 0.0);
          float vwt1 = (sameId(vid0, vid1) ? vw00 : 0.0) + vw10 + (sameId(vid2, vid1) ? vw01 : 0.0) + (sameId(vid3, vid1) ? vw11 : 0.0);
          float vwt2 = (sameId(vid0, vid2) ? vw00 : 0.0) + (sameId(vid1, vid2) ? vw10 : 0.0) + vw01 + (sameId(vid3, vid2) ? vw11 : 0.0);
          float vwt3 = (sameId(vid0, vid3) ? vw00 : 0.0) + (sameId(vid1, vid3) ? vw10 : 0.0) + (sameId(vid2, vid3) ? vw01 : 0.0) + vw11;

          bestId = vid0;
          float bestWt = vwt0;
          if (vwt1 > bestWt) { bestWt = vwt1; bestId = vid1; }
          if (vwt2 > bestWt) { bestWt = vwt2; bestId = vid2; }
          if (vwt3 > bestWt) { bestWt = vwt3; bestId = vid3; }

          float secondWt = 0.0;
          if (!sameId(vid0, bestId)) secondWt = max(secondWt, vwt0);
          if (!sameId(vid1, bestId)) secondWt = max(secondWt, vwt1);
          if (!sameId(vid2, bestId)) secondWt = max(secondWt, vwt2);
          if (!sameId(vid3, bestId)) secondWt = max(secondWt, vwt3);

          float borderMargin = bestWt - secondWt;
          float fwBorder = clamp(fwidth(borderMargin), 0.045, 0.42);
          internalBorder = 1.0 - smoothstep(0.55, 1.50, borderMargin / fwBorder);

          // Crisp 2× war-alliance flashing codes
          myFlash = getEmpMeta(bestId).r;
          f0 = getEmpMeta(vid0).r;
          f1 = getEmpMeta(vid1).r;
          f2 = getEmpMeta(vid2).r;
          f3 = getEmpMeta(vid3).r;
          fw00 = vw00; fw10 = vw10; fw01 = vw01; fw11 = vw11;
        } else {
          float secondWt = 0.0;
          if (!sameId(lid0, bestId)) secondWt = max(secondWt, lwt0);
          if (!sameId(lid1, bestId)) secondWt = max(secondWt, lwt1);
          if (!sameId(lid2, bestId)) secondWt = max(secondWt, lwt2);
          if (!sameId(lid3, bestId)) secondWt = max(secondWt, lwt3);

          float borderMargin = liveBestWt - secondWt;
          float fwBorder = clamp(fwidth(borderMargin), 0.045, 0.42);
          internalBorder = 1.0 - smoothstep(0.55, 1.55, borderMargin / fwBorder);
        }

        // ---------------------------------------------------------------------
        // B. CRISP 2× VECTOR LAND / OCEAN MASK & SHORELINE BORDER
        // ---------------------------------------------------------------------
        float fwLand = clamp(fwidth(landMaskRaw), 0.03, 0.35);
        float landMask = smoothstep(0.5 - fwLand * 0.65, 0.5 + fwLand * 0.65, landMaskRaw);
        float waterMask = 1.0 - landMask;

        // Crisp country-colored coastline right inside the shore + dark ink outer edge on water side
        float coastInner = landMask * (1.0 - smoothstep(0.5, 0.5 + max(fwLand * 1.65, 0.16), landMaskRaw));
        float coastOuterInk = waterMask * smoothstep(0.5 - max(fwLand * 1.85, 0.22), 0.5, landMaskRaw);

        // ---------------------------------------------------------------------
        // C. DEEP BATHYMETRIC OCEAN + WATER-ONLY RELOCATED SUN SHEEN
        // ---------------------------------------------------------------------
        // 5-stop physical bathymetric palette driven by true Euclidean depth & real ocean geology
        vec3 deepTrench   = vec3(0.008, 0.020, 0.056); // Mariana / Puerto Rico / Peru-Chile trenches
        vec3 abyssalPlain = vec3(0.018, 0.048, 0.122); // Deep ocean basins
        vec3 oceanRidge   = vec3(0.042, 0.128, 0.258); // Mid-Atlantic Ridge & abyssal seamounts
        vec3 contSlope    = vec3(0.064, 0.228, 0.388); // Continental slope drop-off
        vec3 shallowShelf = vec3(0.112, 0.385, 0.555); // Grand Banks / North Sea / Sunda shallow shelves

        vec3 oceanCol = mix(deepTrench, abyssalPlain, smoothstep(0.04, 0.22, bathyOrElev));
        oceanCol = mix(oceanCol, oceanRidge,   smoothstep(0.24, 0.46, bathyOrElev));
        oceanCol = mix(oceanCol, contSlope,    smoothstep(0.46, 0.72, bathyOrElev));
        oceanCol = mix(oceanCol, shallowShelf, smoothstep(0.70, 0.94, bathyOrElev));

        // 3D directional seafloor hillshade sculpts ridges, trench walls & continental slopes
        if (uReliefEnabled > 0.5) {
          float seaHill = mix(0.70, 1.34, reliefOrSea);
          oceanCol *= seaHill;
        }

        // Ultra-crisp analytical lat/lon tactical graticule (never blurs on zoom)
        vec2 gridCoord = vUv * vec2(24.0, 12.0);
        vec2 gridDist = abs(fract(gridCoord - 0.5) - 0.5);
        vec2 gridFw = max(fwidth(gridCoord), vec2(0.002));
        vec2 gridLine = 1.0 - smoothstep(0.5, 1.35, gridDist / gridFw);
        float eqDist = abs(vUv.y - 0.5);
        float eqLine = 1.0 - smoothstep(0.5, 1.6, eqDist / max(fwidth(vUv.y), 0.0005));
        float grat = max(gridLine.x, gridLine.y) * 0.16 + eqLine * 0.24;
        oceanCol += vec3(0.11, 0.26, 0.44) * grat;

        // Gentle orbital day/side shading on ocean
        float oceanDiffuse = 0.80 + 0.24 * smoothstep(-0.35, 0.85, dot(N, L));
        oceanCol *= oceanDiffuse;

        // WATER-ONLY specular reflection: strictly 0.0 on land, toned down & angled to the side
        vec3 H = normalize(L + V);
        float NdotH = max(dot(N, H), 0.0);
        float waterHorizon = smoothstep(-0.08, 0.42, dot(N, L));
        float specTight = pow(NdotH, 72.0) * 0.24;
        float specBroad = pow(NdotH, 18.0) * 0.07;
        vec3 waterSpec = vec3(0.42, 0.78, 0.98) * (specTight + specBroad) * waterHorizon * waterMask;
        oceanCol += waterSpec;

        // Subtle dark shoreline ink right outside the coast for HOI4-style crisp island separation
        oceanCol = mix(oceanCol, vec3(0.008, 0.016, 0.036), coastOuterInk * 0.78);

        // ---------------------------------------------------------------------
        // D. RICH PARADOX LAND FILL + SMOOTH MOUNTAIN RELIEF (ZERO GLARE ON LAND)
        // ---------------------------------------------------------------------
        vec3 fillCol = getFillColor(bestId);
        vec3 bordCol = getBorderColor(bestId);

        float liveFlags = floor(liveBest.b * 255.0 + 0.5);
        float isHovered = useVector
          ? mod(floor(getEmpMeta(bestId).g * 255.0 + 0.5), 2.0)
          : mod(liveFlags, 2.0);
        float isOccupied = step(4.0, liveFlags);

        // Hover highlight
        if (isHovered > 0.5) {
          fillCol = fillCol * 1.34 + vec3(0.03, 0.04, 0.06);
          bordCol = min(vec3(1.0), bordCol * 1.24 + vec3(0.08));
        }

        // High-resolution anti-aliased diagonal occupation stripes
        if (isOccupied > 0.5) {
          vec3 attFill = getFillColor(liveBest.a);
          vec3 attStripe = min(vec3(1.0), attFill * 1.65 + vec3(0.05));
          vec3 darkBase = fillCol * 0.62;
          float stripeCoord = vUv.x * 420.0 + vUv.y * 210.0;
          float stripeDist = abs(fract(stripeCoord) - 0.5);
          float sFw = max(fwidth(stripeCoord), 0.04);
          float stripeMask = smoothstep(0.25 - sFw * 0.5, 0.25 + sFw * 0.5, stripeDist);
          fillCol = mix(attStripe, darkBase, stripeMask);
        }

        // Smooth mountain relief & subtle alpine snow ridges (strictly matte — no sun glare!)
        if (uReliefEnabled > 0.5) {
          float hill = mix(0.76, 1.26, reliefOrSea);
          fillCol *= hill;
          fillCol = mix(fillCol, vec3(0.82, 0.89, 0.98), alpinePeak * 0.16);
        }

        // Gentle, balanced 3D curvature shading on land (never washes out center)
        float landCurve = 0.84 + 0.20 * smoothstep(-0.4, 0.9, dot(N, L));
        vec3 landCol = fillCol * landCurve;

        // ---------------------------------------------------------------------
        // E. COHESIVE PULSING WAR-ALLIANCE BORDERS (RED ENEMIES / BLUE ALLIES)
        // ---------------------------------------------------------------------
        bool inRed = myFlash > 0.75;
        bool inBlue = (!inRed && myFlash > 0.25);

        float outerFlashBorder = 0.0;
        float flashHalo = 0.0;
        vec3 flashColor = vec3(0.0);

        if (inRed || inBlue) {
          float sameFlashCov =
            (sameId(f0, myFlash) ? fw00 : 0.0) +
            (sameId(f1, myFlash) ? fw10 : 0.0) +
            (sameId(f2, myFlash) ? fw01 : 0.0) +
            (sameId(f3, myFlash) ? fw11 : 0.0);
          float fEdge = max(0.0, sameFlashCov - 0.5) * 2.0;
          float fwF = clamp(fwidth(fEdge), 0.045, 0.40);
          float landOuterF = 1.0 - smoothstep(0.65, 1.9, fEdge / fwF);
          outerFlashBorder = max(landOuterF, coastInner);
          flashHalo = max(1.0 - smoothstep(1.2, 4.2, fEdge / fwF), landMask * (1.0 - smoothstep(0.5, 0.82, landMaskRaw)));

          if (inRed) {
            flashColor = mix(vec3(0.86, 0.12, 0.22), vec3(1.0, 0.36, 0.45), uFlashPulse);
            landCol = mix(landCol, vec3(0.95, 0.18, 0.28), 0.08 + 0.10 * uFlashPulse);
          } else {
            flashColor = mix(vec3(0.12, 0.58, 0.96), vec3(0.45, 0.88, 1.0), uFlashPulse);
            landCol = mix(landCol, vec3(0.18, 0.68, 1.0), 0.08 + 0.10 * uFlashPulse);
          }
          bordCol = mix(bordCol, flashColor, 0.35 + 0.25 * uFlashPulse);
        }

        // Apply crisp borders ON TOP of relief so borders are NEVER washed out
        float borderMix = max(internalBorder * 0.92, coastInner * 0.96);
        landCol = mix(landCol, bordCol, borderMix);

        if (inRed || inBlue) {
          landCol = mix(landCol, flashColor, flashHalo * (0.24 + 0.22 * uFlashPulse));
          landCol = mix(landCol, flashColor, outerFlashBorder * (0.82 + 0.18 * uFlashPulse));
        }

        // Composite razor-sharp 2× land over bathymetric ocean
        vec3 finalCol = mix(oceanCol, landCol, landMask);
        gl_FragColor = vec4(finalCol, 1.0);
      }
    `;

    globeHDMat = new THREE.ShaderMaterial({
      uniforms: hdUniforms,
      vertexShader,
      fragmentShader,
      extensions: { derivatives: true }
    });
  }

  // ===========================================================================
  // 6. UPGRADE GLOBE GEOMETRY & MATERIAL SWITCHING (HD <-> CLASSIC)
  // ===========================================================================
  const originalRebuildMapTexture = typeof window.rebuildMapTexture === 'function'
    ? window.rebuildMapTexture
    : null;

  function upgradeGlobeGeometryAndMaterial() {
    globeClassicMat = globeMesh.material;
    buildHDGlobeMaterial();

    // Smoother sphere mesh for crisp horizon curvature without extra simulation cost
    if (globeMesh.geometry) globeMesh.geometry.dispose();
    globeMesh.geometry = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 64);

    applyVisualModeState();
  }

  function applyVisualModeState() {
    const hd = VISUAL_OPTS.hdEnabled;

    if (hd) {
      globeMesh.material = globeHDMat;
      if (hdUniforms) {
        hdUniforms.uReliefEnabled.value = VISUAL_OPTS.reliefEnabled ? 1.0 : 0.0;
      }
      if (innerAtmosMesh) innerAtmosMesh.visible = VISUAL_OPTS.atmosphereEnabled;
      if (starFieldMesh) starFieldMesh.visible = VISUAL_OPTS.starsEnabled;
      if (classicStarsObj) classicStarsObj.visible = !VISUAL_OPTS.starsEnabled;
      if (geoBaked && state.phase !== 'loading') {
        syncOwnerAndPaletteTextures(true);
      }
    } else {
      globeMesh.material = globeClassicMat;
      state.oceanBuffer32.set(classicOceanBuffer32);
      if (cloudMesh) cloudMesh.visible = false;
      if (innerAtmosMesh) innerAtmosMesh.visible = false;
      if (starFieldMesh) starFieldMesh.visible = false;
      if (classicStarsObj) classicStarsObj.visible = true;
      if (originalRebuildMapTexture && state.phase !== 'loading') {
        originalRebuildMapTexture();
      }
    }

    syncVisualToggleButtons();
  }

  // ===========================================================================
  // 7. TIGHT EDGE-ONLY ORBITAL ATMOSPHERE, MILKY WAY STARS & 80%-ZOOM CLOUDS
  // ===========================================================================
  function buildEnhancedAtmosphereAndStars() {
    // Locate original classic starfield so we can toggle it cleanly
    for (let i = 0; i < scene.children.length; i++) {
      if (scene.children[i] instanceof THREE.Points) {
        classicStarsObj = scene.children[i];
        break;
      }
    }

    // Multi-spectral starfield with subtle diagonal Milky Way band
    const starCount = 2600;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const palette = [
      [0.72, 0.85, 1.00], // blue-white
      [0.96, 0.98, 1.00], // pure white
      [1.00, 0.92, 0.78], // warm gold
      [0.62, 0.86, 0.98]  // cyan tint
    ];

    for (let i = 0; i < starCount; i++) {
      const inBand = i < 1100;
      const r = 110 + Math.random() * 85;
      let theta = Math.random() * Math.PI * 2;
      let lat = inBand
        ? ((Math.random() + Math.random() + Math.random()) / 3 - 0.5) * 0.42
        : Math.asin(2 * Math.random() - 1);

      let x = r * Math.cos(lat) * Math.cos(theta);
      let y = r * Math.sin(lat);
      let z = r * Math.cos(lat) * Math.sin(theta);

      if (inBand) {
        // Tilt Milky Way plane diagonally across the sky
        const tilt = 0.62;
        const ny = y * Math.cos(tilt) - z * Math.sin(tilt);
        const nz = y * Math.sin(tilt) + z * Math.cos(tilt);
        y = ny;
        z = nz;
      }

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      const c = palette[i % palette.length];
      const bright = inBand ? (0.45 + Math.random() * 0.45) : (0.55 + Math.random() * 0.45);
      colors[i * 3] = c[0] * bright;
      colors[i * 3 + 1] = c[1] * bright;
      colors[i * 3 + 2] = c[2] * bright;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.52,
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      depthWrite: false
    });
    starFieldMesh = new THREE.Points(starGeo, starMat);
    scene.add(starFieldMesh);

    if (classicStarsObj) classicStarsObj.visible = !VISUAL_OPTS.starsEnabled;

    // Tight horizon-only Fresnel atmosphere rim (never washes out interior continents)
    innerAtmosUniforms = {
      uSunDir: { value: new THREE.Vector3(0.75, 0.42, 0.50).normalize() },
      uStrength: { value: 1.0 }
    };

    const innerGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.008, 72, 48);
    const innerMat = new THREE.ShaderMaterial({
      uniforms: innerAtmosUniforms,
      vertexShader: `
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        uniform float uStrength;
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.6);
          float sunSide = 0.52 + 0.48 * smoothstep(-0.25, 0.75, dot(N, normalize(uSunDir)));
          vec3 col = mix(vec3(0.14, 0.48, 0.92), vec3(0.42, 0.84, 1.0), fresnel);
          float intensity = fresnel * sunSide * 0.72 * uStrength;
          gl_FragColor = vec4(col * intensity, 1.0);
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false
    });
    innerAtmosMesh = new THREE.Mesh(innerGeo, innerMat);
    innerAtmosMesh.visible = VISUAL_OPTS.atmosphereEnabled;
    scene.add(innerAtmosMesh);
  }

  function buildCloudLayer() {
    const cw = 512;
    const ch = 256;
    const cCanvas = document.createElement('canvas');
    cCanvas.width = cw;
    cCanvas.height = ch;
    const cCtx = cCanvas.getContext('2d');
    const cImg = cCtx.createImageData(cw, ch);
    const d = cImg.data;

    for (let y = 0; y < ch; y++) {
      const latRad = (0.5 - (y + 0.5) / ch) * Math.PI;
      const cosLat = Math.cos(latRad);
      const sy = Math.sin(latRad);
      for (let x = 0; x < cw; x++) {
        const lonRad = ((x + 0.5) / cw) * Math.PI * 2 - Math.PI;
        const sx = Math.cos(lonRad) * cosLat;
        const sz = Math.sin(lonRad) * cosLat;

        const swirl = fbm3D(sx * 3.1 + 1.4, sy * 3.1 - 0.8, sz * 3.1 + 2.2, 3);
        const wisp = fbm3D((sx + swirl * 0.55) * 4.8, (sy - swirl * 0.35) * 6.0, (sz + swirl * 0.55) * 4.8, 4);
        const alpha = Math.max(0, Math.min(1, (wisp - 0.53) * 3.2));
        const p = (y * cw + x) * 4;
        d[p] = 232;
        d[p + 1] = 244;
        d[p + 2] = 255;
        d[p + 3] = Math.round(alpha * alpha * 255);
      }
    }

    cCtx.putImageData(cImg, 0, 0);
    const cloudTex = new THREE.CanvasTexture(cCanvas);
    cloudTex.minFilter = THREE.LinearFilter;
    cloudTex.magFilter = THREE.LinearFilter;
    cloudTex.wrapS = THREE.RepeatWrapping;

    cloudMat = new THREE.MeshBasicMaterial({
      map: cloudTex,
      transparent: true,
      opacity: 0.0,
      depthWrite: false
    });
    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.013, 64, 48);
    cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    cloudMesh.visible = false;
    scene.add(cloudMesh);
  }

  // ===========================================================================
  // 8. ENHANCED MAP TEXTURE SYNC (REPLACES FLAT CANVAS REBUILD IN HD MODE)
  // ===========================================================================
  function enhancedRebuildMapTexture() {
    if (!VISUAL_OPTS.hdEnabled) {
      if (originalRebuildMapTexture) originalRebuildMapTexture();
      return;
    }
    if (!geoBaked && state.phase !== 'loading') {
      bakeGeoTexture(vectorLandMask);
      bakeVectorCoastlinesAsync();
    }
    syncOwnerAndPaletteTextures(false);
    state.mapDirty = false;
  }

  // ===========================================================================
  // 9. LIVE HD / CLASSIC TOGGLE BUTTONS & COMPACT MOBILE DIPLOMACY STYLING
  // ===========================================================================
  let desktopGfxBtn = null;
  let mobileGfxBtn = null;

  function injectCompactMobileStyles() {
    if (document.getElementById('frontlines-visuals-ui-tweaks')) return;
    const style = document.createElement('style');
    style.id = 'frontlines-visuals-ui-tweaks';
    style.textContent = `
      /* Compact, unobtrusive Diplomacy card on mobile so the map & alliance arcs stay visible */
      body.mobile-ui #diplomacyPanel {
        left: auto !important;
        right: 8px !important;
        margin: 0 !important;
        width: min(244px, calc(100vw - 16px)) !important;
        max-height: 44vh !important;
        padding: 7px 9px !important;
        border-radius: 10px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-header {
        margin-bottom: 4px !important;
        padding-bottom: 4px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-title {
        font-size: 11.5px !important;
        gap: 5px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-close {
        font-size: 12px !important;
        padding: 1px 4px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-badges {
        margin-bottom: 5px !important;
        gap: 4px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-pill {
        font-size: 8.5px !important;
        padding: 1px 5px !important;
      }
      body.mobile-ui #diplomacyPanel .tt-row {
        font-size: 10px !important;
        margin-bottom: 2px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-actions {
        gap: 4px !important;
        margin-top: 6px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-btn {
        padding: 5px 7px !important;
        font-size: 10.5px !important;
        border-radius: 7px !important;
      }
      body.mobile-ui #diplomacyPanel .build-cost {
        font-size: 9px !important;
        padding: 1px 4px !important;
      }
      body.mobile-ui #diplomacyPanel .diplo-allies-list {
        margin-top: 5px !important;
        padding-top: 5px !important;
        font-size: 9.5px !important;
        line-height: 1.3 !important;
      }
    `;
    document.head.appendChild(style);
  }

  function syncVisualToggleButtons() {
    const hd = VISUAL_OPTS.hdEnabled;
    if (desktopGfxBtn) {
      desktopGfxBtn.textContent = hd ? '✨ HD v11' : '✨ Classic';
      desktopGfxBtn.classList.toggle('active', hd);
    }
    if (mobileGfxBtn) {
      mobileGfxBtn.textContent = hd ? '✨ Graphics: HD v11' : '✨ Graphics: Classic';
      mobileGfxBtn.classList.toggle('active', hd);
    }
  }

  function injectVisualToggleButtons() {
    const displayBtn = document.getElementById('btnDisplayMode');
    if (displayBtn && displayBtn.parentElement && !document.getElementById('btnGraphicsMode')) {
      desktopGfxBtn = document.createElement('button');
      desktopGfxBtn.id = 'btnGraphicsMode';
      desktopGfxBtn.className = 'btn-pill active';
      desktopGfxBtn.title = 'Toggle HD Vector Borders, Relief & Bathymetry vs Classic';
      desktopGfxBtn.addEventListener('click', () => {
        VISUAL_OPTS.hdEnabled = !VISUAL_OPTS.hdEnabled;
        applyVisualModeState();
        if (typeof showToast === 'function') {
          showToast(VISUAL_OPTS.hdEnabled ? 'Graphics: HD Vector Globe Enabled' : 'Graphics: Classic Flat Mode');
        }
      });
      displayBtn.parentElement.insertBefore(desktopGfxBtn, displayBtn.nextSibling);
    }

    const mDisplayBtn = document.getElementById('mBtnDisplayMode');
    if (mDisplayBtn && mDisplayBtn.parentElement && !document.getElementById('mBtnGraphicsMode')) {
      mobileGfxBtn = document.createElement('button');
      mobileGfxBtn.id = 'mBtnGraphicsMode';
      mobileGfxBtn.className = 'mobile-game-btn active';
      mobileGfxBtn.style.gridColumn = '1 / -1';
      mobileGfxBtn.addEventListener('click', () => {
        VISUAL_OPTS.hdEnabled = !VISUAL_OPTS.hdEnabled;
        applyVisualModeState();
        if (typeof showToast === 'function') {
          showToast(VISUAL_OPTS.hdEnabled ? 'Graphics: HD Vector Globe Enabled' : 'Graphics: Classic Flat Mode');
        }
      });
      mDisplayBtn.parentElement.insertBefore(mobileGfxBtn, mDisplayBtn.nextSibling);
    }

    syncVisualToggleButtons();
  }

  // ===========================================================================
  // 10. PER-FRAME VISUAL ANIMATION HOOK (80% ZOOM CLOUDS, SIDE SUN & 60 FPS PULSE)
  // ===========================================================================
  const _camDir = new THREE.Vector3();
  const _worldUp = new THREE.Vector3(0, 1, 0);
  const _camRight = new THREE.Vector3();
  const _camUp = new THREE.Vector3();
  const _sunVec = new THREE.Vector3();
  let lastRenderMs = performance.now();

  function hookRenderLoop() {
    const origRender = renderer.render.bind(renderer);

    renderer.render = function wrappedVisualRender(scn, cam) {
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastRenderMs) * 0.001);
      lastRenderMs = now;

      if (VISUAL_OPTS.hdEnabled) {
        if (!geoBaked && state.phase !== 'loading') {
          bakeGeoTexture(vectorLandMask);
          bakeVectorCoastlinesAsync();
          syncOwnerAndPaletteTextures(true);
          state.mapDirty = false;
        }

        // Smooth 60 FPS GPU uniform for pulsing war alliance borders
        if (hdUniforms) {
          hdUniforms.uFlashPulse.value = state.flashPulse || 0.0;
        }

        // Relocate sun off to the oblique upper-right limb so center oceans stay clear & unwashed
        if (cam && hdUniforms) {
          _camDir.copy(cam.position).normalize();
          _camRight.crossVectors(_worldUp, _camDir);
          if (_camRight.lengthSq() < 1e-4) _camRight.set(1, 0, 0);
          else _camRight.normalize();
          _camUp.crossVectors(_camDir, _camRight).normalize();

          _sunVec
            .copy(_camDir).multiplyScalar(0.36)
            .addScaledVector(_camRight, 0.78)
            .addScaledVector(_camUp, 0.44)
            .normalize();

          hdUniforms.uSunDir.value.copy(_sunVec);
          if (innerAtmosUniforms) {
            innerAtmosUniforms.uSunDir.value.copy(_sunVec);
            // Fade horizon glow down cleanly when zoomed in close on individual countries
            const rimZoom = Math.max(0.25, Math.min(1.0, (state.camDist - 12.5) / 10.0));
            innerAtmosUniforms.uStrength.value = rimZoom;
          }
        }

        // Clouds ONLY appear when zoomed at least 80% of the way out
        if (cloudMesh && cloudMat) {
          if (!VISUAL_OPTS.cloudsEnabled || state.phase === 'loading') {
            cloudMesh.visible = false;
          } else {
            const minD = 11.35;
            const maxD = typeof getMaxCamDist === 'function' ? getMaxCamDist() : 42.0;
            const zoomOutFrac = (state.camDist - minD) / Math.max(1.0, maxD - minD);
            if (zoomOutFrac < VISUAL_OPTS.cloudStartZoomFrac) {
              cloudMesh.visible = false;
            } else {
              cloudMesh.rotation.y += dt * 0.008;
              const cloudT = Math.max(0, Math.min(1, (zoomOutFrac - VISUAL_OPTS.cloudStartZoomFrac) / (1.0 - VISUAL_OPTS.cloudStartZoomFrac)));
              const smoothCloud = cloudT * cloudT * (3 - 2 * cloudT);
              const opacity = smoothCloud * VISUAL_OPTS.cloudMaxOpacity;
              cloudMat.opacity = opacity;
              cloudMesh.visible = opacity > 0.005;
            }
          }
        }

        if (innerAtmosMesh) {
          innerAtmosMesh.visible = VISUAL_OPTS.atmosphereEnabled;
        }

        if (starFieldMesh) {
          starFieldMesh.visible = VISUAL_OPTS.starsEnabled;
          if (VISUAL_OPTS.starsEnabled) {
            starFieldMesh.rotation.y += dt * 0.0014;
          }
        }
      }

      return origRender(scn, cam);
    };
  }

  // ===========================================================================
  // 11. INITIALIZE & EXPOSE PUBLIC API
  // ===========================================================================
  try {
    upgradeGlobeGeometryAndMaterial();
    buildEnhancedAtmosphereAndStars();
    buildCloudLayer();
    injectCompactMobileStyles();
    injectVisualToggleButtons();

    window.rebuildMapTexture = enhancedRebuildMapTexture;
    hookRenderLoop();

    window.FRONTLINES_VISUALS = {
      version: 11,
      opts: VISUAL_OPTS,
      setHD(enabled) {
        VISUAL_OPTS.hdEnabled = !!enabled;
        applyVisualModeState();
      },
      setRelief(enabled) {
        VISUAL_OPTS.reliefEnabled = !!enabled;
        applyVisualModeState();
      },
      setClouds(enabled) {
        VISUAL_OPTS.cloudsEnabled = !!enabled;
      },
      setAtmosphere(enabled) {
        VISUAL_OPTS.atmosphereEnabled = !!enabled;
        applyVisualModeState();
      },
      setStars(enabled) {
        VISUAL_OPTS.starsEnabled = !!enabled;
        applyVisualModeState();
      },
      ensureVectorReady() {
        if (!vectorBakeStarted) bakeVectorCoastlinesAsync();
        return vectorLandMask ? Promise.resolve(vectorLandMask) : vectorReadyPromise;
      },
      getVectorLandMask() {
        return vectorLandMask;
      },
      setScenarioVectorOwner(rawArr) {
        customScenarioActive = true;
        carveGreatLakesIntoSimGrids(false);
        uploadVectorOwnerData(rawArr, false);
        syncOwnerAndPaletteTextures(true);
      },
      restore2026VectorOwner() {
        customScenarioActive = false;
        carveGreatLakesIntoSimGrids(false);
        if (vectorOwner2026) {
          uploadVectorOwnerData(vectorOwner2026, true);
        }
        syncOwnerAndPaletteTextures(true);
      },
      rebake() {
        geoBaked = false;
        bakeGeoTexture(vectorLandMask);
        syncOwnerAndPaletteTextures(true);
      }
    };
  } catch (err) {
    console.error('[Frontlines Visuals] Initialization failed:', err);
  }
})();
