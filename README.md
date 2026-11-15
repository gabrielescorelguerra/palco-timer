# Palco Timer

Timer de palco para cultos — uma alternativa simples ao OnTime. App de desktop (Electron): sem site, sem `localhost`.

- **Cultos** com itens (Louvor 15 min, Palavra 40 min…), horário previsto de cada item e fim estimado.
- **Janela do timer** separada: clique em *Abrir timer*, arraste para o monitor/TV do palco e dê duplo clique (ou F11) para tela cheia. Clique direito: sempre por cima / enviar para outra tela.
- **Controle**: iniciar/pausar, próximo/anterior, reiniciar, ±1/5 min, **mensagens para o palco** ("Encerrar", "Falta 1 minuto"…).
- **Temas editáveis** por interface (arrastar e redimensionar): timer, textos com variáveis (`{{title}}`, `{{next}}`, `{{clock}}`, `{{message}}`, `{{end}}`…), barra de progresso, imagens, formas, imagem/degradê de fundo, cores de atenção/estouro, piscar ao estourar.
- Exportar/importar cultos e temas (`.json`). Funciona offline; fontes embutidas.

Atalhos: `Espaço` iniciar/pausar · `←` `→` item · `R` reiniciar · `↑` `↓` ±1 min · `Esc` limpa mensagem.

## Rodar
```bash
npm install
npm start
```

## Gerar instalador
```bash
npm run dist        # gera em dist/ para o sistema atual
```
Ou rode o workflow **Gerar instaladores** no GitHub (aba Actions) para obter Windows, macOS e Linux.

Dados ficam na pasta do usuário do app (`palco-data.json`; imagens importadas em `media/`).
