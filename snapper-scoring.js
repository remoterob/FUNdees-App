// snapper-scoring.js — Snappa Slayer scoring + coordinate parsing.
// Shared by the browser (window.SnapperScoring, for the live preview) and by
// netlify/functions/ss-snapper.js (the authoritative score).
//
//   score = weight_kg × points_per_kg ÷ (1 + distance_km ÷ half_distance_km)
//
// half_distance_km is the distance at which a fish is worth half what it would
// be at the PumpHouse. Raise it to soften the advantage of fishing close in.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SnapperScoring = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // New Zealand waters, generous. Catches typos and swapped lat/lng.
  const NZ = { latMin: -48, latMax: -33, lngMin: 165, lngMax: 180 };
  const MAX_WEIGHT_G = 20000;   // heavier than any snapper on record: a typo

  const round1 = n => Math.round(n * 10) / 10;

  // Great-circle distance in km.
  function distanceKm(lat1, lng1, lat2, lng2) {
    const r = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * r / 2) ** 2 +
      Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lng2 - lng1) * r / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }

  function multiplier(km, comp) {
    return Number(comp.points_per_kg) / (1 + km / Number(comp.half_distance_km));
  }

  function scoreCatch(weightG, lat, lng, comp) {
    const km = distanceKm(Number(comp.centre_lat), Number(comp.centre_lng), lat, lng);
    return { distance_km: round1(km), score: round1(weightG / 1000 * multiplier(km, comp)) };
  }

  // Accepts decimal degrees (-36.785), degrees + decimal minutes (36 47.1 S)
  // and degrees/minutes/seconds (36°47'06"S). Returns decimal degrees or null.
  // Latitude typed without a minus or S is taken as south, as this is NZ.
  function parseCoord(text, axis) {
    const s = String(text == null ? '' : text).trim().toUpperCase();
    if (!s) return null;
    if (!/^[-+]?[\d.\s°º'’′"”″:]+[NSEW]?$/.test(s)) return null;
    const hemi = (s.match(/[NSEW]$/) || [''])[0];
    if (hemi && !(axis === 'lat' ? 'NS' : 'EW').includes(hemi)) return null;
    const parts = s.match(/\d+(?:\.\d+)?|\.\d+/g);
    if (!parts || parts.length > 3) return null;
    const [d, m = 0, sec = 0] = parts.map(Number);
    if (m >= 60 || sec >= 60) return null;
    let v = d + m / 60 + sec / 3600;
    if (s[0] === '-' || hemi === 'S' || hemi === 'W') v = -v;
    else if (axis === 'lat' && !hemi) v = -v;
    return Math.round(v * 1e6) / 1e6;
  }

  const inNZ = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= NZ.latMin && lat <= NZ.latMax && lng >= NZ.lngMin && lng <= NZ.lngMax;

  // Comp dates are whole days in New Zealand, first and last included.
  const nzToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Auckland' });

  // 'open' | 'closed' (switched off) | 'practice' | 'before' | 'after'
  function entryState(comp, today) {
    if (today < comp.date_start) return comp.practice_open ? 'practice' : 'before';
    if (today > comp.date_end) return 'after';
    return comp.entries_open ? 'open' : 'closed';
  }

  function inRing(lat, lng, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i], [yj, xj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  // The no-spearing zone containing this point, or null. zones: snapper-zones.js
  // Holes are the islands and rocks a zone surrounds. A pin on one counts as inside
  // the zone, because the water around it is.
  function zoneAt(lat, lng, zones) {
    return zones.find(z => z.polygons.some(([outer]) => inRing(lat, lng, outer))) || null;
  }

  // Ties go to whoever entered first.
  const first = (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0);
  const byScore = (a, b) => b.score - a.score || first(a, b);
  const byWeight = (a, b) => b.weight_g - a.weight_g || first(a, b);

  function perMember(catches) {
    const by = new Map();
    for (const c of catches) by.set(c.member_id, [...(by.get(c.member_id) || []), c]);
    return [...by.values()];
  }

  // Highest score. countBest: how many of each person's top fish count; 0 = all.
  function leaderboard(catches, countBest) {
    return perMember(catches).map(list => {
      list.sort(byScore);
      const counted = countBest > 0 ? list.slice(0, countBest) : list;
      return {
        name: list[0].name, fish: list.length, best: list[0],
        score: round1(counted.reduce((t, c) => t + c.score, 0))
      };
    }).sort((a, b) => b.score - a.score || first(a.best, b.best));
  }

  // Biggest fish: each person's heaviest, wherever it was speared.
  const heaviest = catches => perMember(catches).map(list => list.sort(byWeight)[0]).sort(byWeight);

  return { NZ, MAX_WEIGHT_G, distanceKm, multiplier, scoreCatch, parseCoord, inNZ, nzToday, entryState, zoneAt, byScore, byWeight, leaderboard, heaviest };
});
