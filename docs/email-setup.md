# E-mail: o que configurar

O site envia dois tipos de e-mail, por caminhos diferentes. Nenhuma senha ou chave deve ir para o repositório, issues ou chat.

## Antes de contratar

Confirme por escrito que o provedor aceita plataforma adulta com anúncios de acompanhantes. Muitos proíbem nas regras de uso e encerram a conta sem aviso. Plano gratuito basta para começar.

No provedor:

1. Cadastre o domínio `secretcompany.site`.
2. Crie no Cloudflare os registros SPF, DKIM e DMARC que ele informar (sem proxy, "somente DNS").
3. Espere o domínio aparecer como verificado.

## 1. Cadastro, confirmação e recuperação de senha (Supabase)

Painel do Supabase, em Authentication:

- **Emails > SMTP Settings:** ative o SMTP próprio com servidor, porta, usuário, senha e remetente do provedor.
- **Emails > Templates:** textos em português para confirmação de cadastro, recuperação de senha e troca de e-mail. Mantenha `{{ .ConfirmationURL }}`.
- **URL Configuration:** Site URL `https://secretcompany.site`; em Redirect URLs, inclua `https://secretcompany.site/` e `https://secretcompany.site/recuperar-senha.html`.
- **Rate Limits:** o limite de e-mails por hora vem baixo; ajuste ao plano contratado.
- **Providers > Email:** ligue a proteção contra senhas vazadas, se o plano permitir.

O envio padrão do Supabase serve só para testes: tem limite muito baixo e não garante entrega.

## 2. Avisos da conta (API no Railway)

Serviço `secret-live-api`, em Variables:

| Variável | Valor |
|---|---|
| `EMAIL_API_KEY` | chave de API do provedor, só com permissão de envio |
| `EMAIL_FROM` | `Secret Company <avisos@secretcompany.site>` |
| `EMAIL_PROVIDER` | `resend` (padrão), `brevo` ou `sendgrid` |
| `SITE_URL` | `https://secretcompany.site` |

Sem as duas primeiras, nada é enviado e os avisos continuam só no painel. Outro provedor exige um formato novo em `apps/api/email-notices.mjs`, na lista `PROVIDERS`.

São enviados: vencimento do plano, decisão de cadastro e de verificação, resposta do suporte, resposta a pedido de sala e conclusão de denúncia. Assunto e texto são neutros e não citam o conteúdo do site.

## Conferência

1. Crie uma conta de teste e confirme o e-mail.
2. Peça recuperação de senha e conclua a troca.
3. Abra um chamado, responda pela equipe e veja se o aviso chega.
4. Confira a caixa de spam no Gmail e no Outlook.
