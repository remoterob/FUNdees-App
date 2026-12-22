// netlify/functions/ss-snapper.js
//
// Snappa Slayer — everything the page needs. Scores are computed here from
// the competition's settings, so the client can never inflate one, and catch
// locations are only returned to the person who entered them and to admins.
// The leaderboards never carry a location, whoever is asking.
//
// Anyone can GET, signed in or not. Only active members (members.status) can log.
//
// GET                                             → { comp, entry_state, leaderboard, heaviest, catches, viewer }
//                                                   catches: your own, or all as admin
// POST { action:'log', weight_g, lat, lng, photo_url }
// POST { action:'delete', catch_id }              → own catch, or any as admin
// POST { action:'settings', ...fields }           → admin only

const { authenticate } = require('./_auth');
const { corsHeaders } = require('./_cors');
const { supabaseAdmin } = require('./_supabase');
const S = require('../../snapper-scoring.js');
const ZONES = require('../../snapper-zones.js');

class UserError extends Error {
  constructor(message, statusCode = 400) { super(message); this.statusCode = statusCode; }
}

const positive = max => v => {
  const n = Number(v);
  if (!(n > 0 && n <= max)) throw new UserError(`Enter a number above 0 and up to ${max}.`);
  return n;
};
const date = v => {
  const s = String(v || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || !(new Date(s + 'T00:00:00Z').toJSON() || '').startsWith(s)) throw new UserError('Enter a valid date.');
  return s;
};
const isPractice = comp => S.entryState(comp, S.nzToday()) === 'practice';
const isOpen = comp => isPractice(comp) || S.entryState(comp, S.nzToday()) === 'open';

const SETTINGS = {
  date_start: date,
  date_end: date,
  rules_text: v => String(v || '').trim().slice(0, 5000),
  prizes_text: v => String(v || '').trim().slice(0, 2000),
  name: v => { const s = String(v || '').trim().slice(0, 100); if (!s) throw new UserError('Enter a name.'); return s; },
  status: v => { if (!['draft', 'active', 'archived'].includes(v)) throw new UserError('Unknown status.'); return v; },
  entries_open: v => v === true,
  practice_open: v => v === true,
  points_per_kg: positive(1000),
  half_distance_km: positive(1000),
  count_best: v => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new UserError('Fish that count must be a whole number from 0 to 100.');
    return n;
  }
};

async function must(query) {
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// The active competition. Admins also see a draft, to set it up.
async function currentComp(isAdmin) {
  for (const status of isAdmin ? ['active', 'draft'] : ['active']) {
    const rows = await must(supabaseAdmin.from('ss_competitions').select('*')
      .eq('status', status).order('created_at', { ascending: false }).limit(1));
    if (rows.length) return rows[0];
  }
  return null;
}

async function readState(comp, member) {
  const viewer = { signed_in: !!member, active: member?.status === 'active', is_admin: !!member?.is_admin };
  if (!comp) return { comp: null, viewer };
  // Practice entries only ever show during practice. They are kept, but never count.
  const rows = await must(supabaseAdmin.from('ss_catches')
    .select('id, member_id, weight_g, lat, lng, photo_url, created_at, members(full_name)')
    .eq('competition_id', comp.id).eq('deleted', false).eq('practice', isPractice(comp)).order('created_at', { ascending: false }));

  const catches = rows.map(r => {
    const mine = !!member && r.member_id === member.id;
    const c = {
      id: r.id, member_id: r.member_id, name: r.members?.full_name || 'Member', mine,
      weight_g: r.weight_g, photo_url: r.photo_url, created_at: r.created_at,
      can_delete: viewer.is_admin || (mine && isOpen(comp)),
      ...S.scoreCatch(r.weight_g, r.lat, r.lng, comp)
    };
    return c;
  });
  // The leaderboards are public, so list exactly what they show. Never a location or an id.
  const shown = ({ name, photo_url, weight_g, distance_km, score }) => ({ name, photo_url, weight_g, distance_km, score });
  const leaderboard = S.leaderboard(catches, comp.count_best).map(r => ({ name: r.name, fish: r.fish, score: r.score, best: shown(r.best) }));
  const heaviest = S.heaviest(catches).map(shown);
  const visible = catches.map((c, i) => ({ ...c, lat: rows[i].lat, lng: rows[i].lng })).filter(c => c.mine || viewer.is_admin);
  return { comp, entry_state: S.entryState(comp, S.nzToday()), leaderboard, heaviest, catches: visible, viewer };
}

async function logCatch(comp, member, body) {
  if (member.status !== 'active') throw new UserError('You need an active FUNdees membership to enter.', 403);
  if (!isOpen(comp)) throw new UserError('Entries are closed right now.');
  const weight_g = Math.round(Number(body.weight_g));
  if (!(weight_g > 0)) throw new UserError('Enter the weight of your snapper.');
  if (weight_g > S.MAX_WEIGHT_G) throw new UserError(`That is over ${S.MAX_WEIGHT_G / 1000} kg. Check the weight.`);
  const { lat, lng } = body;
  if (typeof lat !== 'number' || typeof lng !== 'number' || !S.inNZ(lat, lng))
    throw new UserError('That location is not in New Zealand waters. Check the pin or coordinates.');
  const zone = S.zoneAt(lat, lng, ZONES);
  if (zone) throw new UserError(`That spot is inside ${zone.name}. Spearing is banned there, so it can't be entered.`);
  const bucket = `${process.env.SUPABASE_URL}/storage/v1/object/public/Fundees/Media/snapper-slayer/`;
  if (typeof body.photo_url !== 'string' || !body.photo_url.startsWith(bucket))
    throw new UserError('A photo of your snapper is required.');

  await must(supabaseAdmin.from('ss_catches').insert({
    competition_id: comp.id, member_id: member.id, weight_g, lat, lng, photo_url: body.photo_url,
    practice: isPractice(comp)
  }));
}

async function deleteCatch(comp, member, id) {
  const rows = await must(supabaseAdmin.from('ss_catches').select('id, member_id')
    .eq('id', String(id || '')).eq('competition_id', comp.id).limit(1));
  if (!rows.length) throw new UserError('Catch not found.', 404);
  if (!member.is_admin) {
    if (rows[0].member_id !== member.id) throw new UserError('You can only remove your own catches.', 403);
    if (!isOpen(comp)) throw new UserError('Entries are closed, so ask an organiser to remove it.');
  }
  await must(supabaseAdmin.from('ss_catches').update({ deleted: true }).eq('id', rows[0].id));
}

async function saveSettings(comp, member, body) {
  if (!member.is_admin) throw new UserError('Admins only.', 403);
  const fields = {};
  for (const k of Object.keys(SETTINGS)) if (k in body) fields[k] = SETTINGS[k](body[k]);
  if (!Object.keys(fields).length) throw new UserError('Nothing to save.');
  if ((fields.date_end || comp.date_end) < (fields.date_start || comp.date_start)) throw new UserError('The last day must be on or after the first day.');
  await must(supabaseAdmin.from('ss_competitions').update(fields).eq('id', comp.id));
}

exports.handler = async (event) => {
  const headers = { ...corsHeaders(event), 'Cache-Control': 'no-store' };
  const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers, body: '' };
  if (!['GET', 'POST'].includes(event.httpMethod)) return reply(405, { error: 'Method not allowed' });

  try {
    const auth = await authenticate(event);
    const member = auth.member || null;
    let comp = await currentComp(member?.is_admin);
    if (event.httpMethod === 'POST') {
      if (auth.error) return reply(auth.statusCode, { error: auth.error });
      if (!member) return reply(403, { error: 'No member profile found for this account.' });
      if (!comp) throw new UserError('No competition is open right now.');
      let body;
      try { body = JSON.parse(event.body || '{}') || {}; } catch (_) { throw new UserError('Bad request.'); }
      if (body.action === 'log') await logCatch(comp, member, body);
      else if (body.action === 'delete') await deleteCatch(comp, member, body.catch_id);
      else if (body.action === 'settings') { await saveSettings(comp, member, body); comp = await currentComp(true); }
      else throw new UserError('Unknown action.');
    }
    return reply(200, await readState(comp, member));
  } catch (err) {
    if (err instanceof UserError) return reply(err.statusCode, { error: err.message });
    console.error('ss-snapper error:', err);
    return reply(500, { error: 'Something went wrong. Please try again.' });
  }
};
