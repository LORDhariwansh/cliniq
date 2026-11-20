from typing import Optional, List
from uuid import UUID
from pydantic import BaseModel, ConfigDict


class UserBase(BaseModel):
    username: str
    email: Optional[str] = None
    full_name: str
    phone: Optional[str] = None
    is_active: bool = True
    is_superuser: bool = False


class UserCreate(UserBase):
    password: str
    roles: List[str] = []
    quick_pin: Optional[str] = None


class UserUpdate(BaseModel):
    email: Optional[str] = None
    full_name: Optional[str] = None
    phone: Optional[str] = None
    password: Optional[str] = None
    quick_pin: Optional[str] = None
    roles: Optional[List[str]] = None
    is_active: Optional[bool] = None


class RoleSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    description: Optional[str] = None
    permissions: List[str] = []


class UserResponse(UserBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    roles: List[str] = []
    permissions: List[str] = []
