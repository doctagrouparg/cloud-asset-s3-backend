#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/0e701a8c533e0fad44e03346d5adce0633eb3335c575d895e5edcc016a033b23/contract';
import startContract from '../../snapshots/0e701a8c533e0fad44e03346d5adce0633eb3335c575d895e5edcc016a033b23/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/7f98320786a985cf943d6b74630f3f69f8eece21008a354dfff32971a4591480/contract';
import endContract from '../../snapshots/7f98320786a985cf943d6b74630f3f69f8eece21008a354dfff32971a4591480/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'AuditLog',
        index: 'AuditLog_actorId_createdAt_id_idx_a358fe34',
        columns: ['actorId', 'createdAt', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AuditLog',
        index: 'AuditLog_createdAt_id_idx_3855cff1',
        columns: ['createdAt', 'id'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'AuditLog',
        index: 'AuditLog_projectId_createdAt_id_idx_efb29810',
        columns: ['projectId', 'createdAt', 'id'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
