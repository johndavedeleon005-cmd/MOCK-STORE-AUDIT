import { desc, eq, inArray } from 'drizzle-orm';
import { db } from './index.ts';
import {
  inspectionHistory,
  inspectionPhotos,
  inspectionReports,
  shareLinks,
} from './schema.ts';

function isSqlConfigured(): boolean {
  return Boolean(
    process.env.SQL_HOST &&
      process.env.SQL_DB_NAME &&
      process.env.SQL_USER
  );
}

export async function sqlUpsertInspectionReport(
  reportId: string,
  reportDoc: Record<string, unknown>
) {
  if (!isSqlConfigured()) return null;
  try {
    const stats =
      reportDoc.stats && typeof reportDoc.stats === 'object'
        ? (reportDoc.stats as Record<string, unknown>)
        : {};
    const ownerUid =
      typeof reportDoc.ownerId === 'string' && reportDoc.ownerId
        ? reportDoc.ownerId
        : 'public-inspector';
    const ownerName =
      typeof reportDoc.ownerName === 'string' ? reportDoc.ownerName : '';
    const storeLocation =
      typeof reportDoc.storeLocation === 'string'
        ? reportDoc.storeLocation
        : '';
    const dateOfInspection =
      typeof reportDoc.dateOfInspection === 'string'
        ? reportDoc.dateOfInspection
        : '';
    const reportSequence =
      typeof reportDoc.reportSequence === 'number' &&
      Number.isInteger(reportDoc.reportSequence)
        ? reportDoc.reportSequence
        : 1;
    const inspectedBy =
      typeof reportDoc.inspectedBy === 'string' ? reportDoc.inspectedBy : '';
    const documentationNo =
      typeof reportDoc.documentationNo === 'string' &&
      reportDoc.documentationNo
        ? reportDoc.documentationNo
        : 'IQAF-005';
    const revisionNo =
      typeof reportDoc.revisionNo === 'string' && reportDoc.revisionNo
        ? reportDoc.revisionNo
        : '0';
    const syncVersion =
      typeof reportDoc.syncVersion === 'number' &&
      Number.isFinite(reportDoc.syncVersion)
        ? reportDoc.syncVersion
        : 1;
    const yesCount =
      typeof stats.yes === 'number' && Number.isFinite(stats.yes)
        ? stats.yes
        : 0;
    const noCount =
      typeof stats.no === 'number' && Number.isFinite(stats.no) ? stats.no : 0;
    const naCount =
      typeof stats.na === 'number' && Number.isFinite(stats.na) ? stats.na : 0;
    const answeredCount =
      typeof stats.answered === 'number' && Number.isFinite(stats.answered)
        ? stats.answered
        : 0;
    const reportDataJson = JSON.stringify(reportDoc);
    const now = new Date();

    const rows = await db
      .insert(inspectionReports)
      .values({
        id: reportId,
        ownerUid,
        ownerName,
        storeLocation,
        dateOfInspection,
        reportSequence,
        inspectedBy,
        documentationNo,
        revisionNo,
        syncVersion,
        yesCount,
        noCount,
        naCount,
        answeredCount,
        reportDataJson,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: inspectionReports.id,
        set: {
          ownerUid,
          ownerName,
          storeLocation,
          dateOfInspection,
          reportSequence,
          inspectedBy,
          documentationNo,
          revisionNo,
          syncVersion,
          yesCount,
          noCount,
          naCount,
          answeredCount,
          reportDataJson,
          updatedAt: now,
        },
      })
      .returning();

    return rows[0] ?? null;
  } catch (error) {
    console.error('Database query failed in sqlUpsertInspectionReport:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetAllInspectionReports(): Promise<
  Array<{ id: string; data: Record<string, unknown> }>
> {
  if (!isSqlConfigured()) return [];
  try {
    const rows = await db
      .select()
      .from(inspectionReports)
      .orderBy(desc(inspectionReports.updatedAt));
    const parsed: Array<{ id: string; data: Record<string, unknown> }> = [];
    for (const row of rows) {
      try {
        const data = JSON.parse(row.reportDataJson) as Record<string, unknown>;
        parsed.push({ id: row.id, data });
      } catch {
        // skip malformed json row
      }
    }
    return parsed;
  } catch (error) {
    console.error('Database query failed in sqlGetAllInspectionReports:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetInspectionReportById(
  reportId: string
): Promise<Record<string, unknown> | null> {
  if (!isSqlConfigured()) return null;
  try {
    const rows = await db
      .select()
      .from(inspectionReports)
      .where(eq(inspectionReports.id, reportId));
    if (!rows[0]) return null;
    return JSON.parse(rows[0].reportDataJson) as Record<string, unknown>;
  } catch (error) {
    console.error('Database query failed in sqlGetInspectionReportById:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlDeleteInspectionReport(reportId: string): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await db
      .delete(inspectionPhotos)
      .where(eq(inspectionPhotos.reportId, reportId));
    await db
      .delete(inspectionReports)
      .where(eq(inspectionReports.id, reportId));
  } catch (error) {
    console.error('Database query failed in sqlDeleteInspectionReport:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlUpsertInspectionPhoto(
  reportId: string,
  photoId: string,
  photoData: Record<string, unknown>
) {
  if (!isSqlConfigured()) return;
  try {
    const compositeId = `${reportId}:${photoId}`;
    const itemNumber =
      typeof photoData.itemNumber === 'number' &&
      Number.isInteger(photoData.itemNumber)
        ? photoData.itemNumber
        : 0;
    const photoDataJson = JSON.stringify(photoData);
    const now = new Date();

    await db
      .insert(inspectionPhotos)
      .values({
        id: compositeId,
        reportId,
        photoId,
        itemNumber,
        photoDataJson,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: inspectionPhotos.id,
        set: {
          itemNumber,
          photoDataJson,
          updatedAt: now,
        },
      });
  } catch (error) {
    console.error('Database query failed in sqlUpsertInspectionPhoto:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetInspectionPhotosByReportId(
  reportId: string
): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  if (!isSqlConfigured()) return [];
  try {
    const rows = await db
      .select()
      .from(inspectionPhotos)
      .where(eq(inspectionPhotos.reportId, reportId));
    const list: Array<{ id: string; data: Record<string, unknown> }> = [];
    for (const row of rows) {
      try {
        const data = JSON.parse(row.photoDataJson) as Record<string, unknown>;
        list.push({ id: row.photoId, data });
      } catch {
        // ignore invalid photo json
      }
    }
    return list;
  } catch (error) {
    console.error(
      'Database query failed in sqlGetInspectionPhotosByReportId:',
      error
    );
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlDeleteInspectionPhoto(
  reportId: string,
  photoId: string
): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    const compositeId = `${reportId}:${photoId}`;
    await db
      .delete(inspectionPhotos)
      .where(eq(inspectionPhotos.id, compositeId));
  } catch (error) {
    console.error('Database query failed in sqlDeleteInspectionPhoto:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetAllInspectionPhotos(): Promise<
  Array<{ id: string; reportId: string; data: Record<string, unknown> }>
> {
  if (!isSqlConfigured()) return [];
  try {
    const rows = await db
      .select()
      .from(inspectionPhotos)
      .orderBy(desc(inspectionPhotos.updatedAt));
    const list: Array<{
      id: string;
      reportId: string;
      data: Record<string, unknown>;
    }> = [];
    for (const row of rows) {
      try {
        const data = JSON.parse(row.photoDataJson) as Record<string, unknown>;
        list.push({ id: row.photoId, reportId: row.reportId, data });
      } catch {
        // ignore malformed photo json
      }
    }
    return list;
  } catch (error) {
    console.error('Database query failed in sqlGetAllInspectionPhotos:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetInspectionPhotosByReportIds(
  reportIds: string[]
): Promise<
  Array<{ id: string; reportId: string; data: Record<string, unknown> }>
> {
  if (!isSqlConfigured() || reportIds.length === 0) return [];
  try {
    const rows = await db
      .select()
      .from(inspectionPhotos)
      .where(inArray(inspectionPhotos.reportId, reportIds))
      .orderBy(desc(inspectionPhotos.updatedAt));
    const list: Array<{
      id: string;
      reportId: string;
      data: Record<string, unknown>;
    }> = [];
    for (const row of rows) {
      try {
        const data = JSON.parse(row.photoDataJson) as Record<string, unknown>;
        list.push({ id: row.photoId, reportId: row.reportId, data });
      } catch {
        // ignore malformed photo json
      }
    }
    return list;
  } catch (error) {
    console.error(
      'Database query failed in sqlGetInspectionPhotosByReportIds:',
      error
    );
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlDeleteInspectionPhotoByPhotoId(
  photoId: string
): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await db
      .delete(inspectionPhotos)
      .where(eq(inspectionPhotos.photoId, photoId));
  } catch (error) {
    console.error(
      'Database query failed in sqlDeleteInspectionPhotoByPhotoId:',
      error
    );
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlUpsertHistoryEntry(
  reportId: string,
  entryId: string,
  entryData: Record<string, unknown>
): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    const actorName =
      typeof entryData.changedByName === 'string'
        ? entryData.changedByName
        : '';
    const summary =
      typeof entryData.summary === 'string' ? entryData.summary : '';
    const entryDataJson = JSON.stringify(entryData);

    await db
      .insert(inspectionHistory)
      .values({
        reportId,
        entryId,
        actorName,
        summary,
        entryDataJson,
      })
      .onConflictDoNothing({
        target: inspectionHistory.entryId,
      });
  } catch (error) {
    console.error('Database query failed in sqlUpsertHistoryEntry:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetHistoryEntriesByReportId(
  reportId: string
): Promise<Array<Record<string, unknown>>> {
  if (!isSqlConfigured()) return [];
  try {
    const rows = await db
      .select()
      .from(inspectionHistory)
      .where(eq(inspectionHistory.reportId, reportId))
      .orderBy(desc(inspectionHistory.id));
    const list: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      try {
        list.push(JSON.parse(row.entryDataJson) as Record<string, unknown>);
      } catch {
        // skip
      }
    }
    return list;
  } catch (error) {
    console.error(
      'Database query failed in sqlGetHistoryEntriesByReportId:',
      error
    );
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlUpsertShareLink(
  shareId: string,
  reportId: string,
  role: string,
  shareData: Record<string, unknown>
): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    const shareDataJson = JSON.stringify(shareData);
    const now = new Date();
    await db
      .insert(shareLinks)
      .values({
        shareId,
        reportId,
        role,
        shareDataJson,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: shareLinks.shareId,
        set: {
          reportId,
          role,
          shareDataJson,
          updatedAt: now,
        },
      });
  } catch (error) {
    console.error('Database query failed in sqlUpsertShareLink:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetShareLinkById(
  shareId: string
): Promise<Record<string, unknown> | null> {
  if (!isSqlConfigured()) return null;
  try {
    const rows = await db
      .select()
      .from(shareLinks)
      .where(eq(shareLinks.shareId, shareId));
    if (!rows[0]) return null;
    return JSON.parse(rows[0].shareDataJson) as Record<string, unknown>;
  } catch (error) {
    console.error('Database query failed in sqlGetShareLinkById:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlDeleteShareLink(shareId: string): Promise<void> {
  if (!isSqlConfigured()) return;
  try {
    await db.delete(shareLinks).where(eq(shareLinks.shareId, shareId));
  } catch (error) {
    console.error('Database query failed in sqlDeleteShareLink:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}

export async function sqlGetAllShareLinks(): Promise<
  Array<{ shareId: string; data: Record<string, unknown> }>
> {
  if (!isSqlConfigured()) return [];
  try {
    const rows = await db.select().from(shareLinks);
    const list: Array<{ shareId: string; data: Record<string, unknown> }> = [];
    for (const row of rows) {
      try {
        const data = JSON.parse(row.shareDataJson) as Record<string, unknown>;
        list.push({ shareId: row.shareId, data });
      } catch {
        // ignore malformed json
      }
    }
    return list;
  } catch (error) {
    console.error('Database query failed in sqlGetAllShareLinks:', error);
    throw new Error('Database query failed. Please try again later.', {
      cause: error,
    });
  }
}
