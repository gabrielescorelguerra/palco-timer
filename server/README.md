# Servidor de ponte do Palco Timer

Este é o **site** que permite controlar o timer pelo celular.

```
celular (abre o site) ──▶  servidor de ponte  ◀── app Palco Timer (conexão de saída)
```

- O **app** abre uma conexão de saída até o servidor. Não é preciso abrir portas no roteador da igreja.
- O **celular** abre o site, que mostra a tela de controle. Ele entra pelo **QR code** ou digitando o **código de 6 letras** que aparece no app.
- Tudo que for tocado no celular (iniciar, pausar, trocar de momento ou de culto, retomar, ajustar o tempo, hora atual, avisos) vira um comando enviado ao app, que o valida e aplica.
- O servidor **não guarda nada**: nem cultos, nem temas, nem arquivos. Só junta quem tem o mesmo código e repassa mensagens. Tudo fica na memória.

## Onde publicar

O servidor precisa ficar ligado e aceitar **WebSocket**. Sites estáticos (GitHub Pages, Netlify, Vercel) **não servem**. Opções que funcionam:

| Opção | Como |
|---|---|
| **Cloudflare** (gratuito, não hiberna) | Versão em Worker na pasta [`cloudflare/`](../cloudflare/README.md), com deploy direto do GitHub. |
| **Render** (tem plano gratuito) | Mais fácil: *New → Blueprint*, escolha o repositório e o branch; o arquivo `render.yaml` da raiz já traz tudo configurado. Ou manualmente: *New → Web Service*, *Root Directory* `server`, *Build* `npm install`, *Start* `npm start`, variável `TRUST_PROXY=1`. |
| **Fly.io / Railway** | Use o `Dockerfile` desta pasta. |
| **VPS** (qualquer provedor) | Veja "Em um servidor próprio", abaixo. |

> Planos gratuitos costumam **hibernar** o servidor depois de um tempo sem uso. Nesse caso a primeira conexão demora uns 30 segundos para acordar. O app e o celular reconectam sozinhos. Para o culto, vale abrir o app uns minutos antes.

Sempre use **HTTPS**: o código e os comandos passam por ele. O app recusa endereços `http://` fora da rede local.

### Em um servidor próprio

```bash
cd server
npm install --omit=dev
PORT=8080 TRUST_PROXY=1 npm start
```

Coloque um proxy com HTTPS na frente. Com o [Caddy](https://caddyserver.com), por exemplo, basta uma linha (ele cuida do certificado e do WebSocket):

```
timer.minhaigreja.com.br {
    reverse_proxy localhost:8080
}
```

Com Nginx, lembre de repassar o upgrade do WebSocket (`proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection "upgrade";`).

### Com Docker

```bash
cd server
docker build -t palco-timer-servidor .
docker run -d --restart unless-stopped -p 8080:8080 palco-timer-servidor
```

## Variáveis

| Variável | Padrão | Para que serve |
|---|---|---|
| `PORT` | `8080` | Porta em que o servidor escuta. |
| `TRUST_PROXY` | desligado | Use `1` quando houver proxy na frente (Render, Fly, Caddy, Nginx): assim o limite de tentativas enxerga o endereço real de cada pessoa. |

## Ligando o app

1. No app, clique no ícone de celular, na barra superior.
2. Informe o endereço do seu site (ex.: `https://timer.minhaigreja.com.br`) e clique em **Salvar e conectar**.
3. Aparecem o **código** e o **QR code**. Aponte a câmera do celular para o QR, ou abra o site e digite o código.

O código fica salvo, então o mesmo QR continua valendo nos próximos cultos. Se precisar revogar o acesso de alguém, use **Novo código**.

## Segurança

- O código tem 6 letras sorteadas de forma segura. Depois de poucas tentativas erradas, o endereço da pessoa fica bloqueado por um minuto, o que impede adivinhar códigos.
- Só o app que criou um código (ele guarda uma chave secreta) consegue retomá-lo; outro app não consegue "roubar" o código.
- Quem tem o código **pode**: iniciar/pausar, trocar de momento, ajustar o tempo, mostrar a hora e enviar avisos. **Não pode**: editar cultos, temas, arquivos nem nada fora do timer. O app descarta qualquer outro comando.
- O código vai na URL do QR, e por isso a página dele remove o código da barra de endereço e não envia referência a outros sites.
- Compartilhe o código só com quem vai operar. Revogou? **Novo código**.

## Desenvolvimento

```bash
npm install
npm test        # testes do servidor (pareamento, limites, segurança)
npm start       # http://localhost:8080
```

Para testar com o app em desenvolvimento, use o endereço `http://localhost:8080` no app (o app aceita `http://` só na rede local).
