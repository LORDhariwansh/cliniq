import base64
import hashlib
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Union, Optional
import bcrypt
from cryptography.fernet import Fernet, InvalidToken
from jose import jwt, JWTError
from app.core.config import settings

_ENC_PREFIX = "enc:v1:"


def _derive_fernet_key(secret: str, salt: bytes = b"ponytail-cms-field-key-v1") -> bytes:
    digest = hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, 100_000, dklen=32)
    return base64.urlsafe_b64encode(digest)


def get_secret_cipher(custom_key: Optional[str] = None) -> Fernet:
    """Returns a Fernet AEAD cipher derived cleanly from backup/app secret key."""
    material = (custom_key or settings.SECRET_KEY).strip()
    return Fernet(_derive_fernet_key(material))


def encrypt_secret(plaintext: Optional[str]) -> Optional[str]:
    """Encrypts sensitive integration secrets cleanly before storing at rest."""
    if not plaintext:
        return plaintext
    if plaintext.startswith(_ENC_PREFIX):
        return plaintext
    token = get_secret_cipher().encrypt(plaintext.encode("utf-8")).decode("ascii")
    return f"{_ENC_PREFIX}{token}"


def decrypt_secret(value: Optional[str]) -> str:
    """Decrypts stored integration secret cleanly; tolerates legacy plaintext during dev."""
    if not value:
        return ""
    if not value.startswith(_ENC_PREFIX):
        return value
    raw = value[len(_ENC_PREFIX):]
    try:
        return get_secret_cipher().decrypt(raw.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError):
        return ""


def verify_password(plain_password: str, hashed_password: str) -> bool:
    try:
        return bcrypt.checkpw(
            plain_password.encode("utf-8")[:72],
            hashed_password.encode("utf-8")
        )
    except Exception:
        return False


def get_password_hash(password: str) -> str:
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(password.encode("utf-8")[:72], salt).decode("utf-8")


def create_access_token(
    subject: Union[str, Any],
    expires_delta: Optional[timedelta] = None,
    claims: Optional[dict] = None
) -> str:
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)

    to_encode = {"exp": expire, "sub": str(subject), "jti": uuid.uuid4().hex}
    if claims:
        to_encode.update(claims)
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_token(token: str) -> Optional[dict]:
    try:
        decoded = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        return decoded
    except JWTError:
        return None
