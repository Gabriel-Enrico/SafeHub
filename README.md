# SafeHub

Aplicação web de gestão de clientes, oportunidades, projetos, tarefas, editais e agenda. O frontend usa React, TypeScript e Vite; a API usa Fastify e TypeScript; autenticação, banco e arquivos usam Supabase; Outlook e OneDrive usam Microsoft Graph. Docker Compose sobe a aplicação localmente.

## Requisitos

- Docker com Docker Compose v2 (recomendado), ou Node.js 24 e npm para executar frontend e backend diretamente.
- Um projeto Supabase com o schema do SafeHub.
- Um registro de aplicativo no Microsoft Entra para habilitar Outlook e OneDrive. Essas integrações são opcionais para iniciar o restante da aplicação.
- Acesso às credenciais dos serviços. Não use credenciais de produção em uma máquina compartilhada.

## 1. Preparar o Supabase

1. Crie ou escolha o projeto Supabase da equipe.
2. No painel do projeto, obtenha a **Project URL**, a chave **Publishable** e a chave **Secret**. A Publishable é usada pelo navegador; a Secret é exclusiva do backend.
3. Em **Connect**, copie a URI de conexão PostgreSQL. Para um backend Node que mantém conexões abertas, prefira a URI do pooler em modo **Session**. Preserve o formato fornecido pelo Supabase e substitua as credenciais pelos valores desse projeto.
4. Configure em **Authentication → URL Configuration** a URL local do frontend como Site URL e permita os redirecionamentos `http://localhost:8080/**` (Docker) e `http://localhost:5173/**` (Vite).
5. Prepare o schema antes de iniciar a API. Os arquivos em `database/` são migrações incrementais e dependem de tabelas base que podem já existir no Supabase atual; eles não formam, sozinhos, uma instalação limpa completa. Para um projeto Supabase novo, primeiro obtenha/aplique o schema base aprovado pela equipe. Depois avalie as migrações na ordem, conferindo quais já foram aplicadas e quais alterações correspondem à versão que será instalada. A migração `025_client_folders.sql` cria as pastas de clientes. A migração `026_security_hardening.sql` habilita RLS nas tabelas do schema `public` e revoga o acesso direto delas para os papéis `anon` e `authenticated`; aplique-a no SQL Editor como `postgres` depois de confirmar que o frontend usa o backend para acessar dados (o cliente Supabase do navegador deve ser usado apenas para Auth). O backend deve usar credenciais PostgreSQL com os privilégios necessários. As migrações `021` a `024` incluem estruturas de comunicação que não são usadas pela aplicação atual; revise-as antes de aplicá-las em uma instalação nova. Não rode migrações às cegas em produção. `database/mock_editais.sql` contém dados de demonstração e é opcional.

O backend espera encontrar as tabelas do SafeHub, inclusive `public.usuarios`, `public.integracoes` e `public.usuario_integracoes`, além das tabelas usadas pelos módulos. A API verifica o banco em `GET /health`.

## 2. Preparar Outlook e OneDrive (opcional)

No [Microsoft Entra admin center](https://entra.microsoft.com/), registre um aplicativo e configure a plataforma **Web** com a URI local exata:

```text
http://localhost:3000/api/v1/integracoes/outlook/callback
```

Crie um segredo de cliente e copie o **valor** enquanto ainda estiver visível. Em **Permissões de API**, adicione Microsoft Graph como permissões **delegadas** usadas pelo projeto:

- `Calendars.ReadWrite`
- `Calendars.ReadWrite.Shared`
- `Files.Read`

As permissões de calendário atendem à agenda Outlook, incluindo a seleção de calendários compartilhados; `Files.Read` atende à listagem de arquivos do OneDrive. A pessoa usuária autoriza o acesso ao conectar sua própria conta. Se o tenant exigir consentimento de administrador, o administrador do tenant precisa concedê-lo.

O backend usa a autoridade `/common`, então o tipo de conta permitido no registro do Entra precisa ser compatível com as contas que serão usadas. A URI de redirecionamento do Entra, `MICROSOFT_REDIRECT_URI` e a rota cadastrada devem ser idênticas.

Gere a chave que cifra o cache OAuth do Outlook:

```bash
openssl rand -hex 32
```

Use a saída em `OUTLOOK_CACHE_ENCRYPTION_KEY` (64 caracteres hexadecimais). Guarde-a como segredo: perder ou trocar essa chave impede a leitura dos caches OAuth já gravados.

Consulte também [docs/guia-conectar-outlook.md](docs/guia-conectar-outlook.md) para o fluxo OAuth existente.

## 3. Configurar variáveis de ambiente

Se os arquivos locais ainda não existirem, crie-os a partir dos exemplos:

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

Preencha os valores conforme abaixo. Os exemplos contêm somente marcadores; substitua-os localmente e nunca faça commit dos arquivos `.env`.

Se você já tem um `.env` preenchido, preserve-o e confira/adiciona apenas as variáveis que estiverem faltando; copiar o exemplo por cima substituiria seus valores.

### `.env` na raiz — Docker Compose

Compose lê esse arquivo para injetar as variáveis `VITE_*` durante a compilação do frontend.

| Variável | Obrigatória | Onde obter / finalidade |
|---|---:|---|
| `VITE_SUPABASE_URL` | Sim | Project URL do Supabase; fica embutida no bundle do navegador. |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Sim | Chave Publishable do Supabase; fica embutida no bundle do navegador. |

### `backend/.env` — API Fastify

| Variável | Obrigatória | Onde obter / finalidade |
|---|---:|---|
| `DATABASE_URL` | Sim | URI PostgreSQL do Supabase, preferencialmente pooler Session. Contém credenciais do banco. |
| `SUPABASE_URL` | Sim | Project URL do Supabase. |
| `SUPABASE_PUBLISHABLE_KEY` | Sim | Chave Publishable; o backend a usa para validar sessões de usuário. |
| `SUPABASE_SECRET_KEY` | Para funções administrativas | Chave Secret do Supabase; usada pela API Admin Auth para convites/gestão de usuários. Nunca exponha no frontend. |
| `CORS_ORIGINS` | Sim em produção | Origens exatas permitidas, separadas por vírgula. Não use `*`. Local Docker: `http://localhost:8080,http://localhost:5173,http://127.0.0.1:5173`. |
| `TRUST_PROXY` | Conforme hospedagem | Use `true` somente se a API estiver atrás de um proxy confiável que define `X-Forwarded-For` (por exemplo, o proxy da hospedagem); isso permite que o limite por IP use o IP real do cliente. |
| `MICROSOFT_CLIENT_ID` | Para Outlook/OneDrive | Application (client) ID do registro no Entra. |
| `MICROSOFT_CLIENT_SECRET` | Para Outlook/OneDrive | Valor do segredo de cliente criado no Entra. Mantenha somente no backend. |
| `MICROSOFT_REDIRECT_URI` | Para Outlook/OneDrive | `http://localhost:3000/api/v1/integracoes/outlook/callback`. |
| `OUTLOOK_CACHE_ENCRYPTION_KEY` | Para Outlook/OneDrive | Saída de `openssl rand -hex 32`; chave de 32 bytes em hexadecimal. |
| `SAFEHUB_FRONTEND_URL` | Recomendado | URL do frontend para redirecionamentos após convites e OAuth. Docker: `http://localhost:8080`; Vite: `http://localhost:5173`. |
| `PORT` | Não | Porta HTTP da API; padrão `3000`. |

`MICROSOFT_TENANT_ID` aparece no exemplo de ambiente como referência, mas o código atual usa `/common` e não lê essa variável.

### `frontend/.env` — Vite executado diretamente

| Variável | Obrigatória | Finalidade |
|---|---:|---|
| `VITE_SUPABASE_URL` | Sim | Project URL do Supabase. |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Sim | Chave Publishable do Supabase. |
| `VITE_API_URL` | Não | URL base da API; padrão `http://localhost:3000`. |

Tudo que começa com `VITE_` pode ser visto por qualquer pessoa que carregue o frontend compilado. Use nele apenas a URL e a chave Publishable. Nunca coloque `SUPABASE_SECRET_KEY`, `DATABASE_URL` ou `MICROSOFT_CLIENT_SECRET` em variáveis `VITE_*`.

## 4. Executar com Docker Compose

Com `.env` na raiz e `backend/.env` preenchidos:

```bash
docker compose up --build -d
```

Endereços locais:

- Aplicação: <http://localhost:8080>
- API: <http://localhost:3000>
- Saúde da API e conexão com banco: <http://localhost:3000/health>

Ver logs:

```bash
docker compose logs -f backend frontend
```

Parar os containers sem remover dados do Supabase:

```bash
docker compose down
```

Quando alterar as variáveis `VITE_*` da raiz, reconstrua a imagem do frontend para que os novos valores entrem no bundle:

```bash
docker compose up --build -d frontend
```

## 5. Executar sem Docker (desenvolvimento)

Configure `backend/.env` e `frontend/.env`. Nesse modo, defina `SAFEHUB_FRONTEND_URL=http://localhost:5173` e inclua `http://localhost:5173` em `CORS_ORIGINS`.

Em dois terminais:

```bash
cd backend
npm ci
npm run dev
```

```bash
cd frontend
npm ci
npm run dev
```

O Vite informa o endereço local, normalmente <http://localhost:5173>. Para produção, os scripts são `npm run build` e `npm start` no backend; o frontend compilado é servido pelo Nginx no Docker.

## 6. Configuração para hospedagem

Cadastre as variáveis do backend no painel do serviço de hospedagem como segredos, usando os mesmos nomes de `backend/.env`. Configure `CORS_ORIGINS` e `SAFEHUB_FRONTEND_URL` com o domínio HTTPS real do frontend, e atualize `MICROSOFT_REDIRECT_URI` para o callback HTTPS da API. Cadastre essa mesma URI na plataforma Web do Microsoft Entra.

No serviço de frontend, configure `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY` no ambiente de **build**. Permita o domínio de produção do frontend na configuração de redirecionamentos do Supabase Auth. Não envie chaves secretas do Supabase ou Microsoft ao frontend.

## Resolução rápida de problemas

- **Compose diz que `VITE_SUPABASE_URL` não está definida:** confira se `.env` está na mesma pasta que `docker-compose.yaml` e se as variáveis estão preenchidas.
- **Login mostra configuração ausente:** confira `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`; reconstrua o frontend depois de alterá-las.
- **API retorna erro de conexão com o banco:** confira `DATABASE_URL`, acesso de rede e se o schema/migrações necessários existem no Supabase.
- **Erro de CORS:** confira se a origem exata do navegador (protocolo, host e porta) está em `CORS_ORIGINS` e reinicie o backend.
- **OAuth Microsoft retorna erro de configuração ou redirect:** confira as variáveis Microsoft, a chave de cache e se o redirect URI coincide caractere por caractere no backend e no Entra.

## Segurança

- `.env` é ignorado pelo Git; mantenha esse comportamento.
- Não compartilhe chaves, URI de banco com senha, tokens ou arquivos `.env` em commits, issues ou capturas de tela.
- Chave Publishable do Supabase é pública por desenho, mas o acesso aos dados ainda depende das políticas e controles implementados no banco/API.
- Rotacione credenciais que tenham sido expostas e atualize o ambiente de hospedagem.
