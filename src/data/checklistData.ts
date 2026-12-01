import type {
  ChecklistSectionDef,
  InspectionReport,
  ItemResponse,
} from '../types/inspection';

export const FORM_DOCUMENTATION_NO = 'IQAF-005';
export const FORM_REVISION_NO = '0';
export const IQAF_BASIS_STATEMENT =
  'Basis: This store inspection checklist and report was prepared using IQAF-005 (Store Inspection Checklist, Rev. 0) as basis.';
export const REPORT_CONFIDENTIALITY_NOTICE =
  'Strictly confidential for authorized employees only. Unauthorized copying, sharing, or distribution is prohibited.';

export const HOW_TO_FILL_INSTRUCTION =
  'How to fill in: choose Yes, No, or N/A under "Complied?" for every item. For each No, write the deviation and the corrective action. Example: No | Nail polish seen on 2 servers | Servers told to remove it; recheck on next visit.';

export const CHECKLIST_SECTIONS: ChecklistSectionDef[] = [
  {
    code: 'A',
    title: 'Personal Hygiene',
    items: [
      {
        number: 1,
        sectionCode: 'A',
        text: 'Nails are short and trimmed, with no nail polish, false nails, or nail extensions.',
      },
      {
        number: 2,
        sectionCode: 'A',
        text: 'Clean uniform is worn and is used only within the store premises.',
      },
      {
        number: 3,
        sectionCode: 'A',
        text: 'Head cap and hair net are worn throughout service.',
      },
      {
        number: 4,
        sectionCode: 'A',
        text: 'Servers and receptionists with long hair keep it restrained in a neat, tight bun.',
      },
      {
        number: 5,
        sectionCode: 'A',
        text: 'No strong scented perfume or lotion being used.',
      },
      {
        number: 6,
        sectionCode: 'A',
        text: 'Aprons are stored in the designated area before break time.',
      },
      {
        number: 7,
        sectionCode: 'A',
        text: 'No piercings, earrings, rings, watches, or bracelets are worn. Exceptions: plain-band wedding ring (all staff) and watch (receptionist only).',
      },
      {
        number: 8,
        sectionCode: 'A',
        text: 'Personal effects (e.g., e-cigarettes, nail clippers, money, coins) are stored in designated lockers.',
      },
      {
        number: 9,
        sectionCode: 'A',
        text: 'Lockers are clean, secured, and free of rotting food.',
      },
      {
        number: 10,
        sectionCode: 'A',
        text: 'Servers and BOH staff wear no heavy, cakey, or glittered make-up, and no false eyelashes or eyelash extensions.',
      },
    ],
  },
  {
    code: 'B',
    title: 'Handwashing Compliance',
    items: [
      {
        number: 11,
        sectionCode: 'B',
        text: 'Handwashing stations are equipped with hands-free soap dispensers.',
      },
      {
        number: 12,
        sectionCode: 'B',
        text: 'Handwashing stations are accessible and stocked with soap, running water, and single-use paper towels.',
      },
      {
        number: 13,
        sectionCode: 'B',
        text: 'Employees followed the 6-step handwashing method',
      },
      {
        number: 14,
        sectionCode: 'B',
        text: 'Employees wash their hands before preparation and service, after returning from the comfort room or break, and after touching unsanitized surfaces.',
      },
    ],
  },
  {
    code: 'C',
    title: 'Illness Reporting',
    items: [
      {
        number: 15,
        sectionCode: 'C',
        text: 'No staff showing signs of respiratory or gastrointestinal illness are on the floor.',
      },
    ],
  },
  {
    code: 'D',
    title: 'Comfort Rooms',
    items: [
      {
        number: 16,
        sectionCode: 'D',
        text: 'Restrooms are clean.',
      },
      {
        number: 17,
        sectionCode: 'D',
        text: 'Restrooms are stocked with liquid soap, sanitizer, and single-use paper towels.',
      },
    ],
  },
  {
    code: 'E',
    title: 'Equipment and Utensils',
    items: [
      {
        number: 18,
        sectionCode: 'E',
        text: 'Daily cleaning and sanitation record is available and up to date.',
      },
      {
        number: 19,
        sectionCode: 'E',
        text: 'Utensils and equipment are observed to be clean and sanitized before use.',
      },
      {
        number: 20,
        sectionCode: 'E',
        text: 'Metal utensils and equipment are corrosion-resistant (no rust).',
      },
      {
        number: 21,
        sectionCode: 'E',
        text: 'Utensils are free from cracks, chipped edges, and discoloration.',
      },
      {
        number: 22,
        sectionCode: 'E',
        text: 'Operational equipment has undergone preventive maintenance at the required frequency.',
      },
      {
        number: 23,
        sectionCode: 'E',
        text: 'Equipment is calibrated before use, and the calibration schedule is followed.',
      },
      {
        number: 24,
        sectionCode: 'E',
        text: 'Food items have a complete label and cover.',
      },
    ],
  },
  {
    code: 'F',
    title: 'Thawing and Cold Chain Management',
    items: [
      {
        number: 25,
        sectionCode: 'F',
        text: 'Cold storage units meet the standard temperature requirements.',
      },
      {
        number: 26,
        sectionCode: 'F',
        text: 'Frozen raw materials are thawed only in the refrigerator or under cold running water; no room-temperature thawing.',
      },
    ],
  },
  {
    code: 'G',
    title: 'Chemicals and Chemical Storage',
    items: [
      {
        number: 27,
        sectionCode: 'G',
        text: 'Chemicals are stored below and away from food and food-contact surfaces.',
      },
      {
        number: 28,
        sectionCode: 'G',
        text: 'Liquid chemicals are stored on lower shelves or in spill trays.',
      },
      {
        number: 29,
        sectionCode: 'G',
        text: "Spray bottles of diluted chemicals are labeled with the chemical's common name and dilution strength.",
      },
      {
        number: 30,
        sectionCode: 'G',
        text: 'Diluted chemicals meet the standard dilution strength.',
      },
      {
        number: 31,
        sectionCode: 'G',
        text: 'A master folder of Safety Data Sheets (SDS) for every chemical on-site is accessible.',
      },
    ],
  },
  {
    code: 'H',
    title: 'Structural and Internal Layout (Facility)',
    items: [
      {
        number: 32,
        sectionCode: 'H',
        text: 'Raw and cooked products are physically separated.',
      },
      {
        number: 33,
        sectionCode: 'H',
        text: 'No standing water or slippery floors.',
      },
      {
        number: 34,
        sectionCode: 'H',
        text: 'Store front and outer walls are maintained, with no graffiti, dirt, debris, or other foreign material.',
      },
    ],
  },
  {
    code: 'I',
    title: 'Drain and Drainage Cover',
    items: [
      {
        number: 35,
        sectionCode: 'I',
        text: 'Wet areas (kitchen) have drains with traps and covers.',
      },
      {
        number: 36,
        sectionCode: 'I',
        text: 'Drains are free-flowing and fitted with traps and grates that block pests and sewer debris.',
      },
    ],
  },
  {
    code: 'J',
    title: 'Pest and Animal Control',
    items: [
      {
        number: 37,
        sectionCode: 'J',
        text: 'No pests or signs of pests (droppings, gnaw marks) in the kitchen and storage areas.',
      },
    ],
  },
  {
    code: 'K',
    title: 'Waste Management',
    items: [
      {
        number: 38,
        sectionCode: 'K',
        text: 'Waste storage area is physically separated from dining, production, and food-storage zones.',
      },
      {
        number: 39,
        sectionCode: 'K',
        text: 'All disposed items have labels and are placed in an isolated area.',
      },
    ],
  },
  {
    code: 'L',
    title: 'Storage and Transport',
    items: [
      {
        number: 40,
        sectionCode: 'L',
        text: 'FEFO and FIFO are implemented in both stores and warehouse.',
      },
    ],
  },
  {
    code: 'M',
    title: 'Documents and Records',
    items: [
      {
        number: 41,
        sectionCode: 'M',
        text: 'Temperature logs are recorded, updated, and accurate.',
      },
      {
        number: 42,
        sectionCode: 'M',
        text: 'Pest control reports are recorded, updated, and accurate.',
      },
      {
        number: 43,
        sectionCode: 'M',
        text: 'Water testing records are updated.',
      },
      {
        number: 44,
        sectionCode: 'M',
        text: 'Equipment calibration is complete and accurate.',
      },
      {
        number: 45,
        sectionCode: 'M',
        text: 'PMS records are complete and updated.',
      },
      {
        number: 46,
        sectionCode: 'M',
        text: 'NMIS documents are updated and complete.',
      },
      {
        number: 47,
        sectionCode: 'M',
        text: 'Sanitary Permit is valid and updated.',
      },
      {
        number: 48,
        sectionCode: 'M',
        text: 'Business Permit is valid and updated.',
      },
    ],
  },
  {
    code: 'N',
    title: 'Customer Service and Compliance',
    items: [
      {
        number: 49,
        sectionCode: 'N',
        text: 'Employees have received training in food safety, hygiene, and grievance handling.',
      },
      {
        number: 50,
        sectionCode: 'N',
        text: 'Emergency contacts and response procedures are clearly posted.',
      },
    ],
  },
];

export const ALL_CHECKLIST_ITEMS = CHECKLIST_SECTIONS.flatMap((s) => s.items);
export const TOTAL_ITEMS_COUNT = ALL_CHECKLIST_ITEMS.length;
export const TOTAL_SECTIONS_COUNT = CHECKLIST_SECTIONS.length;
export const SECTION_RANGE_LABEL = `${CHECKLIST_SECTIONS[0]?.code ?? 'A'}–${CHECKLIST_SECTIONS[CHECKLIST_SECTIONS.length - 1]?.code ?? 'A'}`;

export function createEmptyResponse(): ItemResponse {
  return {
    complied: '',
    deviation: '',
    correctiveAction: '',
    photos: [],
  };
}

export function getTodayDateString(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getCurrentTimeString(): string {
  const now = new Date();
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

export const STORE_BRANCHES: readonly string[] = [
  'BANAWE',
  'BF HOMES',
  'NU MOA',
  'HOLY SPIRIT',
  'HEMADY',
  'PASEO CENTER',
  'FAME MALL',
  'SM EAST ORTIGAS',
  'SM MARILAO',
  'SM MARIKINA',
  'SM FAIRVIEW',
  'STA ROSA',
  'SMDC TAGAYTAY',
  'SM SUCAT',
  'GIL FERNANDO',
  'ORTIGAS CENTER',
  'EASTWOOD CITY',
  'SM CLARK',
];

export const FACILITY_BRANCHES: readonly string[] = [
  'HEAD OFFICE',
  'COMMISSARY',
];

export const ALL_PRESET_BRANCHES: readonly string[] = [
  ...STORE_BRANCHES,
  ...FACILITY_BRANCHES,
];

export const CUSTOM_BRANCH_OPTION = '__CUSTOM__';

export function createBlankInspection(): InspectionReport {
  const today = getTodayDateString();
  const responses: Record<number, ItemResponse> = {};
  for (const item of ALL_CHECKLIST_ITEMS) {
    responses[item.number] = createEmptyResponse();
  }

  return {
    id: `insp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    updatedAt: new Date().toISOString(),
    meta: {
      documentationNo: FORM_DOCUMENTATION_NO,
      revisionNo: FORM_REVISION_NO,
      dateOfInspection: today,
      storeLocation: '',
      reportSequence: 1,
      timeOfInspection: getCurrentTimeString(),
      timeOfInspectionEnded: '',
      inspectedBy: '',
    },
    responses,
    signOffs: {
      performedBy: { printedName: '', date: today, signatureDataUrl: null },
      acknowledgedBy: { printedName: '', date: today, signatureDataUrl: null },
      notedBy: { printedName: '', date: today, signatureDataUrl: null },
      reviewedBy: { printedName: '', date: today, signatureDataUrl: null },
      approvedBy: { printedName: '', date: today, signatureDataUrl: null },
    },
  };
}

export function createSampleInspection(): InspectionReport {
  const today = getTodayDateString();
  const base = createBlankInspection();
  base.meta = {
    documentationNo: FORM_DOCUMENTATION_NO,
    revisionNo: FORM_REVISION_NO,
    dateOfInspection: today,
    storeLocation: 'BANAWE',
    reportSequence: 1,
    timeOfInspection: '10:15',
    timeOfInspectionEnded: '11:30',
    inspectedBy: 'Maria Elena Santos, QA Officer',
  };

  for (const item of ALL_CHECKLIST_ITEMS) {
    base.responses[item.number] = {
      complied: 'Yes',
      deviation: '',
      correctiveAction: '',
      photos: [],
    };
  }

  // 18 failed ('No') items + 34 'Yes' items = 34/52 applicable = 65% compliance (Failed)
  base.responses[1] = {
    complied: 'No',
    deviation: 'Nail polish seen on 2 dining servers during pre-opening check.',
    correctiveAction:
      'Servers instructed to remove nail polish immediately; shift supervisor to recheck before every shift.',
    photos: [],
  };
  base.responses[3] = {
    complied: 'No',
    deviation: 'One kitchen prep staff observed with hair net pulled back exposing hairline over prep station.',
    correctiveAction:
      'Staff corrected hair net and cap immediately; re-briefed BOH team on full hair restraint compliance.',
    photos: [],
  };
  base.responses[7] = {
    complied: 'No',
    deviation: 'Line cook wearing a wristwatch and beaded bracelet while slicing meat.',
    correctiveAction:
      'Jewelry removed and stored in locker immediately; written coaching logged by shift manager.',
    photos: [],
  };
  base.responses[9] = {
    complied: 'No',
    deviation: 'Unsealed leftover meal box and clutter found inside two staff lockers.',
    correctiveAction:
      'Lockers emptied, cleaned, and sanitized; store manager scheduled weekly Friday locker audits.',
    photos: [],
  };
  base.responses[12] = {
    complied: 'No',
    deviation: 'Dishwashing-area handwashing station out of single-use paper towels during pre-lunch inspection.',
    correctiveAction:
      'Refilled paper towel dispenser immediately and assigned 2-hour station restock checks.',
    photos: [],
  };
  base.responses[13] = {
    complied: 'No',
    deviation: 'Two BOH staff rinsed hands with water only (< 10 seconds) instead of following the 6-step handwashing method.',
    correctiveAction:
      'Conducted on-the-spot 6-step handwashing demonstration and posted laminated step chart at sink.',
    photos: [],
  };
  base.responses[17] = {
    complied: 'No',
    deviation: 'Customer restroom hand sanitizer dispenser empty and paper towel roll nearly depleted.',
    correctiveAction:
      'Refilled sanitizer and paper towels immediately; updated hourly restroom monitoring checklist.',
    photos: [],
  };
  base.responses[18] = {
    complied: 'No',
    deviation: 'Daily cleaning and sanitation log had no entries recorded for the past 2 days.',
    correctiveAction:
      'Shift supervisor updated current-day log and implemented end-of-shift manager sign-off.',
    photos: [],
  };
  base.responses[21] = {
    complied: 'No',
    deviation: 'Three cracked plastic condiment containers and two chipped ceramic broth bowls found on active line.',
    correctiveAction:
      'Condemned and removed all damaged wares from service immediately; replacement stock requisitioned.',
    photos: [],
  };
  base.responses[23] = {
    complied: 'No',
    deviation: 'Probe thermometer calibration log overdue by 3 weeks; ice-point calibration not performed before shift.',
    correctiveAction:
      'Performed ice-point calibration (verified at 0.0°C) and set weekly Monday calibration reminder.',
    photos: [],
  };
  base.responses[25] = {
    complied: 'No',
    deviation:
      'Chest freezer #1 recorded at -11.4°C (above required -18°C to -23°C range) and vertical chiller #2 at 7.2°C (above 0°C–5°C range).',
    correctiveAction:
      'Transferred frozen meats to freezer #2 (-20.2°C), adjusted chiller #2 thermostat (re-verified at 4.1°C), and logged maintenance tickets #MT-407 and #MT-408.',
    photos: [],
  };
  base.responses[26] = {
    complied: 'No',
    deviation: 'Two trays of frozen beef rolls found thawing on stainless prep counter at ambient room temperature.',
    correctiveAction:
      'Moved trays into chiller immediately after core temp check (3.8°C); re-trained kitchen crew on approved thawing methods.',
    photos: [],
  };
  base.responses[29] = {
    complied: 'No',
    deviation: 'Two sanitizer spray bottles at dishwashing bay had faded/missing dilution labels.',
    correctiveAction:
      'Replaced bottle labels with waterproof prints indicating chemical name and 200 ppm dilution strength.',
    photos: [],
  };
  base.responses[31] = {
    complied: 'No',
    deviation: 'Master SDS folder missing Safety Data Sheets for newly delivered heavy-duty degreaser and descaler.',
    correctiveAction:
      'Requested updated SDS copies from supplier and filed printed sheets in the kitchen master folder within 24 hours.',
    photos: [],
  };
  base.responses[33] = {
    complied: 'No',
    deviation: 'Standing soapy water pooled near dishwashing sink creating a slip hazard.',
    correctiveAction:
      'Squeegeed and mopped floor dry immediately; inspected dish sink hose clamp for slow leak.',
    photos: [],
  };
  base.responses[40] = {
    complied: 'No',
    deviation: 'Newly delivered hotpot broth bases placed in front of older stock with earlier expiry dates (FEFO not followed).',
    correctiveAction:
      'Re-organized dry shelves by expiry date with date-dots visible and re-briefed receiving staff on FEFO.',
    photos: [],
  };
  base.responses[41] = {
    complied: 'No',
    deviation: 'Chiller and receiving temperature logs not accomplished for the last 3 shifts.',
    correctiveAction:
      'Store manager resumed shift-by-shift log verification and will submit 7-day compliance logs to QA.',
    photos: [],
  };

  base.signOffs = {
    performedBy: {
      printedName: 'Maria Elena Santos',
      date: today,
      signatureDataUrl: null,
    },
    acknowledgedBy: {
      printedName: 'Carlo Mendoza',
      date: today,
      signatureDataUrl: null,
    },
    notedBy: {
      printedName: 'Ramon Villanueva',
      date: today,
      signatureDataUrl: null,
    },
    reviewedBy: {
      printedName: 'Clarisse D. Reyes',
      date: today,
      signatureDataUrl: null,
    },
    approvedBy: {
      printedName: 'Engr. Miguel Tolentino',
      date: today,
      signatureDataUrl: null,
    },
  };

  return base;
}

export function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const date = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(date.getTime())) return dateStr;
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

export function formatDisplayTime(timeStr: string): string {
  if (!timeStr) return '';
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return timeStr;
  const suffix = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function formatInspectionTimeRange(
  startTime?: string,
  endTime?: string
): string {
  const start = startTime ? formatDisplayTime(startTime) : '';
  const end = endTime ? formatDisplayTime(endTime) : '';
  if (start && end) return `${start} – ${end}`;
  if (start) return start;
  if (end) return `Ended ${end}`;
  return '';
}

export function normalizeBranchName(storeLocation: string): string {
  return (storeLocation || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

export function isPresetBranch(storeLocation: string): boolean {
  const normalized = normalizeBranchName(storeLocation);
  return ALL_PRESET_BRANCHES.includes(normalized);
}

export function getInspectionShortYear(dateOfInspection: string): string {
  const trimmed = (dateOfInspection || '').trim();
  const yearMatch = trimmed.match(/^(\d{4})/);
  if (yearMatch) {
    return yearMatch[1].slice(-2);
  }
  return getTodayDateString().slice(2, 4);
}

export function normalizeReportSequence(seq?: number | null): number {
  if (typeof seq !== 'number' || !Number.isFinite(seq) || seq < 1) {
    return 1;
  }
  return Math.min(99999, Math.floor(seq));
}

export interface ReportSequenceRecord {
  id: string;
  storeLocation: string;
  dateOfInspection: string;
  reportSequence?: number | null;
  createdAt?: string;
  updatedAt?: string;
}

/**
 * Resolves a deterministic per-branch, per-year sequence number map for every report ID.
 * - Reports with a persisted positive `reportSequence` retain their assigned number.
 * - Legacy reports without `reportSequence` are assigned sequential numbers per (branch, YY)
 *   ordered chronologically, skipping any already-claimed numbers.
 */
export function resolveReportSequenceMap(
  records: ReportSequenceRecord[]
): Map<string, number> {
  const uniqueById = new Map<string, ReportSequenceRecord>();
  for (const rec of records) {
    if (!rec.id) continue;
    const prev = uniqueById.get(rec.id);
    if (!prev || (!prev.reportSequence && rec.reportSequence)) {
      uniqueById.set(rec.id, rec);
    }
  }

  const groups = new Map<string, ReportSequenceRecord[]>();
  for (const rec of uniqueById.values()) {
    const branch = normalizeBranchName(rec.storeLocation);
    const yy = getInspectionShortYear(rec.dateOfInspection);
    const key = `${branch}||${yy}`;
    const list = groups.get(key);
    if (list) list.push(rec);
    else groups.set(key, [rec]);
  }

  const result = new Map<string, number>();

  for (const group of groups.values()) {
    const used = new Set<number>();
    const unnumbered: ReportSequenceRecord[] = [];

    for (const rec of group) {
      if (
        typeof rec.reportSequence === 'number' &&
        Number.isFinite(rec.reportSequence) &&
        rec.reportSequence >= 1
      ) {
        const seq = Math.min(99999, Math.floor(rec.reportSequence));
        result.set(rec.id, seq);
        used.add(seq);
      } else {
        unnumbered.push(rec);
      }
    }

    unnumbered.sort((a, b) => {
      const dateCmp = (a.dateOfInspection || '').localeCompare(
        b.dateOfInspection || ''
      );
      if (dateCmp !== 0) return dateCmp;
      const timeCmp = (a.createdAt || a.updatedAt || '').localeCompare(
        b.createdAt || b.updatedAt || ''
      );
      if (timeCmp !== 0) return timeCmp;
      return a.id.localeCompare(b.id);
    });

    let cursor = 1;
    for (const rec of unnumbered) {
      while (used.has(cursor)) {
        cursor++;
      }
      result.set(rec.id, cursor);
      used.add(cursor);
      cursor++;
    }
  }

  return result;
}

/**
 * Computes the next available per-branch, per-year report sequence number based on all
 * existing reports in the dataset (excluding `excludeReportId`).
 */
export function computeNextBranchReportSequence(
  storeLocation: string,
  dateOfInspection: string,
  existingRecords: ReportSequenceRecord[],
  excludeReportId?: string
): number {
  const targetBranch = normalizeBranchName(storeLocation);
  if (!targetBranch) return 1;
  const targetYear = getInspectionShortYear(dateOfInspection);

  const matching = existingRecords.filter(
    (rec) =>
      rec.id !== excludeReportId &&
      normalizeBranchName(rec.storeLocation) === targetBranch &&
      getInspectionShortYear(rec.dateOfInspection) === targetYear
  );

  if (matching.length === 0) return 1;

  const resolvedMap = resolveReportSequenceMap(matching);
  let maxSeq = 0;
  for (const seq of resolvedMap.values()) {
    if (seq > maxSeq) maxSeq = seq;
  }
  return Math.min(99999, maxSeq + 1);
}

export function formatReportNo(
  storeLocation: string,
  dateOfInspection: string,
  reportSequence?: number | null
): string {
  const branch = normalizeBranchName(storeLocation) || 'BRANCH NAME';
  const yy = getInspectionShortYear(dateOfInspection);
  const seqStr = String(normalizeReportSequence(reportSequence)).padStart(3, '0');
  return `INSPLND-${branch}-${yy}-${seqStr}`;
}
