BEGIN;
SET LOCAL search_path = safradireta, pg_catalog;

-- Uma concessão por período. A revogação preserva quem concedeu o selo.
CREATE TABLE selo_vendedor (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    vendedor_id uuid NOT NULL REFERENCES habilitacao_vendedor(conta_id),
    concedido_por uuid NOT NULL REFERENCES conta(id),
    concedido_em timestamptz NOT NULL DEFAULT now(),
    revogado_por uuid REFERENCES conta(id),
    revogado_em timestamptz,
    CHECK ((revogado_por IS NULL) = (revogado_em IS NULL)),
    CHECK (revogado_em >= concedido_em)
);
CREATE UNIQUE INDEX selo_vendedor_vigente ON selo_vendedor(vendedor_id)
    WHERE revogado_em IS NULL;

CREATE TABLE denuncia_anuncio (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    protocolo text NOT NULL UNIQUE,
    anuncio_id uuid NOT NULL REFERENCES anuncio(id),
    denunciante_id uuid NOT NULL REFERENCES conta(id),
    categoria text NOT NULL CHECK (categoria IN ('SUSPEITA_FRAUDE','FOTOS_ENGANOSAS',
        'LOTE_JA_VENDIDO','LOCALIZACAO_FALSA','DOCUMENTACAO_SUSPEITA','CONTEUDO_INADEQUADO','OUTRO')),
    descricao text NOT NULL DEFAULT '',
    status text NOT NULL DEFAULT 'PENDENTE' CHECK (status IN
        ('PENDENTE','EM_ANALISE','PROCEDENTE','IMPROCEDENTE')),
    criado_em timestamptz NOT NULL DEFAULT now(),
    analisado_por uuid REFERENCES conta(id),
    analisado_em timestamptz,
    decisao_moderacao text,
    CHECK (length(descricao) <= 600),
    CHECK (categoria NOT IN ('OUTRO','SUSPEITA_FRAUDE') OR length(trim(descricao)) >= 15),
    CHECK (CASE WHEN status IN ('PROCEDENTE','IMPROCEDENTE')
        THEN analisado_por IS NOT NULL AND analisado_em IS NOT NULL AND decisao_moderacao IS NOT NULL
        ELSE decisao_moderacao IS NULL END)
);
CREATE UNIQUE INDEX denuncia_aberta_por_conta ON denuncia_anuncio(anuncio_id, denunciante_id)
    WHERE status IN ('PENDENTE','EM_ANALISE');
CREATE INDEX denuncia_fila ON denuncia_anuncio(status, criado_em, id);

CREATE TABLE cotacao_frete (
    comprador_id uuid NOT NULL REFERENCES conta(id),
    anuncio_id uuid NOT NULL REFERENCES anuncio(id),
    modalidade text NOT NULL CHECK (modalidade IN ('FOB','SAFRALOG')),
    destino_cidade text,
    destino_uf varchar(2),
    valor_total_frete numeric(18,2) NOT NULL CHECK (valor_total_frete >= 0),
    memoria_calculo jsonb,
    atualizado_em timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (comprador_id, anuncio_id),
    CHECK (CASE WHEN modalidade = 'FOB' THEN valor_total_frete = 0 AND memoria_calculo IS NULL
        ELSE destino_cidade IS NOT NULL AND destino_uf IS NOT NULL AND memoria_calculo IS NOT NULL
             AND jsonb_typeof(memoria_calculo) = 'object' END)
);

-- Uma linha por conta. Reemitir substitui o digest anterior.
CREATE TABLE recuperacao_acesso (
    conta_id uuid PRIMARY KEY REFERENCES conta(id),
    token_hash text NOT NULL UNIQUE,
    emitido_em timestamptz NOT NULL DEFAULT now(),
    expira_em timestamptz NOT NULL,
    consumido_em timestamptz,
    CHECK (expira_em > emitido_em),
    CHECK (consumido_em IS NULL OR consumido_em BETWEEN emitido_em AND expira_em)
);

-- Mesmas coordenadas municipais e arredondamento inteiro usados no mercado.
CREATE FUNCTION distancia_municipal_km(lat1 double precision, lon1 double precision,
    lat2 double precision, lon2 double precision) RETURNS integer
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT floor(0.5 + 12742 * asin(sqrt(least(1.0,
        sin(radians(lat2-lat1)/2)^2 +
        cos(radians(lat1))*cos(radians(lat2))*sin(radians(lon2-lon1)/2)^2))))::integer
$$;
GRANT SELECT, INSERT ON selo_vendedor, denuncia_anuncio, cotacao_frete, recuperacao_acesso TO safra_app;
GRANT UPDATE (revogado_por, revogado_em) ON selo_vendedor TO safra_app;
GRANT UPDATE (status, analisado_por, analisado_em, decisao_moderacao) ON denuncia_anuncio TO safra_app;
GRANT UPDATE (modalidade, destino_cidade, destino_uf, valor_total_frete, memoria_calculo, atualizado_em)
    ON cotacao_frete TO safra_app;
GRANT UPDATE (token_hash, emitido_em, expira_em, consumido_em) ON recuperacao_acesso TO safra_app;
COMMIT;

