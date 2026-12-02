import asyncio
import httpx
import logging
import re
from datetime import datetime, timedelta, timezone
import uuid
import random
from typing import Dict, Any, Tuple, Optional, Union
from app.core.config import settings
from app.core.validators import cnpj_normalize
from app.models.empresa import Empresa
from app.models.regra_fiscal import RegraFiscal

logger = logging.getLogger(__name__)

# Cache do access_token ACBr por (client_id, env). Compartilhado entre
# instâncias porque ACBrAPIService é instanciado por request. Sem cache,
# o Keycloak devolve 429 Too Many Requests durante emissão + polling.
_TOKEN_CACHE: Dict[Tuple[str, str], Tuple[str, datetime]] = {}
_TOKEN_LOCK = asyncio.Lock()


def _r(valor: float) -> float:
    """Arredondamento fiscal padrão."""
    return round(float(valor or 0.0), 2)


class ACBrAPIService:
    def __init__(self):
        self.client_id = settings.acbr_api_client_id
        self.client_secret = settings.acbr_api_client_secret
        self.env = settings.acbr_api_env

        # URL do provedor de autenticação (Keycloak do ACBr)
        self.auth_url = "https://auth.acbr.api.br/realms/ACBrAPI/protocol/openid-connect/token"

        # URL base dependendo do ambiente
        if self.env == "producao":
            self.base_url = "https://prod.acbr.api.br"
        else:
            self.base_url = "https://hom.acbr.api.br"

    # Escopos padrão exigidos pelo Keycloak da ACBr. Sem isso o JWT vem com
    # scope vazio e todo endpoint retorna InsufficientPermissions, mesmo que
    # as permissões estejam atribuídas no painel.
    OAUTH_SCOPES = "empresa nfce nfe cnpj cep conta"

    async def _get_access_token(self) -> str:
        """Obtém o Token de Acesso via OAuth2 (client_credentials) com cache em memória.

        O Keycloak da ACBr aplica rate-limit no /token e devolve 429 se o
        backend chamar login a cada request. Reusamos o token até 30s antes
        do vencimento; o cache é global (chave = client_id+env)."""
        cache_key = (self.client_id, self.env)
        cached = _TOKEN_CACHE.get(cache_key)
        now = datetime.utcnow()
        if cached and cached[1] > now:
            return cached[0]

        async with _TOKEN_LOCK:
            # revalida sob lock (outra corrotina pode ter renovado enquanto esperávamos)
            cached = _TOKEN_CACHE.get(cache_key)
            if cached and cached[1] > now:
                return cached[0]

            async with httpx.AsyncClient() as client:
                data = {
                    "grant_type": "client_credentials",
                    "client_id": self.client_id,
                    "client_secret": self.client_secret,
                    "scope": self.OAUTH_SCOPES,
                }
                response = await client.post(self.auth_url, data=data, timeout=10.0)
                if response.status_code != 200:
                    logger.error(f"Erro na autenticação ACBr API ({response.status_code}): {response.text}")
                    raise Exception(
                        f"Falha na autenticação ACBr API ({response.status_code}): {response.text}"
                    )
                res_data = response.json()
                token = res_data["access_token"]
                expires_in = int(res_data.get("expires_in") or 300)
                # renova 30s antes de expirar de fato
                expires_at = now + timedelta(seconds=max(expires_in - 30, 30))
                _TOKEN_CACHE[cache_key] = (token, expires_at)
                return token

    # ------------------------------------------------------------------
    # Health-check
    # ------------------------------------------------------------------
    async def testar_conexao(self) -> Tuple[bool, Dict[str, Any]]:
        """Handshake real com a ACBr API. Não usa fallback."""
        info: Dict[str, Any] = {
            "env": self.env,
            "base_url": self.base_url,
            "auth_url": self.auth_url,
        }
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {**info, "etapa": "auth", "erro": str(e)}

        info["token_ok"] = True

        # Ping em endpoint autenticado. Usamos /empresas (lista) — se retorna 200
        # ou 401/403 sabemos que o servidor está no ar; 5xx/timeout = falha real.
        headers = {"Authorization": f"Bearer {token}"}
        try:
            async with httpx.AsyncClient() as client:
                r = await client.get(f"{self.base_url}/empresas", headers=headers, timeout=10.0)
                info["endpoint_status_code"] = r.status_code
                if r.status_code >= 500:
                    return False, {**info, "etapa": "endpoint", "erro": r.text}
                return True, info
        except Exception as e:
            return False, {**info, "etapa": "endpoint", "erro": str(e)}

    # ------------------------------------------------------------------
    # Sincronização e certificado
    # ------------------------------------------------------------------
    async def sincronizar_empresa_acbr(self, empresa: Empresa) -> Tuple[bool, Dict[str, Any]]:
        """Sincroniza dados cadastrais da empresa com a ACBr API.

        Formato do payload conforme DTO `Empresa.DTO.TEmpresa` da ACBr:
          - cpf_cnpj, nome_razao_social, nome_fantasia, email
          - endereco: logradouro, numero, bairro, cep, codigo_municipio (IBGE), uf
        Faz POST para criar; se retornar 409/duplicado, cai em PUT para atualizar.
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}

        cnpj_limpo = cnpj_normalize(empresa.cnpj)

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

        # Campos obrigatórios pela ACBr — precisam existir sempre
        email = empresa.contato_email or f"sem-email-{cnpj_limpo}@innofiscal.local"
        # codigo_municipio precisa ser da UF do emitente — fallback silencioso pra
        # SP capital gerava cStat 271 na 1ª emissão de qualquer empresa fora de SP
        # (bug Denise Semijoias MG 2026-09-29). Falha loud é melhor que payload fake.
        if not empresa.codigo_municipio:
            raise ValueError(
                "Empresa sem 'codigo_municipio' (IBGE): preencha o cadastro antes de "
                "sincronizar com o ACBr — a SEFAZ rejeita NF-e/NFC-e com cStat 271 "
                "se o município não bater com a UF do emitente."
            )
        codigo_municipio = empresa.codigo_municipio

        # SEFAZ rejeita campos texto com espaço no início/fim (regex xLgr/nro/xBairro/xMun).
        # Historicamente alguns cadastros do ACBr ficaram sujos — strip() aqui previne
        # tanto re-sync de dados ruins quanto gravação suja em cadastros novos.
        def _s(v):
            return (v or "").strip()

        payload = {
            "cpf_cnpj": cnpj_limpo,
            "nome_razao_social": _s(empresa.razao_social),
            "nome_fantasia": _s(empresa.nome_fantasia) or _s(empresa.razao_social),
            "email": _s(email),
            "endereco": {
                "logradouro": _s(empresa.logradouro) or "NAO INFORMADO",
                "numero": _s(empresa.numero) or "SN",
                "bairro": _s(empresa.bairro) or "CENTRO",
                "cep": "".join(filter(str.isdigit, empresa.cep or "01001000")),
                "codigo_municipio": codigo_municipio,
                "uf": (_s(empresa.uf) or "SP").upper(),
            },
        }

        create_url = f"{self.base_url}/empresas"
        update_url = f"{self.base_url}/empresas/{cnpj_limpo}"

        # 1) tenta POST /empresas (criar)
        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(create_url, json=payload, headers=headers, timeout=15.0)
        except Exception as e:
            logger.error(f"Erro de comunicação ao criar empresa ACBr: {e}")
            return False, {"erro": str(e)}

        if response.status_code in (200, 201):
            return True, response.json()

        # 2) se já existe (409 ou mensagem específica), faz PUT (atualizar)
        try:
            body = response.json()
        except Exception:
            body = {"raw": response.text}
        code = (body.get("error") or {}).get("code", "")
        if response.status_code == 409 or code in ("EmpresaAlreadyExists", "DuplicateResource"):
            try:
                async with httpx.AsyncClient() as client:
                    r2 = await client.put(update_url, json=payload, headers=headers, timeout=15.0)
                if r2.status_code in (200, 201):
                    return True, r2.json()
                try:
                    body2 = r2.json()
                except Exception:
                    body2 = {"raw": r2.text}
                logger.warning(f"PUT /empresas ACBr falhou ({r2.status_code}): {r2.text}")
                return False, {"status_code": r2.status_code, **body2}
            except Exception as e:
                logger.error(f"Erro de comunicação no PUT empresa ACBr: {e}")
                return False, {"erro": str(e)}

        logger.warning(f"Sincronização cadastral ACBr falhou ({response.status_code}): {response.text}")
        return False, {"status_code": response.status_code, **body}

    async def configurar_nfce_empresa(self, empresa: Empresa) -> Tuple[bool, Dict[str, Any]]:
        """Envia a configuração de NFC-e (CSC + CRT) da empresa pro ACBr.

        Método: PUT /empresas/{cnpj}/nfce
        Payload: {"ambiente": "<producao|homologacao>", "CRT": <int>,
                  "sefaz": {"id_csc": <int>, "csc": "<token>"}}

        Sem este PUT o ACBr rejeita a 1ª emissão com `ConfigNfceNotFound`
        mesmo que csc_id e csc_token estejam salvos no MySQL do InnoFiscal.

        Fix 2026-11-30: CRT é mandado igual ao configurar_nfe_empresa. Sem CRT
        explícito o ACBr grava 3 (Regime Normal) default — MEI (CRT=4) emitia
        NFC-e com CRT=3 → cStat 180 "Regime divergente da Receita".
        """
        if not empresa.csc_id or not empresa.csc_token:
            return False, {"erro": "empresa sem csc_id/csc_token cadastrados"}

        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}

        # csc_token é guardado criptografado (Fernet) no banco; decripta pra mandar.
        from app.core.crypto import decrypt_data
        try:
            csc_plain = decrypt_data(empresa.csc_token)
        except Exception as e:
            return False, {"erro": f"Falha ao decriptar csc_token: {e}"}

        try:
            id_csc_int = int(str(empresa.csc_id).strip())
        except (TypeError, ValueError):
            return False, {"erro": f"csc_id inválido (esperado int): {empresa.csc_id!r}"}

        # Mapeamento regime → CRT: 1=SN, 2=SN Excesso Sublimite, 3=Regime Normal, 4=MEI.
        # Case-insensitive; mesmo mapping de configurar_nfe_empresa.
        regime_up = (empresa.regime_tributario or "").strip().upper()
        if "MEI" in regime_up:
            crt = 4
        elif "EXCESSO" in regime_up or "SUBLIMITE" in regime_up:
            crt = 2
        elif "NORMAL" in regime_up or "LUCRO" in regime_up:
            crt = 3
        else:
            crt = 1

        cnpj_limpo = cnpj_normalize(empresa.cnpj)
        url = f"{self.base_url}/empresas/{cnpj_limpo}/nfce"
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        payload = {
            "ambiente": "producao" if self.env == "producao" else "homologacao",
            "CRT": crt,
            "sefaz": {"id_csc": id_csc_int, "csc": csc_plain},
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.put(url, json=payload, headers=headers, timeout=15.0)
        except Exception as e:
            logger.error(f"Erro de comunicação no PUT /nfce ACBr: {e}")
            return False, {"erro": str(e)}

        if response.status_code in (200, 201):
            body_ok = response.json() if response.content else {"status": "ok"}
            # Garante que o retorno carrega CRT mesmo se ACBr omitir (pra auditoria).
            body_ok.setdefault("CRT", crt)
            return True, body_ok

        logger.warning(f"PUT /nfce ACBr falhou ({response.status_code}): {response.text}")
        try:
            body = response.json()
        except Exception:
            body = {"raw": response.text}
        return False, {"status_code": response.status_code, **body}

    async def configurar_nfe_empresa(self, empresa: Empresa) -> Tuple[bool, Dict[str, Any]]:
        """Envia a configuração de NF-e (modelo 55) da empresa pro ACBr.

        Método: PUT /empresas/{cnpj}/nfe
        Payload: {"ambiente": "<producao|homologacao>", "CRT": <int>}

        CRT vem de `empresa.regime_tributario`. ACBr default é 3 (Regime Normal)
        se omitido — SN precisa mandar CRT=1 explícito.
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}

        # Mapeamento regime → CRT: 1=SN, 2=SN Excesso Sublimite, 3=Regime Normal, 4=MEI.
        # Case-insensitive: usuário/UI pode salvar "lucro real" minúsculo.
        regime_up = (empresa.regime_tributario or "").strip().upper()
        if "MEI" in regime_up:
            crt = 4
        elif "EXCESSO" in regime_up or "SUBLIMITE" in regime_up:
            crt = 2
        elif "NORMAL" in regime_up or "LUCRO" in regime_up:
            crt = 3
        else:
            crt = 1  # default Simples Nacional (perfil da base InnoFiscal)

        cnpj_limpo = cnpj_normalize(empresa.cnpj)
        url = f"{self.base_url}/empresas/{cnpj_limpo}/nfe"
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }
        payload = {
            "ambiente": "producao" if self.env == "producao" else "homologacao",
            "CRT": crt,
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.put(url, json=payload, headers=headers, timeout=15.0)
        except Exception as e:
            logger.error(f"Erro de comunicação no PUT /nfe ACBr: {e}")
            return False, {"erro": str(e)}

        if response.status_code in (200, 201):
            return True, response.json() if response.content else {"status": "ok", "CRT": crt}

        logger.warning(f"PUT /nfe ACBr falhou ({response.status_code}): {response.text}")
        try:
            body = response.json()
        except Exception:
            body = {"raw": response.text}
        return False, {"status_code": response.status_code, **body}

    async def enviar_certificado_acbr(
        self, empresa: Empresa, certificado_base64: str, senha: str
    ) -> Tuple[bool, Dict[str, Any]]:
        """Envia e vincula o Certificado Digital A1 da empresa na ACBr API.

        Método: PUT /empresas/{cnpj}/certificado
        Payload esperado: {"certificado": <base64>, "password": <senha>}
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}

        cnpj_limpo = cnpj_normalize(empresa.cnpj)
        url = f"{self.base_url}/empresas/{cnpj_limpo}/certificado"

        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        }

        payload = {
            "certificado": certificado_base64,
            "password": senha,
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.put(url, json=payload, headers=headers, timeout=20.0)
        except Exception as e:
            logger.error(f"Erro de comunicação ao enviar certificado ACBr: {e}")
            return False, {"erro": str(e)}

        if response.status_code in (200, 201):
            return True, response.json()

        logger.warning(f"Upload de certificado ACBr falhou ({response.status_code}): {response.text}")
        try:
            body = response.json()
        except Exception:
            body = {"raw": response.text}
        return False, {"status_code": response.status_code, **body}

    # ------------------------------------------------------------------
    # Resolvers de tributos por CST / CSOSN
    # ------------------------------------------------------------------
    def _resolver_icms(self, regra: RegraFiscal, valor_item: float) -> Dict[str, Any]:
        """Resolve a estrutura do ICMS conforme o CST ou CSOSN da regra."""
        cst_csosn = (regra.cst_csosn or "").strip()
        origem = int(regra.origem_icms or "0")
        aliquota = float(regra.icms_aliquota or 0.0)
        mod_bc = int(regra.mod_bc) if regra.mod_bc not in (None, "") else 3
        p_red_bc = float(regra.p_red_bc or 0.0)
        p_fcp = float(regra.p_fcp or 0.0)
        p_mva = float(regra.p_mva_st or 0.0)
        p_red_bc_st = float(regra.p_red_bc_st or 0.0)
        p_icms_st = float(regra.p_icms_st or 0.0)
        p_fcp_st = float(regra.p_fcp_st or 0.0)
        mod_bc_st = int(regra.mod_bc_st) if regra.mod_bc_st not in (None, "") else 4
        v_icms_deson = float(regra.v_icms_deson or 0.0)
        mot_des = regra.mot_des_icms

        base_icms = _r(valor_item * (1 - p_red_bc / 100.0)) if p_red_bc else _r(valor_item)
        v_icms = _r(base_icms * (aliquota / 100.0))

        base_st = _r(valor_item * (1 + p_mva / 100.0) * (1 - p_red_bc_st / 100.0))
        v_icms_st_bruto = _r(base_st * (p_icms_st / 100.0))
        v_icms_st = _r(max(0.0, v_icms_st_bruto - v_icms))

        v_fcp = _r(base_icms * (p_fcp / 100.0)) if p_fcp else 0.0
        v_fcp_st = _r(base_st * (p_fcp_st / 100.0)) if p_fcp_st else 0.0

        # Simples Nacional (CSOSN 3 dígitos)
        if len(cst_csosn) == 3:
            if cst_csosn == "101":
                return {"ICMSSN101": {
                    "orig": origem, "CSOSN": cst_csosn,
                    "pCredSN": aliquota, "vCredICMSSN": v_icms,
                }}
            if cst_csosn in ("102", "103", "300", "400"):
                return {"ICMSSN102": {"orig": origem, "CSOSN": cst_csosn}}
            if cst_csosn in ("201", "202", "203"):
                grp = "ICMSSN201" if cst_csosn == "201" else "ICMSSN202"
                inner = {
                    "orig": origem, "CSOSN": cst_csosn,
                    "modBCST": mod_bc_st, "pMVAST": p_mva,
                    "pRedBCST": p_red_bc_st, "vBCST": base_st,
                    "pICMSST": p_icms_st, "vICMSST": v_icms_st_bruto,
                }
                if cst_csosn == "201":
                    inner["pCredSN"] = aliquota
                    inner["vCredICMSSN"] = v_icms
                return {grp: inner}
            if cst_csosn == "500":
                return {"ICMSSN500": {"orig": origem, "CSOSN": cst_csosn}}
            if cst_csosn == "900":
                return {"ICMSSN900": {
                    "orig": origem, "CSOSN": cst_csosn,
                    "modBC": mod_bc, "vBC": base_icms, "pICMS": aliquota, "vICMS": v_icms,
                    "modBCST": mod_bc_st, "pMVAST": p_mva, "pRedBCST": p_red_bc_st,
                    "vBCST": base_st, "pICMSST": p_icms_st, "vICMSST": v_icms_st_bruto,
                    "pCredSN": aliquota, "vCredICMSSN": v_icms,
                }}
            # fallback Simples
            return {"ICMSSN102": {"orig": origem, "CSOSN": cst_csosn}}

        # Regime normal (CST 2 dígitos)
        if cst_csosn == "00":
            return {"ICMS00": {
                "orig": origem, "CST": cst_csosn,
                "modBC": mod_bc, "vBC": base_icms, "pICMS": aliquota, "vICMS": v_icms,
                "pFCP": p_fcp, "vFCP": v_fcp,
            }}
        if cst_csosn == "10":
            return {"ICMS10": {
                "orig": origem, "CST": cst_csosn,
                "modBC": mod_bc, "vBC": base_icms, "pICMS": aliquota, "vICMS": v_icms,
                "modBCST": mod_bc_st, "pMVAST": p_mva, "pRedBCST": p_red_bc_st,
                "vBCST": base_st, "pICMSST": p_icms_st, "vICMSST": v_icms_st,
                "pFCP": p_fcp, "vFCP": v_fcp, "pFCPST": p_fcp_st, "vFCPST": v_fcp_st,
            }}
        if cst_csosn == "20":
            return {"ICMS20": {
                "orig": origem, "CST": cst_csosn,
                "modBC": mod_bc, "pRedBC": p_red_bc,
                "vBC": base_icms, "pICMS": aliquota, "vICMS": v_icms,
                "vICMSDeson": v_icms_deson, "motDesICMS": mot_des,
                "pFCP": p_fcp, "vFCP": v_fcp,
            }}
        if cst_csosn == "30":
            return {"ICMS30": {
                "orig": origem, "CST": cst_csosn,
                "modBCST": mod_bc_st, "pMVAST": p_mva, "pRedBCST": p_red_bc_st,
                "vBCST": base_st, "pICMSST": p_icms_st, "vICMSST": v_icms_st_bruto,
                "vICMSDeson": v_icms_deson, "motDesICMS": mot_des,
            }}
        if cst_csosn in ("40", "41", "50"):
            inner = {"orig": origem, "CST": cst_csosn}
            if v_icms_deson:
                inner["vICMSDeson"] = v_icms_deson
                inner["motDesICMS"] = mot_des
            return {"ICMS40": inner}
        if cst_csosn == "51":
            return {"ICMS51": {
                "orig": origem, "CST": cst_csosn,
                "modBC": mod_bc, "vBC": base_icms, "pICMS": aliquota, "vICMS": v_icms,
            }}
        if cst_csosn == "60":
            return {"ICMS60": {
                "orig": origem, "CST": cst_csosn,
                "vBCSTRet": base_st, "vICMSSTRet": v_icms_st_bruto,
                "pFCPSTRet": p_fcp_st, "vFCPSTRet": v_fcp_st,
            }}
        if cst_csosn == "70":
            return {"ICMS70": {
                "orig": origem, "CST": cst_csosn,
                "modBC": mod_bc, "pRedBC": p_red_bc,
                "vBC": base_icms, "pICMS": aliquota, "vICMS": v_icms,
                "modBCST": mod_bc_st, "pMVAST": p_mva, "pRedBCST": p_red_bc_st,
                "vBCST": base_st, "pICMSST": p_icms_st, "vICMSST": v_icms_st,
                "vICMSDeson": v_icms_deson, "motDesICMS": mot_des,
            }}
        if cst_csosn == "90":
            return {"ICMS90": {
                "orig": origem, "CST": cst_csosn,
                "modBC": mod_bc, "vBC": base_icms, "pRedBC": p_red_bc,
                "pICMS": aliquota, "vICMS": v_icms,
                "modBCST": mod_bc_st, "pMVAST": p_mva, "pRedBCST": p_red_bc_st,
                "vBCST": base_st, "pICMSST": p_icms_st, "vICMSST": v_icms_st,
                "vICMSDeson": v_icms_deson, "motDesICMS": mot_des,
            }}
        # fallback conservador
        return {"ICMS40": {"orig": origem, "CST": cst_csosn or "40"}}

    def _resolver_pis(self, cst: str, aliquota: float, valor_item: float) -> Dict[str, Any]:
        """Resolve a estrutura do PIS conforme o CST."""
        cst = (cst or "").strip()
        if cst in ("01", "02"):
            v_pis = _r(valor_item * (aliquota / 100.0))
            return {"PISAliq": {"CST": cst, "vBC": _r(valor_item), "pPIS": aliquota, "vPIS": v_pis}}
        if cst == "03":
            return {"PISQtde": {"CST": cst, "qBCProd": 0.0, "vAliqProd": aliquota, "vPIS": 0.0}}
        if cst in ("04", "05", "06", "07", "08", "09"):
            return {"PISNT": {"CST": cst}}
        if cst in ("49", "50", "51", "52", "53", "54", "55", "56",
                   "60", "61", "62", "63", "64", "65", "66", "67",
                   "70", "71", "72", "73", "74", "75", "98", "99"):
            v_pis = _r(valor_item * (aliquota / 100.0))
            return {"PISOutr": {"CST": cst, "vBC": _r(valor_item), "pPIS": aliquota, "vPIS": v_pis}}
        return {"PISNT": {"CST": cst or "07"}}

    def _resolver_cofins(self, cst: str, aliquota: float, valor_item: float) -> Dict[str, Any]:
        """Resolve a estrutura do COFINS conforme o CST."""
        cst = (cst or "").strip()
        if cst in ("01", "02"):
            v_cof = _r(valor_item * (aliquota / 100.0))
            return {"COFINSAliq": {"CST": cst, "vBC": _r(valor_item), "pCOFINS": aliquota, "vCOFINS": v_cof}}
        if cst == "03":
            return {"COFINSQtde": {"CST": cst, "qBCProd": 0.0, "vAliqProd": aliquota, "vCOFINS": 0.0}}
        if cst in ("04", "05", "06", "07", "08", "09"):
            return {"COFINSNT": {"CST": cst}}
        if cst in ("49", "50", "51", "52", "53", "54", "55", "56",
                   "60", "61", "62", "63", "64", "65", "66", "67",
                   "70", "71", "72", "73", "74", "75", "98", "99"):
            v_cof = _r(valor_item * (aliquota / 100.0))
            return {"COFINSOutr": {"CST": cst, "vBC": _r(valor_item), "pCOFINS": aliquota, "vCOFINS": v_cof}}
        return {"COFINSNT": {"CST": cst or "07"}}

    def _resolver_ipi(self, regra: RegraFiscal, valor_item: float) -> Optional[Dict[str, Any]]:
        """Resolve a estrutura do IPI. Retorna None se a regra não configurou IPI."""
        cst = (regra.ipi_cst or "").strip()
        if not cst:
            return None
        aliquota = float(regra.ipi_aliquota or 0.0)
        cenq = regra.ipi_cenq or "999"
        # CSTs tributados: 00, 49, 50, 99
        if cst in ("00", "49", "50", "99"):
            v_ipi = _r(valor_item * (aliquota / 100.0))
            return {"cEnq": cenq, "IPITrib": {"CST": cst, "vBC": _r(valor_item), "pIPI": aliquota, "vIPI": v_ipi}}
        # Demais CSTs = não tributado
        return {"cEnq": cenq, "IPINT": {"CST": cst}}

    def _resolver_ii(self, regra: RegraFiscal, valor_item: float) -> Optional[Dict[str, Any]]:
        """Resolve o II — retorna None se não houver alíquota configurada."""
        if not regra.ii_aliquota:
            return None
        v_ii = _r(valor_item * (float(regra.ii_aliquota) / 100.0))
        return {"vBC": _r(valor_item), "vDespAdu": 0.0, "vII": v_ii, "vIOF": 0.0}

    def _resolver_ibs_cbs(self, regra: RegraFiscal, valor_item: float) -> Optional[Dict[str, Any]]:
        """Grupo gIBSCBS da Reforma Tributária (vigente desde 2026-08-01)."""
        cst = (regra.cbs_cst or "").strip()
        cclass = regra.cbs_cclass_trib
        p_cbs = float(regra.cbs_aliquota or 0.0)
        p_ibs_uf = float(regra.ibs_uf_aliquota or 0.0)
        p_ibs_mun = float(regra.ibs_mun_aliquota or 0.0)

        # Se nenhum campo da Reforma foi configurado, omite o grupo
        if not cst and p_cbs == 0.0 and p_ibs_uf == 0.0 and p_ibs_mun == 0.0:
            return None

        base = _r(valor_item)
        v_cbs = _r(base * (p_cbs / 100.0))
        v_ibs_uf = _r(base * (p_ibs_uf / 100.0))
        v_ibs_mun = _r(base * (p_ibs_mun / 100.0))

        # NT 2024.002: IBSCBS wrapper só aceita CST/cClassTrib + subgrupo gIBSCBS.
        # DTO ACBr TTribNFe rejeita vBC direto (InvalidJsonProperty). Miolo trib
        # (vBC, gIBSUF, gIBSMun, vIBS, gCBS + opcionais Mono/CredPres/Dif) fica
        # dentro. `vIBS` = vIBSUF + vIBSMun (total IBS) — obrigatório pelo layout.
        v_ibs_total = _r(v_ibs_uf + v_ibs_mun)
        gibscbs: Dict[str, Any] = {
            "vBC": base,
            "gIBSUF": {"pIBSUF": p_ibs_uf, "vIBSUF": v_ibs_uf},
            "gIBSMun": {"pIBSMun": p_ibs_mun, "vIBSMun": v_ibs_mun},
            "vIBS": v_ibs_total,
            "gCBS": {"pCBS": p_cbs, "vCBS": v_cbs},
        }
        if regra.regime_monofasico:
            gibscbs["gIBSCBSMono"] = {"pRFBCBS": p_cbs, "vRFBCBS": v_cbs}
        if regra.credito_presumido:
            gibscbs["gIBSCredPres"] = {"cCredPres": "01", "pCredPres": 0.0, "vCredPres": 0.0}
        if regra.diferimento:
            gibscbs["gIBSCBSDif"] = {"cBenefDif": "0", "pDif": 100.0, "vDif": v_cbs + v_ibs_uf + v_ibs_mun}
        return {
            "CST": cst or "000",
            "cClassTrib": cclass or "000000",
            "gIBSCBS": gibscbs,
        }

    def _resolver_is(self, regra: RegraFiscal, valor_item: float) -> Optional[Dict[str, Any]]:
        """Imposto Seletivo (IS). Omitido se não configurado."""
        cst = (regra.is_cst or "").strip()
        aliquota = float(regra.is_aliquota or 0.0)
        if not cst and aliquota == 0.0:
            return None
        base = _r(valor_item)
        v_is = _r(base * (aliquota / 100.0))
        return {"CST": cst or "000", "vBC": base, "pIS": aliquota, "vIS": v_is}

    def _montar_pag(self, det_pag: list, soma_v_pag: float, v_nf: float) -> Dict[str, Any]:
        """Bloco `pag` com vTroco automático quando soma(vPag) > vNF.

        SEFAZ rejeita (cStat 623) se soma dos pagamentos difere do total da nota
        sem `vTroco` compensando. Caso típico: cliente paga R$50 em dinheiro numa
        nota de R$36 e recebe R$14 de troco.
        """
        pag: Dict[str, Any] = {"detPag": det_pag}
        troco = _r(soma_v_pag - v_nf)
        if troco > 0.0:
            pag["vTroco"] = troco
        return pag

    # ------------------------------------------------------------------
    # Montagem do payload NF-e / NFC-e
    # ------------------------------------------------------------------
    def montar_payload_nfce(
        self,
        empresa: Empresa,
        regra: RegraFiscal,
        venda: Dict[str, Any],
        modelo: int = 65,
        numero: Optional[int] = None,
        serie: int = 1,
    ) -> Dict[str, Any]:
        """Gera o payload compatível com NfePedidoEmissao da ACBr API."""
        itens_venda = venda.get("itens", [])
        pagamentos = venda.get("pagamentos", [])

        v_prod = sum(
            float(item.get("quantidade", 0)) * float(item.get("valor_unitario", 0))
            for item in itens_venda
        )
        # Contrato InnoSystem (validado com dono 2026-09-11, venda #129 Elma):
        # `valor_unitario` vem LÍQUIDO (com desconto já embutido) e `desconto`
        # no topo é DECORATIVO (o "de R$X por R$Y" da promo — nunca subtrair).
        # Prova: Σ(unit×qty) = 440,70, pagamento = 440,70 → sum bate com pag,
        # então unit é o valor final. Emitir 440,70 na SEFAZ, sem vDesc.
        # Se subtrair o `desconto`, emitiria 203,40 — nota subdeclarada em 2×,
        # que é o que aconteceu no flip-flop b9c3012 (revertido logo depois).
        v_desc = 0.0
        v_nf_base = _r(v_prod)

        # Rateio do desconto total entre os itens (proporcional ao vProd).
        # A SEFAZ rejeita (cStat 537) se sum(item.vDesc) != total.vDesc.
        # Último item recebe o resíduo para fechar centavos exatos.
        descontos_item: Dict[int, float] = {}
        if v_desc > 0 and v_prod > 0 and itens_venda:
            alocado = 0.0
            n = len(itens_venda)
            for idx, item in enumerate(itens_venda, start=1):
                v_item = float(item.get("quantidade", 0)) * float(item.get("valor_unitario", 0))
                if idx == n:
                    descontos_item[idx] = _r(v_desc - alocado)
                else:
                    d = _r((v_item / v_prod) * v_desc)
                    descontos_item[idx] = d
                    alocado += d

        c_nf = str(random.randint(10000000, 99999999))

        # Acumuladores de totais
        tot_v_bc = 0.0
        tot_v_icms = 0.0
        tot_v_icms_deson = 0.0
        tot_v_fcp = 0.0
        tot_v_bc_st = 0.0
        tot_v_st = 0.0
        tot_v_fcp_st = 0.0
        tot_v_pis = 0.0
        tot_v_cofins = 0.0
        tot_v_ipi = 0.0
        tot_v_ii = 0.0
        tot_v_cbs = 0.0
        tot_v_ibs_uf = 0.0
        tot_v_ibs_mun = 0.0
        tot_v_bc_ibscbs = 0.0
        tot_v_is = 0.0
        tot_v_tot_trib = 0.0

        det = []
        for i, item in enumerate(itens_venda, start=1):
            qtd = float(item.get("quantidade", 1.0))
            v_un = float(item.get("valor_unitario", 0.0))
            v_item_prod = _r(qtd * v_un)

            # `dict.get(k, default)` só usa default se a chave sumir — quando o
            # InnoSystem manda `"ncm": null` explicito, get() retorna None. Usar
            # `or` cobre None, "" e ausencia da chave.
            ncm = item.get("ncm") or regra.ncm_padrao or ""
            ncm = "".join(filter(str.isdigit, ncm))[:8]
            cfop = "".join(filter(str.isdigit, regra.cfop))[:4]

            # xProd: aceitar `nome` (schema canônico do InnoSystem) OU `descricao`
            # (usado pelo motor de devolução e por alguns integradores externos).
            # `dict.get()` só cai no default se a chave sumir — string vazia passa
            # batido e o SEFAZ recebe xProd="" ou "ITEM SEM NOME" na DANFE.
            nome_item = (item.get("nome") or item.get("descricao") or "").strip()
            if not nome_item:
                nome_item = f"ITEM {i}"
            prod: Dict[str, Any] = {
                "cProd": item.get("codigo", f"PROD{i}"),
                "cEAN": "SEM GTIN",
                "cEANTrib": "SEM GTIN",
                "xProd": nome_item.upper(),
                "NCM": ncm,
                "CFOP": cfop,
                "uCom": item.get("unidade", "UN").upper(),
                "qCom": qtd,
                "vUnCom": v_un,
                "vProd": v_item_prod,
                "uTrib": item.get("unidade", "UN").upper(),
                "qTrib": qtd,
                "vUnTrib": v_un,
                "indTot": 1,
            }
            if regra.cest:
                prod["CEST"] = "".join(filter(str.isdigit, regra.cest))[:7]

            if i in descontos_item and descontos_item[i] > 0:
                prod["vDesc"] = descontos_item[i]

            icms_group = self._resolver_icms(regra, v_item_prod)
            pis_group = self._resolver_pis(regra.pis_cst, float(regra.pis_aliquota or 0.0), v_item_prod)
            cofins_group = self._resolver_cofins(regra.cofins_cst, float(regra.cofins_aliquota or 0.0), v_item_prod)

            v_tot_trib_item = _r(v_item_prod * 0.15)
            imposto: Dict[str, Any] = {
                "vTotTrib": v_tot_trib_item,
                "ICMS": icms_group,
                "PIS": pis_group,
                "COFINS": cofins_group,
            }
            tot_v_tot_trib += v_tot_trib_item
            ipi = self._resolver_ipi(regra, v_item_prod)
            if ipi:
                imposto["IPI"] = ipi
            ii = self._resolver_ii(regra, v_item_prod)
            if ii:
                imposto["II"] = ii
            ibscbs = self._resolver_ibs_cbs(regra, v_item_prod)
            if ibscbs:
                imposto["IBSCBS"] = ibscbs
            is_grp = self._resolver_is(regra, v_item_prod)
            if is_grp:
                imposto["IS"] = is_grp

            det_item: Dict[str, Any] = {"nItem": i, "prod": prod, "imposto": imposto}
            if regra.cbenef:
                det_item["prod"]["cBenef"] = regra.cbenef
            det.append(det_item)

            # Somas para totais
            inner = next(iter(icms_group.values()))
            tot_v_bc += float(inner.get("vBC", 0.0) or 0.0)
            tot_v_icms += float(inner.get("vICMS", 0.0) or 0.0)
            tot_v_icms_deson += float(inner.get("vICMSDeson", 0.0) or 0.0)
            tot_v_fcp += float(inner.get("vFCP", 0.0) or 0.0)
            tot_v_bc_st += float(inner.get("vBCST", 0.0) or 0.0)
            tot_v_st += float(inner.get("vICMSST", 0.0) or 0.0)
            tot_v_fcp_st += float(inner.get("vFCPST", 0.0) or 0.0)

            for key in ("PISAliq", "PISOutr", "PISQtde"):
                if key in pis_group:
                    tot_v_pis += float(pis_group[key].get("vPIS", 0.0) or 0.0)
            for key in ("COFINSAliq", "COFINSOutr", "COFINSQtde"):
                if key in cofins_group:
                    tot_v_cofins += float(cofins_group[key].get("vCOFINS", 0.0) or 0.0)

            if ipi:
                if "IPITrib" in ipi:
                    tot_v_ipi += float(ipi["IPITrib"].get("vIPI", 0.0) or 0.0)
            if ii:
                tot_v_ii += float(ii.get("vII", 0.0) or 0.0)
            if ibscbs:
                _gib = ibscbs.get("gIBSCBS", {})
                tot_v_cbs += float(_gib.get("gCBS", {}).get("vCBS", 0.0) or 0.0)
                tot_v_ibs_uf += float(_gib.get("gIBSUF", {}).get("vIBSUF", 0.0) or 0.0)
                tot_v_ibs_mun += float(_gib.get("gIBSMun", {}).get("vIBSMun", 0.0) or 0.0)
                tot_v_bc_ibscbs += float(_gib.get("vBC", 0.0) or 0.0)
            if is_grp:
                tot_v_is += float(is_grp.get("vIS", 0.0) or 0.0)

        # Pagamentos
        # SEFAZ exige subgrupo `card` (com tpIntegra) para tPag 03 (cartao credito),
        # 04 (cartao debito) e 17 (PIX). Sem ele: rejeicao cStat 391.
        # tpIntegra=2 = "Pagamento nao integrado com o sistema de automacao da empresa".
        _TPAG_EXIGE_CARD = {"03", "04", "17"}
        det_pag = []
        soma_v_pag = 0.0
        for pag in pagamentos:
            tpag = pag.get("meio_pagamento", "01")
            v_pag_item = float(pag.get("valor", v_nf_base))
            item = {
                "indPag": 0,
                "tPag": tpag,
                "vPag": v_pag_item,
            }
            if tpag in _TPAG_EXIGE_CARD:
                item["card"] = {"tpIntegra": 2}
            det_pag.append(item)
            soma_v_pag += v_pag_item
        if not det_pag:
            det_pag.append({"indPag": 0, "tPag": "01", "vPag": v_nf_base})
            soma_v_pag = v_nf_base

        crt = 1
        if hasattr(empresa, "regime_tributario") and empresa.regime_tributario:
            _reg = empresa.regime_tributario.strip().upper()
            if "MEI" in _reg:
                crt = 4
            elif "EXCESSO" in _reg or "SUBLIMITE" in _reg:
                crt = 2
            elif "NORMAL" in _reg or "LUCRO" in _reg:
                crt = 3

        # Código IBGE do município do emitente. DEVE ser da mesma UF, senão a SEFAZ
        # rejeita com "Código Município do Fato Gerador: difere da UF do emitente"
        # (cStat 271). Falha loud é melhor que payload fake — bug Denise MG 2026-09-29.
        cod_mun_uf = getattr(empresa, "codigo_municipio", None)
        if not cod_mun_uf:
            raise ValueError(
                f"Empresa {empresa.razao_social} (id={empresa.id}) sem "
                "'codigo_municipio' (IBGE). Preencha o cadastro antes de emitir — "
                "SEFAZ rejeita com cStat 271 (município diverge da UF)."
            )
        uf_emit = (empresa.uf or "SP").upper()
        uf_codes = {
            "AC": 12, "AL": 27, "AM": 13, "AP": 16, "BA": 29, "CE": 23, "DF": 53, "ES": 32, "GO": 52,
            "MA": 21, "MG": 31, "MS": 50, "MT": 51, "PA": 15, "PB": 25, "PE": 26, "PI": 22, "PR": 41,
            "RJ": 33, "RN": 24, "RO": 11, "RR": 14, "RS": 43, "SC": 42, "SE": 28, "SP": 35, "TO": 17,
        }
        c_uf = uf_codes.get(uf_emit, 35)

        # dest: só incluir se houver CPF/CNPJ. Consumidor anônimo em NFC-e omite o bloco.
        # A ordem dos elementos importa: CPF/CNPJ/idEstrangeiro DEVE vir antes de xNome.
        dest = None
        cliente = venda.get("cliente") or {}
        cpf = "".join(filter(str.isdigit, cliente.get("cpf") or ""))
        cnpj_cli = cnpj_normalize(cliente.get("cnpj") or "")
        # Fallback: CNPJ enviado no campo "cpf" (InnoSystem/PDV pode mandar 14 dígitos em cpf)
        if len(cpf) == 14 and not cnpj_cli:
            cnpj_cli = cpf
            cpf = ""
        if cpf and len(cpf) == 11:
            dest = {"CPF": cpf, "xNome": cliente.get("nome", "CONSUMIDOR").upper(), "indIEDest": 9}
        elif cnpj_cli and len(cnpj_cli) == 14:
            ie_raw = (cliente.get("inscricao_estadual") or cliente.get("ie") or "").strip().upper()
            ie_digits = "".join(filter(str.isdigit, ie_raw))
            if ie_digits:
                # Contribuinte ICMS com IE
                dest = {"CNPJ": cnpj_cli, "IE": ie_digits, "xNome": cliente.get("nome", "CONSUMIDOR").upper(), "indIEDest": 1}
            elif ie_raw in ("ISENTO", "ISENTO DE IE"):
                # Contribuinte isento de IE
                dest = {"CNPJ": cnpj_cli, "IE": "ISENTO", "xNome": cliente.get("nome", "CONSUMIDOR").upper(), "indIEDest": 2}
            else:
                # Não contribuinte
                dest = {"CNPJ": cnpj_cli, "xNome": cliente.get("nome", "CONSUMIDOR").upper(), "indIEDest": 9}
        # sem doc → dest = None (aceito só em NFC-e como consumidor anônimo)

        # NF-e (mod 55) exige destinatário identificado E endereço completo.
        # SEFAZ rejeita com cStat 726 ("NF-e sem a informacao de endereco do
        # destinatario") se omitido. Aceitar fallback "NAO INFORMADO" é ilusão
        # de sucesso em homologação — em produção quebra e gera doc inválido.
        if modelo == 55 and dest is None:
            raise ValueError(
                "NF-e (modelo 55) exige destinatário com CPF ou CNPJ válido. "
                "Preencha os dados do cliente antes de emitir."
            )

        if dest is not None:
            end_cli = cliente.get("endereco") or {}
            end_logradouro = (end_cli.get("logradouro") or "").strip()
            end_bairro = (end_cli.get("bairro") or "").strip()
            end_cidade = (end_cli.get("cidade") or "").strip()
            end_uf = (end_cli.get("uf") or "").strip().upper()
            end_cep = "".join(filter(str.isdigit, end_cli.get("cep") or ""))

            if modelo == 55:
                # Todos os campos essenciais são obrigatórios — sem fallback silencioso.
                faltando = []
                if not end_logradouro:
                    faltando.append("logradouro")
                if not end_bairro:
                    faltando.append("bairro")
                if not end_cidade:
                    faltando.append("cidade")
                if not end_uf or len(end_uf) != 2:
                    faltando.append("UF")
                if not end_cep or len(end_cep) != 8:
                    faltando.append("CEP")
                if faltando:
                    raise ValueError(
                        "NF-e (modelo 55) exige endereço completo do destinatário. "
                        f"Campos ausentes ou inválidos: {', '.join(faltando)}."
                    )
                ender_dest = {
                    "xLgr": end_logradouro.strip().upper()[:60],
                    "nro": (str(end_cli.get("numero") or "SN").strip() or "SN")[:60],
                    "xBairro": end_bairro.strip().upper()[:60],
                    "cMun": end_cli.get("codigo_municipio") or cod_mun_uf,
                    "xMun": end_cidade.strip().upper()[:60],
                    "UF": end_uf,
                    "CEP": end_cep,
                    "cPais": 1058,
                    "xPais": "BRASIL",
                }
                complemento = end_cli.get("complemento")
                if complemento:
                    ender_dest["xCpl"] = str(complemento).strip().upper()[:60]
                dest["enderDest"] = ender_dest
            elif end_logradouro or end_cep:
                # NFC-e (mod 65) só inclui enderDest se o cliente enviou algum dado
                # de endereço — caso contrário omite o bloco (consumidor local).
                ender_dest = {
                    "xLgr": ((end_logradouro or "NAO INFORMADO").strip() or "NAO INFORMADO").upper()[:60],
                    "nro": (str(end_cli.get("numero") or "SN").strip() or "SN")[:60],
                    "xBairro": ((end_bairro or "NAO INFORMADO").strip() or "NAO INFORMADO").upper()[:60],
                    "cMun": end_cli.get("codigo_municipio") or cod_mun_uf,
                    "xMun": ((end_cidade or empresa.cidade or "NAO INFORMADO").strip() or "NAO INFORMADO").upper()[:60],
                    "UF": (end_uf or uf_emit).upper(),
                    "CEP": end_cep or "".join(filter(str.isdigit, empresa.cep or "")),
                    "cPais": 1058,
                    "xPais": "BRASIL",
                }
                complemento = end_cli.get("complemento")
                if complemento:
                    ender_dest["xCpl"] = str(complemento).upper()[:60]
                dest["enderDest"] = ender_dest

        v_nf = _r(v_prod - v_desc + tot_v_st + tot_v_ipi + tot_v_ii - tot_v_icms_deson)

        agora_iso = datetime.now(timezone(timedelta(hours=-3))).isoformat(timespec="seconds")

        payload: Dict[str, Any] = {
            "ambiente": "homologacao" if self.env != "producao" else "producao",
            "referencia": str(uuid.uuid4()),
            "infNFe": {
                "versao": "4.00",
                "ide": {
                    "cUF": c_uf,
                    "cNF": c_nf,
                    "natOp": "VENDA DE MERCADORIA",
                    "mod": modelo,
                    "serie": serie,
                    # SEFAZ exige nNF sequencial ascendente por (CNPJ, mod, serie).
                    # Fallback random só existe para scripts legados de teste em hom —
                    # em produção o caller SEMPRE passa `numero` calculado por MAX+1.
                    "nNF": numero if numero is not None else random.randint(1, 999999),
                    "dhEmi": agora_iso,
                    "tpNF": 1,
                    "idDest": 1,
                    "cMunFG": cod_mun_uf,
                    "tpImp": 1 if modelo == 55 else 4,
                    "tpEmis": 1,
                    "tpAmb": 2 if self.env != "producao" else 1,
                    "finNFe": 1,
                    "indFinal": 1,
                    "indPres": 1,
                    "procEmi": 0,
                    "verProc": "1.0.0",
                },
                "emit": {
                    "CNPJ": cnpj_normalize(empresa.cnpj),
                    "xNome": (empresa.razao_social or "").strip().upper(),
                    "xFant": ((empresa.nome_fantasia or empresa.razao_social) or "").strip().upper(),
                    "enderEmit": {
                        "xLgr": ((empresa.logradouro or "RUA DO EMISSOR").strip() or "RUA DO EMISSOR").upper(),
                        "nro": (empresa.numero or "SN").strip() or "SN",
                        "xBairro": ((empresa.bairro or "CENTRO").strip() or "CENTRO").upper(),
                        "cMun": cod_mun_uf,
                        "xMun": ((empresa.cidade or "SAO PAULO").strip() or "SAO PAULO").upper(),
                        "UF": uf_emit,
                        "CEP": "".join(filter(str.isdigit, empresa.cep or "01001000")),
                        "cPais": "1058",
                        "xPais": "BRASIL",
                    },
                    "IE": (empresa.inscricao_estadual.strip().upper()
                           if (empresa.inscricao_estadual or "").strip().upper() == "ISENTO"
                           else "".join(filter(str.isdigit, empresa.inscricao_estadual or "")) or "ISENTO"),
                    "CRT": crt,
                },
                "det": det,
                "total": {
                    "ICMSTot": {
                        "vBC": _r(tot_v_bc),
                        "vICMS": _r(tot_v_icms),
                        "vICMSDeson": _r(tot_v_icms_deson),
                        "vFCPUFDest": 0.0,
                        "vICMSUFDest": 0.0,
                        "vICMSUFRemet": 0.0,
                        "vFCP": _r(tot_v_fcp),
                        "vBCST": _r(tot_v_bc_st),
                        "vST": _r(tot_v_st),
                        "vFCPST": _r(tot_v_fcp_st),
                        "vFCPSTRet": 0.0,
                        "vProd": _r(v_prod),
                        "vFrete": 0.0,
                        "vSeg": 0.0,
                        "vDesc": _r(v_desc),
                        "vII": _r(tot_v_ii),
                        "vIPI": _r(tot_v_ipi),
                        "vIPIDevol": 0.0,
                        "vPIS": _r(tot_v_pis),
                        "vCOFINS": _r(tot_v_cofins),
                        "vOutro": 0.0,
                        "vNF": v_nf,
                        "vTotTrib": _r(tot_v_tot_trib),
                    },
                    **({"IBSCBSTot": {
                        "vBCIBSCBS": _r(tot_v_bc_ibscbs),
                        "gIBS": {
                            "vIBS": _r(tot_v_ibs_uf + tot_v_ibs_mun),
                            "vCredPres": 0.0,
                            "vCredPresCondSus": 0.0,
                            "gIBSUF": {"vIBSUF": _r(tot_v_ibs_uf), "vDif": 0.0, "vDevTrib": 0.0},
                            "gIBSMun": {"vIBSMun": _r(tot_v_ibs_mun), "vDif": 0.0, "vDevTrib": 0.0},
                        },
                        "gCBS": {
                            "vCBS": _r(tot_v_cbs),
                            "vCredPres": 0.0,
                            "vCredPresCondSus": 0.0,
                            "vDif": 0.0,
                            "vDevTrib": 0.0,
                        },
                    }} if (tot_v_cbs + tot_v_ibs_uf + tot_v_ibs_mun) > 0 else {}),
                },
                "transp": {"modFrete": 9},
                "pag": self._montar_pag(det_pag, soma_v_pag, v_nf),
            },
        }

        if dest:
            payload["infNFe"]["dest"] = dest

        # NF-e mod 55 tpNF=1 (saída): informar dhSaiEnt. Sem isso o DANFE sai com
        # "Data/Hora da Saída" em branco — a Receita/fisco cobra o campo quando
        # há movimentação efetiva de mercadoria.
        if modelo == 55:
            payload["infNFe"]["ide"]["dhSaiEnt"] = agora_iso

        # infAdic.infCpl:
        # - Simples Nacional (CRT=1): LC 123/2006 Art. 26 §5-A exige texto padrão
        #   sobre não gerar direito a crédito. SEFAZ não rejeita, mas fisco pode
        #   autuar e o DANFE fica com "INFORMAÇÕES COMPLEMENTARES" em branco.
        # - Se o InnoSystem enviou `numero_pedido_externo`, anexa como rastreio.
        partes_cpl = []
        if crt == 1:
            partes_cpl.append(
                "DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL. "
                "NAO GERA DIREITO A CREDITO FISCAL DE ICMS, IPI E ISS. "
                "(LC 123/2006 ART. 26 5-A)"
            )
        pedido_ext = (venda.get("numero_pedido_externo") or "").strip()
        if pedido_ext:
            partes_cpl.append(f"PEDIDO: {pedido_ext}")
        if partes_cpl:
            payload["infNFe"]["infAdic"] = {"infCpl": " ".join(partes_cpl)[:5000]}

        # infRespTec — software house. Último grupo de infNFe, antes da
        # assinatura. UFs como PR já rejeitam cStat 972 quando falta.
        resp_tec = self._montar_resp_tec()
        if resp_tec:
            payload["infNFe"]["infRespTec"] = resp_tec

        return payload

    # ------------------------------------------------------------------
    # Grupo <infRespTec> (software house) — comum a NF-e, NFC-e e devolução.
    # Dados vêm de settings (env RESPTEC_CNPJ/CONTATO/EMAIL/FONE); defaults
    # apontam pra InnoByte. Retorna None se qualquer obrigatório estiver vazio
    # — assim o grupo é omitido em vez de ir mal-formado.
    # ------------------------------------------------------------------
    @staticmethod
    def _montar_resp_tec() -> Optional[Dict[str, Any]]:
        cnpj = "".join(filter(str.isdigit, (settings.resptec_cnpj or "")))
        contato = (settings.resptec_contato or "").strip()
        email = (settings.resptec_email or "").strip()
        fone = "".join(filter(str.isdigit, (settings.resptec_fone or "")))
        if not (len(cnpj) == 14 and 2 <= len(contato) <= 60 and 6 <= len(email) <= 60 and 6 <= len(fone) <= 14):
            return None
        return {
            "CNPJ": cnpj,
            "xContato": contato[:60],
            "email": email[:60],
            "fone": fone,
        }

    # ------------------------------------------------------------------
    # Payload de NF-e de DEVOLUÇÃO (mod 55, finNFe=4)
    # ------------------------------------------------------------------
    def _montar_transp(self, dados_transporte: Any) -> Dict[str, Any]:
        """Monta o grupo <transp> a partir de um TransporteInput.

        Se `dados_transporte` for None ou mod_frete=9 sem campos preenchidos,
        retorna `{"modFrete": 9}` (sem frete). Caso contrário, monta
        `transporta`/`veicTransp`/`vol` com os campos presentes.
        """
        if dados_transporte is None:
            return {"modFrete": 9}

        mod_frete = getattr(dados_transporte, "mod_frete", 9)
        transp: Dict[str, Any] = {"modFrete": int(mod_frete)}

        # transporta: CNPJ/CPF, nome, IE, endereço, município, UF
        cnpj_t = cnpj_normalize(getattr(dados_transporte, "transportador_cnpj", None) or "")
        cpf_t = "".join(filter(str.isdigit, getattr(dados_transporte, "transportador_cpf", None) or ""))
        nome_t = (getattr(dados_transporte, "transportador_nome", None) or "").strip()
        ie_t = (getattr(dados_transporte, "transportador_ie", None) or "").strip().upper()
        end_t = (getattr(dados_transporte, "transportador_endereco", None) or "").strip()
        mun_t = (getattr(dados_transporte, "transportador_municipio", None) or "").strip()
        uf_t = (getattr(dados_transporte, "transportador_uf", None) or "").strip().upper()

        transporta: Dict[str, Any] = {}
        if cnpj_t and len(cnpj_t) == 14:
            transporta["CNPJ"] = cnpj_t
        elif cpf_t and len(cpf_t) == 11:
            transporta["CPF"] = cpf_t
        if nome_t:
            transporta["xNome"] = nome_t.upper()[:60]
        if ie_t and ie_t != "ISENTO":
            transporta["IE"] = "".join(filter(str.isdigit, ie_t))
        if end_t:
            transporta["xEnder"] = end_t.upper()[:60]
        if mun_t:
            transporta["xMun"] = mun_t.upper()[:60]
        if uf_t:
            transporta["UF"] = uf_t

        if transporta:
            transp["transporta"] = transporta

        # veicTransp: placa, UF, RNTC
        placa = (getattr(dados_transporte, "veiculo_placa", None) or "").strip().upper().replace("-", "").replace(" ", "")
        uf_v = (getattr(dados_transporte, "veiculo_uf", None) or "").strip().upper()
        rntc = (getattr(dados_transporte, "veiculo_rntc", None) or "").strip()
        veic: Dict[str, Any] = {}
        if placa:
            veic["placa"] = placa
        if uf_v:
            veic["UF"] = uf_v
        if rntc:
            veic["RNTC"] = rntc
        if veic:
            transp["veicTransp"] = veic

        # vol: qtd, espécie, peso líquido, peso bruto
        qtd_v = getattr(dados_transporte, "volume_qtd", None)
        esp = (getattr(dados_transporte, "volume_especie", None) or "").strip()
        pl = getattr(dados_transporte, "volume_peso_liquido", None)
        pb = getattr(dados_transporte, "volume_peso_bruto", None)
        vol: Dict[str, Any] = {}
        if qtd_v is not None and int(qtd_v) > 0:
            vol["qVol"] = int(qtd_v)
        if esp:
            vol["esp"] = esp.upper()[:60]
        if pl is not None and float(pl) > 0:
            vol["pesoL"] = float(pl)
        if pb is not None and float(pb) > 0:
            vol["pesoB"] = float(pb)
        if vol:
            transp["vol"] = [vol]

        return transp

    def _icms_devolucao(self, cst_csosn: str, aliquota: float, valor_item: float) -> Dict[str, Any]:
        """Monta o grupo ICMS pra devolução usando CST/CSOSN + alíquota espelhados do XML.

        Difere de _resolver_icms (que puxa tudo de RegraFiscal): aqui os
        campos vêm por-item, sem regra fiscal envolvida.
        """
        cst_csosn = (cst_csosn or "").strip()
        base = _r(valor_item)
        v_icms = _r(base * (aliquota / 100.0)) if aliquota else 0.0

        # Simples Nacional (CSOSN 3 dígitos)
        if len(cst_csosn) == 3:
            if cst_csosn == "101":
                return {"ICMSSN101": {"orig": 0, "CSOSN": cst_csosn,
                                       "pCredSN": aliquota, "vCredICMSSN": v_icms}}
            if cst_csosn in ("102", "103", "300", "400", "500", "900"):
                return {"ICMSSN102": {"orig": 0, "CSOSN": cst_csosn}}
            return {"ICMSSN102": {"orig": 0, "CSOSN": cst_csosn}}

        # Regime normal (CST 2 dígitos)
        if cst_csosn == "00":
            return {"ICMS00": {"orig": 0, "CST": "00", "modBC": 3,
                                "vBC": base, "pICMS": aliquota, "vICMS": v_icms}}
        if cst_csosn in ("40", "41", "50"):
            return {"ICMS40": {"orig": 0, "CST": cst_csosn}}
        if cst_csosn == "60":
            return {"ICMS60": {"orig": 0, "CST": "60",
                                "vBCSTRet": 0.0, "vICMSSTRet": 0.0}}
        # fallback conservador
        return {"ICMS40": {"orig": 0, "CST": cst_csosn or "40"}}

    def montar_payload_devolucao(
        self,
        empresa: Empresa,
        dados: Any,
        numero: int,
        serie: int = 1,
    ) -> Dict[str, Any]:
        """Monta o payload NF-e mod 55 com finNFe=4 (devolução) + NFref.

        `dados` é um DevolucaoCreate. Tributos vêm por item, não de RegraFiscal.
        """
        itens_dev = dados.itens
        v_prod = sum(float(it.quantidade) * float(it.valor_unitario) for it in itens_dev)
        v_nf_base = _r(v_prod)

        c_nf = str(random.randint(10000000, 99999999))

        # Chave da nota original: só dígitos, 44 caracteres exatos
        # Chave de acesso 44 chars. Pode conter letras pela NT 2026.004 (CNPJ alfa).
        chave_ref = re.sub(r"[^0-9A-Z]", "", (dados.chave_referenciada or "").upper())

        tot_v_bc = 0.0
        tot_v_icms = 0.0
        tot_v_pis = 0.0
        tot_v_cofins = 0.0
        tot_v_ipi = 0.0
        tot_v_ipi_devol = 0.0
        tot_v_tot_trib = 0.0

        det = []
        for i, item in enumerate(itens_dev, start=1):
            qtd = float(item.quantidade)
            v_un = float(item.valor_unitario)
            v_item_prod = _r(qtd * v_un)

            ncm = "".join(filter(str.isdigit, item.ncm or ""))[:8]
            cfop = "".join(filter(str.isdigit, item.cfop or ""))[:4]

            prod: Dict[str, Any] = {
                "cProd": item.codigo or f"PROD{i}",
                "cEAN": "SEM GTIN",
                "cEANTrib": "SEM GTIN",
                "xProd": (item.descricao or "Item sem Nome").upper(),
                "NCM": ncm,
                "CFOP": cfop,
                "uCom": (item.unidade or "UN").upper(),
                "qCom": qtd,
                "vUnCom": v_un,
                "vProd": v_item_prod,
                "uTrib": (item.unidade or "UN").upper(),
                "qTrib": qtd,
                "vUnTrib": v_un,
                "indTot": 1,
            }

            icms_group = self._icms_devolucao(item.cst_csosn, float(item.icms_aliquota or 0.0), v_item_prod)
            pis_group = self._resolver_pis(item.pis_cst or "07", float(item.pis_aliquota or 0.0), v_item_prod)
            cofins_group = self._resolver_cofins(item.cofins_cst or "07", float(item.cofins_aliquota or 0.0), v_item_prod)

            v_tot_trib_item = _r(v_item_prod * 0.15)
            imposto: Dict[str, Any] = {
                "vTotTrib": v_tot_trib_item,
                "ICMS": icms_group,
                "PIS": pis_group,
                "COFINS": cofins_group,
            }

            # IPI: só espelha se a nota original destacou (Regime Normal com IPI)
            ipi_cst = (getattr(item, "ipi_cst", None) or "").strip()
            if ipi_cst:
                ipi_aliq = float(getattr(item, "ipi_aliquota", None) or 0.0)
                v_ipi_item = _r(v_item_prod * (ipi_aliq / 100.0)) if ipi_aliq else 0.0
                c_enq = getattr(item, "ipi_enquadramento", None) or "999"
                # CST de devolução (49/52/53/54/55) vai em IPINT; tributados (50/99) em IPITrib
                if ipi_cst in ("00", "49", "50", "99"):
                    ipi_trib = {"CST": ipi_cst, "vBC": v_item_prod, "pIPI": ipi_aliq, "vIPI": v_ipi_item}
                    imposto["IPI"] = {"cEnq": c_enq, "IPITrib": ipi_trib}
                    # Devolução: valor vai em vIPIDevol no total (não vIPI)
                    if ipi_cst == "49":
                        tot_v_ipi_devol += v_ipi_item
                    else:
                        tot_v_ipi += v_ipi_item
                else:
                    imposto["IPI"] = {"cEnq": c_enq, "IPINT": {"CST": ipi_cst}}

            tot_v_tot_trib += v_tot_trib_item

            det.append({"nItem": i, "prod": prod, "imposto": imposto})

            inner = next(iter(icms_group.values()))
            tot_v_bc += float(inner.get("vBC", 0.0) or 0.0)
            tot_v_icms += float(inner.get("vICMS", 0.0) or 0.0)
            for key in ("PISAliq", "PISOutr", "PISQtde"):
                if key in pis_group:
                    tot_v_pis += float(pis_group[key].get("vPIS", 0.0) or 0.0)
            for key in ("COFINSAliq", "COFINSOutr", "COFINSQtde"):
                if key in cofins_group:
                    tot_v_cofins += float(cofins_group[key].get("vCOFINS", 0.0) or 0.0)

        crt = 1
        if hasattr(empresa, "regime_tributario") and empresa.regime_tributario:
            _reg = empresa.regime_tributario.strip().upper()
            if "MEI" in _reg:
                crt = 4
            elif "EXCESSO" in _reg or "SUBLIMITE" in _reg:
                crt = 2
            elif "NORMAL" in _reg or "LUCRO" in _reg:
                crt = 3

        cod_mun_uf = getattr(empresa, "codigo_municipio", None)
        if not cod_mun_uf:
            raise ValueError(
                f"Empresa {empresa.razao_social} (id={empresa.id}) sem "
                "'codigo_municipio' (IBGE). Preencha o cadastro antes de emitir — "
                "SEFAZ rejeita com cStat 271 (município diverge da UF)."
            )
        uf_emit = (empresa.uf or "SP").upper()
        uf_codes = {
            "AC": 12, "AL": 27, "AM": 13, "AP": 16, "BA": 29, "CE": 23, "DF": 53, "ES": 32, "GO": 52,
            "MA": 21, "MG": 31, "MS": 50, "MT": 51, "PA": 15, "PB": 25, "PE": 26, "PI": 22, "PR": 41,
            "RJ": 33, "RN": 24, "RO": 11, "RR": 14, "RS": 43, "SC": 42, "SE": 28, "SP": 35, "TO": 17,
        }
        c_uf = uf_codes.get(uf_emit, 35)

        # Destinatário da devolução
        d = dados.destinatario
        cpf = "".join(filter(str.isdigit, d.cpf or ""))
        cnpj_cli = cnpj_normalize(d.cnpj or "")
        dest: Dict[str, Any] = {"xNome": (d.nome or "DESTINATARIO").upper(), "indIEDest": 9}
        if cnpj_cli and len(cnpj_cli) == 14:
            dest = {"CNPJ": cnpj_cli, **dest}
            # Se IE é fornecida e diferente de ISENTO, indIEDest=1 (contribuinte)
            ie_norm = (d.ie or "").strip().upper()
            if ie_norm and ie_norm != "ISENTO":
                dest["indIEDest"] = 1
                dest["IE"] = "".join(filter(str.isdigit, ie_norm))
            else:
                dest["indIEDest"] = 9
        elif cpf and len(cpf) == 11:
            dest = {"CPF": cpf, **dest}
        else:
            # Devolução exige destinatário identificado
            dest = {"CNPJ": "00000000000000", **dest}

        # NF-e mod 55 exige enderDest (cStat 726)
        ender_dest = {
            "xLgr": ((d.logradouro or "NAO INFORMADO").strip() or "NAO INFORMADO").upper()[:60],
            "nro": (str(d.numero or "SN").strip() or "SN")[:60],
            "xBairro": ((d.bairro or "NAO INFORMADO").strip() or "NAO INFORMADO").upper()[:60],
            "cMun": d.codigo_municipio or cod_mun_uf,
            "xMun": ((d.municipio or empresa.cidade or "NAO INFORMADO").strip() or "NAO INFORMADO").upper()[:60],
            "UF": (d.uf or uf_emit).strip().upper(),
            "CEP": "".join(filter(str.isdigit, d.cep or empresa.cep or "")),
            "cPais": 1058,
            "xPais": "BRASIL",
        }
        if d.complemento:
            ender_dest["xCpl"] = str(d.complemento).strip().upper()[:60]
        dest["enderDest"] = ender_dest

        v_nf = _r(v_nf_base + tot_v_ipi)  # IPI tributado (não devolução) soma no vNF

        agora = datetime.now(timezone(timedelta(hours=-3))).isoformat(timespec="seconds")

        # idDest: 1=operação interna, 2=interestadual, 3=exterior
        uf_dest = ((dados.destinatario.uf or uf_emit) or "").upper()
        if uf_dest and uf_dest != uf_emit:
            id_dest = 2
        else:
            id_dest = 1

        # tpNF: 0=entrada (devolução de venda), 1=saída (devolução de compra)
        # Auto-detecta pelo primeiro dígito do CFOP dos itens.
        # CFOPs 1xxx/2xxx/3xxx = entrada; 5xxx/6xxx/7xxx = saída.
        primeiro_cfop = (itens_dev[0].cfop or "").strip() if itens_dev else ""
        if primeiro_cfop and primeiro_cfop[0] in ("1", "2", "3"):
            tp_nf = 0  # entrada (devolução de venda)
        else:
            tp_nf = 1  # saída (devolução de compra)

        ide: Dict[str, Any] = {
            "cUF": c_uf,
            "cNF": c_nf,
            "natOp": (dados.natureza_operacao or "DEVOLUCAO DE MERCADORIA")[:60],
            "mod": 55,
            "serie": serie,
            "nNF": numero,
            "dhEmi": agora,
            "tpNF": tp_nf,
            "idDest": id_dest,
            "cMunFG": cod_mun_uf,
            "tpImp": 1,
            "tpEmis": 1,
            "tpAmb": 2 if self.env != "producao" else 1,
            "finNFe": 4,  # devolução
            "indFinal": 0,
            "indPres": 1,
            "procEmi": 0,
            "verProc": "1.0.0",
            # NFref: filho de <ide> na estrutura NF-e 4.0 (não de infNFe)
            "NFref": [{"refNFe": chave_ref}],
        }
        # dhSaiEnt: recomendado enviar (data de saída ou entrada conforme tpNF)
        ide["dhSaiEnt"] = agora

        payload: Dict[str, Any] = {
            "ambiente": "homologacao" if self.env != "producao" else "producao",
            "referencia": str(uuid.uuid4()),
            "infNFe": {
                "versao": "4.00",
                "ide": ide,
                "emit": {
                    "CNPJ": cnpj_normalize(empresa.cnpj),
                    "xNome": (empresa.razao_social or "").strip().upper(),
                    "xFant": ((empresa.nome_fantasia or empresa.razao_social) or "").strip().upper(),
                    "enderEmit": {
                        "xLgr": ((empresa.logradouro or "RUA DO EMISSOR").strip() or "RUA DO EMISSOR").upper(),
                        "nro": (empresa.numero or "SN").strip() or "SN",
                        "xBairro": ((empresa.bairro or "CENTRO").strip() or "CENTRO").upper(),
                        "cMun": cod_mun_uf,
                        "xMun": ((empresa.cidade or "SAO PAULO").strip() or "SAO PAULO").upper(),
                        "UF": uf_emit,
                        "CEP": "".join(filter(str.isdigit, empresa.cep or "01001000")),
                        "cPais": "1058",
                        "xPais": "BRASIL",
                    },
                    "IE": (empresa.inscricao_estadual.strip().upper()
                           if (empresa.inscricao_estadual or "").strip().upper() == "ISENTO"
                           else "".join(filter(str.isdigit, empresa.inscricao_estadual or "")) or "ISENTO"),
                    "CRT": crt,
                },
                "dest": dest,
                "det": det,
                "total": {
                    "ICMSTot": {
                        "vBC": _r(tot_v_bc),
                        "vICMS": _r(tot_v_icms),
                        "vICMSDeson": 0.0,
                        "vFCPUFDest": 0.0,
                        "vICMSUFDest": 0.0,
                        "vICMSUFRemet": 0.0,
                        "vFCP": 0.0,
                        "vBCST": 0.0,
                        "vST": 0.0,
                        "vFCPST": 0.0,
                        "vFCPSTRet": 0.0,
                        "vProd": _r(v_prod),
                        "vFrete": 0.0,
                        "vSeg": 0.0,
                        "vDesc": 0.0,
                        "vII": 0.0,
                        "vIPI": _r(tot_v_ipi),
                        "vIPIDevol": _r(tot_v_ipi_devol),
                        "vPIS": _r(tot_v_pis),
                        "vCOFINS": _r(tot_v_cofins),
                        "vOutro": 0.0,
                        "vNF": v_nf,
                        "vTotTrib": _r(tot_v_tot_trib),
                    },
                },
                "transp": self._montar_transp(getattr(dados, "transporte", None)),
                # Devolução sem pagamento associado — tPag=90 (sem pagamento).
                # vPag=0 em tPag=90 (cStat 904 rejeita se vPag > 0).
                "pag": {"detPag": [{"tPag": "90", "vPag": 0.0}]},
                "infAdic": {
                    "infCpl": (
                        f"NF-E DE DEVOLUCAO REF. CHAVE {chave_ref}. "
                        f"{(dados.motivo or '').strip()}"
                    )[:5000],
                },
            },
        }

        # infRespTec no mesmo nível de infAdic (último grupo de infNFe).
        resp_tec = self._montar_resp_tec()
        if resp_tec:
            payload["infNFe"]["infRespTec"] = resp_tec

        return payload

    # ------------------------------------------------------------------
    # Transmissão / cancelamento / consulta
    # ------------------------------------------------------------------
    async def transmitir_nfce(self, payload: Dict[str, Any]) -> Tuple[str, Dict[str, Any]]:
        """Envia o payload NFC-e (modelo 65) para a ACBr API de forma síncrona."""
        try:
            token = await self._get_access_token()
        except Exception as e:
            return "processando", {"erro": f"Falha de autenticação ACBr: {e}"}

        url = f"{self.base_url}/nfce"
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(url, json=payload, headers=headers, timeout=30.0)
        except Exception as e:
            logger.error(f"Erro de comunicação NFC-e ACBr: {e}")
            return "processando", {"erro": f"Erro de comunicação: {e}"}

        try:
            res_json = response.json()
        except Exception:
            res_json = {"raw": response.text}

        if response.status_code in (200, 201):
            # HTTP 200 apenas indica que a ACBr aceitou o payload — a SEFAZ pode ter rejeitado.
            # O status real está em res_json["status"] ("autorizado" | "rejeitado" | ...).
            acbr_status = (res_json.get("status") or "").lower()
            if acbr_status.startswith("autoriz"):
                return "autorizada", res_json
            aut = res_json.get("autorizacao") or {}
            motivo = aut.get("motivo_status") or res_json.get("motivo_status")
            codigo = aut.get("codigo_status") or res_json.get("codigo_status")
            logger.warning(f"NFC-e rejeitada pela SEFAZ (cStat {codigo}): {motivo}")
            return "rejeitada", res_json

        logger.warning(f"NFC-e rejeitada pela ACBr API ({response.status_code}): {response.text}")
        return "rejeitada", {"status_code": response.status_code, **res_json}

    async def cancelar_nfce(self, documento_id: str, justificativa: str, modelo: int = 65) -> Tuple[bool, Dict[str, Any]]:
        """Cancela um documento fiscal (NFC-e mod 65 ou NF-e mod 55) na ACBr API.

        Nome mantido por compat, mas roteia entre `/nfce` e `/nfe` conforme o modelo.
        Preferência: inferir o modelo pelo prefixo do `documento_id` (`nfc_` / `nfe_`)
        e só cair no argumento se o id não tiver prefixo reconhecível.
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}

        # Fonte de verdade do modelo é o prefixo do id retornado pela ACBr na emissão.
        if documento_id.startswith("nfc_"):
            recurso = "nfce"
        elif documento_id.startswith("nfe_"):
            recurso = "nfe"
        else:
            recurso = "nfce" if modelo == 65 else "nfe"

        url = f"{self.base_url}/{recurso}/{documento_id}/cancelamento"
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        payload = {"justificativa": justificativa}

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(url, json=payload, headers=headers, timeout=30.0)
        except Exception as e:
            logger.error(f"Erro de comunicação no cancelamento ACBr: {e}")
            return False, {"erro": f"Erro de comunicação: {e}"}

        try:
            res_json = response.json()
        except Exception:
            res_json = {"raw": response.text}

        if response.status_code in (200, 201):
            return True, res_json

        logger.warning(f"Cancelamento {recurso} rejeitado ({response.status_code}): {response.text}")
        return False, {"status_code": response.status_code, **res_json}

    async def inutilizar_faixa(
        self,
        cnpj: str,
        ano: int,
        serie: int,
        numero_inicial: int,
        numero_final: int,
        justificativa: str,
        modelo: int = 55,
    ) -> Tuple[bool, Dict[str, Any]]:
        """Inutiliza uma faixa de numeração NF-e (mod 55) ou NFC-e (mod 65) via ACBr.

        Endpoint: POST /{nfe|nfce}/inutilizacoes
        Body: {cnpj, ano, serie, numero_inicial, numero_final, justificativa (≥15 chars)}

        Uso típico: quando o sistema gerou um `nNF` (mandou pra assinatura ou pra SEFAZ)
        e a nota nunca virou documento fiscal — o número fica "queimado" na sequência
        e precisa ser declarado como inutilizado pra fechar o livro fiscal.
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}

        recurso = "nfe" if modelo == 55 else "nfce"
        url = f"{self.base_url}/{recurso}/inutilizacoes"
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
        payload = {
            "cnpj": cnpj_normalize(cnpj),
            # ACBr exige `ambiente` no payload de inutilização (não infere da config
            # per-tenant como faz em transmissão). Sem isso: ValidationFailed.
            "ambiente": "homologacao" if self.env != "producao" else "producao",
            "ano": ano,
            "serie": serie,
            "numero_inicial": numero_inicial,
            "numero_final": numero_final,
            "justificativa": justificativa,
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(url, json=payload, headers=headers, timeout=30.0)
        except Exception as e:
            logger.error(f"Erro de comunicação na inutilização ACBr: {e}")
            return False, {"erro": f"Erro de comunicação: {e}"}

        try:
            res_json = response.json()
        except Exception:
            res_json = {"raw": response.text}

        if response.status_code in (200, 201):
            return True, res_json

        logger.warning(f"Inutilização {recurso} rejeitada ({response.status_code}): {response.text}")
        return False, {"status_code": response.status_code, **res_json}

    async def transmitir_nfe(self, payload: Dict[str, Any]) -> Tuple[str, Dict[str, Any]]:
        """Envia o payload NF-e (modelo 55) para a ACBr API de forma assíncrona."""
        try:
            token = await self._get_access_token()
        except Exception as e:
            return "processando", {"erro": f"Falha de autenticação ACBr: {e}", "referencia": payload.get("referencia")}

        url = f"{self.base_url}/nfe"
        headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(url, json=payload, headers=headers, timeout=30.0)
        except Exception as e:
            logger.error(f"Erro de comunicação NF-e ACBr: {e}")
            return "processando", {"erro": f"Erro de comunicação: {e}", "referencia": payload.get("referencia")}

        try:
            res_json = response.json()
        except Exception:
            res_json = {"raw": response.text}

        if response.status_code in (200, 201, 202):
            # HTTP 200 apenas indica que a ACBr aceitou o payload — a SEFAZ pode ter rejeitado.
            # O status real está em res_json["status"] ("autorizado" | "rejeitado" | "processando").
            acbr_status = (res_json.get("status") or "").lower()
            if acbr_status.startswith("autoriz"):
                return "autorizada", res_json
            if acbr_status.startswith("rejeit"):
                aut = res_json.get("autorizacao") or {}
                motivo = aut.get("motivo_status") or res_json.get("motivo_status")
                codigo = aut.get("codigo_status") or res_json.get("codigo_status")
                logger.warning(f"NF-e rejeitada pela SEFAZ (cStat {codigo}): {motivo}")
                return "rejeitada", res_json
            # Só cai em "processando" se a ACBr realmente devolveu esse estado (fila assíncrona).
            return "processando", res_json

        logger.warning(f"NF-e rejeitada pela ACBr API ({response.status_code}): {response.text}")
        return "rejeitada", {"status_code": response.status_code, **res_json}

    async def baixar_xml_evento(
        self,
        documento_id: str,
        modelo: int = 65,
        evento: str = "cancelamento",
    ) -> Tuple[bool, Union[bytes, Dict[str, Any]]]:
        """Baixa o XML de um evento vinculado ao doc fiscal.

        `evento` pode ser 'cancelamento' (GET /{nfe|nfce}/{id}/cancelamento/xml)
        ou 'inutilizacao' (GET /{nfe|nfce}/inutilizacoes/{id}/xml — id é do próprio
        evento de inutilização, não da nota).
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}
        recurso = "nfce" if modelo == 65 else "nfe"
        if evento == "inutilizacao":
            url = f"{self.base_url}/{recurso}/inutilizacoes/{documento_id}/xml"
        else:
            url = f"{self.base_url}/{recurso}/{documento_id}/cancelamento/xml"
        headers = {"Authorization": f"Bearer {token}"}
        try:
            async with httpx.AsyncClient() as client:
                r = await client.get(url, headers=headers, timeout=15.0)
        except Exception as e:
            return False, {"erro": str(e)}
        if r.status_code == 200:
            return True, r.content
        try:
            body = r.json()
        except Exception:
            body = {"raw": r.text}
        return False, {"status_code": r.status_code, **body}

    async def baixar_pdf_evento(
        self,
        documento_id: str,
        modelo: int = 65,
        evento: str = "cancelamento",
    ) -> Tuple[bool, Union[bytes, Dict[str, Any]]]:
        """PDF do evento — cancelamento ou inutilizacao. Simétrico a baixar_xml_evento."""
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}
        recurso = "nfce" if modelo == 65 else "nfe"
        if evento == "inutilizacao":
            url = f"{self.base_url}/{recurso}/inutilizacoes/{documento_id}/pdf"
        else:
            url = f"{self.base_url}/{recurso}/{documento_id}/cancelamento/pdf"
        headers = {"Authorization": f"Bearer {token}"}
        try:
            async with httpx.AsyncClient() as client:
                r = await client.get(url, headers=headers, timeout=15.0)
        except Exception as e:
            return False, {"erro": str(e)}
        if r.status_code == 200:
            return True, r.content
        try:
            body = r.json()
        except Exception:
            body = {"raw": r.text}
        return False, {"status_code": r.status_code, **body}

    async def baixar_xml(self, documento_id: str, modelo: int = 65) -> Tuple[bool, Union[bytes, Dict[str, Any]]]:
        """Baixa o XML autorizado da NFC-e (modelo 65) ou NF-e (modelo 55). Recebe o id interno ACBr (nfc_xxx/nfe_xxx)."""
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}
        recurso = "nfce" if modelo == 65 else "nfe"
        url = f"{self.base_url}/{recurso}/{documento_id}/xml"
        headers = {"Authorization": f"Bearer {token}"}
        try:
            async with httpx.AsyncClient() as client:
                r = await client.get(url, headers=headers, timeout=15.0)
        except Exception as e:
            return False, {"erro": str(e)}
        if r.status_code == 200:
            return True, r.content
        try:
            body = r.json()
        except Exception:
            body = {"raw": r.text}
        return False, {"status_code": r.status_code, **body}

    async def baixar_pdf(
        self,
        documento_id: str,
        modelo: int = 65,
        *,
        resumido: bool = False,
        logotipo: bool = True,
        nome_fantasia: bool = True,
        qrcode_lateral: bool = False,
        largura: int = 80,
        mensagem_rodape: str = "",
    ) -> Tuple[bool, Union[bytes, Dict[str, Any]]]:
        """Baixa o PDF (DANFE) da NFC-e (modelo 65) ou NF-e (modelo 55). Recebe o id interno ACBr (nfc_xxx/nfe_xxx).

        Query params NFC-e (ACBr API GET /nfce/{id}/pdf):
        - resumido=false → DANFE completo COM itens (default). true = ecológico sem itens.
        - logotipo/nome_fantasia — passados explícitos pra não depender do default remoto.
        Params ignorados em modelo 55 (DANFE NF-e é fixo).
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}
        recurso = "nfce" if modelo == 65 else "nfe"
        url = f"{self.base_url}/{recurso}/{documento_id}/pdf"
        headers = {"Authorization": f"Bearer {token}"}
        params: Dict[str, Any] = {}
        if modelo == 65:
            params = {
                "resumido": str(resumido).lower(),
                "logotipo": str(logotipo).lower(),
                "nome_fantasia": str(nome_fantasia).lower(),
                "qrcode_lateral": str(qrcode_lateral).lower(),
                "largura": largura,
            }
            if mensagem_rodape:
                params["mensagem_rodape"] = mensagem_rodape
        try:
            async with httpx.AsyncClient() as client:
                r = await client.get(url, headers=headers, params=params, timeout=20.0)
        except Exception as e:
            return False, {"erro": str(e)}
        if r.status_code == 200:
            return True, r.content
        try:
            body = r.json()
        except Exception:
            body = {"raw": r.text}
        return False, {"status_code": r.status_code, **body}

    async def consultar_documento(
        self,
        documento_id: str,
        modelo: int = 65,
        cnpj: Optional[str] = None,
        ambiente: Optional[str] = None,
    ) -> Tuple[bool, Dict[str, Any]]:
        """Consulta os dados de um DFe na ACBr.

        Formatos aceitos em `documento_id`:
        - id interno ACBr (`nfe_xxx` / `nfc_xxx`): consulta direta `GET /nfe/{id}`.
        - chave de acesso SEFAZ (44 dígitos): usa `GET /nfe?cpf_cnpj&chave&ambiente`
          pra descobrir o id ACBr, depois consulta.
        - UUID de `referencia` idempotente: usa `GET /nfe?cpf_cnpj&referencia&ambiente`.

        Nos 2 últimos casos, faz também `POST /nfe/{id}/sincronizar` — a doc oficial
        recomenda pra "casos de erros de transmissão com a SEFAZ, como instabilidades
        e timeouts" (bug Elma s1 nº14 2026-09-29). Requer `cnpj` pros paths de busca;
        se não vier, cai no comportamento antigo (consulta direta por id).
        """
        try:
            token = await self._get_access_token()
        except Exception as e:
            return False, {"erro": f"Falha de autenticação ACBr: {e}"}
        recurso = "nfce" if modelo == 65 else "nfe"
        headers = {"Authorization": f"Bearer {token}"}
        amb = ambiente or self.env or "producao"

        # Descobrir se documento_id é chave/referencia/id interno.
        # Chave de acesso NFe/NFCe tem 44 posições; CNPJ nela pode ser
        # alfanumérico (NT 2026.004) — ambientes antigos continuam só numéricos.
        so_digitos = documento_id.strip()
        eh_chave = bool(re.fullmatch(r"[A-Z0-9]{44}", so_digitos.upper()))
        eh_referencia = "-" in so_digitos and not so_digitos.startswith(("nfe_", "nfc_"))
        eh_id_acbr = so_digitos.startswith(("nfe_", "nfc_"))

        id_para_consultar = documento_id
        try:
            async with httpx.AsyncClient() as client:
                # Se recebemos chave/referencia + cnpj, resolve pro id interno primeiro
                if cnpj and (eh_chave or eh_referencia) and not eh_id_acbr:
                    params = {"cpf_cnpj": cnpj, "ambiente": amb, "$top": 5}
                    params["chave" if eh_chave else "referencia"] = documento_id
                    r = await client.get(f"{self.base_url}/{recurso}", params=params, headers=headers, timeout=10.0)
                    if r.status_code == 200:
                        listagem = r.json()
                        docs = listagem.get("data", []) if isinstance(listagem, dict) else []
                        # Preferir o autorizado; senão o primeiro
                        autorizado = next((d for d in docs if d.get("status") in ("autorizado", "autorizada")), None)
                        escolhido = autorizado or (docs[0] if docs else None)
                        if escolhido and escolhido.get("id"):
                            id_para_consultar = escolhido["id"]
                            # Força sync com SEFAZ — resolve status stale pós-timeout
                            try:
                                await client.post(
                                    f"{self.base_url}/{recurso}/{id_para_consultar}/sincronizar",
                                    headers=headers, timeout=15.0,
                                )
                            except Exception:
                                pass  # sync é bônus, não bloqueia consulta

                # Consulta final por id
                r = await client.get(f"{self.base_url}/{recurso}/{id_para_consultar}", headers=headers, timeout=10.0)
        except Exception as e:
            return False, {"erro": str(e)}
        try:
            body = r.json()
        except Exception:
            body = {"raw": r.text}
        if r.status_code == 200:
            return True, body
        return False, {"status_code": r.status_code, **body}

    async def consultar_status_nfe(self, referencia_ou_chave: str) -> Tuple[str, Dict[str, Any]]:
        """Consulta o status de processamento da NF-e na ACBr API."""
        try:
            token = await self._get_access_token()
        except Exception as e:
            return "processando", {"erro": f"Falha de autenticação ACBr: {e}"}

        url = f"{self.base_url}/nfe/{referencia_ou_chave}"
        headers = {"Authorization": f"Bearer {token}"}

        try:
            async with httpx.AsyncClient() as client:
                response = await client.get(url, headers=headers, timeout=10.0)
        except Exception as e:
            logger.error(f"Erro ao consultar NF-e ACBr: {e}")
            return "processando", {"erro": str(e)}

        try:
            res_json = response.json()
        except Exception:
            res_json = {"raw": response.text}

        if response.status_code == 200:
            status_api = res_json.get("status", "processando")
            if status_api in ("autorizado", "autorizada", "sucesso"):
                return "autorizada", res_json
            if status_api in ("rejeitado", "rejeitada", "erro"):
                return "rejeitada", res_json
            return "processando", res_json

        return "processando", {"status_code": response.status_code, **res_json}
