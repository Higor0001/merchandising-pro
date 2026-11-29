# WhatsApp Sender — Merchandising Pro

## O que foi adicionado

- Menu **WhatsApp Sender** (visível para perfis admin/supervisor).
- Conexão de uma instância Evolution API por QR Code.
- Consulta de grupos existentes e seleção do grupo de destino.
- Envio manual de texto e até 5 imagens JPG/PNG/WEBP (8 MB cada).
- Confirmação antes de enviar e registro da ação em `audit_logs`.
- A chave da Evolution fica somente no backend. O módulo também exige `WHATSAPP_SENDER_TOKEN`, informado na tela e mantido apenas em memória no navegador.

## Variáveis do backend (Vercel)

Configure em **Project → Settings → Environment Variables**:

| Variável | Descrição |
|---|---|
| `EVOLUTION_API_URL` | URL HTTPS pública da Evolution API, sem barra no final |
| `EVOLUTION_API_KEY` | Mesmo segredo definido como `AUTHENTICATION_API_KEY` na Evolution |
| `EVOLUTION_INSTANCE` | Nome da instância; padrão `merchandising-pro` |
| `WHATSAPP_SENDER_TOKEN` | Segredo longo e aleatório usado para liberar o módulo |

Gere dois segredos independentes e fortes. Não coloque esses valores no frontend, no GitHub ou em variáveis `VITE_*`. Depois de configurar, faça um novo deploy do backend.

## Hospedagem gratuita da Evolution

A opção gratuita mais adequada para testar continuamente é uma VM **Oracle Cloud Always Free** (sujeita à disponibilidade de capacidade na região e às regras de uso da Oracle). O plano gratuito do Render não é adequado para manter a sessão WhatsApp: serviços gratuitos dormem após 15 minutos sem tráfego e o filesystem é efêmero. Consulte:
- Oracle Always Free: https://docs.oracle.com/pt-br/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- Limitações do Render Free: https://render.com/docs/free

A Oracle pode exigir cartão para cadastro, pode não ter capacidade na região e pode recuperar VMs consideradas ociosas. "Gratuito" não é garantia de disponibilidade perpétua.

### Subir a Evolution na VM

1. Crie uma VM Always Free compatível com Docker, com firewall liberando SSH e HTTPS.
2. Instale Docker Engine e o plugin Docker Compose.
3. Copie `deploy/whatsapp/docker-compose.yml` para a VM.
4. Crie um arquivo `.env` ao lado do compose (não o envie ao GitHub):

```dotenv
EVOLUTION_PUBLIC_URL=https://SEU-DOMINIO
EVOLUTION_API_KEY=COLOQUE_UM_SEGREDO_FORTE_AQUI
```

5. Configure um proxy HTTPS (Caddy ou Nginx) apontando para `127.0.0.1:8080`. Não exponha a porta 8080 diretamente à internet.
6. Inicie: `docker compose up -d`.
7. Configure `EVOLUTION_API_URL=https://SEU-DOMINIO`, `EVOLUTION_API_KEY` e `WHATSAPP_SENDER_TOKEN` no projeto Vercel.
8. Abra o Merchandising Pro → WhatsApp Sender, informe `WHATSAPP_SENDER_TOKEN`, valide o acesso e gere o QR Code. No celular, WhatsApp → Aparelhos conectados → Conectar aparelho.

O volume `evolution_instances` preserva os dados da instância entre reinicializações do container. Faça backup do volume e proteja o acesso à VM.

## Endpoints internos adicionados

Todos ficam sob `/api/whatsapp` e exigem:
- Token de acesso em `X-WhatsApp-Sender-Token`.
- Autenticação do Merchandising Pro e perfil admin/supervisor.

- `GET /status`
- `POST /connect`
- `GET /groups`
- `POST /send` (multipart: `groupId`, `text`, `photos`)

## Limitações importantes

- A integração Evolution/WhatsApp Web é comunitária e não oficial da Meta; pode desconectar ou sofrer restrições. Para uso crítico/comercial, prefira a WhatsApp Business Platform oficial.
- Use apenas em grupos nos quais você participa e onde os comunicados são esperados; respeite consentimento e regras do grupo.
- A interface precisa ser validada com uma instância real, porque respostas e opções podem variar entre versões da Evolution API.
- Não é uma solução de hospedagem gerenciada: a VM, domínio, DNS, HTTPS e backups precisam ser mantidos.
