from typing import List, Optional
from datetime import datetime, date, time
from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.orm import Session
from app.core.database import get_db
from app.core.dependencies import get_current_user, require_permission, require_role
from app.core.audit import log_audit_event
from app.models.clinic import Doctor, Room
from app.models.patient import Patient
from app.models.appointment import Appointment, DoctorSchedule, ClinicHoliday
from app.models.user import User
from app.schemas.appointment import (
    AppointmentCreate,
    AppointmentUpdate,
    AppointmentStatusUpdate,
    AppointmentResponse,
    DoctorAvailabilityResponse,
    AppointmentRescheduleRequest,
    DoctorScheduleSchema,
    DoctorScheduleCreate,
    ClinicHolidaySchema,
    ClinicHolidayCreate,
)
from app.services.whatsapp_ai.appointment_booking_service import (
    AppointmentBookingService,
    BookingError,
)

router = APIRouter()


def enrich_appointment_response(appt: Appointment) -> AppointmentResponse:
    res = AppointmentResponse.model_validate(appt)
    if appt.patient:
        res.patient_name = appt.patient.full_name
        res.patient_phone = appt.patient.phone
        res.patient_code = appt.patient.patient_id
        res.patient_age = appt.patient.age
        res.patient_gender = appt.patient.gender
        if getattr(appt.patient, "medical_history", None):
            res.patient_allergies = appt.patient.medical_history.known_allergies
    if appt.doctor:
        res.doctor_name = appt.doctor.full_name
    if appt.room:
        res.room_name = appt.room.name
    return res


@router.get("", response_model=List[AppointmentResponse], summary="List Appointments")
def list_appointments(
    appointment_date: Optional[date] = Query(None, description="Filter by date (default today)"),
    doctor_id: Optional[UUID] = None,
    status: Optional[str] = None,
    skip: int = 0,
    limit: int = 100,
    current_user: User = Depends(require_permission("appointments:read")),
    db: Session = Depends(get_db),
):
    query = db.query(Appointment).filter(
        Appointment.clinic_id == current_user.clinic_id,
        Appointment.is_deleted == False,
    )

    if appointment_date:
        query = query.filter(Appointment.appointment_date == appointment_date)
    if doctor_id:
        query = query.filter(Appointment.doctor_id == doctor_id)
    if status:
        query = query.filter(Appointment.status == status)

    appointments = (
        query.order_by(Appointment.appointment_date.asc(), Appointment.start_time.asc())
        .offset(skip)
        .limit(limit)
        .all()
    )
    return [enrich_appointment_response(a) for a in appointments]


@router.get("/queue", response_model=List[AppointmentResponse], summary="Today's Live Waiting Queue")
def get_waiting_queue(
    doctor_id: Optional[UUID] = None,
    current_user: User = Depends(require_permission("appointments:read")),
    db: Session = Depends(get_db),
):
    today = date.today()
    query = db.query(Appointment).filter(
        Appointment.clinic_id == current_user.clinic_id,
        Appointment.appointment_date == today,
        Appointment.status.in_(["BOOKED", "CONFIRMED", "RESCHEDULED", "SCHEDULED", "ARRIVED", "WAITING", "IN_CONSULTATION", "COMPLETED", "NO_SHOW"]),
        Appointment.is_deleted == False,
    )

    if doctor_id:
        query = query.filter(Appointment.doctor_id == doctor_id)

    queue = query.order_by(Appointment.token_number.asc()).all()
    return [enrich_appointment_response(a) for a in queue]


@router.get("/availability/slots", response_model=DoctorAvailabilityResponse, summary="Get Real-Time Doctor Available Slots")
def get_doctor_available_slots(
    doctor_id: UUID,
    target_date: date,
    include_past_today: bool = False,
    current_user: User = Depends(require_permission("appointments:read")),
    db: Session = Depends(get_db),
):
    try:
        data = AppointmentBookingService.get_available_slots(
            db=db,
            clinic_id=current_user.clinic_id,
            doctor_id=doctor_id,
            target_date=target_date,
            include_past_today=include_past_today,
        )
        return DoctorAvailabilityResponse(**data)
    except BookingError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.post("", response_model=AppointmentResponse, summary="Book Appointment")
def create_appointment(
    appt_data: AppointmentCreate,
    current_user: User = Depends(require_permission("appointments:write")),
    db: Session = Depends(get_db),
):
    try:
        appt = AppointmentBookingService.book_appointment(
            db=db,
            clinic_id=current_user.clinic_id,
            patient_id=appt_data.patient_id,
            doctor_id=appt_data.doctor_id,
            appointment_date=appt_data.appointment_date,
            start_time=appt_data.start_time,
            end_time=appt_data.end_time,
            duration_minutes=appt_data.duration_minutes,
            appointment_type=appt_data.appointment_type,
            source=appt_data.source,
            chief_complaint=appt_data.chief_complaint,
            notes=appt_data.notes,
            room_id=appt_data.room_id,
            is_override=appt_data.is_override,
            override_reason=appt_data.override_reason,
            user_id=current_user.id,
            enforce_schedule=False,
        )
        # Trigger outbound WhatsApp confirmation & schedule 24h/2h reminders lazily
        try:
            from app.services.whatsapp_ai.notification_service import NotificationService

            NotificationService.on_appointment_booked(db, appt)
        except Exception:
            pass
        return enrich_appointment_response(appt)
    except BookingError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.put("/{appointment_id}/reschedule", response_model=AppointmentResponse, summary="Reschedule Appointment")
def reschedule_appointment(
    appointment_id: UUID,
    reschedule_data: AppointmentRescheduleRequest,
    current_user: User = Depends(require_permission("appointments:write")),
    db: Session = Depends(get_db),
):
    try:
        appt = AppointmentBookingService.reschedule_appointment(
            db=db,
            clinic_id=current_user.clinic_id,
            appointment_id=appointment_id,
            new_date=reschedule_data.appointment_date,
            new_start_time=reschedule_data.start_time,
            reason=reschedule_data.reason,
            user_id=current_user.id,
            enforce_schedule=False,
        )
        try:
            from app.services.whatsapp_ai.notification_service import NotificationService

            NotificationService.on_appointment_rescheduled(db, appt)
        except Exception:
            pass
        return enrich_appointment_response(appt)
    except BookingError as e:
        raise HTTPException(status_code=e.status_code, detail=e.message)


@router.put("/{appointment_id}/status", response_model=AppointmentResponse, summary="Transition Appointment Status")
def update_appointment_status(
    appointment_id: UUID,
    status_data: AppointmentStatusUpdate,
    current_user: User = Depends(require_permission("appointments:write")),
    db: Session = Depends(get_db),
):
    appt = (
        db.query(Appointment)
        .filter(
            Appointment.id == appointment_id,
            Appointment.clinic_id == current_user.clinic_id,
            Appointment.is_deleted == False,
        )
        .first()
    )

    if not appt:
        raise HTTPException(status_code=404, detail="Appointment not found")

    old_status = appt.status
    if status_data.status == "CANCELLED":
        appt = AppointmentBookingService.cancel_appointment(
            db=db,
            clinic_id=current_user.clinic_id,
            appointment_id=appointment_id,
            reason=status_data.cancellation_reason or "Cancelled at clinic desk",
            user_id=current_user.id,
        )
        try:
            from app.services.whatsapp_ai.notification_service import NotificationService

            NotificationService.on_appointment_cancelled(db, appt)
        except Exception:
            pass
        return enrich_appointment_response(appt)

    appt.status = status_data.status
    if status_data.cancellation_reason:
        appt.cancellation_reason = status_data.cancellation_reason

    db.commit()
    db.refresh(appt)

    log_audit_event(
        db=db,
        clinic_id=current_user.clinic_id,
        user_id=current_user.id,
        action="STATUS_CHANGE",
        entity_type="Appointment",
        entity_id=str(appt.id),
        details=f"Changed appointment {appt.appointment_number} status from {old_status} to {appt.status}",
    )

    return enrich_appointment_response(appt)


@router.get("/schedules", response_model=List[DoctorScheduleSchema], summary="List Doctor Schedules")
def list_doctor_schedules(
    doctor_id: Optional[UUID] = None,
    current_user: User = Depends(require_permission("appointments:read")),
    db: Session = Depends(get_db),
):
    query = db.query(DoctorSchedule).filter(
        DoctorSchedule.clinic_id == current_user.clinic_id,
        DoctorSchedule.is_deleted == False,
    )
    if doctor_id:
        query = query.filter(DoctorSchedule.doctor_id == doctor_id)
    return query.all()


@router.post("/schedules", response_model=DoctorScheduleSchema, summary="Create or Update Doctor Schedule")
def create_doctor_schedule(
    sched_in: DoctorScheduleCreate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    doctor = (
        db.query(Doctor)
        .filter(Doctor.id == sched_in.doctor_id, Doctor.clinic_id == current_user.clinic_id, Doctor.is_deleted == False)
        .first()
    )
    if not doctor:
        raise HTTPException(status_code=404, detail="Doctor not found")

    sched = DoctorSchedule(clinic_id=current_user.clinic_id, **sched_in.model_dump())
    db.add(sched)
    db.commit()
    db.refresh(sched)
    return sched


@router.delete("/schedules/{schedule_id}", summary="Delete Doctor Schedule")
def delete_doctor_schedule(
    schedule_id: UUID,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    sched = (
        db.query(DoctorSchedule)
        .filter(DoctorSchedule.id == schedule_id, DoctorSchedule.clinic_id == current_user.clinic_id)
        .first()
    )
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")
    sched.is_deleted = True
    db.commit()
    return {"success": True}


@router.get("/holidays", response_model=List[ClinicHolidaySchema], summary="List Clinic Holidays")
def list_clinic_holidays(
    current_user: User = Depends(require_permission("appointments:read")),
    db: Session = Depends(get_db),
):
    return (
        db.query(ClinicHoliday)
        .filter(ClinicHoliday.clinic_id == current_user.clinic_id, ClinicHoliday.is_deleted == False)
        .order_by(ClinicHoliday.holiday_date.asc())
        .all()
    )


@router.post("/holidays", response_model=ClinicHolidaySchema, summary="Add Clinic Holiday")
def create_clinic_holiday(
    holiday_in: ClinicHolidayCreate,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    holiday = ClinicHoliday(clinic_id=current_user.clinic_id, **holiday_in.model_dump())
    db.add(holiday)
    db.commit()
    db.refresh(holiday)
    return holiday


@router.delete("/holidays/{holiday_id}", summary="Delete Clinic Holiday")
def delete_clinic_holiday(
    holiday_id: UUID,
    current_user: User = Depends(require_role("ADMIN")),
    db: Session = Depends(get_db),
):
    holiday = (
        db.query(ClinicHoliday)
        .filter(ClinicHoliday.id == holiday_id, ClinicHoliday.clinic_id == current_user.clinic_id)
        .first()
    )
    if not holiday:
        raise HTTPException(status_code=404, detail="Holiday not found")
    holiday.is_deleted = True
    db.commit()
    return {"success": True}
