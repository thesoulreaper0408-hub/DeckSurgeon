// Run only on the operator's machine after confirming a settled payment.
import { signGrant } from '../src/utils/paidPlan.ts';
const [plan, account, periodStart, periodEnd] = process.argv.slice(2);
if (!periodStart || !periodEnd) throw new Error('Expected: monthly|pack account-or-order-id period-start-UTC period-end-UTC');
const start = Date.parse(periodStart), end = Date.parse(periodEnd);
console.log(signGrant({ plan, account, start, end }, process.env.DECKSURGEON_PLAN_SECRET || ''));
