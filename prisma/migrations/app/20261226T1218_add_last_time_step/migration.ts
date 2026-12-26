#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/ea17a326a21649c95ab2f86895e5aa00a085c84de4aab0016d71fa8dcb708e3c/contract';
import endContract from '../../snapshots/ea17a326a21649c95ab2f86895e5aa00a085c84de4aab0016d71fa8dcb708e3c/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f883f5e9b37aa8f619ef84793d8edd52c5a6894818ab966074926d1e9adfead3/contract';
import startContract from '../../snapshots/f883f5e9b37aa8f619ef84793d8edd52c5a6894818ab966074926d1e9adfead3/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'UserMfa',
        column: col('lastTimeStep', 'int4', { codecRef: { codecId: 'pg/int4@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
