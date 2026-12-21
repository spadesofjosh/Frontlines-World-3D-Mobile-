// =============================================================================
// FRONTLINES: WORLD 3D — GRAPHICS & ATMOSPHERE ENGINE (visuals.js v2)
// Standalone visual upgrade module that hooks into index.html cleanly.
// Features:
//   • Real-coastline bathymetry (luminous continental shelves & ocean depth)
//   • Geo-accurate shaded relief & 3D bump mapping (35 real mountain belts)
//   • Water-only ocean specular reflections (gleaming seas, matte nations)
//   • Procedural drifting cloud sphere with automatic tactical zoom-fade
//   • Dual-layer Rayleigh orbital atmosphere & multi-spectral Milky Way stars
//   • Automatic live HD / Classic toggle button in the Game menu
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
    bumpScale: 0.38,
    cloudMaxOpacity: 0.56
  };

  const HALF_W = GRID_W >> 1; // 720
  const HALF_H = GRID_H >> 1; // 360
  const HALF_SIZE = HALF_W * HALF_H;

  // Preserve original flat ocean buffer & classic scene objects for instant HD/Classic switching
  const classicOceanBuffer32 = new Uint32Array(state.oceanBuffer32);
  const hdOceanBuffer32 = new Uint32Array(GRID_SIZE);

  const landShadeLUT = new Float32Array(GRID_SIZE);
  const landPeakLUT = new Uint8Array(GRID_SIZE);
  landShadeLUT.fill(1.0);

  let terrainBaked = false;
  let bumpTexture = null;
  let specularTexture = null;
  let globePhongMat = null;
  let globeClassicMat = null;
  let cloudMesh = null;
  let cloudMat = null;
  let innerAtmosMesh = null;
  let innerAtmosUniforms = null;
  let starFieldMesh = null;
  let classicStarsObj = null;
  let classicAmbientObj = null;
  let sunLight = null;
  let rimLight = null;
  let hemiLight = null;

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

  // Normalized fBM mapped cleanly across ~[0, 1] with strong contrast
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
    return Math.max(0, Math.min(1, 0.5 + (sum / norm) * 1.45));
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
    // Asia — Himalayas, Tibet, Central & East Asia
    [86.0, 29.0, 13.5, 4.4, 1.00, -18],   // Himalayas
    [89.5, 34.0, 15.5, 7.2, 0.84, -5],    // Tibetan Plateau
    [73.5, 36.8, 9.5, 5.2, 0.94, 16],     // Karakoram / Pamir / Hindu Kush
    [82.5, 41.8, 12.5, 3.6, 0.78, 8],     // Tian Shan
    [92.0, 48.5, 11.5, 4.2, 0.68, -16],   // Altai Mountains
    [136.0, 64.5, 17.0, 7.5, 0.62, -12],  // Verkhoyansk / East Siberia
    [138.0, 36.5, 3.2, 4.4, 0.72, 28],    // Japanese Alps
    [101.5, 25.0, 6.5, 7.5, 0.66, -14],   // Hengduan / Yunnan Highlands
    // South America — Andes & Brazilian Highlands
    [-75.5, -5.0, 4.5, 13.0, 0.92, -18],  // Northern Andes
    [-68.8, -20.0, 5.2, 11.5, 0.98, -8],  // Central Andes & Altiplano
    [-71.5, -40.5, 3.8, 13.5, 0.90, 5],   // Southern Patagonian Andes
    [-46.0, -18.0, 8.5, 7.5, 0.46, 20],   // Brazilian Highlands
    // North America — Rockies, Sierra, Cascades, Appalachians
    [-112.5, 46.5, 9.5, 13.5, 0.86, -28], // Rocky Mountains
    [-145.5, 62.0, 14.5, 5.0, 0.82, -10], // Alaska Range & Yukon
    [-120.5, 40.5, 4.5, 9.5, 0.76, -14],  // Cascades & Sierra Nevada
    [-103.5, 23.0, 6.5, 8.8, 0.74, -25],  // Sierra Madre
    [-80.0, 37.5, 4.2, 7.8, 0.50, 32],    // Appalachians
    // Europe & Caucasus
    [10.5, 46.5, 6.5, 2.8, 0.92, 12],     // Alps
    [0.5, 42.6, 3.8, 1.9, 0.70, -10],     // Pyrenees
    [13.5, 42.5, 2.3, 4.6, 0.58, -32],    // Apennines
    [23.5, 44.5, 6.8, 4.4, 0.64, -20],    // Carpathians & Balkans
    [13.8, 64.5, 5.6, 8.8, 0.72, 24],     // Scandinavian Mountains
    [44.0, 42.5, 5.8, 2.5, 0.88, -22],    // Caucasus
    [59.5, 60.0, 3.4, 11.5, 0.58, 4],     // Ural Mountains
    // Middle East & Africa
    [35.0, 39.0, 8.8, 3.2, 0.68, 4],      // Anatolian Plateau & Taurus
    [51.5, 32.5, 9.8, 5.6, 0.80, -32],    // Zagros & Iranian Plateau
    [-4.0, 32.5, 9.2, 2.9, 0.72, 15],     // Atlas Mountains
    [39.0, 9.5, 5.8, 5.6, 0.84, 10],      // Ethiopian Highlands
    [35.0, -3.5, 4.6, 8.8, 0.68, 8],      // East African Rift
    [28.5, -29.5, 4.6, 4.2, 0.62, 20],    // Drakensberg
    // Oceania & Polar Caps
    [148.5, -28.0, 4.2, 11.5, 0.52, 10],  // Great Dividing Range
    [170.5, -43.5, 3.2, 4.4, 0.82, 32],   // New Zealand Southern Alps
    [141.0, -5.2, 7.8, 2.6, 0.76, -12],   // New Guinea Highlands
    [-42.0, 72.5, 16.0, 9.5, 0.72, 0],    // Greenland Ice Dome
    [45.0, -80.5, 95.0, 12.5, 0.74, 0]    // Antarctic Polar Plateau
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
  // 3. FAST COASTLINE BFS + BATHYMETRY + RELIEF + BUMP & SPECULAR MAPS
  // ===========================================================================
  function bakeTerrainAndBathymetry() {
    try {
      const baseGrid = state.baseOwnerGrid;

      const halfLandElev = new Float32Array(HALF_SIZE);
      const halfOceanNoise = new Float32Array(HALF_SIZE);

      for (let hy = 0; hy < HALF_H; hy++) {
        const latDeg = 90 - ((hy + 0.5) / HALF_H) * 180;
        const latRad = (latDeg * Math.PI) / 180;
        const cosLat = Math.cos(latRad);
        const sy = Math.sin(latRad);
        const hRow = hy * HALF_W;

        for (let hx = 0; hx < HALF_W; hx++) {
          const lonDeg = ((hx + 0.5) / HALF_W) * 360 - 180;
          const lonRad = (lonDeg * Math.PI) / 180;
          const sx = Math.cos(lonRad) * cosLat;
          const sz = Math.sin(lonRad) * cosLat;

          const mtnBelt = evaluateMountainWeight(lonDeg, latDeg);
          const ridge = ridged3D(sx * 10.5, sy * 10.5, sz * 10.5, 4);
          const broad = fbm3D(sx * 4.2 + 3.1, sy * 4.2 - 1.7, sz * 4.2 + 2.4, 3);

          const elev = Math.min(1.0, broad * 0.22 + ridge * (0.24 + mtnBelt * 0.85) + mtnBelt * 0.36);
          halfLandElev[hRow + hx] = elev;

          // Rich underwater mid-ocean ridges & abyssal basins
          const seaFloor = fbm3D(sx * 5.4 - 4.2, sy * 5.4 + 1.9, sz * 5.4 - 2.6, 3);
          const seaRidge = ridged3D(sx * 3.8 + 1.4, sy * 3.8 - 2.2, sz * 3.8 + 0.9, 2);
          halfOceanNoise[hRow + hx] = seaFloor * 0.65 + seaRidge * 0.35;
        }
      }

      function sampleHalf(arr, x, y) {
        const fx = x * 0.5 - 0.25;
        const fy = y * 0.5 - 0.25;
        const x0 = ((Math.floor(fx) % HALF_W) + HALF_W) % HALF_W;
        const x1 = (x0 + 1) % HALF_W;
        const y0 = Math.max(0, Math.min(HALF_H - 1, Math.floor(fy)));
        const y1 = Math.min(HALF_H - 1, y0 + 1);
        const tx = fx - Math.floor(fx);
        const ty = Math.max(0, Math.min(1, fy - y0));
        const r0 = y0 * HALF_W;
        const r1 = y1 * HALF_W;
        const top = arr[r0 + x0] * (1 - tx) + arr[r0 + x1] * tx;
        const bot = arr[r1 + x0] * (1 - tx) + arr[r1 + x1] * tx;
        return top * (1 - ty) + bot * ty;
      }

      // Coastal distance BFS for luminous continental shelves & inland relief bevel
      const MAX_WATER_DIST = 34;
      const MAX_LAND_DIST = 18;
      const waterDist = new Uint8Array(GRID_SIZE);
      const landDist = new Uint8Array(GRID_SIZE);
      waterDist.fill(255);
      landDist.fill(255);

      const queue = new Int32Array(GRID_SIZE);
      let qHead = 0;
      let qTail = 0;

      for (let y = 1; y < GRID_H - 1; y++) {
        const row = y * GRID_W;
        for (let x = 0; x < GRID_W; x++) {
          const idx = row + x;
          if (baseGrid[idx] !== WATER_ID) continue;
          if (
            baseGrid[row + wrapX(x - 1)] !== WATER_ID ||
            baseGrid[row + wrapX(x + 1)] !== WATER_ID ||
            baseGrid[idx - GRID_W] !== WATER_ID ||
            baseGrid[idx + GRID_W] !== WATER_ID
          ) {
            waterDist[idx] = 1;
            queue[qTail++] = idx;
          }
        }
      }
      while (qHead < qTail) {
        const curr = queue[qHead++];
        const d = waterDist[curr];
        if (d >= MAX_WATER_DIST) continue;
        const cx = curr % GRID_W;
        const cy = (curr - cx) / GRID_W;
        const row = cy * GRID_W;
        const nextD = d + 1;

        const nL = row + wrapX(cx - 1);
        if (baseGrid[nL] === WATER_ID && waterDist[nL] === 255) { waterDist[nL] = nextD; queue[qTail++] = nL; }
        const nR = row + wrapX(cx + 1);
        if (baseGrid[nR] === WATER_ID && waterDist[nR] === 255) { waterDist[nR] = nextD; queue[qTail++] = nR; }
        if (cy > 0) {
          const nU = curr - GRID_W;
          if (baseGrid[nU] === WATER_ID && waterDist[nU] === 255) { waterDist[nU] = nextD; queue[qTail++] = nU; }
        }
        if (cy < GRID_H - 1) {
          const nD = curr + GRID_W;
          if (baseGrid[nD] === WATER_ID && waterDist[nD] === 255) { waterDist[nD] = nextD; queue[qTail++] = nD; }
        }
      }

      qHead = 0;
      qTail = 0;
      for (let y = 1; y < GRID_H - 1; y++) {
        const row = y * GRID_W;
        for (let x = 0; x < GRID_W; x++) {
          const idx = row + x;
          if (baseGrid[idx] === WATER_ID) continue;
          if (
            baseGrid[row + wrapX(x - 1)] === WATER_ID ||
            baseGrid[row + wrapX(x + 1)] === WATER_ID ||
            baseGrid[idx - GRID_W] === WATER_ID ||
            baseGrid[idx + GRID_W] === WATER_ID
          ) {
            landDist[idx] = 1;
            queue[qTail++] = idx;
          }
        }
      }
      while (qHead < qTail) {
        const curr = queue[qHead++];
        const d = landDist[curr];
        if (d >= MAX_LAND_DIST) continue;
        const cx = curr % GRID_W;
        const cy = (curr - cx) / GRID_W;
        const row = cy * GRID_W;
        const nextD = d + 1;

        const nL = row + wrapX(cx - 1);
        if (baseGrid[nL] !== WATER_ID && landDist[nL] === 255) { landDist[nL] = nextD; queue[qTail++] = nL; }
        const nR = row + wrapX(cx + 1);
        if (baseGrid[nR] !== WATER_ID && landDist[nR] === 255) { landDist[nR] = nextD; queue[qTail++] = nR; }
        if (cy > 0) {
          const nU = curr - GRID_W;
          if (baseGrid[nU] !== WATER_ID && landDist[nU] === 255) { landDist[nU] = nextD; queue[qTail++] = nU; }
        }
        if (cy < GRID_H - 1) {
          const nD = curr + GRID_W;
          if (baseGrid[nD] !== WATER_ID && landDist[nD] === 255) { landDist[nD] = nextD; queue[qTail++] = nD; }
        }
      }

      const fullHeight = new Float32Array(GRID_SIZE);

      const bumpCanvas = document.createElement('canvas');
      bumpCanvas.width = GRID_W;
      bumpCanvas.height = GRID_H;
      const bumpCtx = bumpCanvas.getContext('2d');
      const bumpImg = bumpCtx.createImageData(GRID_W, GRID_H);
      const bumpBuf32 = new Uint32Array(bumpImg.data.buffer);

      const specCanvas = document.createElement('canvas');
      specCanvas.width = GRID_W;
      specCanvas.height = GRID_H;
      const specCtx = specCanvas.getContext('2d');
      const specImg = specCtx.createImageData(GRID_W, GRID_H);
      const specBuf32 = new Uint32Array(specImg.data.buffer);

      for (let y = 0; y < GRID_H; y++) {
        const row = y * GRID_W;
        const isEq = (y === (GRID_H >> 1));
        const isLatLine = (y % 60 === 0);

        for (let x = 0; x < GRID_W; x++) {
          const idx = row + x;
          const baseOwner = baseGrid[idx];

          if (baseOwner === WATER_ID) {
            const wd = waterDist[idx];
            const depthT = wd >= MAX_WATER_DIST ? 1.0 : (wd - 1) / (MAX_WATER_DIST - 1);
            const shelf = Math.pow(1.0 - depthT, 2.05);
            const seaN = sampleHalf(halfOceanNoise, x, y);

            // Vibrant oceanic navy with unmistakable glowing turquoise continental shelves & trenches
            let r = 5 + shelf * 24 + seaN * 10;
            let g = 14 + shelf * 66 + seaN * 20;
            let b = 34 + shelf * 92 + seaN * 34;

            // Crisp turquoise-cyan shoreline surf halo right along coasts
            if (wd === 1) {
              r += 18;
              g += 46;
              b += 58;
            } else if (wd === 2) {
              r += 9;
              g += 24;
              b += 32;
            } else if (wd === 3) {
              r += 4;
              g += 11;
              b += 16;
            }

            // Clean translucent lat/lon tactical graticule lines
            if (isEq) {
              r += 14;
              g += 32;
              b += 48;
            } else if (isLatLine || (x % 60 === 0)) {
              r += 6;
              g += 14;
              b += 24;
            }

            hdOceanBuffer32[idx] = packABGR(
              Math.min(255, Math.round(r)),
              Math.min(255, Math.round(g)),
              Math.min(255, Math.round(b)),
              255
            );

            // Smooth low-elevation ocean floor in bump map
            const bumpVal = Math.round(8 + shelf * 14 + seaN * 6);
            bumpBuf32[idx] = packABGR(bumpVal, bumpVal, bumpVal, 255);

            // Strong specular water mask so sunlight visibly gleams off the oceans
            const specVal = Math.min(255, Math.round(195 + shelf * 55 + (seaN - 0.5) * 32));
            specBuf32[idx] = packABGR(specVal, specVal, specVal, 255);
            fullHeight[idx] = 0.0;
          } else {
            const ld = landDist[idx];
            const inlandT = ld >= MAX_LAND_DIST ? 1.0 : Math.min(1.0, ld / 5.0);
            const rawElev = sampleHalf(halfLandElev, x, y);
            const h = 0.14 + rawElev * (0.40 + 0.60 * inlandT);
            fullHeight[idx] = h;

            const bumpVal = Math.min(255, Math.round(42 + h * 212));
            bumpBuf32[idx] = packABGR(bumpVal, bumpVal, bumpVal, 255);

            // Continents stay rich & matte; Antarctic ice cap gets a subtle icy sheen
            const specVal = baseOwner === ICE_ID ? 85 : 8;
            specBuf32[idx] = packABGR(specVal, specVal, specVal, 255);

            // Alpine crest snow-tint for major ranges (Himalayas, Andes, Alps, Rockies, Greenland)
            landPeakLUT[idx] = h > 0.64 ? Math.min(255, Math.round((h - 0.64) * 700)) : 0;
          }
        }
      }

      // Compute high-contrast directional hillshade LUT (NW upper-left key light)
      for (let y = 0; y < GRID_H; y++) {
        const row = y * GRID_W;
        const upRow = Math.max(0, y - 1) * GRID_W;
        const dnRow = Math.min(GRID_H - 1, y + 1) * GRID_W;
        for (let x = 0; x < GRID_W; x++) {
          const idx = row + x;
          if (baseGrid[idx] === WATER_ID) {
            landShadeLUT[idx] = 1.0;
            continue;
          }
          const hL = fullHeight[row + wrapX(x - 1)];
          const hR = fullHeight[row + wrapX(x + 1)];
          const hU = fullHeight[upRow + x];
          const hD = fullHeight[dnRow + x];
          const dx = (hR - hL) * 8.4;
          const dy = (hD - hU) * 8.4;
          const invLen = 1.0 / Math.sqrt(dx * dx + dy * dy + 1.0);
          const nx = -dx * invLen;
          const ny = -dy * invLen;
          const nz = invLen;
          const diffuse = nx * -0.66 + ny * -0.60 + nz * 0.45;
          const elevLift = (fullHeight[idx] - 0.36) * 0.40;
          const shade = 0.64 + Math.max(0, diffuse) * 0.84 + elevLift;
          landShadeLUT[idx] = Math.max(0.56, Math.min(1.48, shade));
        }
      }

      bumpCtx.putImageData(bumpImg, 0, 0);
      specCtx.putImageData(specImg, 0, 0);

      if (bumpTexture) bumpTexture.dispose();
      if (specularTexture) specularTexture.dispose();

      bumpTexture = new THREE.CanvasTexture(bumpCanvas);
      bumpTexture.minFilter = THREE.LinearFilter;
      bumpTexture.magFilter = THREE.LinearFilter;
      bumpTexture.generateMipmaps = false;
      bumpTexture.wrapS = THREE.RepeatWrapping;
      bumpTexture.needsUpdate = true;

      specularTexture = new THREE.CanvasTexture(specCanvas);
      specularTexture.minFilter = THREE.LinearFilter;
      specularTexture.magFilter = THREE.LinearFilter;
      specularTexture.generateMipmaps = false;
      specularTexture.wrapS = THREE.RepeatWrapping;
      specularTexture.needsUpdate = true;

      if (globePhongMat) {
        globePhongMat.bumpMap = VISUAL_OPTS.reliefEnabled ? bumpTexture : null;
        globePhongMat.bumpScale = VISUAL_OPTS.reliefEnabled ? VISUAL_OPTS.bumpScale : 0;
        globePhongMat.specularMap = specularTexture;
        globePhongMat.needsUpdate = true;
      }

      if (VISUAL_OPTS.hdEnabled) {
        state.oceanBuffer32.set(hdOceanBuffer32);
      }

      terrainBaked = true;
    } catch (err) {
      console.error('[Frontlines Visuals] Terrain bake error:', err);
      terrainBaked = true;
    }
  }

  // ===========================================================================
  // 4. PROCEDURAL SWIRLING CLOUD LAYER (CRISP & VISIBLE, AUTO-FADES ON ZOOM)
  // ===========================================================================
  function buildCloudLayer() {
    const cw = 512;
    const ch = 256;
    const cCanvas = document.createElement('canvas');
    cCanvas.width = cw;
    cCanvas.height = ch;
    const cCtx = cCanvas.getContext('2d');
    const cImg = cCtx.createImageData(cw, ch);
    const cData = cImg.data;

    for (let y = 0; y < ch; y++) {
      const latRad = (0.5 - (y + 0.5) / ch) * Math.PI;
      const cosLat = Math.cos(latRad);
      const sy = Math.sin(latRad);
      const absLat = Math.abs(latRad);

      // Realistic global cloud bands: equatorial ITCZ + mid-latitude storm tracks
      const beltBias =
        0.10 * Math.exp(-Math.pow(absLat / 0.24, 2)) +
        0.14 * Math.exp(-Math.pow((absLat - 0.85) / 0.34, 2)) -
        0.08 * Math.exp(-Math.pow((absLat - 0.42) / 0.18, 2));

      for (let x = 0; x < cw; x++) {
        const lonRad = ((x + 0.5) / cw) * Math.PI * 2 - Math.PI;
        const sx = Math.cos(lonRad) * cosLat;
        const sz = Math.sin(lonRad) * cosLat;

        // Domain-warped cyclonic swirls
        const wx = (fbm3D(sx * 2.5 + 1.3, sy * 2.5, sz * 2.5 - 2.1, 3) - 0.5) * 1.15;
        const wz = (fbm3D(sx * 2.5 - 3.4, sy * 2.5 + 2.2, sz * 2.5 + 1.1, 3) - 0.5) * 1.15;
        const n = fbm3D((sx + wx) * 4.2, (sy + wx * 0.35) * 5.0, (sz + wz) * 4.2, 4);

        const density = n + beltBias - 0.52;
        const alpha = density <= 0 ? 0 : Math.min(255, Math.round(Math.pow(Math.min(1, density / 0.36), 1.25) * 255));
        const p = (y * cw + x) * 4;
        cData[p] = 242;
        cData[p + 1] = 248;
        cData[p + 2] = 255;
        cData[p + 3] = alpha;
      }
    }
    cCtx.putImageData(cImg, 0, 0);

    const cloudTex = new THREE.CanvasTexture(cCanvas);
    cloudTex.minFilter = THREE.LinearFilter;
    cloudTex.magFilter = THREE.LinearFilter;
    cloudTex.generateMipmaps = false;
    cloudTex.wrapS = THREE.RepeatWrapping;

    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.016, 64, 48);
    cloudMat = new THREE.MeshLambertMaterial({
      map: cloudTex,
      color: 0xffffff,
      emissive: new THREE.Color(0x334b6e),
      transparent: true,
      opacity: VISUAL_OPTS.cloudMaxOpacity,
      depthWrite: false
    });
    cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    cloudMesh.renderOrder = 2;
    scene.add(cloudMesh);
  }

  // ===========================================================================
  // 5. LUMINOUS ORBITAL FRESNEL ATMOSPHERE & MULTI-SPECTRAL STARFIELD
  // ===========================================================================
  function buildEnhancedAtmosphereAndStars() {
    for (let i = 0; i < scene.children.length; i++) {
      const obj = scene.children[i];
      if (obj.isPoints) {
        classicStarsObj = obj;
        obj.visible = false;
      } else if (obj.isAmbientLight) {
        classicAmbientObj = obj;
        obj.intensity = 0.0;
      }
    }

    // Inner FrontSide Rayleigh atmospheric rim glow (fixed single-alpha additive blend)
    innerAtmosUniforms = {
      uSunDir: { value: new THREE.Vector3(-0.45, 0.45, 0.77).normalize() }
    };
    const innerGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.004, 72, 48);
    const innerMat = new THREE.ShaderMaterial({
      uniforms: innerAtmosUniforms,
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDir;
        varying vec3 vWorldNormal;
        varying vec3 vWorldPos;
        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(cameraPosition - vWorldPos);
          float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.7);
          float sunFactor = smoothstep(-0.30, 0.85, dot(N, normalize(uSunDir)));
          vec3 dayRim = vec3(0.38, 0.84, 1.00);
          vec3 duskRim = vec3(0.10, 0.36, 0.82);
          vec3 col = mix(duskRim, dayRim, sunFactor);
          float alpha = min(0.95, fresnel * (0.42 + 0.58 * sunFactor));
          gl_FragColor = vec4(col, alpha);
        }
      `,
      blending: THREE.AdditiveBlending,
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false
    });
    innerAtmosMesh = new THREE.Mesh(innerGeo, innerMat);
    innerAtmosMesh.renderOrder = 3;
    scene.add(innerAtmosMesh);

    // Multi-spectral deep-space starfield with inclined Milky Way galactic band
    const starCount = 2600;
    const positions = new Float32Array(starCount * 3);
    const colors = new Float32Array(starCount * 3);
    const palette = [
      [0.70, 0.85, 1.00], // Blue-white B/A stars
      [0.98, 0.99, 1.00], // Crisp white F stars
      [1.00, 0.94, 0.80], // Warm solar G stars
      [1.00, 0.82, 0.60], // Golden-amber K stars
      [0.58, 0.78, 1.00]  // Cool sapphire stars
    ];

    let s = 918273645;
    function rand() {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    }

    for (let i = 0; i < starCount; i++) {
      const r = 108 + rand() * 82;
      const theta = rand() * Math.PI * 2;
      let yNorm;
      if (i < starCount * 0.38) {
        const gSpread = (rand() + rand() + rand() - 1.5) * 0.22;
        yNorm = Math.max(-0.98, Math.min(0.98, gSpread));
      } else {
        yNorm = 2 * rand() - 1;
      }
      const sinPhi = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
      const px = r * sinPhi * Math.cos(theta);
      const py = r * yNorm;
      const pz = r * sinPhi * Math.sin(theta);

      const tilt = 0.59;
      const ry = py * Math.cos(tilt) - pz * Math.sin(tilt);
      const rz = py * Math.sin(tilt) + pz * Math.cos(tilt);

      positions[i * 3] = px;
      positions[i * 3 + 1] = ry;
      positions[i * 3 + 2] = rz;

      const c = palette[Math.floor(rand() * palette.length)];
      const bright = 0.45 + Math.pow(rand(), 1.6) * 0.55;
      colors[i * 3] = c[0] * bright;
      colors[i * 3 + 1] = c[1] * bright;
      colors[i * 3 + 2] = c[2] * bright;
    }

    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    starGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const starMat = new THREE.PointsMaterial({
      size: 0.62,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
      depthWrite: false
    });
    starFieldMesh = new THREE.Points(starGeo, starMat);
    scene.add(starFieldMesh);
  }

  // ===========================================================================
  // 6. UPGRADE GLOBE MATERIAL, SMOOTH GEOMETRY & 3D LIGHTING RIG
  // ===========================================================================
  function upgradeGlobeMaterialAndLights() {
    const smoothGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 96, 64);
    const oldGeo = globeMesh.geometry;
    globeMesh.geometry = smoothGeo;
    if (oldGeo && typeof oldGeo.dispose === 'function') oldGeo.dispose();

    // Keep the original MeshBasicMaterial so Classic toggle is instantaneous
    globeClassicMat = globeMesh.material;

    state.mapTexture.minFilter = THREE.LinearFilter;
    state.mapTexture.magFilter = THREE.LinearFilter;
    state.mapTexture.wrapS = THREE.RepeatWrapping;
    state.mapTexture.wrapT = THREE.ClampToEdgeWrapping;
    if (renderer.capabilities && renderer.capabilities.getMaxAnisotropy) {
      state.mapTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    }
    state.mapTexture.needsUpdate = true;

    // 3D Phong material: rich matte nations + gleaming sunlit oceans + 3D mountain bump
    globePhongMat = new THREE.MeshPhongMaterial({
      map: state.mapTexture,
      specular: new THREE.Color(0x7dd3fc),
      shininess: 30,
      bumpScale: VISUAL_OPTS.bumpScale
    });
    globeMesh.material = globePhongMat;

    // Sculpted 3D orbital lighting rig (bright enough for readability, directional enough for relief & gleam)
    hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x26395c, 0.62);
    scene.add(hemiLight);

    sunLight = new THREE.DirectionalLight(0xfff7ea, 0.84);
    sunLight.position.set(-28, 26, 46);
    scene.add(sunLight);

    rimLight = new THREE.DirectionalLight(0x38bdf8, 0.36);
    rimLight.position.set(42, -16, -24);
    scene.add(rimLight);
  }

  function applyVisualModeState() {
    const hd = VISUAL_OPTS.hdEnabled;

    if (terrainBaked) {
      state.oceanBuffer32.set(hd ? hdOceanBuffer32 : classicOceanBuffer32);
    }

    globeMesh.material = hd ? globePhongMat : globeClassicMat;
    state.mapTexture.magFilter = hd ? THREE.LinearFilter : THREE.NearestFilter;
    state.mapTexture.needsUpdate = true;

    if (hemiLight) hemiLight.visible = hd;
    if (sunLight) sunLight.visible = hd;
    if (rimLight) rimLight.visible = hd;
    if (classicAmbientObj) classicAmbientObj.intensity = hd ? 0.0 : 1.0;

    if (innerAtmosMesh) innerAtmosMesh.visible = hd && VISUAL_OPTS.atmosphereEnabled;
    if (cloudMesh) cloudMesh.visible = hd && VISUAL_OPTS.cloudsEnabled;
    if (starFieldMesh) starFieldMesh.visible = hd && VISUAL_OPTS.starsEnabled;
    if (classicStarsObj) classicStarsObj.visible = !hd;

    if (globePhongMat) {
      globePhongMat.bumpMap = (hd && VISUAL_OPTS.reliefEnabled) ? bumpTexture : null;
      globePhongMat.bumpScale = (hd && VISUAL_OPTS.reliefEnabled) ? VISUAL_OPTS.bumpScale : 0;
      globePhongMat.needsUpdate = true;
    }

    syncVisualToggleButtons();
    state.mapDirty = true;
  }

  // ===========================================================================
  // 7. ENHANCED SHADED-RELIEF MAP TEXTURE BUILDER
  // ===========================================================================
  function enhancedRebuildMapTexture() {
    if (!terrainBaked && state.phase !== 'loading') {
      bakeTerrainAndBathymetry();
    }

    const hd = VISUAL_OPTS.hdEnabled;
    const useRelief = hd && VISUAL_OPTS.reliefEnabled && terrainBaked;
    const buf = state.mapBuf32;
    buf.set(state.oceanBuffer32);

    // Shaded glacial Antarctica polar ice cap
    for (let i = GRID_SIZE - GRID_W * 130; i < GRID_SIZE; i++) {
      if (state.ownerGrid[i] === ICE_ID) {
        if (useRelief) {
          const s = landShadeLUT[i];
          const peakLift = (landPeakLUT[i] * 0.14) | 0;
          const r = Math.min(255, Math.round(30 * s + 10) + peakLift);
          const g = Math.min(255, Math.round(46 * s + 14) + peakLift);
          const b = Math.min(255, Math.round(70 * s + 20) + peakLift);
          buf[i] = packABGR(r, g, b, 255);
        } else {
          buf[i] = packABGR(20, 32, 50, 255);
        }
      }
    }

    const pulse = state.flashPulse;
    const allianceOverlay = (state.displayMode === 'alliances') ? computeAllianceOverlayMap() : null;
    state.allianceOverlayCache = allianceOverlay;

    for (const emp of state.empires) {
      if (!emp.alive) continue;
      const owner = emp.id;
      const isHover = (owner === state.hoveredEmpId);
      const inRed = state.flashRedSet.has(owner);
      const inBlue = !inRed && state.flashBlueSet.has(owner);
      const flashSet = inRed ? state.flashRedSet : (inBlue ? state.flashBlueSet : null);

      let er, eg, eb;
      let isVassalOutline = false;
      if (allianceOverlay && allianceOverlay[owner]) {
        const st = allianceOverlay[owner];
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

      const borderBoost = isHover ? 1.40 : (hd ? 1.14 : 1.06);
      const borderLift = hd ? 38 : 28;
      const baseBr = isVassalOutline ? (isHover ? 255 : 253) : Math.min(255, Math.round(er * borderBoost + borderLift));
      const baseBg = isVassalOutline ? (isHover ? 242 : 224) : Math.min(255, Math.round(eg * borderBoost + borderLift));
      const baseBb = isVassalOutline ? (isHover ? 130 : 71) : Math.min(255, Math.round(eb * borderBoost + borderLift));
      const borderCol = packABGR(baseBr, baseBg, baseBb, 255);

      // Richer Paradox land fill in HD mode so directional hillshading & alpine crests really pop
      const fillMult = hd ? (isHover ? 0.56 : 0.43) : (isHover ? 0.46 : 0.31);
      let fr = Math.round(er * fillMult + (hd ? 10 : 6));
      let fg = Math.round(eg * fillMult + (hd ? 12 : 8));
      let fb = Math.round(eb * fillMult + (hd ? 18 : 13));

      let outerFlashCol = borderCol;
      let haloFlashCol = 0;
      let innerBorderCol = borderCol;
      if (inRed) {
        const glowR = Math.round(212 + 43 * pulse);
        const glowG = Math.round(28 + 64 * pulse);
        const glowB = Math.round(52 + 64 * pulse);
        outerFlashCol = packABGR(glowR, glowG, glowB, 255);

        const innerMix = 0.24 + 0.26 * pulse;
        innerBorderCol = packABGR(
          Math.round(baseBr * (1 - innerMix) + 245 * innerMix),
          Math.round(baseBg * (1 - innerMix) + 54 * innerMix),
          Math.round(baseBb * (1 - innerMix) + 78 * innerMix),
          255
        );

        fr = Math.min(255, Math.round(fr + 10 + 18 * pulse));
        fg = Math.round(fg * (0.94 - 0.08 * pulse));
        fb = Math.round(fb * (0.94 - 0.08 * pulse));

        const haloMix = 0.34 + 0.44 * pulse;
        haloFlashCol = packABGR(
          Math.min(255, Math.round(fr * (1 - haloMix) + 255 * haloMix)),
          Math.min(255, Math.round(fg * (1 - haloMix) + 52 * haloMix)),
          Math.min(255, Math.round(fb * (1 - haloMix) + 80 * haloMix)),
          255
        );
      } else if (inBlue) {
        const glowR = Math.round(28 + 86 * pulse);
        const glowG = Math.round(145 + 88 * pulse);
        const glowB = Math.round(240 + 15 * pulse);
        outerFlashCol = packABGR(glowR, glowG, glowB, 255);

        const innerMix = 0.24 + 0.26 * pulse;
        innerBorderCol = packABGR(
          Math.round(baseBr * (1 - innerMix) + 56 * innerMix),
          Math.round(baseBg * (1 - innerMix) + 195 * innerMix),
          Math.round(baseBb * (1 - innerMix) + 255 * innerMix),
          255
        );

        fr = Math.round(fr * (0.94 - 0.06 * pulse));
        fg = Math.min(255, Math.round(fg + 7 + 14 * pulse));
        fb = Math.min(255, Math.round(fb + 14 + 26 * pulse));

        const haloMix = 0.34 + 0.44 * pulse;
        haloFlashCol = packABGR(
          Math.min(255, Math.round(fr * (1 - haloMix) + 52 * haloMix)),
          Math.min(255, Math.round(fg * (1 - haloMix) + 204 * haloMix)),
          Math.min(255, Math.round(fb * (1 - haloMix) + 255 * haloMix)),
          255
        );
      }

      const flatFillCol = packABGR(fr, fg, fb, 255);
      const occDarkR = Math.round(er * 0.25);
      const occDarkG = Math.round(eg * 0.25);
      const occDarkB = Math.round(eb * 0.25);

      const cells = emp.ownedCells;
      for (let i = 0; i < cells.length; i++) {
        const idx = cells[i];
        const x = idx % GRID_W;
        const y = (idx - x) / GRID_W;
        const row = y * GRID_W;
        const lx = wrapX(x - 1);
        const rx = wrapX(x + 1);
        const nL = state.ownerGrid[row + lx];
        const nR = state.ownerGrid[row + rx];
        const nU = y > 0 ? state.ownerGrid[idx - GRID_W] : WATER_ID;
        const nD = y < GRID_H - 1 ? state.ownerGrid[idx + GRID_W] : WATER_ID;

        const isBorder = (y === 0 || y === GRID_H - 1 || nL !== owner || nR !== owner || nU !== owner || nD !== owner);

        if (flashSet) {
          const isOuterCohesive = (!flashSet.has(nL) || !flashSet.has(nR) || !flashSet.has(nU) || !flashSet.has(nD));
          if (isOuterCohesive) {
            buf[idx] = outerFlashCol;
            continue;
          }
          if (isBorder) {
            buf[idx] = innerBorderCol;
            continue;
          }
          const upRow = (y - 1) * GRID_W;
          const dnRow = (y + 1) * GRID_W;
          const nL2 = state.ownerGrid[row + wrapX(x - 2)];
          const nR2 = state.ownerGrid[row + wrapX(x + 2)];
          const nU2 = y > 1 ? state.ownerGrid[idx - GRID_W * 2] : WATER_ID;
          const nD2 = y < GRID_H - 2 ? state.ownerGrid[idx + GRID_W * 2] : WATER_ID;
          const nUL = y > 0 ? state.ownerGrid[upRow + lx] : WATER_ID;
          const nUR = y > 0 ? state.ownerGrid[upRow + rx] : WATER_ID;
          const nDL = y < GRID_H - 1 ? state.ownerGrid[dnRow + lx] : WATER_ID;
          const nDR = y < GRID_H - 1 ? state.ownerGrid[dnRow + rx] : WATER_ID;
          if (
            !flashSet.has(nL2) || !flashSet.has(nR2) || !flashSet.has(nU2) || !flashSet.has(nD2) ||
            !flashSet.has(nUL) || !flashSet.has(nUR) || !flashSet.has(nDL) || !flashSet.has(nDR)
          ) {
            buf[idx] = haloFlashCol;
            continue;
          }
        } else if (isBorder) {
          buf[idx] = borderCol;
          continue;
        }

        const ctrl = state.controlGrid[idx];
        if (ctrl !== owner && ctrl < ICE_ID) {
          const s = useRelief ? (0.85 + (landShadeLUT[idx] - 1.0) * 0.45) : 1.0;
          if (((x + y) % 6) < 3) {
            const att = state.empires[ctrl];
            const attRgb = (allianceOverlay && allianceOverlay[ctrl]) ? allianceOverlay[ctrl].rgb : att.rgb;
            buf[idx] = packABGR(
              Math.min(255, Math.round((attRgb[0] * 0.72 + 16) * s)),
              Math.min(255, Math.round((attRgb[1] * 0.72 + 16) * s)),
              Math.min(255, Math.round((attRgb[2] * 0.72 + 16) * s)),
              255
            );
          } else {
            buf[idx] = packABGR(
              Math.min(255, Math.round(occDarkR * s)),
              Math.min(255, Math.round(occDarkG * s)),
              Math.min(255, Math.round(occDarkB * s)),
              255
            );
          }
        } else if (useRelief) {
          const s = landShadeLUT[idx];
          const peakLift = (landPeakLUT[idx] * 0.18) | 0; // Crisp alpine snow-ridge highlight
          const r = Math.min(255, Math.round(fr * s) + peakLift);
          const g = Math.min(255, Math.round(fg * s) + peakLift);
          const b = Math.min(255, Math.round(fb * s) + peakLift + (peakLift > 0 ? 4 : 0));
          buf[idx] = packABGR(r, g, b, 255);
        } else {
          buf[idx] = flatFillCol;
        }
      }
    }

    state.mapCtx.putImageData(state.mapImgData, 0, 0);
    state.mapTexture.needsUpdate = true;
    state.mapDirty = false;
  }

  // ===========================================================================
  // 8. LIVE HD / CLASSIC TOGGLE INJECTED INTO EXISTING MENUS (ZERO HTML EDITS)
  // ===========================================================================
  let desktopGfxBtn = null;
  let mobileGfxBtn = null;

  function syncVisualToggleButtons() {
    const hd = VISUAL_OPTS.hdEnabled;
    if (desktopGfxBtn) {
      desktopGfxBtn.textContent = hd ? '✨ HD' : '✨ Classic';
      desktopGfxBtn.classList.toggle('active', hd);
    }
    if (mobileGfxBtn) {
      mobileGfxBtn.textContent = hd ? '✨ Graphics: HD' : '✨ Graphics: Classic';
      mobileGfxBtn.classList.toggle('active', hd);
    }
  }

  function injectVisualToggleButtons() {
    // Desktop bottom bar button
    const displayBtn = document.getElementById('btnDisplayMode');
    if (displayBtn && displayBtn.parentElement && !document.getElementById('btnGraphicsMode')) {
      desktopGfxBtn = document.createElement('button');
      desktopGfxBtn.id = 'btnGraphicsMode';
      desktopGfxBtn.className = 'btn-pill active';
      desktopGfxBtn.title = 'Toggle HD 3D Relief, Bathymetry & Clouds vs Classic';
      desktopGfxBtn.addEventListener('click', () => {
        VISUAL_OPTS.hdEnabled = !VISUAL_OPTS.hdEnabled;
        applyVisualModeState();
        if (typeof showToast === 'function') {
          showToast(VISUAL_OPTS.hdEnabled ? 'Graphics: HD 3D Globe Enabled' : 'Graphics: Classic Flat Mode');
        }
      });
      displayBtn.parentElement.insertBefore(desktopGfxBtn, displayBtn.nextSibling);
    }

    // Mobile Game Controls sheet button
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
          showToast(VISUAL_OPTS.hdEnabled ? 'Graphics: HD 3D Globe Enabled' : 'Graphics: Classic Flat Mode');
        }
      });
      mDisplayBtn.parentElement.insertBefore(mobileGfxBtn, mDisplayBtn.nextSibling);
    }

    syncVisualToggleButtons();
  }

  // ===========================================================================
  // 9. PER-FRAME VISUAL ANIMATION HOOK (CLOUDS, CAMERA-LINKED SUN & ATMOSPHERE)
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

      // Bake real-coastline bathymetry & mountain relief as soon as TopoJSON finishes
      if (!terrainBaked && state.phase !== 'loading') {
        bakeTerrainAndBathymetry();
        state.mapDirty = true;
        enhancedRebuildMapTexture();
      }

      if (VISUAL_OPTS.hdEnabled) {
        // Camera-anchored 3D orbital key light for sculpted relief + ocean shimmer
        if (sunLight && cam) {
          _camDir.copy(cam.position).normalize();
          _camRight.crossVectors(_worldUp, _camDir);
          if (_camRight.lengthSq() < 1e-4) _camRight.set(1, 0, 0);
          else _camRight.normalize();
          _camUp.crossVectors(_camDir, _camRight).normalize();

          _sunVec
            .copy(_camDir).multiplyScalar(0.72)
            .addScaledVector(_camRight, -0.52)
            .addScaledVector(_camUp, 0.46)
            .normalize();

          sunLight.position.copy(_sunVec).multiplyScalar(60);

          if (rimLight) {
            rimLight.position
              .copy(_camDir).multiplyScalar(-0.32)
              .addScaledVector(_camRight, 0.80)
              .addScaledVector(_camUp, -0.34)
              .normalize()
              .multiplyScalar(55);
          }

          if (innerAtmosUniforms) {
            innerAtmosUniforms.uSunDir.value.copy(_sunVec);
          }
        }

        // Drift clouds smoothly & fade out cleanly as you zoom in for tactical clarity
        if (cloudMesh && cloudMat) {
          if (!VISUAL_OPTS.cloudsEnabled || state.phase === 'loading') {
            cloudMesh.visible = false;
          } else {
            cloudMesh.rotation.y += dt * 0.009;
            const zoomT = Math.max(0, Math.min(1, (state.camDist - 13.8) / 5.5));
            const smoothZoom = zoomT * zoomT * (3 - 2 * zoomT);
            const opacity = smoothZoom * VISUAL_OPTS.cloudMaxOpacity;
            cloudMat.opacity = opacity;
            cloudMesh.visible = opacity > 0.006;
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
  // 10. INITIALIZE & EXPOSE PUBLIC API
  // ===========================================================================
  try {
    upgradeGlobeMaterialAndLights();
    buildEnhancedAtmosphereAndStars();
    buildCloudLayer();
    injectVisualToggleButtons();

    window.rebuildMapTexture = enhancedRebuildMapTexture;
    hookRenderLoop();

    window.FRONTLINES_VISUALS = {
      version: 2,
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
      rebake() {
        terrainBaked = false;
        bakeTerrainAndBathymetry();
        state.mapDirty = true;
      }
    };
  } catch (err) {
    console.error('[Frontlines Visuals] Initialization failed:', err);
  }
})();
