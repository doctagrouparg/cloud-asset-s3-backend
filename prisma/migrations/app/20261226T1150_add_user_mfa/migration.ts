#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/7f98320786a985cf943d6b74630f3f69f8eece21008a354dfff32971a4591480/contract';
import startContract from '../../snapshots/7f98320786a985cf943d6b74630f3f69f8eece21008a354dfff32971a4591480/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/f883f5e9b37aa8f619ef84793d8edd52c5a6894818ab966074926d1e9adfead3/contract';
import endContract from '../../snapshots/f883f5e9b37aa8f619ef84793d8edd52c5a6894818ab966074926d1e9adfead3/contract.json' with { type: 'json' };
import {
  Migration,
  MigrationCLI,
  checkExpression,
  col,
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
        table: 'UserMfa',
        columns: [
          col('enabledAt', 'timestamptz(3)', {
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('encryptedSecret', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('id', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
          col('recoveryCodeHashes', 'text[]', {
            notNull: true,
            codecRef: { codecId: 'pg/text@1', many: true },
          }),
          col('userId', 'uuid', { notNull: true, codecRef: { codecId: 'pg/uuid@1' } }),
        ],
        constraints: [
          primaryKey(['id']),
          checkExpression(
            'UserMfa_recoveryCodeHashes_elem_not_null_dcc76947',
            sql`array_position("recoveryCodeHashes", NULL) IS NULL`,
          ),
        ],
      }),
      this.addUnique({
        schema: 'public',
        table: 'UserMfa',
        constraint: 'UserMfa_userId_key',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'UserMfa',
        foreignKey: {
          name: 'UserMfa_userId_fkey',
          columns: ['userId'],
          references: { schema: 'public', table: 'User', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
