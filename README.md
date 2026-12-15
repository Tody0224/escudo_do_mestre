# Escudo do Mestre

Aplicação web em Node.js + TypeScript + Express + PostgreSQL (Drizzle ORM) com autenticação por **usuário e senha** (Mestre e Jogador) para gerenciar campanhas de RPG de mesa, cenas, etapas, pontos de interesse, fichas, combate e tabuleiro interativo.

## Perfis de acesso (Mestre e Jogador)

- **Mestre**: cria e gerencia campanhas, gera/rotaciona códigos de convite, edita cenas, etapas, anotações secretas, testes (DTs e resultados), itens, NPCs, rastreador de combate e tabuleiro completo. Também pode alternar para **Visão Jogador** sem perder a conta.
- **Jogador**: cria conta ou entra com usuário e senha, ingressa em campanhas usando o código de convite compartilhado pelo Mestre, visualiza apenas conteúdo revelado, edita somente sua própria ficha de agente (atribuída pelo nome de usuário) e movimenta apenas o token do seu agente quando destravado.

## Requisitos

- Node.js 20 ou superior
- Banco de dados PostgreSQL (Neon Console em produção/Render ou Cloud SQL no ambiente AI Studio)

## Configuração de ambiente (Render + Neon Console)

No Neon Console, copie a string de conexão PostgreSQL do seu projeto e configure a variável de ambiente no Render (ou em `.env` localmente):

- `DATABASE_URL`: string completa do Neon (ex.: `postgresql://usuario:senha@ep-xxxxxx.us-east-2.aws.neon.tech/neondb?sslmode=require`)
- `SESSION_SECRET`: segredo aleatório para assinatura dos tokens de sessão em produção *(recomendado no Render)*
- `PORT`: `3000` *(opcional; o Render define automaticamente)*

## Publicação do schema e execução

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Aplique o schema no banco Neon:

   ```bash
   npm run db:push
   ```

3. Compile o bundle do cliente e valide os tipos TypeScript:

   ```bash
   npm run build
   ```

4. Inicie o servidor:

   ```bash
   npm start
   ```

Para publicar no **Render** (Web Service):
- **Build Command**: `npm install && npm run build && npm run db:push` *(ou `npm install && npm run build` após criar o schema pela primeira vez)*
- **Start Command**: `npm start`
- **Environment Variables**: `DATABASE_URL` (string do Neon) e `SESSION_SECRET` (chave aleatória forte)

## Testes

```bash
npm test
```

## Estrutura do projeto

```text
├── server.ts                  # Servidor Express e entrega estática segura (web/)
├── src/
│   ├── client/auth.ts         # Cliente de autenticação usuário/senha empacotado para web/js/auth.js
│   ├── db/                    # Conexão PostgreSQL, schema Drizzle e repositório
│   ├── lib/password-auth.ts   # Hashing de senha (scrypt) e assinatura de sessão (HMAC-SHA256)
│   ├── middleware/auth.ts     # Autenticação obrigatória nas rotas /api/*
│   ├── routes.ts              # Rotas de login/cadastro, streaming de mídia e despacho CRUD
│   └── validation.ts          # Validação estrita de payloads, coordenadas e mídias
├── web/                       # Interface HTML, CSS e JavaScript
└── tests/                     # Testes automatizados do backend e do tabuleiro
```
