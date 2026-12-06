from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    database_url: str
    secret_key: str
    cert_encryption_key: str
    
    acbr_api_client_id: str = ""
    acbr_api_client_secret: str = ""
    acbr_api_env: str = "homologacao"

    # SMTP — envio de XMLs pro contador (Central de Documentos v3).
    # Hostinger: smtp.hostinger.com:465 SSL. Senha vai em env `SMTP_PASSWORD`
    # do VPS docker-compose, nunca no repo. Vazio = envio ao contador desligado.
    smtp_host: str = ""
    smtp_port: int = 465
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from_name: str = "InnoFiscal"
    # Liga o cron que dispara envio no dia N do mês (per-empresa). Deixa off em
    # local/dev pra não mandar email por acidente.
    envio_contador_cron_ativo: bool = False

    # TTL do rascunho na tela EmitirNota (V14). Depois desse tempo, o rascunho é
    # descartado pelo cron (job `rascunho_ttl`) e qualquer GET/PATCH/POST que
    # referenciá-lo devolve 410 Gone. A barra azul do topo da tela usa esse
    # mesmo valor para encolher. Menor que o TTL do JWT SSO (15 min) de propósito.
    rascunho_ttl_minutos: int = 10
    rascunho_ttl_job_ativo: bool = True

    # Responsável técnico (<infRespTec>) — software house que mantém o emissor.
    # Vai em TODA NF-e/NFC-e. CNPJ, nome, email e telefone da InnoByte.
    # UFs tipo PR já rejeitam (cStat 972) quando o grupo falta; SP não rejeita
    # mas o campo entra na escrituração do contador.
    # CSRT (idCSRT/CSRT) ainda não é configurado — só algumas SEFAZ exigem (PR
    # rejeita cStat 975). Quando credenciarmos, cai em acbr_resp_tec_csrt_* por UF.
    resptec_cnpj: str = "15278447000102"
    resptec_contato: str = "INNOBYTE LTDA"
    resptec_email: str = "contato@innofiscal.com.br"
    resptec_fone: str = "35910256120"

    # InnoSystem (Etiquetas) — módulo acessado via SSO pelo botão do menu.
    # Backend-to-backend chama {api}/api/sso/ticket, frontend abre {web}/sso?ticket=...
    innosystem_api_base_url: str = "https://innobyte.fly.dev"
    innosystem_web_base_url: str = "https://innobyte-frontend.fly.dev"
    innosystem_sso_timeout_seconds: float = 8.0

    class Config:
        env_file = ".env"

settings = Settings()
