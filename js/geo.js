// Recruit geography: where prospects come from and how far they are from each campus.

// Relative share of FBS high-school signees by state, approximating recent classes
// (2025 anchors: TX 368, FL 294, GA 257; AK/MT/RI/VT had none). All 50 states can appear.
export const STATE_WEIGHTS = {
  TX: 355, FL: 290, GA: 250, CA: 175, OH: 100, AL: 95, LA: 95, NC: 85, TN: 75, VA: 75,
  PA: 70, MS: 70, SC: 60, NJ: 60, MD: 55, MI: 55, IL: 55, AZ: 50, OK: 45, MO: 45,
  WA: 35, UT: 35, IN: 30, KY: 30, AR: 30, NV: 25, CO: 25, NY: 25, MN: 20, WI: 20,
  IA: 18, KS: 18, MA: 18, OR: 18, CT: 12, NE: 12, HI: 12, DE: 6, WV: 6, ID: 6,
  NM: 6, SD: 3, ND: 3, NH: 3, ME: 2, WY: 2, MT: 2, RI: 2, VT: 1, AK: 1,
};

// Approximate population centre of each state [lat, lon].
export const STATE_LOC = {
  AL: [33.0, -86.8], AK: [61.2, -149.9], AZ: [33.4, -112.0], AR: [35.0, -92.4], CA: [35.5, -119.4], CO: [39.5, -105.0],
  CT: [41.6, -72.7], DE: [39.4, -75.6], FL: [27.8, -81.6], GA: [33.3, -84.1], HI: [21.3, -157.9], ID: [43.6, -116.2],
  IL: [41.3, -88.4], IN: [39.8, -86.3], IA: [41.9, -93.0], KS: [38.5, -96.8], KY: [37.8, -85.3], LA: [30.7, -91.3],
  ME: [44.0, -70.0], MD: [39.1, -76.8], MA: [42.3, -71.4], MI: [42.9, -84.2], MN: [45.0, -93.5], MS: [32.6, -89.6],
  MO: [38.4, -92.2], MT: [46.5, -111.0], NE: [41.0, -97.0], NV: [36.6, -115.5], NH: [43.0, -71.5], NJ: [40.4, -74.4],
  NM: [34.9, -106.4], NY: [41.5, -74.6], NC: [35.6, -79.4], ND: [47.4, -99.0], OH: [40.5, -82.8], OK: [35.6, -96.8],
  OR: [44.7, -122.6], PA: [40.5, -77.0], RI: [41.8, -71.4], SC: [34.0, -81.0], SD: [43.9, -98.5], TN: [35.8, -86.4],
  TX: [30.9, -97.4], UT: [40.5, -111.8], VT: [44.1, -72.8], VA: [37.9, -77.8], WA: [47.3, -122.0], WV: [38.8, -80.8],
  WI: [43.7, -89.0], WY: [42.5, -106.5],
};

// Campus locations [lat, lon] and home state, by team short code.
export const CAMPUS = {
  BAMA: [33.21, -87.55, 'AL'], ARK: [36.07, -94.17, 'AR'], AUB: [32.60, -85.49, 'AL'], FLA: [29.65, -82.35, 'FL'],
  UGA: [33.95, -83.37, 'GA'], UK: [38.03, -84.50, 'KY'], LSU: [30.41, -91.18, 'LA'], MSST: [33.45, -88.79, 'MS'],
  MIZ: [38.94, -92.33, 'MO'], OU: [35.21, -97.44, 'OK'], MISS: [34.36, -89.53, 'MS'], SC: [33.99, -81.03, 'SC'],
  TENN: [35.95, -83.93, 'TN'], TEX: [30.28, -97.73, 'TX'], TAMU: [30.61, -96.34, 'TX'], VAN: [36.14, -86.80, 'TN'],
  ILL: [40.10, -88.23, 'IL'], IU: [39.17, -86.52, 'IN'], IOWA: [41.66, -91.55, 'IA'], MD: [38.99, -76.94, 'MD'],
  MICH: [42.28, -83.74, 'MI'], MSU: [42.73, -84.48, 'MI'], MINN: [44.97, -93.23, 'MN'], NEB: [40.82, -96.70, 'NE'],
  NW: [42.06, -87.68, 'IL'], OSU: [40.00, -83.02, 'OH'], ORE: [44.05, -123.07, 'OR'], PSU: [40.80, -77.86, 'PA'],
  PUR: [40.42, -86.91, 'IN'], RUT: [40.50, -74.45, 'NJ'], UCLA: [34.07, -118.44, 'CA'], USC: [34.02, -118.29, 'CA'],
  UW: [47.65, -122.30, 'WA'], WIS: [43.07, -89.40, 'WI'],
  BC: [42.34, -71.17, 'MA'], CAL: [37.87, -122.26, 'CA'], CLEM: [34.68, -82.84, 'SC'], DUKE: [36.00, -78.94, 'NC'],
  FSU: [30.44, -84.30, 'FL'], GT: [33.78, -84.40, 'GA'], LOU: [38.21, -85.76, 'KY'], MIA: [25.72, -80.28, 'FL'],
  NCST: [35.78, -78.68, 'NC'], UNC: [35.90, -79.05, 'NC'], PITT: [40.44, -79.96, 'PA'], SMU: [32.84, -96.78, 'TX'],
  STAN: [37.43, -122.17, 'CA'], SYR: [43.04, -76.14, 'NY'], UVA: [38.03, -78.51, 'VA'], VT: [37.23, -80.42, 'VA'],
  WAKE: [36.13, -80.28, 'NC'],
  ARIZ: [32.23, -110.95, 'AZ'], ASU: [33.42, -111.93, 'AZ'], BAY: [31.55, -97.12, 'TX'], BYU: [40.25, -111.65, 'UT'],
  CIN: [39.13, -84.52, 'OH'], COLO: [40.01, -105.27, 'CO'], HOU: [29.72, -95.34, 'TX'], ISU: [42.03, -93.65, 'IA'],
  KU: [38.96, -95.25, 'KS'], KSU: [39.19, -96.58, 'KS'], OKST: [36.12, -97.07, 'OK'], TCU: [32.71, -97.36, 'TX'],
  TTU: [33.58, -101.85, 'TX'], UCF: [28.60, -81.20, 'FL'], UTAH: [40.76, -111.85, 'UT'], WVU: [39.65, -79.95, 'WV'],
  ND: [41.70, -86.24, 'IN'],
};

// Great-circle distance in miles.
export function miles([lat1, lon1], [lat2, lon2]) {
  const R = 3959, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function pickState(r) {
  const entries = Object.entries(STATE_WEIGHTS);
  let x = r() * entries.reduce((s, [, w]) => s + w, 0);
  for (const [st, w] of entries) { x -= w; if (x <= 0) return st; }
  return 'TX';
}

// Deterministic 0..1 noise for a (recruit, team) pair: each prospect has his own taste in schools.
export function pairNoise(a, b, seed) {
  let h = (Math.imul(a + 1, 2654435761) ^ Math.imul(b + 7, 2246822519) ^ (seed | 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
