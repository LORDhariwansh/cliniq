export type PrescriptionLanguage = 'en' | 'hi' | 'mr';

export const PRESCRIPTION_LANGUAGE_LABELS: Record<PrescriptionLanguage, string> = {
  en: 'English',
  hi: 'English + हिंदी (Hindi)',
  mr: 'English + मराठी (Marathi)',
};

export interface RxUiLabels {
  rxTitle: string;
  dateLabel: string;
  patientLabel: string;
  patientIdLabel: string;
  ageGenderLabel: string;
  diagnosisHeading: string;
  colIndex: string;
  colMedicine: string;
  colFrequency: string;
  colDuration: string;
  colInstructions: string;
  investigationsHeading: string;
  adviceHeading: string;
  precautionTitle: string;
  precautionLines: string[];
  followUpHeading: string;
  noFollowUp: string;
  daysWord: string;
  scheduledOn: string;
  afterWord: string;
  signedLabel: string;
  draftLabel: string;
}

export const RX_UI_LABELS: Record<PrescriptionLanguage, RxUiLabels> = {
  en: {
    rxTitle: 'PRESCRIPTION',
    dateLabel: 'Date',
    patientLabel: 'Patient',
    patientIdLabel: 'Patient ID',
    ageGenderLabel: 'Age/Gender',
    diagnosisHeading: 'Provisional / Confirmed Diagnosis:',
    colIndex: '#',
    colMedicine: 'Medication & Strength',
    colFrequency: 'Frequency / Timing',
    colDuration: 'Duration',
    colInstructions: 'Instructions',
    investigationsHeading: 'Investigations Advised:',
    adviceHeading: 'Clinical Advice & Care Plan:',
    precautionTitle: 'PRECAUTION:',
    precautionLines: [
      'Use medicines strictly as directed. Report immediately if rash, swelling, or severe irritation occurs.',
    ],
    followUpHeading: 'Recommended Review Follow-Up:',
    noFollowUp: 'No follow-up required',
    daysWord: 'days',
    scheduledOn: 'Scheduled on',
    afterWord: 'After',
    signedLabel: 'Digitally Signed',
    draftLabel: 'Draft — Unsigned',
  },
  hi: {
    rxTitle: 'चिकित्सा पर्ची (PRESCRIPTION)',
    dateLabel: 'दिनांक',
    patientLabel: 'रोगी',
    patientIdLabel: 'रोगी आईडी',
    ageGenderLabel: 'आयु / लिंग',
    diagnosisHeading: 'रोग निदान (Diagnosis):',
    colIndex: 'क्र.',
    colMedicine: 'दवाई एवं मात्रा (Medication)',
    colFrequency: 'खुराक / समय (Frequency)',
    colDuration: 'अवधि (Duration)',
    colInstructions: 'निर्देश (Instructions)',
    investigationsHeading: 'प्रस्तावित जांच (Investigations):',
    adviceHeading: 'चिकित्सकीय सलाह (Clinical Advice):',
    precautionTitle: 'सावधानी / PRECAUTION:',
    precautionLines: [
      'कृपया केवल निर्धारित दवाइयों का ही उपयोग करें और रोज़ सुबह सनस्क्रीन लगाएँ। जलन होने पर डॉक्टर से संपर्क करें।',
      'Use topical creams gently as directed. Discontinue and contact clinic if severe irritation occurs.',
    ],
    followUpHeading: 'अगली जांच (Follow-Up):',
    noFollowUp: 'आवश्यकता नहीं (No follow-up required)',
    daysWord: 'दिन',
    scheduledOn: 'निर्धारित दिनांक',
    afterWord: 'बाद',
    signedLabel: 'डिजिटल हस्ताक्षरित (Signed)',
    draftLabel: 'ड्राफ्ट — अहस्ताक्षरित',
  },
  mr: {
    rxTitle: 'वैद्यकीय प्रिस्क्रिप्शन (PRESCRIPTION)',
    dateLabel: 'दिनांक',
    patientLabel: 'रुग्ण',
    patientIdLabel: 'रुग्ण आयडी',
    ageGenderLabel: 'वय / लिंग',
    diagnosisHeading: 'निदान (Diagnosis):',
    colIndex: 'क्र.',
    colMedicine: 'औषध व प्रमाण (Medication)',
    colFrequency: 'वारंवारता / वेळ (Frequency)',
    colDuration: 'कालावधी (Duration)',
    colInstructions: 'सूचना (Instructions)',
    investigationsHeading: 'सुचवलेल्या तपासण्या (Investigations):',
    adviceHeading: 'वैद्यकीय सल्ला (Clinical Advice):',
    precautionTitle: 'सावधानता / PRECAUTION:',
    precautionLines: [
      'कृपया औषधे डॉक्टरांच्या सल्ल्यानुसारच वापरा आणि रोज सकाळी सनस्क्रीन लावा. तीव्र जळजळ झाल्यास त्वरित संपर्क साधा.',
      'Use prescribed medicines strictly as directed. Stop and contact clinic if allergic reaction occurs.',
    ],
    followUpHeading: 'पुढील तपासणी (Follow-Up):',
    noFollowUp: 'आवश्यकता नाही (No follow-up required)',
    daysWord: 'दिवस',
    scheduledOn: 'नियोजित दिनांक',
    afterWord: 'नंतर',
    signedLabel: 'डिजिटल स्वाक्षरी (Signed)',
    draftLabel: 'मसुदा — स्वाक्षरी नाही',
  },
};

const TERM_TRANSLATIONS: Array<{ match: RegExp; hi: string; mr: string }> = [
  { match: /^once daily\s*\(night\)$/i, hi: 'दिन में 1 बार (रात को)', mr: 'दिवसातून 1 वेळ (रात्री)' },
  { match: /^once daily\s*\(morning\)$/i, hi: 'दिन में 1 बार (सुबह)', mr: 'दिवसातून 1 वेळ (सकाळी)' },
  { match: /^once daily\s*\(bedtime\)$/i, hi: 'दिन में 1 बार (सोते समय)', mr: 'दिवसातून 1 वेळ (झोपताना)' },
  { match: /^once daily\s*after meals$/i, hi: 'दिन में 1 बार (खाने के बाद)', mr: 'दिवसातून 1 वेळ (जेवणानंतर)' },
  { match: /^once daily$/i, hi: 'दिन में 1 बार', mr: 'दिवसातून 1 वेळ' },
  { match: /^twice daily\s*\(morning\s*&\s*night\)$/i, hi: 'दिन में 2 बार (सुबह-शाम)', mr: 'दिवसातून 2 वेळा (सकाळ-रात्री)' },
  { match: /^twice daily$/i, hi: 'दिन में 2 बार', mr: 'दिवसातून 2 वेळा' },
  { match: /^bd after meals$/i, hi: 'दिन में 2 बार (खाने के बाद)', mr: 'दिवसातून 2 वेळा (जेवणानंतर)' },
  { match: /^thrice daily$/i, hi: 'दिन में 3 बार', mr: 'दिवसातून 3 वेळा' },
  { match: /^every 3 hours$/i, hi: 'हर 3 घंटे में', mr: 'दर 3 तासांनी' },
  { match: /^bedtime$/i, hi: 'सोते समय', mr: 'झोपताना' },
  { match: /^after meals$/i, hi: 'खाने के बाद', mr: 'जेवणानंतर' },
  { match: /^before meals$/i, hi: 'खाने से पहले', mr: 'जेवणापूर्वी' },
  { match: /^after cleansing$/i, hi: 'चेहरा साफ करने के बाद', mr: 'चेहरा धुतल्यानंतर' },
  { match: /^after food\s*\/\s*cleansing$/i, hi: 'भोजन / सफाई के बाद', mr: 'जेवण / स्वच्छतेनंतर' },
  { match: /^morning$/i, hi: 'सुबह', mr: 'सकाळी' },
  { match: /^morning\s*&\s*night$/i, hi: 'सुबह व रात', mr: 'सकाळी व रात्री' },
  { match: /^night$/i, hi: 'रात को', mr: 'रात्री' },
  { match: /^as directed$/i, hi: 'डॉक्टर के निर्देशानुसार', mr: 'डॉक्टरांच्या सूचनेनुसार' },
  { match: /^apply thin layer at bedtime$/i, hi: 'रात को सोते समय प्रभावित हिस्से पर पतली परत लगाएं', mr: 'रात्री झोपताना प्रभावित भागावर पातळ थर लावा' },
  { match: /^apply thinly on inflamed areas only$/i, hi: 'केवल सूजन/प्रभावित त्वचा पर पतली परत लगाएं', mr: 'केवळ प्रभावित भागावर पातळ थर लावा' },
  { match: /^apply thinly over hyperpigmented spots$/i, hi: 'दाग-धब्बों पर हल्के हाथ से पतली परत लगाएं', mr: 'डाग असलेल्या भागावर पातळ थर लावा' },
  { match: /^apply 20 mins before sun exposure$/i, hi: 'धूप में निकलने से 20 मिनट पहले लगाएं', mr: 'उन्हात जाण्यापूर्वी 20 मिनिटे आधी लावा' },
  { match: /^apply 1ml to dry scalp gently$/i, hi: 'सूखे सिर पर 1 मिली हल्के हाथ से लगाएं', mr: 'कोरड्या डोक्यावर 1 मिली हळुवार लावा' },
  { match: /^apply 2 cm beyond active margin$/i, hi: 'संक्रमण के किनारों से 2 सेमी बाहर तक लगाएं', mr: 'संक्रमणाच्या कडेपासून 2 सेमी बाहेरपर्यंत लावा' },
  { match: /^take with full glass of water$/i, hi: 'पूरे गिलास पानी के साथ लें', mr: 'एक पूर्ण ग्लास पाण्यासोबत घ्या' },
  { match: /^take after breakfast$/i, hi: 'नाश्ते के बाद लें', mr: 'नाश्त्यानंतर घ्या' },
  { match: /^take at bedtime for pruritus$/i, hi: 'खुजली से राहत के लिए रात को सोते समय लें', mr: 'खाज कमी करण्यासाठी रात्री झोपताना घ्या' },
  { match: /^take immediately after heavy meals$/i, hi: 'भोजन के तुरंत बाद लें', mr: 'जेवणानंतर लगेच घ्या' },
  { match: /^apply generously 20 mins before sun exposure$/i, hi: 'धूप से 20 मिनट पहले पर्याप्त मात्रा में लगाएं', mr: 'उन्हात जाण्यापूर्वी 20 मिनिटे आधी पुरेशा प्रमाणात लावा' },
  { match: /^apply thinly on affected area$/i, hi: 'प्रभावित हिस्से पर पतली परत लगाएं', mr: 'प्रभावित भागावर पातळ थर लावा' },
];

export function translateClinicalPhrase(raw: string | undefined | null, language: PrescriptionLanguage): string {
  const val = String(raw || '').trim();
  if (!val || language === 'en') return val;

  // Translate exact duration patterns like "14 Days", "30 days", "10 Days", "Ongoing"
  const durMatch = val.match(/^(\d+)\s*days?$/i);
  if (durMatch) {
    return `${durMatch[1]} ${language === 'hi' ? 'दिन' : 'दिवस'}`;
  }
  if (/^ongoing$/i.test(val)) {
    return language === 'hi' ? 'जारी रखें (Ongoing)' : 'सुरू ठेवा (Ongoing)';
  }

  for (const rule of TERM_TRANSLATIONS) {
    if (rule.match.test(val)) {
      return language === 'hi' ? `${val} — ${rule.hi}` : `${val} — ${rule.mr}`;
    }
  }
  return val;
}

export function normalizeRxLanguage(raw: string | undefined | null): PrescriptionLanguage {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'hi' || v.includes('hindi') || v.includes('हिंदी')) return 'hi';
  if (v === 'mr' || v.includes('marathi') || v.includes('मराठी')) return 'mr';
  return 'en';
}

export interface AllergyRecordInput {
  id?: string;
  allergen: string;
  allergy_type?: string;
  severity?: string;
  reaction?: string;
  status?: string;
}

export interface AllergyConflictWarning {
  medicineName: string;
  matchedAllergen: string;
  severity: string;
  reaction?: string;
  reason: string;
}

const CROSS_REACTIVE_GROUPS: Array<{ triggerTokens: string[]; drugTokens: string[]; reason: string }> = [
  {
    triggerTokens: ['penicillin', 'amoxicillin', 'ampicillin', 'beta-lactam', 'augmentin'],
    drugTokens: ['amoxicillin', 'ampicillin', 'penicillin', 'clavulanate', 'piperacillin', 'cloxacillin'],
    reason: 'Beta-lactam / Penicillin cross-reactivity alert',
  },
  {
    triggerTokens: ['sulfa', 'sulfonamide', 'sulfamethoxazole', 'cotrimoxazole', 'bactrim'],
    drugTokens: ['sulfa', 'sulfamethoxazole', 'trimethoprim', 'dapsone', 'sulfacetamide'],
    reason: 'Sulfonamide cross-reactivity alert',
  },
  {
    triggerTokens: ['nsaid', 'ibuprofen', 'diclofenac', 'aspirin', 'naproxen', 'aceclofenac', 'painkiller'],
    drugTokens: ['ibuprofen', 'diclofenac', 'aspirin', 'naproxen', 'aceclofenac', 'ketorolac', 'etoricoxib'],
    reason: 'NSAID sensitivity alert',
  },
  {
    triggerTokens: ['tetracycline', 'doxycycline', 'minocycline'],
    drugTokens: ['doxycycline', 'minocycline', 'tetracycline', 'lymecycline'],
    reason: 'Tetracycline class allergy match',
  },
  {
    triggerTokens: ['retinoid', 'adapalene', 'tretinoin', 'isotretinoin', 'retinol'],
    drugTokens: ['adapalene', 'tretinoin', 'isotretinoin', 'retinol', 'tazarotene'],
    reason: 'Retinoid sensitivity / irritation history',
  },
  {
    triggerTokens: ['steroid', 'corticosteroid', 'mometasone', 'betamethasone', 'hydrocortisone', 'clobetasol'],
    drugTokens: ['mometasone', 'betamethasone', 'hydrocortisone', 'clobetasol', 'fluticasone', 'prednisolone'],
    reason: 'Topical/systemic corticosteroid allergy match',
  },
  {
    triggerTokens: ['benzoyl', 'bpo'],
    drugTokens: ['benzoyl', 'epiduo'],
    reason: 'Benzoyl peroxide contact sensitivity',
  },
  {
    triggerTokens: ['paraben', 'fragrance', 'lanolin', 'salicylic'],
    drugTokens: ['salicylic', 'lotion', 'cream', 'cleanser'],
    reason: 'Contact sensitizer precaution (verify formulation excipient)',
  },
];

export function detectAllergyConflicts(
  medicines: Array<{ medicine_name?: string; name?: string; brand_name?: string }>,
  knownAllergiesText?: string | null,
  structuredAllergies: AllergyRecordInput[] = [],
): AllergyConflictWarning[] {
  const activeStructured = (structuredAllergies || []).filter(
    (a) => a.allergen && String(a.status || 'ACTIVE').toUpperCase() === 'ACTIVE',
  );

  const freeTextTokens = String(knownAllergiesText || '')
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length >= 3 &&
        !/^(none|nkda|nil|no known|none known|na|n\/a)/i.test(s),
    )
    .map((s) => s.replace(/\s*\([^)]*\)\s*$/, '').trim())
    .filter(Boolean);

  const allergenPool: AllergyRecordInput[] = [...activeStructured];
  for (const tok of freeTextTokens) {
    if (!allergenPool.some((a) => a.allergen.toLowerCase() === tok.toLowerCase())) {
      allergenPool.push({ allergen: tok, severity: 'MODERATE', status: 'ACTIVE' });
    }
  }

  if (allergenPool.length === 0) return [];

  const warnings: AllergyConflictWarning[] = [];
  const seenKeys = new Set<string>();

  for (const med of medicines || []) {
    const medLabel = String(med.medicine_name || med.name || '').trim();
    const medFull = `${medLabel} ${med.brand_name || ''}`.toLowerCase();
    if (!medLabel) continue;

    for (const alg of allergenPool) {
      const algLower = alg.allergen.toLowerCase().trim();
      const algWords = algLower.split(/\s+/).filter((w) => w.length >= 4);

      const directMatch =
        (algLower.length >= 3 && medFull.includes(algLower)) ||
        algWords.some((w) => medFull.includes(w));

      let crossGroupReason: string | null = null;
      if (!directMatch) {
        for (const grp of CROSS_REACTIVE_GROUPS) {
          const matchesAlg = grp.triggerTokens.some((t) => algLower.includes(t));
          const matchesMed = grp.drugTokens.some((d) => medFull.includes(d));
          if (matchesAlg && matchesMed) {
            crossGroupReason = grp.reason;
            break;
          }
        }
      }

      if (directMatch || crossGroupReason) {
        const key = `${medLabel.toLowerCase()}::${algLower}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        warnings.push({
          medicineName: medLabel,
          matchedAllergen: alg.allergen,
          severity: String(alg.severity || 'MODERATE').toUpperCase(),
          reaction: alg.reaction,
          reason:
            crossGroupReason ||
            `Direct ingredient/allergen match with recorded ${alg.allergen} allergy`,
        });
      }
    }
  }

  return warnings;
}
