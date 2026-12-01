-- SafraDireta / Sprint 4 (US-044): permissao do papel da API sobre o historico de punicoes.
-- A tabela nasceu na migration 08, depois do GRANT geral da 02, e ficou sem permissao: a ficha do
-- administrador nao conseguia ler o historico e o registro de suspensao nao conseguia gravar.
-- Executar como proprietario. Sem UPDATE e sem DELETE: o historico e so de acrescimo.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'safra_app') THEN
        RAISE EXCEPTION 'Papel safra_app nao existe';
    END IF;
END
$$;

GRANT SELECT, INSERT ON safradireta.historico_punicao TO safra_app;
