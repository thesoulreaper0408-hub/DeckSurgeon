#!/usr/bin/env node
/**
 * Operator utility for inspecting and idempotently repairing SQLite quota ledgers
 * that underwent an earlier faulty JSON-to-SQLite migration.
 *
 * Usage:
 *   node scripts/repair-quota-ledger.mjs --ledger /path/to/quota-ledger.json --dry-run
 *   node scripts/repair-quota-ledger.mjs --ledger /path/to/quota-ledger.json --apply
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  inventoryFaultyMigrationRepair,
  applyFaultyMigrationRepair,
  loadProjectQuotaConfig,
} from '../src/utils/quotaStore.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const args = { ledger: '', apply: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--ledger' && argv[i + 1]) {
      args.ledger = argv[++i];
    } else if (token === '--apply') {
      args.apply = true;
    } else if (token === '--dry-run') {
      args.apply = false;
    } else if (token === '--json') {
      args.json = true;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const ledgerPath = loadProjectQuotaConfig(projectRoot, {
  explicitLedgerPath: args.ledger || undefined,
});

try {
  if (args.apply) {
    const result = applyFaultyMigrationRepair(ledgerPath);
    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`Repair applied on ${result.inventoryBefore.dbPath}`);
      console.log(`  Restored operations: ${result.restoredCount}`);
      console.log(`  Already present:     ${result.inventoryBefore.alreadyPresent.length}`);
      console.log(`  Skipped aborted:     ${result.inventoryBefore.skippedAborted.length}`);
      console.log(`  Missing payloads:    ${result.inventoryBefore.missingPayloads.length}`);
      console.log(`  Conflicts:           ${result.inventoryBefore.conflicts.length}`);
      console.log(`  Orphan .ops files:   ${result.inventoryBefore.orphanFiles.length}`);
      console.log(`  Usage modified:      ${result.usageModified}`);
    }
  } else {
    const inv = inventoryFaultyMigrationRepair(ledgerPath);
    if (!inv.sqlitePresent) {
      process.exitCode = 2;
      console.error(`No SQLite ledger at ${inv.dbPath}. Verify the configured path and server initialization.`);
    }
    if (args.json) {
      console.log(JSON.stringify(inv, null, 2));
    } else {
      console.log(`Read-only inventory for ${inv.dbPath}`);
      console.log(`  Legacy ledger found: ${inv.legacyLedgerPresent}`);
      console.log(`  SQLite DB found:     ${inv.sqlitePresent}`);
      console.log(`  Identity mismatch:   ${inv.identityMismatch}`);
      console.log(`  Restorable:          ${inv.restorable.length}`);
      console.log(`  Already present:     ${inv.alreadyPresent.length}`);
      console.log(`  Skipped aborted:     ${inv.skippedAborted.length}`);
      console.log(`  Missing payloads:    ${inv.missingPayloads.length}`);
      console.log(`  Conflicts:           ${inv.conflicts.length}`);
      console.log(`  Orphan .ops files:   ${inv.orphanFiles.length}`);
    }
  }
} catch (err) {
  console.error(`Quota ledger repair error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
