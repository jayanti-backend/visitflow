import { createDb } from '../client.js';
import { ensureUser, syncReferenceData } from '../seed.js';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const h = createDb(url, { max: 1, applicationName: 'visitflow-seed' });
try {
  await syncReferenceData(h.db);
  console.log('Reference data synced (permissions, roles, default location)');

  // Bootstrap admin: the first person who can log in via SSO and grant everyone else roles.
  const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL;
  if (adminEmail) {
    await ensureUser(h.db, { email: adminEmail, name: 'Administrator', roles: ['ADMIN'] });
    console.log(`Bootstrap admin ensured: ${adminEmail}`);
  }

  // Dev fixtures: one user per role, usable through dev login only.
  if (process.env.NODE_ENV !== 'production' && process.env.SEED_DEV_USERS === 'true') {
    await ensureUser(h.db, { email: 'admin@dev.local', name: 'Dev Admin', roles: ['ADMIN'] });
    await ensureUser(h.db, { email: 'ta@dev.local', name: 'Dev TA', roles: ['TA'] });
    await ensureUser(h.db, { email: 'interviewer@dev.local', name: 'Dev Interviewer', roles: ['INTERVIEWER'] });
    await ensureUser(h.db, { email: 'security@dev.local', name: 'Dev Security', roles: ['SECURITY'] });
    await ensureUser(h.db, { email: 'ta-interviewer@dev.local', name: 'Dev TA + Interviewer', roles: ['TA', 'INTERVIEWER'] });
    console.log('Dev users ensured (*@dev.local)');
  }
} finally {
  await h.close();
}
