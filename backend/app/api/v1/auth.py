from datetime import datetime, timedelta, timezone
from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.orm import Session
from app.core.config import settings
from app.core.database import get_db
from app.core.security import verify_password, create_access_token, decode_token
from app.core.dependencies import (
    _is_token_revoked,
    get_current_user,
    get_user_permissions,
    get_current_vendor_user,
    oauth2_scheme,
)
from app.core.audit import log_audit_event
from app.models.user import User, LoginSession, RevokedToken
from app.models.vendor import VendorUser
from app.schemas.auth import LoginRequest, QuickPinLoginRequest, AuthResponse, UserProfileResponse, Token
from app.schemas.vendor import VendorLoginRequest, VendorAuthResponse, VendorUserProfileResponse

router = APIRouter()


def _check_account_lockout(account, db: Session) -> None:
    attempts = getattr(account, "failed_login_attempts", 0) or 0
    if attempts < settings.MAX_LOGIN_ATTEMPTS:
        return
    now = datetime.now(timezone.utc)
    last_attempt = getattr(account, "updated_at", None)
    if last_attempt:
        if last_attempt.tzinfo is None:
            last_attempt = last_attempt.replace(tzinfo=timezone.utc)
        lock_until = last_attempt + timedelta(minutes=settings.ACCOUNT_LOCKOUT_MINUTES)
        if now < lock_until:
            remaining_mins = max(1, int((lock_until - now).total_seconds() // 60) + 1)
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"Account temporarily locked due to too many failed attempts. Try again in {remaining_mins} minute(s).",
            )
    # Lockout window expired -> reset cleanly
    account.failed_login_attempts = 0
    db.commit()


def _record_failed_attempt(
    db: Session,
    account,
    action: str,
    entity_type: str,
    clinic_id=None,
    client_ip: str = None,
) -> None:
    account.failed_login_attempts = (account.failed_login_attempts or 0) + 1
    account.updated_at = datetime.now(timezone.utc)
    db.commit()
    if clinic_id:
        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=account.id if entity_type == "User" else None,
            action=action,
            entity_type=entity_type,
            entity_id=str(account.id),
            details=f"Failed authentication attempt #{account.failed_login_attempts} from {client_ip}",
            ip_address=client_ip,
        )


def _create_clinic_session(db: Session, user: User, request: Request, claims: dict) -> str:
    user.failed_login_attempts = 0
    user.last_login_at = datetime.now(timezone.utc)
    token_str = create_access_token(subject=user.id, claims=claims)
    decoded = decode_token(token_str) or {}
    jti = decoded.get("jti")
    client_ip = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent", "")[:250]
    if jti:
        expires_at = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
        db.add(
            LoginSession(
                user_id=user.id,
                token_jti=jti,
                ip_address=client_ip,
                user_agent=user_agent,
                expires_at=expires_at,
                is_revoked=False,
            )
        )
    db.commit()
    return token_str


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
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account has been deactivated. Please contact your clinic administrator.",
        )

    _check_account_lockout(user, db)
    client_ip = request.client.host if request.client else None
    if not verify_password(login_data.password, user.hashed_password):
        _record_failed_attempt(db, user, "LOGIN_FAILED", "User", clinic_id=user.clinic_id, client_ip=client_ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")

    token_str = _create_clinic_session(db, user, request, {"username": user.username, "clinic_id": str(user.clinic_id)})
    log_audit_event(
        db=db,
        clinic_id=user.clinic_id,
        user_id=user.id,
        action="LOGIN",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Successful password login from {client_ip}",
        ip_address=client_ip,
    )
    return AuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=build_user_profile(user),
    )


@router.post("/quick-pin-login", response_model=AuthResponse, summary="PIN-Based Quick Unlock")
def quick_pin_login(pin_data: QuickPinLoginRequest, request: Request, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else None
    forwarded_for = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    loopback_hosts = {"127.0.0.1", "::1", "localhost", "testclient", None}
    if client_ip not in loopback_hosts or (forwarded_for and forwarded_for not in loopback_hosts):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Quick PIN unlock is restricted to the local clinic terminal.",
        )

    auth_header = request.headers.get("authorization") or ""
    if auth_header.lower().startswith("bearer "):
        caller_token = auth_header.split(" ", 1)[1].strip()
        caller_payload = decode_token(caller_token)
        if caller_payload and str(caller_payload.get("sub") or "") != str(pin_data.user_id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cannot switch or escalate to another user account via PIN unlock.",
            )

    user = db.query(User).filter(User.id == pin_data.user_id, User.is_deleted == False).first()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive")

    is_admin_target = user.is_superuser or any(r.name.upper() == "ADMIN" for r in user.roles)
    if is_admin_target:
        now_utc = datetime.now(timezone.utc)
        active_session = (
            db.query(LoginSession)
            .filter(
                LoginSession.user_id == user.id,
                LoginSession.is_revoked == False,
                LoginSession.expires_at > now_utc,
                LoginSession.ip_address == client_ip,
            )
            .first()
        )
        if not active_session:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator PIN unlock requires an active password session on this terminal.",
            )

    _check_account_lockout(user, db)
    if not user.quick_pin_hash or not verify_password(pin_data.pin, user.quick_pin_hash):
        _record_failed_attempt(db, user, "PIN_LOGIN_FAILED", "User", clinic_id=user.clinic_id, client_ip=client_ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid quick PIN")

    token_str = _create_clinic_session(db, user, request, {"username": user.username, "clinic_id": str(user.clinic_id)})
    log_audit_event(
        db=db,
        clinic_id=user.clinic_id,
        user_id=user.id,
        action="PIN_LOGIN",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Successful PIN unlock from {client_ip}",
        ip_address=client_ip,
    )
    return AuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=build_user_profile(user),
    )


@router.get("/me", response_model=UserProfileResponse, summary="Get Current Authenticated User")
def get_me(current_user: User = Depends(get_current_user)):
    return build_user_profile(current_user)


@router.post("/reception/login", response_model=AuthResponse, summary="Receptionist Desk Authentication")
def reception_login(login_data: LoginRequest, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == login_data.username, User.is_deleted == False).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is deactivated. Contact clinic administrator.")

    role_names = [r.name.upper() for r in user.roles]
    if "RECEPTIONIST" not in role_names and not user.is_superuser and "ADMIN" not in role_names:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: This login portal is strictly for Reception Desk staff. Doctors should log in via /doctor/login.",
        )

    _check_account_lockout(user, db)
    client_ip = request.client.host if request.client else None
    if not verify_password(login_data.password, user.hashed_password):
        _record_failed_attempt(db, user, "LOGIN_FAILED", "User", clinic_id=user.clinic_id, client_ip=client_ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")

    token_str = _create_clinic_session(
        db, user, request, {"username": user.username, "clinic_id": str(user.clinic_id), "user_type": "CLINIC", "role": "RECEPTIONIST"}
    )
    log_audit_event(
        db=db,
        clinic_id=user.clinic_id,
        user_id=user.id,
        action="RECEPTION_LOGIN",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Receptionist portal login from {client_ip}",
        ip_address=client_ip,
    )
    return AuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=build_user_profile(user),
    )


@router.post("/doctor/login", response_model=AuthResponse, summary="Doctor Consultation Portal Authentication")
def doctor_login(login_data: LoginRequest, request: Request, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == login_data.username, User.is_deleted == False).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")
    if not user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is deactivated. Contact clinic administrator.")

    role_names = [r.name.upper() for r in user.roles]
    if "DOCTOR" not in role_names and not user.is_superuser and "ADMIN" not in role_names:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: This login portal is strictly for Consulting Doctors. Front-desk staff should log in via /reception/login.",
        )

    _check_account_lockout(user, db)
    client_ip = request.client.host if request.client else None
    if not verify_password(login_data.password, user.hashed_password):
        _record_failed_attempt(db, user, "LOGIN_FAILED", "User", clinic_id=user.clinic_id, client_ip=client_ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Incorrect username or password")

    token_str = _create_clinic_session(
        db, user, request, {"username": user.username, "clinic_id": str(user.clinic_id), "user_type": "CLINIC", "role": "DOCTOR"}
    )
    log_audit_event(
        db=db,
        clinic_id=user.clinic_id,
        user_id=user.id,
        action="DOCTOR_LOGIN",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Doctor consultation portal login from {client_ip}",
        ip_address=client_ip,
    )
    return AuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=build_user_profile(user),
    )


@router.post("/admin/login", response_model=VendorAuthResponse, summary="Vendor Support & Super Admin Login")
def vendor_login(login_data: VendorLoginRequest, request: Request, db: Session = Depends(get_db)):
    vendor_user = db.query(VendorUser).filter(
        (VendorUser.username == login_data.username) | (VendorUser.email == login_data.username),
        VendorUser.is_deleted == False
    ).first()

    if not vendor_user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid vendor username or password")
    if not vendor_user.is_active:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Vendor account has been suspended")

    _check_account_lockout(vendor_user, db)
    client_ip = request.client.host if request.client else None
    if not verify_password(login_data.password, vendor_user.hashed_password):
        _record_failed_attempt(db, vendor_user, "VENDOR_LOGIN_FAILED", "VendorUser", client_ip=client_ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid vendor username or password")

    vendor_user.failed_login_attempts = 0
    vendor_user.last_login_at = datetime.now(timezone.utc)
    db.commit()

    token_str = create_access_token(
        subject=vendor_user.id,
        claims={
            "username": vendor_user.username,
            "user_type": "VENDOR",
            "role": vendor_user.role,
            "login_portal": "VENDOR_ADMIN"
        }
    )

    profile = VendorUserProfileResponse(
        id=vendor_user.id,
        username=vendor_user.username,
        email=vendor_user.email,
        full_name=vendor_user.full_name,
        phone=vendor_user.phone,
        role=vendor_user.role,
        is_active=vendor_user.is_active,
        user_type="VENDOR",
    )

    return VendorAuthResponse(
        token=Token(access_token=token_str, expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60),
        user=profile
    )


@router.get("/vendor/me", response_model=VendorUserProfileResponse, summary="Get Current Authenticated Vendor User")
def get_vendor_me(current_vendor: VendorUser = Depends(get_current_vendor_user)):
    return VendorUserProfileResponse(
        id=current_vendor.id,
        username=current_vendor.username,
        email=current_vendor.email,
        full_name=current_vendor.full_name,
        phone=current_vendor.phone,
        role=current_vendor.role,
        is_active=current_vendor.is_active,
        user_type="VENDOR",
    )


def _revoke_token_jti(db: Session, payload: dict, user_type: str) -> None:
    jti = payload.get("jti")
    if not jti:
        return
    exp_ts = payload.get("exp")
    expires_at = datetime.fromtimestamp(exp_ts, tz=timezone.utc) if isinstance(exp_ts, (int, float)) else None
    if not db.query(RevokedToken.id).filter(RevokedToken.token_jti == jti).first():
        db.add(RevokedToken(token_jti=jti, user_type=user_type, expires_at=expires_at))
    if user_type == "CLINIC":
        session = db.query(LoginSession).filter(LoginSession.token_jti == jti).first()
        if session:
            session.is_revoked = True
    db.commit()


@router.post("/vendor/logout", summary="Logout Vendor Session")
def vendor_logout(
    token: str = Depends(oauth2_scheme),
    current_vendor: VendorUser = Depends(get_current_vendor_user),
    db: Session = Depends(get_db),
):
    payload = decode_token(token) or {}
    _revoke_token_jti(db, payload, "VENDOR")
    return {"success": True, "message": "Vendor session logged out"}


@router.post("/logout", summary="Logout Session")
def logout(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
):
    if not token:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication credentials not provided")
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    if payload.get("user_type") == "VENDOR":
        get_current_vendor_user(db=db, token=token)
        _revoke_token_jti(db, payload, "VENDOR")
        return {"success": True, "message": "Vendor session logged out"}

    current_user = get_current_user(db=db, token=token)
    _revoke_token_jti(db, payload, "CLINIC")
    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="LOGOUT",
        entity_type="User",
        entity_id=str(current_user.id),
        details="User logged out and session revoked"
    )
    return {"success": True, "message": "Successfully logged out"}
