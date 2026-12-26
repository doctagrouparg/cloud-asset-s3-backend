#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/16af02981d2daad47ef1900266399a5966cc632633c607a4469e66f407582abb/contract';
import endContract from '../../snapshots/16af02981d2daad47ef1900266399a5966cc632633c607a4469e66f407582abb/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/ea17a326a21649c95ab2f86895e5aa00a085c84de4aab0016d71fa8dcb708e3c/contract';
import startContract from '../../snapshots/ea17a326a21649c95ab2f86895e5aa00a085c84de4aab0016d71fa8dcb708e3c/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  col,
  fn,
  lit,
  primaryKey,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'Project',
        columns: [
          col('browserUploadEnabled', 'bool', {
            notNull: true,
            default: lit(false),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('enabled', 'bool', {
            notNull: true,
            default: lit(true),
            codecRef: { codecId: 'pg/bool@1' },
          }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('imageMaxBytes', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8number@1' } }),
          col('name', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('quotaAssets', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('quotaStorageBytes', 'int8', {
            notNull: true,
            codecRef: { codecId: 'pg/int8number@1' },
          }),
          col('quotaVideoMinutes', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('slug', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('updatedAt', 'timestamptz(3)', {
            notNull: true,
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('videoMaxBytes', 'int8', { notNull: true, codecRef: { codecId: 'pg/int8number@1' } }),
          col('videoMaxSeconds', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addUnique({
        schema: 'public',
        table: 'Project',
        constraint: 'Project_slug_key',
        columns: ['slug'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
