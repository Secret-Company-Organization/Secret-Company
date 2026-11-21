# Secret Live — Fundação implementada

Estado: banco de dados criado no Supabase exclusivo Secret Company; transmissão audiovisual **não** implantada.

## Modalidades
- public: um anunciante verificado, múltiplos espectadores adultos autenticados e autorizados.
- private: um anunciante e um espectador, após solicitação e aceite.

## Estruturas implantadas
- sc_live_rooms: modo, estado, anfitrião e identificador de sala do provedor.
- sc_live_private_requests: solicitação, duração e aceite/recusa.
- sc_live_participants: participantes e papéis.
- sc_live_reports: incidentes e denúncias.
- sc_live_audit_events: trilha de eventos sem gravar áudio/vídeo.

## Segurança
Todas as tabelas possuem RLS. O cliente autenticado tem leitura restrita às próprias salas/participações/solicitações; não possui permissão de escrita direta nas tabelas de sessões. Relatórios e auditoria são exclusivos do backend até implementação de endpoints com verificação de identidade. Uma sala ativa por anunciante; uma solicitação privada aceita por anunciante. Tokens de mídia não devem ser emitidos pelo navegador.

## Próxima entrega de backend
1. API Node.js autenticando JWT Supabase no servidor.
2. Verificar idade e identidade em sc_identity_reviews e aprovação do anunciante, antes de emitir qualquer token.
3. Criar salas LiveKit com tokens de curta duração; espectador público somente subscribe.
4. Privado: aceite explícito, máximo 1 espectador, controle de duração e encerramento revogando acessos.
5. Moderação administrativa, denúncias e auditoria.
6. Validar termos do provedor para a categoria de conteúdo, antes de contratar ou transmitir conteúdo real.

## Critérios de aceite POC
Contas de teste e vídeo não sensível; dois fluxos separados; acesso não autorizado negado; nenhum vídeo gravado; não há cobrança. A vitrine e o painel atuais devem continuar independentes.
