from typing import List
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.security import get_password_hash
from app.core.dependencies import get_current_user, require_role, get_user_permissions
from app.core.audit import log_audit_event
from app.models.user import User, Role, Permission
from app.schemas.user import UserResponse, UserCreate, UserUpdate, RoleSchema

router = APIRouter()


@router.get("", response_model=List[UserResponse], summary="List Clinic Users")
def list_users(current_user: User = Depends(require_role("ADMIN")), db: Session = Depends(get_db)):
    users = db.query(User).filter(
        User.clinic_id == current_user.clinic_id,
        User.is_deleted == False
    ).all()
    
    results = []
    for u in users:
        results.append(UserResponse(
            id=u.id,
            clinic_id=u.clinic_id,
            username=u.username,
            email=u.email,
            full_name=u.full_name,
            phone=u.phone,
            is_active=u.is_active,
            is_superuser=u.is_superuser,
            roles=[r.name for r in u.roles],
            permissions=get_user_permissions(u)
        ))
    return results


@router.post("", response_model=UserResponse, summary="Create New User")
def create_user(
    user_data: UserCreate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db)
):
    existing = db.query(User).filter(User.username == user_data.username).first()
    if existing:
        raise HTTPException(status_code=400, detail="Username already in use")

    if len(user_data.password or "") < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters long")

    # Prevent non-superuser clinic admins from escalating accounts to superuser
    allow_superuser = bool(user_data.is_superuser and current_user.is_superuser)
    if user_data.is_superuser and not current_user.is_superuser:
        raise HTTPException(status_code=403, detail="Only an existing superuser may grant superuser privileges")

    hashed_pwd = get_password_hash(user_data.password)
    pin_hash = get_password_hash(user_data.quick_pin) if user_data.quick_pin else None

    user = User(
        clinic_id=current_user.clinic_id,
        username=user_data.username,
        email=user_data.email,
        full_name=user_data.full_name,
        phone=user_data.phone,
        hashed_password=hashed_pwd,
        quick_pin_hash=pin_hash,
        is_active=user_data.is_active,
        is_superuser=allow_superuser
    )

    if user_data.roles:
        roles = db.query(Role).filter(
            Role.clinic_id == current_user.clinic_id,
            Role.name.in_(user_data.roles)
        ).all()
        user.roles = roles

    db.add(user)
    db.commit()
    db.refresh(user)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="CREATE",
        entity_type="User",
        entity_id=str(user.id),
        details=f"Created user {user.username}"
    )

    return UserResponse(
        id=user.id,
        clinic_id=user.clinic_id,
        username=user.username,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        is_active=user.is_active,
        is_superuser=user.is_superuser,
        roles=[r.name for r in user.roles],
        permissions=get_user_permissions(user)
    )


@router.get("/roles", response_model=List[RoleSchema], summary="List Roles")
def list_roles(current_user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    roles = db.query(Role).filter(Role.clinic_id == current_user.clinic_id).all()
    results = []
    for r in roles:
        results.append(RoleSchema(
            id=r.id,
            name=r.name,
            description=r.description,
            permissions=[p.code for p in r.permissions]
        ))
    return results
