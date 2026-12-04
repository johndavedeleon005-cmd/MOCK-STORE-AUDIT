import { relations } from 'drizzle-orm';
import {
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').default(''),
  createdAt: timestamp('created_at').defaultNow(),
});

export const inspectionReports = pgTable('inspection_reports', {
  id: text('id').primaryKey(),
  ownerUid: text('owner_uid').notNull(),
  ownerName: text('owner_name').notNull().default(''),
  storeLocation: text('store_location').notNull().default(''),
  dateOfInspection: text('date_of_inspection').notNull().default(''),
  reportSequence: integer('report_sequence').default(1),
  inspectedBy: text('inspected_by').notNull().default(''),
  documentationNo: text('documentation_no').notNull().default('IQAF-005'),
  revisionNo: text('revision_no').notNull().default('0'),
  syncVersion: integer('sync_version').notNull().default(1),
  yesCount: integer('yes_count').notNull().default(0),
  noCount: integer('no_count').notNull().default(0),
  naCount: integer('na_count').notNull().default(0),
  answeredCount: integer('answered_count').notNull().default(0),
  reportDataJson: text('report_data_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
  createdAt: timestamp('created_at').defaultNow(),
});

export const inspectionPhotos = pgTable('inspection_photos', {
  id: text('id').primaryKey(),
  reportId: text('report_id').notNull(),
  photoId: text('photo_id').notNull(),
  itemNumber: integer('item_number').notNull().default(0),
  photoDataJson: text('photo_data_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const inspectionHistory = pgTable('inspection_history', {
  id: serial('id').primaryKey(),
  reportId: text('report_id').notNull(),
  entryId: text('entry_id').notNull().unique(),
  actorName: text('actor_name').notNull().default(''),
  summary: text('summary').notNull().default(''),
  entryDataJson: text('entry_data_json').notNull(),
  recordedAt: timestamp('recorded_at').defaultNow(),
});

export const shareLinks = pgTable('share_links', {
  shareId: text('share_id').primaryKey(),
  reportId: text('report_id').notNull(),
  role: text('role').notNull().default('viewer'),
  shareDataJson: text('share_data_json').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const usersRelations = relations(users, ({ many }) => ({
  reports: many(inspectionReports),
}));

export const inspectionReportsRelations = relations(
  inspectionReports,
  ({ one }) => ({
    owner: one(users, {
      fields: [inspectionReports.ownerUid],
      references: [users.uid],
    }),
  })
);
