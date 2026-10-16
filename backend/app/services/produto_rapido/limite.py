"""Rate limit simples em memória: 60 consultas de EAN por minuto por empresa."""
from datetime import datetime, timedelta
from collections import defaultdict, deque
from typing import Deque

_JANELA = timedelta(minutes=1)
_LIMITE = 60

_janelas: dict[int, Deque[datetime]] = defaultdict(deque)


def verificar_limite(empresa_id: int) -> bool:
    """Retorna True se ainda dentro do limite, False se excedeu."""
    agora = datetime.utcnow()
    fila = _janelas[empresa_id]
    # Remove entradas antigas
    while fila and agora - fila[0] > _JANELA:
        fila.popleft()
    if len(fila) >= _LIMITE:
        return False
    fila.append(agora)
    return True
