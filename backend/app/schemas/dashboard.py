from typing import List, Optional
from datetime import date, time
from uuid import UUID
from pydantic import BaseModel, ConfigDict


class DashboardQueueItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    appointment_id: UUID
    token_number: int
    patient_id: UUID
    patient_name: str
    patient_code: str
    patient_age: Optional[int] = None
    patient_gender: str
    doctor_name: str
    appointment_type: str
    status: str
    start_time: str
    wait_time_minutes: int


class DashboardAppointmentItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    appointment_id: UUID
    appointment_number: str
    patient_name: str
    doctor_name: str
    start_time: str
    appointment_type: str
    status: str


class DashboardStatsResponse(BaseModel):
    total_patients: int
    today_appointments: int
    patients_waiting: int
    completed_consultations: int
    cancelled_appointments: int
    today_collection: float
    monthly_revenue: float
    live_queue: List[DashboardQueueItem] = []
    upcoming_appointments: List[DashboardAppointmentItem] = []
