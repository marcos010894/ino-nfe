"""Validadores de documentos fiscais brasileiros (CPF/CNPJ).

Algoritmo oficial Receita Federal: calcula os dois dígitos verificadores a partir
dos dígitos de base. Rejeita sequências uniformes ("11111111111") que passam no
cálculo matemático mas são inválidas na prática.

Sem dependência externa — funções puras, prontas pra uso em rotas FastAPI,
scripts CLI e testes.
"""
from typing import Optional


def _digits_only(valor: Optional[str]) -> str:
    if not valor:
        return ""
    return "".join(ch for ch in valor if ch.isdigit())


def validar_cpf(cpf: Optional[str]) -> bool:
    """Valida CPF pelo algoritmo dos dois dígitos verificadores.

    Aceita entrada com ou sem máscara. Retorna False para None, string vazia,
    tamanho ≠ 11 ou sequência uniforme (ex: "00000000000").
    """
    cpf = _digits_only(cpf)
    if len(cpf) != 11:
        return False
    if cpf == cpf[0] * 11:
        return False

    # Primeiro DV: Σ(dígito_i * (10 - i)) para i em 0..8
    soma = sum(int(cpf[i]) * (10 - i) for i in range(9))
    resto = (soma * 10) % 11
    dv1 = 0 if resto == 10 else resto
    if dv1 != int(cpf[9]):
        return False

    # Segundo DV: Σ(dígito_i * (11 - i)) para i em 0..9
    soma = sum(int(cpf[i]) * (11 - i) for i in range(10))
    resto = (soma * 10) % 11
    dv2 = 0 if resto == 10 else resto
    return dv2 == int(cpf[10])


def validar_cnpj(cnpj: Optional[str]) -> bool:
    """Valida CNPJ pelo algoritmo dos dois dígitos verificadores.

    Aceita entrada com ou sem máscara. Retorna False para None, string vazia,
    tamanho ≠ 14 ou sequência uniforme (ex: "00000000000000").
    """
    cnpj = _digits_only(cnpj)
    if len(cnpj) != 14:
        return False
    if cnpj == cnpj[0] * 14:
        return False

    # Pesos do primeiro DV
    pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    soma = sum(int(cnpj[i]) * pesos1[i] for i in range(12))
    resto = soma % 11
    dv1 = 0 if resto < 2 else 11 - resto
    if dv1 != int(cnpj[12]):
        return False

    # Pesos do segundo DV
    pesos2 = [6] + pesos1
    soma = sum(int(cnpj[i]) * pesos2[i] for i in range(13))
    resto = soma % 11
    dv2 = 0 if resto < 2 else 11 - resto
    return dv2 == int(cnpj[13])


def validar_documento(documento: Optional[str]) -> bool:
    """Valida CPF (11 dígitos) ou CNPJ (14 dígitos) conforme o tamanho."""
    doc = _digits_only(documento)
    if len(doc) == 11:
        return validar_cpf(doc)
    if len(doc) == 14:
        return validar_cnpj(doc)
    return False
