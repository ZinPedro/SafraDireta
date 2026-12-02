"""Trecho SQL do selo vigente, sem dependencias, para qualquer vitrine usar sem import circular."""


def selo_vigente_sql(coluna_vendedor: str) -> str:
    """Boolean: ha periodo aberto em selo_vendedor? Expoe so o fato, nunca quem revisou."""
    return (f"EXISTS (SELECT 1 FROM safradireta.selo_vendedor s_v "
            f"WHERE s_v.vendedor_id = {coluna_vendedor} AND s_v.revogado_em IS NULL)")
