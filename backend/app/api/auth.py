from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlmodel import Session, select
from jose import jwt, JWTError
from app.models.database import get_session
from app.models.usuario import Usuario
from app.schemas.usuario import (
    UsuarioCreate,
    UsuarioLogin,
    UsuarioResponse,
    Token,
    InnosystemTokenRequest,
    InnosystemTokenResponse,
)
from app.core.security import get_password_hash, verify_password, create_access_token
from app.core.config import settings

router = APIRouter(prefix="/auth", tags=["Autenticação"])
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")

def get_current_user(token: str = Depends(oauth2_scheme), session: Session = Depends(get_session)) -> Usuario:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Credenciais inválidas",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, settings.secret_key, algorithms=["HS256"])
        email: str = payload.get("sub")
        if email is None:
            raise credentials_exception
    except JWTError:
        raise credentials_exception
        
    usuario = session.exec(select(Usuario).where(Usuario.email == email)).first()
    if usuario is None:
        raise credentials_exception
    return usuario


def get_current_admin(user: Usuario = Depends(get_current_user)) -> Usuario:
    """Dep FastAPI que exige perfil master. Bootstrap manual via SQL:
    `UPDATE usuarios SET is_admin=1 WHERE email='...';`"""
    if not user.is_admin:
        raise HTTPException(status_code=403, detail="Requer perfil admin.")
    return user


@router.post("/register", response_model=UsuarioResponse)
def register(user_in: UsuarioCreate, session: Session = Depends(get_session)):
    # Verifica se já existe o email
    user_db = session.exec(select(Usuario).where(Usuario.email == user_in.email)).first()
    if user_db:
        raise HTTPException(status_code=400, detail="Email já cadastrado.")
    
    novo_usuario = Usuario(
        nome=user_in.nome,
        email=user_in.email,
        senha_hash=get_password_hash(user_in.senha)
    )
    session.add(novo_usuario)
    session.commit()
    session.refresh(novo_usuario)
    return novo_usuario

@router.post("/login", response_model=Token)
def login(user_in: UsuarioLogin, session: Session = Depends(get_session)):
    user = session.exec(select(Usuario).where(Usuario.email == user_in.email)).first()
    if not user or not verify_password(user_in.senha, user.senha_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email ou senha incorretos",
        )
    
    access_token = create_access_token(data={"sub": user.email})
    return {"access_token": access_token, "token_type": "bearer"}

@router.get("/me", response_model=UsuarioResponse)
def get_me(current_user: Usuario = Depends(get_current_user), session: Session = Depends(get_session)):
    import secrets
    if not current_user.token_integracao:
        current_user.token_integracao = secrets.token_urlsafe(32)
        session.add(current_user)
        session.commit()
        session.refresh(current_user)
    # Adiciona o flag de token SSO InnoSystem sem expor o valor.
    data = current_user.model_dump()
    data["tem_innosystem_sso_token"] = bool(current_user.innosystem_sso_token)
    return UsuarioResponse(**data)


@router.get("/me/innosystem-token", response_model=InnosystemTokenResponse)
def get_innosystem_token(current_user: Usuario = Depends(get_current_user)):
    """Retorna o token SSO do InnoSystem do próprio usuário (pra mostrar na UI)."""
    return InnosystemTokenResponse(innosystem_sso_token=current_user.innosystem_sso_token)


@router.patch("/me/innosystem-token", response_model=InnosystemTokenResponse)
def set_innosystem_token(
    payload: InnosystemTokenRequest,
    current_user: Usuario = Depends(get_current_user),
    session: Session = Depends(get_session),
):
    """
    Salva/limpa o token SSO do InnoSystem no perfil do usuário.
    - string vazia ou None → limpa (desativa o atalho de Etiquetas).
    - Formato tolerante: 20..128 chars, URL-safe.
    """
    token = (payload.innosystem_sso_token or "").strip() or None

    if token is not None:
        if not (20 <= len(token) <= 128):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Token SSO inválido (comprimento esperado entre 20 e 128 caracteres).",
            )
        # Sanidade: evita colar algo com espaço ou quebra de linha
        if any(c.isspace() for c in token):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Token SSO não pode conter espaços.",
            )

    current_user.innosystem_sso_token = token
    session.add(current_user)
    session.commit()
    session.refresh(current_user)
    return InnosystemTokenResponse(innosystem_sso_token=current_user.innosystem_sso_token)
