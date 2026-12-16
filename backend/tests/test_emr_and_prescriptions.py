import pytest
import io
from uuid import uuid4
from datetime import date
from PIL import Image


def test_clinical_templates_and_diagnoses_catalogue(auth_headers, client):
    # Test templates endpoint
    res = client.get("/api/v1/consultations/templates", headers=auth_headers)
    assert res.status_code == 200
    templates = res.json()
    assert len(templates) >= 5
    acne_tmpl = next((t for t in templates if "acne" in t["id"]), None)
    assert acne_tmpl is not None
    assert "Acne Vulgaris" in acne_tmpl["name"]

    # Test diagnoses catalogue
    res = client.get("/api/v1/consultations/diagnoses-catalogue", headers=auth_headers)
    assert res.status_code == 200
    diagnoses = res.json()
    assert len(diagnoses) >= 10


def test_encounter_workflow(auth_headers, client):
    # 1. Create a test patient
    patient_data = {
        "first_name": "Consult",
        "last_name": "Tester",
        "phone": f"+9198{uuid4().int % 100000000:08d}",
        "gender": "Female",
        "date_of_birth": "1995-06-15",
        "skin_type": "Combination",
        "fitzpatrick_scale": "Type III"
    }
    p_res = client.post("/api/v1/patients/", json=patient_data, headers=auth_headers)
    assert p_res.status_code in [200, 201]
    patient_id = p_res.json()["id"]

    # 2. Get active doctors
    doc_res = client.get("/api/v1/clinic/doctors", headers=auth_headers)
    assert doc_res.status_code == 200
    doctors = doc_res.json()
    assert len(doctors) > 0
    doctor_id = doctors[0]["id"]

    # 3. Create Dermatology Encounter
    encounter_payload = {
        "patient_id": patient_id,
        "doctor_id": doctor_id,
        "encounter_date": str(date.today()),
        "encounter_type": "Consultation",
        "chief_complaint": "Persistent red bumps and pustules on cheeks for 4 months",
        "hpi": "Worsened with stress and spicy food. No previous dermatological care.",
        "duration": "4 months",
        "symptoms": {"itching": True, "burning": False, "pain": True, "redness": True},
        "assessment": "Grade II Inflammatory Papulopustular Acne with mild post-inflammatory erythema",
        "treatment_plan": "Cleanser BD, Adapalene 0.1% + Clindamycin 1% gel at night, Sunscreen morning",
        "follow_up_instructions": "Review in 3 weeks",
        "examination_findings": [
            {
                "primary_lesion_morphology": "Papule",
                "secondary_lesion_morphology": "Crust",
                "distribution": "Facial",
                "body_location": "Cheeks and Chin",
                "laterality": "Bilateral",
                "color": "Erythematous",
                "border_characteristics": "Well-defined",
                "erythema": "Moderate"
            }
        ],
        "diagnoses": [
            {
                "diagnosis_name": "Acne Vulgaris Grade II",
                "category": "Acneiform",
                "is_primary": True
            }
        ],
        "body_map_annotations": [
            {
                "body_region": "Face",
                "coordinates_json": [
                    {"x": 42.5, "y": 55.0, "label": "Inflammatory Papule", "severity": "Moderate"},
                    {"x": 60.0, "y": 54.0, "label": "Pustule", "severity": "Mild"}
                ],
                "notes": "Predominantly right cheek"
            }
        ]
    }

    enc_res = client.post("/api/v1/consultations/", json=encounter_payload, headers=auth_headers)
    assert enc_res.status_code == 201
    enc_data = enc_res.json()
    encounter_id = enc_data["id"]
    assert enc_data["patient_id"] == patient_id
    assert len(enc_data["examination_findings"]) == 1
    assert len(enc_data["diagnoses"]) == 1
    assert len(enc_data["body_map_annotations"]) == 1

    # 4. Retrieve patient encounters
    p_enc_res = client.get(f"/api/v1/consultations/patient/{patient_id}", headers=auth_headers)
    assert p_enc_res.status_code == 200
    encounters_list = p_enc_res.json()
    assert len(encounters_list) >= 1
    assert encounters_list[0]["id"] == encounter_id


def test_prescription_generation_and_pdf(auth_headers, client):
    # 1. Create a test patient
    patient_data = {
        "first_name": "Rx",
        "last_name": "Patient",
        "phone": f"+9197{uuid4().int % 100000000:08d}",
        "gender": "Male",
        "date_of_birth": "1990-01-01"
    }
    p_res = client.post("/api/v1/patients/", json=patient_data, headers=auth_headers)
    patient_id = p_res.json()["id"]

    # 2. Get Doctor
    doc_res = client.get("/api/v1/clinic/doctors", headers=auth_headers)
    doctor_id = doc_res.json()[0]["id"]

    # 3. Create Digital Prescription
    rx_payload = {
        "patient_id": patient_id,
        "doctor_id": doctor_id,
        "prescription_date": str(date.today()),
        "diagnosis_summary": "Acne Vulgaris (Grade II)",
        "general_advice": "Wash face twice daily with salicylic cleanser. Use non-comedogenic sunscreen.",
        "investigations_advised": "Serum Lipid Profile if planning Isotretinoin later",
        "follow_up_days": 21,
        "items": [
            {
                "medicine_name": "Clindamycin 1% + Adapalene 0.1% Gel",
                "brand_name": "Deriva-CMS",
                "dosage_form": "Gel",
                "strength": "15g",
                "frequency": "Once daily at night",
                "timing": "At bedtime",
                "duration": "30 days",
                "quantity": "1 Tube",
                "instructions": "Apply pea-sized amount over cheeks and forehead."
            },
            {
                "medicine_name": "Broad Spectrum Mineral Sunscreen SPF 50",
                "brand_name": "UV-Doux",
                "dosage_form": "Gel",
                "strength": "50g",
                "frequency": "Every 3 hours",
                "timing": "Morning & afternoon",
                "duration": "30 days",
                "quantity": "1 Tube",
                "instructions": "Apply 20 mins before sun exposure."
            }
        ]
    }

    rx_res = client.post("/api/v1/prescriptions/", json=rx_payload, headers=auth_headers)
    assert rx_res.status_code == 201
    rx_data = rx_res.json()
    rx_id = rx_data["id"]
    assert "RX-" in rx_data["prescription_number"]
    assert len(rx_data["items"]) == 2

    # 4. Download PDF
    pdf_res = client.get(f"/api/v1/prescriptions/{rx_id}/pdf", headers=auth_headers)
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert len(pdf_res.content) > 1000  # Non-empty valid PDF binary


def test_clinical_photo_upload_and_retrieve(auth_headers, client):
    # 1. Create Patient
    patient_data = {
        "first_name": "Photo",
        "last_name": "Subject",
        "phone": f"+9196{uuid4().int % 100000000:08d}",
        "gender": "Female"
    }
    p_res = client.post("/api/v1/patients/", json=patient_data, headers=auth_headers)
    patient_id = p_res.json()["id"]

    # 2. Create in-memory mock JPEG
    img_byte_arr = io.BytesIO()
    img = Image.new("RGB", (400, 400), color=(200, 100, 100))
    img.save(img_byte_arr, format="JPEG")
    img_byte_arr.seek(0)

    # 3. Upload Clinical Photo
    files = {"file": ("test_lesion.jpg", img_byte_arr, "image/jpeg")}
    data = {
        "patient_id": patient_id,
        "body_area": "Right Cheek",
        "photo_type": "BEFORE",
        "clinical_notes": "Multiple inflammatory papules on malar prominence",
        "has_clinical_consent": "true",
        "has_promotional_consent": "false"
    }

    upload_res = client.post("/api/v1/photos/upload", data=data, files=files, headers=auth_headers)
    assert upload_res.status_code == 201
    photo_data = upload_res.json()
    assert photo_data["patient_id"] == patient_id
    assert photo_data["body_area"] == "Right Cheek"
    assert photo_data["photo_type"] == "BEFORE"
    photo_id = photo_data["id"]

    # 4. Retrieve Photos list
    list_res = client.get(f"/api/v1/photos/patient/{patient_id}", headers=auth_headers)
    assert list_res.status_code == 200
    assert len(list_res.json()) >= 1

    # 5. Retrieve file
    file_res = client.get(f"/api/v1/photos/{photo_id}/file", headers=auth_headers)
    assert file_res.status_code == 200
    assert file_res.headers["content-type"] in ["image/jpeg", "image/jpg"]
