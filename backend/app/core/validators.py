"""Validadores de documentos fiscais brasileiros (CPF/CNPJ).

CNPJ alfanumérico — NT 2026.004 da Receita (homologação 15/06/2026,
produção 01/07/2026): 14 posições, 12 primeiras `[A-Z0-9]`, 2 últimas
dígitos (DV). Cálculo do DV usa `ord(ch) - 48` em vez de `int(ch)` —
os números continuam valendo o mesmo (ord('0')==48 → 0, etc.) e as
letras ganham valor 17..42.

CPF segue 11 dígitos. Sequências uniformes ("11111111111") são
inválidas apesar de passarem no cálculo matemático.

Sem dependência externa — funções puras.
"""
from typing import Optional
import re


def _digits_only(valor: Optional[str]) -> str:
    if not valor:
        return ""
    return "".join(ch for ch in valor if ch.isdigit())


def _alfanum_cnpj(valor: Optional[str]) -> str:
    """Normaliza CNPJ: uppercase + mantém só `[A-Z0-9]`.

    Antes do CNPJ alfa, isso aqui era `_digits_only`. Agora, trechos
    tipo `str.isdigit()` ou `re.sub(r"\\D", "")` aplicados a CNPJ
    corrompem o valor (sumiriam as letras). Use esta função em todo
    lugar que normaliza CNPJ do emitente, destinatário e transportador.
    """
    if not valor:
        return ""
    return re.sub(r"[^0-9A-Z]", "", valor.upper())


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
    """Valida CNPJ (numérico OU alfanumérico — NT 2026.004).

    Aceita entrada com ou sem máscara. Retorna False para None, string vazia,
    tamanho ≠ 14, formato inválido ou sequência uniforme.
    """
    cnpj = _alfanum_cnpj(cnpj)
    if len(cnpj) != 14:
        return False
    # Formato: 12 posições alfanuméricas + 2 dígitos (DV)
    if not re.fullmatch(r"[0-9A-Z]{12}\d{2}", cnpj):
        return False
    # Sequência uniforme (todos iguais) é inválida
    if len(set(cnpj)) == 1:
        return False

    # Pesos do primeiro DV
    pesos1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    # Cada char contribui com (ord(ch) - 48). Dígito '0'..'9' => 0..9.
    # Letra 'A'..'Z' => 17..42. Regra oficial da NT 2026.004.
    soma = sum((ord(cnpj[i]) - 48) * pesos1[i] for i in range(12))
    resto = soma % 11
    dv1 = 0 if resto < 2 else 11 - resto
    if dv1 != int(cnpj[12]):
        return False

    # Pesos do segundo DV
    pesos2 = [6] + pesos1
    soma = sum((ord(cnpj[i]) - 48) * pesos2[i] for i in range(13))
    resto = soma % 11
    dv2 = 0 if resto < 2 else 11 - resto
    return dv2 == int(cnpj[13])


def validar_documento(documento: Optional[str]) -> bool:
    """Valida CPF (11 dígitos) ou CNPJ (14 chars alfanuméricos) conforme o tamanho."""
    if not documento:
        return False
    doc_digitos = _digits_only(documento)
    if len(doc_digitos) == 11:
        return validar_cpf(doc_digitos)
    doc_alfanum = _alfanum_cnpj(documento)
    if len(doc_alfanum) == 14:
        return validar_cnpj(doc_alfanum)
    return False


# Alias público (acbr_api importa como `_cnpj_normalize` por consistência histórica)
cnpj_normalize = _alfanum_cnpj
