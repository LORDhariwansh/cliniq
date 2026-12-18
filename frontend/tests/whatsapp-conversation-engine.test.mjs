import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runConversationTurn } from '../../supabase/functions/_shared/whatsapp/conversationEngine.ts';
import {
  classifyPatientMessage,
  extractDateIso,
  extractOrdinal,
  extractPatientNameCandidate,
  extractTime24,
} from '../../supabase/functions/_shared/whatsapp/intentClassifier.ts';
import { analyzeAndRespondWithGemini } from '../../supabase/functions/_shared/whatsapp/geminiResponder.ts';

const __waTestDir = path.dirname(fileURLToPath(import.meta.url));
const repoRootDir = path.resolve(__waTestDir, '../..');

const CLINIC_ID = '11111111-1111-4111-8111-111111111111';
const DOC_SARAH_ID = '95e459df-8761-46f8-809d-b9bbc8936a89';
const DOC_AARAV_ID = '22222222-2222-4222-8222-222222222222';
// Fixed IST clock: 2026-12-17T08:30:00Z = Thursday 2026-12-17 14:00:00 IST
const NOW_MS = Date.parse('2026-12-17T08:30:00Z');

function createMockSupabase(options = {}) {
  const { multiDoctor = false } = options;
  let seqPt = 1001;
  let seqApt = 2001;

  const tables = {
    clinics: [
      {
        id: CLINIC_ID,
        name: 'CLINIQ Dermatology Studio',
        phone: '+917314000000',
        address: 'MG Road',
        city: 'Indore',
        state: 'MP',
      },
    ],
    clinic_settings: [
      {
        id: 'cs-1',
        clinic_id: CLINIC_ID,
        currency_symbol: 'Rs.',
        default_consultation_fee: 600,
        working_hours: 'Mon-Sat, 9:00 AM - 7:00 PM (Sunday Closed)',
        weekly_holidays: [0],
        google_maps_url: 'https://maps.google.com/?q=CLINIQ',
        emergency_contact: '+917314000999',
        emergency_instructions: 'Visit nearest emergency hospital immediately.',
        parking_info: 'Basement parking available for patients.',
        payment_methods: ['Cash', 'UPI', 'Card'],
        home_consultation_available: false,
        lab_test_info: 'Dermatology skin & allergy labs available.',
        is_deleted: false,
      },
    ],
    doctors: [
      {
        id: DOC_SARAH_ID,
        clinic_id: CLINIC_ID,
        full_name: 'Dr. Sarah Jenkins',
        specialization: 'Dermatologist',
        department: 'Dermatology',
        consultation_fee: 600,
        appointment_duration: 15,
        is_active: true,
        is_deleted: false,
      },
      ...(multiDoctor
        ? [
            {
              id: DOC_AARAV_ID,
              clinic_id: CLINIC_ID,
              full_name: 'Dr. Aarav Mehta',
              specialization: 'Trichologist & Hair Specialist',
              department: 'Hair & Scalp',
              consultation_fee: 800,
              appointment_duration: 20,
              is_active: true,
              is_deleted: false,
            },
          ]
        : []),
    ],
    doctor_schedules: ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].flatMap((day) => [
      {
        id: `ds-sarah-${day}`,
        clinic_id: CLINIC_ID,
        doctor_id: DOC_SARAH_ID,
        day_of_week: day,
        start_time: '09:00:00',
        end_time: '19:00:00',
        slot_duration: 15,
        is_active: true,
        is_deleted: false,
      },
      ...(multiDoctor
        ? [
            {
              id: `ds-aarav-${day}`,
              clinic_id: CLINIC_ID,
              doctor_id: DOC_AARAV_ID,
              day_of_week: day,
              start_time: '10:00:00',
              end_time: '19:00:00',
              slot_duration: 20,
              is_active: true,
              is_deleted: false,
            },
          ]
        : []),
    ]),
    clinic_holidays: [],
    procedure_catalogues: [
      {
        id: 'proc-1',
        clinic_id: CLINIC_ID,
        name: 'PRP Hair Growth Therapy',
        category: 'Trichology',
        default_price: 4500,
        is_active: true,
        is_deleted: false,
      },
      {
        id: 'proc-2',
        clinic_id: CLINIC_ID,
        name: 'Diode Laser Hair Reduction',
        category: 'Laser',
        default_price: 3500,
        is_active: true,
        is_deleted: false,
      },
    ],
    whatsapp_faqs: [
      {
        id: 'faq-1',
        clinic_id: CLINIC_ID,
        question: 'Do you treat acne scars?',
        answer: 'Yes, we offer laser resurfacing, peels, and consultations for acne and acne scars.',
        category: 'DERMATOLOGY_SERVICES',
        keywords: ['acne', 'scars', 'laser'],
        is_active: true,
        is_deleted: false,
      },
    ],
    patients: [],
    patient_medical_histories: [],
    patient_communication_consents: [],
    whatsapp_contacts: [],
    whatsapp_conversations: [],
    whatsapp_messages: [],
    audit_logs: [],
    appointments: [
      // Pre-book 2:00 PM & 2:15 PM on 2026-12-17 so first open afternoon slot is 2:30 PM!
      {
        id: 'apt-existing-1',
        clinic_id: CLINIC_ID,
        doctor_id: DOC_SARAH_ID,
        patient_id: 'pt-seed-1',
        appointment_date: '2026-12-17',
        start_time: '14:00:00',
        end_time: '14:15:00',
        duration_minutes: 15,
        status: 'CONFIRMED',
        appointment_number: 'APT-0998',
        token_number: 1,
        is_override: false,
        is_deleted: false,
      },
      {
        id: 'apt-existing-2',
        clinic_id: CLINIC_ID,
        doctor_id: DOC_SARAH_ID,
        patient_id: 'pt-seed-2',
        appointment_date: '2026-12-17',
        start_time: '14:15:00',
        end_time: '14:30:00',
        duration_minutes: 15,
        status: 'CONFIRMED',
        appointment_number: 'APT-0999',
        token_number: 2,
        is_override: false,
        is_deleted: false,
      },
    ],
  };

  function parsePostgrestList(val) {
    if (Array.isArray(val)) return val;
    const str = String(val ?? '').trim();
    if (str.startsWith('(') && str.endsWith(')')) {
      return str
        .slice(1, -1)
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''));
    }
    return [str];
  }

  function matchFilters(row, filters) {
    return filters.every((f) => {
      const val = row?.[f.col];
      switch (f.op) {
        case 'eq':
          return val === f.val;
        case 'neq':
          return val !== f.val;
        case 'in':
          return parsePostgrestList(f.val).includes(val);
        case 'not': {
          if (f.innerOp === 'in') {
            return !parsePostgrestList(f.val).includes(val);
          }
          if (f.innerOp === 'eq') {
            return val !== f.val;
          }
          if (f.innerOp === 'is') {
            return f.val === null ? val !== null && val !== undefined : val !== f.val;
          }
          return true;
        }
        case 'gte':
          return String(val ?? '') >= String(f.val);
        case 'gt':
          return String(val ?? '') > String(f.val);
        case 'lte':
          return String(val ?? '') <= String(f.val);
        case 'lt':
          return String(val ?? '') < String(f.val);
        case 'is':
          return f.val === null ? val === null || val === undefined : val === f.val;
        case 'ilike': {
          const needle = String(f.val).replace(/^%|%$/g, '').toLowerCase();
          return String(val ?? '').toLowerCase().includes(needle);
        }
        case 'or': {
          const clauses = String(f.val)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          return clauses.some((c) => {
            const m = c.match(/^([^.]+)\.(eq|ilike)\.(.+)$/);
            if (!m) return false;
            const [, col, op, rhs] = m;
            return matchFilters(row, [{ op, col, val: rhs }]);
          });
        }
        default:
          return true;
      }
    });
  }

  function makeBuilder(tableName) {
    const filters = [];
    let orders = [];
    let limitN = null;
    let mode = 'select';
    let payload = null;
    let singleMode = null; // 'single' | 'maybeSingle'

    const builder = {
      select() {
        return builder;
      },
      insert(data) {
        mode = 'insert';
        payload = Array.isArray(data) ? data : [data];
        return builder;
      },
      update(data) {
        mode = 'update';
        payload = data;
        return builder;
      },
      delete() {
        mode = 'delete';
        return builder;
      },
      eq(col, val) {
        filters.push({ op: 'eq', col, val });
        return builder;
      },
      neq(col, val) {
        filters.push({ op: 'neq', col, val });
        return builder;
      },
      in(col, val) {
        filters.push({ op: 'in', col, val });
        return builder;
      },
      not(col, innerOp, val) {
        filters.push({ op: 'not', innerOp, col, val });
        return builder;
      },
      gte(col, val) {
        filters.push({ op: 'gte', col, val });
        return builder;
      },
      gt(col, val) {
        filters.push({ op: 'gt', col, val });
        return builder;
      },
      lte(col, val) {
        filters.push({ op: 'lte', col, val });
        return builder;
      },
      lt(col, val) {
        filters.push({ op: 'lt', col, val });
        return builder;
      },
      is(col, val) {
        filters.push({ op: 'is', col, val });
        return builder;
      },
      ilike(col, val) {
        filters.push({ op: 'ilike', col, val });
        return builder;
      },
      or(expr) {
        filters.push({ op: 'or', col: '_or', val: expr });
        return builder;
      },
      order(col, opts = {}) {
        orders.push({ col, ascending: opts.ascending !== false });
        return builder;
      },
      limit(n) {
        limitN = n;
        return builder;
      },
      single() {
        singleMode = 'single';
        return builder;
      },
      maybeSingle() {
        singleMode = 'maybeSingle';
        return builder;
      },
      then(resolve, reject) {
        try {
          const rows = tables[tableName] ?? (tables[tableName] = []);
          let resultData = null;

          if (mode === 'insert') {
            const inserted = payload.map((item) => {
              const row = {
                id: item.id || `${tableName}-${crypto.randomUUID()}`,
                created_at: new Date(NOW_MS).toISOString(),
                updated_at: new Date(NOW_MS).toISOString(),
                is_deleted: false,
                ...item,
              };
              rows.push(row);
              return row;
            });
            resultData = singleMode ? inserted[0] ?? null : inserted;
          } else if (mode === 'update') {
            const updated = [];
            for (const row of rows) {
              if (matchFilters(row, filters)) {
                Object.assign(row, payload, { updated_at: new Date(NOW_MS).toISOString() });
                updated.push(row);
              }
            }
            resultData = singleMode ? updated[0] ?? null : updated;
          } else if (mode === 'delete') {
            const remaining = [];
            const deleted = [];
            for (const row of rows) {
              if (matchFilters(row, filters)) deleted.push(row);
              else remaining.push(row);
            }
            tables[tableName] = remaining;
            resultData = singleMode ? deleted[0] ?? null : deleted;
          } else {
            let matched = rows.filter((r) => matchFilters(r, filters));
            if (tableName === 'appointments') {
              matched = matched.map((a) => ({
                ...a,
                doctors: tables.doctors.find((d) => d.id === a.doctor_id) || { full_name: 'Doctor' },
              }));
            }
            for (const ord of [...orders].reverse()) {
              matched.sort((a, b) => {
                const av = String(a?.[ord.col] ?? '');
                const bv = String(b?.[ord.col] ?? '');
                return ord.ascending ? av.localeCompare(bv) : bv.localeCompare(av);
              });
            }
            if (typeof limitN === 'number') {
              matched = matched.slice(0, limitN);
            }
            if (singleMode === 'single') {
              if (!matched[0]) {
                return resolve({ data: null, error: { message: 'No rows found' } });
              }
              resultData = matched[0];
            } else if (singleMode === 'maybeSingle') {
              resultData = matched[0] ?? null;
            } else {
              resultData = matched;
            }
          }

          resolve({ data: resultData, error: null });
        } catch (err) {
          if (reject) reject(err);
          else resolve({ data: null, error: { message: String(err) } });
        }
      },
    };
    return builder;
  }

  const svc = {
    tables,
    from(tableName) {
      return makeBuilder(tableName);
    },
    async rpc(fnName, params) {
      if (fnName === 'next_clinic_code') {
        const isPatient = params?.p_counter_key === 'PATIENT';
        const num = isPatient ? seqPt++ : seqApt++;
        const prefix = isPatient ? 'PT-' : 'APT-2026-';
        return { data: `${prefix}${num}`, error: null };
      }
      if (fnName === 'book_whatsapp_appointment_atomic') {
        const p = params?.p_payload || {};
        const clinicId = params?.p_clinic_id;
        const collision = tables.appointments.find(
          (a) =>
            a.clinic_id === clinicId &&
            a.doctor_id === p.doctor_id &&
            a.appointment_date === p.appointment_date &&
            a.start_time === p.start_time &&
            !a.is_deleted &&
            !a.is_override &&
            !['CANCELLED', 'NO_SHOW'].includes(a.status),
        );
        if (collision) {
          return {
            data: {
              ok: false,
              collision: true,
              reason: `That ${p.start_time} slot on ${p.appointment_date} was just booked by someone else.`,
            },
            error: null,
          };
        }

        let patientId = p.patient_id || null;
        let patientName = p.patient_name || 'Patient';
        if (!patientId) {
          const digits = String(p.phone || '').replace(/\D/g, '').slice(-10);
          const existing = tables.patients.find(
            (pt) =>
              pt.clinic_id === clinicId &&
              !pt.is_deleted &&
              String(pt.phone || '').replace(/\D/g, '').slice(-10) === digits,
          );
          if (existing) {
            patientId = existing.id;
            patientName = existing.full_name;
          } else {
            const ptCode = `PT-${seqPt++}`;
            patientId = `pt-${crypto.randomUUID()}`;
            tables.patients.push({
              id: patientId,
              clinic_id: clinicId,
              patient_id: ptCode,
              full_name: patientName,
              age: p.age ?? null,
              phone: p.phone,
              gender: 'Other',
              referral_source: 'WhatsApp',
              is_deleted: false,
            });
          }
        }

        const tokenNum =
          tables.appointments.filter(
            (a) =>
              a.clinic_id === clinicId &&
              a.appointment_date === p.appointment_date &&
              !a.is_deleted,
          ).length + 1;
        const aptNumber = `APT-2026-${seqApt++}`;
        const aptId = `apt-${crypto.randomUUID()}`;
        tables.appointments.push({
          id: aptId,
          clinic_id: clinicId,
          doctor_id: p.doctor_id,
          patient_id: patientId,
          appointment_date: p.appointment_date,
          start_time: p.start_time,
          duration_minutes: p.duration_minutes || 15,
          status: 'BOOKED',
          source: 'WHATSAPP',
          chief_complaint: p.reason || 'Dermatology consultation (WhatsApp AI Booking)',
          appointment_number: aptNumber,
          token_number: tokenNum,
          is_override: false,
          is_deleted: false,
        });

        const [hRaw, mRaw] = String(p.start_time).split(':').map(Number);
        const mer = hRaw >= 12 ? 'PM' : 'AM';
        const h12 = hRaw % 12 === 0 ? 12 : hRaw % 12;
        const displayTime = `${h12}:${String(mRaw).padStart(2, '0')} ${mer}`;

        return {
          data: {
            ok: true,
            appointment_id: aptId,
            appointment_number: aptNumber,
            display_time: displayTime,
            token_number: tokenNum,
            patient_id: patientId,
            patient_name: patientName,
          },
          error: null,
        };
      }
      return { data: null, error: { message: `Unknown RPC ${fnName}` } };
    },
  };

  return svc;
}

function createRunner(svc, overrides = {}) {
  const conversation = {
    id: 'conv-1',
    contact_id: 'contact-1',
    status: 'BOT_ACTIVE',
    ai_enabled: true,
    last_interaction_id: null,
    conversation_state: {},
    ...(overrides.conversation || {}),
  };
  const contact = {
    id: 'contact-1',
    phone_number: '919876543210',
    whatsapp_name: 'WhatsApp Patient',
    patient_id: null,
    preferred_language: 'en',
    ...(overrides.contact || {}),
  };
  const aiConfig = {
    ai_enabled: true,
    gemini_model: 'gemini-2.5-flash',
    booking_behavior: { max_slots_per_message: 4, offer_slot_buttons: true },
    auto_handover_on_unknown: true,
    unknown_threshold: 3,
    require_otp_for_cancel_reschedule: true,
    cancellation_cutoff_hours: 2,
    ...(overrides.aiConfig || {}),
  };

  let msgSeq = 1;
  return {
    conversation,
    contact,
    async send(text, extra = {}) {
      const msgId = extra.inboundMessageId ?? `wamid.test.${msgSeq++}`;
      const outcome = await runConversationTurn({
        svc,
        clinicId: CLINIC_ID,
        conversation,
        contact,
        inboundText: text,
        inboundMessageId: msgId,
        buttonId: extra.buttonId ?? null,
        aiConfig,
        geminiApiKey: overrides.geminiApiKey ?? '',
        nowMs: extra.nowMs ?? NOW_MS,
      });
      if (!outcome.duplicate) {
        conversation.conversation_state = outcome.nextStateContext;
        conversation.last_interaction_id = msgId;
        if (outcome.nextStateContext?.patient_id) {
          contact.patient_id = outcome.nextStateContext.patient_id;
        }
        if (outcome.nextStateContext?.language) {
          contact.preferred_language = outcome.nextStateContext.language;
        }
      }
      return {
        ...outcome,
        nextState: outcome.nextStateContext,
      };
    },
  };
}

test('Scenario A: New patient booking progresses step-by-step without repeating slot list and creates real DB appointment', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  const r1 = await bot.send('I want to book an appointment.');
  assert.equal(r1.nextState.state, 'SELECTING_SLOT');
  assert.equal(r1.nextState.selected_date, '2026-12-17');
  assert.ok(r1.reply.includes('2:30 PM'), `Expected first open slot 2:30 PM in reply: ${r1.reply}`);

  const r2 = await bot.send('2:30 PM');
  assert.equal(r2.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(r2.nextState.selected_slot, '14:30:00');
  assert.equal(r2.nextState.last_question, 'NAME');
  assert.equal(r2.reply.includes('2:45 PM'), false, 'CRITICAL: Must NOT repeat the available slots list after user selects 2:30 PM');
  assert.equal(r2.reply.includes('3:00 PM'), false, 'CRITICAL: Must NOT repeat other offered slots');

  const r3 = await bot.send('Hariwansh Yadav');
  assert.equal(r3.nextState.state, 'AWAITING_CONFIRMATION');
  assert.equal(r3.nextState.patient_name, 'Hariwansh Yadav');
  assert.ok(r3.reply.includes('Hariwansh Yadav'));
  assert.ok(r3.reply.includes('2:30 PM'));
  assert.ok(r3.reply.includes('Dr. Sarah Jenkins'));

  const beforeCount = svc.tables.appointments.length;
  const r4 = await bot.send('yes');
  assert.equal(r4.nextState.state, 'BOOKED');
  assert.equal(r4.nextState.booking_status, 'CONFIRMED');
  assert.equal(svc.tables.appointments.length, beforeCount + 1);
  const createdApt = svc.tables.appointments[svc.tables.appointments.length - 1];
  assert.equal(createdApt.start_time, '14:30:00');
  assert.equal(createdApt.appointment_date, '2026-12-17');
  assert.ok(r4.reply.includes(createdApt.appointment_number), 'Confirmation must include real DB appointment number');
});

test('Scenario B: Existing registered patient skips patient name collection and books cleanly', async () => {
  const svc = createMockSupabase();
  svc.tables.patients.push({
    id: 'pt-ananya',
    clinic_id: CLINIC_ID,
    patient_id: 'PT-500',
    full_name: 'Ananya Sharma',
    phone: '9820111221',
    is_deleted: false,
  });
  const bot = createRunner(svc, {
    contact: {
      id: 'contact-ananya',
      phone_number: '919820111221',
      whatsapp_name: 'Ananya',
      patient_id: 'pt-ananya',
    },
  });

  const r1 = await bot.send('Book appointment');
  assert.equal(r1.nextState.state, 'SELECTING_SLOT');

  const r2 = await bot.send('2:30');
  assert.equal(
    r2.nextState.state,
    'AWAITING_CONFIRMATION',
    'Existing patient must skip COLLECTING_PATIENT_DETAILS and go directly to confirmation',
  );
  assert.equal(r2.nextState.patient_name, 'Ananya Sharma');
  assert.ok(r2.reply.includes('Ananya Sharma'));

  const r3 = await bot.send('yes');
  assert.equal(r3.nextState.state, 'BOOKED');
  const createdApt = svc.tables.appointments[svc.tables.appointments.length - 1];
  assert.equal(createdApt.patient_id, 'pt-ananya');
  assert.equal(svc.tables.patients.length, 1, 'Must reuse existing patient row instead of duplicating');
});

test('Scenario C: Ordinal ("the first one"), "that time is fine", bare "2:30", and typo "for todday 2:30" resolve without repeating slots', async () => {
  assert.equal(extractTime24('2:30'), '14:30:00');
  assert.equal(extractOrdinal('the first one'), 1);
  assert.equal(extractOrdinal('second'), 2);
  assert.equal(extractDateIso('for todday 2:30', NOW_MS), '2026-12-17');
  assert.equal(extractDateIso('12-17-2026', NOW_MS), '2026-12-17');
  assert.equal(classifyPatientMessage('that time is fine', null, 'SELECTING_SLOT', 'SLOT', NOW_MS).isAffirmation, true);
  assert.equal(classifyPatientMessage('haan chalega', null, 'SELECTING_SLOT', 'SLOT', NOW_MS).isAffirmation, true);
  assert.equal(extractPatientNameCandidate('Hariwansh Yadav'), 'Hariwansh Yadav');

  // Sub-case 1: "the first one"
  const svc1 = createMockSupabase();
  const bot1 = createRunner(svc1);
  await bot1.send('Need an appointment');
  const ordRes = await bot1.send('the first one');
  assert.equal(ordRes.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(ordRes.nextState.selected_slot, '14:30:00');
  assert.equal(ordRes.reply.includes('2:45 PM'), false);

  // Sub-case 2: "that time is fine" in SELECTING_SLOT picks first highlighted offered slot
  const svc2 = createMockSupabase();
  const bot2 = createRunner(svc2);
  await bot2.send('I want to book appointment');
  const fineRes = await bot2.send('that time is fine');
  assert.equal(fineRes.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(fineRes.nextState.selected_slot, '14:30:00');

  // Sub-case 3: Exact live-chat message "for todday 2:30"
  const svc3 = createMockSupabase();
  const bot3 = createRunner(svc3);
  await bot3.send('I want to book an appointment');
  const typoRes = await bot3.send('for todday 2:30');
  assert.equal(typoRes.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(typoRes.nextState.selected_date, '2026-12-17');
  assert.equal(typoRes.nextState.selected_slot, '14:30:00');
});

test('Scenario D: Changing time mid-flow ("actually 3:30 PM", "can I come later?") updates slot instead of repeating old slots', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  const r1 = await bot.send('Book appointment today');
  assert.equal(r1.nextState.state, 'SELECTING_SLOT');

  const rLater = await bot.send('can I come later?');
  assert.equal(rLater.nextState.state, 'SELECTING_SLOT');
  assert.ok(
    rLater.nextState.offered_slots.every((s) => s.start_time > '14:45:00'),
    'Later request must show later slots than previously offered slots',
  );

  await bot.send('2:30 PM');
  await bot.send('Priya Nair');
  assert.equal(bot.conversation.conversation_state.state, 'AWAITING_CONFIRMATION');
  assert.equal(bot.conversation.conversation_state.selected_slot, '14:30:00');

  const rChange = await bot.send('actually 3:30 PM');
  assert.equal(rChange.nextState.state, 'AWAITING_CONFIRMATION');
  assert.equal(rChange.nextState.selected_slot, '15:30:00');
  assert.equal(rChange.nextState.patient_name, 'Priya Nair');
  assert.ok(rChange.reply.includes('3:30 PM'));
});

test('Scenario E: Changing preferred date mid-flow ("tomorrow" / "kal") clears stale slot and fetches refreshed availability', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  await bot.send('Book appointment');
  await bot.send('2:30 PM');
  assert.equal(bot.conversation.conversation_state.selected_date, '2026-12-17');
  assert.equal(bot.conversation.conversation_state.selected_slot, '14:30:00');

  const rDateChange = await bot.send('Make it tomorrow instead');
  assert.equal(rDateChange.nextState.selected_date, '2026-12-18');
  assert.equal(rDateChange.nextState.selected_slot, undefined);
  assert.equal(rDateChange.nextState.state, 'SELECTING_SLOT');
  assert.ok(rDateChange.reply.includes('18 Dec') || rDateChange.reply.includes('Dec 18') || rDateChange.reply.includes('9:00 AM'));
});

test('Scenario F: Answering consultation fee question mid-booking preserves active booking state cleanly', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  const r1 = await bot.send('I want to book appointment');
  assert.equal(r1.nextState.state, 'SELECTING_SLOT');

  const rFee = await bot.send('What is the consultation fee?');
  assert.ok(rFee.reply.includes('600'), `Expected real DB consultation fee Rs.600, got: ${rFee.reply}`);
  assert.equal(
    rFee.nextState.selected_date,
    '2026-12-17',
    'Booking context must NOT be wiped by side FAQ',
  );
  assert.equal(rFee.nextState.state, 'SELECTING_SLOT');

  const rSlot = await bot.send('2:30 PM');
  assert.equal(rSlot.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(rSlot.nextState.selected_slot, '14:30:00');
});

test('Scenario G: Gemini prompt guard blocks hallucinated confirmations when DB has not booked anything', async (t) => {
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    intent: 'BOOK_APPOINTMENT',
                    language: 'en',
                    reply: 'Your appointment with Dr. Sarah Jenkins is confirmed for 2:30 PM!',
                  }),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );

  const parsed = await analyzeAndRespondWithGemini({
    apiKey: 'fake-test-key',
    model: 'gemini-2.5-flash',
    clinicContext: {
      clinicName: 'CLINIQ Dermatology Studio',
      clinicPhone: '+917314000000',
      clinicAddress: 'Indore',
      currencySymbol: 'Rs.',
      defaultConsultationFee: 600,
      googleMapsUrl: '',
      emergencyContact: '+917314000999',
      emergencyInstructions: 'Call emergency.',
      parkingInfo: 'Available',
      labTestInfo: 'Available',
      homeConsultationAvailable: false,
      paymentMethods: ['UPI'],
      workingHoursText: '9-7',
      doctors: [],
      faqs: [],
    },
    historyLines: [],
    userMessage: 'test',
    language: 'English',
    stateSummary: 'IDLE',
    todayIstIso: '2026-12-17',
  });

  assert.ok(parsed);
  assert.equal(
    parsed.reply,
    null,
    'Gemini response guard must strip/nullify hallucinated booking confirmations',
  );
});

test('Scenario H: Unavailable slot and atomic DB race condition never confirm falsely and offer fresh alternatives', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  await bot.send('I want to book an appointment');
  // 2:00 PM is already pre-booked in seed data
  const rBusy = await bot.send('2:00 PM');
  assert.equal(rBusy.nextState.state, 'SELECTING_SLOT');
  assert.ok(
    rBusy.reply.toLowerCase().includes("isn't available") || rBusy.reply.toLowerCase().includes('booked'),
    `Expected unavailable notice, got: ${rBusy.reply}`,
  );
  assert.ok(rBusy.reply.includes('2:30 PM'));

  // Select open 3:00 PM, enter name, then simulate another patient stealing 3:00 PM before final "yes"
  await bot.send('3:00 PM');
  await bot.send('Karan Mehta');
  assert.equal(bot.conversation.conversation_state.state, 'AWAITING_CONFIRMATION');

  svc.tables.appointments.push({
    id: 'apt-raced',
    clinic_id: CLINIC_ID,
    doctor_id: DOC_SARAH_ID,
    patient_id: 'pt-other',
    appointment_date: '2026-12-17',
    start_time: '15:00:00',
    end_time: '15:15:00',
    duration_minutes: 15,
    status: 'CONFIRMED',
    appointment_number: 'APT-RACED',
    token_number: 9,
    is_override: false,
    is_deleted: false,
  });

  const rRace = await bot.send('yes');
  assert.equal(rRace.nextState.state, 'SELECTING_SLOT');
  assert.equal(rRace.reply.includes('APT-'), false, 'Must NEVER issue fake confirmation on race collision');
  assert.ok(rRace.reply.includes('booked') || rRace.reply.includes('ago'));
});

test('Scenario I: Mid-flow "Hi" never wipes active booking context, and multi-doctor booking resolves explicit doctor name', async () => {
  const svc = createMockSupabase({ multiDoctor: true });
  const bot = createRunner(svc);

  const r1 = await bot.send('I want to book an appointment');
  assert.equal(r1.nextState.state, 'SELECTING_DOCTOR');
  assert.ok(r1.reply.includes('Dr. Sarah Jenkins'));
  assert.ok(r1.reply.includes('Dr. Aarav Mehta'));

  const rDoc = await bot.send('Dr. Aarav Mehta');
  assert.equal(rDoc.nextState.state, 'SELECTING_SLOT');
  assert.equal(rDoc.nextState.selected_doctor_id, DOC_AARAV_ID);

  // Mid-booking greeting must preserve selected_doctor_id & state
  const rHi = await bot.send('Hi');
  assert.equal(rHi.nextState.selected_doctor_id, DOC_AARAV_ID);
  assert.equal(rHi.nextState.state, 'SELECTING_SLOT');

  const rSlot = await bot.send('2:40 PM');
  assert.equal(rSlot.nextState.state, 'COLLECTING_PATIENT_DETAILS');
});

test('Scenario J: Human handoff pauses AI cleanly and preserves patient/doctor visibility for staff', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  await bot.send('I want to book an appointment');
  const rHandoff = await bot.send('Talk to receptionist');
  assert.equal(rHandoff.handover, true);
  assert.equal(rHandoff.nextState.state, 'HUMAN_HANDOFF');
});

test('Scenario K: Language switching mid-flow (English -> Hindi/Hinglish) keeps booking context intact', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  await bot.send('I need an appointment');
  assert.equal(bot.conversation.conversation_state.state, 'SELECTING_SLOT');

  const rHiSwitch = await bot.send('kal 3:00 PM chalega');
  assert.ok(['Hindi', 'Hinglish'].includes(rHiSwitch.nextState.language), `Expected Hindi/Hinglish, got ${rHiSwitch.nextState.language}`);
  assert.equal(rHiSwitch.nextState.selected_date, '2026-12-18');
  assert.equal(rHiSwitch.nextState.selected_slot, '15:00:00');
  assert.equal(rHiSwitch.nextState.state, 'COLLECTING_PATIENT_DETAILS');

  const rName = await bot.send('Suresh Tiwari');
  assert.equal(rName.nextState.state, 'AWAITING_CONFIRMATION');

  const rBook = await bot.send('haan');
  assert.equal(rBook.nextState.state, 'BOOKED');
  assert.equal(rBook.nextState.booking_status, 'CONFIRMED');
});

test('Scenario L: Duplicate Meta inboundMessageId is ignored cleanly with zero duplicate DB actions', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  const r1 = await bot.send('I want to book an appointment', { inboundMessageId: 'wamid.dup.001' });
  assert.equal(r1.duplicate, undefined);
  assert.equal(r1.nextState.state, 'SELECTING_SLOT');

  const rDup = await bot.send('I want to book an appointment', { inboundMessageId: 'wamid.dup.001' });
  assert.equal(rDup.duplicate, true);
  assert.equal(rDup.reply, '');
});

test('Scenario M: Module 11 E2E journey — Hello welcome -> timings -> fees -> services -> book -> OTP reschedule -> OTP cancel', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  // 1-2. Patient sends Hello -> Welcome virtual receptionist greeting
  const welcome = await bot.send('Hello');
  assert.equal(welcome.nextState.state, 'GREETING');
  assert.ok(welcome.reply.includes('virtual clinic assistant') || welcome.reply.includes('Book an appointment'));

  // 3-4. Clinic timings from CMS settings
  const timings = await bot.send('What are your clinic timings?');
  assert.ok(timings.reply.includes('9:00 AM - 7:00 PM'));

  // 5-6. Consultation fees from configured clinic doctors
  const fees = await bot.send('What is the consultation fee?');
  assert.ok(fees.reply.includes('600'));

  // Services FAQ
  const services = await bot.send('Which dermatology treatments and services do you offer?');
  assert.ok(services.reply.includes('PRP Hair') || services.reply.includes('acne') || services.reply.includes('Laser'));

  // 7-12. Book appointment on tomorrow (18 Dec at 3:00 PM) -> DB atomic save -> real confirmation
  await bot.send('I want to book an appointment tomorrow');
  const pickedSlot = await bot.send('3:00 PM');
  assert.equal(pickedSlot.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  await bot.send('Rahul Verma');
  const booked = await bot.send('yes');
  assert.equal(booked.nextState.state, 'BOOKED');
  assert.ok(booked.reply.includes('APT-2026-'));
  const aptNum = booked.nextState.last_booked_appointment_number;
  assert.ok(aptNum);

  // 13. Reschedule with OTP security check -> move to 4:00 PM on 2026-12-19
  const reqResched = await bot.send('I want to reschedule my appointment');
  assert.equal(reqResched.nextState.state, 'RESCHEDULING');
  const otpMatch1 = reqResched.reply.match(/\*(\d{6})\*/);
  assert.ok(otpMatch1, `Expected 6-digit OTP challenge in reply: ${reqResched.reply}`);
  const otpVerified = await bot.send(otpMatch1[1]);
  assert.equal(otpVerified.nextState.otp_verified, true);
  const reschedDone = await bot.send('2026-12-19 4:00 PM');
  assert.equal(reschedDone.nextState.state, 'BOOKED');
  assert.ok(reschedDone.reply.includes(aptNum));
  assert.ok(reschedDone.reply.includes('4:00 PM'));
  const movedRow = svc.tables.appointments.find((a) => a.appointment_number === aptNum);
  assert.equal(movedRow.appointment_date, '2026-12-19');
  assert.equal(movedRow.start_time, '16:00:00');

  // 14. Cancel with OTP security check
  const reqCancel = await bot.send('I want to cancel my appointment');
  assert.equal(reqCancel.nextState.state, 'CANCELLATION');
  const otpMatch2 = reqCancel.reply.match(/\*(\d{6})\*/);
  assert.ok(otpMatch2);
  const cancelDone = await bot.send(otpMatch2[1]);
  assert.equal(cancelDone.nextState.state, 'CLOSED');
  const cancelledRow = svc.tables.appointments.find((a) => a.appointment_number === aptNum);
  assert.equal(cancelledRow.status, 'CANCELLED');
});

test('Scenario N: Module 5 Medical Safety — blocks diagnosis/dosage advice & escalates emergencies properly', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc);

  const medAdviceEn = await bot.send('Can you diagnose my acne rash and tell me which medicine mg dosage to take?');
  assert.equal(medAdviceEn.intent, 'MEDICAL_ADVICE_OR_DIAGNOSIS');
  assert.ok(medAdviceEn.reply.includes('cannot diagnose') || medAdviceEn.reply.includes('virtual receptionist'));
  assert.equal(medAdviceEn.reply.toLowerCase().includes('take 500mg'), false);

  const medAdviceHi = await bot.send('Bhai chehre par daane hain kaunsi dawai lagau?');
  assert.equal(medAdviceHi.intent, 'MEDICAL_ADVICE_OR_DIAGNOSIS');
  assert.ok(medAdviceHi.reply.includes('virtual receptionist'));

  const emergency = await bot.send('Patient has throat swelling and difficulty breathing right now!');
  assert.equal(emergency.intent, 'MEDICAL_EMERGENCY');
  assert.equal(emergency.handover, true);
  assert.ok(emergency.reply.includes('EMERGENCY NOTICE'));
  assert.ok(emergency.reply.includes('emergency medical care'));
});

test('Scenario O: Configurable booking policy collects Name, Age & Reason before atomic DB creation', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc, {
    aiConfig: {
      booking_behavior: {
        collect_age: true,
        collect_visit_reason: true,
        max_slots_per_message: 3,
      },
    },
  });

  await bot.send('Book appointment today');
  await bot.send('2:30 PM');
  const askAge = await bot.send('Meera Joshi');
  assert.equal(askAge.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(askAge.nextState.last_question, 'AGE');

  const askReason = await bot.send('27');
  assert.equal(askReason.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(askReason.nextState.last_question, 'REASON');
  assert.equal(askReason.nextState.age, 27);

  const askConfirm = await bot.send('Hair fall thinning');
  assert.equal(askConfirm.nextState.state, 'AWAITING_CONFIRMATION');
  assert.equal(askConfirm.nextState.reason, 'Hair fall thinning');

  const booked = await bot.send('yes');
  assert.equal(booked.nextState.state, 'BOOKED');
  const newPatient = svc.tables.patients.find((p) => p.full_name === 'Meera Joshi');
  assert.equal(newPatient?.age, 27);
  const newAppt = svc.tables.appointments[svc.tables.appointments.length - 1];
  assert.equal(newAppt.chief_complaint, 'Hair fall thinning');
});

test('Scenario P: Cross-patient & tenant isolation prevents another phone/clinic from accessing or modifying bookings', async () => {
  const svc = createMockSupabase();
  // Seed Patient A appointment on Clinic A + Patient B appointment on Clinic B
  svc.tables.patients.push(
    {
      id: 'pt-victim',
      clinic_id: CLINIC_ID,
      patient_id: 'PT-901',
      full_name: 'Patient A',
      phone: '+919820111221',
      is_deleted: false,
    },
    {
      id: 'pt-clinic-b',
      clinic_id: '99999999-9999-4999-9999-999999999999',
      patient_id: 'PT-B01',
      full_name: 'Other Clinic Patient',
      phone: '+919111111111',
      is_deleted: false,
    },
  );
  svc.tables.appointments.push(
    {
      id: 'apt-victim',
      clinic_id: CLINIC_ID,
      doctor_id: DOC_SARAH_ID,
      patient_id: 'pt-victim',
      appointment_number: 'APT-2026-9901',
      appointment_date: '2026-12-19',
      start_time: '15:00:00',
      end_time: '15:15:00',
      status: 'BOOKED',
      is_override: false,
      is_deleted: false,
    },
    {
      id: 'apt-clinic-b',
      clinic_id: '99999999-9999-4999-9999-999999999999',
      doctor_id: DOC_SARAH_ID,
      patient_id: 'pt-clinic-b',
      appointment_number: 'APT-B-01',
      appointment_date: '2026-12-19',
      start_time: '16:00:00',
      end_time: '16:15:00',
      status: 'BOOKED',
      is_override: false,
      is_deleted: false,
    },
  );

  // Attacker with different phone number tries to cancel/check appointments on Clinic A
  const attackerBot = createRunner(svc, {
    contact: {
      id: 'contact-attacker',
      phone_number: '919111111111',
      whatsapp_name: 'Other Caller',
      patient_id: null,
    },
  });

  const cancelAttempt = await attackerBot.send('Cancel appointment APT-2026-9901');
  assert.ok(cancelAttempt.reply.includes("couldn't find any upcoming appointments"));
  const stillBookedVictim = svc.tables.appointments.find((a) => a.id === 'apt-victim');
  const stillBookedClinicB = svc.tables.appointments.find((a) => a.id === 'apt-clinic-b');
  assert.equal(stillBookedVictim.status, 'BOOKED');
  assert.equal(stillBookedClinicB.status, 'BOOKED');
});

test('Scenario Q: Human handover & WhatsApp Business App Coexistence webhook enforce AI pause and resume guarantees', () => {
  const webhookSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/whatsapp-webhook/index.ts'), 'utf8');
  const sendSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/whatsapp-send/index.ts'), 'utf8');
  const aiAssistSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/ai-assistant/index.ts'), 'utf8');
  const jobProcSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/_shared/whatsapp/jobProcessor.ts'), 'utf8');

  assert.ok(webhookSrc.includes('smb_message_echoes') || webhookSrc.includes('message_echoes'), 'Webhook must sync Meta Coexistence mobile echoes');
  assert.ok(webhookSrc.includes('COEXISTENCE_MOBILE_STAFF_REPLY'), 'Mobile Business App replies must pause AI');
  assert.ok(webhookSrc.includes('!conv.ai_enabled || !aiEnabledClinic'), 'Webhook must guard AI queue against paused threads');
  assert.ok(sendSrc.includes('STAFF_MANUAL_REPLY') && sendSrc.includes('ai_enabled: false'), 'Manual staff reply must pause AI');
  assert.ok(aiAssistSrc.includes('!conv.ai_enabled || cfg?.ai_enabled === false'), 'Simulator must halt AI replies during human takeover');
  assert.ok(jobProcSrc.includes('SKIPPED_PAUSED'), 'Worker must skip queued jobs if human paused AI');
});

test('Scenario R: Multi-patient isolation & non-restrictive sender routing across 3 independent numbers (+917804877448, +919399480213, +917415672966)', async () => {
  const webhookSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/whatsapp-webhook/index.ts'), 'utf8');
  const aiAssistSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/ai-assistant/index.ts'), 'utf8');
  const sendSrc = fs.readFileSync(path.join(repoRootDir, 'supabase/functions/whatsapp-send/index.ts'), 'utf8');
  const mig19Src = fs.readFileSync(path.join(repoRootDir, 'supabase/migrations/202612180019_cliniq_fix_whatsapp_contacts_defaults.sql'), 'utf8');

  assert.equal(/7804877448/.test(webhookSrc + aiAssistSrc + sendSrc), false, 'Must NEVER hardcode any test phone number');
  assert.ok(webhookSrc.includes('preferred_language: "en"'), 'whatsapp-webhook contact insert must supply NOT NULL preferred_language');
  assert.ok(aiAssistSrc.includes('preferred_language: "en"'), 'ai-assistant simulate contact insert must supply NOT NULL preferred_language');
  assert.ok(webhookSrc.includes('fromE164 === businessDisplayE164'), 'Webhook must guard against clinic self-number echo');
  assert.ok(mig19Src.includes('preferred_language SET DEFAULT'), 'Migration 0019 must set DB defaults on whatsapp_contacts');

  // Run 3 interleaved multi-sender conversations on the same shared mock clinic DB
  const svc = createMockSupabase();
  const bot1 = createRunner(svc, {
    conversation: { id: 'conv-p1', contact_id: 'contact-p1' },
    contact: { id: 'contact-p1', phone_number: '+917804877448', whatsapp_name: 'Patient One' },
  });
  const bot2 = createRunner(svc, {
    conversation: { id: 'conv-p2', contact_id: 'contact-p2' },
    contact: { id: 'contact-p2', phone_number: '+919399480213', whatsapp_name: 'Patient Two' },
  });
  const bot3 = createRunner(svc, {
    conversation: { id: 'conv-p3', contact_id: 'contact-p3' },
    contact: { id: 'contact-p3', phone_number: '+917415672966', whatsapp_name: 'Patient Three' },
  });

  // Interleave all 3 senders cleanly
  const b1Hi = await bot1.send('Hi', { inboundMessageId: 'wamid.p1.1' });
  const b2Book = await bot2.send('Book appointment today 2:30 PM', { inboundMessageId: 'wamid.p2.1' });
  const b3Fee = await bot3.send('What is the consultation fee?', { inboundMessageId: 'wamid.p3.1' });

  assert.equal(b1Hi.nextState.state, 'GREETING');
  assert.equal(b2Book.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  assert.equal(b2Book.nextState.selected_slot, '14:30:00');
  assert.equal(b3Fee.nextState.state, 'GREETING');
  assert.ok(b3Fee.reply.includes('600'));

  // Patient 2 finishes booking -> Patient 3 tries same 2:30 PM and gets offered alternative cleanly without seeing Patient 2's details
  await bot2.send('Neha Gupta', { inboundMessageId: 'wamid.p2.2' });
  const b2Confirm = await bot2.send('yes', { inboundMessageId: 'wamid.p2.3' });
  assert.equal(b2Confirm.nextState.state, 'BOOKED');
  const bookedByP2 = svc.tables.appointments[svc.tables.appointments.length - 1];

  const b3Book = await bot3.send('Book today 2:30 PM', { inboundMessageId: 'wamid.p3.2' });
  assert.equal(b3Book.nextState.state, 'SELECTING_SLOT');
  assert.equal(b3Book.reply.includes('Neha Gupta'), false, 'Patient 3 must NEVER see Patient 2 identity');
  const b3Slot = await bot3.send('3:00 PM', { inboundMessageId: 'wamid.p3.3' });
  assert.equal(b3Slot.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  await bot3.send('Rohan Verma', { inboundMessageId: 'wamid.p3.4' });
  const b3Confirm = await bot3.send('yes', { inboundMessageId: 'wamid.p3.5' });
  assert.equal(b3Confirm.nextState.state, 'BOOKED');
  const bookedByP3 = svc.tables.appointments[svc.tables.appointments.length - 1];

  assert.notEqual(bookedByP2.patient_id, bookedByP3.patient_id);
  assert.notEqual(bookedByP2.appointment_number, bookedByP3.appointment_number);
  assert.equal(bookedByP2.start_time, '14:30:00');
  assert.equal(bookedByP3.start_time, '15:00:00');
});

test('Scenario S: Strict 1-appointment-per-person-per-day WhatsApp limit (blocks second same-day booking, allows another day or after cancellation)', async () => {
  const svc = createMockSupabase();
  const bot = createRunner(svc, {
    conversation: { id: 'conv-limit-1', contact_id: 'contact-limit-1' },
    contact: { id: 'contact-limit-1', phone_number: '+919826011223', whatsapp_name: 'Karan Joshi' },
  });

  // 1) Patient books their 1 allowed appointment today (2026-12-17 at 2:30 PM)
  const r1 = await bot.send('Book today 2:30 PM', { inboundMessageId: 'wamid.lim.1' });
  assert.equal(r1.nextState.state, 'COLLECTING_PATIENT_DETAILS');
  await bot.send('Karan Joshi', { inboundMessageId: 'wamid.lim.2' });
  const r2 = await bot.send('yes', { inboundMessageId: 'wamid.lim.3' });
  assert.equal(r2.nextState.state, 'BOOKED');
  assert.equal(
    svc.tables.appointments.filter((a) => a.appointment_date === '2026-12-17' && a.status !== 'CANCELLED').length,
    3, // 2 seeded appointments + Karan's 1 appointment
  );

  // 2) Same person tries to book a second appointment today via WhatsApp -> politely blocked!
  const dupToday = await bot.send('Book today 4:00 PM', { inboundMessageId: 'wamid.lim.4' });
  assert.equal(dupToday.nextState.state, 'SELECTING_DATE');
  assert.ok(dupToday.reply.includes('1 appointment per person per day'));
  assert.ok(dupToday.buttons.some((b) => b.id === 'menu_reschedule'));
  assert.ok(dupToday.buttons.some((b) => b.id === 'date:2026-12-18'));
  assert.equal(
    svc.tables.appointments.filter((a) => a.patient_id === r2.nextState.patient_id && a.appointment_date === '2026-12-17').length,
    1,
    'Second same-day appointment must NOT be created',
  );

  // 3) Booking on a different date (tomorrow 2026-12-18) succeeds cleanly!
  const tmrwPrompt = await bot.send('Book Tomorrow', {
    buttonId: 'date:2026-12-18',
    inboundMessageId: 'wamid.lim.5',
  });
  assert.equal(tmrwPrompt.nextState.state, 'SELECTING_SLOT');
  assert.equal(tmrwPrompt.nextState.selected_date, '2026-12-18');
  const tmrwSlot = await bot.send('11:00 AM', { inboundMessageId: 'wamid.lim.6' });
  assert.equal(tmrwSlot.nextState.state, 'AWAITING_CONFIRMATION');
  const tmrwConfirm = await bot.send('yes', { inboundMessageId: 'wamid.lim.7' });
  assert.equal(tmrwConfirm.nextState.state, 'BOOKED');
  assert.equal(
    svc.tables.appointments.filter((a) => a.patient_id === r2.nextState.patient_id && a.appointment_date === '2026-12-18').length,
    1,
  );

  // 4) Cancelling Today's existing booking frees today so the patient can book a new today slot if needed
  for (const a of svc.tables.appointments) {
    if (a.patient_id === r2.nextState.patient_id && a.appointment_date === '2026-12-17') {
      a.status = 'CANCELLED';
    }
  }
  const rebookToday = await bot.send('Book today 4:00 PM', { inboundMessageId: 'wamid.lim.8' });
  assert.equal(rebookToday.nextState.state, 'AWAITING_CONFIRMATION');
  assert.equal(rebookToday.nextState.selected_slot, '16:00:00');
});
