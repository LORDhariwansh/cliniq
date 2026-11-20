from app.schemas.common import ResponseBase, DataResponse, PaginatedResponse
from app.schemas.auth import Token, LoginRequest, QuickPinLoginRequest, UserProfileResponse, AuthResponse
from app.schemas.clinic import (
    ClinicBase, ClinicCreate, ClinicUpdate, ClinicSettingsSchema, ClinicResponse,
    DoctorBase, DoctorCreate, DoctorResponse, RoomBase, RoomCreate, RoomResponse
)
from app.schemas.user import UserBase, UserCreate, UserUpdate, RoleSchema, UserResponse

__all__ = [
    "ResponseBase",
    "DataResponse",
    "PaginatedResponse",
    "Token",
    "LoginRequest",
    "QuickPinLoginRequest",
    "UserProfileResponse",
    "AuthResponse",
    "ClinicBase",
    "ClinicCreate",
    "ClinicUpdate",
    "ClinicSettingsSchema",
    "ClinicResponse",
    "DoctorBase",
    "DoctorCreate",
    "DoctorResponse",
    "RoomBase",
    "RoomCreate",
    "RoomResponse",
    "UserBase",
    "UserCreate",
    "UserUpdate",
    "RoleSchema",
    "UserResponse",
]
