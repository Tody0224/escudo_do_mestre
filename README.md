# Escudo do Mestre

Aplicação web em Node.js + TypeScript + Express + PostgreSQL (Drizzle ORM) com autenticação Firebase (Mestre e Jogador) para gerenciar campanhas de RPG de mesa, cenas, etapas, pontos de interesse, fichas, combate e tabuleiro interativo.

## Perfis de acesso (Mestre e Jogador)

- **Mestre**: cria e gerencia campanhas, gera/rotaciona códigos de convite, edita cenas, etapas, anotações secretas, testes (DTs e resultados), itens, NPCs, rastreador de combate e tabuleiro completo. Também pode alternar para **Visão Jogador** sem perder a conta.
- **Jogador**: entra em campanhas usando o código de convite compartilhado pelo Mestre, visualiza apenas conteúdo revelado, edita somente sua própria ficha de agente (atribuída por e-mail pelo Mestre) e movimenta apenas o token do seu agente quando destravado.

## Requisitos

- Node.js 20 ou superior
- Banco de dados PostgreSQL (Neon Console em produção/Render ou Cloud SQL no ambiente AI Studio)
- Projeto Firebase Authentication configurado com login Google (`firebase-applet-config.json`)

## Configuração de ambiente (Render + Neon Console)

No Neon Console, copie os dados discretos de conexão do seu banco PostgreSQL e configure as variáveis de ambiente no Render (ou em `.env` localmente):

- `PORT`: `3000` (ou porta fornecida pelo Render)
- `HOST`: `0.0.0.0`
- `SQL_HOST`: host do seu projeto Neon (ex.: `ep-xxxxxx.us-east-2.aws.neon.tech`)
- `SQL_PORT`: `5432`
- `SQL_USER`: usuário do banco no Neon
- `SQL_PASSWORD`: senha do usuário no Neon
- `SQL_DB_NAME`: nome do banco (ex.: `neondb`)
- `SQL_SSL`: `true` (obrigatório para conexões TLS no Neon)

## Publicação do schema e execução

1. Instale as dependências:

   ```bash
   npm install
   ```

2. Aplique o schema no banco Neon:

   ```bash
   npm run db:push
   ```

3. Compile o bundle de autenticação e valide os tipos TypeScript:

   ```bash
   npm run build
   ```

4. Inicie o servidor:

   ```bash
   npm start
   ```

Para publicar no **Render** (Web Service):
- **Build Command**: `npm install && npm run build`
- **Start Command**: `npm start`
- **Authorized Domains no Firebase Console**: adicione o domínio `.onrender.com` do serviço no Firebase Authentication → Settings → Authorized domains para habilitar o login Google em produção.

## Testes

```bash
npm test
```

## Estrutura do projeto

```text
├── server.ts                 # Servidor Express e entrega estática segura (web/)
├── src/
│   ├── client/auth.ts        # Cliente Firebase Auth empacotado para web/js/auth.js
│   ├── db/                   # Conexão PostgreSQL, schema Drizzle e repositório
│   ├── lib/firebase-admin.ts # Verificação server-side de ID tokens Firebase
│   ├── middleware/auth.ts    # Autenticação obrigatória nas rotas /api/*
│   ├── routes.ts             # Rotas HTTP, streaming de mídia e despacho CRUD
│   └── validation.ts         # Validação estrita de payloads, coordenadas e mídias
├── web/                      # Interface HTML, CSS e JavaScript
└── tests/                    # Testes automatizados do backend e do tabuleiro
```
