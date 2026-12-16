from datetime import date, datetime
from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy import func
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.dependencies import get_current_user, get_user_permissions
from app.models.patient import Patient
from app.models.appointment import Appointment
from app.models.clinic import Doctor
from app.models.billing import Payment
from app.models.user import User
from app.schemas.dashboard import (
    DashboardStatsResponse, DashboardQueueItem, DashboardAppointmentItem
)

router = APIRouter()


@router.get("/stats", response_model=DashboardStatsResponse, summary="Operational Dashboard Live Metrics")
def get_dashboard_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db)
):
    today = date.today()
    clinic_id = current_user.clinic_id

    # 1. Total registered patients
    total_patients = db.query(func.count(Patient.id)).filter(
        Patient.clinic_id == clinic_id,
        Patient.is_deleted == False,
        Patient.status != "MERGED"
    ).scalar() or 0

    # 2. Today's appointments count
    today_appointments = db.query(func.count(Appointment.id)).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.appointment_date == today,
        Appointment.is_deleted == False
    ).scalar() or 0

    # 3. Patients currently waiting / arrived
    patients_waiting = db.query(func.count(Appointment.id)).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.appointment_date == today,
        Appointment.status.in_(["ARRIVED", "WAITING"]),
        Appointment.is_deleted == False
    ).scalar() or 0

    # 4. Completed consultations today
    completed_consultations = db.query(func.count(Appointment.id)).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.appointment_date == today,
        Appointment.status == "COMPLETED",
        Appointment.is_deleted == False
    ).scalar() or 0

    # 5. Cancelled appointments
    cancelled_appointments = db.query(func.count(Appointment.id)).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.appointment_date == today,
        Appointment.status == "CANCELLED",
        Appointment.is_deleted == False
    ).scalar() or 0

    # 6. Live queue appointments
    queue_records = db.query(Appointment).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.appointment_date == today,
        Appointment.status.in_(["ARRIVED", "WAITING", "IN_CONSULTATION"]),
        Appointment.is_deleted == False
    ).order_by(Appointment.token_number.asc()).all()

    live_queue: List[DashboardQueueItem] = []
    now_time = datetime.now()
    for q in queue_records:
        wait_mins = 0
        if q.start_time:
            # Approx elapsed minutes from appointment start
            appt_dt = datetime.combine(today, q.start_time)
            if now_time > appt_dt:
                wait_mins = int((now_time - appt_dt).total_seconds() / 60)

        live_queue.append(DashboardQueueItem(
            appointment_id=q.id,
            token_number=q.token_number or 0,
            patient_id=q.patient.id if q.patient else q.id,
            patient_name=q.patient.full_name if q.patient else "Patient",
            patient_code=q.patient.patient_id if q.patient else "PT-0000",
            patient_age=q.patient.age if q.patient else None,
            patient_gender=q.patient.gender if q.patient else "Unknown",
            doctor_name=q.doctor.full_name if q.doctor else "Dermatologist",
            appointment_type=q.appointment_type,
            status=q.status,
            start_time=q.start_time.strftime("%H:%M") if q.start_time else "00:00",
            wait_time_minutes=wait_mins
        ))

    # 7. Today's upcoming appointments
    upcoming_records = db.query(Appointment).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.appointment_date == today,
        Appointment.is_deleted == False
    ).order_by(Appointment.start_time.asc()).limit(10).all()

    upcoming_appointments: List[DashboardAppointmentItem] = []
    for u in upcoming_records:
        upcoming_appointments.append(DashboardAppointmentItem(
            appointment_id=u.id,
            appointment_number=u.appointment_number,
            patient_name=u.patient.full_name if u.patient else "Patient",
            doctor_name=u.doctor.full_name if u.doctor else "Doctor",
            start_time=u.start_time.strftime("%H:%M") if u.start_time else "00:00",
            appointment_type=u.appointment_type,
            status=u.status
        ))

    user_perms = set(get_user_permissions(current_user))
    can_view_revenue = "*" in user_perms or "reports:read" in user_perms

    today_collection = 0.0
    monthly_revenue = 0.0
    if can_view_revenue:
        today_collection = db.query(func.coalesce(func.sum(Payment.amount), 0.0)).filter(
            Payment.clinic_id == clinic_id,
            Payment.payment_date == today,
            Payment.is_deleted == False,
        ).scalar() or 0.0

        month_start = today.replace(day=1)
        monthly_revenue = db.query(func.coalesce(func.sum(Payment.amount), 0.0)).filter(
            Payment.clinic_id == clinic_id,
            Payment.payment_date >= month_start,
            Payment.payment_date <= today,
            Payment.is_deleted == False,
        ).scalar() or 0.0

    return DashboardStatsResponse(
        total_patients=total_patients,
        today_appointments=today_appointments,
        patients_waiting=patients_waiting,
        completed_consultations=completed_consultations,
        cancelled_appointments=cancelled_appointments,
        today_collection=round(float(today_collection), 2),
        monthly_revenue=round(float(monthly_revenue), 2),
        live_queue=live_queue,
        upcoming_appointments=upcoming_appointments
    )
