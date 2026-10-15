"""Processamento da logomarca da empresa (NT 8 do mockup Cadastro v2).

Fluxo:
    bytes do upload → preparar_logo() → (original_png, a4_png, cupom_png, meta)

Algoritmo (idêntico ao sugerido no mockup):
    1. Confere o tipo pelo conteúdo (PIL abre e checa `format in {PNG,JPEG}`).
    2. EXIF transpose (foto de celular rotacionada sai de pé).
    3. RGBA → RGB sobre fundo branco (sem matiz preta na transparência).
    4. Autocrop das bordas brancas via `ImageChops.difference`.
    5. Versão A4 colorida 600×300 — `contain` + `pad` alinhado à esquerda
       (fica no quadro do emitente da DANFE).
    6. Versão cupom 384×120 B&W — serve bobina de 58 mm e 80 mm.
       Logo "chapado" vira threshold; logo com degradê usa Floyd-Steinberg
       (decisão por histograma do canal L — tons médios > 15% → degradê).
    7. Salva o original em PNG também (mantém pra possibilitar re-gerar
       as duas versões futuras sem perder resolução).

Esta função NÃO toca disco — devolve PNGs em bytes pro caller gravar.
"""
from io import BytesIO
from typing import Dict, Tuple

from PIL import Image, ImageChops, ImageOps


MAX_UPLOAD_BYTES = 5 * 1024 * 1024  # 5 MB — igual ao limite do mockup
TAMANHOS_A4 = (600, 300)
TAMANHOS_CUPOM = (384, 120)


class LogoInvalida(ValueError):
    """Erro de validação de logo (tipo, tamanho, formato)."""


def _carregar_e_normalizar(src_bytes: bytes) -> Image.Image:
    if len(src_bytes) > MAX_UPLOAD_BYTES:
        raise LogoInvalida(
            f"Arquivo acima do limite ({MAX_UPLOAD_BYTES // (1024 * 1024)} MB)."
        )
    try:
        img = Image.open(BytesIO(src_bytes))
        img.load()
    except Exception as exc:  # pylint: disable=broad-except
        raise LogoInvalida("Arquivo não é uma imagem válida.") from exc

    if img.format not in ("PNG", "JPEG"):
        raise LogoInvalida("Envie um PNG ou JPG.")

    # EXIF transpose só olha JPEG mesmo, mas é safe em PNG.
    img = ImageOps.exif_transpose(img)

    # Normaliza pra RGBA primeiro (preserva transparência pra cálculo da máscara),
    # depois achata contra branco.
    if img.mode != "RGBA":
        img = img.convert("RGBA")
    fundo = Image.new("RGB", img.size, "white")
    fundo.paste(img, mask=img.split()[3])
    return fundo


def _autocrop_bordas_brancas(img: Image.Image) -> Image.Image:
    """Corta espaço em branco em volta usando difference contra branco puro."""
    branco = Image.new("RGB", img.size, "white")
    diff = ImageChops.difference(img, branco)
    # amplifica + offset pra tolerância anti-ruído de JPEG
    bbox = ImageChops.add(diff, diff, 2.0, -20).getbbox()
    return img.crop(bbox) if bbox else img


def _versao_a4(img: Image.Image) -> Image.Image:
    """DANFE A4 colorida 600×300, alinhada à esquerda."""
    reduzida = ImageOps.contain(img, TAMANHOS_A4, Image.LANCZOS)
    return ImageOps.pad(
        reduzida,
        TAMANHOS_A4,
        color="white",
        centering=(0, 0.5),  # esquerda, vertical centro
    )


def _versao_cupom(img: Image.Image) -> Image.Image:
    """Cupom NFC-e B&W 384×120.

    Decide dithering: histograma do canal L mostra o quanto a imagem tem
    tons médios. Logo chapado → threshold (traço nítido). Logo com degradê
    → Floyd-Steinberg (preserva impressão de meio-tom em bobina térmica).
    """
    reduzida = ImageOps.contain(img, TAMANHOS_CUPOM, Image.LANCZOS).convert("L")
    reduzida = ImageOps.autocontrast(reduzida, cutoff=1)

    hist = reduzida.histogram()
    total_pixels = reduzida.width * reduzida.height
    tons_medios = sum(hist[60:196]) / total_pixels if total_pixels else 0

    if tons_medios > 0.15:
        # degradê → dithering do Pillow (default do convert('1') é Floyd-Steinberg)
        monocromatica = reduzida.convert("1")
    else:
        # chapado → threshold rígido
        monocromatica = reduzida.point(lambda p: 255 if p > 160 else 0).convert("1")

    # Centraliza em 384×120 pra impressora não cortar nada
    return ImageOps.pad(monocromatica, TAMANHOS_CUPOM, color=1, centering=(0.5, 0.5))


def _para_png_bytes(img: Image.Image) -> bytes:
    buf = BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def preparar_logo(src_bytes: bytes) -> Tuple[bytes, bytes, bytes, Dict[str, int]]:
    """Processa o upload e devolve (original_png, a4_png, cupom_png, meta).

    `original_png` é o upload normalizado (sem alfa, EXIF corrigido) salvo
    em PNG — perde pouco e permite re-gerar as duas versões no futuro.
    `meta` traz as dimensões originais pro frontend avisar sobre tamanho.
    """
    base = _carregar_e_normalizar(src_bytes)
    largura_original, altura_original = base.size
    base = _autocrop_bordas_brancas(base)

    a4 = _versao_a4(base)
    cupom = _versao_cupom(base)

    meta = {
        "largura_original": largura_original,
        "altura_original": altura_original,
        "largura_pos_crop": base.size[0],
        "altura_pos_crop": base.size[1],
    }

    return (
        _para_png_bytes(base),  # "original" normalizado
        _para_png_bytes(a4),
        _para_png_bytes(cupom),
        meta,
    )
