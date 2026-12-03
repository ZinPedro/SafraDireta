# Contrato da API SafraDireta, Sprints 1 a 4

Versao: rascunho 0.8 (atualizada em 01/12/2026). Status: PROPOSTA para alinhar com Pedro (front) e Felipe (banco).
Itens marcados com [DECIDIR] dependem de resposta de alguem e podem mudar.
Itens marcados com [IMPLEMENTADO] ja existem na branch `back`. Os itens de perfil, vendedor e cadastro PJ foram validados na mao (`/docs`); ainda faltam testes automaticos de integracao para eles.

## 1. Convencoes gerais

* Base: `http://localhost:8000`, todas as rotas de negocio comecam com `/api`.
* Formato: JSON, nomes de campo em camelCase (o mesmo do front). No Python usamos snake_case internamente e alias do Pydantic converte.
* Autenticacao: header `Authorization: Bearer <token>`. O token e opaco (aleatorio), guardado no servidor como hash e pode ser revogado no logout. Sem cookies, entao CORS com `allow_credentials=false`.
* Normalizacao feita pelo back (o front ja manda assim, mas o back nao confia): email em minusculo e sem espacos, CNPJ em maiusculo sem pontuacao, CPF e CEP so digitos, telefone no formato `+55DDDNUMERO`.
* Datas em ISO 8601 UTC, por exemplo `2026-10-08T15:30:00Z`.
* Ids sao UUID (ex: `5a139884-502b-43b7-ab05-bbcb481e4875`) e sempre trafegam como string.

### Formato unico de erro

Todo erro tratado pelo back responde assim:

```json
{
  "erro": {
    "codigo": "DADOS_INVALIDOS",
    "mensagem": "Corrija os campos destacados.",
    "campos": { "email": "Informe um email valido." }
  }
}
```

Regras:
* `campos` usa exatamente os nomes dos campos do formulario do front (`cnpj`, `razaoSocial`, `repCpf`, `email`, `senha`...), para o front pintar o erro no campo certo.
* `campos` e `{}` quando o erro nao e de um campo.

Codigos usados:
* 401 `NAO_AUTENTICADO`: token ausente, invalido, expirado ou revogado, ou login errado.
* 403 `PROIBIDO`: logado, mas sem permissao (ex: nao e vendedor habilitado) ou conta suspensa/encerrada.
* 404 `NAO_ENCONTRADO`: recurso ou rota inexistente.
* 405 `METODO_NAO_PERMITIDO`: a rota existe, mas nao aceita aquele metodo HTTP (a resposta traz o cabecalho `Allow`).
* 409 `CONFLITO`: duplicado (email, CNPJ, CPF), inclusive quando duas requisicoes simultaneas disputam o mesmo valor, ou transicao de estado invalida.
* 422 `DADOS_INVALIDOS`: validacao falhou.
* 429 `MUITAS_TENTATIVAS`: limite de login excedido, ou limite de senhas atuais erradas na troca de email.
* 500 `ERRO_INTERNO`: falha inesperada do servidor. A resposta nunca traz detalhes tecnicos; eles ficam so no log.
* 503: banco indisponivel (rotas `/health`, formato do FastAPI: `{"detail": "..."}`).
* 503 `TERMO_INDISPONIVEL`: cadastro sem termo de uso vigente no banco.

## 2. Rotas publicas

### GET /health e GET /health/db
Ja existem (Felipe). `/health/db` responde 503 se o banco cair.

### GET /api/termos/vigente   (US002, apoia o aceite do cadastro)   [IMPLEMENTADO]
Publica (sem token). Devolve a versao vigente do termo de uso. O banco guarda a referencia do conteudo e o hash, nao o texto; o front mostra o termo a partir da `referenciaConteudo`.

200:
```json
{ "versao": "1.0", "referenciaConteudo": "termos/v1.0", "vigenteDesde": "2026-10-01T00:00:00Z" }
```
404 `NAO_ENCONTRADO` se nao houver termo vigente. O seed de desenvolvimento (`sql/03_seed_dev.sql`) cria o termo 1.0.

### Qualquer rota inexistente   (US002)   [IMPLEMENTADO]
404 `NAO_ENCONTRADO` com o formato de erro acima, nunca uma pagina HTML nem stack trace. Metodo errado numa rota que existe responde 405 `METODO_NAO_PERMITIDO`.

## 3. Cadastro e autenticacao

### POST /api/auth/register   (US003, conta pessoa fisica)   [IMPLEMENTADO]

Publica. Cria a conta PF e o aceite do termo vigente numa unica transacao. CPF nao e pedido aqui.

Entrada (igual ao `RegistrationRequest` do front):
```json
{
  "name": "Maria da Silva",
  "email": "maria@exemplo.com",
  "phone": "+5519999998888",
  "password": "senhaForte123",
  "acceptedTerms": true,
  "intent": "buyer"
}
```

Validacoes:
* `name`: 2 a 150 caracteres apos limpar espacos duplicados.
* `email`: formato valido, ate 254 caracteres, unico.
* `phone`: `+55`, DDD de 2 digitos (primeiro nao e 0), 8 ou 9 digitos.
* `password`: 8 a 128 caracteres.
* `acceptedTerms`: precisa ser `true`. O back grava o aceite com o termo vigente (o front nao envia id de termo).
* `intent`: `buyer` ou `seller`.

Resposta 201:
```json
{
  "token": "<token opaco>",
  "expiraEm": "2026-10-09T03:30:00Z",
  "conta": { "id": "5a139884-502b-43b7-ab05-bbcb481e4875", "tipo": "PF", "nome": "Maria da Silva", "email": "maria@exemplo.com" },
  "vendedor": { "estado": null },
  "proximoPasso": null
}
```
Se `intent` for `seller`, a conta e criada normalmente (compra liberada) e `proximoPasso` vem `"SOLICITAR_HABILITACAO_VENDEDOR"`, porque o CPF so e exigido na solicitacao de habilitacao. Decidido: o cadastro ja devolve a sessao, o front nao precisa chamar o login em seguida.

Erros: 422 (campos), 409 com `campos.email`, 503 `TERMO_INDISPONIVEL` se nao houver termo vigente.

### POST /api/auth/register-corporate   (US003 e US004, conta pessoa juridica)   [IMPLEMENTADO]

Publica. Numa unica transacao cria: conta, empresa, representante, endereco principal e aceite do termo, mais uma verificacao inicial. Corresponde ao `CorporateRegistrationData` da dev (commit 1fcf041).

Entrada:
```json
{
  "company": {
    "cnpj": "12ABC34501DE35",
    "razaoSocial": "Cooperativa Exemplo LTDA",
    "nomeFantasia": "Coop Exemplo",
    "naturezaJuridica": "LTDA"
  },
  "address": {
    "cep": "13000000", "logradouro": "Rua A", "numero": "100",
    "complemento": "Galpao 2", "bairro": "Centro", "cidade": "Campinas", "uf": "SP"
  },
  "representative": { "nome": "Joao Souza", "cpf": "12345678909", "vinculo": "Socio-administrador" },
  "documents": {
    "hasCompanyDoc": true,
    "hasRepresentativeDoc": true,
    "fileNames": ["contrato.pdf", "rg.jpg"]
  },
  "access": {
    "email": "contato@empresa.com.br",
    "telefone": "+551933334444",
    "senha": "senhaForte123",
    "acceptedTerms": true
  }
}
```
Campos opcionais: `nomeFantasia`, `naturezaJuridica`, `complemento`.

Validacoes no back:
* CNPJ alfanumerico: 14 caracteres, 2 ultimos numericos, digitos verificadores pelo algoritmo oficial (valor do caractere = codigo ASCII menos 48). Unico.
* CPF do representante: 11 digitos, nao pode ser sequencia repetida, digitos verificadores.
* CEP 8 digitos, UF uma das 27 siglas, senha 8 a 128, email unico, `acceptedTerms` verdadeiro.
* `documents.hasCompanyDoc` e `hasRepresentativeDoc` precisam ser `true`.

Resposta 201:
```json
{
  "status": "registered_pending_validation",
  "protocol": "7d1c0b52-3e4a-4c2f-9a6b-0e5f8a1d2c34",
  "message": "Cadastro criado. Aguardando envio dos documentos para analise.",
  "token": "<token opaco>",
  "expiraEm": "2026-10-09T03:30:00Z",
  "conta": { "id": "9c2f4b1e-7d3a-4e58-8a0b-1f6d2c9e3a47", "tipo": "PJ", "nome": "Cooperativa Exemplo LTDA", "email": "contato@empresa.com.br" }
}
```
`protocol` e o id (UUID) da verificacao do tipo CADASTRO_PJ, criada em RASCUNHO. Os nomes dos arquivos enviados ficam guardados na verificacao; o arquivo em si ainda nao e enviado. A conta nasce ATIVA, mas a empresa so compra e vende depois da verificacao APROVADA. Ate la ela navega.

Erros:
* 409 com `campos.cnpj` ou `campos.email` (o front trata como `duplicate`).
* 422 com `campos` em chaves planas, iguais aos campos do formulario: `cnpj`, `razaoSocial`, `nomeFantasia`, `naturezaJuridica`, `cep`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`, `repNome`, `repCpf`, `repVinculo`, `companyDoc`, `representativeDoc`, `email`, `telefone`, `senha`, `acceptedTerms` (o front trata como `validation_error`). `confirmarSenha` e validado so no front.

Pendencias [DECIDIR]:
1. Upload real: hoje o front so envia nomes de arquivo. Proposta do back, em dois passos: este cadastro devolve `token`; depois o front envia os arquivos em `POST /api/arquivos` (secao 5) ligados a verificacao. Ate la a verificacao fica em RASCUNHO e so vira ENVIADA com os documentos.
2. Mapeamento: `cidade` vira `municipio` no banco; `vinculo` e `naturezaJuridica` precisam de coluna ou enum (conferir com Felipe).
3. EIRELI foi extinta em 2021, sugerir ao Pedro remover da lista.
4. Confirmar com o cliente a regra PJ: um unico cadastro, compra e venda so apos validacao.

### POST /api/auth/login   (US005)   [IMPLEMENTADO]

Publica. Entrada:
```json
{ "email": "maria@exemplo.com", "password": "senhaForte123" }
```
O email e normalizado (espacos e maiusculas). Resposta 200: mesmo corpo do registro PF (`token`, `expiraEm`, `conta`, `vendedor`, `proximoPasso` sempre `null`).

Regras:
* Mesmo erro 401 `NAO_AUTENTICADO` ("Email ou senha incorretos.") para email inexistente e senha errada, sem revelar qual foi, e com tempo de resposta parecido nos dois casos.
* Conta SUSPENSA ou ENCERRADA: 403 `PROIBIDO`, mas so depois de a senha estar correta.
* Limite de tentativas FALHAS, em memoria: 5 por email e 20 por IP em 15 minutos. Excedeu: 429 `MUITAS_TENTATIVAS`, mesmo com a senha certa, ate a janela passar. Login correto zera a contagem do email.
* Campos ausentes: 422 com `campos.email` e/ou `campos.password`.

### POST /api/auth/logout   (US005)   [IMPLEMENTADO]
Exige login (`Authorization: Bearer <token>`). Revoga so a sessao do token usado; outras sessoes da mesma conta continuam validas. Resposta 204 sem corpo. Depois disso, o mesmo token passa a responder 401.

### GET /api/auth/me   (US005)   [IMPLEMENTADO]
Exige login. 200:
```json
{
  "conta": { "id": "5a139884-502b-43b7-ab05-bbcb481e4875", "tipo": "PF", "nome": "Maria da Silva", "email": "maria@exemplo.com" },
  "vendedor": { "estado": null },
  "expiraEm": "2026-10-09T03:30:00Z"
}
```
`vendedor.estado` pode ser `null`, `PENDENTE`, `HABILITADO`, `REJEITADO` ou `SUSPENSO`. Nao devolve `telefone`. Para conta PJ devolve tambem `verificacao`: `{ "protocol": "<uuid>", "tipo": "CADASTRO_PJ", "estado": "RASCUNHO" }` (ausente ou `null` em conta PF).

## 4. Perfil   (US008)   [IMPLEMENTADO]

### GET /api/perfil
Exige login. 200: `id`, `tipo`, `nome`, `email`, `telefone`, `estado` e a lista `enderecos` (`rotulo`, `logradouro`, `numero`, `complemento`, `bairro`, `municipio`, `uf`, `cep`, `pais`, `referenciaAcesso`, `principal`).
* PF: acrescenta `cpf`.
* PJ: acrescenta `razaoSocial`, `nomeFantasia`, `cnpj` e a lista `representantes` (`id`, `nome`, `cpf`, `vinculo`, `inicioVigencia`, `fimVigencia`).

### PATCH /api/perfil
Exige login. Corpo com qualquer combinacao de `name`, `phone`, `cpf`, `avatarUrl`, `address` e `seller` (so o que for enviado muda; nenhum campo de topo pode ser `null`; corpo vazio da 422). Tambem aceita `account` com `nome`, `telefone`, `cpfCnpj` e `avatarUrl`. Telefone no formato `+55DDDNUMERO`. O `contaId` vem sempre do token. Gera evento de auditoria.
* `avatarUrl`: so aceita link `http` ou `https` (maximo 500 caracteres). Outros formatos, como `javascript:` e `data:`, dao 422.
* `address`: se a conta ja tem endereco principal, so os campos enviados mudam. Se ainda nao tem, e preciso enviar `cep`, `logradouro`, `numero`, `bairro`, `cidade` e `uf`; faltando algum, 422 com `campos` indicando quais, e nada e gravado.
* `cpf`: so pode ser gravado se a conta ainda nao tiver CPF; depois disso, tentar trocar da 422 `DOCUMENTO_PROTEGIDO`.
* Para PJ, `name` altera a razao social diretamente nesta versao. [DECIDIR] se passara por `alteracao_cadastral`.
Resposta 200: o perfil atualizado, com `message` e `conta` (`id`, `tipo`, `nome`, `email`).

### PATCH /api/perfil/email
Exige login. Corpo: `{ "novoEmail": "novo@exemplo.com", "senhaAtual": "..." }`.
* 422 com `campos.senhaAtual` se a senha atual estiver errada (nao e 401, para o front nao deslogar o usuario); 409 se o email ja pertence a outra conta; 422 se o email for invalido.
* Se o email enviado ja for o da conta, responde 200 sem alterar nada.
* Depois de 5 senhas atuais erradas em 15 minutos, responde 429 `MUITAS_TENTATIVAS` ate a janela passar. Senha certa zera a contagem.
* Ao trocar o email, todas as outras sessoes da conta sao revogadas; a sessao que fez a troca continua valida.
Resposta 200: `{ "message": "Email atualizado com sucesso.", "email": "novo@exemplo.com" }`.
Observacao: o contrato antigo previa a troca de email dentro do `PATCH /api/perfil`; ficou em rota separada. [DECIDIR] com Pedro.

Campos sensiveis (CPF, CNPJ) nao mudam por aqui. [DECIDIR] com Felipe e cliente: alteracao direta ou via `alteracao_cadastral`?

## 5. Vendedor   (US004)   [IMPLEMENTADO]

### POST /api/vendedor/habilitacao
Exige login. So conta PF (conta PJ recebe 403 `PROIBIDO`). Solicita virar vendedor.

Entrada:
```json
{ "cpf": "52998224725", "possuiTransportadora": false, "observacaoTransportadora": null }
```
`observacaoTransportadora` e opcional (maximo 500 caracteres). Tambem aceita os mesmos nomes em snake_case.
Regras: valida CPF; 409 se o CPF cadastrado na conta for diferente, se o CPF pertencer a outra conta (`campos.cpf`) ou se ja existe habilitacao ativa; grava o CPF, cria a verificacao do tipo HABILITACAO_VENDEDOR e a `habilitacao_vendedor`.
Decisao do grupo (18/10/2026): na Sprint 1 a habilitacao e imediata, sem analise de operador. A conta ja sai `HABILITADO`. A analise por operador fica para uma sprint futura.
Resposta 201: `{ "ok": true, "message": "...", "estado": "HABILITADO", "status": "habilitado", "protocol": "<uuid>" }`.

### GET /api/vendedor/habilitacao
Exige login. 200: `{ "possuiHabilitacao": true, "estado": "HABILITADO", "possuiTransportadora": false, "observacaoTransportadora": null }`. 404 `NAO_ENCONTRADO` se nunca solicitou.

### POST /api/arquivos   (upload de documento) [DECIDIR]
Exige login. `multipart/form-data` com os campos `verificacaoId`, `tipoDocumento` e `arquivo`. Aceita PDF, JPG e PNG ate 10 MB, valida tipo pelo conteudo e nao pelo nome. Resposta 201: `{ "id": "3b7e1d52-6a0c-4f9e-9d14-72c8a5e0b6f1", "nome": "contrato.pdf", "tamanho": 120394 }`. Define onde guardar (disco local ou storage) antes de implementar.

### Guarda para funcoes de vendedor
Qualquer rota futura de venda usa a dependencia `exige_vendedor_habilitado`: responde 403 `PROIBIDO` se a conta nao tiver `habilitacao_vendedor.estado = HABILITADO` com decisao APROVADA do tipo habilitacao.

## 6. Anuncios   (Sprint 2: US010, US011, US012, US014, US015, US018 e US019)   [IMPLEMENTADO]

Formato do formulario do front (Pedro). O front nao manda ids: o backend escolhe o produto pelo tipo.
Rotas do vendedor ficam em `/api/vendedor/anuncios` e exigem vendedor habilitado (sem token: 401; sem habilitacao: 403).
Banco: rode `sql/06_seed_anuncios.sql` e `sql/07_anuncios_formulario.sql`.

### GET /api/categorias   (publica)

Devolve categorias com produtos, o `formulario` de cada uma (`ANIMAL` ou `GRAOS`), `camposObrigatorios`, as `unidades` e o bloco `opcoes`:
`racas`, `finalidades`, `culturas`, `embalagens`, `peneirasCafe` e `subtipos` (por cultura, lista de `{codigo, rotulo}`). O front envia o `codigo`.

### POST /api/vendedor/anuncios   (US010 e US011)

Cria o anuncio ja publicado (`estadoComercial: ATIVO`), ligado ao vendedor do token. Sem rascunho. Resposta 201 com o anuncio.
O campo `categoria` define o formulario. Fotos e video NAO vao aqui: usar a rota de midias (US012). Enviar `fotos` ou `video` da 422.

Comuns: `titulo` (5 a 150), `descricao` (opcional, ate 2000), `cidade`, `uf`, `pricingMode`, `precoTotal` (maior que zero, 2 casas).

`categoria: "ANIMAL"`:
* `especie` (BOVINO), `raca` (da lista; `OUTRA` exige `racaPersonalizada` ate 30), `finalidade` (ENGORDA_ABATE, RECRIA_GARROTES, CRIA_DESMAMA, REPRODUCAO_TOUROS)
* `quantidadeCabecas` (1 a 100000), `pesoMedioKg` (maior que zero), `idadeMeses` (opcional, 0 a 600)
* `pricingMode`: `TOTAL` ou `PER_HEAD` (com `precoPorCabeca` que deve bater com o total)

`categoria: "GRAOS"`:
* `cultura` (SOJA, MILHO, CAFE, TRIGO, OUTRO; OUTRO exige `culturaPersonalizada`), `subtipo` (codigo da cultura; `OUTRO` pode ter `subtipoPersonalizado`)
* `safra` (`AAAA/AAAA+1`, ex 2025/2026), `embalagem` (SACARIA, BIG_BAG, GRANEL), `umidadePercentual` (1 a 50)
* `quantidadeSacas` (sacas de 60 kg), `pesoTotalToneladas` (opcional, deve bater com sacas x 60 / 1000)
* `pricingMode`: `TOTAL` ou `PER_SACK` (com `precoPorSaca` que deve bater com o total)
* `laudoTecnico` (objeto, campos por cultura): cafe exige `cafePeneira` (`cafeCatacaoDefeitos` texto ate 30, `cafePontuacaoSca` 80 a 100); soja `sojaImpurezasPct`, `sojaAvariadosPct`, `sojaQuebradosPct`; milho `milhoImpurezasPct`, `milhoArdidosPct`, `milhoQuebradosPct`; trigo exige `trigoPhKgHl` (`trigoForcaGlutenW`, `trigoFallingNumberSeg`); outro `outroObservacoesLaudo` ate 60. Campos de 0 a 100 nos percentuais. Campo desconhecido: 422.

Erros 422 trazem a chave do campo (ex `laudoTecnico.cafePeneira`, `racaPersonalizada`).

### GET /api/vendedor/anuncios/{id}   (US014)

So o dono (outro vendedor: 403; id inexistente: 404). Devolve os mesmos nomes do formulario para preencher a edicao.

### PATCH /api/vendedor/anuncios/{id}   (US014)

So o dono. Aceita so os campos alterados ou o formulario inteiro (o que veio do GET pode ser reenviado). Tudo e revalidado com as regras da criacao.
* `categoria`, `especie` e `cultura` nao mudam (422). Corpo vazio: 422.
* Trocar o subtipo de cafe (arabica x conilon) troca o produto automaticamente.
* Anuncio `VENDIDO` nao edita (409). `ATIVO` e `PAUSADO` editam. Cada edicao soma 1 em `versao`.

### Resposta do anuncio

Campos do formulario (mesmos nomes) mais `id`, `vendedorId`, `produto {id, nome}`, `estadoComercial`, `versao`, `criadoEm`, `atualizadoEm`, `publicadoEm`, `midias` (`{id, tipo, ordem, capa}`, vazia ate a US012). Animais trazem `precoPorCabeca`; graos trazem `precoPorSaca` e `pesoTotalToneladas`, calculados.

### Fotos e video (US012, Elo)   [IMPLEMENTADO]

`POST /api/vendedor/anuncios/{id}/midias`, multipart, campo `arquivo`. So o dono. Ate 6 fotos (10 MB, jpeg, png, webp) e 1 video (30 MB, mp4, quicktime, webm). A primeira foto vira a capa. O video precisa do `ffprobe` (FFmpeg) instalado no servidor. Excesso de midias: 409. Arquivo invalido: 422.

### Pausar e reativar (US015, Elo)   [IMPLEMENTADO]

`POST /api/vendedor/anuncios/{id}/pausar` (ATIVO para PAUSADO) e `/reativar` (PAUSADO para ATIVO). So o dono. Estado errado: 409. Cada mudanca soma 1 em `versao` e grava auditoria.

### Catalogo publico (US018)   [IMPLEMENTADO]

`GET /api/anuncios`, sem login. So anuncios ATIVOS. Parametros opcionais: `categoria` (ANIMAL ou GRAOS), `cultura`, `uf`, `precoMin`, `precoMax`, `busca` (no titulo), `ordem` (recentes, menor_preco, maior_preco), `pagina` (1 em diante) e `tamanho` (1 a 50, padrao 12).
Resposta: `{itens, pagina, tamanho, total}`. Cada item: `id`, `titulo`, `categoria`, `produto`, `cidade`, `uf`, `precoTotal`, `pricingMode`, `publicadoEm`, `capa` (`{id, url}` ou `null`) e, por tipo, `quantidadeCabecas` e `precoPorCabeca` (animais) ou `cultura`, `quantidadeSacas` e `precoPorSaca` (graos).

### Detalhe publico (US019)   [IMPLEMENTADO]

`GET /api/anuncios/{id}`, sem login. Mesmos campos do anuncio do vendedor, sem `vendedorId`, mais `vendedor {nome}` e `url` em cada midia. Anuncio pausado, vendido ou inexistente: 404.

### Arquivo da midia   [IMPLEMENTADO]

`GET /api/midias/{id}`, sem login. Devolve a foto ou o video (com o tipo correto) so se o anuncio estiver ATIVO. O front usa a `url` que vem na capa e nas midias.

## 6A. Chat, notificacoes, perfil publico e administrador (Sprint 4)

Todas as rotas desta secao exigem login, exceto onde estiver escrito "sem login". Os ids sao UUID reais do banco: os ids de mock do navegador (`chat_...`, `notif_...`) nao funcionam, e o conteudo do localStorage nao e importado.

### Iniciar conversa (US-028)   [IMPLEMENTADO]

`POST /api/anuncios/{anuncioId}/conversas`, sem corpo. O comprador e a conta do token e o vendedor e o dono do anuncio; qualquer `compradorId` ou `vendedorId` enviado e ignorado.
* 201 quando cria. 200 quando a conversa desse par anuncio/comprador ja existia (devolve a mesma, nunca duplica, mesmo com duas requisicoes juntas).
* 403: o vendedor tentando conversar no proprio anuncio, ou conta ADMIN.
* 404: anuncio inexistente, nao ATIVO/LIBERADO ou de vendedor com conta nao ATIVA. Quem ja tem conversa continua recebendo a existente mesmo se o anuncio sair do ar.

`GET /api/anuncios/{anuncioId}/conversa`: a conversa que o usuario logado ja tem como comprador nesse anuncio. 404 se ainda nao existe. Serve de ponto de entrada no detalhe do anuncio (abrir a existente ou mostrar a tela de primeira mensagem).

`GET /api/conversas?pagina=1&tamanho=20` (tamanho de 1 a 50): conversas em que a conta e comprador ou vendedor, da atividade mais recente para a mais antiga. Resposta `{itens, pagina, tamanho, total}`.

`GET /api/conversas/{conversaId}`: so participantes. Quem nao participa recebe 404, igual a conversa inexistente.

Formato da conversa:
```
{ id, meuPapel: "COMPRADOR" | "VENDEDOR",
  anuncio: { id, titulo, precoTotal, categoria: "ANIMAL"|"GRAOS", cidade, uf, estadoComercial, imagemUrl },
  comprador: { id, nome, avatarUrl },
  vendedor: { id, nome, avatarUrl, nomePropriedade },
  criadoEm, atualizadoEm,
  ultimaMensagem: null | { id, texto (ate 140 caracteres), remetenteId, temAnexo, criadoEm },
  naoLidas: numero de mensagens recebidas ainda nao lidas }
```
Titulo, preco, imagem e nomes sao lidos do anuncio e das contas a cada consulta, nada e copiado para a conversa. `imagemUrl` so abre enquanto o anuncio estiver ATIVO.

**Mudanca no detalhe publico (US019):** `GET /api/anuncios/{id}` agora traz `vendedor { id, nome, avatarUrl, nomePropriedade }`. O `id` e o da conta do vendedor, usado para iniciar conversa e abrir o perfil publico. Continua sem `vendedorId` solto e sem email ou telefone.

### Enviar mensagem (US-029)   [IMPLEMENTADO]

`POST /api/conversas/{id}/mensagens`, corpo `{"id"?: uuid, "texto": string}`. Exige login e ser participante (senão 404).

* Remetente = conta da sessão; destinatário = o outro participante. Qualquer `remetenteId` ou `conversaId` no corpo é ignorado.
* Texto: aparado, 1 a 2000 caracteres (422 com `campos.texto`).
* `id` opcional: reenviar o mesmo `id` com o mesmo conteúdo devolve a mensagem já gravada (200, sem duplicar mensagem nem notificação); mesmo `id` com outro conteúdo, conversa ou remetente dá 409.
* Anúncio `VENDIDO` ou `CANCELADO`: envio 409, leitura continua liberada. `PAUSADO` aceita envio.
* Cria a notificação `CHAT_MESSAGE` do destinatário na mesma transação: link `/negociacoes/{conversaId}`, `chave_evento = mensagem:{id}`, título com o nome do remetente e resumo curto do texto.
* Resposta 201: `{id, conversaId, remetenteId, remetenteNome, remetenteAvatarUrl, texto, anexos: [], criadoEm, lida, lidaEm}`.

`POST /api/anuncios/{id}/conversas` aceita agora corpo opcional `{"id"?, "texto"?}`. Com `texto`, abre a conversa e envia a primeira mensagem em uma transação só (201 se criou a conversa, 200 se já existia) e a resposta traz `mensagem`. Sem corpo, o comportamento da US-028 não muda.

### Listar mensagens (US-029)   [IMPLEMENTADO]

`GET /api/conversas/{id}/mensagens?limite=50&antes=<id>&depois=<id>`

* Ordem cronológica (mais antiga primeiro). Sem cursor: as mais recentes. `antes` carrega histórico, `depois` busca novas (polling). Os dois juntos dão 422; cursor de outra conversa dá 404. `limite` de 1 a 100.
* Resposta: `{itens, temMaisAntigas, temMaisRecentes}`. Listar não marca nada como lido.

### Marcar como lidas (US-029)   [IMPLEMENTADO]

`POST /api/conversas/{id}/lidas` marca só as mensagens recebidas ainda não lidas (a primeira data de leitura é preservada). Resposta `{"marcadas": n}`. Ler mensagens e ler notificação são ações separadas.

### Anexos no chat (US-030)   [IMPLEMENTADO]

`POST /api/conversas/{id}/mensagens/anexos` (multipart). Campos: `arquivos` (1 a 5), `texto` opcional, `id` opcional (idempotência, igual à US-029). Com anexo o texto pode ficar vazio.

* Aceita imagem JPEG, PNG, WEBP e PDF, até 10 MB cada. O tipo vem do conteúdo real do arquivo; extensão e Content-Type enviados não valem. Inválido, vazio, corrompido ou grande dá 422 e nada é gravado.
* Mesmas regras de acesso da mensagem: só participante (404), anúncio VENDIDO/CANCELADO dá 409. Se algo falha, mensagem, registros e arquivos físicos são desfeitos juntos.
* Reenvio com o mesmo `id`, texto e arquivos devolve a mensagem (200); com outro conteúdo, 409.
* Resposta e itens de `GET .../mensagens` trazem `anexos: [{id, nomeOriginal, mimeType, tamanhoBytes, tipo: "IMAGEM"|"DOCUMENTO"}]`. Sem URL fixa.
* A notificação do destinatário avisa que chegou anexo, sem expor nome do arquivo.

`GET /api/conversas/{id}/anexos/{arquivoId}/link` (login, só participantes) devolve `{url, expiraEm, validadeSegundos: 300}`. A `url` (`/api/anexos/{token}`) abre sem Authorization, serve para `<img src>` ou nova aba, expira em 5 minutos e é assinada: link expirado, adulterado ou de arquivo removido responde sempre 404. Peça um link novo quando for abrir o anexo. Em produção defina `ANEXO_SECRET` no ambiente.

### Notificações e pendências (US-031)   [IMPLEMENTADO]

Todas exigem login e só enxergam a própria conta. Notificação de outra conta dá 404.

* `GET /api/notificacoes?filtro=TODAS|NAO_LIDAS|NEGOCIACOES|LOTES_DOCUMENTOS&pagina=1&tamanho=20` (tamanho 1 a 50). Mais recentes primeiro. `NEGOCIACOES` = mensagens; `LOTES_DOCUMENTOS` = documentos e favoritos. Resposta: `{itens, pagina, tamanho, total, naoLidas}`, onde `naoLidas` é o total geral da conta, não depende do filtro.
* Item: `{id, tipo, titulo, mensagem, linkDestino, lida, lidaEm, criadoEm}`. Tipos: `CHAT_MESSAGE`, `DOCUMENT_REQUEST`, `DOCUMENT_APPROVED`, `DOCUMENT_REJECTED`, `FAVORITE_CLOSED`, `FAVORITE_PAUSED`.
* `GET /api/notificacoes/nao-lidas` devolve `{naoLidas}` (selo do sino, leve para polling).
* `POST /api/notificacoes/{id}/lida` marca uma (200 com a notificação e `naoLidas`). Repetir não muda a data da primeira leitura.
* `POST /api/notificacoes/lidas` marca todas: `{marcadas, naoLidas: 0}`.
* `linkDestino` é sempre rota interna do app (pode ter `?consulta` e `#âncora`) e serve só para navegar: abrir o link não dá acesso ao recurso. Ler a notificação não marca mensagens do chat como lidas.

Quando o servidor cria notificações (na mesma transação do evento, sem repetir):

* Nova mensagem no chat: avisa o outro participante, link `/negociacoes/{conversaId}`.
* Solicitação de documentos: avisa o vendedor (`DOCUMENT_REQUEST`, link `/anuncios/{id}#heading-documentacao`).
* Vendedor aprova ou recusa: avisa o comprador (`DOCUMENT_APPROVED` ou `DOCUMENT_REJECTED`).
* Anúncio pausado, vendido ou cancelado: avisa quem favoritou (`FAVORITE_PAUSED` ou `FAVORITE_CLOSED`, link `/favoritos`), exceto o dono. Reativar não avisa.

### Localização aproximada do anúncio (US-033)   [IMPLEMENTADO]

`GET /api/anuncios/{id}/localizacao` (público, sem login). Anúncio pausado, encerrado, bloqueado ou inexistente dá 404.

```json
{"anuncioId": "...", "cidade": "Campinas", "uf": "SP", "regiaoAproximada": "Polo de Campinas",
 "aproximada": true, "coordenadas": null}
```

* Só município, UF e região. `coordenadas` vem `null` quando não há ponto publicado; quando há, vem `{latitude, longitude, precisaoMetros}`.
* Um ponto só é publicado se o raio de incerteza for de 1000 m ou mais; pontos mais precisos são omitidos para não identificar a propriedade.
* O endereço de retirada (rua, número, CEP, referência, coordenada exata) nunca aparece, nem aqui nem no detalhe do anúncio.
* O servidor não geocodifica: o mapa continua sendo montado no front a partir de `cidade` e `uf`.

### Perfil público de outra conta (US-035)   [IMPLEMENTADO]

`GET /api/perfis/{contaId}` é aberto a visitantes. Aceita Bearer opcional: token ausente ou inválido é tratado como visitante, sem erro.

```json
{"id": "...", "tipo": "PF", "nome": "...", "avatarUrl": null, "membroDesde": "...",
 "vendedor": {"nomePropriedade": "...", "bio": "...", "cidade": "...", "uf": "SP", "categorias": ["Boi gordo"],
              "possuiTransporte": true, "seloVerificado": false, "lotesAtivos": 3, "telefoneComercial": null},
 "reputacao": {"media": null, "totalAvaliacoes": 0}, "avaliacoes": []}
```

* `vendedor` é `null` para quem não é vendedor habilitado, e também para vendedor suspenso ou banido (o perfil básico continua).
* `telefoneComercial` só vem preenchido para quem está logado; visitante recebe `null`. Telefone de recuperação, e-mail, documentos, CAR, inscrição estadual, endereço e dados de verificação nunca aparecem.
* `nome` e `avatarUrl` seguem a mesma regra do chat e do login. Conta inexistente, suspensa, encerrada ou administrativa dá 404.
* `reputacao` e `avaliacoes` já estão no contrato, mas vêm vazios: ainda não existe tabela de avaliações.
* O perfil não traz localização fixa da conta; a cidade e a UF são as da propriedade, quando vendedor.
* Vitrine do produtor: `GET /api/anuncios?vendedorId=<id>` devolve só os lotes visíveis dele, com o mesmo formato e paginação do catálogo. O `id` do vendedor vem no detalhe do anúncio (`vendedor.id`) e na conversa.

### Ficha de contas para moderação (US-044)   [IMPLEMENTADO]

Só contas administrativas (sem token 401, conta comum 403). Exige a migration `13_sprint4_admin_permissoes.sql`.

* `GET /api/admin/produtores?busca=&estado=HABILITADO|SUSPENSO|BANIDO&revisado=true|false&pagina=1&tamanho=20` lista contas com habilitação de vendedor (PF e PJ), mais recentes primeiro. Busca por nome, propriedade ou e-mail. Item: `{id, tipoDocumento: "CPF"|"CNPJ", nome, farmName, documento (mascarado), cidade, uf, dataEntrada, estado, revisadoPeloAdmin}`.
* `GET /api/admin/produtores/{contaId}` devolve a ficha completa com os nomes de campo da ficha do front: `id, tipoDocumento, isPJ, nome, documento, email, telefone, avatarUrl, dataEntrada, estado, motivoPunicao, suspensoAte, banidoEm, revisadoPeloAdmin, auditadoEm, auditadoPor, observacoesAuditoria, farmName, bio, endereco {cep, logradouro, numero, complemento, bairro, cidade, uf}, hasOwnTransport, seloVerificado, categories, totalAnuncios, anunciosAtivos, anunciosPausados, anunciosBloqueados, representante {nome, cpf, vinculo} (só PJ), documentos [{id, tipo, status, motivoRecusa, enviadoEm, atualizadoEm, novaVersao}], historicoPunicoes [{id, tipo, motivo, prazoDias, suspensoAte, data, autor}]`.
* `PATCH /api/admin/produtores/{contaId}/auditoria` com `{revisado: bool, observacoes?: string (até 2000)}` registra a revisão interna (quem e quando). Devolve `{revisadoPeloAdmin, auditadoEm, auditadoPor, observacoesAuditoria}`.
* `estado` é derivado: `BANIDO` se banida; `SUSPENSO` se a conta está suspensa ou dentro do prazo de suspensão; senão `HABILITADO`.
* A lista mascara o documento; o dado completo só vem na ficha. Cada consulta de ficha e cada revisão gravam um evento de auditoria (`ADMIN_CONSULTA_FICHA`, `ADMIN_AUDITORIA_CONTA`). A ficha nunca traz hash de senha, PIN, token nem o telefone de recuperação.
* Conta que não é produtor (sem habilitação), administrativa ou inexistente dá 404.
* Os erros destas rotas seguem o formato padrão `{erro: {codigo, mensagem, campos}}`.

### Sprint 5: recuperação, distância, frete, selo, denúncia e moderação   [IMPLEMENTADO]

Exige a migration `14_sprint5.sql`. Erros no formato padrão `{erro: {codigo, mensagem, campos}}`.

**US-007 recuperação de acesso (público)**

* `POST /api/auth/esqueci-senha` com `{email}` devolve sempre `200 {ok: true, mensagem}`, com a mesma resposta para e-mail cadastrado ou não. Limite de tentativas por e-mail e por IP (429). Cada pedido novo invalida o link anterior. Só contas ativas PF e PJ recebem o link.
* `POST /api/auth/redefinir-senha` com `{token, novaSenha}` (aceita também `password`). Troca a senha, encerra todas as sessões e devolve `200 {ok: true, mensagem}`. Token inventado, expirado ou já usado dá `400 TOKEN_INVALIDO`. Senha curta dá 422.
* O link vale `RECUPERACAO_MINUTOS` (padrão 30) e aponta para `FRONTEND_URL/recuperar-senha?token=...`. O banco guarda só o digest do token. O link é enviado por e-mail via SMTP quando `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` e `SMTP_FROM` estão no `.env` (veja `.env.example`). Sem `SMTP_HOST`, o link só aparece no log do servidor, para desenvolvimento. Falha de envio não muda a resposta da API.

**US-022 distância no catálogo (público)**, parâmetros novos em `GET /api/anuncios`

* `origemUf` sozinho filtra pela UF do lote. `origemCidade` com `origemUf` ativa a distância municipal. `raio` em km (maior que 0, até 20000, inclusivo) só vale com a cidade. `ordem=menor_distancia` ordena por km, com lotes sem coordenada por último. Sem origem conhecida, `menor_distancia` cai em `recentes` e nada dá erro.
* Cada item traz `distanciaKm` (inteiro) quando há origem conhecida, e a resposta traz `origemConhecida: bool`. Com raio ativo, lotes sem coordenada ficam de fora. O endereço de retirada nunca aparece.

**US-041 simulação de frete (exige login)**

* `POST /api/anuncios/{id}/frete` com `{modalidade: "FOB"|"SAFRALOG", destinoCidade, destinoUf}`. FOB é retirada na origem: total 0 e `quote: null`. SafraLog exige cidade e UF de destino conhecidas e o servidor recalcula tudo, sem aceitar valor do cliente. Grava a última simulação por comprador e anúncio.
* Resposta: `{anuncioId, modalidade, destinoCidade, destinoUf, valorTotalFrete, quote, atualizadoEm}`. Em `quote`: `transportadora, distanciaGeodesicaKm, distanciaRodoviariaKm, tipoVeiculo, numeroViagens, custoBaseViagens, margemOperacional, freteOperacional, seguroCarga, taxaPlataforma, valorTotalFrete, prazoEstimado, impactoUnitario, unidadeImpacto, pisoMinimoAplicado`.
* `GET /api/anuncios/{id}/frete` devolve a última simulação do usuário, ou `null`.
* 403 para conta administrativa e para o dono do anúncio. 404 para anúncio inexistente ou fora do ar. Não gera pedido nem cobrança.

**US-036 selo de vendedor verificado (só ADMIN)**

* `POST /api/admin/produtores/{contaId}/selo` devolve 201 `{seloVerificado: true, seloVerificadoEm, seloVerificadoPor}`. Só vendedor habilitado e sem banimento. Conceder duas vezes dá 409. Audita (`ADMIN_SELO_CONCEDIDO`) e notifica o vendedor (`VERIFIED_BADGE_GRANTED`).
* `DELETE /api/admin/produtores/{contaId}/selo` revoga e devolve `{seloVerificado: false, revogadoEm}`. Audita (`ADMIN_SELO_REVOGADO`). Não notifica.
* O selo é por período: revogar fecha o período e uma nova concessão abre outro. Leitura pública: `hasVerifiedBadge` em cada item do catálogo e no detalhe, `seloVerificado` em `vendedor` no detalhe e no perfil público. A ficha admin traz `seloVerificado`, `seloVerificadoEm` e `seloVerificadoPor`.

**US-037 denúncia de anúncio (exige login)**

* `POST /api/anuncios/{id}/denuncias` com `{categoria, descricao?}` devolve 201 `{id, protocolo, anuncioId, categoria, status, criadoEm, mensagem}`. Protocolo `DEN-AAAA-XXXXXXXX`. Descrição até 600 caracteres e mínimo de 15 para `OUTRO` e `SUSPEITA_FRAUDE`.
* Regras: administrador 403, anúncio próprio 403, anúncio inexistente ou rascunho 404, anúncio que não está ativo e liberado 409, denúncia aberta da mesma conta no mesmo anúncio 409 (com o protocolo existente). Depois de concluída, a conta pode denunciar de novo.
* `GET /api/anuncios/{id}/denuncias/minha` devolve a denúncia aberta do usuário ou `null`.

**US-038 moderação de denúncias (só ADMIN)**

* `GET /api/admin/denuncias?filtro=ABERTAS|PROCEDENTES|IMPROCEDENTES|TODAS&pagina=1&tamanho=20` (tamanho até 50). Devolve `{itens, pagina, tamanho, total, totalAbertas}`. Abertas vêm das mais antigas para as mais novas, as demais das mais novas.
* `GET /api/admin/denuncias/{id}` traz: `id, protocolo, anuncioId, anuncioTitulo, vendedorId, vendedorNome, farmName, denuncianteId, denuncianteNome, categoria, descricao, status, criadoEm, analisadoEm, analisadoPor, decisaoModeracao, anuncioEstadoComercial, anuncioEstadoModeracao`.
* `POST /api/admin/anuncios/{id}/denuncias/em-analise` passa as pendentes para `EM_ANALISE`. Continuam abertas.
* `POST /api/admin/anuncios/{id}/denuncias/decisao` com `{acao: "DESCARTAR"|"PAUSAR"|"BLOQUEAR", motivo (5 a 600)}`. A decisão vale para todas as denúncias abertas do anúncio, numa transação só. DESCARTAR encerra como improcedente e não mexe no anúncio. PAUSAR muda o estado comercial para `PAUSADO`. BLOQUEAR muda o estado de moderação para `BLOQUEADO` e preserva o estado comercial. Sem denúncia aberta dá 409.
* Resposta: `{anuncioId, acao, decisao, denuncias: [{id, protocolo, status}], anuncioEstadoComercial, anuncioEstadoModeracao}`. Audita `ADMIN_DENUNCIA_DECIDIDA`. Procedente notifica o vendedor (`AD_MODERATED`) e cada denunciante (`REPORT_RESOLVED`). Improcedente não notifica ninguém.

**Pontos para alinhar com o front (Pedro)**

1. O front ainda usa armazenamento local para denúncia, moderação, selo e frete. Falta trocar pelas rotas acima.
2. Coordenadas desconhecidas: o front exclui o lote mesmo sem raio, o back só exclui com raio ativo (como a modelagem).
3. Frete: "vendedor usa transporte próprio" e "registrar valor no pedido" não existem no back, porque ainda não há pedido.
4. Revogar selo não notifica, pois o front não tem esse tipo. Decisão improcedente não notifica o denunciante, como no front.
5. Decisão por anúncio (todas as denúncias abertas), como o painel do front. A modelagem fala em uma linha por decisão.
6. O e-mail de recuperação sai por SMTP e depende do `.env` de quem roda o back. O link usa `FRONTEND_URL`, que em desenvolvimento é `localhost` e só abre na máquina de quem roda o sistema.

## Sprint 6: compra e reputacao

Antes de subir: aplicar `sql/15_sprint6.sql` e `sql/16_sprint6_cancelamento.sql`, uma vez cada, como dono do banco. Todas as rotas exigem login.

**Carrinho (US039)**

* `GET /api/carrinho`: `{itens: [{anuncioId, adicionadoEm, disponivel, snapshot, frete}], total}`.
* `POST /api/carrinho/{anuncioId}`: 201 novo, 200 repetido, 403 proprio anuncio, 409 indisponivel.
* `DELETE /api/carrinho/{anuncioId}`.
* Frete: continua em `POST /api/anuncios/{id}/frete`. Sem simulacao vale FOB.
* O preco mostrado e sempre o atual (o banco nao guarda preco no carrinho).

**Pedidos (US040)**

* `POST /api/pedidos`, corpo opcional `{precosEsperados: {anuncioId: preco}}`. Um pedido por lote, 30 min, maximo 2 aguardando pagamento, tudo ou nada (409).
* `GET /api/pedidos?papel=comprador|vendedor` e `GET /api/pedidos/{id}`: formato `Order` do front.
* `POST /api/pedidos/{id}/cancelar`.
* Durante a reserva o vendedor nao edita, pausa, reativa nem encerra o lote (409).
* `fotoCapa` so abre enquanto o anuncio esta ATIVO.

**Pagamento (US043), gateway simulado**

* `POST /api/pedidos/{id}/pagamento` `{bandeira, ultimosQuatro, parcelas, idTentativa?}`.
* Nunca enviar numero completo, validade ou CVV (422). Final `0000` simula recusa (402).
* Sucesso: pedido PAGO, anuncio VENDIDO. So o comprador que pagou segue no chat.

**Entrega (US042)**

* `POST /api/pedidos/{id}/envio` (vendedor, PAGO para EM_TRANSPORTE).
* `POST /api/pedidos/{id}/recebimento` `{observacaoEntrega?}` (comprador, vira CONCLUIDO).
* Divergencia: o card US042 pede confirmacao do vendedor antes do pagamento; o time seguiu banco e front.

**Avaliacao (US034)**

* `POST /api/pedidos/{id}/avaliacoes` `{nota: 1 a 5, comentario?: ate 500}`, uma por parte, so CONCLUIDO.
* `GET /api/pedidos/{id}/avaliacoes/minha`.
* `GET /api/perfis/{contaId}` agora traz `reputacao` e `avaliacoes`.

**Para o front (Pedro)**

1. Carrinho, pedidos, pagamento e avaliacoes ainda usam localStorage.
2. Notificacoes novas: `ORDER_CREATED` e `REVIEW_RECEIVED`.
3. Moderacao que pausa um lote ja reservado nao cancela a reserva; ao expirar, o lote volta a ATIVO. Pendente de decisao.

## 7. Resumo por historia

* US001 (executar de ponta a ponta): `/health`, `/health/db`, CORS, formato de erro, rodar front e back juntos.
* US002 (areas publicas): `GET /api/termos/vigente`, 404 padronizado, rotas publicas sem token.
* US003 (cadastrar conta): `POST /api/auth/register` e `POST /api/auth/register-corporate`.
* US004 (cadastrar-se como vendedor): `POST` e `GET /api/vendedor/habilitacao`, `POST /api/arquivos`, estados da verificacao e da habilitacao.
* US005 (autenticar e proteger): `login`, `logout`, `me`, dependencia `conta_autenticada`, limite de tentativas.
* US008 (editar perfil): `GET` e `PATCH /api/perfil`, `PATCH /api/perfil/email`.
* Sprint 4: US-028 (`POST /api/anuncios/{id}/conversas`, `GET /api/anuncios/{id}/conversa`, `GET /api/conversas`, `GET /api/conversas/{id}`).
* Sprint 4: US-029 (`POST /api/conversas/{id}/mensagens`, `GET /api/conversas/{id}/mensagens`, `POST /api/conversas/{id}/lidas`, primeira mensagem opcional em `POST /api/anuncios/{id}/conversas`).
* Sprint 4: US-030 (`POST /api/conversas/{id}/mensagens/anexos`, `GET /api/conversas/{id}/anexos/{arquivoId}/link`, `GET /api/anexos/{token}`).
* Sprint 4: US-031 (`GET /api/notificacoes`, `GET /api/notificacoes/nao-lidas`, `POST /api/notificacoes/{id}/lida`, `POST /api/notificacoes/lidas`; avisos criados por chat, documentos e favoritos).
* Sprint 4: US-033 (`GET /api/anuncios/{id}/localizacao`).
* Sprint 4: US-035 (`GET /api/perfis/{contaId}`, filtro `vendedorId` em `GET /api/anuncios`).
* Sprint 4: US-044 (`GET /api/admin/produtores`, `GET /api/admin/produtores/{contaId}`, `PATCH /api/admin/produtores/{contaId}/auditoria`).
* Sprint 5: US-007 (`POST /api/auth/esqueci-senha`, `POST /api/auth/redefinir-senha`), US-022 (`origemUf`, `origemCidade`, `raio`, `ordem=menor_distancia` em `GET /api/anuncios`), US-041 (`POST` e `GET /api/anuncios/{id}/frete`), US-036 (`POST` e `DELETE /api/admin/produtores/{contaId}/selo`), US-037 (`POST /api/anuncios/{id}/denuncias`, `GET /api/anuncios/{id}/denuncias/minha`), US-038 (`GET /api/admin/denuncias`, `GET /api/admin/denuncias/{id}`, `POST /api/admin/anuncios/{id}/denuncias/em-analise`, `POST /api/admin/anuncios/{id}/denuncias/decisao`).
* Sprint 2: US010 e US011 (`POST /api/vendedor/anuncios`, `GET /api/categorias`), US012 (`/midias`), US014 (`GET` e `PATCH /api/vendedor/anuncios/{id}`), US015 (`/pausar` e `/reativar`), US018 (`GET /api/anuncios`) e US019 (`GET /api/anuncios/{id}`).

## 8. Decisoes em aberto

1. Registro devolve sessao ou manda para o login? (decidido: devolve)
2. Upload de documentos PJ: dois passos, como proposto? Onde guardar os arquivos?
3. Role administrativa para as decisoes de verificacao, ex: `safra_admin` (Felipe). O seed de termo e operador de teste ja existe em `sql/03_seed_dev.sql`.
4. Valores oficiais dos enums de estado e colunas para `vinculo` e `naturezaJuridica` (Felipe).
5. Regra PJ de compra e venda (cliente).
6. Alteracao de CPF e CNPJ: direta ou via `alteracao_cadastral`?
7. Todo cadastro PJ ja nasce com habilitacao de vendedor PENDENTE. Confirmar com o cliente.
8. Campos de cada lote (animais e graos/cafe), unidades e produtos iniciais (front e cliente).
9. Anuncio nasce publicado, sem rascunho, nesta sprint. Confirmar com o cliente.
