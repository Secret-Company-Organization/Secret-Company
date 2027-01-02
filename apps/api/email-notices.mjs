// E-mails transacionais dos avisos da conta. Inativo enquanto EMAIL_API_KEY e EMAIL_FROM não existirem.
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
export function emailFor(notice, siteUrl) {
 const copy = COPY[notice.kind];
 if (!copy) return null;
 const date = notice.ends_at ? new Date(notice.ends_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : null;
 if (copy[1].length && !date) return null;
 return { subject: copy[0], text: `${copy[1](date)}\n\n${siteUrl}\n\nEsta é uma mensagem automática.` };
}
export function createEmailNotices({ db, apiKey, from, siteUrl, endpoint = 'https://api.resend.com/emails', fetchImpl = fetch, log = console }) {
 if (!apiKey || !from) return null;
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
     // A chave de idempotência evita repetição quando a resposta do provedor se perde.
     const response = await fetchImpl(endpoint, {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json', 'idempotency-key': notice.notification_id },
      body: JSON.stringify({ from, to: [notice.email], ...message }),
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
