// =============================================================================
// FRONTLINES: WORLD 3D — HISTORICAL START DATES ENGINE (scenarios.js v7)
// Adds 4 playable world eras at full 2880×1440 HD vector resolution with
// Option B Vassals (major dominions & colonies as Vassals, small colonies merged):
//   • 2026 — Modern World (Default, 196 countries)
//   • 1960 — Peak Cold War (NATO vs. Warsaw Pact, intact USSR, East/West Germany)
//   • 1942 — Height of WWII (Nov 1942 Peak Axis vs. Allies, Stalingrad, Vichy, Japan)
//   • 1861 — Age of Steel & US Civil War (Exact 10m Union vs. Confederacy, 10 Canadian
//            colonies, vector German Confederation, unified Italy + Papal States,
//            Russian Alaska, Qing & Taiping, Ottoman Egypt, British Empire in London)
// =============================================================================

(function initFrontlinesScenarios() {
  'use strict';

  if (
    typeof state === 'undefined' ||
    typeof COUNTRY_DEFS === 'undefined' ||
    typeof ALLIANCE_BLOCS_2026 === 'undefined' ||
    typeof POWER_WEIGHT_2026 === 'undefined' ||
    typeof d3 === 'undefined'
  ) {
    console.warn('[Frontlines Scenarios] Core globals missing; scenarios disabled.');
    return;
  }

  const GEO_W = GRID_W * 2; // 2880
  const GEO_H = GRID_H * 2; // 1440
  const GEO_SIZE = GEO_W * GEO_H;
  const MAX_SCENARIO_NATIONS = 225; // Safely below visuals.js 253-entry GPU palette cap

  const GEOJSON_CACHE = new Map();
  const BUILT_SCENARIOS = new Map();

  let currentScenarioId = '2026';
  let isSwitchingScenario = false;
  let snapshot2026 = null;
  let landMask1440 = null; // 0 = water, 1 = playable land, 2 = Antarctica ice
  let capital2026ByName = new Map();

  // Preserve original index.html functions before wrapping
  const origInitNewCampaign = typeof window.initNewCampaign === 'function' ? window.initNewCampaign : null;
  const origSaveCampaign = typeof window.saveCampaign === 'function' ? window.saveCampaign : null;
  const origLoadSavedCampaign = typeof window.loadSavedCampaign === 'function' ? window.loadSavedCampaign : null;
  const origRefreshResumeBanner = typeof window.refreshResumeBanner === 'function' ? window.refreshResumeBanner : null;

  // ===========================================================================
  // 1. HISTORICAL COLORS, CAPITALS & GEOJSON SOURCE CATALOG
  // ===========================================================================
  const HISTORICAL_COLORS = {
    'Soviet Union': '#c72a2a',
    'West Germany': '#7c8a85',
    'East Germany': '#5e736b',
    'Yugoslavia': '#6575c7',
    'Czechoslovakia': '#3bb3a7',
    'United Arab Republic': '#d9aa4e',
    'British Raj': '#e66c85',
    'British East Africa': '#d6607d',
    'Rhodesia & Nyasaland': '#c95070',
    'French Algeria': '#4c86e8',
    'French West Africa': '#5b92eb',
    'Belgian Congo': '#d1bc34',
    'German Reich': '#6e7570',
    'Vichy France': '#5882c7',
    'Free France': '#2d6be6',
    'Empire of Japan': '#facc15',
    'Manchukuo': '#d9a441',
    'Republic of China': '#28a86b',
    'Kingdom of Italy': '#4ba347',
    'Slovakia': '#4d9c98',
    'Croatia': '#d65aa8',
    'Dominion of Canada': '#e34949',
    'Newfoundland & Labrador': '#e86b88',
    'Greenland': '#70c4e8',
    'Mesopotamia': '#cc607c',
    'Muscat & Oman': '#c45e78',
    'Trucial States': '#d46b88',
    'Trucial Oman': '#d46b88',
    'Mandatory Palestine': '#cf5c78',
    'Transjordan': '#d97288',
    'Aden': '#cc5572',
    'Tuareg': '#78c992',
    'Confederate States': '#9ba6b8',
    'United States': '#2b82eb',
    'British Empire': '#e6456c',
    'British North America': '#e05353',
    'Upper Canada': '#e85d75',
    'Lower Canada': '#d64b68',
    'Nova Scotia': '#ed748a',
    'New Brunswick': '#db5670',
    'Prince Edward Island': '#f2859a',
    'Newfoundland': '#cc4966',
    'British Columbia': '#e05e78',
    'Vancouver Island': '#f07d94',
    "Rupert's Land": '#c9425e',
    'North-Western Territory': '#b83b56',
    'Cape Colony': '#e05c7a',
    'Orange Free State': '#e68c3a',
    'Transvaal': '#52a362',
    'Kingdom of Prussia': '#3f557a',
    'Austrian Empire': '#a33572',
    'Kingdom of Bavaria': '#46b4e6',
    'Kingdom of Hanover': '#c9a86a',
    'Kingdom of Saxony': '#3da846',
    'Thuringia': '#5ca878',
    'Mecklenburg': '#7c52b5',
    'Hesse': '#a88452',
    'Kingdom of Baden': '#cc3b3b',
    'Kingdom of Württemberg': '#9e4438',
    'Sweden-Norway': '#2c3e8c',
    'Grand Duchy of Finland': '#e3cc54',
    'United Principalities': '#f2be22',
    'Principality of Serbia': '#2b3d7a',
    'Kingdom of Greece': '#6482e0',
    'Beylik of Tunis': '#d49a5a',
    'Papal States': '#f5e27a',
    'French Empire': '#4868d4',
    'Russian Empire': '#2f8c4d',
    'Ottoman Empire': '#4a9452',
    'Khedivate of Egypt': '#8cb346',
    'Emirate of Nejd': '#1d7a36',
    'Emirate of Jabal Shammar': '#b88b35',
    'Khanate of Khiva': '#56a89c',
    'Emirate of Bukhara': '#9c52b5',
    'Khanate of Kokand': '#429e68',
    'Qing Dynasty': '#76bd42',
    'Taiping Heavenly Kingdom': '#9e3bd4',
    'Joseon': '#8c3b3b',
    'Konbaung Burma': '#a86942',
    'Dai Nam': '#c94e5a',
    'Tokugawa Shogunate': '#c4b86a',
    'Dutch East Indies': '#e68c3a',
    'Spanish Empire': '#d4a61e',
    'Spanish Philippines': '#d9b54e',
    'Kingdom of Hawaii': '#4db8b0',
    'Empire of Brazil': '#3c9e47',
    'Persia': '#f2b84b',
    'Siam': '#7d68c4',
    'Abyssinia': '#7a9e52',
    'Merina Kingdom': '#c988a4',
    'Sokoto Caliphate': '#369955',
    'South Vietnam': '#579be3',
    'North Vietnam': '#d9483b'
  };

  const HISTORICAL_CAPITALS = {
    'Soviet Union': ['Moscow', 37.62, 55.76],
    'West Germany': ['Bonn', 7.10, 50.73],
    'East Germany': ['East Berlin', 13.45, 52.52],
    'Yugoslavia': ['Belgrade', 20.46, 44.82],
    'Czechoslovakia': ['Prague', 14.44, 50.08],
    'United Arab Republic': ['Cairo', 31.24, 30.04],
    'British Raj': ['New Delhi', 77.21, 28.61],
    'British East Africa': ['Nairobi', 36.82, -1.29],
    'Rhodesia & Nyasaland': ['Salisbury', 31.05, -17.83],
    'French Algeria': ['Algiers', 3.06, 36.75],
    'French West Africa': ['Dakar', -17.45, 14.72],
    'Belgian Congo': ['Léopoldville', 15.27, -4.44],
    'German Reich': ['Berlin', 13.40, 52.52],
    'Vichy France': ['Vichy', 3.43, 46.13],
    'Free France': ['Brazzaville', 15.28, -4.27],
    'Empire of Japan': ['Tokyo', 139.69, 35.69],
    'Manchukuo': ['Hsinking', 125.32, 43.88],
    'Republic of China': ['Chongqing', 106.55, 29.56],
    'Kingdom of Italy': ['Rome', 12.50, 41.90],
    'Dominion of Canada': ['Ottawa', -75.70, 45.42],
    'Newfoundland & Labrador': ["St. John's", -52.71, 47.56],
    'Greenland': ['Nuuk', -51.72, 64.18],
    'Mesopotamia': ['Baghdad', 44.37, 33.31],
    'Muscat & Oman': ['Muscat', 58.41, 23.59],
    'Trucial States': ['Abu Dhabi', 54.37, 24.45],
    'Trucial Oman': ['Abu Dhabi', 54.37, 24.45],
    'Mandatory Palestine': ['Jerusalem', 35.21, 31.78],
    'Transjordan': ['Amman', 35.93, 31.95],
    'Aden': ['Aden', 45.03, 12.79],
    'Tuareg': ['Tamanrasset', 5.52, 22.78],
    'Confederate States': ['Richmond', -77.43, 37.54],
    'British Empire': ['London', -0.13, 51.51],
    'British North America': ['Ottawa', -75.70, 45.42],
    'Upper Canada': ['Toronto', -79.38, 43.65],
    'Lower Canada': ['Quebec City', -71.21, 46.81],
    'Nova Scotia': ['Halifax', -63.57, 44.65],
    'New Brunswick': ['Fredericton', -66.64, 45.96],
    'Prince Edward Island': ['Charlottetown', -63.13, 46.24],
    'Newfoundland': ["St. John's", -52.71, 47.56],
    'British Columbia': ['New Westminster', -122.91, 49.21],
    'Vancouver Island': ['Victoria', -123.37, 48.43],
    "Rupert's Land": ['Fort Garry', -97.14, 49.90],
    'North-Western Territory': ['Fort Simpson', -121.35, 61.86],
    'Cape Colony': ['Cape Town', 18.42, -33.92],
    'Orange Free State': ['Bloemfontein', 26.21, -29.12],
    'Transvaal': ['Pretoria', 28.19, -25.75],
    'Kingdom of Prussia': ['Berlin', 13.40, 52.52],
    'Austrian Empire': ['Vienna', 16.37, 48.21],
    'Kingdom of Bavaria': ['Munich', 11.58, 48.14],
    'Kingdom of Hanover': ['Hanover', 9.74, 52.37],
    'Kingdom of Saxony': ['Dresden', 13.74, 51.05],
    'Thuringia': ['Weimar', 11.33, 50.98],
    'Mecklenburg': ['Schwerin', 11.41, 53.63],
    'Hesse': ['Kassel', 9.49, 51.31],
    'Kingdom of Baden': ['Karlsruhe', 8.40, 49.01],
    'Kingdom of Württemberg': ['Stuttgart', 9.18, 48.78],
    'Sweden-Norway': ['Stockholm', 18.07, 59.33],
    'Grand Duchy of Finland': ['Helsinki', 24.94, 60.17],
    'United Principalities': ['Bucharest', 26.10, 44.43],
    'Principality of Serbia': ['Belgrade', 20.46, 44.82],
    'Kingdom of Greece': ['Athens', 23.73, 37.98],
    'Beylik of Tunis': ['Tunis', 10.18, 36.81],
    'Papal States': ['Rome', 12.48, 41.90],
    'French Empire': ['Paris', 2.35, 48.86],
    'Russian Empire': ['Saint Petersburg', 30.34, 59.93],
    'Ottoman Empire': ['Constantinople', 28.98, 41.01],
    'Khedivate of Egypt': ['Cairo', 31.24, 30.04],
    'Emirate of Nejd': ['Riyadh', 46.68, 24.71],
    'Emirate of Jabal Shammar': ["Ha'il", 41.69, 27.52],
    'Khanate of Khiva': ['Khiva', 60.36, 41.38],
    'Emirate of Bukhara': ['Bukhara', 64.42, 39.77],
    'Khanate of Kokand': ['Kokand', 70.94, 40.53],
    'Qing Dynasty': ['Peking', 116.41, 39.90],
    'Taiping Heavenly Kingdom': ['Tianjing (Nanjing)', 118.80, 32.06],
    'Joseon': ['Hanseong', 126.98, 37.57],
    'Konbaung Burma': ['Mandalay', 96.08, 21.97],
    'Dai Nam': ['Huế', 107.59, 16.46],
    'Tokugawa Shogunate': ['Edo', 139.69, 35.69],
    'Dutch East Indies': ['Batavia', 106.85, -6.21],
    'Spanish Empire': ['Madrid', -3.70, 40.42],
    'Spanish Philippines': ['Manila', 120.98, 14.60],
    'Kingdom of Hawaii': ['Honolulu', -157.86, 21.31],
    'Empire of Brazil': ['Rio de Janeiro', -43.17, -22.91],
    'Persia': ['Tehran', 51.39, 35.69],
    'Siam': ['Bangkok', 100.50, 13.76],
    'Abyssinia': ['Gondar', 37.47, 12.60],
    'Merina Kingdom': ['Antananarivo', 47.51, -18.88],
    'Sokoto Caliphate': ['Sokoto', 5.24, 13.06],
    'North Vietnam': ['Hanoi', 105.85, 21.03],
    'South Vietnam': ['Saigon', 106.70, 10.78]
  };

  // Official US FIPS codes for 1861 exact 10m state borders
  const CSA_FIPS_1861 = new Set([
    '01', // Alabama
    '05', // Arkansas
    '12', // Florida
    '13', // Georgia
    '22', // Louisiana
    '28', // Mississippi
    '37', // North Carolina
    '45', // South Carolina
    '47', // Tennessee
    '48', // Texas
    '51'  // Virginia
  ]);

  // ===========================================================================
  // 2. SCENARIO DEFINITIONS (2026, 1960, 1942, 1861)
  // ===========================================================================
  const SCENARIO_META = {
    '2026': {
      id: '2026',
      year: '2026',
      shortLabel: '2026',
      title: '2026 World',
      subtitleBlocs: '2026 • NATO · CSTO · Rio · Mecca · ECOWAS +',
      subtitleFfa: '2026 • Free-For-All Sandbox',
      blocsBtnLabel: '2026 Alliances',
      defaultDiplo: 'sandbox',
      cam: { lon: 0.25, lat: 0.52 }
    },
    '1960': {
      id: '1960',
      year: '1960',
      shortLabel: '1960',
      title: '1960 Cold War',
      subtitleBlocs: '1960 • NATO vs. Warsaw Pact & Colonial Vassals',
      subtitleFfa: '1960 • Cold War Free-For-All',
      blocsBtnLabel: '1960 Blocs & Vassals',
      defaultDiplo: 'alliances',
      cam: { lon: 0.22, lat: 0.58 },
      geojsonFile: 'world_1960.geojson',
      powerOverrides: {
        'United States': 740,
        'Soviet Union': 680,
        'China': 440,
        'United Kingdom': 250,
        'France': 220,
        'West Germany': 210,
        'India': 340,
        'Japan': 185,
        'Italy': 160,
        'Canada': 140,
        'Poland': 125,
        'Brazil': 145,
        'East Germany': 115,
        'Czechoslovakia': 105,
        'Yugoslavia': 100,
        'United Arab Republic': 120,
        'Indonesia': 135,
        'Turkey': 115,
        'Spain': 110,
        'Australia': 110,
        'Pakistan': 125,
        'Mexico': 105,
        'Argentina': 100,
        'South Africa': 95,
        'Romania': 85,
        'Hungary': 80,
        'Bulgaria': 70,
        'North Korea': 75,
        'South Korea': 80,
        'North Vietnam': 70,
        'South Vietnam': 65,
        'French Algeria': 65,
        'French West Africa': 75,
        'Nigeria': 95,
        'Belgian Congo': 75,
        'British East Africa': 65,
        'Rhodesia & Nyasaland': 60,
        'Angola': 50,
        'Mozambique': 45
      },
      nameAliases: {
        'ussr': 'Soviet Union',
        'soviet union': 'Soviet Union',
        'union of soviet socialist republics': 'Soviet Union',
        'united states of america': 'United States',
        'usa': 'United States',
        'federal republic of germany': 'West Germany',
        'west germany': 'West Germany',
        'german democratic republic': 'East Germany',
        'east germany': 'East Germany',
        "people's republic of china": 'China',
        'prc': 'China',
        'republic of china': 'Taiwan',
        'formosa': 'Taiwan',
        'united kingdom': 'United Kingdom',
        'great britain': 'United Kingdom',
        'british empire': 'United Kingdom',
        'united arab republic': 'United Arab Republic',
        'egypt': 'United Arab Republic',
        'syria': 'United Arab Republic',
        'yugoslavia': 'Yugoslavia',
        'czechoslovakia': 'Czechoslovakia',
        'democratic republic of vietnam': 'North Vietnam',
        'north vietnam': 'North Vietnam',
        'republic of vietnam': 'South Vietnam',
        'south vietnam': 'South Vietnam',
        "democratic people's republic of korea": 'North Korea',
        'republic of korea': 'South Korea',
        'burma': 'Myanmar',
        'ceylon': 'Sri Lanka',
        'persia': 'Iran',
        'siam': 'Thailand',
        'algeria': 'French Algeria',
        'french algeria': 'French Algeria',
        'french west africa': 'French West Africa',
        'french equatorial africa': 'French West Africa',
        'belgian congo': 'Belgian Congo',
        'congo (kinshasa)': 'Belgian Congo',
        'kenya': 'British East Africa',
        'british east africa': 'British East Africa',
        'uganda': 'British East Africa',
        'tanganyika': 'Tanzania',
        'tanzania': 'Tanzania',
        'tanzania, united republic of': 'Tanzania',
        'united republic of tanzania': 'Tanzania',
        'rhodesia': 'Rhodesia & Nyasaland',
        'southern rhodesia': 'Rhodesia & Nyasaland',
        'northern rhodesia': 'Rhodesia & Nyasaland',
        'federation of rhodesia and nyasaland': 'Rhodesia & Nyasaland',
        'nyasaland': 'Rhodesia & Nyasaland',
        'portuguese angola': 'Angola',
        'portuguese mozambique': 'Mozambique',
        'south west africa': 'South Africa',
        'namibia': 'South Africa'
      },
      vassals: [
        { vassal: 'Nigeria', overlord: 'United Kingdom' },
        { vassal: 'British East Africa', overlord: 'United Kingdom' },
        { vassal: 'Rhodesia & Nyasaland', overlord: 'United Kingdom' },
        { vassal: 'French Algeria', overlord: 'France' },
        { vassal: 'French West Africa', overlord: 'France' },
        { vassal: 'Belgian Congo', overlord: 'Belgium' },
        { vassal: 'Angola', overlord: 'Portugal' },
        { vassal: 'Mozambique', overlord: 'Portugal' }
      ],
      colonialMasters: {
        'united kingdom': 'United Kingdom',
        'great britain': 'United Kingdom',
        'british empire': 'United Kingdom',
        'france': 'France',
        'french republic': 'France',
        'portugal': 'Portugal',
        'belgium': 'Belgium',
        'spain': 'Spain',
        'netherlands': 'Netherlands',
        'united states': 'United States',
        'united states of america': 'United States',
        'denmark': 'Denmark',
        'australia': 'Australia',
        'south africa': 'South Africa',
        'italy': 'Italy',
        'ussr': 'Soviet Union',
        'soviet union': 'Soviet Union'
      },
      world50mStamps: [
        { target: 'South Vietnam', isos: ['704'] }
      ],
      blocs: [
        {
          id: 0,
          name: 'NATO',
          short: 'NATO',
          color: '#2b82f6',
          rgb: [43, 130, 246],
          members: [
            'United States', 'United Kingdom', 'France', 'West Germany', 'Italy', 'Canada',
            'Turkey', 'Greece', 'Netherlands', 'Belgium', 'Luxembourg', 'Norway', 'Denmark',
            'Portugal', 'Iceland'
          ]
        },
        {
          id: 1,
          name: 'Warsaw Pact & Eastern Bloc',
          short: 'WARSAW',
          color: '#dc2626',
          rgb: [220, 38, 38],
          members: [
            'Soviet Union', 'Poland', 'East Germany', 'Czechoslovakia', 'Hungary',
            'Romania', 'Bulgaria', 'Albania', 'China', 'North Korea', 'North Vietnam',
            'Mongolia', 'Cuba'
          ]
        },
        {
          id: 2,
          name: 'Rio Pact (OAS)',
          short: 'RIO PACT',
          color: '#10b981',
          rgb: [16, 185, 129],
          members: [
            'Brazil', 'Argentina', 'Chile', 'Colombia', 'Peru', 'Venezuela', 'Mexico',
            'Uruguay', 'Paraguay', 'Ecuador', 'Bolivia', 'Panama', 'Costa Rica'
          ]
        }
      ]
    },
    '1942': {
      id: '1942',
      year: '1942',
      shortLabel: '1942',
      title: '1942 WWII (Peak Axis)',
      subtitleBlocs: 'Nov 1942 • Axis Powers vs. Allied Powers',
      subtitleFfa: 'Nov 1942 • WWII Free-For-All',
      blocsBtnLabel: '1942 Axis vs. Allies',
      defaultDiplo: 'alliances',
      cam: { lon: 0.30, lat: 0.62 },
      geojsonFile: 'world_1938.geojson',
      colorOverrides: {
        'South Africa': '#ea7b28'
      },
      powerOverrides: {
        'German Reich': 690,
        'United States': 720,
        'Soviet Union': 580,
        'United Kingdom': 310,
        'Empire of Japan': 430,
        'Kingdom of Italy': 210,
        'Republic of China': 275,
        'British Raj': 240,
        'Dominion of Canada': 140,
        'Newfoundland & Labrador': 42,
        'Greenland': 22,
        'Iceland': 24,
        'Australia': 120,
        'Vichy France': 145,
        'Romania': 115,
        'Hungary': 110,
        'Finland': 85,
        'Bulgaria': 85,
        'Manchukuo': 115,
        'Thailand': 80,
        'Brazil': 125,
        'Spain': 110,
        'Turkey': 110,
        'South Africa': 95,
        'Free France': 105,
        'Belgium': 75,
        'Egypt': 85,
        'Mexico': 95,
        'Argentina': 90,
        'Sweden': 85,
        'New Zealand': 60,
        'Slovakia': 55,
        'Croatia': 55,
        'Greece': 55,
        'Montenegro': 25,
        'Bhutan': 22,
        'Mesopotamia': 55,
        'Muscat & Oman': 26,
        'Trucial States': 24,
        'Qatar': 18,
        'Kuwait': 22,
        'Mandatory Palestine': 28,
        'Transjordan': 26,
        'Yemen': 26,
        'Aden': 24
      },
      capitalOverrides: {
        'Belgium': ['Léopoldville', 15.27, -4.44]
      },
      nameAliases: {
        'germany': 'German Reich',
        'german reich': 'German Reich',
        'nazi germany': 'German Reich',
        'austria': 'German Reich',
        'poland': 'German Reich',
        'denmark': 'German Reich',
        'norway': 'German Reich',
        'netherlands': 'German Reich',
        'belgium': 'German Reich',
        'luxembourg': 'German Reich',
        'estonia': 'German Reich',
        'latvia': 'German Reich',
        'lithuania': 'German Reich',
        'czechoslovakia': 'German Reich',
        'yugoslavia': 'German Reich',
        'canada': 'Dominion of Canada',
        'dominion of canada': 'Dominion of Canada',
        'dominion of newfoundland': 'Newfoundland & Labrador',
        'newfoundland': 'Newfoundland & Labrador',
        'newfoundland and labrador': 'Newfoundland & Labrador',
        'greenland': 'Greenland',
        'iceland': 'Iceland',
        'ussr': 'Soviet Union',
        'soviet union': 'Soviet Union',
        'union of soviet socialist republics': 'Soviet Union',
        'united states of america': 'United States',
        'usa': 'United States',
        'united kingdom': 'United Kingdom',
        'great britain': 'United Kingdom',
        'british empire': 'United Kingdom',
        'ceylon': 'United Kingdom',
        'british ceylon': 'United Kingdom',
        'sri lanka': 'United Kingdom',
        'iraq': 'Mesopotamia',
        'kingdom of iraq': 'Mesopotamia',
        'mesopotamia': 'Mesopotamia',
        'india': 'British Raj',
        'british india': 'British Raj',
        'british raj': 'British Raj',
        'italy': 'Kingdom of Italy',
        'italian libya': 'Kingdom of Italy',
        'libya': 'Kingdom of Italy',
        'albania': 'Kingdom of Italy',
        'greece': 'Greece',
        'montenegro': 'Montenegro',
        'japan': 'Empire of Japan',
        'empire of japan': 'Empire of Japan',
        'korea': 'Empire of Japan',
        'taiwan': 'Empire of Japan',
        'formosa': 'Empire of Japan',
        'french indochina': 'Empire of Japan',
        'indochina': 'Empire of Japan',
        'vietnam': 'Empire of Japan',
        'laos': 'Empire of Japan',
        'cambodia': 'Empire of Japan',
        'cochin china': 'Empire of Japan',
        'burma': 'Empire of Japan',
        'myanmar': 'Empire of Japan',
        'british malaya': 'Empire of Japan',
        'malaya': 'Empire of Japan',
        'malaysia': 'Empire of Japan',
        'brunei': 'Empire of Japan',
        'brunei darussalam': 'Empire of Japan',
        'sarawak': 'Empire of Japan',
        'north borneo': 'Empire of Japan',
        'british borneo': 'Empire of Japan',
        'philippines': 'Empire of Japan',
        'dutch east indies': 'Empire of Japan',
        'indonesia': 'Empire of Japan',
        'manchukuo': 'Manchukuo',
        'manchuria': 'Manchukuo',
        'china': 'Republic of China',
        'republic of china': 'Republic of China',
        'nationalist china': 'Republic of China',
        'chinese republic': 'Republic of China',
        'chinese warlords': 'Republic of China',
        'chinese warlord': 'Republic of China',
        'warlord china': 'Republic of China',
        'sinkiang': 'Republic of China',
        'xinjiang': 'Republic of China',
        'inner mongolia': 'Republic of China',
        'kuomintang': 'Republic of China',
        'kmt': 'Republic of China',
        'communist china': 'Republic of China',
        'chinese soviet republic': 'Republic of China',
        'sichuan': 'Republic of China',
        'yunnan': 'Republic of China',
        'guangxi': 'Republic of China',
        'ma clique': 'Republic of China',
        'shanxi': 'Republic of China',
        'siam': 'Thailand',
        'thailand': 'Thailand',
        'france': 'Vichy France',
        'algeria': 'Vichy France',
        'french algeria': 'Vichy France',
        'french morocco': 'Vichy France',
        'morocco': 'Vichy France',
        'tunisia': 'Vichy France',
        'french west africa': 'Vichy France',
        'madagascar': 'Vichy France',
        'french somaliland': 'Vichy France',
        'djibouti': 'Vichy France',
        'french equatorial africa': 'Free France',
        'cameroon': 'Free France',
        'chad': 'Free France',
        'togo': 'Free France',
        'syria': 'Free France',
        'lebanon': 'Free France',
        'belgian congo': 'Belgium',
        'ruanda-urundi': 'Belgium',
        'rwanda': 'Belgium',
        'burundi': 'Belgium',
        'ethiopia': 'United Kingdom',
        'abyssinia': 'United Kingdom',
        'italian east africa': 'United Kingdom',
        'italian somaliland': 'United Kingdom',
        'british somaliland': 'United Kingdom',
        'somalia': 'United Kingdom',
        'somaliland': 'United Kingdom',
        'eritrea': 'United Kingdom',
        'sudan': 'United Kingdom',
        'anglo-egyptian sudan': 'United Kingdom',
        'south sudan': 'United Kingdom',
        'kenya': 'United Kingdom',
        'uganda': 'United Kingdom',
        'tanganyika': 'United Kingdom',
        'tanzania': 'United Kingdom',
        'malawi': 'United Kingdom',
        'nyasaland': 'United Kingdom',
        'northern rhodesia': 'United Kingdom',
        'southern rhodesia': 'United Kingdom',
        'zambia': 'United Kingdom',
        'zimbabwe': 'United Kingdom',
        'bhutan': 'Bhutan',
        'oman': 'Muscat & Oman',
        'muscat and oman': 'Muscat & Oman',
        'muscat & oman': 'Muscat & Oman',
        'trucial states': 'Trucial States',
        'trucial oman': 'Trucial States',
        'united arab emirates': 'Trucial States',
        'bahrain': 'Trucial States',
        'qatar': 'Qatar',
        'kuwait': 'Kuwait',
        'palestine': 'Mandatory Palestine',
        'mandatory palestine': 'Mandatory Palestine',
        'mandatory palestine (gb)': 'Mandatory Palestine',
        'transjordan': 'Transjordan',
        'jordan': 'Transjordan',
        'yemen': 'Yemen',
        'mutawakkilite kingdom of yemen': 'Yemen',
        'aden': 'Aden',
        'aden protectorate': 'Aden',
        "emirate of bin shal'an": 'Saudi Arabia',
        'hejaz': 'Saudi Arabia',
        'nejd': 'Saudi Arabia',
        'persia': 'Iran',
        'iran': 'Iran'
      },
      vassals: [
        { vassal: 'Dominion of Canada', overlord: 'United Kingdom' },
        { vassal: 'Newfoundland & Labrador', overlord: 'United Kingdom' },
        { vassal: 'British Raj', overlord: 'United Kingdom' },
        { vassal: 'Bhutan', overlord: 'United Kingdom' },
        { vassal: 'Australia', overlord: 'United Kingdom' },
        { vassal: 'New Zealand', overlord: 'United Kingdom' },
        { vassal: 'South Africa', overlord: 'United Kingdom' },
        { vassal: 'Egypt', overlord: 'United Kingdom' },
        { vassal: 'Mesopotamia', overlord: 'United Kingdom' },
        { vassal: 'Muscat & Oman', overlord: 'United Kingdom' },
        { vassal: 'Trucial States', overlord: 'United Kingdom' },
        { vassal: 'Qatar', overlord: 'United Kingdom' },
        { vassal: 'Kuwait', overlord: 'United Kingdom' },
        { vassal: 'Mandatory Palestine', overlord: 'United Kingdom' },
        { vassal: 'Transjordan', overlord: 'United Kingdom' },
        { vassal: 'Yemen', overlord: 'United Kingdom' },
        { vassal: 'Aden', overlord: 'United Kingdom' },
        { vassal: 'Greenland', overlord: 'United States' },
        { vassal: 'Iceland', overlord: 'United States' },
        { vassal: 'Vichy France', overlord: 'German Reich' },
        { vassal: 'Slovakia', overlord: 'German Reich' },
        { vassal: 'Croatia', overlord: 'German Reich' },
        { vassal: 'Greece', overlord: 'Kingdom of Italy' },
        { vassal: 'Montenegro', overlord: 'Kingdom of Italy' },
        { vassal: 'Manchukuo', overlord: 'Empire of Japan' },
        { vassal: 'Thailand', overlord: 'Empire of Japan' }
      ],
      colonialMasters: {
        'united kingdom': 'United Kingdom',
        'great britain': 'United Kingdom',
        'british empire': 'United Kingdom',
        'france': 'Vichy France',
        'japan': 'Empire of Japan',
        'empire of japan': 'Empire of Japan',
        'italy': 'Kingdom of Italy',
        'netherlands': 'Empire of Japan',
        'belgium': 'Belgium',
        'portugal': 'Portugal',
        'spain': 'Spain',
        'united states': 'United States',
        'united states of america': 'United States',
        'denmark': 'Greenland',
        'ussr': 'Soviet Union',
        'soviet union': 'Soviet Union'
      },
      world50mStamps: [
        { target: 'Free France', isos: ['148', '140', '120', '178', '266', '768', '760', '422'] },
        { target: 'Belgium', isos: ['180', '646', '108'] },
        { target: 'Vichy France', isos: ['262'] },
        { target: 'Portugal', isos: ['508'] },
        { target: 'United Kingdom', isos: ['454', '231', '232', '706', '404', '800', '834', '894', '716', '144', '729', '728'], names: ['somaliland'] },
        { target: 'Egypt', isos: ['818'] },
        { target: 'Mesopotamia', isos: ['368'] },
        { target: 'Iran', isos: ['364'] },
        { target: 'Kuwait', isos: ['414'] },
        { target: 'Qatar', isos: ['634'] },
        { target: 'Trucial States', isos: ['784', '048'] },
        { target: 'Muscat & Oman', isos: ['512'] },
        { target: 'Mandatory Palestine', isos: ['376', '275'] },
        { target: 'Transjordan', isos: ['400'] },
        { target: 'Yemen', isos: ['887'] },
        { target: 'Saudi Arabia', isos: ['682'] },
        { target: 'Turkey', isos: ['792'] },
        { target: 'Bhutan', isos: ['064'] },
        { target: 'Greenland', names: ['greenland'] },
        { target: 'Iceland', isos: ['352'] },
        { target: 'Empire of Japan', isos: ['704', '418', '116', '104', '458', '096', '702', '608', '360', '626', '158', '410', '408'], names: ['brunei', 'brunei darussalam'] },
        { target: 'Thailand', isos: ['764'] },
        { target: 'Greece', isos: ['300'] },
        { target: 'Montenegro', isos: ['499'] },
        { target: 'Kingdom of Italy', isos: ['008'] },
        { target: 'Bulgaria', isos: ['807'] }
      ],
      blocs: [
        {
          id: 0,
          name: 'Axis Powers',
          short: 'AXIS',
          color: '#dc2626',
          rgb: [220, 38, 38],
          members: [
            'German Reich', 'Kingdom of Italy', 'Empire of Japan', 'Hungary',
            'Romania', 'Bulgaria', 'Finland', 'Thailand', 'Vichy France',
            'Slovakia', 'Croatia', 'Greece', 'Montenegro', 'Manchukuo'
          ]
        },
        {
          id: 1,
          name: 'Allied Powers',
          short: 'ALLIES',
          color: '#2b82f6',
          rgb: [43, 130, 246],
          members: [
            'United States', 'United Kingdom', 'Soviet Union', 'Republic of China',
            'Free France', 'Belgium', 'Dominion of Canada', 'Newfoundland & Labrador',
            'Greenland', 'Iceland', 'British Raj', 'Bhutan', 'Australia', 'New Zealand',
            'South Africa', 'Egypt', 'Mesopotamia', 'Muscat & Oman', 'Trucial States', 'Qatar',
            'Kuwait', 'Mandatory Palestine', 'Transjordan', 'Yemen', 'Aden',
            'Brazil', 'Mexico', 'Mongolia'
          ]
        }
      ]
    },
    '1861': {
      id: '1861',
      year: '1861',
      shortLabel: '1861',
      title: '1861 Civil War & Empires',
      subtitleBlocs: '1861 • US Civil War, Fractured Germany, Canadian Colonies & Empires',
      subtitleFfa: '1861 • Age of Steel Free-For-All',
      blocsBtnLabel: '1861 Powers & Vassals',
      defaultDiplo: 'alliances',
      cam: { lon: -0.25, lat: 0.68 },
      geojsonFile: 'world_1878.geojson',
      colorOverrides: {
        'British Empire': '#e6456c',
        'Denmark': '#38d9e8',
        'Portugal': '#2e7d32',
        'Belgium': '#e066c4',
        'Switzerland': '#c9a9e0',
        'Morocco': '#4e8a52'
      },
      powerOverrides: {
        'British Empire': 490,
        'French Empire': 375,
        'Russian Empire': 420,
        'Qing Dynasty': 380,
        'Taiping Heavenly Kingdom': 175,
        'United States': 365,
        'Confederate States': 215,
        'Austrian Empire': 285,
        'Kingdom of Prussia': 275,
        'Ottoman Empire': 245,
        'British Raj': 260,
        'Kingdom of Italy': 185,
        'Spanish Empire': 160,
        'Tokugawa Shogunate': 170,
        'Empire of Brazil': 155,
        'Khedivate of Egypt': 130,
        'Netherlands': 115,
        'Dutch East Indies': 110,
        'Upper Canada': 65,
        'Lower Canada': 60,
        "Rupert's Land": 45,
        'North-Western Territory': 34,
        'Nova Scotia': 36,
        'New Brunswick': 32,
        'Prince Edward Island': 22,
        'Newfoundland': 34,
        'British Columbia': 32,
        'Vancouver Island': 24,
        'Kingdom of Bavaria': 85,
        'Kingdom of Hanover': 70,
        'Kingdom of Saxony': 65,
        'Thuringia': 44,
        'Kingdom of Württemberg': 52,
        'Kingdom of Baden': 48,
        'Hesse': 46,
        'Mecklenburg': 38,
        'Sweden-Norway': 105,
        'Grand Duchy of Finland': 55,
        'United Principalities': 65,
        'Principality of Serbia': 48,
        'Kingdom of Greece': 52,
        'Beylik of Tunis': 44,
        'Papal States': 50,
        'Denmark': 82,
        'Mexico': 105,
        'Persia': 95,
        'Emirate of Nejd': 44,
        'Emirate of Jabal Shammar': 38,
        'Trucial Oman': 26,
        'Tuareg': 30,
        'Khanate of Khiva': 38,
        'Emirate of Bukhara': 46,
        'Khanate of Kokand': 42,
        'Joseon': 78,
        'Konbaung Burma': 58,
        'Dai Nam': 64,
        'Portugal': 85,
        'Belgium': 85,
        'Australia': 85,
        'Cape Colony': 65,
        'Orange Free State': 34,
        'Transvaal': 38,
        'Argentina': 75,
        'Siam': 75,
        'Abyssinia': 70,
        'Merina Kingdom': 46,
        'Sokoto Caliphate': 62,
        'Cuba': 55,
        'Spanish Philippines': 60,
        'Kingdom of Hawaii': 24
      },
      nameAliases: {
        'united kingdom': 'British Empire',
        'united kingdom of great britain and ireland': 'British Empire',
        'great britain': 'British Empire',
        'great britain and ireland': 'British Empire',
        'britain': 'British Empire',
        'uk': 'British Empire',
        'british empire': 'British Empire',
        'ireland': 'British Empire',
        'france': 'French Empire',
        'french empire': 'French Empire',
        'second french empire': 'French Empire',
        'french third republic': 'French Empire',
        'french algeria': 'French Algeria',
        'algeria': 'French Algeria',
        'russia': 'Russian Empire',
        'russian empire': 'Russian Empire',
        'finland': 'Grand Duchy of Finland',
        'grand duchy of finland': 'Grand Duchy of Finland',
        'austria-hungary': 'Austrian Empire',
        'austrian empire': 'Austrian Empire',
        'austria': 'Austrian Empire',
        'germany': 'Kingdom of Prussia',
        'german empire': 'Kingdom of Prussia',
        'prussia': 'Kingdom of Prussia',
        'kingdom of prussia': 'Kingdom of Prussia',
        'italy': 'Kingdom of Italy',
        'kingdom of italy': 'Kingdom of Italy',
        'ottoman empire': 'Ottoman Empire',
        'turkey': 'Ottoman Empire',
        'romania': 'United Principalities',
        'wallachia': 'United Principalities',
        'moldavia': 'United Principalities',
        'serbia': 'Principality of Serbia',
        'greece': 'Kingdom of Greece',
        'tunisia': 'Beylik of Tunis',
        'tunis': 'Beylik of Tunis',
        'egypt': 'Khedivate of Egypt',
        'khedivate of egypt': 'Khedivate of Egypt',
        'sudan': 'Khedivate of Egypt',
        'qing': 'Qing Dynasty',
        'qing dynasty': 'Qing Dynasty',
        'qing empire': 'Qing Dynasty',
        'china': 'Qing Dynasty',
        'chinese empire': 'Qing Dynasty',
        'korea': 'Joseon',
        'joseon': 'Joseon',
        'burma': 'Konbaung Burma',
        'myanmar': 'Konbaung Burma',
        'vietnam': 'Dai Nam',
        'annam': 'Dai Nam',
        'dai nam': 'Dai Nam',
        'japan': 'Tokugawa Shogunate',
        'empire of japan': 'Tokugawa Shogunate',
        'tokugawa shogunate': 'Tokugawa Shogunate',
        'spain': 'Spanish Empire',
        'spanish empire': 'Spanish Empire',
        'brazil': 'Empire of Brazil',
        'empire of brazil': 'Empire of Brazil',
        'united states': 'United States',
        'united states of america': 'United States',
        'usa': 'United States',
        'canada': 'North-Western Territory',
        'dominion of canada': 'North-Western Territory',
        'british north america': 'North-Western Territory',
        "rupert's land": "Rupert's Land",
        'india': 'British Raj',
        'british india': 'British Raj',
        'british raj': 'British Raj',
        'ceylon': 'British Raj',
        'south africa': 'Cape Colony',
        'cape colony': 'Cape Colony',
        'dutch east indies': 'Dutch East Indies',
        'indonesia': 'Dutch East Indies',
        'philippines': 'Spanish Philippines',
        'spanish philippines': 'Spanish Philippines',
        'cuba': 'Cuba',
        'iran': 'Persia',
        'persia': 'Persia',
        'thailand': 'Siam',
        'siam': 'Siam',
        'ethiopia': 'Abyssinia',
        'abyssinia': 'Abyssinia',
        'madagascar': 'Merina Kingdom',
        'merina kingdom': 'Merina Kingdom',
        'sweden-norway': 'Sweden-Norway',
        'sweden': 'Sweden-Norway',
        'norway': 'Sweden-Norway',
        'oman': 'Muscat & Oman',
        'muscat and oman': 'Muscat & Oman',
        'arabia': 'Trucial Oman',
        'trucial states': 'Trucial Oman',
        'trucial oman': 'Trucial Oman',
        'united arab emirates': 'Trucial Oman',
        'qatar': 'Trucial Oman',
        'bahrain': 'Trucial Oman',
        'iceland': 'Denmark',
        'greenland': 'Denmark'
      },
      vassals: [
        { vassal: 'Upper Canada', overlord: 'British Empire' },
        { vassal: 'Lower Canada', overlord: 'British Empire' },
        { vassal: 'Nova Scotia', overlord: 'British Empire' },
        { vassal: 'New Brunswick', overlord: 'British Empire' },
        { vassal: 'Prince Edward Island', overlord: 'British Empire' },
        { vassal: 'Newfoundland', overlord: 'British Empire' },
        { vassal: 'British Columbia', overlord: 'British Empire' },
        { vassal: 'Vancouver Island', overlord: 'British Empire' },
        { vassal: "Rupert's Land", overlord: 'British Empire' },
        { vassal: 'North-Western Territory', overlord: 'British Empire' },
        { vassal: 'British Raj', overlord: 'British Empire' },
        { vassal: 'Australia', overlord: 'British Empire' },
        { vassal: 'New Zealand', overlord: 'British Empire' },
        { vassal: 'Cape Colony', overlord: 'British Empire' },
        { vassal: 'Aden', overlord: 'British Empire' },
        { vassal: 'Trucial Oman', overlord: 'British Empire' },
        { vassal: 'Grand Duchy of Finland', overlord: 'Russian Empire' },
        { vassal: 'French Algeria', overlord: 'French Empire' },
        { vassal: 'Khedivate of Egypt', overlord: 'Ottoman Empire' },
        { vassal: 'United Principalities', overlord: 'Ottoman Empire' },
        { vassal: 'Principality of Serbia', overlord: 'Ottoman Empire' },
        { vassal: 'Beylik of Tunis', overlord: 'Ottoman Empire' },
        { vassal: 'Dutch East Indies', overlord: 'Netherlands' },
        { vassal: 'Cuba', overlord: 'Spanish Empire' },
        { vassal: 'Spanish Philippines', overlord: 'Spanish Empire' }
      ],
      colonialMasters: {
        'united kingdom': 'British Empire',
        'united kingdom of great britain and ireland': 'British Empire',
        'great britain': 'British Empire',
        'british empire': 'British Empire',
        'france': 'French Empire',
        'french empire': 'French Empire',
        'spain': 'Spanish Empire',
        'spanish empire': 'Spanish Empire',
        'netherlands': 'Netherlands',
        'portugal': 'Portugal',
        'russia': 'Russian Empire',
        'russian empire': 'Russian Empire',
        'ottoman empire': 'Ottoman Empire',
        'denmark': 'Denmark',
        'qing': 'Qing Dynasty',
        'china': 'Qing Dynasty'
      },
      world50mStamps: [
        { target: 'British Empire', isos: ['826', '372', '470', '270', '694', '084', '328', '388', '044', '780'] },
        { target: 'North-Western Territory', isos: ['124'] },
        { target: 'Spanish Empire', isos: ['724'] },
        { target: 'Cuba', isos: ['192'] },
        { target: 'Spanish Philippines', isos: ['608'] },
        { target: 'Portugal', isos: ['620'] },
        { target: 'French Empire', isos: ['250'] },
        { target: 'Belgium', isos: ['056'] },
        { target: 'Netherlands', isos: ['528'] },
        { target: 'Dutch East Indies', isos: ['360'] },
        { target: 'Luxembourg', isos: ['442'] },
        { target: 'Switzerland', isos: ['756'] },
        { target: 'Denmark', isos: ['208', '352'], names: ['greenland'] },
        { target: 'Sweden-Norway', isos: ['752', '578'] },
        { target: 'Russian Empire', isos: ['643', '804', '112', '440', '428', '233', '498', '268', '051', '031', '398', '616'] },
        { target: 'Grand Duchy of Finland', isos: ['246'] },
        { target: 'Kingdom of Prussia', isos: ['276'] },
        { target: 'Austrian Empire', isos: ['040', '203', '703', '348', '705', '191'] },
        { target: 'Kingdom of Italy', isos: ['380'] },
        { target: 'Ottoman Empire', isos: ['792', '100', '807', '008', '070', '300', '196', '760', '422', '368', '414', '400', '376', '275', '434'], names: ['kosovo'] },
        { target: 'United Principalities', isos: ['642'] },
        { target: 'Principality of Serbia', isos: ['688'] },
        { target: 'Montenegro', isos: ['499'] },
        { target: 'Beylik of Tunis', isos: ['788'] },
        { target: 'Khedivate of Egypt', isos: ['818', '729', '728'] },
        { target: 'Morocco', isos: ['504'] },
        { target: 'Emirate of Nejd', isos: ['682'] },
        { target: 'Trucial Oman', isos: ['784', '634', '048'] },
        { target: 'Muscat & Oman', isos: ['512'] },
        { target: 'Yemen', isos: ['887'] },
        { target: 'Persia', isos: ['364'] },
        { target: 'Afghanistan', isos: ['004'] },
        { target: 'Khanate of Khiva', isos: ['795'] },
        { target: 'Emirate of Bukhara', isos: ['860', '762'] },
        { target: 'Khanate of Kokand', isos: ['417'] },
        { target: 'British Raj', isos: ['356', '586', '050', '144'] },
        { target: 'Konbaung Burma', isos: ['104'] },
        { target: 'Siam', isos: ['764', '418', '116'] },
        { target: 'Dai Nam', isos: ['704'] },
        { target: 'Qing Dynasty', isos: ['156', '496', '158'] },
        { target: 'Joseon', isos: ['410', '408'] },
        { target: 'Tokugawa Shogunate', isos: ['392'] },
        { target: 'Australia', isos: ['036'] },
        { target: 'New Zealand', isos: ['554'] },
        { target: 'Abyssinia', isos: ['231'] },
        { target: 'Merina Kingdom', isos: ['450'] }
      ],
      blocs: [
        {
          id: 0,
          name: 'United States (Union)',
          short: 'UNION',
          color: '#2b82eb',
          rgb: [43, 130, 235],
          members: ['United States']
        },
        {
          id: 1,
          name: 'Confederate States',
          short: 'CSA',
          color: '#9ba6b8',
          rgb: [155, 166, 184],
          members: ['Confederate States']
        },
        {
          id: 2,
          name: 'British Empire',
          short: 'BRITISH',
          color: '#e6456c',
          rgb: [230, 69, 108],
          members: [
            'British Empire', 'Upper Canada', 'Lower Canada', 'Nova Scotia',
            'New Brunswick', 'Prince Edward Island', 'Newfoundland',
            'British Columbia', 'Vancouver Island', "Rupert's Land",
            'North-Western Territory', 'British Raj', 'Australia',
            'New Zealand', 'Cape Colony', 'Aden', 'Trucial Oman'
          ]
        },
        {
          id: 3,
          name: 'German Confederation',
          short: 'GER-CONF',
          color: '#d97706',
          rgb: [217, 119, 6],
          members: [
            'Austrian Empire', 'Kingdom of Prussia', 'Kingdom of Bavaria',
            'Kingdom of Hanover', 'Kingdom of Saxony', 'Thuringia',
            'Kingdom of Württemberg', 'Kingdom of Baden', 'Hesse',
            'Mecklenburg', 'Luxembourg'
          ]
        },
        {
          id: 4,
          name: 'French Empire',
          short: 'FRANCE',
          color: '#4868d4',
          rgb: [72, 104, 212],
          members: ['French Empire', 'French Algeria', 'Papal States']
        },
        {
          id: 5,
          name: 'Ottoman Realm',
          short: 'OTTOMAN',
          color: '#4a9452',
          rgb: [74, 148, 82],
          members: ['Ottoman Empire', 'Khedivate of Egypt', 'United Principalities', 'Principality of Serbia', 'Beylik of Tunis']
        },
        {
          id: 6,
          name: 'Russian Empire',
          short: 'RUSSIA',
          color: '#2f8c4d',
          rgb: [47, 140, 77],
          members: ['Russian Empire', 'Grand Duchy of Finland']
        }
      ]
    }
  };

  // ===========================================================================
  // 3. EXACT LAT/LON HISTORICAL OVERLAY POLYGONS (FOR 1960, 1942 WWII & 1861)
  // ===========================================================================
  function polyFeat(ringLonLat) {
    const feat = {
      type: 'Feature',
      properties: {},
      geometry: { type: 'Polygon', coordinates: [ringLonLat.slice()] }
    };
    // Enforce D3 spherical clockwise winding so small polygons NEVER invert onto the rest of Earth
    if (d3.geoArea(feat) > Math.PI * 2) {
      feat.geometry.coordinates[0] = ringLonLat.slice().reverse();
    }
    return feat;
  }

  // Normalizes any external GeoJSON Polygon / MultiPolygon (e.g. RFC 7946 CCW) to D3 spherical winding
  function normalizeGeoFeatureWinding(feat) {
    if (!feat || !feat.geometry) return feat;
    const g = feat.geometry;
    if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
      if (d3.geoArea(feat) > Math.PI * 2) {
        return {
          type: 'Feature',
          properties: feat.properties,
          geometry: { type: 'Polygon', coordinates: g.coordinates.map(r => r.slice().reverse()) }
        };
      }
      return feat;
    }
    if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
      const fixedPolys = g.coordinates.map(polyCoords => {
        const sub = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: polyCoords } };
        if (d3.geoArea(sub) > Math.PI * 2) {
          return polyCoords.map(r => r.slice().reverse());
        }
        return polyCoords;
      });
      return {
        type: 'Feature',
        properties: feat.properties,
        geometry: { type: 'MultiPolygon', coordinates: fixedPolys }
      };
    }
    return feat;
  }

  // Exact 1927 Privy Council Newfoundland & Labrador boundary (fallback if NRC provincial GeoJSON is offline)
  const LABRADOR_NFLD_POLY = polyFeat([
    [-64.62, 60.45], [-64.85, 59.40], [-64.55, 58.60], [-64.20, 57.85],
    [-63.95, 57.15], [-64.55, 56.35], [-65.40, 55.60], [-66.35, 55.15],
    [-67.25, 54.90], [-67.40, 54.10], [-67.85, 53.55], [-67.50, 52.85],
    [-66.75, 52.25], [-66.10, 52.00], [-57.11, 52.00], [-57.11, 51.40],
    [-59.55, 49.00], [-59.60, 47.45], [-56.50, 46.35], [-52.00, 46.35],
    [-52.00, 55.00], [-60.50, 60.60], [-64.62, 60.45]
  ]);

  // 1960 Cold War Overlays (17th Parallel split of Vietnam)
  const OVERLAYS_1960 = [
    {
      target: 'North Vietnam',
      onlyOver: ['South Vietnam'],
      feature: polyFeat([
        [101.5, 24.0], [110.5, 24.0], [110.5, 17.0], [101.5, 17.0], [101.5, 24.0]
      ])
    }
  ];

  // November 1942 WWII Frontline Overlays (applied strictly via `onlyOver` or `exclude` masks)
  const OVERLAYS_1942 = [
    // 1. German-occupied Northern & Atlantic France (above the Demarcation Line; South + Africa stay Vichy)
    {
      target: 'German Reich',
      onlyOver: ['Vichy France'],
      feature: polyFeat([
        [-5.5, 51.6], [8.8, 51.6], [8.5, 47.5], [6.2, 46.3], [4.8, 46.8],
        [2.4, 46.7], [0.8, 46.2], [-0.3, 44.6], [-1.8, 43.3], [-5.5, 43.3], [-5.5, 51.6]
      ])
    },
    // 2. German Eastern Front — Peak Nov 1942 (Leningrad -> Rzhev -> Voronezh -> Stalingrad -> Caucasus)
    {
      target: 'German Reich',
      onlyOver: ['Soviet Union'],
      feature: polyFeat([
        [18.0, 60.5], [29.6, 60.0], [31.8, 58.6], [34.4, 56.2], [36.8, 53.1],
        [39.2, 51.7], [42.6, 49.5], [44.5, 48.7], [44.3, 46.3], [44.6, 43.7],
        [40.4, 43.4], [37.4, 44.6], [33.0, 44.0], [28.0, 45.0], [18.0, 48.0], [18.0, 60.5]
      ])
    },
    // 3. Slovakia (German Vassal carved from eastern Czechoslovakia)
    {
      target: 'Slovakia',
      onlyOver: ['German Reich'],
      feature: polyFeat([
        [16.85, 48.1], [17.8, 49.0], [19.6, 49.55], [22.55, 49.1],
        [22.2, 48.3], [19.5, 48.1], [17.1, 47.8], [16.85, 48.1]
      ])
    },
    // 4. Independent State of Croatia (Axis Vassal carved from western Yugoslavia)
    {
      target: 'Croatia',
      onlyOver: ['German Reich'],
      feature: polyFeat([
        [14.2, 45.4], [16.5, 46.4], [19.1, 45.2], [19.3, 43.6],
        [17.8, 42.7], [15.0, 44.0], [14.2, 45.4]
      ])
    },
    // 5. Italian Dalmatia & Istria (Adriatic coast held directly by Kingdom of Italy)
    {
      target: 'Kingdom of Italy',
      onlyOver: ['Croatia', 'German Reich'],
      feature: polyFeat([
        [13.4, 45.9], [14.7, 45.6], [15.4, 44.7], [16.3, 43.8], [17.4, 43.0],
        [18.6, 42.45], [18.3, 42.0], [15.0, 43.4], [13.3, 44.8], [13.4, 45.9]
      ])
    },
    // 6. Greater Hungary (Northern Transylvania from Romania, Carpathian Ruthenia & Bačka)
    {
      target: 'Hungary',
      onlyOver: ['Romania', 'German Reich', 'Slovakia', 'Croatia'],
      feature: polyFeat([
        [18.9, 47.9], [22.4, 48.9], [24.6, 48.2], [26.35, 47.25], [26.3, 45.75],
        [25.0, 45.95], [23.3, 46.65], [21.6, 46.7], [20.2, 45.2], [18.75, 45.75], [18.9, 47.9]
      ])
    },
    // 7. Greater Bulgaria (Western Thrace / Eastern Macedonia from Greece & Southern Dobruja from Romania)
    {
      target: 'Bulgaria',
      onlyOver: ['Greece', 'German Reich'],
      feature: polyFeat([
        [22.8, 41.6], [26.25, 41.7], [26.0, 40.65], [23.8, 40.55], [22.8, 41.15], [22.8, 41.6]
      ])
    },
    {
      target: 'Bulgaria',
      onlyOver: ['Romania'],
      feature: polyFeat([
        [26.5, 44.15], [28.7, 43.75], [28.2, 43.15], [26.5, 43.55], [26.5, 44.15]
      ])
    },
    // 8A. Japanese-occupied North China, Lower Yangtze & Wuhan bulge (leaves Zhejiang, Fujian, Jiangxi, Hunan & inland Guangdong free)
    {
      target: 'Empire of Japan',
      exclude: ['Manchukuo', 'Soviet Union', 'Mongolia', 'British Raj', 'Empire of Japan', 'Thailand', 'Bhutan', 'Nepal'],
      feature: polyFeat([
        [109.8, 41.6], [122.8, 42.3], [123.5, 30.2], [121.0, 29.8], [119.5, 30.2],
        [118.2, 30.1], [116.8, 29.4], [115.6, 28.9], [113.8, 29.6], [112.1, 29.6],
        [111.4, 30.8], [113.0, 32.0], [114.2, 33.4], [113.6, 34.7], [111.0, 35.1],
        [110.5, 37.5], [110.2, 39.8], [109.8, 41.6]
      ])
    },
    // 8B. Japanese coastal pockets in South China (Canton/Guangzhou, Shantou/Xiamen & Hainan Island)
    {
      target: 'Empire of Japan',
      exclude: ['Manchukuo', 'Soviet Union', 'Mongolia', 'British Raj', 'Empire of Japan', 'Thailand', 'Bhutan', 'Nepal'],
      feature: polyFeat([
        [112.5, 23.4], [114.6, 23.4], [114.6, 21.8], [112.5, 21.8], [112.5, 23.4]
      ])
    },
    {
      target: 'Empire of Japan',
      exclude: ['Manchukuo', 'Soviet Union', 'Mongolia', 'British Raj', 'Empire of Japan', 'Thailand', 'Bhutan', 'Nepal'],
      feature: polyFeat([
        [116.2, 24.6], [118.5, 24.6], [118.5, 23.0], [116.2, 23.0], [116.2, 24.6]
      ])
    },
    {
      target: 'Empire of Japan',
      exclude: ['Manchukuo', 'Soviet Union', 'Mongolia', 'British Raj', 'Empire of Japan', 'Thailand', 'Bhutan', 'Nepal'],
      feature: polyFeat([
        [108.4, 20.3], [111.4, 20.3], [111.4, 17.9], [108.4, 17.9], [108.4, 20.3]
      ])
    },
    // 8C. Empire of Manchukuo (Japanese Vassal — Manchuria & Jehol; Korea is re-stamped Japanese right after)
    {
      target: 'Manchukuo',
      exclude: ['Soviet Union', 'Mongolia'],
      feature: polyFeat([
        [115.6, 49.9], [119.5, 53.6], [126.8, 53.6], [131.5, 48.8], [135.4, 48.5],
        [133.8, 45.0], [131.2, 42.4], [129.6, 42.9], [128.0, 41.8], [126.1, 41.2],
        [124.3, 39.8], [121.4, 38.6], [119.75, 40.0], [117.6, 40.6], [116.1, 41.8],
        [117.6, 43.8], [119.6, 46.5], [115.6, 47.6], [115.6, 49.9]
      ])
    },
    // 9. Aden Protectorate (UK Vassal carved from South/East Yemen)
    {
      target: 'Aden',
      onlyOver: ['Yemen'],
      feature: polyFeat([
        [43.4, 12.6], [44.8, 13.7], [46.0, 14.5], [47.2, 16.0], [53.2, 19.0],
        [54.2, 16.0], [49.0, 13.5], [44.5, 12.2], [43.4, 12.6]
      ])
    },
    // 10. Japanese-occupied Northern New Guinea & Solomons
    {
      target: 'Empire of Japan',
      onlyOver: ['Australia', 'United Kingdom'],
      feature: polyFeat([
        [140.8, -1.0], [163.0, -1.0], [163.0, -11.5], [149.0, -9.2],
        [146.0, -6.8], [140.8, -5.2], [140.8, -1.0]
      ])
    },
    // 11. East Africa & Malawi border-sliver cleanup (clears any leftover Italian or Malawi dots)
    {
      target: 'United Kingdom',
      onlyOver: ['Kingdom of Italy', 'Malawi'],
      feature: polyFeat([
        [31.0, 18.5], [52.0, 18.5], [52.0, -18.0], [31.0, -18.0], [31.0, 18.5]
      ])
    }
  ];

  // 1861 Canadian Colonies (all 10 historical colonies, applied strictly over Canada)
  const CANADA_1861_TARGETS = [
    'North-Western Territory', "Rupert's Land", 'British Columbia', 'Vancouver Island',
    'Upper Canada', 'Lower Canada', 'New Brunswick', 'Nova Scotia', 'Prince Edward Island', 'Newfoundland'
  ];
  const OVERLAYS_1861_CANADA = [
    // 1. Rupert's Land (Hudson Bay watershed: Manitoba, Saskatchewan, S. Alberta, N. Ontario & N. Quebec)
    {
      target: "Rupert's Land",
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-115.2, 49.0], [-115.8, 52.8], [-112.0, 55.2], [-107.0, 57.5], [-102.0, 61.5],
        [-94.0, 64.5], [-77.5, 63.0], [-65.0, 60.6], [-64.5, 55.0], [-66.5, 51.8],
        [-73.0, 49.5], [-79.2, 48.2], [-85.5, 49.0], [-90.5, 48.5], [-95.2, 49.0], [-115.2, 49.0]
      ])
    },
    // 2. British Columbia (Mainland colony west of the Rocky Mountains)
    {
      target: 'British Columbia',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-139.0, 60.0], [-120.0, 60.0], [-120.0, 54.0], [-114.05, 49.0],
        [-123.5, 49.0], [-131.5, 52.0], [-139.0, 60.0]
      ])
    },
    // 3. Vancouver Island (Separate colony until 1866)
    {
      target: 'Vancouver Island',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-128.8, 51.0], [-125.4, 50.6], [-123.1, 48.9], [-123.1, 48.1],
        [-126.2, 48.6], [-128.8, 50.4], [-128.8, 51.0]
      ])
    },
    // 4. Upper Canada (Southern & Central Ontario)
    {
      target: 'Upper Canada',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-95.2, 49.0], [-90.5, 48.5], [-85.5, 49.0], [-79.2, 48.2],
        [-79.0, 46.3], [-76.0, 45.5], [-74.35, 45.0], [-76.0, 43.4],
        [-83.5, 41.6], [-85.5, 46.5], [-95.2, 49.0]
      ])
    },
    // 5. Lower Canada (Southern Quebec & Gaspé)
    {
      target: 'Lower Canada',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-79.2, 48.2], [-73.0, 49.5], [-66.5, 51.8], [-57.1, 52.0], [-57.1, 50.8],
        [-61.5, 49.0], [-64.0, 48.5], [-66.4, 48.05], [-68.95, 47.4], [-71.0, 45.0],
        [-74.35, 45.0], [-76.0, 45.5], [-79.0, 46.3], [-79.2, 48.2]
      ])
    },
    // 6. New Brunswick
    {
      target: 'New Brunswick',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-69.05, 47.5], [-66.4, 48.05], [-64.4, 47.9], [-63.75, 46.2],
        [-64.25, 45.85], [-67.1, 44.8], [-67.8, 45.8], [-69.05, 47.5]
      ])
    },
    // 7. Nova Scotia (Peninsula & Cape Breton Island)
    {
      target: 'Nova Scotia',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-64.25, 45.85], [-61.4, 46.05], [-60.4, 47.2], [-59.5, 45.8],
        [-63.5, 44.0], [-66.6, 43.3], [-66.3, 45.2], [-64.25, 45.85]
      ])
    },
    // 8. Prince Edward Island
    {
      target: 'Prince Edward Island',
      onlyOver: CANADA_1861_TARGETS,
      feature: polyFeat([
        [-64.55, 47.15], [-61.9, 46.55], [-62.2, 45.92], [-64.55, 46.25], [-64.55, 47.15]
      ])
    },
    // 9. Newfoundland (Separate colony with Labrador)
    {
      target: 'Newfoundland',
      onlyOver: CANADA_1861_TARGETS,
      feature: LABRADOR_NFLD_POLY
    }
  ];

  // 1861 Europe: Prussian East/Silesia, Austrian Empire (with South Tyrol/Venetia/Galicia/Transylvania),
  // Papal States & Balkans (German Confederation states use official deutschlandGeoJSON vector polygons!)
  const OVERLAYS_1861_EUROPE = [
    // 1. Prussian East/West Prussia, Pomerania, Posen & Upper/Lower Silesia (zero Russian coastal or Silesian blips!)
    {
      target: 'Kingdom of Prussia',
      onlyOver: ['Russian Empire'],
      feature: polyFeat([
        [13.4, 55.6], [22.9, 56.2], [23.1, 54.4], [21.3, 53.25],
        [18.8, 53.0], [17.7, 51.95], [18.6, 50.9], [19.35, 50.1], [19.25, 49.65],
        [16.4, 49.75], [14.0, 50.9], [13.4, 55.6]
      ])
    },
    // 2. Austrian Galicia & Bukovina (meets Prussia cleanly in Upper Silesia — zero Russian triangle!)
    {
      target: 'Austrian Empire',
      onlyOver: ['Russian Empire'],
      feature: polyFeat([
        [18.65, 50.35], [20.6, 50.45], [22.9, 50.65], [25.3, 50.25], [26.4, 48.6],
        [25.7, 47.4], [22.5, 47.8], [18.55, 49.35], [18.65, 50.35]
      ])
    },
    // 3. Austrian Transylvania & Banat (sweeps entire Carpathian interior so zero stray green specks survive)
    {
      target: 'Austrian Empire',
      onlyOver: ['United Principalities', 'Principality of Serbia', 'Ottoman Empire', 'Russian Empire'],
      feature: polyFeat([
        [20.1, 47.0], [23.8, 48.2], [26.45, 47.7], [26.55, 45.45],
        [24.3, 45.25], [22.25, 44.7], [20.1, 44.75], [20.1, 47.0]
      ])
    },
    // 4. Ottoman Dobruja (Black Sea strip south of Danube delta)
    {
      target: 'Ottoman Empire',
      onlyOver: ['United Principalities'],
      feature: polyFeat([
        [27.7, 45.3], [29.8, 45.3], [29.2, 43.7], [27.3, 43.9], [27.7, 45.3]
      ])
    },
    // 5. Ottoman Kosovo & Southern Serbia (Serbia in 1861 only extended down to ~43.3°N)
    {
      target: 'Ottoman Empire',
      onlyOver: ['Principality of Serbia', 'Kingdom of Greece'],
      feature: polyFeat([
        [19.5, 43.45], [22.9, 43.45], [22.9, 41.7], [19.5, 41.7], [19.5, 43.45]
      ])
    },
    // 6. Kingdom of Greece (Southern Greece, Peloponnese, Attica & Cyclades — Thessaly/Epirus/Crete stay Ottoman)
    {
      target: 'Kingdom of Greece',
      onlyOver: ['Ottoman Empire'],
      feature: polyFeat([
        [20.5, 39.15], [24.6, 39.15], [26.3, 37.8], [26.0, 36.2],
        [21.0, 36.2], [20.5, 39.15]
      ])
    },
    // 7. Austrian Venetia, South Tyrol, Trentino & Friuli (extends to 47.35°N — zero Italian blip inside Austria!)
    {
      target: 'Austrian Empire',
      onlyOver: ['Kingdom of Italy'],
      feature: polyFeat([
        [10.35, 47.35], [14.25, 47.15], [14.25, 45.35], [12.55, 44.82],
        [10.75, 45.02], [10.45, 45.95], [10.35, 47.35]
      ])
    },
    // 8. Papal States (Rome & Lazio, protected by France until 1870)
    {
      target: 'Papal States',
      onlyOver: ['Kingdom of Italy'],
      feature: polyFeat([
        [11.45, 42.75], [13.2, 42.65], [13.45, 41.3], [11.8, 41.75], [11.45, 42.75]
      ])
    }
  ];

  // Fallback polygons for 1861 German states ONLY if deutschlandGeoJSON CDN is unreachable
  const OVERLAYS_1861_GERMANY_FALLBACK = [
    {
      target: 'Denmark',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[8.1, 55.4], [11.35, 55.4], [11.2, 53.55], [8.55, 53.85], [8.1, 55.4]])
    },
    {
      target: 'Mecklenburg',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[10.7, 54.45], [12.75, 54.45], [12.65, 53.25], [10.6, 53.35], [10.7, 54.45]])
    },
    {
      target: 'Kingdom of Hanover',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[6.7, 53.9], [10.65, 53.7], [11.35, 52.85], [10.65, 51.65], [9.4, 51.6], [8.1, 52.25], [7.2, 52.25], [6.7, 53.9]])
    },
    {
      target: 'Hesse',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[8.15, 51.65], [10.2, 51.55], [10.2, 50.05], [8.9, 49.6], [7.95, 50.0], [8.15, 51.65]])
    },
    {
      target: 'Thuringia',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[10.1, 51.5], [12.2, 51.45], [12.15, 50.3], [10.1, 50.4], [10.1, 51.5]])
    },
    {
      target: 'Kingdom of Baden',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[7.45, 49.6], [8.9, 49.6], [8.65, 48.6], [9.25, 47.65], [7.45, 47.55], [7.45, 49.6]])
    },
    {
      target: 'Kingdom of Württemberg',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[8.65, 49.6], [10.25, 49.55], [10.1, 47.65], [9.25, 47.65], [8.65, 48.6], [8.65, 49.6]])
    },
    {
      target: 'Kingdom of Bavaria',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[9.0, 50.55], [12.15, 50.32], [13.95, 48.75], [13.1, 47.3], [10.05, 47.4], [10.15, 49.55], [9.0, 49.85], [9.0, 50.55]])
    },
    {
      target: 'Kingdom of Saxony',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([[11.9, 51.55], [15.05, 51.52], [14.8, 50.8], [12.15, 50.25], [11.9, 51.55]])
    }
  ];

  // 1861 Europe: Exact Fractured Germany, Austrian Empire, Italy + Papal States, Balkans & Nordic Realms
  const OVERLAYS_1861_EUROPE = [
    // 1. Prussian East/West Prussia, Pomerania, Posen & Silesia (reclaimed from Congress Poland)
    {
      target: 'Kingdom of Prussia',
      onlyOver: ['Russian Empire'],
      feature: polyFeat([
        [13.8, 54.6], [19.4, 54.7], [21.6, 55.9], [22.9, 54.4], [21.3, 53.3],
        [18.8, 53.1], [17.6, 52.0], [18.5, 51.0], [19.1, 50.2], [16.5, 50.0],
        [14.0, 51.0], [13.8, 54.6]
      ])
    },
    // 2. Austrian Galicia & Bukovina (from Southern Poland & Western Ukraine)
    {
      target: 'Austrian Empire',
      onlyOver: ['Russian Empire'],
      feature: polyFeat([
        [18.8, 50.2], [20.6, 50.4], [22.8, 50.6], [25.2, 50.2], [26.3, 48.6],
        [25.6, 47.5], [22.5, 48.0], [18.8, 49.4], [18.8, 50.2]
      ])
    },
    // 3. Austrian Transylvania & Banat (from Northern/Western Romania)
    {
      target: 'Austrian Empire',
      onlyOver: ['United Principalities', 'Principality of Serbia'],
      feature: polyFeat([
        [20.2, 46.8], [23.8, 48.1], [26.1, 47.6], [26.35, 45.65],
        [24.3, 45.45], [22.3, 44.75], [20.2, 44.8], [20.2, 46.8]
      ])
    },
    // 4. Ottoman Dobruja (Black Sea strip south of Danube delta)
    {
      target: 'Ottoman Empire',
      onlyOver: ['United Principalities'],
      feature: polyFeat([
        [27.7, 45.3], [29.8, 45.3], [29.2, 43.7], [27.3, 43.9], [27.7, 45.3]
      ])
    },
    // 5. Ottoman Kosovo & Southern Serbia (Serbia in 1861 only extended down to ~43.3°N)
    {
      target: 'Ottoman Empire',
      onlyOver: ['Principality of Serbia', 'Kingdom of Greece'],
      feature: polyFeat([
        [19.5, 43.45], [22.9, 43.45], [22.9, 41.7], [19.5, 41.7], [19.5, 43.45]
      ])
    },
    // 6. Kingdom of Greece (Southern Greece, Peloponnese, Attica & Cyclades — Thessaly/Epirus/Crete stay Ottoman)
    {
      target: 'Kingdom of Greece',
      onlyOver: ['Ottoman Empire'],
      feature: polyFeat([
        [20.5, 39.15], [24.6, 39.15], [26.3, 37.8], [26.0, 36.2],
        [21.0, 36.2], [20.5, 39.15]
      ])
    },
    // 7. Alsace-Lorraine in the Second French Empire (until 1871)
    {
      target: 'French Empire',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [5.8, 49.55], [7.6, 49.15], [8.25, 48.95], [7.65, 47.45],
        [6.8, 47.45], [5.8, 48.5], [5.8, 49.55]
      ])
    },
    // 8. Schleswig-Holstein in Denmark (until 1864)
    {
      target: 'Denmark',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [8.1, 55.4], [11.35, 55.4], [11.2, 53.55], [8.55, 53.85], [8.1, 55.4]
      ])
    },
    // 9. Mecklenburg (Baltic duchies north of Brandenburg)
    {
      target: 'Mecklenburg',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [10.7, 54.45], [13.85, 54.45], [13.7, 53.25], [10.6, 53.35], [10.7, 54.45]
      ])
    },
    // 10. Kingdom of Hanover (NW Germany — preserves Prussian Rhineland-Westphalia to the SW)
    {
      target: 'Kingdom of Hanover',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [6.7, 53.9], [10.65, 53.7], [11.35, 52.85], [10.65, 51.65],
        [9.4, 51.6], [8.1, 52.25], [7.2, 52.25], [6.7, 53.9]
      ])
    },
    // 11. Hesse (Electorate & Grand Duchy of Hesse — Central-West Germany)
    {
      target: 'Hesse',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [8.15, 51.65], [10.2, 51.55], [10.2, 50.05], [8.9, 49.6],
        [7.95, 50.0], [8.15, 51.65]
      ])
    },
    // 12. Kingdom of Baden (SW Germany along the Rhine)
    {
      target: 'Kingdom of Baden',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [7.45, 49.6], [8.9, 49.6], [8.65, 48.6], [9.25, 47.65],
        [7.45, 47.55], [7.45, 49.6]
      ])
    },
    // 13. Kingdom of Württemberg (between Baden and Bavaria)
    {
      target: 'Kingdom of Württemberg',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [8.65, 49.6], [10.25, 49.55], [10.1, 47.65], [9.25, 47.65],
        [8.65, 48.6], [8.65, 49.6]
      ])
    },
    // 14. Kingdom of Bavaria (SE Germany)
    {
      target: 'Kingdom of Bavaria',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [9.0, 50.55], [12.15, 50.32], [13.95, 48.75], [13.1, 47.3],
        [10.05, 47.4], [10.15, 49.55], [9.0, 49.85], [9.0, 50.55]
      ])
    },
    // 15. Kingdom of Saxony (Eastern Germany)
    {
      target: 'Kingdom of Saxony',
      onlyOver: ['Kingdom of Prussia'],
      feature: polyFeat([
        [11.9, 51.55], [15.05, 51.52], [14.8, 50.8], [12.15, 50.25], [11.9, 51.55]
      ])
    },
    // 16. Austrian Venetia (held by Austrian Empire until 1866)
    {
      target: 'Austrian Empire',
      onlyOver: ['Kingdom of Italy'],
      feature: polyFeat([
        [10.65, 46.75], [13.95, 46.65], [13.95, 45.45], [12.55, 44.82],
        [10.85, 45.0], [10.65, 46.75]
      ])
    },
    // 17. Papal States (Rome & Lazio, protected by France until 1870)
    {
      target: 'Papal States',
      onlyOver: ['Kingdom of Italy'],
      feature: polyFeat([
        [11.45, 42.75], [13.2, 42.65], [13.45, 41.3], [11.8, 41.75], [11.45, 42.75]
      ])
    }
  ];

  // 1861 Global Historical Overlays (Arabia, Central Asia, Taiping China, French Algeria, Boer Republics)
  const OVERLAYS_1861_WORLD = [
    // Ottoman Hejaz (Red Sea coast of Arabia including Mecca & Medina)
    {
      target: 'Ottoman Empire',
      onlyOver: ['Emirate of Nejd', 'Yemen'],
      feature: polyFeat([
        [34.5, 29.5], [38.2, 29.5], [40.8, 24.5], [42.2, 18.5], [43.5, 14.5],
        [40.0, 14.5], [34.5, 27.5], [34.5, 29.5]
      ])
    },
    // Emirate of Jabal Shammar (Northern/Central Arabia — reaches all the way to the Ottoman Jordan/Iraq border)
    {
      target: 'Emirate of Jabal Shammar',
      onlyOver: ['Emirate of Nejd'],
      feature: polyFeat([
        [35.2, 32.8], [45.2, 32.2], [45.0, 26.2], [40.0, 25.8], [36.8, 28.5], [35.2, 32.8]
      ])
    },
    // British Aden Protectorate (Southern & Eastern Yemen — matches full Aden Protectorate coast)
    {
      target: 'Aden',
      onlyOver: ['Yemen'],
      feature: polyFeat([
        [43.4, 12.6], [44.8, 13.7], [46.0, 14.5], [47.2, 16.0], [53.2, 19.0],
        [54.2, 16.0], [49.0, 13.5], [44.5, 12.2], [43.4, 12.6]
      ])
    },
    // Sweep any residual Gulf 'Arabia' pixels into Trucial Oman
    {
      target: 'Trucial Oman',
      onlyOver: ['Arabia'],
      feature: polyFeat([
        [50.0, 27.0], [57.0, 27.0], [57.0, 22.0], [50.0, 22.0], [50.0, 27.0]
      ])
    },
    // Central Asian Khanates (organic curved borders along the Aral Sea, Amu Darya, Syr Darya & Fergana Valley)
    {
      target: 'Khanate of Khiva',
      onlyOver: ['Emirate of Bukhara', 'Russian Empire'],
      feature: polyFeat([
        [53.2, 41.2], [54.2, 42.6], [55.8, 43.8], [58.0, 44.3], [59.8, 44.1],
        [61.2, 43.3], [61.9, 42.0], [61.6, 40.9], [60.6, 40.1], [59.5, 39.2],
        [57.2, 39.6], [54.6, 40.3], [53.2, 41.2]
      ])
    },
    {
      target: 'Emirate of Bukhara',
      onlyOver: ['Khanate of Khiva'],
      feature: polyFeat([
        [61.4, 40.6], [63.5, 39.8], [66.6, 37.2], [63.2, 36.4], [61.8, 37.8], [61.4, 40.6]
      ])
    },
    {
      target: 'Khanate of Kokand',
      onlyOver: ['Emirate of Bukhara', 'Russian Empire'],
      feature: polyFeat([
        [65.8, 42.3], [67.4, 43.3], [69.6, 43.7], [71.8, 43.4], [74.4, 43.3],
        [76.8, 43.2], [79.2, 42.5], [77.5, 40.2], [73.6, 39.5], [71.2, 39.7],
        [69.4, 40.1], [68.4, 40.8], [67.0, 41.4], [65.8, 42.3]
      ])
    },
    // Taiping Heavenly Kingdom (1851–1864 peak around Nanjing & Lower Yangtze)
    {
      target: 'Taiping Heavenly Kingdom',
      onlyOver: ['Qing Dynasty'],
      feature: polyFeat([
        [115.6, 31.9], [120.8, 32.3], [122.2, 29.6], [120.2, 27.4],
        [117.2, 27.6], [115.4, 29.6], [115.6, 31.9]
      ])
    },
    // French Algeria: clip southern Saharan panhandle below the Saharan Atlas into independent Tuareg
    {
      target: 'Tuareg',
      onlyOver: ['French Algeria', 'French Empire'],
      feature: polyFeat([
        [-8.8, 33.4], [-2.0, 33.4], [1.2, 33.1], [4.5, 32.8], [8.8, 33.2],
        [12.0, 33.2], [12.0, 18.0], [-8.8, 18.0], [-8.8, 33.4]
      ])
    },
    // Keep Mediterranean coastal Tell & High Plateaux cleanly under French Algeria
    {
      target: 'French Algeria',
      onlyOver: ['Tuareg', 'French Empire', 'French Algeria'],
      feature: polyFeat([
        [-2.3, 37.3], [8.7, 37.3], [8.6, 33.2], [4.5, 32.8], [1.2, 33.1], [-2.0, 33.4], [-2.3, 37.3]
      ])
    },
    // Boer Republics in Southern Africa (Transvaal & Orange Free State)
    {
      target: 'Transvaal',
      onlyOver: ['Cape Colony', 'British Empire'],
      feature: polyFeat([
        [25.2, -22.2], [31.6, -22.2], [31.5, -27.2], [25.2, -27.0], [25.2, -22.2]
      ])
    },
    {
      target: 'Orange Free State',
      onlyOver: ['Cape Colony', 'British Empire'],
      feature: polyFeat([
        [24.4, -27.0], [29.6, -27.2], [28.6, -30.5], [24.4, -30.0], [24.4, -27.0]
      ])
    }
  ];

  // Fallback 1861 CSA + Alaska polygons ONLY if us-atlas CDN is unreachable
  const FALLBACK_1861_US = [
    {
      target: 'Confederate States',
      onlyOver: ['United States'],
      feature: polyFeat([
        [-106.6, 32.0], [-103.0, 32.0], [-103.0, 36.5], [-100.0, 36.5],
        [-94.6, 36.5], [-89.5, 36.5], [-81.7, 36.6], [-78.2, 39.2],
        [-75.3, 37.9], [-75.0, 34.5], [-79.8, 24.4], [-88.5, 29.0],
        [-97.2, 25.8], [-104.5, 29.5], [-106.6, 32.0]
      ])
    },
    {
      target: 'Russian Empire',
      onlyOver: ['United States'],
      feature: polyFeat([
        [-179.9, 72.0], [-130.0, 72.0], [-130.0, 54.0], [-179.9, 51.0], [-179.9, 72.0]
      ])
    }
  ];

  // ===========================================================================
  // 4. FETCHING, RASTERIZATION & COASTLINE-SNAPPING ENGINE (2880×1440 HD)
  // ===========================================================================
  async function fetchCachedJson(key, urls) {
    if (GEOJSON_CACHE.has(key)) return GEOJSON_CACHE.get(key);
    let lastErr = null;
    for (let i = 0; i < urls.length; i++) {
      try {
        const res = await fetch(urls[i]);
        if (res.ok) {
          const data = await res.json();
          GEOJSON_CACHE.set(key, data);
          return data;
        }
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Failed to fetch ' + key);
  }

  function fetchHistoricalBasemap(filename) {
    return fetchCachedJson(filename, [
      `https://cdn.jsdelivr.net/gh/aourednik/historical-basemaps@master/geojson/${filename}`,
      `https://raw.githubusercontent.com/aourednik/historical-basemaps/master/geojson/${filename}`
    ]);
  }

  async function fetchWorld50mFeatures() {
    const world = await fetchCachedJson('world-50m-topo', [
      'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json',
      'https://unpkg.com/world-atlas@2/countries-50m.json'
    ]);
    if (!world || !world.objects || !world.objects.countries || typeof topojson === 'undefined') {
      return [];
    }
    return topojson.feature(world, world.objects.countries).features || [];
  }

  // Official Natural Resources Canada provincial vector polygons (exact Labrador, Maritimes, BC, ON, QC)
  async function fetchCanadaProvincesGeo() {
    try {
      const geo = await fetchCachedJson('canada-provinces-geo', [
        'https://cdn.jsdelivr.net/gh/nshiab/simple-data-analysis@main/test/geodata/files/CanadianProvincesAndTerritories.json',
        'https://raw.githubusercontent.com/nshiab/simple-data-analysis/main/test/geodata/files/CanadianProvincesAndTerritories.json'
      ]);
      if (geo && Array.isArray(geo.features)) return geo.features;
    } catch (e) {
      console.warn('[Frontlines Scenarios] Canada provincial GeoJSON fallback active:', e);
    }
    return null;
  }

  // Official German federal state (Bundesländer) vector polygons for crisp 1860s German Confederation borders
  async function fetchGermanyStatesGeo() {
    try {
      const geo = await fetchCachedJson('germany-states-geo', [
        'https://cdn.jsdelivr.net/gh/isellsoap/deutschlandGeoJSON@main/2_bundeslaender/4_niedrig.geo.json',
        'https://raw.githubusercontent.com/isellsoap/deutschlandGeoJSON/main/2_bundeslaender/4_niedrig.geo.json'
      ]);
      if (geo && Array.isArray(geo.features)) return geo.features;
    } catch (e) {
      console.warn('[Frontlines Scenarios] Germany states GeoJSON fallback active:', e);
    }
    return null;
  }

  const hiProj = d3.geoEquirectangular()
    .scale(GEO_W / (2 * Math.PI))
    .translate([GEO_W / 2, GEO_H / 2]);

  function collectFeatureRings(feature) {
    const rings = [];
    let current = null;
    const sink = {
      polygonStart() {},
      polygonEnd() {},
      lineStart() { current = []; },
      lineEnd() {
        if (current && current.length >= 3) rings.push(current);
        current = null;
      },
      point(x, y) {
        if (current) current.push([x, y]);
      },
      sphere() {}
    };
    d3.geoStream(feature, hiProj.stream(sink));
    return rings;
  }

  function rasterizeRings2x(rings, idVal, grid, onlyOverSet, excludeSet) {
    if (!rings || rings.length === 0) return;
    let minY = GEO_H;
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
    const endY = Math.min(GEO_H - 1, Math.ceil(maxY));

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
      const row = y * GEO_W;
      for (let k = 0; k + 1 < nodes.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(nodes[k] - 0.5));
        const xEnd = Math.min(GEO_W - 1, Math.floor(nodes[k + 1] - 0.5));
        if (onlyOverSet) {
          for (let x = xStart; x <= xEnd; x++) {
            const idx = row + x;
            if (onlyOverSet.has(grid[idx])) grid[idx] = idVal;
          }
        } else if (excludeSet) {
          for (let x = xStart; x <= xEnd; x++) {
            const idx = row + x;
            const cur = grid[idx];
            if (cur < 254 && !excludeSet.has(cur)) grid[idx] = idVal;
          }
        } else {
          for (let x = xStart; x <= xEnd; x++) {
            grid[row + x] = idVal;
          }
        }
      }
    }
  }

  function resolveNationColor(name, idx, meta) {
    if (meta && meta.colorOverrides && meta.colorOverrides[name]) {
      const hex = meta.colorOverrides[name];
      return { color: hex, rgb: hexToRgb(hex) };
    }
    if (HISTORICAL_COLORS[name]) {
      const hex = HISTORICAL_COLORS[name];
      return { color: hex, rgb: hexToRgb(hex) };
    }
    if (typeof getCountryColor === 'function') {
      return getCountryColor(name, idx + 11);
    }
    return { color: '#38bdf8', rgb: [56, 189, 248] };
  }

  function lookupCapitalInfo(name, meta) {
    if (meta && meta.capitalOverrides && meta.capitalOverrides[name]) {
      const c = meta.capitalOverrides[name];
      return { capital: c[0], coords: [c[1], c[2]] };
    }
    if (HISTORICAL_CAPITALS[name]) {
      const h = HISTORICAL_CAPITALS[name];
      return { capital: h[0], coords: [h[1], h[2]] };
    }
    const lower = name.toLowerCase();
    if (capital2026ByName.has(lower)) {
      return capital2026ByName.get(lower);
    }
    return null;
  }

  function normalizePropStr(val) {
    if (val == null) return '';
    return String(val).replace(/\s+/g, ' ').trim();
  }

  // Maps a GeoJSON feature's NAME & SUBJECTO to a canonical nation name for the active scenario
  function resolveFeatureNationName(props, meta) {
    const rawName = normalizePropStr(props && (props.NAME || props.name));
    const rawSubj = normalizePropStr(props && (props.SUBJECTO || props.subjecto));
    const lowerName = rawName.toLowerCase();
    // Strip trailing colonial parenthetical tags like "(GB)", "(UK)", "(F)", "(IT)", "(B)" for clean matching
    const cleanLowerName = lowerName.replace(/\s*\([^)]*\)\s*$/, '').trim();
    const lowerSubj = rawSubj.toLowerCase();

    if (!rawName && !rawSubj) return null;
    if (
      lowerName.includes('antarctica') ||
      lowerName === 'unclaimed' ||
      lowerName === 'none' ||
      lowerName === 'ice' ||
      lowerName === 'terra nullius'
    ) {
      return null;
    }

    // 1. Direct alias match on NAME (covers Option B Vassals & renamed historical powers first)
    if (lowerName && meta.nameAliases && meta.nameAliases[lowerName]) {
      return meta.nameAliases[lowerName];
    }
    if (cleanLowerName && meta.nameAliases && meta.nameAliases[cleanLowerName]) {
      return meta.nameAliases[cleanLowerName];
    }

    // Check if NAME is already an explicit Option B Vassal or Bloc member
    if (rawName) {
      const isExplicitVassal = (meta.vassals || []).some(
        v => v.vassal.toLowerCase() === lowerName || v.vassal.toLowerCase() === cleanLowerName
      );
      if (isExplicitVassal) {
        return meta.vassals.find(
          v => v.vassal.toLowerCase() === lowerName || v.vassal.toLowerCase() === cleanLowerName
        ).vassal;
      }
      for (const b of (meta.blocs || [])) {
        const hit = b.members.find(m => m.toLowerCase() === lowerName || m.toLowerCase() === cleanLowerName);
        if (hit) return hit;
      }
    }

    // 2. Option B Colonial Merge: if SUBJECTO is a different colonial power and NAME wasn't kept as a Vassal
    if (lowerSubj && lowerSubj !== lowerName) {
      if (meta.colonialMasters && meta.colonialMasters[lowerSubj]) {
        return meta.colonialMasters[lowerSubj];
      }
      if (meta.nameAliases && meta.nameAliases[lowerSubj]) {
        return meta.nameAliases[lowerSubj];
      }
    }

    // 3. Keep clean sovereign name (preferring exact 2026 spelling if known)
    if (rawName) {
      if (lowerName === 'tanzania, united republic of' || lowerName === 'united republic of tanzania') {
        return 'Tanzania';
      }
      if (capital2026ByName.has(lowerName)) {
        return capital2026ByName.get(lowerName).canonicalName;
      }
      return rawName;
    }
    return rawSubj || null;
  }

  // Computes fallback capital position from actual rasterized cells for any auto-discovered polity
  function computeCentroidCap(empId, grid1440) {
    let sumCos = 0, sumSin = 0, sumY = 0, cnt = 0;
    for (let y = 0; y < GRID_H; y++) {
      const row = y * GRID_W;
      for (let x = 0; x < GRID_W; x++) {
        if (grid1440[row + x] === empId) {
          const ang = (x / GRID_W) * Math.PI * 2;
          sumCos += Math.cos(ang);
          sumSin += Math.sin(ang);
          sumY += y;
          cnt++;
        }
      }
    }
    if (cnt === 0) return { x: Math.floor(GRID_W / 2), y: Math.floor(GRID_H / 2) };
    const avgLon = Math.atan2(sumSin, sumCos);
    const avgX = wrapX(Math.round(((avgLon + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * GRID_W));
    const avgY = Math.round(sumY / cnt);
    return snapToEmpireCell(empId, avgX, avgY, grid1440);
  }

  // Builds a complete historical scenario at BOTH 2880×1440 (HD shader) and 1440×720 (simulation)
  async function buildHistoricalScenario(scenarioId, statusCb) {
    if (BUILT_SCENARIOS.has(scenarioId)) return BUILT_SCENARIOS.get(scenarioId);
    const meta = SCENARIO_META[scenarioId];
    if (!meta) throw new Error('Unknown scenario: ' + scenarioId);

    statusCb(`Fetching ${meta.title} vector borders...`);
    const baseGeo = await fetchHistoricalBasemap(meta.geojsonFile);

    let usStatesGeo = null;
    let canadaProvFeats = null;
    let germanyStateFeats = null;
    if (scenarioId === '1942' || scenarioId === '1861') {
      statusCb('Fetching official Canadian provincial vector borders...');
      canadaProvFeats = await fetchCanadaProvincesGeo();
    }
    if (scenarioId === '1861') {
      statusCb('Fetching official 10m US & German Confederation vector borders...');
      try {
        const usTopo = await fetchCachedJson('us-states-10m', [
          'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json',
          'https://unpkg.com/us-atlas@3/states-10m.json'
        ]);
        if (usTopo && usTopo.objects && usTopo.objects.states && typeof topojson !== 'undefined') {
          usStatesGeo = topojson.feature(usTopo, usTopo.objects.states);
        }
      } catch (e) {
        console.warn('[Frontlines Scenarios] us-atlas fallback active:', e);
      }
      germanyStateFeats = await fetchGermanyStatesGeo();
    }
    if (scenarioId === '1861') {
      statusCb('Fetching official 10m US state borders (Union vs. Confederacy)...');
      try {
        const usTopo = await fetchCachedJson('us-states-10m', [
          'https://cdn.jsdelivr.net/npm/us-atlas@3/states-10m.json',
          'https://unpkg.com/us-atlas@3/states-10m.json'
        ]);
        if (usTopo && usTopo.objects && usTopo.objects.states && typeof topojson !== 'undefined') {
          usStatesGeo = topojson.feature(usTopo, usTopo.objects.states);
        }
      } catch (e) {
        console.warn('[Frontlines Scenarios] us-atlas fallback active:', e);
      }
    }

    // Ensure Natural Earth 50m 2880×1440 coastline mask is ready from visuals.js
    statusCb(`Rasterizing ${meta.year} borders at 2880×1440 HD...`);
    let vecLandMask = null;
    if (window.FRONTLINES_VISUALS && typeof window.FRONTLINES_VISUALS.ensureVectorReady === 'function') {
      vecLandMask = await window.FRONTLINES_VISUALS.ensureVectorReady();
    }

    // Dynamic Nation Registry (name -> integer ID 0..252)
    const nameToId = new Map();
    const idToName = [];

    function getOrCreateId(name) {
      if (nameToId.has(name)) return nameToId.get(name);
      if (idToName.length >= MAX_SCENARIO_NATIONS) return -1;
      const id = idToName.length;
      nameToId.set(name, id);
      idToName.push(name);
      return id;
    }

    // Pre-register priority major powers, bloc members & Option B Vassals so they ALWAYS get IDs first
    const priorityNames = new Set();
    if (meta.powerOverrides) Object.keys(meta.powerOverrides).forEach(n => priorityNames.add(n));
    (meta.vassals || []).forEach(v => { priorityNames.add(v.overlord); priorityNames.add(v.vassal); });
    (meta.blocs || []).forEach(b => b.members.forEach(m => priorityNames.add(m)));
    priorityNames.forEach(n => getOrCreateId(n));

    // Step 1: Rasterize base historical GeoJSON at 2880×1440
    const rawVec = new Uint8Array(GEO_SIZE);
    rawVec.fill(255);

    const features = Array.isArray(baseGeo.features) ? baseGeo.features : [];
    const deferredVassals = [];
    const vassalNameSet = new Set((meta.vassals || []).map(v => v.vassal));

    for (let i = 0; i < features.length; i++) {
      const feat = features[i];
      if (!feat || !feat.geometry) continue;
      const resolved = resolveFeatureNationName(feat.properties, meta);
      if (!resolved) continue;
      if (vassalNameSet.has(resolved)) {
        deferredVassals.push({ feat, name: resolved });
        continue;
      }
      const id = getOrCreateId(resolved);
      if (id < 0) continue;
      rasterizeRings2x(collectFeatureRings(feat), id, rawVec, null, null);
    }

    for (let i = 0; i < deferredVassals.length; i++) {
      const item = deferredVassals[i];
      const id = getOrCreateId(item.name);
      if (id < 0) continue;
      rasterizeRings2x(collectFeatureRings(item.feat), id, rawVec, null, null);
    }

    // Step 1B: Stamp exact Natural Earth 50m polygons (cached) in declared order for clean borders
    if (meta.world50mStamps && meta.world50mStamps.length > 0) {
      try {
        const world50mFeats = await fetchWorld50mFeatures();
        const featByIso = new Map();
        const featByName = new Map();
        for (let i = 0; i < world50mFeats.length; i++) {
          const f = world50mFeats[i];
          if (!f || !f.geometry) continue;
          const isoStr = f.id != null ? String(f.id).padStart(3, '0') : '';
          const propName = (f.properties && f.properties.name) ? f.properties.name.toLowerCase() : '';
          if (isoStr) {
            if (!featByIso.has(isoStr)) featByIso.set(isoStr, []);
            featByIso.get(isoStr).push(f);
          }
          if (propName) {
            if (!featByName.has(propName)) featByName.set(propName, []);
            featByName.get(propName).push(f);
          }
        }
        for (let i = 0; i < meta.world50mStamps.length; i++) {
          const st = meta.world50mStamps[i];
          const tId = getOrCreateId(st.target);
          if (tId < 0) continue;
          const stamped = new Set();
          if (st.isos) {
            for (let k = 0; k < st.isos.length; k++) {
              const list = featByIso.get(st.isos[k]) || [];
              for (let m = 0; m < list.length; m++) {
                if (!stamped.has(list[m])) {
                  stamped.add(list[m]);
                  rasterizeRings2x(collectFeatureRings(list[m]), tId, rawVec, null, null);
                }
              }
            }
          }
          if (st.names) {
            for (let k = 0; k < st.names.length; k++) {
              const list = featByName.get(st.names[k].toLowerCase()) || [];
              for (let m = 0; m < list.length; m++) {
                if (!stamped.has(list[m])) {
                  stamped.add(list[m]);
                  rasterizeRings2x(collectFeatureRings(list[m]), tId, rawVec, null, null);
                }
              }
            }
          }
        }
      } catch (e) {
        console.warn('[Frontlines Scenarios] 50m border stamp skipped:', e);
      }
    }

    // Step 2: Apply Era-Specific Vector Overlays at full 2880×1440 resolution
    function applyOverlayList(list) {
      for (let i = 0; i < list.length; i++) {
        const ov = list[i];
        const tId = getOrCreateId(ov.target);
        if (tId < 0) continue;
        if (ov.onlyOver) {
          const onlySet = new Set(ov.onlyOver.map(n => nameToId.get(n)).filter(v => v !== undefined));
          if (onlySet.size > 0) {
            rasterizeRings2x(collectFeatureRings(ov.feature), tId, rawVec, onlySet, null);
          }
        } else if (ov.exclude) {
          const exSet = new Set(ov.exclude.map(n => nameToId.get(n)).filter(v => v !== undefined));
          rasterizeRings2x(collectFeatureRings(ov.feature), tId, rawVec, null, exSet);
        } else {
          rasterizeRings2x(collectFeatureRings(ov.feature), tId, rawVec, null, null);
        }
      }
    }

    if (scenarioId === '1960') {
      applyOverlayList(OVERLAYS_1960);
    } else if (scenarioId === '1942') {
      applyOverlayList(OVERLAYS_1942);

      // Re-stamp Natural Earth 50m Korea (408, 410) as Empire of Japan so Manchukuo's Yalu/Tumen border is razor-sharp
      try {
        const world50mFeats = await fetchWorld50mFeatures();
        const jpId = getOrCreateId('Empire of Japan');
        if (jpId >= 0) {
          for (let i = 0; i < world50mFeats.length; i++) {
            const f = world50mFeats[i];
            const iso = f && f.id != null ? String(f.id).padStart(3, '0') : '';
            if (iso === '408' || iso === '410') {
              rasterizeRings2x(collectFeatureRings(f), jpId, rawVec, null, null);
            }
          }
        }
      } catch (e) { /* ignore */ }

      // Exact official Natural Resources Canada border for Newfoundland & Labrador (1942 UK Vassal)
      const nfldId = getOrCreateId('Newfoundland & Labrador');
      const canSet = new Set(['Dominion of Canada', 'United Kingdom'].map(n => nameToId.get(n)).filter(v => v !== undefined));
      let stampedNfld = false;
      if (canadaProvFeats && nfldId >= 0 && canSet.size > 0) {
        for (let i = 0; i < canadaProvFeats.length; i++) {
          const pf = canadaProvFeats[i];
          const pName = normalizePropStr(pf && pf.properties && (pf.properties.nameEnglish || pf.properties.PRENAME || pf.properties.name)).toLowerCase();
          if (pName.includes('newfoundland')) {
            rasterizeRings2x(collectFeatureRings(normalizeGeoFeatureWinding(pf)), nfldId, rawVec, canSet, null);
            stampedNfld = true;
            break;
          }
        }
      }
      if (!stampedNfld && nfldId >= 0 && canSet.size > 0) {
        rasterizeRings2x(collectFeatureRings(LABRADOR_NFLD_POLY), nfldId, rawVec, canSet, null);
      }
    } else if (scenarioId === '1861') {
      // A. Official 10m US States: Exact 11-state Confederacy + Union + Russian Alaska + Kingdom of Hawaii
      const usId = getOrCreateId('United States');
      const csaId = getOrCreateId('Confederate States');
      const rusId = getOrCreateId('Russian Empire');
      const hawId = getOrCreateId('Kingdom of Hawaii');

      if (usStatesGeo && Array.isArray(usStatesGeo.features) && usId >= 0 && csaId >= 0) {
        for (let i = 0; i < usStatesGeo.features.length; i++) {
          const sf = usStatesGeo.features[i];
          if (!sf || !sf.geometry) continue;
          const fips = String(sf.id).padStart(2, '0');
          if (parseInt(fips, 10) > 56) continue; // Skip non-state overseas territories
          let tId = usId;
          if (fips === '02' && rusId >= 0) tId = rusId; // Russian Alaska (until 1867)
          else if (fips === '15' && hawId >= 0) tId = hawId; // Kingdom of Hawaii (until 1898)
          else if (CSA_FIPS_1861.has(fips)) tId = csaId;
          rasterizeRings2x(collectFeatureRings(normalizeGeoFeatureWinding(sf)), tId, rawVec, null, null);
        }
      } else {
        applyOverlayList(FALLBACK_1861_US);
      }

      // B. 1861 Canadian Colonies (Official Natural Resources Canada polygons -> zero border gore!)
      if (canadaProvFeats && canadaProvFeats.length > 0) {
        const canIds = new Set(CANADA_1861_TARGETS.map(n => nameToId.get(n)).filter(v => v !== undefined));
        const provTargetMap = {
          'newfoundland and labrador': 'Newfoundland',
          'nova scotia': 'Nova Scotia',
          'new brunswick': 'New Brunswick',
          'prince edward island': 'Prince Edward Island',
          'british columbia': 'British Columbia',
          'ontario': 'Upper Canada',
          'quebec': 'Lower Canada',
          'manitoba': "Rupert's Land",
          'saskatchewan': "Rupert's Land",
          'alberta': "Rupert's Land",
          'yukon': 'North-Western Territory',
          'northwest territories': 'North-Western Territory',
          'nunavut': 'North-Western Territory'
        };
        for (let i = 0; i < canadaProvFeats.length; i++) {
          const pf = canadaProvFeats[i];
          const pName = normalizePropStr(pf && pf.properties && (pf.properties.nameEnglish || pf.properties.PRENAME || pf.properties.name)).toLowerCase();
          const targetName = provTargetMap[pName];
          if (!targetName) continue;
          const tId = getOrCreateId(targetName);
          if (tId >= 0 && canIds.size > 0) {
            rasterizeRings2x(collectFeatureRings(normalizeGeoFeatureWinding(pf)), tId, rawVec, canIds, null);
          }
        }
        // Apply historical 1861 watershed splits + sweep Great Lakes / St. Lawrence NRC-to-50m shoreline rim
        applyOverlayList([
          // Sweep Canadian Great Lakes bed from North-Western Territory into Upper Canada
          {
            target: 'Upper Canada',
            onlyOver: ['North-Western Territory', "Rupert's Land"],
            feature: polyFeat([
              [-95.5, 49.0], [-74.3, 45.3], [-74.3, 41.4], [-84.0, 41.4], [-95.5, 46.8], [-95.5, 49.0]
            ])
          },
          // Sweep St. Lawrence corridor rim from North-Western Territory into Lower Canada
          {
            target: 'Lower Canada',
            onlyOver: ['North-Western Territory'],
            feature: polyFeat([
              [-76.0, 46.5], [-61.0, 51.0], [-61.0, 47.0], [-74.5, 44.8], [-76.0, 46.5]
            ])
          },
          // Northern Ontario (Hudson Bay watershed) -> Rupert's Land
          {
            target: "Rupert's Land",
            onlyOver: ['Upper Canada'],
            feature: polyFeat([
              [-96.0, 58.0], [-78.0, 58.0], [-78.0, 48.2], [-80.2, 48.1], [-83.0, 48.5],
              [-85.5, 49.0], [-88.2, 49.3], [-90.8, 49.0], [-93.5, 49.4], [-96.0, 49.6], [-96.0, 58.0]
            ])
          },
          // Northern Quebec (Ungava / James Bay watershed) -> Rupert's Land
          {
            target: "Rupert's Land",
            onlyOver: ['Lower Canada'],
            feature: polyFeat([
              [-80.0, 63.5], [-63.0, 63.5], [-63.0, 51.6], [-66.5, 51.4],
              [-70.2, 50.2], [-73.5, 49.1], [-76.8, 48.5], [-80.0, 48.2], [-80.0, 63.5]
            ])
          },
          // Northwestern Alberta (Peace/Athabasca basin) -> North-Western Territory
          {
            target: 'North-Western Territory',
            onlyOver: ["Rupert's Land"],
            feature: polyFeat([
              [-121.0, 60.5], [-109.5, 60.5], [-109.5, 56.8], [-112.5, 55.2],
              [-116.0, 54.4], [-119.5, 53.6], [-121.0, 53.6], [-121.0, 60.5]
            ])
          },
          // Vancouver Island (Separate British colony until 1866)
          {
            target: 'Vancouver Island',
            onlyOver: ['British Columbia'],
            feature: polyFeat([
              [-128.8, 51.0], [-125.4, 50.6], [-123.1, 48.9], [-123.1, 48.1],
              [-126.2, 48.6], [-128.8, 50.4], [-128.8, 51.0]
            ])
          }
        ]);
      } else {
        applyOverlayList(OVERLAYS_1861_CANADA);
      }

      // C. 1860s German Confederation — Official Vector Bundesländer Polygons (crisp real river/state borders!)
      if (germanyStateFeats && germanyStateFeats.length > 0) {
        const prussiaId = nameToId.get('Kingdom of Prussia');
        const gerOnly = prussiaId !== undefined ? new Set([prussiaId]) : null;
        const gerStateMap = {
          'bayern': 'Kingdom of Bavaria',
          'bavaria': 'Kingdom of Bavaria',
          'sachsen': 'Kingdom of Saxony',
          'saxony': 'Kingdom of Saxony',
          'niedersachsen': 'Kingdom of Hanover',
          'lower saxony': 'Kingdom of Hanover',
          'bremen': 'Kingdom of Hanover',
          'hessen': 'Hesse',
          'hesse': 'Hesse',
          'thüringen': 'Thuringia',
          'thuringia': 'Thuringia',
          'mecklenburg-vorpommern': 'Mecklenburg',
          'schleswig-holstein': 'Denmark',
          'hamburg': 'Denmark',
          'baden-württemberg': 'Kingdom of Württemberg',
          'baden-wuerttemberg': 'Kingdom of Württemberg'
        };
        for (let i = 0; i < germanyStateFeats.length; i++) {
          const gf = germanyStateFeats[i];
          const gName = normalizePropStr(
            gf && gf.properties && (gf.properties.name || gf.properties.NAME_1 || gf.properties.GEN)
          ).toLowerCase();
          const targetName = gerStateMap[gName];
          if (!targetName) continue;
          const tId = getOrCreateId(targetName);
          if (tId >= 0) {
            rasterizeRings2x(collectFeatureRings(normalizeGeoFeatureWinding(gf)), tId, rawVec, gerOnly, null);
          }
        }
        // Refine 1861 historical borders inside Mecklenburg-Vorpommern & Baden-Württemberg
        applyOverlayList([
          // Western Pomerania (Vorpommern east of 12.65°E, incl. Rügen) belongs to Kingdom of Prussia
          {
            target: 'Kingdom of Prussia',
            onlyOver: ['Mecklenburg'],
            feature: polyFeat([
              [12.55, 54.8], [14.6, 54.8], [14.6, 53.1], [12.95, 53.35], [12.55, 54.1], [12.55, 54.8]
            ])
          },
          // Carve Grand Duchy of Baden cleanly out of western Baden-Württemberg along the Black Forest / Neckar crest
          {
            target: 'Kingdom of Baden',
            onlyOver: ['Kingdom of Württemberg'],
            feature: polyFeat([
              [7.2, 49.9], [9.82, 49.82], [9.45, 49.42], [9.18, 49.18], [8.85, 48.94],
              [8.56, 48.68], [8.38, 48.35], [8.48, 48.02], [8.92, 47.76], [9.42, 47.60],
              [9.42, 47.35], [7.2, 47.35], [7.2, 49.9]
            ])
          },
          // Bavarian Palatinate (Pfalz on the west bank of the Rhine south of 49.75°N) -> Kingdom of Bavaria
          {
            target: 'Kingdom of Bavaria',
            onlyOver: ['Kingdom of Prussia'],
            feature: polyFeat([
              [7.12, 49.68], [8.48, 49.72], [8.50, 48.92], [7.35, 48.95], [7.12, 49.25], [7.12, 49.68]
            ])
          }
        ]);
      } else {
        applyOverlayList(OVERLAYS_1861_GERMANY_FALLBACK);
      }

      // D. Remaining 1861 Europe (Prussia East/Silesia, Austria Galicia/Transylvania/Venetia+South Tyrol, Papal States, Balkans) & World
      applyOverlayList(OVERLAYS_1861_EUROPE);
      applyOverlayList(OVERLAYS_1861_WORLD);
    }

    // Step 3: Downsample to 1440×720 simulation grid clipped strictly to real Natural Earth 50m landmasses
    statusCb(`Snapping ${meta.year} coastlines to 50m Earth mesh...`);
    const simGrid = new Uint16Array(GRID_SIZE);
    simGrid.fill(WATER_ID);

    for (let y = 0; y < GRID_H; y++) {
      const sRow = y * GRID_W;
      const gRow0 = (y * 2) * GEO_W;
      const gRow1 = gRow0 + GEO_W;
      for (let x = 0; x < GRID_W; x++) {
        const sIdx = sRow + x;
        const lm = landMask1440[sIdx];
        if (lm === 0) continue;
        if (lm === 2) {
          simGrid[sIdx] = ICE_ID;
          continue;
        }
        const gx = x * 2;
        const a = rawVec[gRow0 + gx];
        const b = rawVec[gRow0 + gx + 1];
        const c = rawVec[gRow1 + gx];
        const d = rawVec[gRow1 + gx + 1];
        let pick = 255;
        if (a < 254) pick = a;
        else if (b < 254) pick = b;
        else if (c < 254) pick = c;
        else if (d < 254) pick = d;
        if (pick < 254) simGrid[sIdx] = pick;
      }
    }

    // Step 4: Fast multi-source BFS on 1440×720 so EVERY 50m coastline fringe & small island gets a real owner
    const bfsQueue = new Int32Array(GRID_SIZE);
    const bfsDist = new Int16Array(GRID_SIZE);
    bfsDist.fill(-1);
    let qHead = 0, qTail = 0;

    for (let i = 0; i < GRID_SIZE; i++) {
      if (landMask1440[i] === 1 && simGrid[i] < ICE_ID) {
        bfsDist[i] = 0;
        bfsQueue[qTail++] = i;
      }
    }

    // Propagate across land & water up to 48px to fill coastal fringes + nearby islands seamlessly
    const MAX_SNAP_STEPS = 48;
    const ownerProp = new Uint16Array(GRID_SIZE);
    ownerProp.set(simGrid);

    while (qHead < qTail) {
      const curr = bfsQueue[qHead++];
      const d = bfsDist[curr];
      if (d >= MAX_SNAP_STEPS) continue;
      const val = ownerProp[curr];
      const cx = curr % GRID_W;
      const cy = (curr - cx) / GRID_W;
      const row = cy * GRID_W;

      const nbs = [
        row + wrapX(cx - 1),
        row + wrapX(cx + 1),
        cy > 0 ? curr - GRID_W : -1,
        cy < GRID_H - 1 ? curr + GRID_W : -1
      ];
      for (let k = 0; k < 4; k++) {
        const nIdx = nbs[k];
        if (nIdx < 0 || bfsDist[nIdx] !== -1 || landMask1440[nIdx] === 2) continue;
        bfsDist[nIdx] = d + 1;
        ownerProp[nIdx] = val;
        if (landMask1440[nIdx] === 1 && simGrid[nIdx] === WATER_ID) {
          simGrid[nIdx] = val;
        }
        bfsQueue[qTail++] = nIdx;
      }
    }

    // Final safety sweep for any ultra-remote mid-Pacific atoll beyond 48px
    const fallbackOwner = nameToId.get('United Kingdom') ?? nameToId.get('British Empire') ?? 0;
    for (let i = 0; i < GRID_SIZE; i++) {
      if (landMask1440[i] === 1 && simGrid[i] === WATER_ID) {
        simGrid[i] = fallbackOwner;
      }
    }

    // Step 5: Compact nation IDs so only nations with >0 live cells exist (clean sequential 0..N-1 IDs)
    const cellCounts = new Int32Array(idToName.length);
    for (let i = 0; i < GRID_SIZE; i++) {
      const v = simGrid[i];
      if (v < idToName.length) cellCounts[v]++;
    }

    // Absorb tiny (<10 cell) border-mismatch slivers from historical GeoJSON overlaps into adjacent nations
    const keepSmallNames = new Set([
      'Luxembourg', 'Malta', 'Cyprus', 'Bahrain', 'Qatar', 'Kuwait', 'Bhutan', 'Montenegro',
      'Lebanon', 'Mandatory Palestine', 'Aden', 'Gambia', 'Djibouti', 'Brunei', 'Singapore',
      'Prince Edward Island', 'Vancouver Island', 'Kingdom of Hawaii', 'Papal States',
      'Trucial States', 'Trucial Oman', 'Andorra', 'Monaco', 'San Marino', 'Liechtenstein', 'Vatican City'
    ]);
    const sliverIds = new Set();
    for (let oldId = 0; oldId < idToName.length; oldId++) {
      if (cellCounts[oldId] > 0 && cellCounts[oldId] < 10 && !keepSmallNames.has(idToName[oldId])) {
        sliverIds.add(oldId);
      }
    }
    if (sliverIds.size > 0) {
      for (let pass = 0; pass < 4; pass++) {
        let changed = 0;
        for (let y = 0; y < GRID_H; y++) {
          const row = y * GRID_W;
          for (let x = 0; x < GRID_W; x++) {
            const idx = row + x;
            const v = simGrid[idx];
            if (!sliverIds.has(v)) continue;
            const nbs = [
              simGrid[row + wrapX(x - 1)],
              simGrid[row + wrapX(x + 1)],
              y > 0 ? simGrid[idx - GRID_W] : WATER_ID,
              y < GRID_H - 1 ? simGrid[idx + GRID_W] : WATER_ID
            ];
            for (let k = 0; k < 4; k++) {
              const nv = nbs[k];
              if (nv < idToName.length && !sliverIds.has(nv)) {
                simGrid[idx] = nv;
                changed++;
                break;
              }
            }
          }
        }
        if (changed === 0) break;
      }
      // Recount after sliver absorption & mirror removal onto rawVec so 2880×1440 HD stays clean too
      cellCounts.fill(0);
      for (let i = 0; i < GRID_SIZE; i++) {
        const v = simGrid[i];
        if (v < idToName.length) cellCounts[v]++;
      }
      for (let i = 0; i < GEO_SIZE; i++) {
        if (sliverIds.has(rawVec[i])) rawVec[i] = 255;
      }
    }

    const oldToNew = new Int16Array(idToName.length);
    oldToNew.fill(-1);
    const finalDefs = [];

    for (let oldId = 0; oldId < idToName.length; oldId++) {
      if (cellCounts[oldId] <= 0) continue;
      const newId = finalDefs.length;
      oldToNew[oldId] = newId;

      const name = idToName[oldId];
      const col = resolveNationColor(name, newId, meta);
      const capInfo = lookupCapitalInfo(name, meta);
      finalDefs.push({
        iso: String(900 + newId),
        name,
        capital: capInfo ? capInfo.capital : name,
        coords: capInfo ? capInfo.coords : null,
        altNames: null,
        microstateRadius: 0,
        rgb: col.rgb,
        color: col.color,
        _projCap: null
      });
    }

    // Remap simGrid to compact sequential IDs
    for (let i = 0; i < GRID_SIZE; i++) {
      const v = simGrid[i];
      if (v < oldToNew.length) {
        simGrid[i] = oldToNew[v] >= 0 ? oldToNew[v] : WATER_ID;
      }
    }

    // Resolve exact capital coordinates snapped onto each nation's real territory
    for (let i = 0; i < finalDefs.length; i++) {
      const def = finalDefs[i];
      if (def.coords) {
        const gPt = lonLatToGrid(def.coords[0], def.coords[1]);
        def._projCap = snapToEmpireCell(i, gPt.x, gPt.y, simGrid);
      } else {
        def._projCap = computeCentroidCap(i, simGrid);
        const lon = (def._projCap.x / GRID_W) * 360 - 180;
        const lat = 90 - (def._projCap.y / GRID_H) * 180;
        def.coords = [lon, lat];
      }
    }

    // Step 6: Build final 2880×1440 HD vector owner grid clipped cleanly to 50m coastlines
    const finalVec = new Uint8Array(GEO_SIZE);
    finalVec.fill(255);

    for (let gy = 0; gy < GEO_H; gy++) {
      const gRow = gy * GEO_W;
      const sRow = (gy >> 1) * GRID_W;
      for (let gx = 0; gx < GEO_W; gx++) {
        const gIdx = gRow + gx;
        const sIdx = sRow + (gx >> 1);
        const lm1440 = landMask1440[sIdx];
        if (lm1440 === 2) {
          finalVec[gIdx] = 254; // Antarctica ice
          continue;
        }
        const isHiLand = vecLandMask ? (vecLandMask[gIdx] >= 64) : (lm1440 === 1);
        if (!isHiLand) {
          finalVec[gIdx] = 255;
          continue;
        }

        const rawId = rawVec[gIdx];
        if (rawId < oldToNew.length && oldToNew[rawId] >= 0) {
          finalVec[gIdx] = oldToNew[rawId];
        } else {
          // Coastal fringe pixel: pull cleanly from our snapped 1440×720 owner
          const snapped = simGrid[sIdx];
          finalVec[gIdx] = snapped < 254 ? snapped : 255;
        }
      }
    }

    // Build era power map (using overrides + 2026 baseline scaled smoothly for minor nations)
    const powerMap = {};
    for (let i = 0; i < finalDefs.length; i++) {
      const n = finalDefs[i].name;
      if (meta.powerOverrides && meta.powerOverrides[n] != null) {
        powerMap[n] = meta.powerOverrides[n];
      } else if (snapshot2026 && snapshot2026.powerWeights[n] != null) {
        const factor = scenarioId === '1861' ? 0.55 : (scenarioId === '1942' ? 0.72 : 0.82);
        powerMap[n] = Math.max(14, Math.round(snapshot2026.powerWeights[n] * factor));
      } else {
        const c = cellCounts[oldToNew.indexOf(i)] || 60;
        powerMap[n] = Math.max(16, Math.min(140, Math.round(16 + Math.sqrt(c) * 1.4)));
      }
    }

    const built = {
      id: scenarioId,
      meta,
      defs: finalDefs,
      blocs: meta.blocs || [],
      vassals: meta.vassals || [],
      powerWeights: powerMap,
      simGrid,
      vecOwner: finalVec
    };
    BUILT_SCENARIOS.set(scenarioId, built);
    return built;
  }

  // ===========================================================================
  // 5. SNAPSHOT 2026 BASELINE & APPLY ANY SCENARIO TO LIVE GAME ENGINE
  // ===========================================================================
  function capture2026Snapshot() {
    if (snapshot2026) return;

    COUNTRY_DEFS.forEach(def => {
      if (def.name && def.name.toLowerCase().includes('tanzania')) {
        def.name = 'Tanzania';
      }
      const info = { canonicalName: def.name, capital: def.capital, coords: def.coords };
      capital2026ByName.set(def.name.toLowerCase(), info);
      if (def.altNames) {
        def.altNames.forEach(an => capital2026ByName.set(an.toLowerCase(), info));
      }
    });

    landMask1440 = new Uint8Array(GRID_SIZE);
    for (let i = 0; i < GRID_SIZE; i++) {
      const v = state.baseOwnerGrid[i];
      if (v === ICE_ID) landMask1440[i] = 2;
      else if (v !== WATER_ID) landMask1440[i] = 1;
    }

    snapshot2026 = {
      id: '2026',
      meta: SCENARIO_META['2026'],
      defs: COUNTRY_DEFS.map(d => Object.assign({}, d)),
      blocs: ALLIANCE_BLOCS_2026.map(b => Object.assign({}, b, { members: b.members.slice() })),
      vassals: [],
      powerWeights: Object.assign({}, POWER_WEIGHT_2026),
      simGrid: new Uint16Array(state.baseOwnerGrid)
    };
    BUILT_SCENARIOS.set('2026', snapshot2026);
  }

  function applyScenarioDataToGlobals(scen) {
    COUNTRY_DEFS.length = 0;
    for (let i = 0; i < scen.defs.length; i++) {
      COUNTRY_DEFS.push(scen.defs[i]);
    }

    ALLIANCE_BLOCS_2026.length = 0;
    for (let i = 0; i < scen.blocs.length; i++) {
      ALLIANCE_BLOCS_2026.push(scen.blocs[i]);
    }

    for (const k of Object.keys(POWER_WEIGHT_2026)) delete POWER_WEIGHT_2026[k];
    for (const [k, v] of Object.entries(scen.powerWeights)) {
      POWER_WEIGHT_2026[k] = v;
    }

    state.baseOwnerGrid.set(scen.simGrid);
    currentScenarioId = scen.id;
  }

  // Initializes Option B Vassals cleanly after initNewCampaign() without noisy sound/log spam
  function applyScenarioVassals() {
    if (state.diplomacyMode !== 'alliances') return;
    const scen = BUILT_SCENARIOS.get(currentScenarioId);
    if (!scen || !scen.vassals || scen.vassals.length === 0) return;

    const byName = new Map();
    for (let i = 0; i < state.empires.length; i++) {
      const e = state.empires[i];
      if (e && e.alive) byName.set(e.name, e);
    }

    const overlordGroups = new Map();
    for (let i = 0; i < scen.vassals.length; i++) {
      const rel = scen.vassals[i];
      const vEmp = byName.get(rel.vassal);
      const ovEmp = byName.get(rel.overlord);
      if (!vEmp || !ovEmp || vEmp.id === ovEmp.id) continue;

      vEmp.overlordId = ovEmp.id;
      if (ovEmp.blocId >= 0) vEmp.blocId = ovEmp.blocId;
      state.alliances.add(pairKey(ovEmp.id, vEmp.id));

      if (!overlordGroups.has(ovEmp.id)) overlordGroups.set(ovEmp.id, [ovEmp.id]);
      overlordGroups.get(ovEmp.id).push(vEmp.id);
    }

    for (const group of overlordGroups.values()) {
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          state.alliances.add(pairKey(group[i], group[j]));
        }
      }
    }

    for (const emp of state.empires) {
      if (!emp.alive || emp.overlordId < 0) continue;
      const ov = state.empires[emp.overlordId];
      if (!ov || !ov.alive) continue;
      const ovAllies = getAlliesOf(ov.id);
      for (let k = 0; k < ovAllies.length; k++) {
        if (ovAllies[k].id !== emp.id) {
          state.alliances.add(pairKey(emp.id, ovAllies[k].id));
        }
      }
    }
  }

  function updateScenarioBannerUI() {
    const meta = SCENARIO_META[currentScenarioId] || SCENARIO_META['2026'];
    const aliveCount = state.empires.filter(e => e.alive).length || COUNTRY_DEFS.length;

    const h2 = document.querySelector('#selectBanner h2');
    if (h2) {
      h2.textContent = `${meta.title} — Select Any Nation (${aliveCount} Countries)`;
    }

    const brandSub = document.getElementById('brandSub');
    if (brandSub) {
      brandSub.textContent = state.diplomacyMode === 'alliances' ? meta.subtitleBlocs : meta.subtitleFfa;
    }

    const bannerAlliancesBtn = document.querySelector('#selectBanner [data-diplo-mode="alliances"]');
    if (bannerAlliancesBtn) {
      bannerAlliancesBtn.textContent = meta.blocsBtnLabel;
    }

    document.querySelectorAll('[data-scenario-id]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.scenarioId === currentScenarioId);
    });
  }

  async function switchScenario(scenarioId, options = {}) {
    if (isSwitchingScenario || !SCENARIO_META[scenarioId]) return false;
    capture2026Snapshot();

    if (scenarioId === currentScenarioId && !options.force) {
      updateScenarioBannerUI();
      return true;
    }

    isSwitchingScenario = true;
    const loadingEl = document.getElementById('loadingOverlay');
    const titleEl = document.getElementById('loadingTitle');
    const statusEl = document.getElementById('loadingStatus');
    const meta = SCENARIO_META[scenarioId];

    const needsOverlay = !BUILT_SCENARIOS.has(scenarioId);
    if (needsOverlay && loadingEl) {
      if (titleEl) titleEl.textContent = `LOADING ${meta.title.toUpperCase()}`;
      if (statusEl) {
        statusEl.style.color = '#8a9bb8';
        statusEl.textContent = 'Preparing historical borders...';
      }
      loadingEl.style.display = 'flex';
    }

    try {
      const scen = scenarioId === '2026'
        ? snapshot2026
        : await buildHistoricalScenario(scenarioId, msg => {
            if (statusEl) statusEl.textContent = msg;
          });

      applyScenarioDataToGlobals(scen);

      if (!options.preserveDiploMode && meta.defaultDiplo) {
        state.diplomacyMode = meta.defaultDiplo;
        document.querySelectorAll('[data-diplo-mode]').forEach(b => {
          b.classList.toggle('active', b.dataset.diploMode === state.diplomacyMode);
        });
      }

      if (window.FRONTLINES_VISUALS) {
        if (scenarioId === '2026') {
          window.FRONTLINES_VISUALS.restore2026VectorOwner();
        } else if (scen.vecOwner) {
          window.FRONTLINES_VISUALS.setScenarioVectorOwner(scen.vecOwner);
        }
      }

      if (!options.skipInitCampaign) {
        window.initNewCampaign();
        if (meta.cam) {
          const w = state.viewW || window.innerWidth;
          const h = state.viewH || window.innerHeight;
          const dist = h > w ? Math.min(50.0, getMaxCamDist() * 0.74) : 23.5;
          state.flyTarget = { lon: meta.cam.lon, lat: meta.cam.lat, dist };
        }
        if (typeof showToast === 'function' && !options.silent) {
          showToast(`Loaded ${meta.title} (${scen.defs.length} nations • 2880×1440 HD)`);
        }
      }

      return true;
    } catch (err) {
      console.error('[Frontlines Scenarios] Switch failed:', err);
      if (typeof showToast === 'function') {
        showToast(`Failed to load ${meta.title}: ${err.message}`);
      }
      return false;
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
      isSwitchingScenario = false;
    }
  }

  // ===========================================================================
  // 6. WRAP CAMPAIGN LIFECYCLE & ERA-AWARE SAVE/RESUME HOOKS
  // ===========================================================================
  window.initNewCampaign = function scenarioInitNewCampaign() {
    if (!snapshot2026 && state.baseOwnerGrid) {
      capture2026Snapshot();
    }
    if (origInitNewCampaign) origInitNewCampaign();

    applyScenarioVassals();
    updateScenarioBannerUI();

    if (window.FRONTLINES_VISUALS) {
      const scen = BUILT_SCENARIOS.get(currentScenarioId);
      if (currentScenarioId === '2026') {
        window.FRONTLINES_VISUALS.restore2026VectorOwner();
      } else if (scen && scen.vecOwner) {
        window.FRONTLINES_VISUALS.setScenarioVectorOwner(scen.vecOwner);
      }
    }

    state.mapDirty = true;
    if (typeof updateHUD === 'function') updateHUD();
  };

  window.saveCampaign = function scenarioSaveCampaign(silent) {
    const ok = origSaveCampaign ? origSaveCampaign(silent) : false;
    if (ok) {
      try {
        const raw = localStorage.getItem(SAVE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          parsed.scenarioId = currentScenarioId;
          localStorage.setItem(SAVE_KEY, JSON.stringify(parsed));
        }
      } catch (e) { /* ignore storage quota errors */ }
    }
    return ok;
  };

  window.refreshResumeBanner = function scenarioRefreshResumeBanner() {
    if (origRefreshResumeBanner) origRefreshResumeBanner();
    try {
      const saved = typeof getSavedCampaignMeta === 'function' ? getSavedCampaignMeta() : null;
      const btn = document.getElementById('btnResumeSave');
      if (saved && btn && state.phase === 'selecting') {
        const era = saved.scenarioId || '2026';
        if (!btn.textContent.includes(`[${era}]`)) {
          btn.textContent = btn.textContent.replace('▶ Resume ', `▶ Resume [${era}] `);
        }
      }
    } catch (e) { /* ignore */ }
  };

  window.loadSavedCampaign = async function scenarioLoadSavedCampaign() {
    const saved = typeof getSavedCampaignMeta === 'function' ? getSavedCampaignMeta() : null;
    if (!saved) {
      if (typeof showToast === 'function') showToast('No saved campaign found.');
      return false;
    }
    const targetEra = saved.scenarioId || '2026';
    if (targetEra !== currentScenarioId && SCENARIO_META[targetEra]) {
      const switched = await switchScenario(targetEra, {
        skipInitCampaign: true,
        preserveDiploMode: true,
        silent: true
      });
      if (!switched) return false;
      if (origInitNewCampaign) origInitNewCampaign();
    }
    const loaded = origLoadSavedCampaign ? origLoadSavedCampaign() : false;
    if (loaded) {
      updateScenarioBannerUI();
      if (window.FRONTLINES_VISUALS) {
        const scen = BUILT_SCENARIOS.get(currentScenarioId);
        if (currentScenarioId === '2026') {
          window.FRONTLINES_VISUALS.restore2026VectorOwner();
        } else if (scen && scen.vecOwner) {
          window.FRONTLINES_VISUALS.setScenarioVectorOwner(scen.vecOwner);
        }
      }
      state.mapDirty = true;
    }
    return loaded;
  };

  // Rebind direct-reference listeners on #btnResumeSave & #endNewCampaignBtn so they always invoke our wrappers
  function rebindStaticButtons() {
    const resumeBtn = document.getElementById('btnResumeSave');
    if (resumeBtn && resumeBtn.parentNode) {
      const clone = resumeBtn.cloneNode(true);
      resumeBtn.parentNode.replaceChild(clone, resumeBtn);
      clone.addEventListener('click', () => window.loadSavedCampaign());
    }
    const newCampBtn = document.getElementById('endNewCampaignBtn');
    if (newCampBtn && newCampBtn.parentNode) {
      const clone = newCampBtn.cloneNode(true);
      newCampBtn.parentNode.replaceChild(clone, newCampBtn);
      clone.addEventListener('click', () => window.initNewCampaign());
    }
  }

  // ===========================================================================
  // 7. INJECT SLEEK ERA PICKER UI ON SELECTION BANNER (DESKTOP & MOBILE)
  // ===========================================================================
  function injectEraPickerUI() {
    if (!document.getElementById('frontlines-scenarios-styles')) {
      const style = document.createElement('style');
      style.id = 'frontlines-scenarios-styles';
      style.textContent = `
        .banner-era-row {
          margin-top: 7px;
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          font-size: 11px;
          color: var(--text-dim);
          flex-wrap: wrap;
        }
        .era-toggle {
          display: inline-flex;
          background: rgba(255, 255, 255, 0.06);
          border: 1px solid rgba(94, 146, 235, 0.34);
          border-radius: 8px;
          padding: 2px;
          gap: 2px;
        }
        .era-btn {
          background: transparent;
          border: none;
          color: #94a3b8;
          font-family: var(--font-mono);
          font-size: 10.5px;
          font-weight: 800;
          padding: 4px 8px;
          border-radius: 6px;
          cursor: pointer;
          transition: all 0.15s ease;
        }
        .era-btn:hover {
          color: #fff;
          background: rgba(255, 255, 255, 0.09);
        }
        .era-btn.active {
          background: rgba(251, 191, 36, 0.24);
          color: #fef3c7;
          box-shadow: 0 0 10px rgba(251, 191, 36, 0.3);
        }
        body.mobile-ui .banner-era-row,
        body.mobile-ui .banner-mode-row {
          margin-top: 5px;
          gap: 5px;
          font-size: 10px;
        }
        body.mobile-ui .era-btn {
          font-size: 10px;
          padding: 4px 7px;
        }
      `;
      document.head.appendChild(style);
    }

    const banner = document.getElementById('selectBanner');
    const modeRow = banner ? banner.querySelector('.banner-mode-row') : null;
    if (banner && modeRow && !document.getElementById('eraPickerRow')) {
      const row = document.createElement('div');
      row.id = 'eraPickerRow';
      row.className = 'banner-era-row';
      row.innerHTML = `
        <span>Start Date:</span>
        <div class="era-toggle" title="Switch Historical Start Date (2880×1440 HD)">
          <button class="era-btn active" data-scenario-id="2026">2026</button>
          <button class="era-btn" data-scenario-id="1960">1960</button>
          <button class="era-btn" data-scenario-id="1942">1942</button>
          <button class="era-btn" data-scenario-id="1861">1861</button>
        </div>
      `;
      banner.insertBefore(row, modeRow);

      row.querySelectorAll('[data-scenario-id]').forEach(btn => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.scenarioId;
          switchScenario(targetId);
        });
      });
    }
  }

  // Initialize UI & public API
  try {
    injectEraPickerUI();
    rebindStaticButtons();

    window.FRONTLINES_SCENARIOS = {
      version: 7,
      getCurrentId() { return currentScenarioId; },
      list() { return Object.keys(SCENARIO_META); },
      switchTo: switchScenario
    };
  } catch (err) {
    console.error('[Frontlines Scenarios] Initialization error:', err);
  }
})();
