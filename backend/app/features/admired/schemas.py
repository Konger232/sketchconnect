"""Admired sketchers list requests (design doc, item 36)."""
from typing import Optional

from pydantic import BaseModel, Field


class AdmiredAddRequest(BaseModel):
    """A name for the list, with an optional link to their page and where
    they sketch."""
    name: str = Field(min_length=1, max_length=80)
    link: Optional[str] = None
    location: Optional[str] = None


class AdmiredUpdateRequest(BaseModel):
    link: Optional[str] = None
    location: Optional[str] = None
