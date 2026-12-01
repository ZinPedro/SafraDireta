-- SafraDireta / Sprint 4: permissoes do papel da API para as tabelas novas.
-- Executar como proprietario, depois de 12_sprint4_chat_notificacoes.sql.
-- Sem DELETE e sem edicao de mensagens: a API so le, insere e atualiza atividade/leitura.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safra_app') THEN
        RAISE EXCEPTION 'Papel safra_app nao existe';
    END IF;
END
$$;

GRANT SELECT, INSERT ON safradireta.conversa TO safra_app;
GRANT UPDATE (atualizado_em) ON safradireta.conversa TO safra_app;

GRANT SELECT, INSERT ON safradireta.mensagem TO safra_app;
GRANT UPDATE (lida_em) ON safradireta.mensagem TO safra_app;

GRANT SELECT, INSERT ON safradireta.mensagem_anexo TO safra_app;

GRANT SELECT, INSERT ON safradireta.notificacao TO safra_app;
GRANT UPDATE (lida_em) ON safradireta.notificacao TO safra_app;
