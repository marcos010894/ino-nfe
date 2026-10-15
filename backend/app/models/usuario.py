from sqlmodel import SQLModel, Field
from typing import Optional
from datetime import datetime

class Usuario(SQLModel, table=True):
    __tablename__ = "usuarios"
    
    id: Optional[int] = Field(default=None, primary_key=True)
    nome: str
    email: str = Field(index=True, unique=True)
    senha_hash: str
    cpf: str = Field(default="")
    telefone: str = Field(default="")
    ativo: bool = Field(default=True)
    is_admin: bool = Field(default=False)
    token_integracao: Optional[str] = Field(default=None, unique=True, index=True)
    # Senha original cifrada reversível (Fernet / CERT_ENCRYPTION_KEY).
    # Co-existe com `senha_hash` (bcrypt, autenticação). Admin precisa
    # mostrar a senha pro próprio dono: hash não dá; Fernet dá.
    # Risco documentado: se CERT_ENCRYPTION_KEY vazar, todas as senhas vazam.
    senha_cifrada: Optional[str] = Field(default=None)
    criado_em: datetime = Field(default_factory=datetime.utcnow)
