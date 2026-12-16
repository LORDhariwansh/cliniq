import re
from datetime import date, datetime, time, timedelta
from typing import Any, Dict, List, Optional, Tuple
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.core.audit import log_audit_event
from app.models.appointment import Appointment, ClinicHoliday, DoctorSchedule
from app.models.clinic import Clinic, ClinicSettings, Doctor, Room
from app.models.notification import NotificationJob
from app.models.patient import Patient, PatientMedicalHistory


class BookingError(Exception):
    """Base error for booking operations."""

    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class SlotCollisionError(BookingError):
    def __init__(self, message: str):
        super().__init__(message, status_code=409)


class AppointmentBookingService:
    """Shared transactional booking & doctor availability engine for CMS & WhatsApp AI."""

    DEFAULT_HOURS = {
        "monday": {"start": "09:00", "end": "20:00"},
        "tuesday": {"start": "09:00", "end": "20:00"},
        "wednesday": {"start": "09:00", "end": "20:00"},
        "thursday": {"start": "09:00", "end": "20:00"},
        "friday": {"start": "09:00", "end": "20:00"},
        "saturday": {"start": "09:00", "end": "18:00"},
    }

    @staticmethod
    def extract_last_10_digits(phone_str: str) -> str:
        digits = re.sub(r"\D", "", phone_str or "")
        return digits[-10:] if len(digits) >= 10 else digits

    @staticmethod
    def normalize_whatsapp_phone(phone_str: str) -> str:
        digits = re.sub(r"\D", "", phone_str or "")
        if len(digits) == 10:
            return "91" + digits
        return digits

    @staticmethod
    def generate_patient_id(db: Session, clinic_id: UUID) -> str:
        settings_obj = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == clinic_id).first()
        prefix = settings_obj.patient_id_prefix if settings_obj else "PT-"
        year = datetime.now().year

        count = db.query(func.count(Patient.id)).filter(Patient.clinic_id == clinic_id).scalar() or 0
        candidate = f"{prefix}{year}-{count + 1:04d}"
        while db.query(Patient).filter(Patient.clinic_id == clinic_id, Patient.patient_id == candidate).first():
            count += 1
            candidate = f"{prefix}{year}-{count + 1:04d}"
        return candidate

    @classmethod
    def find_patient_by_phone(cls, db: Session, clinic_id: UUID, phone: str) -> Optional[Patient]:
        last10 = cls.extract_last_10_digits(phone)
        if not last10:
            return None
        return (
            db.query(Patient)
            .filter(
                Patient.clinic_id == clinic_id,
                Patient.is_deleted == False,
                Patient.status != "MERGED",
                or_(
                    Patient.phone.ilike(f"%{last10}%"),
                    Patient.alternate_phone.ilike(f"%{last10}%"),
                ),
            )
            .order_by(Patient.created_at.asc())
            .first()
        )

    @classmethod
    def find_or_create_patient(
        cls,
        db: Session,
        clinic_id: UUID,
        phone: str,
        full_name: str,
        age: Optional[int] = None,
        gender: str = "Other",
        chief_complaint: Optional[str] = None,
        referral_source: str = "WhatsApp",
    ) -> Tuple[Patient, bool]:
        """Returns (patient, created_new) without creating duplicate phone records."""
        existing = cls.find_patient_by_phone(db, clinic_id, phone)
        if existing:
            updated = False
            if age is not None and existing.age is None:
                existing.age = age
                updated = True
            if updated:
                db.flush()
            return existing, False

        clean_name = " ".join((full_name or "WhatsApp Patient").strip().split())
        parts = clean_name.split(" ", 1)
        first_name = parts[0][:100]
        last_name = (parts[1] if len(parts) > 1 and parts[1].strip() else "-")[:100]
        norm_phone = cls.normalize_whatsapp_phone(phone)
        formatted_phone = f"+{norm_phone}" if norm_phone else phone.strip()

        patient = Patient(
            clinic_id=clinic_id,
            patient_id=cls.generate_patient_id(db, clinic_id),
            first_name=first_name,
            last_name=last_name,
            full_name=clean_name,
            age=age,
            gender=gender if gender in ("Male", "Female", "Other") else "Other",
            phone=formatted_phone,
            referral_source=referral_source,
            patient_category="General",
        )
        db.add(patient)
        db.flush()

        history = PatientMedicalHistory(
            clinic_id=clinic_id,
            patient_id=patient.id,
            chief_complaint=chief_complaint,
        )
        db.add(history)
        db.flush()
        return patient, True

    @classmethod
    def list_doctors(
        cls,
        db: Session,
        clinic_id: UUID,
        department_or_query: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        query = db.query(Doctor).filter(
            Doctor.clinic_id == clinic_id,
            Doctor.is_deleted == False,
            Doctor.is_active == True,
        )
        doctors = query.order_by(Doctor.full_name.asc()).all()

        if department_or_query and department_or_query.strip().lower() not in ("all", "any", ""):
            term = department_or_query.strip().lower()
            filtered = [
                d
                for d in doctors
                if term in (d.full_name or "").lower()
                or term in (d.specialization or "").lower()
                or term in (d.department or "").lower()
                or term in (d.qualification or "").lower()
            ]
            if filtered:
                doctors = filtered

        results = []
        for doc in doctors:
            schedules = (
                db.query(DoctorSchedule)
                .filter(
                    DoctorSchedule.clinic_id == clinic_id,
                    DoctorSchedule.doctor_id == doc.id,
                    DoctorSchedule.is_active == True,
                    DoctorSchedule.is_deleted == False,
                )
                .all()
            )
            results.append(
                {
                    "id": str(doc.id),
                    "full_name": doc.full_name,
                    "qualification": doc.qualification,
                    "specialization": doc.specialization,
                    "department": doc.department,
                    "consultation_fee": doc.consultation_fee,
                    "appointment_duration": doc.appointment_duration,
                    "schedules": [
                        {
                            "day_of_week": s.day_of_week,
                            "start_time": s.start_time.strftime("%H:%M"),
                            "end_time": s.end_time.strftime("%H:%M"),
                            "slot_duration": s.slot_duration,
                        }
                        for s in schedules
                    ],
                }
            )
        return results

    @classmethod
    def _parse_hhmm(cls, val: Any, fallback: time) -> time:
        if isinstance(val, time):
            return val
        if isinstance(val, str):
            parts = val.strip().split(":")
            if len(parts) >= 2:
                return time(int(parts[0]), int(parts[1]))
        return fallback

    @classmethod
    def get_available_slots(
        cls,
        db: Session,
        clinic_id: UUID,
        doctor_id: UUID,
        target_date: date,
        include_past_today: bool = False,
    ) -> Dict[str, Any]:
        doctor = (
            db.query(Doctor)
            .filter(
                Doctor.id == doctor_id,
                Doctor.clinic_id == clinic_id,
                Doctor.is_deleted == False,
                Doctor.is_active == True,
            )
            .first()
        )
        if not doctor:
            raise BookingError("Doctor not found or inactive", status_code=404)

        settings_obj = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == clinic_id).first()
        tz_name = settings_obj.timezone if settings_obj else "Asia/Kolkata"
        try:
            now_local = datetime.now(ZoneInfo(tz_name))
        except Exception:
            now_local = datetime.now()

        if target_date < now_local.date():
            return {
                "available": False,
                "doctor_id": str(doctor.id),
                "doctor_name": doctor.full_name,
                "date": target_date.isoformat(),
                "reason": "Cannot retrieve availability for a past date.",
                "slots": [],
            }

        # Check explicit clinic holiday
        holiday = (
            db.query(ClinicHoliday)
            .filter(
                ClinicHoliday.clinic_id == clinic_id,
                ClinicHoliday.holiday_date == target_date,
                ClinicHoliday.is_deleted == False,
            )
            .first()
        )
        if holiday:
            return {
                "available": False,
                "doctor_id": str(doctor.id),
                "doctor_name": doctor.full_name,
                "date": target_date.isoformat(),
                "reason": f"Clinic holiday: {holiday.name}",
                "slots": [],
            }

        day_name = target_date.strftime("%A")  # e.g., Monday
        day_key = day_name.lower()

        # Check explicit DoctorSchedule entries
        all_doc_schedules = (
            db.query(DoctorSchedule)
            .filter(
                DoctorSchedule.clinic_id == clinic_id,
                DoctorSchedule.doctor_id == doctor.id,
                DoctorSchedule.is_active == True,
                DoctorSchedule.is_deleted == False,
            )
            .all()
        )

        windows: List[Tuple[time, time, int, Optional[int]]] = []
        if all_doc_schedules:
            day_schedules = [s for s in all_doc_schedules if s.day_of_week.strip().lower() == day_key]
            if not day_schedules:
                return {
                    "available": False,
                    "doctor_id": str(doctor.id),
                    "doctor_name": doctor.full_name,
                    "date": target_date.isoformat(),
                    "reason": f"Dr. {doctor.full_name} does not have consultation hours on {day_name}.",
                    "slots": [],
                }
            for s in day_schedules:
                windows.append((s.start_time, s.end_time, s.slot_duration or doctor.appointment_duration, s.max_patients))
        else:
            # Fallback to ClinicSettings.weekly_holidays + working_hours
            weekly_holidays = [h.strip().lower() for h in (settings_obj.weekly_holidays if settings_obj and settings_obj.weekly_holidays else ["Sunday"])]
            if day_key in weekly_holidays:
                return {
                    "available": False,
                    "doctor_id": str(doctor.id),
                    "doctor_name": doctor.full_name,
                    "date": target_date.isoformat(),
                    "reason": f"Clinic is closed on {day_name} (weekly holiday).",
                    "slots": [],
                }
            working_hours = (settings_obj.working_hours if settings_obj and settings_obj.working_hours else cls.DEFAULT_HOURS)
            day_cfg = working_hours.get(day_key) or working_hours.get(day_name)
            if not day_cfg:
                return {
                    "available": False,
                    "doctor_id": str(doctor.id),
                    "doctor_name": doctor.full_name,
                    "date": target_date.isoformat(),
                    "reason": f"No working hours configured for {day_name}.",
                    "slots": [],
                }
            w_start = cls._parse_hhmm(day_cfg.get("start"), time(9, 0))
            w_end = cls._parse_hhmm(day_cfg.get("end"), time(18, 0))
            duration = doctor.appointment_duration or (settings_obj.default_appointment_duration if settings_obj else 15)
            windows.append((w_start, w_end, duration, None))

        # Fetch existing active appointments for that day
        booked = (
            db.query(Appointment)
            .filter(
                Appointment.clinic_id == clinic_id,
                Appointment.doctor_id == doctor.id,
                Appointment.appointment_date == target_date,
                Appointment.status.notin_(["CANCELLED", "NO_SHOW"]),
                Appointment.is_deleted == False,
            )
            .all()
        )

        # Generate slots
        slots: List[Dict[str, Any]] = []
        seen_starts = set()

        for w_start, w_end, duration, max_patients in windows:
            if max_patients is not None and len(booked) >= max_patients:
                continue
            cur_dt = datetime.combine(target_date, w_start)
            end_dt = datetime.combine(target_date, w_end)
            step = timedelta(minutes=max(5, duration))

            while cur_dt + step <= end_dt:
                slot_start = cur_dt.time()
                slot_end = (cur_dt + step).time()
                cur_dt += step

                if not include_past_today and target_date == now_local.date():
                    if slot_start <= (now_local + timedelta(minutes=10)).time():
                        continue

                start_key = slot_start.strftime("%H:%M")
                if start_key in seen_starts:
                    continue

                overlaps = any(a.start_time < slot_end and a.end_time > slot_start for a in booked)
                if not overlaps:
                    seen_starts.add(start_key)
                    slots.append(
                        {
                            "start_time": slot_start.strftime("%H:%M:%S"),
                            "end_time": slot_end.strftime("%H:%M:%S"),
                            "display_time": datetime.combine(target_date, slot_start).strftime("%I:%M %p").lstrip("0"),
                            "duration_minutes": duration,
                        }
                    )

        return {
            "available": len(slots) > 0,
            "doctor_id": str(doctor.id),
            "doctor_name": doctor.full_name,
            "specialization": doctor.specialization,
            "consultation_fee": doctor.consultation_fee,
            "date": target_date.isoformat(),
            "reason": None if slots else "All slots are currently booked for this date.",
            "slots": slots,
        }

    @classmethod
    def book_appointment(
        cls,
        db: Session,
        clinic_id: UUID,
        patient_id: UUID,
        doctor_id: UUID,
        appointment_date: date,
        start_time: time,
        end_time: Optional[time] = None,
        duration_minutes: Optional[int] = None,
        appointment_type: str = "Consultation",
        source: str = "FRONT_DESK",
        chief_complaint: Optional[str] = None,
        notes: Optional[str] = None,
        room_id: Optional[UUID] = None,
        is_override: bool = False,
        override_reason: Optional[str] = None,
        user_id: Optional[UUID] = None,
        enforce_schedule: bool = False,
    ) -> Appointment:
        patient = (
            db.query(Patient)
            .filter(Patient.id == patient_id, Patient.clinic_id == clinic_id, Patient.is_deleted == False)
            .first()
        )
        if not patient:
            raise BookingError("Patient record not found", status_code=404)

        # Lock doctor row inside DB transaction so concurrent same-slot bookings serialize safely
        doctor = (
            db.query(Doctor)
            .filter(Doctor.id == doctor_id, Doctor.clinic_id == clinic_id, Doctor.is_deleted == False)
            .with_for_update()
            .first()
        )
        if not doctor:
            raise BookingError("Doctor profile not found", status_code=404)

        if room_id is not None:
            room = (
                db.query(Room)
                .filter(Room.id == room_id, Room.clinic_id == clinic_id, Room.is_deleted == False)
                .first()
            )
            if not room:
                raise BookingError("Clinic room not found", status_code=404)

        eff_duration = duration_minutes or doctor.appointment_duration or 15
        if end_time is None:
            end_time = (datetime.combine(appointment_date, start_time) + timedelta(minutes=eff_duration)).time()

        if enforce_schedule and not is_override:
            avail = cls.get_available_slots(db, clinic_id, doctor_id, appointment_date, include_past_today=False)
            if not avail["available"]:
                raise BookingError(avail["reason"] or "Selected date is unavailable.", status_code=400)
            target_start_str = start_time.strftime("%H:%M:%S")
            if not any(s["start_time"] == target_start_str for s in avail["slots"]):
                raise SlotCollisionError(
                    f"Slot {start_time.strftime('%H:%M')} is no longer available for Dr. {doctor.full_name} on {appointment_date}."
                )

        # Collision detection (authoritative re-check before insert)
        collision = (
            db.query(Appointment)
            .filter(
                Appointment.clinic_id == clinic_id,
                Appointment.doctor_id == doctor_id,
                Appointment.appointment_date == appointment_date,
                Appointment.status.notin_(["CANCELLED", "NO_SHOW"]),
                Appointment.is_deleted == False,
                Appointment.start_time < end_time,
                Appointment.end_time > start_time,
            )
            .first()
        )
        if collision and not is_override:
            raise SlotCollisionError(
                f"Time slot collision: Dr. {doctor.full_name} is already booked from {collision.start_time.strftime('%H:%M')} to {collision.end_time.strftime('%H:%M')}. Enable authorized override with reason if required."
            )

        year = appointment_date.year
        count = (
            db.query(func.count(Appointment.id))
            .filter(Appointment.clinic_id == clinic_id, func.extract("year", Appointment.appointment_date) == year)
            .scalar()
            or 0
        )
        appt_number = f"APT-{year}-{count + 1:04d}"
        while db.query(Appointment).filter(Appointment.appointment_number == appt_number).first():
            count += 1
            appt_number = f"APT-{year}-{count + 1:04d}"

        daily_count = (
            db.query(func.count(Appointment.id))
            .filter(Appointment.clinic_id == clinic_id, Appointment.appointment_date == appointment_date)
            .scalar()
            or 0
        )
        token_number = daily_count + 1

        appt = Appointment(
            clinic_id=clinic_id,
            patient_id=patient.id,
            doctor_id=doctor.id,
            room_id=room_id,
            appointment_number=appt_number,
            appointment_date=appointment_date,
            start_time=start_time,
            end_time=end_time,
            duration_minutes=eff_duration,
            appointment_type=appointment_type,
            status="BOOKED",
            token_number=token_number,
            source=source,
            chief_complaint=chief_complaint,
            notes=notes,
            is_override=is_override,
            override_reason=override_reason if is_override else None,
        )
        db.add(appt)
        db.commit()
        db.refresh(appt)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=user_id,
            action="CREATE",
            entity_type="Appointment",
            entity_id=str(appt.id),
            details=f"Booked appointment {appt.appointment_number} ({source}) for {patient.full_name} with Dr. {doctor.full_name}",
        )
        return appt

    @classmethod
    def get_patient_appointments(
        cls,
        db: Session,
        clinic_id: UUID,
        phone: str,
        upcoming_only: bool = True,
    ) -> List[Dict[str, Any]]:
        last10 = cls.extract_last_10_digits(phone)
        if not last10:
            return []

        patients = (
            db.query(Patient)
            .filter(
                Patient.clinic_id == clinic_id,
                Patient.is_deleted == False,
                Patient.status != "MERGED",
                or_(
                    Patient.phone.ilike(f"%{last10}%"),
                    Patient.alternate_phone.ilike(f"%{last10}%"),
                ),
            )
            .all()
        )
        if not patients:
            return []

        patient_ids = [p.id for p in patients]
        query = db.query(Appointment).filter(
            Appointment.clinic_id == clinic_id,
            Appointment.patient_id.in_(patient_ids),
            Appointment.is_deleted == False,
        )
        if upcoming_only:
            query = query.filter(
                Appointment.appointment_date >= date.today(),
                Appointment.status.notin_(["CANCELLED", "COMPLETED", "NO_SHOW"]),
            )
        appts = query.order_by(Appointment.appointment_date.asc(), Appointment.start_time.asc()).limit(10).all()

        return [
            {
                "id": str(a.id),
                "appointment_number": a.appointment_number,
                "patient_id": str(a.patient_id),
                "patient_name": a.patient.full_name if a.patient else "Patient",
                "doctor_id": str(a.doctor_id),
                "doctor_name": a.doctor.full_name if a.doctor else "Doctor",
                "specialization": a.doctor.specialization if a.doctor else "",
                "appointment_date": a.appointment_date.isoformat(),
                "start_time": a.start_time.strftime("%H:%M"),
                "display_time": datetime.combine(a.appointment_date, a.start_time).strftime("%I:%M %p").lstrip("0"),
                "status": a.status,
                "token_number": a.token_number,
                "source": a.source,
            }
            for a in appts
        ]

    @classmethod
    def reschedule_appointment(
        cls,
        db: Session,
        clinic_id: UUID,
        appointment_id: UUID,
        new_date: date,
        new_start_time: time,
        reason: Optional[str] = None,
        user_id: Optional[UUID] = None,
        enforce_schedule: bool = True,
    ) -> Appointment:
        appt = (
            db.query(Appointment)
            .filter(Appointment.id == appointment_id, Appointment.clinic_id == clinic_id, Appointment.is_deleted == False)
            .first()
        )
        if not appt:
            raise BookingError("Appointment not found", status_code=404)
        if appt.status in ("COMPLETED", "CANCELLED"):
            raise BookingError(f"Cannot reschedule an appointment with status {appt.status}", status_code=400)

        doctor = (
            db.query(Doctor)
            .filter(Doctor.id == appt.doctor_id, Doctor.clinic_id == clinic_id)
            .with_for_update()
            .first()
        )
        duration = appt.duration_minutes or (doctor.appointment_duration if doctor else 15)
        new_end_time = (datetime.combine(new_date, new_start_time) + timedelta(minutes=duration)).time()

        if enforce_schedule:
            avail = cls.get_available_slots(db, clinic_id, appt.doctor_id, new_date, include_past_today=False)
            if not avail["available"]:
                raise BookingError(avail["reason"] or "New date is unavailable.", status_code=400)

        collision = (
            db.query(Appointment)
            .filter(
                Appointment.clinic_id == clinic_id,
                Appointment.doctor_id == appt.doctor_id,
                Appointment.id != appt.id,
                Appointment.appointment_date == new_date,
                Appointment.status.notin_(["CANCELLED", "NO_SHOW"]),
                Appointment.is_deleted == False,
                Appointment.start_time < new_end_time,
                Appointment.end_time > new_start_time,
            )
            .first()
        )
        if collision:
            raise SlotCollisionError(
                f"Slot {new_start_time.strftime('%H:%M')} on {new_date} is already booked."
            )

        old_slot = f"{appt.appointment_date} {appt.start_time.strftime('%H:%M')}"
        if appt.appointment_date != new_date:
            daily_count = (
                db.query(func.count(Appointment.id))
                .filter(Appointment.clinic_id == clinic_id, Appointment.appointment_date == new_date)
                .scalar()
                or 0
            )
            appt.token_number = daily_count + 1

        appt.appointment_date = new_date
        appt.start_time = new_start_time
        appt.end_time = new_end_time
        appt.status = "BOOKED"
        if reason:
            appt.notes = f"{appt.notes or ''}\nRescheduled from {old_slot}: {reason}".strip()

        db.commit()
        db.refresh(appt)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=user_id,
            action="RESCHEDULE",
            entity_type="Appointment",
            entity_id=str(appt.id),
            details=f"Rescheduled {appt.appointment_number} from {old_slot} to {new_date} {new_start_time.strftime('%H:%M')}",
        )
        return appt

    @classmethod
    def cancel_appointment(
        cls,
        db: Session,
        clinic_id: UUID,
        appointment_id: UUID,
        reason: str = "Cancelled by patient",
        user_id: Optional[UUID] = None,
    ) -> Appointment:
        appt = (
            db.query(Appointment)
            .filter(Appointment.id == appointment_id, Appointment.clinic_id == clinic_id, Appointment.is_deleted == False)
            .first()
        )
        if not appt:
            raise BookingError("Appointment not found", status_code=404)
        if appt.status == "COMPLETED":
            raise BookingError("Completed consultations cannot be cancelled", status_code=400)

        appt.status = "CANCELLED"
        appt.cancellation_reason = reason

        # Cancel pending scheduled reminder jobs for this appointment
        db.query(NotificationJob).filter(
            NotificationJob.appointment_id == appt.id,
            NotificationJob.status == "PENDING",
        ).update({"status": "CANCELLED"})

        db.commit()
        db.refresh(appt)

        log_audit_event(
            db=db,
            clinic_id=clinic_id,
            user_id=user_id,
            action="CANCEL",
            entity_type="Appointment",
            entity_id=str(appt.id),
            details=f"Cancelled appointment {appt.appointment_number}: {reason}",
        )
        return appt
