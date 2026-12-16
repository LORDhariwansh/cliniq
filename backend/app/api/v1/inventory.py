from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session
from typing import List, Optional
from uuid import UUID
from datetime import date, timedelta

from app.core.database import get_db
from app.core.dependencies import require_permission, require_any_permission
from app.core.tenant import verify_clinic_patient, verify_clinic_prescription, verify_clinic_supplier
from app.models.user import User
from app.models.inventory import Supplier, Medicine, InventoryBatch, PharmacySale, PharmacySaleItem
from app.models.patient import Patient
from app.schemas.inventory import (
    SupplierCreate,
    SupplierResponse,
    MedicineCreate,
    MedicineResponse,
    InventoryBatchCreate,
    InventoryBatchResponse,
    PharmacySaleCreate,
    PharmacySaleResponse
)

router = APIRouter()

# Default Dermatology Medicines Master
DEFAULT_MEDICINES = [
    {"name": "Adapalene 0.1% + Clindamycin 1% Gel", "brand_name": "Deriva-CMS", "generic_name": "Adapalene + Clindamycin", "category": "Topical", "dosage_form": "Gel", "strength": "15g", "mrp": 380.0, "purchase_rate": 260.0, "initial_stock": 25},
    {"name": "Benzoyl Peroxide 2.5% Gel", "brand_name": "Benzac AC 2.5%", "generic_name": "Benzoyl Peroxide", "category": "Topical", "dosage_form": "Gel", "strength": "30g", "mrp": 240.0, "purchase_rate": 165.0, "initial_stock": 20},
    {"name": "Azelaic Acid 20% Cream", "brand_name": "Aziderm 20%", "generic_name": "Azelaic Acid", "category": "Topical", "dosage_form": "Cream", "strength": "15g", "mrp": 360.0, "purchase_rate": 250.0, "initial_stock": 18},
    {"name": "Tretinoin 0.025% Cream", "brand_name": "Retino-A 0.025%", "generic_name": "Tretinoin", "category": "Topical", "dosage_form": "Cream", "strength": "20g", "mrp": 210.0, "purchase_rate": 145.0, "initial_stock": 15},
    {"name": "Mineral Matte Sunscreen SPF 50+ PA++++", "brand_name": "UV Doux Silicone Sunscreen", "generic_name": "Physical & Chemical UV Filters", "category": "Sunscreen", "dosage_form": "Gel", "strength": "50g", "mrp": 699.0, "purchase_rate": 480.0, "initial_stock": 35},
    {"name": "Ceramide & HA Moisturizing Cream", "brand_name": "CeraVe Moisturizing Cream", "generic_name": "Ceramides 1, 3, 6-II + Hyaluronic Acid", "category": "Moisturizer", "dosage_form": "Cream", "strength": "100g", "mrp": 550.0, "purchase_rate": 390.0, "initial_stock": 30},
    {"name": "Luliconazole 1% w/w Cream", "brand_name": "Lulifin 1%", "generic_name": "Luliconazole", "category": "Antifungal", "dosage_form": "Cream", "strength": "30g", "mrp": 420.0, "purchase_rate": 290.0, "initial_stock": 22},
    {"name": "Itraconazole 100mg Capsules", "brand_name": "Canditral 100", "generic_name": "Itraconazole", "category": "Oral Capsule", "dosage_form": "Capsule", "strength": "100mg", "mrp": 195.0, "purchase_rate": 130.0, "initial_stock": 40},
    {"name": "Levocetirizine 5mg Tablets", "brand_name": "Levocet 5", "generic_name": "Levocetirizine Dihydrochloride", "category": "Oral Tablet", "dosage_form": "Tablet", "strength": "5mg", "mrp": 65.0, "purchase_rate": 35.0, "initial_stock": 60},
    {"name": "Doxycycline 100mg Tablets", "brand_name": "Doryx 100", "generic_name": "Doxycycline Monohydrate", "category": "Oral Tablet", "dosage_form": "Tablet", "strength": "100mg", "mrp": 110.0, "purchase_rate": 65.0, "initial_stock": 35},
    {"name": "Minoxidil 5% Topical Solution", "brand_name": "Mintop 5%", "generic_name": "Minoxidil Topical Solution", "category": "Trichology", "dosage_form": "Solution", "strength": "60ml", "mrp": 850.0, "purchase_rate": 590.0, "initial_stock": 18},
    {"name": "Ketoconazole 2% + ZPTO Shampoo", "brand_name": "Scalpe Pro", "generic_name": "Ketoconazole + Zinc Pyrithione", "category": "Trichology", "dosage_form": "Shampoo", "strength": "100ml", "mrp": 320.0, "purchase_rate": 220.0, "initial_stock": 25},
]


@router.get("/suppliers", response_model=List[SupplierResponse])
def get_suppliers(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("pharmacy:read"))
):
    """Retrieve pharma suppliers; auto-seeds initial supplier if empty"""
    suppliers = db.query(Supplier).filter(
        Supplier.clinic_id == current_user.clinic_id,
        Supplier.is_deleted == False
    ).all()

    if not suppliers:
        s = Supplier(
            clinic_id=current_user.clinic_id,
            name="Apex Healthcare & Derma Distributors",
            contact_person="Ramesh Sharma",
            phone="+91 98201 12345",
            email="orders@apexderma.com",
            gstin="27AABCA1234F1Z8",
            address="Plot 42, Pharma Complex, Andheri East",
            city="Mumbai",
            state="Maharashtra"
        )
        db.add(s)
        db.commit()
        suppliers = [s]

    return [SupplierResponse.model_validate(s) for s in suppliers]


@router.post("/suppliers", response_model=SupplierResponse, status_code=status.HTTP_201_CREATED)
def create_supplier(
    supplier_in: SupplierCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("pharmacy:write"))
):
    """Register a new pharmaceutical distributor"""
    supplier = Supplier(
        clinic_id=current_user.clinic_id,
        name=supplier_in.name,
        contact_person=supplier_in.contact_person,
        phone=supplier_in.phone,
        email=supplier_in.email,
        gstin=supplier_in.gstin,
        address=supplier_in.address,
        city=supplier_in.city,
        state=supplier_in.state,
        is_active=supplier_in.is_active
    )
    db.add(supplier)
    db.commit()
    db.refresh(supplier)
    return SupplierResponse.model_validate(supplier)


@router.get("/medicines", response_model=List[MedicineResponse])
def get_medicines(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["pharmacy:read", "emr:read", "prescriptions:read"]))
):
    """Retrieve clinic medicine master; auto-seeds default dermatology catalogue & initial batches if empty"""
    meds = db.query(Medicine).filter(
        Medicine.clinic_id == current_user.clinic_id,
        Medicine.is_deleted == False
    ).all()

    if not meds:
        # Seed medicines and batches
        supplier = db.query(Supplier).filter(Supplier.clinic_id == current_user.clinic_id).first()
        for idx, m in enumerate(DEFAULT_MEDICINES, 1):
            med = Medicine(
                clinic_id=current_user.clinic_id,
                name=m["name"],
                brand_name=m["brand_name"],
                generic_name=m["generic_name"],
                category=m["category"],
                dosage_form=m["dosage_form"],
                strength=m["strength"],
                hsn_code="3004",
                gst_rate=12.0,
                reorder_level=5
            )
            db.add(med)
            db.flush()

            # Create initial inventory batch
            batch = InventoryBatch(
                clinic_id=current_user.clinic_id,
                medicine_id=med.id,
                supplier_id=supplier.id if supplier else None,
                batch_number=f"B26-{1000 + idx}",
                manufacturing_date=date.today() - timedelta(days=60),
                expiry_date=date.today() + timedelta(days=365 + idx * 30),
                mrp=m["mrp"],
                purchase_rate=m["purchase_rate"],
                current_stock=m["initial_stock"],
                unit_measure="Pack"
            )
            db.add(batch)

        db.commit()
        meds = db.query(Medicine).filter(
            Medicine.clinic_id == current_user.clinic_id,
            Medicine.is_deleted == False
        ).all()

    # Calculate total stock per medicine
    res = []
    for med in meds:
        batches = [InventoryBatchResponse.model_validate(b) for b in med.batches if not b.is_deleted]
        total_stock = sum(b.current_stock for b in med.batches if not b.is_deleted)
        m_resp = MedicineResponse(
            id=med.id,
            clinic_id=med.clinic_id,
            name=med.name,
            brand_name=med.brand_name,
            generic_name=med.generic_name,
            category=med.category,
            dosage_form=med.dosage_form,
            strength=med.strength,
            hsn_code=med.hsn_code,
            gst_rate=med.gst_rate,
            reorder_level=med.reorder_level,
            is_active=med.is_active,
            created_at=med.created_at,
            total_stock=total_stock,
            batches=batches
        )
        res.append(m_resp)

    return res


@router.post("/medicines", response_model=MedicineResponse, status_code=status.HTTP_201_CREATED)
def create_medicine(
    med_in: MedicineCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("pharmacy:write"))
):
    """Add a new formulation to clinic medicine master"""
    med = Medicine(
        clinic_id=current_user.clinic_id,
        name=med_in.name,
        brand_name=med_in.brand_name,
        generic_name=med_in.generic_name,
        category=med_in.category,
        dosage_form=med_in.dosage_form,
        strength=med_in.strength,
        hsn_code=med_in.hsn_code,
        gst_rate=med_in.gst_rate,
        reorder_level=med_in.reorder_level,
        is_active=med_in.is_active
    )
    db.add(med)
    db.commit()
    db.refresh(med)

    return MedicineResponse(
        id=med.id,
        clinic_id=med.clinic_id,
        name=med.name,
        brand_name=med.brand_name,
        generic_name=med.generic_name,
        category=med.category,
        dosage_form=med.dosage_form,
        strength=med.strength,
        hsn_code=med.hsn_code,
        gst_rate=med.gst_rate,
        reorder_level=med.reorder_level,
        is_active=med.is_active,
        created_at=med.created_at,
        total_stock=0,
        batches=[]
    )


@router.get("/batches", response_model=List[InventoryBatchResponse])
def get_inventory_batches(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("pharmacy:read"))
):
    """Retrieve all stock batches across medicines"""
    batches = db.query(InventoryBatch).filter(
        InventoryBatch.clinic_id == current_user.clinic_id,
        InventoryBatch.is_deleted == False
    ).order_by(InventoryBatch.expiry_date.asc()).all()

    res = []
    for b in batches:
        b_resp = InventoryBatchResponse.model_validate(b)
        if b.medicine:
            b_resp.medicine_name = b.medicine.name
            b_resp.brand_name = b.medicine.brand_name
        res.append(b_resp)
    return res


@router.post("/batches", response_model=InventoryBatchResponse, status_code=status.HTTP_201_CREATED)
def add_inventory_batch(
    batch_in: InventoryBatchCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("pharmacy:write"))
):
    """Record stock inward for a batch"""
    med = db.query(Medicine).filter(
        Medicine.id == batch_in.medicine_id,
        Medicine.clinic_id == current_user.clinic_id
    ).first()
    if not med:
        raise HTTPException(status_code=404, detail="Medicine not found")
    if batch_in.supplier_id is not None:
        verify_clinic_supplier(db, current_user.clinic_id, batch_in.supplier_id)

    batch = InventoryBatch(
        clinic_id=current_user.clinic_id,
        medicine_id=batch_in.medicine_id,
        supplier_id=batch_in.supplier_id,
        batch_number=batch_in.batch_number,
        manufacturing_date=batch_in.manufacturing_date,
        expiry_date=batch_in.expiry_date,
        mrp=batch_in.mrp,
        purchase_rate=batch_in.purchase_rate,
        current_stock=batch_in.current_stock,
        unit_measure=batch_in.unit_measure
    )
    db.add(batch)
    db.commit()
    db.refresh(batch)

    b_resp = InventoryBatchResponse.model_validate(batch)
    b_resp.medicine_name = med.name
    b_resp.brand_name = med.brand_name
    return b_resp


@router.post("/sales", response_model=PharmacySaleResponse, status_code=status.HTTP_201_CREATED)
def record_pharmacy_sale(
    sale_in: PharmacySaleCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("pharmacy:write"))
):
    """Dispense medicines, decrement batch inventory transactionally, and generate bill"""
    if not sale_in.items:
        raise HTTPException(status_code=400, detail="Cannot dispense empty sale")
    if sale_in.patient_id is not None:
        verify_clinic_patient(db, current_user.clinic_id, sale_in.patient_id)
    if sale_in.prescription_id is not None:
        verify_clinic_prescription(db, current_user.clinic_id, sale_in.prescription_id, patient_id=sale_in.patient_id)

    current_year = date.today().year
    count = db.query(PharmacySale).filter(PharmacySale.clinic_id == current_user.clinic_id).count()
    sale_num = f"PH-{current_year}-{(count + 1):04d}"

    subtotal = sum(i.total_price for i in sale_in.items)

    sale = PharmacySale(
        clinic_id=current_user.clinic_id,
        patient_id=sale_in.patient_id,
        prescription_id=sale_in.prescription_id,
        sale_number=sale_num,
        sale_date=date.today(),
        subtotal=subtotal,
        tax_amount=0.0,
        discount_amount=0.0,
        total_amount=subtotal,
        payment_method=sale_in.payment_method,
        status="COMPLETED"
    )
    db.add(sale)
    db.flush()

    for item in sale_in.items:
        batch = db.query(InventoryBatch).filter(
            InventoryBatch.id == item.batch_id,
            InventoryBatch.clinic_id == current_user.clinic_id
        ).with_for_update().first()
        if not batch:
            raise HTTPException(status_code=404, detail=f"Batch {item.batch_id} not found")

        if batch.current_stock < item.quantity:
            raise HTTPException(
                status_code=400,
                detail=f"Insufficient stock for {batch.medicine.name} (Batch: {batch.batch_number}). Available: {batch.current_stock}, Requested: {item.quantity}"
            )

        # Decrement stock
        batch.current_stock -= item.quantity

        db_item = PharmacySaleItem(
            clinic_id=current_user.clinic_id,
            sale_id=sale.id,
            batch_id=batch.id,
            medicine_name=batch.medicine.name if batch.medicine else "Medicine",
            batch_number=batch.batch_number,
            expiry_date=batch.expiry_date,
            quantity=item.quantity,
            unit_price=item.unit_price,
            total_price=item.total_price
        )
        db.add(db_item)

    db.commit()
    db.refresh(sale)

    patient_name = None
    if sale.patient_id:
        p = db.query(Patient).filter(Patient.id == sale.patient_id, Patient.clinic_id == sale.clinic_id).first()
        if p:
            patient_name = f"{p.first_name} {p.last_name}"

    s_resp = PharmacySaleResponse.model_validate(sale)
    s_resp.patient_name = patient_name
    return s_resp


@router.get("/alerts")
def get_inventory_alerts(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_any_permission(["pharmacy:read", "emr:read", "appointments:read"]))
):
    """Retrieve low-stock and near-expiry alerts"""
    meds = db.query(Medicine).filter(
        Medicine.clinic_id == current_user.clinic_id,
        Medicine.is_deleted == False
    ).all()

    low_stock = []
    for m in meds:
        tot = sum(b.current_stock for b in m.batches if not b.is_deleted)
        if tot <= m.reorder_level:
            low_stock.append({
                "medicine_id": str(m.id),
                "name": m.name,
                "brand_name": m.brand_name,
                "current_stock": tot,
                "reorder_level": m.reorder_level
            })

    sixty_days_out = date.today() + timedelta(days=60)
    expiring_batches = db.query(InventoryBatch).filter(
        InventoryBatch.clinic_id == current_user.clinic_id,
        InventoryBatch.expiry_date <= sixty_days_out,
        InventoryBatch.current_stock > 0,
        InventoryBatch.is_deleted == False
    ).all()

    near_expiry = [
        {
            "batch_id": str(b.id),
            "medicine_name": b.medicine.name if b.medicine else "Medicine",
            "batch_number": b.batch_number,
            "expiry_date": str(b.expiry_date),
            "current_stock": b.current_stock,
            "days_left": (b.expiry_date - date.today()).days
        }
        for b in expiring_batches
    ]

    return {
        "low_stock": low_stock,
        "near_expiry": near_expiry,
        "total_alerts": len(low_stock) + len(near_expiry)
    }
