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
test('cada provedor recebe o próprio formato; desconhecido fica desligado', async () => {
 const sent = async provider => { const calls = []; await createEmailNotices({ apiKey: 'k', from: 'Conta <a@b.invalid>', siteUrl: site, provider, log: quiet, db: { rpc: async name => name === 'sc_claim_email_notices' ? { data: [{ notification_id: 'n', email: 'u@x.invalid', kind: 'support_reply' }] } : {} }, fetchImpl: async (url, o) => { calls.push([new URL(url).host, o.headers, JSON.parse(o.body)]); return { ok: true }; } })(); return calls[0]; };
 const [brevo, h1, b1] = await sent('brevo'); assert.equal(brevo, 'api.brevo.com'); assert.equal(h1['api-key'], 'k'); assert.deepEqual(b1.sender, { name: 'Conta', email: 'a@b.invalid' }); assert.ok(b1.textContent);
 const [grid, h2, b2] = await sent('sendgrid'); assert.equal(grid, 'api.sendgrid.com'); assert.equal(h2.authorization, 'Bearer k'); assert.equal(b2.personalizations[0].to[0].email, 'u@x.invalid');
 for (const provider of ['outro', 'constructor']) assert.equal(createEmailNotices({ apiKey: 'k', from: 'a@b', provider, log: quiet }), null);
});
