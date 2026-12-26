#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/72d93198c0453775c226b7d289d060f712355aabe5fe6df55e0d2fc48b6c0d22/contract';
import startContract from '../../snapshots/72d93198c0453775c226b7d289d060f712355aabe5fe6df55e0d2fc48b6c0d22/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/819c0dd5e8f31c211d4d03ae0ad945b3a04f096fe9f8e41f72b9358b6a34c830/contract';
import endContract from '../../snapshots/819c0dd5e8f31c211d4d03ae0ad945b3a04f096fe9f8e41f72b9358b6a34c830/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
  fn,
  primaryKey,
  rawSql,
  sql,
} from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'AuditLog',
        columns: [
          col('action', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('actorId', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('actorName', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('actorType', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('changes', 'jsonb', { codecRef: { codecId: 'pg/jsonb@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('ip', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('projectId', 'uuid', { codecRef: { codecId: 'pg/uuid@1' } }),
          col('requestId', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('resourceId', 'text', { codecRef: { codecId: 'pg/text@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'AuditLog_actorType_check_7f927f87',
            sql`"actorType" IN ('USER', 'API_KEY', 'SYSTEM')`,
          ),
        ],
      }),
      // Written by hand. The first migration lets "app" change and delete the rows of every table.
      rawSql({
        id: 'permissions.audit',
        label: 'Let "app" only read and add records',
        operationClass: 'additive',
        target: { id: 'postgres' },
        precheck: [],
        execute: [
          {
            description: 'without changing or deleting them',
            sql: 'REVOKE UPDATE, DELETE ON "AuditLog" FROM app',
          },
        ],
        postcheck: [],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
