from typing import Optional, List
from uuid import UUID
from pydantic import BaseModel, Field, ConfigDict


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=100)
    password: str = Field(..., min_length=4)


class QuickPinLoginRequest(BaseModel):
    user_id: UUID
    pin: str = Field(..., min_length=4, max_length=6)


class UserProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    clinic_id: UUID
    clinic_name: str
    username: str
    email: Optional[str] = None
    full_name: str
    phone: Optional[str] = None
    roles: List[str] = []
    permissions: List[str] = []
    is_active: bool
    is_superuser: bool


class AuthResponse(BaseModel):
    token: Token
    user: UserProfileResponse
