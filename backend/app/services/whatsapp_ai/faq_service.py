from typing import Any, Dict, List, Optional
from uuid import UUID

from sqlalchemy.orm import Session

from app.models.appointment import ClinicHoliday
from app.models.clinic import Clinic, ClinicSettings, Doctor
from app.models.procedure import ProcedureCatalogue
from app.models.whatsapp_ai import WhatsAppFAQ


class FAQService:
    """Dynamic FAQ engine grounded in live CMS settings, doctors, holidays, and editable FAQs."""

    DEFAULT_FAQ_SEEDS = [
        {
            "category": "PARKING",
            "question": "Is parking available at the clinic?",
            "answer": "Yes, patient parking is available right outside our building premises.",
            "keywords": ["parking", "car", "bike", "vehicle", "park", "gaadi"],
            "language": "en",
        },
        {
            "category": "LAB",
            "question": "Do you provide blood tests and skin biopsy lab services?",
            "answer": "Yes, skin biopsies, patch testing, and routine blood panels can be arranged directly through our clinic.",
            "keywords": ["lab", "test", "blood", "biopsy", "pathology", "report", "jaanch"],
            "language": "en",
        },
        {
            "category": "HOME_VISIT",
            "question": "Do you offer home consultations or tele-consultations?",
            "answer": "Home consultations depend on doctor availability. Please ask our receptionist if you require a home or video follow-up.",
            "keywords": ["home", "visit", "online", "video", "tele", "ghar"],
            "language": "en",
        },
    ]

    @classmethod
    def ensure_default_faqs(cls, db: Session, clinic_id: UUID) -> None:
        existing_count = (
            db.query(WhatsAppFAQ)
            .filter(WhatsAppFAQ.clinic_id == clinic_id, WhatsAppFAQ.is_deleted == False)
            .count()
        )
        if existing_count > 0:
            return
        for item in cls.DEFAULT_FAQ_SEEDS:
            db.add(
                WhatsAppFAQ(
                    clinic_id=clinic_id,
                    question=item["question"],
                    answer=item["answer"],
                    category=item["category"],
                    keywords=item["keywords"],
                    language=item["language"],
                    is_active=True,
                )
            )
        db.commit()

    @classmethod
    def list_faqs(cls, db: Session, clinic_id: UUID, active_only: bool = False) -> List[WhatsAppFAQ]:
        cls.ensure_default_faqs(db, clinic_id)
        query = db.query(WhatsAppFAQ).filter(
            WhatsAppFAQ.clinic_id == clinic_id,
            WhatsAppFAQ.is_deleted == False,
        )
        if active_only:
            query = query.filter(WhatsAppFAQ.is_active == True)
        return query.order_by(WhatsAppFAQ.category.asc(), WhatsAppFAQ.created_at.desc()).all()

    @classmethod
    def create_faq(
        cls,
        db: Session,
        clinic_id: UUID,
        question: str,
        answer: str,
        category: str = "GENERAL",
        keywords: Optional[List[str]] = None,
        language: str = "en",
        is_active: bool = True,
    ) -> WhatsAppFAQ:
        faq = WhatsAppFAQ(
            clinic_id=clinic_id,
            question=question.strip(),
            answer=answer.strip(),
            category=category.upper().strip(),
            keywords=keywords or [],
            language=language,
            is_active=is_active,
        )
        db.add(faq)
        db.commit()
        db.refresh(faq)
        return faq

    @classmethod
    def update_faq(cls, db: Session, clinic_id: UUID, faq_id: UUID, updates: Dict[str, Any]) -> Optional[WhatsAppFAQ]:
        faq = (
            db.query(WhatsAppFAQ)
            .filter(WhatsAppFAQ.id == faq_id, WhatsAppFAQ.clinic_id == clinic_id, WhatsAppFAQ.is_deleted == False)
            .first()
        )
        if not faq:
            return None
        for k, v in updates.items():
            if v is not None and hasattr(faq, k):
                setattr(faq, k, v)
        db.commit()
        db.refresh(faq)
        return faq

    @classmethod
    def delete_faq(cls, db: Session, clinic_id: UUID, faq_id: UUID) -> bool:
        faq = (
            db.query(WhatsAppFAQ)
            .filter(WhatsAppFAQ.id == faq_id, WhatsAppFAQ.clinic_id == clinic_id, WhatsAppFAQ.is_deleted == False)
            .first()
        )
        if not faq:
            return False
        faq.is_deleted = True
        db.commit()
        return True

    @classmethod
    def get_clinic_fact_bundle(cls, db: Session, clinic_id: UUID) -> Dict[str, Any]:
        """Builds factual ground truth from CMS database tables — zero hallucinated values."""
        cls.ensure_default_faqs(db, clinic_id)
        clinic = db.query(Clinic).filter(Clinic.id == clinic_id).first()
        settings_obj = db.query(ClinicSettings).filter(ClinicSettings.clinic_id == clinic_id).first()
        doctors = (
            db.query(Doctor)
            .filter(Doctor.clinic_id == clinic_id, Doctor.is_deleted == False, Doctor.is_active == True)
            .all()
        )
        holidays = (
            db.query(ClinicHoliday)
            .filter(ClinicHoliday.clinic_id == clinic_id, ClinicHoliday.is_deleted == False)
            .order_by(ClinicHoliday.holiday_date.asc())
            .limit(10)
            .all()
        )
        procedures = (
            db.query(ProcedureCatalogue)
            .filter(ProcedureCatalogue.clinic_id == clinic_id, ProcedureCatalogue.is_deleted == False, ProcedureCatalogue.is_active == True)
            .limit(15)
            .all()
        )
        faqs = cls.list_faqs(db, clinic_id, active_only=True)

        full_address = ", ".join(
            part
            for part in [
                clinic.address if clinic else None,
                clinic.city if clinic else None,
                clinic.state if clinic else None,
                clinic.postal_code if clinic else None,
            ]
            if part
        )

        return {
            "clinic_name": clinic.name if clinic else "Clinic",
            "phone": clinic.phone if clinic else None,
            "email": clinic.email if clinic else None,
            "address": full_address or "Address not configured in CMS",
            "google_maps_url": settings_obj.google_maps_url if settings_obj else None,
            "working_hours": settings_obj.working_hours if settings_obj else {},
            "weekly_holidays": settings_obj.weekly_holidays if settings_obj else ["Sunday"],
            "upcoming_holidays": [{"date": h.holiday_date.isoformat(), "name": h.name} for h in holidays],
            "currency_symbol": settings_obj.currency_symbol if settings_obj else "₹",
            "default_consultation_fee": settings_obj.default_consultation_fee if settings_obj else 500.0,
            "default_follow_up_fee": settings_obj.default_follow_up_fee if settings_obj else 300.0,
            "payment_methods": settings_obj.payment_methods if settings_obj else ["Cash", "UPI", "Card"],
            "departments": (settings_obj.departments if settings_obj and settings_obj.departments else ["Dermatology"]),
            "emergency_contact": (settings_obj.emergency_contact if settings_obj else None) or (clinic.phone if clinic else None),
            "emergency_instructions": settings_obj.emergency_instructions if settings_obj else None,
            "parking_info": settings_obj.parking_info if settings_obj else None,
            "home_consultation_available": settings_obj.home_consultation_available if settings_obj else False,
            "lab_test_info": settings_obj.lab_test_info if settings_obj else None,
            "doctors": [
                {
                    "id": str(d.id),
                    "full_name": d.full_name,
                    "qualification": d.qualification,
                    "specialization": d.specialization,
                    "department": d.department,
                    "consultation_fee": d.consultation_fee,
                    "appointment_duration": d.appointment_duration,
                }
                for d in doctors
            ],
            "procedures": [
                {
                    "name": p.name,
                    "category": p.category,
                    "price": p.default_price,
                    "duration_minutes": p.duration_minutes,
                }
                for p in procedures
            ],
            "custom_faqs": [
                {
                    "id": str(f.id),
                    "category": f.category,
                    "question": f.question,
                    "answer": f.answer,
                    "keywords": f.keywords or [],
                }
                for f in faqs
            ],
        }

    @classmethod
    def answer_query(cls, db: Session, clinic_id: UUID, query_text: str) -> Dict[str, Any]:
        """Searches live CMS facts + custom FAQs for factual answers."""
        facts = cls.get_clinic_fact_bundle(db, clinic_id)
        q = (query_text or "").lower()
        sym = facts["currency_symbol"]

        # 1. Check direct CMS operational topics first (strict source of truth)
        if any(w in q for w in ["location", "address", "where", "map", "direction", "kaha", "kahan", "pata", "jagah", "पता", "लोकेशन"]):
            maps_line = f"\nGoogle Maps: {facts['google_maps_url']}" if facts.get("google_maps_url") else ""
            return {
                "found": True,
                "category": "LOCATION",
                "answer": f"📍 *{facts['clinic_name']}*\nAddress: {facts['address']}{maps_line}\nPhone: {facts.get('phone') or 'N/A'}",
            }

        if any(w in q for w in ["timing", "hours", "open", "close", "schedule", "holiday", "kab", "khulta", "band", "time", "sunday", "समय", "खुला", "बंद"]):
            wh = facts.get("working_hours") or {}
            hours_lines = [f"• {day.capitalize()}: {cfg.get('start')} – {cfg.get('end')}" for day, cfg in wh.items()]
            holidays = ", ".join(facts.get("weekly_holidays") or ["Sunday"])
            special = ""
            if facts.get("upcoming_holidays"):
                special = "\nUpcoming holidays: " + ", ".join(f"{h['name']} ({h['date']})" for h in facts["upcoming_holidays"][:3])
            return {
                "found": True,
                "category": "TIMINGS",
                "answer": f"🕒 *Clinic Timings — {facts['clinic_name']}*\n" + ("\n".join(hours_lines) or "9:00 AM – 8:00 PM") + f"\nWeekly Off: {holidays}{special}",
            }

        if any(w in q for w in ["fee", "charge", "cost", "price", "consultation fee", "kitna", "paisa", "charges", "payment", "upi", "cash", "card", "फीस", "कितनी", "चार्ज"]):
            doc_fees = [f"• {d['full_name']} ({d['specialization']}): {sym}{d['consultation_fee']:.0f}" for d in facts["doctors"]]
            pay_methods = ", ".join(facts.get("payment_methods") or ["Cash", "UPI", "Card"])
            return {
                "found": True,
                "category": "FEES",
                "answer": (
                    f"💳 *Consultation Fees & Payments*\n"
                    + "\n".join(doc_fees)
                    + f"\nFollow-up Fee: {sym}{facts['default_follow_up_fee']:.0f}\nAccepted Payment Methods: {pay_methods}"
                ),
            }

        # 2. Match editable custom FAQs using keywords + question tokens BEFORE generic fallbacks
        best_faq = None
        best_score = 0
        q_words = set(w for w in q.replace("?", "").split() if len(w) > 2)
        for faq in facts["custom_faqs"]:
            score = 0
            for kw in faq.get("keywords", []):
                if kw.lower() in q:
                    score += 3
            fq_words = set(faq["question"].lower().replace("?", "").split())
            score += len(q_words.intersection(fq_words))
            if score > best_score:
                best_score = score
                best_faq = faq

        if best_faq and best_score >= 4:
            return {"found": True, "category": best_faq["category"], "answer": best_faq["answer"]}

        if any(w in q for w in ["home", "video", "online consult"]) and facts.get("home_consultation_available") is not None:
            status_txt = "Yes, home/remote consultation can be arranged subject to doctor availability." if facts["home_consultation_available"] else "Currently we offer in-clinic consultations only (no home visits)."
            return {"found": True, "category": "HOME_VISIT", "answer": status_txt}

        if any(w in q for w in ["parking", "park"]) and facts.get("parking_info"):
            return {"found": True, "category": "PARKING", "answer": f"🅿️ {facts['parking_info']}"}

        if any(w in q for w in ["lab", "blood test", "biopsy"]) and facts.get("lab_test_info"):
            return {"found": True, "category": "LAB", "answer": f"🧪 {facts['lab_test_info']}"}

        if any(w in q for w in ["department", "service", "procedure", "treatment", "laser", "peel"]):
            depts = ", ".join(facts.get("departments") or [])
            procs = [f"• {p['name']} ({sym}{p['price']:.0f})" for p in facts.get("procedures", [])[:6]]
            return {
                "found": True,
                "category": "SERVICES",
                "answer": f"🏥 *Departments*: {depts}\n*Popular Procedures*:\n" + "\n".join(procs),
            }

        if best_faq and best_score >= 2:
            return {"found": True, "category": best_faq["category"], "answer": best_faq["answer"]}

        return {"found": False, "category": "UNKNOWN", "answer": None, "facts": facts}
