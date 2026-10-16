"""Validação de GTIN/EAN (8, 12, 13 e 14 dígitos) — sem acesso a banco."""
import re


def limpar_gtin(codigo: str) -> str:
    """Remove prefixos de pistola (]C0, ]E0 etc.) e não-dígitos."""
    s = re.sub(r"^\][A-Za-z]\d", "", (codigo or "").strip())
    return re.sub(r"\D", "", s)


def _digito_verificador(digitos: str) -> int:
    total = 0
    for i, c in enumerate(reversed(digitos)):
        total += int(c) * (3 if i % 2 == 0 else 1)
    return (10 - total % 10) % 10


def gtin_valido(codigo: str) -> bool:
    g = limpar_gtin(codigo)
    if len(g) not in (8, 12, 13, 14):
        return False
    if re.match(r"^0+$", g):
        return False
    return _digito_verificador(g[:-1]) == int(g[-1])


def msg_gtin(codigo: str) -> str:
    g = limpar_gtin(codigo)
    if not g:
        return ""
    if len(g) < 8:
        return ""
    if len(g) not in (8, 12, 13, 14):
        return f"O código tem {len(g)} números. O EAN tem 8, 12, 13 ou 14."
    if not gtin_valido(g):
        return "Código inválido: confira os números ou bipe de novo."
    return ""


def eh_interno(codigo: str) -> bool:
    """EAN interno = 13 dígitos começando com 2."""
    g = limpar_gtin(codigo)
    return len(g) == 13 and g[0] == "2"
