-- SafraDireta / Sprint 4 / 21-11-2026
-- Base: dev 5acfe5e, estrutura atual de backend/sql ate migration 11.
-- Executar uma vez como proprietario. Regras de negocio ficam no backend.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE safradireta.conversa (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    anuncio_id uuid NOT NULL REFERENCES safradireta.anuncio(id),
    comprador_id uuid NOT NULL REFERENCES safradireta.conta(id),
    vendedor_id uuid NOT NULL REFERENCES safradireta.conta(id),
    criado_em timestamptz NOT NULL DEFAULT now(),
    atualizado_em timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uq_conversa_anuncio_comprador UNIQUE (anuncio_id, comprador_id)
);
CREATE INDEX ix_conversa_comprador_data
    ON safradireta.conversa(comprador_id, atualizado_em DESC, id);
CREATE INDEX ix_conversa_vendedor_data
    ON safradireta.conversa(vendedor_id, atualizado_em DESC, id);

CREATE TABLE safradireta.mensagem (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversa_id uuid NOT NULL REFERENCES safradireta.conversa(id),
    remetente_id uuid NOT NULL REFERENCES safradireta.conta(id),
    texto text NOT NULL DEFAULT '',
    criado_em timestamptz NOT NULL DEFAULT now(),
    lida_em timestamptz
);
CREATE INDEX ix_mensagem_conversa_data
    ON safradireta.mensagem(conversa_id, criado_em, id);
CREATE INDEX ix_mensagem_remetente ON safradireta.mensagem(remetente_id);

CREATE TABLE safradireta.mensagem_anexo (
    mensagem_id uuid NOT NULL REFERENCES safradireta.mensagem(id),
    arquivo_id uuid NOT NULL REFERENCES safradireta.arquivo(id),
    PRIMARY KEY (mensagem_id, arquivo_id)
);
CREATE INDEX ix_mensagem_anexo_arquivo ON safradireta.mensagem_anexo(arquivo_id);

CREATE TABLE safradireta.notificacao (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conta_id uuid NOT NULL REFERENCES safradireta.conta(id),
    tipo text NOT NULL,
    titulo text NOT NULL,
    mensagem text NOT NULL,
    link_destino text NOT NULL,
    chave_evento text,
    criado_em timestamptz NOT NULL DEFAULT now(),
    lida_em timestamptz,
    CONSTRAINT uq_notificacao_conta_evento UNIQUE (conta_id, chave_evento)
);
CREATE INDEX ix_notificacao_conta_data
    ON safradireta.notificacao(conta_id, criado_em DESC, id);

COMMENT ON COLUMN safradireta.conversa.vendedor_id IS
    'Participante vendedor: backend deve conferir com o anuncio e manter os participantes imutaveis.';
COMMENT ON COLUMN safradireta.mensagem.texto IS
    'Pode ser vazio para mensagem com anexos. Backend exige texto nao vazio ou ao menos um anexo na mesma transacao.';
COMMENT ON COLUMN safradireta.mensagem.lida_em IS
    'Primeira leitura pelo outro participante da conversa individual; preenchida pelo backend.';
COMMENT ON COLUMN safradireta.notificacao.chave_evento IS
    'Chave estavel do evento definida pelo backend para evitar repeticao por destinatario; NULL permite eventos sem chave.';
COMMENT ON COLUMN safradireta.notificacao.link_destino IS
    'Rota interna validada pelo backend; nao concede acesso ao recurso de destino.';
COMMIT;
