from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db
from app.core.security import verify_password, create_access_token, get_password_hash
from app.core.dependencies import get_current_user, get_user_permissions
from app.core.audit import log_audit_event
from app.models.user import User, LoginSession
from app.models.clinic import Clinic
from app.schemas.auth import LoginRequest, QuickPinLoginRequest, AuthResponse, UserProfileResponse, Token

router = APIRouter()


def build_user_profile(user: User) -> UserProfileResponse:
    clinic_name = user.clinic.name if user.clinic else "Ponytail Dermatology"
    roles = [r.name for r in user.roles]
    permissions = get_user_permissions(user)
    return UserProfileResponse(
        id=user.id,
        clinic_id=user.clinic_id,
        clinic_name=clinic_name,
        username=user.username,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        roles=roles,
        permissions=permissions,
        is_active=user.is_active,
        is_superuser=user.is_superuser,
    )


@router.post("/login", response_model=AuthResponse, summary="Username & Password Login")
def login(login_data: LoginRequest, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == login_data.username, User.is_deleted == False).first()
    
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
        )
    
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account has been deactivated. Please contact your clinic administrator.",
        )
    
    if not verify_password(login_data.password, user.hashed_password):
        user.failed_login_attempts += 1
        db.commit()
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect username or password",
        )
    
    # Reset failed attempts and record login
    user.failed_login_attempts = 0
    user.last_login_at = datetime.now(timezone.utc)
    db.commit()

    # Generate JWT
    token_str = create_access_token(
        subject=user.id,
        claims={"username": user.username, "clinic_id": str(user.clinic_id)}
    )

    client_ip = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent", "")[:250]
    
    # Audit log
    log_audit_event(
        db=db,
        clinic_id=user.clinic_id,
        user_id=user.id,
        action="LOGIN",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Successful password login from {client_ip}",
        ip_address=client_ip
    )

    profile = build_user_profile(user)
    return AuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=profile
    )


@router.post("/quick-pin-login", response_model=AuthResponse, summary="PIN-Based Quick Unlock")
def quick_pin_login(pin_data: QuickPinLoginRequest, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.id == pin_data.user_id, User.is_deleted == False).first()
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or inactive",
        )
    
    if not user.quick_pin_hash or not verify_password(pin_data.pin, user.quick_pin_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid quick PIN",
        )

    user.last_login_at = datetime.now(timezone.utc)
    db.commit()

    token_str = create_access_token(
        subject=user.id,
        claims={"username": user.username, "clinic_id": str(user.clinic_id)}
    )

    client_ip = request.client.host if request.client else None
    log_audit_event(
        db=db,
        clinic_id=user.clinic_id,
        user_id=user.id,
        action="PIN_LOGIN",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Successful PIN unlock from {client_ip}",
        ip_address=client_ip
    )

    profile = build_user_profile(user)
    return AuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=profile
    )


@router.get("/me", response_model=UserProfileResponse, summary="Get Current Authenticated User")
def get_me(current_user: User = Depends(get_current_user)):
    return build_user_profile(current_user)


@router.post("/logout", summary="Logout Session")
def logout(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="LOGOUT",
        entity_type="User",
        entity_id=str(current_user.id),
        details="User logged out"
    )
    return {"success": True, "message": "Successfully logged out"}
