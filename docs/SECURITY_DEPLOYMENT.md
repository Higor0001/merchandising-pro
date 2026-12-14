# Segurança e implantação — Merchandising Pro

## O que mudou nesta etapa

- A API exige um token Bearer válido nas rotas protegidas; o acesso administrativo provisório foi removido.
- O frontend não cria mais um usuário administrativo local nem envia certificados provisórios.
- A migração do catálogo oficial não apaga a coleção `products`; itens já existentes têm seus IDs preservados e os novos itens da nota são acrescentados.
- O upload valida o formato real da imagem e retorna erro se Cloudinary e GridFS não conseguirem persistir a evidência.
- A senha inicial de seed não é mais escrita nos logs de produção.

## Checklist antes de publicar

1. Faça um backup verificável do MongoDB e confirme que é possível restaurá-lo.
2. Configure `JWT_SECRET` com um segredo aleatório forte (pelo menos 32 bytes) na hospedagem.
3. Se o banco ainda estiver vazio, configure `SEED_DEFAULT_PASSWORD` como segredo temporário forte antes do primeiro start. A aplicação não cria contas seed em produção sem essa variável.
4. Confirme que existe pelo menos uma conta administrativa legítima, ativa e com senha conhecida antes de publicar a remoção do acesso provisório.
5. Troque as senhas de contas seed/default que ainda estejam ativas.
6. Configure `CORS_ORIGINS` com os domínios reais do frontend e não inclua origens não confiáveis.
7. Verifique o login de administrador, supervisor e promotor, incluindo permissões e acesso às lojas esperadas.
8. Valide upload de foto, sincronização offline, criação de visita, abastecimento, preço, exposição, validade e relatórios.
9. Acompanhe os logs e os resultados da pipeline de CI antes de promover a branch para produção.

## Observações importantes

- A mudança no código não altera variáveis de ambiente da Vercel, credenciais do MongoDB nem senhas já armazenadas.
- A remoção do login provisório pode exigir que usuários que dependiam dele entrem com contas legítimas. Não publique antes de confirmar o acesso administrativo.
- As operações offline já armazenadas no navegador não são apagadas por esta mudança. Preserve o dispositivo e sincronize a fila pendente antes de trocar de conta.
- A validação de código não substitui backup, teste de restauração nem validação funcional no ambiente publicado.
