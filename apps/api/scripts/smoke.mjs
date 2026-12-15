const BASE = (process.env.API_URL ?? 'http://localhost:3000') + '/api/v1';
const ORIGIN = process.env.APP_ORIGIN ?? 'http://localhost:5173';

async function session(email) {
  let cookie = '';
  const call = async (method, path, body, raw) => {
    const headers = { Origin: ORIGIN, cookie };
    let payload;
    if (raw) { headers['content-type'] = 'image/jpeg'; payload = raw; }
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers, body: payload });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`);
    return json;
  };
  await call('POST', '/auth/dev-login', { email });
  return call;
}

const ok = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('  ✓', m); };

const admin = await session('admin@dev.local');
const [loc] = await admin('GET', '/locations');
const suffix = Date.now().toString().slice(-6);
const room = await admin('POST', '/rooms', { locationId: loc.id, name: `Room ${suffix}`, floor: '2' });
const pos = await admin('POST', '/positions', { title: `Backend Engineer ${suffix}`, department: 'Engineering' });
ok(room.id && pos.id, 'admin created room + position');

const ta = await session('ta@dev.local');
const cand = await ta('POST', '/candidates', { fullName: `Asha Verma ${suffix}`, phone: `+9198${suffix}1234`.slice(0, 13), email: `asha${suffix}@example.com` });
const ivers = await ta('GET', '/interviews/interviewers');
const iver = ivers.find((u) => u.email === 'interviewer@dev.local');
const start = new Date(Date.now() + 5 * 60000), end = new Date(Date.now() + 35 * 60000);
const iv = await ta('POST', '/interviews', {
  candidateId: cand.id, positionId: pos.id, locationId: loc.id, roomId: room.id, roundType: 'Technical', topics: ['Node.js', 'SQL'],
  scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(), panelistIds: [iver.id],
});
ok(iv.status === 'SCHEDULED' && iv.arrival.activity === 'EXPECTED', 'TA scheduled interview; candidate EXPECTED');
try {
  await ta('POST', '/interviews', { candidateId: cand.id, locationId: loc.id, roomId: room.id, scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(), panelistIds: [iver.id] });
  ok(false, 'room clash rejected');
} catch (e) { ok(/409/.test(e.message) && /SCHEDULE_CONFLICT|Room/.test(e.message), 'room double-booking rejected (409)'); }

const sec = await session('security@dev.local');
let board = await sec('GET', `/visits/board?locationId=${loc.id}`);
ok(board.some((b) => b.candidate.id === cand.id && b.activity === 'EXPECTED'), 'security board shows candidate EXPECTED');
const secIv = (await sec('GET', `/interviews?locationId=${loc.id}`)).find((x) => x.id === iv.id);
ok(secIv && secIv.topics.length === 0, 'security cannot see interview topics');
// 1x1 JPEG with an EXIF APP1 segment
const jpeg = Buffer.from('ffd8ffe100104578696600004d4d002a00000008ffdb004300' + '01'.repeat(64) + 'ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffda0008010100003f00d2cf20ffd9', 'hex');
const photo = await sec('POST', '/media/photos', undefined, jpeg);
ok(photo.id && photo.bytes < jpeg.length, 'photo uploaded; EXIF stripped');
const visit = await sec('POST', '/visits', { locationId: loc.id, candidateId: cand.id, photoMediaId: photo.id, consentAccepted: true, badgeNo: 'V-12' });
ok(visit.presence === 'INSIDE' && visit.interviewIds.includes(iv.id), 'checked in; interview auto-linked');
try { await sec('POST', '/visits', { locationId: loc.id, candidateId: cand.id, photoSkipReason: 'test' }); ok(false, 'double check-in'); }
catch (e) { ok(/ALREADY_INSIDE/.test(e.message), 'double check-in rejected'); }
board = await sec('GET', `/visits/board?locationId=${loc.id}`);
ok(board.find((b) => b.candidate.id === cand.id)?.activity === 'WAITING', 'board: WAITING in lobby');

const int = await session('interviewer@dev.local');
const mine = await int('GET', `/interviews?locationId=${loc.id}`);
ok(mine.some((x) => x.id === iv.id) && mine.every((x) => x.panelists.some((p) => p.userId === iver.id)), 'interviewer sees only own interviews');
const c2 = await int('GET', `/candidates/${cand.id}`);
ok(c2.phone.includes('•'), 'interviewer sees masked phone');
let cur = await int('POST', `/interviews/${iv.id}/start`, { version: iv.version });
ok(cur.status === 'IN_PROGRESS', 'interviewer started interview');
board = await sec('GET', `/visits/board?locationId=${loc.id}`);
ok(board.find((b) => b.candidate.id === cand.id)?.activity === 'INTERVIEWING', 'board: INTERVIEWING');
cur = await int('POST', `/interviews/${iv.id}/complete`, { version: cur.version });
ok(cur.status === 'COMPLETED', 'interviewer completed interview');
board = await sec('GET', `/visits/board?locationId=${loc.id}`);
ok(board.find((b) => b.candidate.id === cand.id)?.activity === 'AWAITING_CHECKOUT', 'board: AWAITING_CHECKOUT (presence independent of interview)');

await new Promise((r) => setTimeout(r, 4000)); // worker outbox relay
const inbox = await int('GET', '/me/notifications?limit=10');
ok(inbox.items.some((n) => n.type === 'candidate.arrived'), 'interviewer got arrival notification');

const eod = await sec('POST', '/eod-reports/generate', { locationId: loc.id });
const item = eod.items.find((i) => i.candidate.id === cand.id);
ok(item && item.resolution === 'PENDING', 'EOD report lists candidate still inside');
const exitTime = new Date(Date.now() - 1000).toISOString();
const resolved = await sec('POST', `/eod-reports/items/${item.id}/resolve`, { resolution: 'CONTACTED_LEFT', exitTime, notes: 'Called candidate; left at reception' });
const ri = resolved.items.find((i) => i.id === item.id);
ok(ri.resolution === 'CONTACTED_LEFT' && ri.presenceNow === 'CHECKED_OUT', 'EOD resolution: verified-absent checkout by security');

const taDash = await ta('GET', `/dashboards/ta?locationId=${loc.id}`);
ok(taDash.kpis.completed >= 1, `TA dashboard ok (completed=${taDash.kpis.completed})`);
const secDash = await sec('GET', `/dashboards/security?locationId=${loc.id}`);
ok(typeof secDash.kpis.inside === 'number', 'security dashboard ok');
const adm = await admin('GET', '/dashboards/admin');
ok(adm.users.active >= 5, 'admin dashboard ok');
const audit = await admin('GET', '/audit-logs?limit=5');
ok(audit.items.length > 0, 'audit log populated');
try { await int('GET', '/users'); ok(false, 'interviewer blocked from users'); } catch (e) { ok(/403/.test(e.message), 'interviewer forbidden from /users (403)'); }
console.log('\nALL E2E CHECKS PASSED');
