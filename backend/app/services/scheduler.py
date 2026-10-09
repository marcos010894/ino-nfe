"""Scheduler in-process (APScheduler) — Central de Documentos v3.

Job diário `enviar_contador_agendado`: às 09:00 UTC (~06:00 BRT) varre
empresas com `dia_envio_contador == today.day` e `envio_automatico_contador`
ligado. Chamada via `enviar_contador_cron()` do serviço.

Ligado só se `settings.envio_contador_cron_ativo` (default False em dev).

**1 worker por container** — no VPS hoje o docker compose sobe 1 uvicorn
por serviço. Se um dia rodar múltiplos workers, adicionar lock por
`EnvioContadorLog.periodo_ref` UNIQUE (a idempotência já protege — vai
falhar o 2º INSERT).
"""
from __future__ import annotations

import asyncio
import logging

from datetime import datetime, timedelta, timezone

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.cron import CronTrigger
from apscheduler.triggers.interval import IntervalTrigger

from app.core.config import settings
from app.models.database import engine
from sqlmodel import Session, select

logger = logging.getLogger(__name__)

_scheduler: BackgroundScheduler | None = None


def _job_enviar_contador() -> None:
    """Wrapper síncrono chamado pelo APScheduler — abre sessão + roda coroutine."""
    from app.services.envio_contador import enviar_contador_cron  # import lazy

    with Session(engine) as session:
        try:
            resultado = asyncio.run(enviar_contador_cron(session))
            logger.info("cron envio_contador: %d empresas processadas · %s", len(resultado), resultado)
        except Exception:  # noqa: BLE001
            logger.exception("cron envio_contador falhou")


def _job_expirar_rascunhos() -> None:
    """Varre rascunhos (Nota.status='rascunho') acima do TTL e deleta.

    EmitirNota V14 depende disso: barra azul de 10 min no topo expira junto
    com o rascunho server-side. Independente da aba ficar aberta — se o
    operador desconecta/trava, 10 min depois o rascunho some sozinho.
    """
    from app.models.nota import Nota  # import lazy

    corte = datetime.utcnow() - timedelta(minutes=settings.rascunho_ttl_minutos)
    try:
        with Session(engine) as session:
            vencidos = session.exec(
                select(Nota).where(Nota.status == "rascunho", Nota.criado_em < corte)
            ).all()
            if not vencidos:
                return
            for n in vencidos:
                session.delete(n)
            session.commit()
            logger.info("rascunho TTL: %d expurgados (>%dmin)", len(vencidos), settings.rascunho_ttl_minutos)
    except Exception:  # noqa: BLE001
        logger.exception("cron rascunho_ttl falhou")


def iniciar_scheduler() -> None:
    """Chama uma vez no startup do FastAPI. Idempotente.

    Sobe o scheduler se qualquer job estiver ativo (envio_contador, rascunho_ttl).
    """
    global _scheduler
    if _scheduler is not None:
        return

    jobs_ativos = settings.envio_contador_cron_ativo or settings.rascunho_ttl_job_ativo
    if not jobs_ativos:
        print("[scheduler] desligado (nenhum job ativo)", flush=True)
        return

    _scheduler = BackgroundScheduler(timezone="UTC")

    if settings.envio_contador_cron_ativo:
        # 09:00 UTC ≈ 06:00 BRT — batch matinal antes do horário comercial.
        _scheduler.add_job(
            _job_enviar_contador,
            trigger=CronTrigger(hour=9, minute=0),
            id="envio_contador_diario",
            replace_existing=True,
        )
        logger.info("cron envio_contador registrado — diário 09:00 UTC")

    if settings.rascunho_ttl_job_ativo:
        # A cada 60s varre rascunhos vencidos. Operacional desde EmitirNota V14.
        _scheduler.add_job(
            _job_expirar_rascunhos,
            trigger=IntervalTrigger(seconds=60),
            id="rascunho_ttl",
            replace_existing=True,
        )
        logger.info("cron rascunho_ttl registrado — a cada 60s, TTL=%dmin", settings.rascunho_ttl_minutos)

    _scheduler.start()
    # Print pra garantir sinal operacional no stdout do uvicorn (loggers do
    # app.services não propagam por default no setup atual).
    print(
        f"[scheduler] running — {len(_scheduler.get_jobs())} job(s): "
        f"{[j.id for j in _scheduler.get_jobs()]}",
        flush=True,
    )


def parar_scheduler() -> None:
    global _scheduler
    if _scheduler is not None:
        _scheduler.shutdown(wait=False)
        _scheduler = None
