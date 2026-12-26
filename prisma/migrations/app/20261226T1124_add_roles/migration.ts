#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/0e701a8c533e0fad44e03346d5adce0633eb3335c575d895e5edcc016a033b23/contract';
import endContract from '../../snapshots/0e701a8c533e0fad44e03346d5adce0633eb3335c575d895e5edcc016a033b23/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/819c0dd5e8f31c211d4d03ae0ad945b3a04f096fe9f8e41f72b9358b6a34c830/contract';
import startContract from '../../snapshots/819c0dd5e8f31c211d4d03ae0ad945b3a04f096fe9f8e41f72b9358b6a34c830/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.dropCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'User_role_check_6b98940d',
      }),
      this.addCheckConstraint({
        schema: 'public',
        table: 'User',
        constraint: 'User_role_check_8a66e05c',
        expression: sql`"role" IN ('SUPER_ADMIN', 'ADMIN', 'VIEWER')`,
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
