# Secret Live — Homologação

O Studio integra o WebRTC do LiveKit ao catálogo de salas. Configure as variáveis
`LIVEKIT_URL` (WSS), `LIVEKIT_API_KEY` e `LIVEKIT_API_SECRET` no serviço
`secret-live-api`, exclusivamente no ambiente `preview`. O endpoint `/health`
informa `mediaEnabled`. As credenciais ficam no servidor. Use um projeto LiveKit
separado para homologação e valide as condições do provedor para o uso pretendido.

- Sala pública: anfitrião aprovado e com anúncio publicado. Espectadores autenticados
  precisam de verificação de identidade e maioridade.
- Sala privada: solicitação aceita, anfitrião e um único espectador verificado.
- O anfitrião publica câmera e, se selecionar, microfone. O espectador só recebe mídia.
- Encerrar a sala remove a sessão do provedor. A expiração no servidor fecha salas
  privadas ao fim da duração solicitada e salas públicas após uma hora.
- A aplicação não inicia gravação e não inclui cobrança.

## Aceite em ambiente com LiveKit configurado

1. Use duas sessões autenticadas com contas de teste verificadas e uma câmera de teste.
2. Crie uma sala pública, inicie a câmera e confirme áudio e vídeo no espectador.
3. Solicite uma sala privada pelo anúncio, aceite no Studio e confirme que apenas a
   sessão solicitante consegue assistir. Teste também um terceiro usuário.
4. Encerre a sala pelo Studio e confirme que a visualização termina e que o backend
   recusa novos tokens. Repita verificando a expiração de uma sala de teste.
