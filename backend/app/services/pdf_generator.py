import os
from pathlib import Path
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, HRFlowable, KeepTogether
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch, cm

PDF_DIR = Path("uploads/generated_pdfs")
PDF_DIR.mkdir(parents=True, exist_ok=True)


def generate_prescription_pdf(prescription_dict: dict, output_filename: str) -> str:
    """
    Generate an official, clinic-branded A4 PDF prescription.
    """
    pdf_path = PDF_DIR / output_filename
    doc = SimpleDocTemplate(
        str(pdf_path),
        pagesize=A4,
        rightMargin=36,
        leftMargin=36,
        topMargin=36,
        bottomMargin=36
    )

    styles = getSampleStyleSheet()
    
    # Custom typography styles
    title_style = ParagraphStyle(
        'ClinicTitle',
        parent=styles['Heading1'],
        fontName='Helvetica-Bold',
        fontSize=18,
        leading=22,
        textColor=colors.HexColor('#0f766e')  # Teal primary
    )
    subtitle_style = ParagraphStyle(
        'ClinicSubtitle',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=9,
        leading=12,
        textColor=colors.HexColor('#475569')
    )
    doctor_style = ParagraphStyle(
        'DoctorInfo',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=11,
        leading=14,
        textColor=colors.HexColor('#1e293b')
    )
    body_style = ParagraphStyle(
        'DocBody',
        parent=styles['Normal'],
        fontName='Helvetica',
        fontSize=9,
        leading=12,
        textColor=colors.HexColor('#334155')
    )
    body_bold = ParagraphStyle(
        'DocBodyBold',
        parent=styles['Normal'],
        fontName='Helvetica-Bold',
        fontSize=9,
        leading=12,
        textColor=colors.HexColor('#1e293b')
    )
    rx_symbol_style = ParagraphStyle(
        'RxSymbol',
        parent=styles['Heading1'],
        fontName='Helvetica-Bold',
        fontSize=22,
        leading=24,
        textColor=colors.HexColor('#0f766e')
    )

    story = []

    # 1. Header (Clinic Information & Logo area)
    clinic_name = prescription_dict.get('clinic_name', 'Ponytail Dermatology & Aesthetics')
    clinic_address = prescription_dict.get('clinic_address', '104 Healthcare Boulevard, Medical District')
    clinic_phone = prescription_dict.get('clinic_phone', '+91 98765 43210')
    clinic_email = prescription_dict.get('clinic_email', 'care@ponytailclinic.com')

    header_data = [
        [
            Paragraph(f"<b>{clinic_name}</b>", title_style),
            Paragraph(f"<b>Prescription No:</b> {prescription_dict.get('prescription_number', 'RX-0001')}<br/><b>Date:</b> {prescription_dict.get('prescription_date', '')}", body_style)
        ],
        [
            Paragraph(f"{clinic_address} | Tel: {clinic_phone} | {clinic_email}", subtitle_style),
            ""
        ]
    ]
    header_table = Table(header_data, colWidths=[360, 160])
    header_table.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
    ]))
    story.append(header_table)
    story.append(Spacer(1, 8))
    story.append(HRFlowable(width="100%", thickness=1.5, color=colors.HexColor('#0f766e'), spaceAfter=10))

    # 2. Doctor & Patient Info Bar
    doc_name = prescription_dict.get('doctor_name', 'Dr. Sarah Jenkins')
    doc_reg = prescription_dict.get('doctor_registration', 'MCI-184920-DERM')
    doc_qual = prescription_dict.get('doctor_qualifications', 'MBBS, MD (Dermatology, Venereology & Leprosy)')

    patient_name = prescription_dict.get('patient_name', 'Patient')
    patient_id = prescription_dict.get('patient_number', '')
    patient_age = prescription_dict.get('patient_age', '32')
    patient_gender = prescription_dict.get('patient_gender', 'Female')

    meta_data = [
        [
            Paragraph(f"<b>Doctor:</b> {doc_name}<br/><font size='8' color='#64748b'>{doc_qual}<br/>Reg: {doc_reg}</font>", doctor_style),
            Paragraph(f"<b>Patient:</b> {patient_name} ({patient_gender}, {patient_age} yrs)<br/><font size='8' color='#64748b'>Patient ID: {patient_id}</font>", body_style)
        ]
    ]
    meta_table = Table(meta_data, colWidths=[260, 260])
    meta_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#f8fafc')),
        ('PADDING', (0, 0), (-1, -1), 8),
        ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 10))

    # 3. Diagnosis & Vitals (if provided)
    diag = prescription_dict.get('diagnosis_summary', '')
    if diag:
        story.append(Paragraph(f"<b>Clinical Diagnosis:</b> {diag}", body_bold))
        story.append(Spacer(1, 6))

    # 4. Rx Symbol & Medicines Table
    story.append(Paragraph("<b>℞</b>", rx_symbol_style))
    story.append(Spacer(1, 4))

    # Table Header
    items = prescription_dict.get('items', [])
    items_table_data = [
        [
            Paragraph("<b>#</b>", body_bold),
            Paragraph("<b>Medicine & Form</b>", body_bold),
            Paragraph("<b>Dosage / Freq</b>", body_bold),
            Paragraph("<b>Timing & Route</b>", body_bold),
            Paragraph("<b>Duration</b>", body_bold),
            Paragraph("<b>Qty</b>", body_bold),
        ]
    ]

    for idx, item in enumerate(items, 1):
        med_str = f"<b>{item.get('medicine_name', '')}</b>"
        if item.get('brand_name'):
            med_str += f" ({item.get('brand_name')})"
        if item.get('strength'):
            med_str += f" - {item.get('strength')}"
        if item.get('dosage_form'):
            med_str += f"<br/><font size='7' color='#0f766e'>Form: {item.get('dosage_form')}</font>"
        if item.get('instructions'):
            med_str += f"<br/><font size='7' color='#64748b'><i>Note: {item.get('instructions')}</i></font>"

        items_table_data.append([
            str(idx),
            Paragraph(med_str, body_style),
            Paragraph(item.get('frequency', 'Once daily'), body_style),
            Paragraph(item.get('timing', 'Bedtime'), body_style),
            Paragraph(item.get('duration', '30 days'), body_style),
            Paragraph(item.get('quantity', '1 Tube'), body_style),
        ])

    items_table = Table(items_table_data, colWidths=[20, 200, 100, 100, 60, 40])
    items_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#f1f5f9')),
        ('PADDING', (0, 0), (-1, -1), 6),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#e2e8f0')),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('ALIGN', (0, 0), (0, -1), 'CENTER'),
        ('ALIGN', (4, 0), (-1, -1), 'CENTER'),
    ]))
    story.append(items_table)
    story.append(Spacer(1, 14))

    # 5. General Advice & Investigations
    advice = prescription_dict.get('general_advice', '')
    investigations = prescription_dict.get('investigations_advised', '')
    follow_up = prescription_dict.get('follow_up_days', 14)

    adv_data = []
    if advice:
        adv_data.append([Paragraph("<b>General Advice:</b>", body_bold), Paragraph(advice, body_style)])
    if investigations:
        adv_data.append([Paragraph("<b>Investigations Advised:</b>", body_bold), Paragraph(investigations, body_style)])
    if follow_up:
        adv_data.append([Paragraph("<b>Follow-up Visit:</b>", body_bold), Paragraph(f"Review after <b>{follow_up} days</b> or earlier if symptoms aggravate.", body_style)])

    if adv_data:
        adv_table = Table(adv_data, colWidths=[130, 390])
        adv_table.setStyle(TableStyle([
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('PADDING', (0, 0), (-1, -1), 4),
        ]))
        story.append(adv_table)
        story.append(Spacer(1, 16))

    # 6. Multilingual Precaution Warning
    warning_box = [
        [
            Paragraph(
                "<font color='#991b1b' size='8'><b>PRECAUTION / सावधानी:</b> For external application only unless specified as oral tablet. Discontinue and contact clinic if severe burning or erythema occurs. Store in cool, dry place. बच्चों की पहुँच से दूर रखें।</font>",
                body_style
            )
        ]
    ]
    w_table = Table(warning_box, colWidths=[520])
    w_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#fef2f2')),
        ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor('#fecaca')),
        ('PADDING', (0, 0), (-1, -1), 6),
    ]))
    story.append(w_table)
    story.append(Spacer(1, 24))

    # 7. Signature & Stamp Footer
    sig_data = [
        [
            Paragraph("<font size='7' color='#94a3b8'>This is a digitally generated medical prescription.<br/>Valid under National Telemedicine / Clinical Establishment Guidelines.</font>", body_style),
            Paragraph(f"<b>{doc_name}</b><br/><font size='8' color='#64748b'>Authorized Signature / Stamp</font>", ParagraphStyle('Sig', parent=body_style, alignment=2))
        ]
    ]
    sig_table = Table(sig_data, colWidths=[320, 200])
    sig_table.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'BOTTOM'),
        ('ALIGN', (1, 0), (1, -1), 'RIGHT'),
    ]))
    story.append(sig_table)

    # Build Document
    doc.build(story)
    return str(pdf_path).replace("\\", "/")


def generate_invoice_pdf(invoice_dict: dict, output_filename: str) -> str:
    """Generate a clean clinic-branded A4 invoice & payment receipt PDF."""
    pdf_path = PDF_DIR / output_filename
    doc = SimpleDocTemplate(
        str(pdf_path),
        pagesize=A4,
        rightMargin=36,
        leftMargin=36,
        topMargin=36,
        bottomMargin=36,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle("InvTitle", parent=styles["Heading1"], fontName="Helvetica-Bold", fontSize=17, textColor=colors.HexColor("#0f766e"))
    sub_style = ParagraphStyle("InvSub", parent=styles["Normal"], fontName="Helvetica", fontSize=9, textColor=colors.HexColor("#475569"))
    body_style = ParagraphStyle("InvBody", parent=styles["Normal"], fontName="Helvetica", fontSize=9, textColor=colors.HexColor("#1e293b"))
    bold_style = ParagraphStyle("InvBold", parent=styles["Normal"], fontName="Helvetica-Bold", fontSize=9, textColor=colors.HexColor("#1e293b"))

    story = []
    clinic_name = invoice_dict.get("clinic_name", "Ponytail Dermatology & Hair Clinic")
    clinic_addr = invoice_dict.get("clinic_address", "")
    clinic_phone = invoice_dict.get("clinic_phone", "")

    header_tbl = Table(
        [
            [
                Paragraph(f"<b>{clinic_name}</b><br/><font size='8' color='#475569'>{clinic_addr} | Tel: {clinic_phone}</font>", title_style),
                Paragraph(
                    f"<b>TAX INVOICE / RECEIPT</b><br/>No: {invoice_dict.get('invoice_number')}<br/>Date: {invoice_dict.get('invoice_date')}<br/>Status: <b>{invoice_dict.get('status')}</b>",
                    body_style,
                ),
            ]
        ],
        colWidths=[340, 180],
    )
    header_tbl.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("ALIGN", (1, 0), (1, -1), "RIGHT")]))
    story.append(header_tbl)
    story.append(Spacer(1, 8))
    story.append(HRFlowable(width="100%", thickness=1.5, color=colors.HexColor("#0f766e"), spaceAfter=10))

    patient_tbl = Table(
        [
            [
                Paragraph(f"<b>Billed To:</b> {invoice_dict.get('patient_name', 'Patient')} ({invoice_dict.get('patient_number', '')})<br/><font size='8' color='#475569'>Phone: {invoice_dict.get('patient_phone', '')}</font>", body_style),
                Paragraph(f"<b>Consultant:</b> {invoice_dict.get('doctor_name') or 'Clinic Team'}", body_style),
            ]
        ],
        colWidths=[300, 220],
    )
    patient_tbl.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f8fafc")), ("PADDING", (0, 0), (-1, -1), 8), ("BOX", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1"))]))
    story.append(patient_tbl)
    story.append(Spacer(1, 12))

    rows = [[
        Paragraph("<b>#</b>", bold_style),
        Paragraph("<b>Service / Item</b>", bold_style),
        Paragraph("<b>Type</b>", bold_style),
        Paragraph("<b>Qty</b>", bold_style),
        Paragraph("<b>Rate (Rs.)</b>", bold_style),
        Paragraph("<b>Amount (Rs.)</b>", bold_style),
    ]]
    for idx, item in enumerate(invoice_dict.get("items", []), 1):
        rows.append([
            str(idx),
            Paragraph(str(item.get("item_name", "")), body_style),
            str(item.get("item_type", "CONSULTATION")),
            str(item.get("quantity", 1)),
            f"{float(item.get('unit_price', 0)):.2f}",
            f"{float(item.get('total_price', 0)):.2f}",
        ])

    items_tbl = Table(rows, colWidths=[25, 215, 85, 35, 75, 85])
    items_tbl.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#e2e8f0")),
        ("PADDING", (0, 0), (-1, -1), 6),
        ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
    ]))
    story.append(items_tbl)
    story.append(Spacer(1, 12))

    totals_tbl = Table(
        [
            ["Subtotal:", f"Rs. {float(invoice_dict.get('subtotal', 0)):.2f}"],
            ["Discount:", f"Rs. {float(invoice_dict.get('discount_amount', 0)):.2f}"],
            [f"Tax ({float(invoice_dict.get('tax_rate', 0)):.1f}%):", f"Rs. {float(invoice_dict.get('tax_amount', 0)):.2f}"],
            [Paragraph("<b>Total Amount:</b>", bold_style), Paragraph(f"<b>Rs. {float(invoice_dict.get('total_amount', 0)):.2f}</b>", bold_style)],
            ["Amount Paid:", f"Rs. {float(invoice_dict.get('amount_paid', 0)):.2f}"],
            [Paragraph("<b>Balance Due:</b>", bold_style), Paragraph(f"<b>Rs. {float(invoice_dict.get('balance_amount', 0)):.2f}</b>", bold_style)],
        ],
        colWidths=[420, 100],
    )
    totals_tbl.setStyle(TableStyle([("ALIGN", (0, 0), (-1, -1), "RIGHT"), ("PADDING", (0, 0), (-1, -1), 4)]))
    story.append(totals_tbl)
    story.append(Spacer(1, 18))
    story.append(Paragraph("Thank you for visiting Ponytail Dermatology & Hair Clinic.", sub_style))
    doc.build(story)
    return str(pdf_path).replace("\\", "/")
