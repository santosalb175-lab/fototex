# FotoTeX

Site instalável (PWA) que converte fotos de caderno, lousa ou livro em código LaTeX. Roda inteiro no navegador: não há servidor seu. As fotos vão direto do aparelho para a API da Anthropic, usando uma chave que fica guardada só no próprio aparelho.

## 1. Colocar no ar (Netlify)

1. Descompacte o zip. Você terá a pasta `fototex-pwa`.
2. Abra https://app.netlify.com/drop e arraste a pasta inteira para lá.
3. O Netlify devolve um endereço `https://algo.netlify.app`. Pode renomear em *Site configuration > Change site name*.

O HTTPS do Netlify é obrigatório para o app ser instalável. Para atualizar depois, arraste a pasta de novo sobre o mesmo site (aba *Deploys*).

## 2. Criar a chave da API

1. Entre em https://console.anthropic.com, vá em *API Keys* e crie uma chave nova, exclusiva para este app.
2. Adicione créditos em *Billing* e defina um limite de gasto mensal.
3. No app, toque em **Configurar**, cole a chave (começa com `sk-`) e salve.

A chave é guardada no `localStorage` do navegador deste aparelho. Quem tiver acesso ao aparelho desbloqueado pode ler essa chave, então não use uma chave com limite alto e remova-a (botão **Remover chave**) se emprestar o celular. Cada pessoa que usar o site deve colocar a própria chave: nunca compartilhe a sua.

## 3. Instalar como atalho no celular

- **Android (Chrome):** abra o endereço, toque no menu ⋮ e escolha **Instalar app** (ou **Adicionar à tela inicial**). O botão **Instalar app** também aparece no topo da página quando o Chrome permite.
- **iPhone (Safari):** toque em Compartilhar e escolha **Adicionar à Tela de Início**.

O app abre em tela cheia, com ícone próprio. A interface funciona offline, mas a conversão precisa de internet.

## Como usar

1. Toque em **Tirar foto** (abre a câmera) ou **Galeria**. Dá para enviar até 8 fotos de uma vez, lidas na ordem mostrada.
2. Escolha **Trecho para colar** (só o corpo, para um documento seu) ou **Documento completo** (com preâmbulo em português).
3. Em **Precisão**, use *Rápida* para texto impresso, *Padrão* no dia a dia e *Máxima* para letra difícil.
4. Toque em **Converter para LaTeX**. O código aparece aos poucos e é editável.
5. Use **Copiar**, **Abrir no Overleaf** (cria um projeto novo em outra aba), **Baixar .tex** ou **Compartilhar**.

## Dicas de leitura

- Fotografe de frente, com boa luz e sem sombra da mão. Papel quadriculado e linhas finas atrapalham menos que sombras.
- Páginas densas rendem mais em recortes (uma questão por foto) do que em uma foto da página inteira. As imagens são reduzidas a 1568 px no maior lado antes do envio.
- Confira sempre contra a foto. Trechos duvidosos saem marcados com `% ??`, e figuras viram TikZ simples ou um comentário `% FIGURA:`.

## Arquivos

- `index.html`, `app.js`: o aplicativo.
- `manifest.webmanifest`, `sw.js`, `icon-*.png`, `apple-touch-icon.png`: instalação e uso offline. Todos ficam na raiz, sem subpastas.
- `_headers`: faz o Netlify sempre buscar a versão mais nova do app.

## Custos

Cada conversão é cobrada na sua conta da API, conforme o modelo escolhido e o número de fotos. Consulte os preços atuais em https://www.anthropic.com/pricing.
