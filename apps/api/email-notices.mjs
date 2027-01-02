// E-mails transacionais dos avisos da conta. Inativo enquanto EMAIL_API_KEY e EMAIL_FROM não existirem.
// EMAIL_PROVIDER escolhe o formato: resend (padrão), brevo ou sendgrid.
// Assunto e texto neutros: nada sobre o conteúdo do site, pessoas, mensagens ou valores.
const COPY = {
 subscription_expiring: ['Seu plano vence em breve', date => `Seu plano vence em ${date}. Acesse sua conta para renovar.`],
 subscription_expired: ['Seu plano venceu', date => `Seu plano venceu em ${date}. Acesse sua conta para regularizar.`],
 campaign_ending: ['Seu período promocional está terminando', date => `Seu período promocional termina em ${date}. Acesse sua conta para ver as opções.`],
 application_decision: ['Seu cadastro foi analisado', () => 'A análise do seu cadastro foi concluída. Acesse sua conta para ver o resultado.'],
 identity_decision: ['Sua verificação foi analisada', () => 'A análise da sua verificação foi concluída. Acesse sua conta para ver o resultado.'],
 support_reply: ['O suporte respondeu', () => 'Há uma resposta ao seu chamado. Acesse sua conta para ler.'],
 live_request_decision: ['Sua solicitação foi atualizada', () => 'Uma solicitação sua foi atualizada. Acesse sua conta para ver.'],
 report_resolved: ['Sua solicitação foi analisada', () => 'A equipe concluiu uma análise enviada por você. Acesse sua conta para ver.'],
};
// "Nome <endereco@dominio>" ou só o endereço.
const sender = from => { const [, name, email] = /^\s*(.*?)\s*<([^<>]+)>\s*$/.exec(from) || [null, '', from.trim()]; return name ? { name, email } : { email }; };
const PROVIDERS = {
 resend: (key, from, to, mail, id) => ['https://api.resend.com/emails', { authorization: 'Bearer ' + key, 'idempotency-key': id }, { from, to: [to], ...mail }],
 brevo: (key, from, to, mail, id) => ['https://api.brevo.com/v3/smtp/email', { 'api-key': key }, { sender: sender(from), to: [{ email: to }], subject: mail.subject, textContent: mail.text, headers: { idempotencyKey: id } }],
 sendgrid: (key, from, to, mail) => ['https://api.sendgrid.com/v3/mail/send', { authorization: 'Bearer ' + key }, { from: sender(from), personalizations: [{ to: [{ email: to }] }], subject: mail.subject, content: [{ type: 'text/plain', value: mail.text }] }],
};
export function emailFor(notice, siteUrl) {
 const copy = COPY[notice.kind];
 if (!copy) return null;
 const date = notice.ends_at ? new Date(notice.ends_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null;
 if (copy[1].length && !date) return null;
 return { subject: copy[0], text: `${copy[1](date)}\n\n${siteUrl}\n\nEsta é uma mensagem automática.` };
}
export function createEmailNotices({ db, apiKey, from, siteUrl, provider = 'resend', fetchImpl = fetch, log = console }) {
 if (!apiKey || !from) return null;
 const format = Object.hasOwn(PROVIDERS, provider) && PROVIDERS[provider];
 if (!format) { log.error('email notices disabled: unknown EMAIL_PROVIDER'); return null; }
 let busy = false;
 return async function dispatch() {
  if (busy) return 0;
  busy = true;
  let sent = 0;
  try {
   const { data, error } = await db.rpc('sc_claim_email_notices', { p_limit: 20 });
   if (error) throw error;
   for (const notice of data || []) {
    const message = emailFor(notice, siteUrl);
    if (!message) continue;
    try {
     // A chave de idempotência, onde existe, evita repetição quando a resposta do provedor se perde.
     const [endpoint, headers, body] = format(apiKey, from, notice.email, message, notice.notification_id);
     const response = await fetchImpl(endpoint, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
     });
     if (!response.ok) { log.error('email notice refused', response.status); continue; }
     const { error: confirmError } = await db.rpc('sc_confirm_email_notice', { p_notification_id: notice.notification_id });
     if (confirmError) log.error('email notice confirm', confirmError.code);
     sent++;
    } catch (failure) { log.error('email notice failed', failure.name); }
   }
  } finally { busy = false; }
  return sent;
 };
}
