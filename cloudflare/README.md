# Palco Timer na Cloudflare (Worker)

É o **mesmo servidor de ponte** da pasta `server/`, mas rodando como um Worker da Cloudflare: não há máquina para manter ligada e ele não "hiberna" como a hospedagem gratuita comum. O protocolo é idêntico, então **o app e a tela do celular não mudam** (o app instalado funciona com os dois servidores).

```
celular (abre o site) ──▶  Worker + Durable Object  ◀── app Palco Timer (conexão de saída)
```

- A tela do celular é a mesma de `server/web`, entregue pelos *assets* do Worker.
- As conexões ficam num **Durable Object** que junta o app e os celulares pelo código. Ele usa a API de hibernação: quando ninguém está falando, sai da memória sem derrubar as conexões. A chave de cada código fica guardada no storage, então reiniciar ou atualizar o Worker **não invalida os códigos**.
- O plano gratuito da Cloudflare comporta Durable Objects do tipo SQLite, que é o que este projeto usa. Confira os limites atuais na sua conta; o uso de uma igreja é muito pequeno.

## Publicar direto do GitHub (recomendado)

Cada `git push` passa a publicar a versão nova automaticamente.

1. Crie uma conta em [dash.cloudflare.com](https://dash.cloudflare.com) (gratuita).
2. Vá em **Workers & Pages → Create → Import a repository** e conecte o seu GitHub.
3. Escolha o repositório `palco-timer` e o **branch** que você quer publicar (hoje, `claude/eloquent-fermat-9n3nmw`; use `main` quando existir).
4. Configure:
   - **Root directory:** `cloudflare`
   - **Build command:** `npm install`
   - **Deploy command:** `npx wrangler deploy`
5. Clique em **Save and Deploy**.

Ao terminar, a Cloudflare mostra o endereço, algo como `https://palco-timer.SEU-USUARIO.workers.dev`. Cole esse endereço no app (ícone de celular → **Salvar e conectar**). Já é `https://`, então é aceito.

> O Worker usa a pasta `../server/web` (a tela do celular). Isso funciona porque a Cloudflare baixa o repositório inteiro e só usa `cloudflare` como pasta de trabalho.

## Publicar pelo computador (sem GitHub)

```bash
cd cloudflare
npm install
npx wrangler login
npx wrangler deploy
```

O `wrangler login` abre o navegador para você autorizar. O último comando imprime o endereço do Worker.

## Testar no seu computador

```bash
cd cloudflare
npm install
npm run dev
```

Sobe em `http://localhost:8787`. No app, use esse endereço (o app aceita `http://` só na rede local). Para rodar os testes (eles sobem o Worker localmente e repetem os cenários do servidor Node):

```bash
npm test
```

## Domínio próprio (opcional)

Em **Workers & Pages → seu Worker → Settings → Domains & Routes**, adicione um domínio ou subdomínio que esteja na sua conta da Cloudflare (por exemplo `timer.minhaigreja.com.br`). O HTTPS é automático. Troque o endereço no app.

## Segurança

Igual ao servidor Node (veja `server/README.md`): código de 6 letras sorteado de forma segura, bloqueio por endereço depois de poucas tentativas erradas, chave secreta que impede outro app de "roubar" um código, e o app só aceita comandos de timer (nunca edita cultos ou temas). Códigos cujo app não aparece há mais de 6 horas são esquecidos.

## Diferenças em relação ao servidor Node

| | `server/` (Node) | `cloudflare/` (Worker) |
|---|---|---|
| Onde roda | Render, Fly.io, VPS, Docker… | Cloudflare |
| Se reiniciar | as salas somem; o app reconecta e recria | os códigos continuam valendo |
| Hibernação do plano gratuito | possível (primeira conexão lenta) | não |
| Limite de tentativas | por endereço, em memória | por endereço, em memória |
