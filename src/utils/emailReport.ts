import {
  ALL_CHECKLIST_ITEMS,
  CHECKLIST_SECTIONS,
  IQAF_BASIS_STATEMENT,
  REPORT_CC_LINE,
  REPORT_CONFIDENTIALITY_NOTICE,
  REPORT_CREATED_BY_LINE,
  TOTAL_ITEMS_COUNT,
  createEmptyResponse,
  formatDisplayDate,
  formatInspectionTimeRange,
  formatReportNo,
} from '../data/checklistData';
import type { InspectionReport } from '../types/inspection';
import { getAuthBearerToken } from './accountAuth';

export interface EmailDeviationItem {
  itemNumber: number;
  sectionCode: string;
  sectionTitle: string;
  itemText: string;
  recordedDeviation: string;
  recordedCorrectiveAction: string;
  photoCount: number;
}

export interface ComputedEmailReportData {
  reportNo: string;
  storeLocation: string;
  dateFormatted: string;
  timeFormatted: string;
  inspectedBy: string;
  documentationNo: string;
  revisionNo: string;
  answered: number;
  unanswered: number;
  yes: number;
  no: number;
  na: number;
  applicable: number;
  totalPhotos: number;
  complianceRate: number | null;
  tenPointScore: number | null;
  deviations: EmailDeviationItem[];
}

export class GmailAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GmailAuthError';
  }
}

export function computeReportEmailData(
  report: InspectionReport
): ComputedEmailReportData {
  let answered = 0;
  let yes = 0;
  let no = 0;
  let na = 0;
  let totalPhotos = 0;

  for (const item of ALL_CHECKLIST_ITEMS) {
    const resp = report.responses[item.number] ?? createEmptyResponse();
    if (resp.complied === 'Yes') {
      yes++;
      answered++;
    } else if (resp.complied === 'No') {
      no++;
      answered++;
    } else if (resp.complied === 'N/A') {
      na++;
      answered++;
    }
    totalPhotos += resp.photos.length;
  }

  const deviations: EmailDeviationItem[] = ALL_CHECKLIST_ITEMS.filter(
    (item) => report.responses[item.number]?.complied === 'No'
  ).map((item) => {
    const resp = report.responses[item.number] ?? createEmptyResponse();
    const section = CHECKLIST_SECTIONS.find((s) => s.code === item.sectionCode);
    return {
      itemNumber: item.number,
      sectionCode: item.sectionCode,
      sectionTitle: section?.title ?? '',
      itemText: item.text,
      recordedDeviation: resp.deviation.trim(),
      recordedCorrectiveAction: resp.correctiveAction.trim(),
      photoCount: resp.photos.length,
    };
  });

  const applicable = yes + no;
  const complianceRate =
    applicable > 0 ? Math.round((yes / applicable) * 100) : null;
  const tenPointScore =
    complianceRate !== null ? Number((complianceRate / 10).toFixed(1)) : null;

  return {
    reportNo: formatReportNo(
      report.meta.storeLocation,
      report.meta.dateOfInspection,
      report.meta.reportSequence
    ),
    storeLocation: report.meta.storeLocation.trim() || 'Store Branch Not Set',
    dateFormatted:
      formatDisplayDate(report.meta.dateOfInspection) || 'Not specified',
    timeFormatted:
      formatInspectionTimeRange(
        report.meta.timeOfInspection,
        report.meta.timeOfInspectionEnded
      ) || 'Not specified',
    inspectedBy: report.meta.inspectedBy.trim() || 'Not specified',
    documentationNo: report.meta.documentationNo || 'IQAF-005',
    revisionNo: report.meta.revisionNo || '0',
    answered,
    unanswered: TOTAL_ITEMS_COUNT - answered,
    yes,
    no,
    na,
    applicable,
    totalPhotos,
    complianceRate,
    tenPointScore,
    deviations,
  };
}

const SIMPLE_EMAIL_REGEX =
  /^[^\s@<>(),;:"\\]+@[^\s@<>(),;:"\\]+\.[^\s@<>(),;:"\\]{2,}$/;

export function stripHeaderBreaks(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

export function parseAndValidateEmailList(raw: string): {
  valid: string[];
  invalid: string[];
} {
  const parts = raw
    .split(/[,;\n]+/)
    .map((entry) => stripHeaderBreaks(entry))
    .filter(Boolean);

  const valid: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();

  for (const part of parts) {
    const normalized = part.toLowerCase();
    if (!SIMPLE_EMAIL_REGEX.test(part)) {
      invalid.push(part);
      continue;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      valid.push(part);
    }
  }

  return { valid, invalid };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMultilineHtml(value: string): string {
  return escapeHtml(value).replace(/\r?\n/g, '<br />');
}

export interface EmailComposePayload {
  reportData: ComputedEmailReportData;
  senderNote: string;
}

export function buildDeviationsPlainText(
  deviations: EmailDeviationItem[]
): string {
  if (deviations.length === 0) {
    return 'No non-compliant items ("No") were recorded during this inspection.';
  }
  return deviations
    .map((dev) => {
      const lines = [
        `Item #${dev.itemNumber} [${dev.sectionCode}. ${dev.sectionTitle}]`,
        `Requirement: ${dev.itemText}`,
        `Recorded Findings: ${dev.recordedDeviation || 'Not specified'}`,
        `Recorded Corrective Action: ${dev.recordedCorrectiveAction || 'Not specified'}`,
      ];
      if (dev.photoCount > 0) {
        lines.push(`Attached Photo Proofs: ${dev.photoCount}`);
      }
      return lines.join('\r\n');
    })
    .join('\r\n\r\n');
}

export function buildEmailPlainText({
  reportData,
  senderNote,
}: EmailComposePayload): string {
  const lines: string[] = [];
  const scoreDisplay =
    reportData.complianceRate !== null
      ? `${reportData.complianceRate}% (${reportData.tenPointScore} / 10 pts)`
      : 'N/A';

  lines.push('STORE INSPECTION COMPLIANCE SUMMARY');
  lines.push(`Report No.: ${reportData.reportNo}  |  ${REPORT_CC_LINE}`);
  lines.push(
    `Basis: ${reportData.documentationNo} (Rev. ${reportData.revisionNo})`
  );
  lines.push('='.repeat(64));
  lines.push('');

  if (senderNote.trim()) {
    lines.push(senderNote.trim());
    lines.push('');
    lines.push('-'.repeat(64));
    lines.push('');
  }

  lines.push('INSPECTION SUMMARY');
  lines.push(`Store Location: ${reportData.storeLocation}`);
  lines.push(`Date of Inspection: ${reportData.dateFormatted}`);
  lines.push(`Time of Inspection: ${reportData.timeFormatted}`);
  lines.push(`Inspected By: ${reportData.inspectedBy}`);
  lines.push('');

  lines.push('OVERALL SCORE & SUMMARY');
  lines.push(`Compliance Score: ${scoreDisplay}`);
  lines.push(
    `10-Point Score: ${reportData.tenPointScore !== null ? `${reportData.tenPointScore} / 10` : 'N/A'}`
  );
  lines.push(
    `Items Checked: ${reportData.answered} / ${TOTAL_ITEMS_COUNT} (${reportData.unanswered} pending)`
  );
  lines.push(
    `Complied (Yes): ${reportData.yes} | Deviations (No): ${reportData.no} | N/A: ${reportData.na} | Photo Proofs: ${reportData.totalPhotos}`
  );
  lines.push('');

  lines.push(`RECORDED DEVIATIONS (${reportData.deviations.length})`);
  lines.push('-'.repeat(64));
  lines.push(buildDeviationsPlainText(reportData.deviations));
  lines.push('');
  lines.push('-'.repeat(64));
  lines.push(`Report No.: ${reportData.reportNo}`);
  lines.push(REPORT_CREATED_BY_LINE);
  lines.push(IQAF_BASIS_STATEMENT);
  lines.push(REPORT_CONFIDENTIALITY_NOTICE);

  return lines.join('\r\n');
}

export function buildMailtoHref({
  to,
  cc,
  subject,
  reportData,
  senderNote,
}: {
  to: string[];
  cc: string[];
  subject: string;
  reportData: ComputedEmailReportData;
  senderNote: string;
}): string {
  const plainText = buildEmailPlainText({ reportData, senderNote });
  const toPart = to.map((addr) => encodeURIComponent(stripHeaderBreaks(addr))).join(',');
  const params: string[] = [];
  if (cc.length > 0) {
    params.push(`cc=${encodeURIComponent(cc.map(stripHeaderBreaks).join(', '))}`);
  }
  const cleanSubj = stripHeaderBreaks(subject);
  if (cleanSubj) {
    params.push(`subject=${encodeURIComponent(cleanSubj)}`);
  }
  params.push(`body=${encodeURIComponent(plainText)}`);
  return `mailto:${toPart}?${params.join('&')}`;
}

export function buildEmailHtml({
  reportData,
  senderNote,
}: EmailComposePayload): string {
  const scoreColor =
    reportData.complianceRate === null
      ? '#334155'
      : reportData.complianceRate >= 85
        ? '#047857'
        : reportData.complianceRate >= 70
          ? '#b45309'
          : '#b91c1c';

  const deviationsHtml =
    reportData.deviations.length === 0
      ? `<div style="padding:16px;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:8px;color:#065f46;font-size:13px;">
          <strong>Zero deviations recorded.</strong> All applicable inspected items complied with ${escapeHtml(reportData.documentationNo)} standards.
        </div>`
      : reportData.deviations
          .map((dev) => {
            return `<div style="border:1px solid #e2e8f0;border-radius:8px;margin-bottom:12px;overflow:hidden;background:#ffffff;">
              <div style="background:#fef2f2;border-bottom:1px solid #fecaca;padding:9px 14px;">
                <span style="font-family:monospace;font-weight:700;color:#b91c1c;font-size:12.5px;">Item #${dev.itemNumber}</span>
                <span style="color:#64748b;font-size:12px;margin-left:8px;">${escapeHtml(dev.sectionCode)}. ${escapeHtml(dev.sectionTitle)}</span>
              </div>
              <div style="padding:12px 14px;">
                <div style="font-size:13px;font-weight:600;color:#0f172a;margin-bottom:8px;line-height:1.4;">
                  ${escapeHtml(dev.itemText)}
                </div>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:12.5px;">
                  <tr>
                    <td style="padding:4px 8px 4px 0;vertical-align:top;width:36%;color:#64748b;font-weight:600;">Recorded Findings:</td>
                    <td style="padding:4px 0;vertical-align:top;color:#1e293b;line-height:1.4;">${dev.recordedDeviation ? formatMultilineHtml(dev.recordedDeviation) : '<span style="color:#94a3b8;font-style:italic;">Not specified</span>'}</td>
                  </tr>
                  <tr>
                    <td style="padding:4px 8px 4px 0;vertical-align:top;color:#64748b;font-weight:600;">Recorded Corrective Action:</td>
                    <td style="padding:4px 0;vertical-align:top;color:#1e293b;line-height:1.4;">${dev.recordedCorrectiveAction ? formatMultilineHtml(dev.recordedCorrectiveAction) : '<span style="color:#94a3b8;font-style:italic;">Not specified</span>'}</td>
                  </tr>
                  ${
                    dev.photoCount > 0
                      ? `<tr>
                          <td style="padding:4px 8px 4px 0;vertical-align:top;color:#64748b;font-weight:600;">Photo Proofs Logged:</td>
                          <td style="padding:4px 0;vertical-align:top;color:#334155;">${dev.photoCount} ${dev.photoCount === 1 ? 'photo' : 'photos'} attached in report</td>
                        </tr>`
                      : ''
                  }
                </table>
              </div>
            </div>`;
          })
          .join('');

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:680px;background:#ffffff;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;">
            <!-- Header Banner -->
            <tr>
              <td style="background:#0f172a;color:#ffffff;padding:20px 24px;">
                <div style="font-size:11px;font-family:monospace;color:#cbd5e1;letter-spacing:0.04em;">
                  REPORT NO.: ${escapeHtml(reportData.reportNo)}
                </div>
                <h1 style="margin:6px 0 4px 0;font-size:20px;line-height:1.25;font-weight:700;color:#ffffff;">
                  Store Inspection Compliance Summary
                </h1>
                <div style="font-size:12.5px;color:#e2e8f0;">
                  ${escapeHtml(reportData.storeLocation)} · ${escapeHtml(reportData.dateFormatted)}
                </div>
              </td>
            </tr>

            <tr>
              <td style="padding:22px 24px;">
                ${
                  senderNote.trim()
                    ? `<div style="margin-bottom:18px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;line-height:1.5;color:#1e293b;">
                        ${formatMultilineHtml(senderNote.trim())}
                      </div>`
                    : ''
                }

                <!-- Inspection Summary Metadata -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e2e8f0;margin-bottom:18px;font-size:12.5px;">
                  <tr>
                    <td style="padding:8px 12px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-weight:600;color:#475569;width:34%;">Store Location</td>
                    <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-weight:600;">${escapeHtml(reportData.storeLocation)}</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 12px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-weight:600;color:#475569;">Date &amp; Time</td>
                    <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;">${escapeHtml(reportData.dateFormatted)} · ${escapeHtml(reportData.timeFormatted)}</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 12px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-weight:600;color:#475569;">Inspected By</td>
                    <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;">${escapeHtml(reportData.inspectedBy)}</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 12px;background:#f8fafc;border-bottom:1px solid #e2e8f0;font-weight:600;color:#475569;">Basis Form</td>
                    <td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#0f172a;font-family:monospace;">${escapeHtml(reportData.documentationNo)} (Rev. ${escapeHtml(reportData.revisionNo)})</td>
                  </tr>
                  <tr>
                    <td style="padding:8px 12px;background:#f8fafc;font-weight:600;color:#475569;">CC</td>
                    <td style="padding:8px 12px;color:#0f172a;font-family:monospace;font-weight:700;">JHT/ECC</td>
                  </tr>
                </table>

                <!-- Score & Summary KPI Strip -->
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:20px;">
                  <tr>
                    <td style="width:20%;padding:12px 8px;border-right:1px solid #e2e8f0;text-align:center;">
                      <div style="font-size:11px;color:#64748b;font-weight:600;">Compliance Rate</div>
                      <div style="font-size:20px;font-weight:700;font-family:monospace;color:${scoreColor};margin-top:4px;">
                        ${reportData.complianceRate !== null ? `${reportData.complianceRate}%` : '—'}
                      </div>
                    </td>
                    <td style="width:20%;padding:12px 8px;border-right:1px solid #e2e8f0;text-align:center;">
                      <div style="font-size:11px;color:#64748b;font-weight:600;">10-Point Score</div>
                      <div style="font-size:20px;font-weight:700;font-family:monospace;color:${scoreColor};margin-top:4px;">
                        ${reportData.tenPointScore !== null ? `${reportData.tenPointScore} / 10` : '—'}
                      </div>
                    </td>
                    <td style="width:20%;padding:12px 8px;border-right:1px solid #e2e8f0;text-align:center;">
                      <div style="font-size:11px;color:#64748b;font-weight:600;">Items Checked</div>
                      <div style="font-size:19px;font-weight:700;font-family:monospace;color:#0f172a;margin-top:4px;">
                        ${reportData.answered}/${TOTAL_ITEMS_COUNT}
                      </div>
                    </td>
                    <td style="width:20%;padding:12px 8px;border-right:1px solid #e2e8f0;text-align:center;">
                      <div style="font-size:11px;color:#64748b;font-weight:600;">Complied (Yes)</div>
                      <div style="font-size:19px;font-weight:700;font-family:monospace;color:#047857;margin-top:4px;">
                        ${reportData.yes}
                      </div>
                    </td>
                    <td style="width:20%;padding:12px 8px;text-align:center;">
                      <div style="font-size:11px;color:#64748b;font-weight:600;">Deviations (No)</div>
                      <div style="font-size:19px;font-weight:700;font-family:monospace;color:${reportData.no > 0 ? '#b91c1c' : '#047857'};margin-top:4px;">
                        ${reportData.no}
                      </div>
                    </td>
                  </tr>
                </table>

                <!-- Deviations List -->
                <h2 style="margin:0 0 10px 0;font-size:15px;font-weight:700;color:#0f172a;">
                  Recorded Deviations (${reportData.deviations.length})
                </h2>
                ${deviationsHtml}
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 24px;font-size:11px;color:#64748b;line-height:1.5;">
                <div style="font-family:monospace;font-weight:700;color:#334155;">
                  Report No.: ${escapeHtml(reportData.reportNo)}
                </div>
                <div style="font-weight:600;color:#334155;">
                  ${escapeHtml(REPORT_CREATED_BY_LINE)}
                </div>
                <div>${escapeHtml(IQAF_BASIS_STATEMENT)}</div>
                <div style="margin-top:4px;font-style:italic;color:#64748b;">
                  ${escapeHtml(REPORT_CONFIDENTIALITY_NOTICE)}
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

// ============================================================================
// EmailJS Automated Report Delivery (Server-Side Proxy + Browser SDK Support)
// ============================================================================
export interface EmailJsTemplateParams extends Record<string, unknown> {
  to_email: string;
  cc_email: string;
  subject: string;
  report_no: string;
  store_location: string;
  inspection_date: string;
  inspection_time: string;
  inspected_by: string;
  compliance_score: string;
  compliance_score_pct: string;
  compliance_score_10pt: string;
  items_checked: string;
  yes_count: number;
  no_count: number;
  na_count: number;
  photo_count: number;
  deviations_count: number;
  sender_note: string;
  deviations_text: string;
  summary_text: string;
  message: string;
  message_html: string;
}

export function buildEmailJsTemplateParams({
  to,
  cc,
  subject,
  reportData,
  senderNote,
}: {
  to: string[];
  cc: string[];
  subject: string;
  reportData: ComputedEmailReportData;
  senderNote: string;
}): EmailJsTemplateParams {
  const plainText = buildEmailPlainText({ reportData, senderNote });
  const html = buildEmailHtml({ reportData, senderNote });
  const scorePct =
    reportData.complianceRate !== null ? `${reportData.complianceRate}%` : 'N/A';
  const score10Pt =
    reportData.tenPointScore !== null
      ? `${reportData.tenPointScore} / 10`
      : 'N/A';
  const combinedScore =
    reportData.complianceRate !== null
      ? `${reportData.complianceRate}% (${reportData.tenPointScore} / 10 pts)`
      : 'N/A';

  return {
    to_email: to.map(stripHeaderBreaks).join(', '),
    cc_email: cc.map(stripHeaderBreaks).join(', '),
    subject: stripHeaderBreaks(subject),
    report_no: reportData.reportNo,
    store_location: reportData.storeLocation,
    inspection_date: reportData.dateFormatted,
    inspection_time: reportData.timeFormatted,
    inspected_by: reportData.inspectedBy,
    compliance_score: combinedScore,
    compliance_score_pct: scorePct,
    compliance_score_10pt: score10Pt,
    items_checked: `${reportData.answered} / ${TOTAL_ITEMS_COUNT}`,
    yes_count: reportData.yes,
    no_count: reportData.no,
    na_count: reportData.na,
    photo_count: reportData.totalPhotos,
    deviations_count: reportData.deviations.length,
    sender_note: senderNote.trim(),
    deviations_text: buildDeviationsPlainText(reportData.deviations),
    summary_text: plainText,
    message: plainText,
    message_html: html,
  };
}

function getClientEmailJsEnv(): {
  serviceId: string;
  templateId: string;
  publicKey: string;
  configured: boolean;
} {
  const env = (import.meta as unknown as { env?: Record<string, string> }).env ?? {};
  const serviceId = (env.VITE_EMAILJS_SERVICE_ID || '').trim();
  const templateId = (env.VITE_EMAILJS_TEMPLATE_ID || '').trim();
  const publicKey = (env.VITE_EMAILJS_PUBLIC_KEY || '').trim();
  return {
    serviceId,
    templateId,
    publicKey,
    configured: Boolean(serviceId && templateId && publicKey),
  };
}

export async function checkEmailJsConfigurationStatus(): Promise<{
  configured: boolean;
  mode: 'server' | 'client' | 'unconfigured';
}> {
  const token = getAuthBearerToken();
  if (token && !token.startsWith('static-session-')) {
    try {
      const res = await fetch('/api/email/status', {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as {
          ok?: boolean;
          configured?: boolean;
        };
        if (data.ok && data.configured) {
          return { configured: true, mode: 'server' };
        }
      }
    } catch {
      // Fallback to client env check
    }
  }

  const clientEnv = getClientEmailJsEnv();
  if (clientEnv.configured) {
    return { configured: true, mode: 'client' };
  }

  return { configured: false, mode: 'unconfigured' };
}

export async function sendInspectionEmailViaEmailJs({
  to,
  cc,
  subject,
  reportData,
  senderNote,
}: {
  to: string[];
  cc: string[];
  subject: string;
  reportData: ComputedEmailReportData;
  senderNote: string;
}): Promise<{ id: string }> {
  if (to.length === 0) {
    throw new Error('Please enter at least one valid recipient email address.');
  }

  const templateParams = buildEmailJsTemplateParams({
    to,
    cc,
    subject,
    reportData,
    senderNote,
  });

  // 1. Try server-side proxy (/api/email/send) first
  const token = getAuthBearerToken();
  if (token && !token.startsWith('static-session-')) {
    let serverRespondedJson = false;
    let resOk = false;
    let resStatus = 0;
    let data: { ok?: boolean; messageId?: string; error?: string } = {};

    try {
      const res = await fetch('/api/email/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ templateParams }),
      });
      resOk = res.ok;
      resStatus = res.status;
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        data = (await res.json()) as typeof data;
        serverRespondedJson = true;
      }
    } catch {
      // If server route is unreachable (e.g. static deployment), try client SDK fallback below
    }

    if (serverRespondedJson) {
      if (resOk && data.ok) {
        return { id: data.messageId || `emailjs-${Date.now()}` };
      }
      // If server returned 503 (unconfigured on server), check if client VITE_EMAILJS_* is present before throwing
      if (resStatus !== 503) {
        throw new Error(data.error || 'EmailJS delivery failed.');
      }
    }
  }

  // 2. Try EmailJS REST API directly if build-time VITE_EMAILJS_* variables are present
  const clientEnv = getClientEmailJsEnv();
  if (clientEnv.configured) {
    const emailJsResponse = await fetch(
      'https://api.emailjs.com/api/v1.0/email/send',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          service_id: clientEnv.serviceId,
          template_id: clientEnv.templateId,
          user_id: clientEnv.publicKey,
          template_params: templateParams,
        }),
      }
    );
    if (!emailJsResponse.ok) {
      const errText = await emailJsResponse.text().catch(() => '');
      throw new Error(
        `EmailJS delivery failed (HTTP ${emailJsResponse.status})${
          errText ? `: ${errText.slice(0, 180)}` : ''
        }`
      );
    }
    return { id: `emailjs-${emailJsResponse.status}-${Date.now()}` };
  }

  throw new Error(
    'EmailJS is not configured yet. Add EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, and EMAILJS_PUBLIC_KEY in Secrets (.env), or switch to Gmail delivery.'
  );
}

// ============================================================================
// Gmail Direct Send Fallback
// ============================================================================
function toBase64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function toBase64Url(str: string): string {
  return toBase64(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeHeaderUtf8(value: string): string {
  const clean = stripHeaderBreaks(value);
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  return `=?UTF-8?B?${toBase64(clean)}?=`;
}

export interface SendGmailReportParams {
  accessToken: string;
  to: string[];
  cc: string[];
  subject: string;
  plainText: string;
  html: string;
}

export async function sendInspectionEmailViaGmail({
  accessToken,
  to,
  cc,
  subject,
  plainText,
  html,
}: SendGmailReportParams): Promise<{ id: string; threadId?: string }> {
  if (!accessToken.trim()) {
    throw new GmailAuthError('Gmail permission is required before sending.');
  }
  if (to.length === 0) {
    throw new Error('Please enter at least one valid recipient email address.');
  }

  const boundary = `iqaf_report_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
  const headers: string[] = [`To: ${to.map(stripHeaderBreaks).join(', ')}`];
  if (cc.length > 0) {
    headers.push(`Cc: ${cc.map(stripHeaderBreaks).join(', ')}`);
  }
  headers.push(`Subject: ${encodeHeaderUtf8(subject)}`);
  headers.push('MIME-Version: 1.0');
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);

  const mimeMessage = [
    ...headers,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64(plainText),
    '',
    `--${boundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    toBase64(html),
    '',
    `--${boundary}--`,
  ].join('\r\n');

  const raw = toBase64Url(mimeMessage);

  const response = await fetch(
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ raw }),
    }
  );

  if (response.status === 401 || response.status === 403) {
    throw new GmailAuthError(
      'Your Gmail sending session expired or lacks send permission. Please reconnect Gmail and try again.'
    );
  }

  const data = (await response.json().catch(() => null)) as {
    id?: string;
    threadId?: string;
    error?: { message?: string };
  } | null;

  if (!response.ok || !data?.id) {
    throw new Error(
      data?.error?.message ||
        `Gmail could not send this email (HTTP ${response.status}).`
    );
  }

  return { id: data.id, threadId: data.threadId };
}
