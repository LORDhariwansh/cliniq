from typing import Generator, List, Callable, Optional
from uuid import UUID
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db
from app.core.security import decode_token
from app.models.user import User, Role, Permission, LoginSession, RevokedToken
from app.models.vendor import VendorUser


def _is_token_revoked(db: Session, token_jti: Optional[str]) -> bool:
    if not token_jti:
        return False
    session = db.query(LoginSession.is_revoked).filter(LoginSession.token_jti == token_jti).first()
    if session and session[0]:
        return True
    return db.query(RevokedToken.id).filter(RevokedToken.token_jti == token_jti).first() is not None

oauth2_scheme = OAuth2PasswordBearer(
    tokenUrl=f"{settings.API_V1_STR}/auth/login",
    auto_error=False
)


def get_current_user(
    db: Session = Depends(get_db),
    token: str = Depends(oauth2_scheme)
) -> User:
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication credentials not provided",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    payload = decode_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token payload missing subject identifier",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    if payload.get("user_type") == "VENDOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Vendor team accounts cannot directly access clinic clinical records without an authorized session.",
        )

    try:
        parsed_uid = UUID(str(user_id))
    except (ValueError, TypeError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed token subject identifier",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token_jti = payload.get("jti")
    if _is_token_revoked(db, token_jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session has been logged out or revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = db.query(User).filter(User.id == parsed_uid, User.is_deleted == False).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User no longer exists",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="User account is deactivated",
        )
    
    return user


def get_current_active_user(
    current_user: User = Depends(get_current_user)
) -> User:
    return current_user


def get_user_permissions(user: User) -> List[str]:
    if user.is_superuser:
        return ["*"]
    
    perms = set()
    for role in user.roles:
        for perm in role.permissions:
            perms.add(perm.code)
    return list(perms)


def require_permission(permission_code: str) -> Callable:
    def dependency(user: User = Depends(get_current_user)) -> User:
        if user.is_superuser:
            return user
        user_perms = get_user_permissions(user)
        if permission_code not in user_perms and "*" not in user_perms:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Missing required permission: '{permission_code}'"
            )
        return user
    return dependency


def require_any_permission(permission_codes: List[str]) -> Callable:
    def dependency(user: User = Depends(get_current_user)) -> User:
        if user.is_superuser:
            return user
        user_perms = set(get_user_permissions(user))
        if "*" in user_perms or any(code in user_perms for code in permission_codes):
            return user
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Missing required permission (one of: {', '.join(permission_codes)})"
        )
    return dependency


def require_role(role_name: str) -> Callable:
    def dependency(user: User = Depends(get_current_user)) -> User:
        if user.is_superuser:
            return user
        role_names = [r.name.upper() for r in user.roles]
        if role_name.upper() not in role_names:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied. Requires role '{role_name}'"
            )
        return user
    return dependency


def get_current_vendor_user(
    db: Session = Depends(get_db),
    token: str = Depends(oauth2_scheme)
) -> VendorUser:
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Vendor authentication token required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    payload = decode_token(token)
    if not payload:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired authentication session",
            headers={"WWW-Authenticate": "Bearer"},
        )
    
    if payload.get("user_type") != "VENDOR":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied. Requires vendor administrator credentials.",
        )
    
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid vendor session token",
        )

    try:
        parsed_vid = UUID(str(user_id))
    except (ValueError, TypeError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid vendor session identifier",
        )

    token_jti = payload.get("jti")
    if _is_token_revoked(db, token_jti):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Vendor session has been logged out or revoked",
            headers={"WWW-Authenticate": "Bearer"},
        )

    vendor_user = db.query(VendorUser).filter(VendorUser.id == parsed_vid, VendorUser.is_deleted == False).first()
    if not vendor_user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Vendor user account does not exist",
        )
    
    if not vendor_user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Vendor user account is suspended",
        )
    
    return vendor_user


def require_vendor_role(role_name: str) -> Callable:
    def dependency(vendor_user: VendorUser = Depends(get_current_vendor_user)) -> VendorUser:
        if vendor_user.role.upper() == "SUPER_ADMIN":
            return vendor_user
        if vendor_user.role.upper() != role_name.upper():
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Vendor role '{role_name}' required"
            )
        return vendor_user
    return dependency

