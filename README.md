# Palco Timer

Timer de palco para cultos, feito para ser mais simples que o OnTime. É um app de desktop (Tauri: Rust + o navegador embutido do próprio sistema) e não depende de navegador, servidor nem internet.

- **Operar**: o roteiro do culto aparece como lista clicável e mostra o progresso ao vivo do momento atual. Dá para iniciar, pausar, avançar e ajustar ±1/5 min. Os avisos ao palco ("Encerrar", "Falta 1 minuto"…) saem com um clique. O app mostra a previsão de término e quanto o culto está adiantado ou atrasado.
- **Momento dividido (ex.: louvor em duas partes):** ao sair de um momento no meio, ele fica "em espera" com o tempo que já usou. Quando você volta a ele, o timer continua de onde parou. O painel mostra os momentos em espera com o botão **Retomar**, e a previsão de término inclui o tempo que falta neles.
- **Hora atual no lugar do timer:** um botão na tela Operar (ou a tecla `H`) mostra a hora atual no palco como se fosse outro timer: o timer do momento **pausa** e, ao voltar, retoma de onde parou.
- **Momentos sem contagem:** além do timer, o roteiro aceita **Relógio** (hora atual) e **Nomes** (um texto livre, como nomes de aniversariantes), que aparecem no lugar do timer, sem alertas.
- **Controle pelo celular:** o botão de celular na barra superior mostra um **código de 6 letras** e um **QR code**. O celular abre um site seu (pasta [`server`](server/README.md)) e tudo que for tocado nele acontece no app: iniciar, pausar, trocar de momento ou de culto, retomar, ajustar tempo, hora atual e avisos.
- **Culto**: aqui se monta o roteiro, com tipo, cor, título, duração e anotação de cada momento. Também ficam aqui os horários previstos, a lista de avisos prontos e o import/export de cultos. Editar um culto não mexe no que está em operação.
- **Temas do palco**: editor visual onde você arrasta e redimensiona timer, textos com variáveis (`{{title}}`, `{{next}}`, `{{clock}}`, `{{end}}`, `{{message}}`…), barra de progresso, imagens e formas. O fundo pode ser cor, degradê ou imagem. O relógio com a hora atual (com ou sem segundos) é adicionado em *Adicionar → Relógio*. Há cores de atenção e de estouro, e a cor de cada momento pode ser usada. Temas exportados levam as imagens junto.
- **Timer do palco**: abre numa janela separada. Arraste-a para o telão e dê duplo clique (ou F11) para tela cheia. Em tela cheia aparece um **X** no canto quando o mouse se mexe, para fechar o timer. O clique direito oferece "sempre por cima" e "enviar para a tela".

**Tutorial guiado:** na primeira abertura (e a qualquer momento pelo botão **?** no topo), um passeio de 25 passos destaca cada parte do app nas telas reais, trocando de aba sozinho. Use `→` `←` para navegar e `Esc` para sair. O tutorial não altera nenhum dado. O conteúdo fica em `src/renderer/tutorial.js` (`TOUR_STEPS`); ao criar um recurso novo, acrescente um passo ali.

Atalhos na tela Operar: `Espaço` inicia/pausa · `←` `→` trocam de momento · `R` recomeça o momento · `H` mostra a hora atual no palco no lugar do timer · `↑` `↓` ajustam ±1 min · `Esc` tira o aviso do palco.

## Uso

Pré-requisitos para rodar a partir do código: [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) e as dependências do Tauri para o seu sistema (no Windows, as *C++ build tools* e o WebView2, que já vem no Windows 10/11; veja <https://tauri.app/start/prerequisites/>).

```bash
npm install
npm start          # abre o app em modo de desenvolvimento (a 1ª compilação do Rust demora alguns minutos)
```

Instaladores: `npm run build` (sistema atual; sai em `src-tauri/target/release/bundle/`) ou o workflow **Gerar instaladores** no GitHub Actions (Windows, macOS e Linux, sem instalar nada). O instalador fica na casa de poucos MB, porque usa o navegador do sistema em vez de embutir um.

## Desenvolvimento

```bash
npm test        # testes das regras de dados, de tempo e do controle remoto (node:test)
(cd server && npm install && npm test)           # testes do servidor de ponte (Node)
(cd cloudflare && npm install && npm test)       # os mesmos cenários no Worker, em motor local da Cloudflare
```

### Estrutura

```
src/
  shared/          regras puras, usadas pelas páginas e pelos testes
    model.js       forma dos dados: catálogos, valores padrão e normalize*() (validação)
    timing.js      formatação, estados do timer e o "run" (culto em andamento) como funções puras
    remote.js      controle remoto: código, endereço, comandos aceitos e estado enviado ao celular
  host/            ponte com o sistema (substitui o antigo processo principal), carregada pelas páginas
    bridge.js      monta `window.api` (dados, palco, arquivos, remoto, menus); a janela de controle é a dona dos dados
    store.js       persistência (gravação agrupada, .bak, arquivo ilegível preservado) e import/export de cultos e temas
    remote-link.js conexão de saída com o servidor de ponte (reconexão, batimento, QR)
    stage-ops.js   janela do palco: abrir/fechar, tela cheia, sempre por cima, enviar para a tela, posição
    media.js       imagens locais (`file:` ↔ protocolo `asset` do Tauri)
  renderer/        páginas (vendor/qrcode.js: gerador de QR, MIT)
    control.html   janela de controle; app.js (núcleo, eventos 'data'/'run'/'view'),
                   operate.js, service-editor.js, theme-editor.js, remote-panel.js, tutorial.js, dom.js (h(), ícones, avisos)
    timer.html     janela do palco (timer.js)
    stage.js       desenha um tema a partir de um snapshot (palco, preview e editor)
src-tauri/         casca nativa em Rust (src/lib.rs): arquivos da pasta de dados, diálogos, instância única
test/              testes de model, timing, remote e da camada host
server/            servidor de ponte (Node) + a página do celular (veja server/README.md)
cloudflare/        o mesmo servidor de ponte como Worker da Cloudflare (veja cloudflare/README.md)
```

### Decisões

- **Dados confiáveis por construção.** Tudo que entra (arquivo salvo, JSON importado, o próprio renderer) passa por `Model.normalize*()`: cores, números, enums e URLs de imagem são validados, e itens inválidos são descartados. URLs de rede em imagens são recusadas.
- **Gravação segura.** A escrita é atômica (arquivo temporário + rename, feita pelo Rust) e a janela de controle agrupa as gravações e as conclui ao fechar o app. A versão anterior fica em `palco-data.bak.json`. Um arquivo ilegível nunca é sobrescrito: ele é renomeado e o usuário é avisado. Só uma instância do app roda por vez.
- **O culto em andamento sobrevive a um fechamento acidental.** O estado é salvo com horários absolutos e é retomado ao reabrir (até 12 h). O momento atual é referenciado pelo *id*, então reordenar ou excluir itens não troca o momento no ar.
- **O palco se desenha sozinho.** A janela de controle envia um snapshot só quando algo muda, e o palco calcula o tempo pelo relógio. Não há mensagens a cada segundo e nada atrasa se a janela de controle estiver ocupada.
- **Controle remoto pelo celular.** O app abre uma conexão *de saída* até um servidor de ponte seu (`server/`), então funciona em qualquer rede, sem abrir portas. O servidor só repassa mensagens entre quem tem o mesmo código; o app valida cada comando (`Remote.parseCommand`) antes de aplicar, e o celular só consegue acionar o timer, nunca editar cultos ou temas. Detalhes e segurança em `server/README.md`.
- **Rust fino, lógica em JavaScript.** O Rust só faz o que a página não pode (gravar na pasta de dados, abrir diálogos de arquivo). Ele recebe apenas *nomes* de arquivo dentro da pasta de dados ou caminhos escolhidos pelo usuário num diálogo, nunca caminhos livres, e só lê imagens da pasta `media/`. O resto (regras, timer, controle remoto) é o mesmo JavaScript testado em Node.
- **Sem framework e quase sem dependências de runtime** (só o gerador de QR, copiado para `vendor/`). A interface é pequena, e DOM direto com um helper `h()` mantém o app leve e fácil de ler. As fontes estão embutidas (funciona offline).

### Dados do usuário

Ficam na pasta de dados do app, **fora da pasta do projeto**: `%APPDATA%\palco-timer` no Windows, `~/Library/Application Support/palco-timer` no macOS e `~/.config/palco-timer` no Linux. É a mesma pasta em `npm start` e no instalador, então baixar uma versão nova, clonar de novo ou apagar o projeto não apaga seus cultos e temas. Para fazer uma cópia de segurança, copie essa pasta. Nela ficam: `palco-data.json`, `palco-data.bak.json`, a posição da janela do palco e as imagens importadas em `media/`. Imagens que deixam de ser usadas não são apagadas automaticamente.
