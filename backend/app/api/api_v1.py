from fastapi import APIRouter
from app.api.v1 import auth, health, clinic, users

api_router = APIRouter()

api_router.include_router(health.router, prefix="/health", tags=["Health"])
api_router.include_router(auth.router, prefix="/auth", tags=["Authentication"])
api_router.include_router(clinic.router, prefix="/clinic", tags=["Clinic Settings"])
api_router.include_router(users.router, prefix="/users", tags=["Users & Access"])
