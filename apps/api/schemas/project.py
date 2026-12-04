from pydantic import BaseModel
from uuid import UUID
from datetime import datetime
from typing import Optional, List

class ProjectBase(BaseModel):
    name: str
    description: Optional[str] = None

class ProjectCreate(ProjectBase):
    pass

class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None

class ProjectShareUpdate(BaseModel):
    rotate: bool = False


class ProjectResponse(ProjectBase):
    id: UUID
    user_id: UUID
    is_public: bool = False
    share_token: Optional[str] = None
    created_at: datetime

    class Config:
        from_attributes = True
