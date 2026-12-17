# Como Contribuir com o Drop Editor

Obrigado pelo interesse em contribuir com o **Drop Editor**! Este projeto é open-source e toda contribuição é bem-vinda, desde correções de bugs até novas funcionalidades e melhorias na documentação.

## Antes de começar

- **Bugs e melhorias pequenas:** pode abrir um Pull Request diretamente descrevendo o problema e a solução.
- **Funcionalidades novas ou mudanças grandes:** abra uma **Issue** primeiro para alinharmos a ideia e o escopo antes de investir tempo no código. Isso evita retrabalho e garante que a mudança faça sentido para a direção do projeto.

## Fluxo de contribuição (Fork + Pull Request)

1. Faça um **Fork** deste repositório para a sua conta no GitHub.
2. Clone o seu fork localmente:
   ```bash
   git clone https://github.com/SEU-USUARIO/drag_drop_yuki_skill.git
   cd drag_drop_yuki_skill
   ```
3. Crie uma branch descritiva a partir da `main`:
   ```bash
   git checkout -b feat/nome-da-melhoria
   # ou
   git checkout -b fix/descricao-do-bug
   ```
4. Faça suas alterações mantendo o código limpo, sem dependências externas desnecessárias (o projeto é plug-and-play em JavaScript puro).
5. Teste diretamente no navegador antes de abrir o PR.
6. Faça commit com uma mensagem clara e envie para o seu fork:
   ```bash
   git add .
   git commit -m "feat: descreva sua mudança"
   git push origin feat/nome-da-melhoria
   ```
7. Abra um **Pull Request** para a branch `main` deste repositório preenchendo o template de PR.

## Revisão e Merge

- Todos os Pull Requests passam por revisão do mantenedor (`@Brun0DevMimura`) antes do merge.
- Mantenha cada PR focado em um único objetivo para facilitar a revisão.
- Ao contribuir, você concorda que sua contribuição será licenciada sob a mesma licença do projeto (veja [LICENSE](./LICENSE)).
