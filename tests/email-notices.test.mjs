import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmailNotices, emailFor } from '../apps/api/email-notices.mjs';
const site = 'https://exemplo.invalid', quiet = { error() {} };
const setup = (rows, respond) => { const confirmed = [], requests = []; return { confirmed, requests, send: createEmailNotices({ apiKey: 'k', from: 'a@b.invalid', siteUrl: site, log: quiet, db: { rpc: async (name, args) => name === 'sc_claim_email_notices' ? { data: rows } : (confirmed.push(args.p_notification_id), {}) }, fetchImpl: async (url, init) => { requests.push(init); return respond(requests.length); } }) }; };
test('sem provedor configurado nada é buscado nem enviado', () => { assert.equal(createEmailNotices({ db: null, apiKey: '', from: 'a@b' }), null); assert.equal(createEmailNotices({ db: null, apiKey: 'k' }), null); });
test('textos neutros, sem conteúdo do site', () => {
 for (const kind of ['subscription_expiring', 'subscription_expired', 'campaign_ending', 'application_decision', 'identity_decision', 'support_reply', 'live_request_decision', 'report_resolved']) {
  const mail = emailFor({ kind, ends_at: '2027-02-01T12:00:00Z' }, site); assert.ok(mail.subject && mail.text.includes(site)); assert.doesNotMatch(mail.subject + mail.text, /acompanhante|secret life|ao vivo|sala|R\$/i);
 }
 assert.match(emailFor({ kind: 'subscription_expiring', ends_at: '2027-02-01T12:00:00Z' }, site).text, /01\/02\/2027/);
 assert.equal(emailFor({ kind: 'subscription_expiring' }, site), null); assert.equal(emailFor({ kind: 'message' }, site), null);
});
test('confirma só o que o provedor aceitou e segue após falha', async () => {
 const rows = ['1', '2', '3'].map(id => ({ notification_id: id, email: id + '@x.invalid', kind: 'support_reply' }));
 const s = setup(rows, n => { if (n === 2) throw new TypeError('rede'); return { ok: n !== 1, status: 500 }; });
 assert.equal(await s.send(), 1); assert.deepEqual(s.confirmed, ['3']); assert.equal(s.requests[2].headers['idempotency-key'], '3');
});
