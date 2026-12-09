import * as mock from '../../public/khata/mock-rail.js';

// Payment rail adapters (plan section 6.2). The hackathon build runs only the mock rail (PAYMENT_PROVIDER=mock).
// Real aggregators stay disabled stubs: they refuse to load, so no code path can reach a live payment account.
const DISABLED = ['razorpay', 'cashfree', 'setu'];
export function createRail(provider = 'mock') {
  if (provider === 'mock') return mock;
  if (DISABLED.includes(provider)) throw Object.assign(Error(`The ${provider} rail is disabled in this build. Only the mock rail runs.`), { status: 503 });
  throw Object.assign(Error('Unknown payment provider.'), { status: 400 });
}
