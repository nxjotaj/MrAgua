# MR. Água

PDV offline e gestão web em português, com um caixa ativo por loja. O ambiente começa vazio e usa um banco de testes próprio.

## Abrir o ambiente local

Na pasta deste projeto, execute `npm ci` e `npm start` com Node.js 24. Abra http://127.0.0.1:4120 para gestão ou http://127.0.0.1:4120/pdv para operar. No PDV, use **Configurar caixa** para ativar o aparelho e abrir o caixa. Em **Entrada**, leia um código ou faça manualmente. Em **Venda**, selecione Venda, Consumo próprio ou Fiado após escolher o produto.

O PWA armazena dados e operações pendentes no IndexedDB. Aguarde a primeira abertura online para o navegador baixar os arquivos necessários. Para testar uma queda, ative o modo offline do navegador, faça operações, reabra a página e depois restaure a conexão. A câmera no navegador requer HTTPS ou localhost.

## Acesso de outro aparelho

O servidor atende somente loopback por padrão. Para homologação pela rede, sirva o Node atrás de um proxy HTTPS, defina `LOJA_TOKEN` como uma chave longa e informe-a em **Caixa → Chave de acesso**. Se houver necessidade de expor o bind na rede privada, configure `HOST`. Use `DATABASE_URL` apontando para um PostgreSQL exclusivo de homologação quando houver infraestrutura disponível. Sem essa variável, o PostgreSQL embarcado (PGlite) persiste em `data/staging`. A aplicação serve uma loja por banco e a chave dá acesso ao ambiente inteiro.

Varios celulares podem operar simultaneamente no mesmo caixa. Conecte cada PDV com a chave da loja; nao e necessario liberar outro aparelho. As operacoes sao sincronizadas em transacoes e identificadas para impedir duplicidade. Sem internet, cada celular registra sua fila local; ao reconectar, o servidor valida as operacoes contra o saldo atualizado.

## Supabase

Copie `.env.example` para `.env` e defina `DATABASE_URL` com a conexão PostgreSQL do projeto. Em redes IPv4, use a URL de **Connect → Session pooler**, porta 5432. Acrescente `sslmode=verify-full` à URL para validar o certificado do servidor. O Node carrega esse arquivo com `npm start` e inicializa o esquema `loja_pdv` em uma transação. O banco conectado começa separado do banco local de testes. O navegador e o app continuam acessando somente a API do servidor.

## Android e iPhone

Na pasta `mobile`, instale as dependências com `npm ci`. Defina `EXPO_PUBLIC_LOJA_URL` com a origem HTTPS da homologação e rode `npm start`. O projeto Expo usa a interface empacotada no app, câmera nativa e SQLite. Use `npm run export` para verificar os bundles e um build assinado de desenvolvimento para homologar em aparelhos físicos.

## Verificação

`npm test` valida cálculos do estoque e do resultado, fiado, repasses, despesas recorrentes, caixa, idempotência HTTP, autorização e troca de aparelho.

Para comprovar o fluxo móvel, faça venda, entrada e saída manuais, repita com código lido pela câmera, ative modo avião, feche e reabra o app e sincronize ao reconectar. Confira os lançamentos em outro navegador.
