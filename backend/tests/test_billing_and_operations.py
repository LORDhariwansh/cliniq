import pytest
from uuid import uuid4
from datetime import date


def test_billing_and_ledger_workflow(auth_headers, client):
    # 1. Create Patient
    patient_data = {
        "first_name": "Bill",
        "last_name": "Payer",
        "phone": f"+9195{uuid4().int % 100000000:08d}",
        "gender": "Male"
    }
    p_res = client.post("/api/v1/patients/", json=patient_data, headers=auth_headers)
    assert p_res.status_code in [200, 201]
    patient_id = p_res.json()["id"]

    # 2. Create Invoice
    invoice_payload = {
        "patient_id": patient_id,
        "invoice_date": str(date.today()),
        "tax_rate": 0.0,
        "items": [
            {
                "item_type": "CONSULTATION",
                "item_name": "Initial Dermatology Consultation",
                "unit_price": 500.0,
                "quantity": 1,
                "discount_amount": 0.0,
                "tax_amount": 0.0,
                "total_price": 500.0
            },
            {
                "item_type": "PROCEDURE",
                "item_name": "Chemical Peel - Salicylic 20%",
                "unit_price": 2000.0,
                "quantity": 1,
                "discount_amount": 200.0,
                "tax_amount": 0.0,
                "total_price": 1800.0
            }
        ]
    }
    inv_res = client.post("/api/v1/billing/", json=invoice_payload, headers=auth_headers)
    assert inv_res.status_code == 201
    inv_data = inv_res.json()
    assert inv_data["total_amount"] == 2300.0
    assert inv_data["status"] == "UNPAID"
    invoice_id = inv_data["id"]

    # 3. Verify Patient Ledger (Debit)
    led_res = client.get(f"/api/v1/billing/patient/{patient_id}/ledger", headers=auth_headers)
    assert led_res.status_code == 200
    ledger = led_res.json()
    assert len(ledger) == 1
    assert ledger[0]["debit"] == 2300.0
    assert ledger[0]["running_balance"] == 2300.0

    # 4. Partial Payment via UPI
    pay_payload = {
        "invoice_id": invoice_id,
        "amount": 1000.0,
        "payment_method": "UPI",
        "transaction_reference": "UPI/2026/998811"
    }
    pay_res = client.post(f"/api/v1/billing/{invoice_id}/payments", json=pay_payload, headers=auth_headers)
    assert pay_res.status_code == 201
    assert "REC-" in pay_res.json()["payment_number"]

    # 5. Check invoice status (PARTIAL)
    inv_check = client.get(f"/api/v1/billing/{invoice_id}", headers=auth_headers)
    assert inv_check.json()["status"] == "PARTIAL"
    assert inv_check.json()["balance_amount"] == 1300.0

    # 6. Settle remaining balance via Cash
    pay_full = {
        "invoice_id": invoice_id,
        "amount": 1300.0,
        "payment_method": "Cash"
    }
    client.post(f"/api/v1/billing/{invoice_id}/payments", json=pay_full, headers=auth_headers)
    inv_settled = client.get(f"/api/v1/billing/{invoice_id}", headers=auth_headers)
    assert inv_settled.json()["status"] == "PAID"
    assert inv_settled.json()["balance_amount"] == 0.0


def test_procedures_and_package_sessions(auth_headers, client):
    # 1. Get Procedure Catalogue
    cat_res = client.get("/api/v1/procedures/catalogue", headers=auth_headers)
    assert cat_res.status_code == 200
    procedures = cat_res.json()
    assert len(procedures) >= 5
    peel_proc = next(p for p in procedures if "Peel" in p["name"])

    # 2. Get Treatment Packages
    pkg_res = client.get("/api/v1/procedures/packages", headers=auth_headers)
    assert pkg_res.status_code == 200
    packages = pkg_res.json()
    assert len(packages) >= 3
    package_id = packages[0]["id"]

    # 3. Create Patient & Assign Package
    p_res = client.post("/api/v1/patients/", json={
        "first_name": "Laser",
        "last_name": "Client",
        "phone": f"+9194{uuid4().int % 100000000:08d}",
        "gender": "Female"
    }, headers=auth_headers)
    patient_id = p_res.json()["id"]

    assign_payload = {
        "patient_id": patient_id,
        "package_id": package_id,
        "notes": "Bride-to-be package program"
    }
    assign_res = client.post("/api/v1/procedures/patient-packages", json=assign_payload, headers=auth_headers)
    assert assign_res.status_code == 201
    patient_pkg = assign_res.json()
    assert patient_pkg["remaining_sessions"] == packages[0]["total_sessions"]
    patient_pkg_id = patient_pkg["id"]

    # 4. Record Session 1 (Deducts from package)
    session_payload = {
        "patient_id": patient_id,
        "procedure_id": peel_proc["id"],
        "patient_package_id": patient_pkg_id,
        "session_date": str(date.today()),
        "machine_used": "Manual Applicator",
        "energy_parameters": {"neutralization_time_secs": 180, "passes": 2},
        "body_area": "Face",
        "clinician_notes": "Mild frosting noted on forehead; neutralized with cold sodium bicarbonate"
    }
    sess_res = client.post("/api/v1/procedures/sessions", json=session_payload, headers=auth_headers)
    assert sess_res.status_code == 201
    assert sess_res.json()["session_number"] == 1

    # 5. Check Package session count decremented
    pat_pkgs_res = client.get(f"/api/v1/procedures/patient-packages/patient/{patient_id}", headers=auth_headers)
    assert pat_pkgs_res.json()[0]["completed_sessions"] == 1
    assert pat_pkgs_res.json()[0]["remaining_sessions"] == packages[0]["total_sessions"] - 1


def test_pharmacy_inventory_and_dispensing(auth_headers, client):
    # 1. Fetch medicines
    meds_res = client.get("/api/v1/inventory/medicines", headers=auth_headers)
    assert meds_res.status_code == 200
    medicines = meds_res.json()
    assert len(medicines) >= 5

    # 2. Get Batches
    batches_res = client.get("/api/v1/inventory/batches", headers=auth_headers)
    assert batches_res.status_code == 200
    batches = batches_res.json()
    assert len(batches) >= 5
    target_batch = batches[0]
    initial_stock = target_batch["current_stock"]

    # 3. Dispense Medicine
    sale_payload = {
        "items": [
            {
                "batch_id": target_batch["id"],
                "quantity": 2,
                "unit_price": target_batch["mrp"],
                "total_price": target_batch["mrp"] * 2
            }
        ],
        "payment_method": "Cash"
    }
    sale_res = client.post("/api/v1/inventory/sales", json=sale_payload, headers=auth_headers)
    assert sale_res.status_code == 201
    assert "PH-" in sale_res.json()["sale_number"]

    # 4. Verify batch stock decreased by exactly 2
    batches_after = client.get("/api/v1/inventory/batches", headers=auth_headers).json()
    updated_batch = next(b for b in batches_after if b["id"] == target_batch["id"])
    assert updated_batch["current_stock"] == initial_stock - 2


def test_whatsapp_and_notification_queue(auth_headers, client):
    # 1. Status Check
    status_res = client.get("/api/v1/notifications/status", headers=auth_headers)
    assert status_res.status_code == 200
    assert status_res.json()["phone_number_id"] == "1398694063317060"

    # 2. Templates Check
    tmpl_res = client.get("/api/v1/notifications/templates", headers=auth_headers)
    assert tmpl_res.status_code == 200
    assert len(tmpl_res.json()) >= 3

    # 3. Queue a notification job
    p_res = client.post("/api/v1/patients/", json={
        "first_name": "Notify",
        "last_name": "Me",
        "phone": "+919876543210",
        "gender": "Female"
    }, headers=auth_headers)
    patient_id = p_res.json()["id"]

    job_payload = {
        "patient_id": patient_id,
        "channel": "WHATSAPP",
        "event_type": "APPOINTMENT_REMINDER",
        "recipient_phone": "+919876543210",
        "template_name": "appointment_reminder",
        "rendered_message": "Reminder: Consultation tomorrow at Ponytail Clinic."
    }
    job_res = client.post("/api/v1/notifications/jobs", json=job_payload, headers=auth_headers)
    assert job_res.status_code == 201
    assert job_res.json()["status"] in ["SENT", "PENDING", "FAILED"]
