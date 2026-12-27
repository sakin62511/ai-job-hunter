// Pricing — public prices, first month free, no card.
// HONEST COPY (fault-fix): billing is NOT wired yet — no payment is taken
// in this app. No 14-day money-back promise and no one-tap cancel are
// claimed for billing that does not exist. When billing launches
// (Paddle/Lemon Squeezy — verification still needed), this page is where
// the real terms appear.

import type { Profile } from '../lib/types';

const PLANS = [
  {
    id: 'launch',
    name: 'Launch',
    price: '$12',
    per: '/month',
    note: 'First 1,000 users, locked for 12 months',
    features: ['Everything in Pro', 'Founding-member price', 'Priority support'],
  },
  {
    id: 'pro',
    name: 'Pro',
    price: '$19',
    per: '/month',
    note: 'The standard plan',
    features: [
      'Unlimited tracker · Gmail sync (workspace owner)',
      '10 tailored applications a day',
      'Match scores with reasons',
      'Referral finder + ATS check',
      'Interview prep',
    ],
    highlight: true,
  },
  {
    id: 'premium',
    name: 'Premium',
    price: '$29',
    per: '/month',
    note: 'For the full-court press',
    features: ['Everything in Pro', 'Mock interviews with voice', 'Offer comparison + negotiation coach', 'Multiple CV profiles'],
  },
];

export default function Pricing({ profile }: { profile: Profile }) {
  const trialEnds = profile.trial_ends_at ? new Date(profile.trial_ends_at) : null;
  const trialActive = trialEnds ? trialEnds.getTime() > Date.now() : false;
  const trialDays = trialEnds ? Math.max(0, Math.ceil((trialEnds.getTime() - Date.now()) / 86_400_000)) : 0;

  return (
    <div>
      <p className="eyebrow mb-1.5">Plans</p>
      <h2 className="font-display text-[28px]">Pricing</h2>
      <p className="text-dim text-sm mt-1">
        First month free for every new user — no card required. The free plan stays generous after that (tracker,
        5 tailored applications a month, ATS score), so nobody is forced to pay to keep using the product.
      </p>

      {trialActive && (
        <p className="mt-3 text-sm rounded-xl p-3" style={{ background: 'var(--tint)', border: '1px solid var(--border)' }}>
          Your free month is active — {trialDays} day(s) left (ends on {trialEnds!.toLocaleDateString()}). After that you
          move to the free plan unless you choose a paid plan.
        </p>
      )}

      <div className="rounded-xl p-3 text-sm mt-4" style={{ background: 'var(--amber-bg)', border: '1px solid color-mix(in srgb, var(--amber) 45%, transparent)' }}>
        Payments are not live yet — you will not be charged anything. Billing (Paddle or Lemon Squeezy) is being
        verified first; we will ask before any payment is ever taken. No money-back or cancellation terms are promised
        here until billing exists.
      </div>

      <div className="grid gap-4 md:grid-cols-3 mt-5">
        {PLANS.map((p) => (
          <div
            key={p.id}
            className="glass rounded-2xl p-5 relative"
            style={p.highlight ? { border: '2px solid var(--ink)' } : undefined}
          >
            {p.highlight && (
              <span
                className="absolute -top-3 left-5 text-[11px] font-extrabold tracking-[0.12em] uppercase rounded-full px-2.5 py-1"
                style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}
              >
                Most popular
              </span>
            )}
            <h3 className="font-bold text-lg">{p.name}</h3>
            <p className="mt-2">
              <span className="text-3xl font-bold">{p.price}</span>
              <span className="text-dim">{p.per}</span>
            </p>
            <p className="text-dim text-xs mt-1">{p.note}</p>
            <ul className="text-sm mt-4 space-y-1.5">
              {p.features.map((f) => (
                <li key={f}>✓ {f}</li>
              ))}
            </ul>
            <button className="btn-ghost w-full mt-5 text-sm" disabled>
              Billing coming soon
            </button>
          </div>
        ))}
      </div>

      <p className="text-dim text-xs mt-4">
        The math: $1,000/month = 53 paying users at $19 Pro, 84 at $12 Launch, or 35 at $29 Premium. Prices are
        public, billing is monthly, and nothing is hidden until sign-up.
      </p>
    </div>
  );
}
