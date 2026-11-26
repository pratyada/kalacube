'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { signUp, confirmSignUp } from 'aws-amplify/auth';
import { useAuthStore } from '@/stores/authStore';
import api from '@/lib/api';

const ROLES = [
  {
    value: 'artist',
    label: 'Artist',
    desc: 'Showcase your work, build your portfolio, and grow your audience.',
    disabled: false,
  },
  {
    value: 'user',
    label: 'Guest',
    desc: 'Explore art, discover artists, and follow the work you love.',
    disabled: true, // visible but not yet available — artist signup only for now
  },
];

/** Readable message from an API (axios) or Amplify error. */
function errorMessage(err: unknown, fallback: string): string {
  const m = (err as { response?: { data?: { message?: string | string[] } } })
    ?.response?.data?.message;
  if (m) return Array.isArray(m) ? m.join(', ') : m;
  return (err as Error)?.message || fallback;
}

export default function RegisterPage() {
  const router = useRouter();
  const { loginWithEmail, logout } = useAuthStore();
  // 1 role · 2 details · 3 email code · 4 finish profile (signed in, no profile yet)
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [accountEmail, setAccountEmail] = useState('');
  const [emailTaken, setEmailTaken] = useState(false);
  const [role, setRole] = useState<'artist' | 'user'>('artist');
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    username: '',
    email: '',
    password: '',
  });
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Someone already signed in but without a KalaCUBE profile (e.g. the profile
  // step failed after email confirmation) lands here from /onboarding. Don't
  // restart sign-up — that loops, because the email already exists in Cognito.
  // Go straight to the finish-profile step instead.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await useAuthStore.getState().fetchUser();
      if (cancelled) return;
      const { user, isAuthenticated } = useAuthStore.getState();
      if (!isAuthenticated || !user) return;
      if (user.isNewUser) {
        setAccountEmail(user.email || '');
        setStep(4);
      } else {
        router.replace('/dashboard');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  // Create the KalaCUBE profile for the signed-in Cognito user.
  const completeProfile = async () => {
    await api.post('/api/auth/onboarding', {
      username: form.username,
      firstName: form.firstName.trim() || undefined,
      lastName: form.lastName.trim() || undefined,
      role,
    });
    await useAuthStore.getState().fetchUser();
    // New artists land in the short guided activation flow (art dimensions,
    // headline, statement) that ends on their live shareable page. It's fully
    // skippable — they can reach the dashboard anytime.
    router.push('/onboarding');
  };

  const field =
    'w-full rounded-lg border border-neutral-300 px-3 py-2.5 outline-none focus:border-[#202f9a] focus:ring-2 focus:ring-[#202f9a]/25';

  const handleEmailSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setEmailTaken(false);
    setLoading(true);
    try {
      await signUp({
        username: form.email,
        password: form.password,
        options: {
          userAttributes: {
            email: form.email,
            given_name: form.firstName,
            family_name: form.lastName,
          },
        },
      });
      setStep(3); // email confirmation code
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'UsernameExistsException') {
        setEmailTaken(true);
        setError('An account with this email already exists.');
      } else {
        setError(errorMessage(err, 'Registration failed'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      try {
        await confirmSignUp({ username: form.email, confirmationCode: code });
      } catch (err: unknown) {
        // A retry after the code was already accepted — carry on signing in.
        if (!/current status is confirmed/i.test((err as Error)?.message || '')) {
          setError(errorMessage(err, 'Invalid confirmation code'));
          return;
        }
      }
      // Auto sign in, then create the Mongo profile in one step.
      await loginWithEmail(form.email, form.password);
    } catch (err: unknown) {
      setError(errorMessage(err, 'Could not sign you in. Please sign in again.'));
      setLoading(false);
      return;
    }
    try {
      await completeProfile();
    } catch (err: unknown) {
      // Account is verified and signed in; only the profile failed (e.g. the
      // username is taken). Let them fix it here rather than start over.
      setAccountEmail(form.email);
      setStep(4);
      setError(errorMessage(err, 'Could not create your profile. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleFinish = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await completeProfile();
    } catch (err: unknown) {
      setError(errorMessage(err, 'Could not create your profile. Please try again.'));
    } finally {
      setLoading(false);
    }
  };

  const switchEmail = async () => {
    setError('');
    await logout().catch(() => {});
    setAccountEmail('');
    setStep(1);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-cream px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <Link href="/" className="inline-flex justify-center" aria-label="KalaCUBE — Art Lives Here">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-primary.png" alt="KalaCUBE" width={547} height={451} className="h-16 w-auto" />
          </Link>
          <p className="mt-3 text-muted">
            {step === 1
              ? 'Join KalaCUBE'
              : step === 2
                ? 'Create your account'
                : step === 3
                  ? 'Confirm your email'
                  : 'Finish your artist profile'}
          </p>
        </div>

        <div className="rounded-xl border bg-white p-6 shadow-sm sm:p-8">
          {error && (
            <div className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-600">
              {error}
              {emailTaken && (
                <>
                  {' '}
                  <Link href="/auth/login" className="font-medium underline">
                    Sign in instead
                  </Link>
                </>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <p className="mb-1 text-center text-sm text-neutral-500">
                How do you want to join?
              </p>
              {ROLES.map((r) =>
                r.disabled ? (
                  <div
                    key={r.value}
                    aria-disabled="true"
                    className="w-full cursor-not-allowed rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-left opacity-60"
                  >
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-neutral-500">{r.label}</span>
                      <span className="rounded-full bg-neutral-200 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-neutral-500">
                        Coming soon
                      </span>
                    </div>
                    <div className="mt-0.5 text-sm text-neutral-400">{r.desc}</div>
                  </div>
                ) : (
                  <button
                    key={r.value}
                    onClick={() => {
                      setRole(r.value as 'artist' | 'user');
                      setStep(2);
                    }}
                    className="w-full rounded-xl border border-neutral-200 p-4 text-left transition hover:border-[#202f9a] hover:bg-[#eef1ff]"
                  >
                    <div className="font-semibold text-neutral-900">{r.label}</div>
                    <div className="mt-0.5 text-sm text-neutral-500">{r.desc}</div>
                  </button>
                )
              )}
            </div>
          )}

          {step === 2 && (
            <form onSubmit={handleEmailSignup} className="space-y-4">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="text-sm text-neutral-500 hover:text-neutral-800"
              >
                &larr; {ROLES.find((r) => r.value === role)?.label}
              </button>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  required
                  placeholder="First name"
                  className={field}
                />
                <input
                  type="text"
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  placeholder="Last name"
                  className={field}
                />
              </div>

              <input
                type="text"
                value={form.username}
                onChange={(e) =>
                  setForm({
                    ...form,
                    username: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''),
                  })
                }
                required
                minLength={3}
                maxLength={30}
                placeholder="Choose a username"
                className={field}
              />

              <input
                type="email"
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                required
                placeholder="you@example.com"
                className={field}
              />

              <input
                type="password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
                required
                minLength={8}
                placeholder="Password (min 8 characters)"
                className={field}
              />

              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#0b1f52] py-2.5 font-semibold text-white transition hover:bg-[#202f9a] disabled:opacity-50"
              >
                {loading ? 'Creating account…' : 'Create account'}
              </button>
            </form>
          )}

          {step === 3 && (
            <form onSubmit={handleConfirm} className="space-y-4">
              <p className="text-sm text-neutral-600">
                We sent a 6-digit code to{' '}
                <span className="font-medium">{form.email}</span>. Enter it to
                finish — we&apos;ll set everything up for you.
              </p>
              <input
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                placeholder="Confirmation code"
                className={field}
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#0b1f52] py-2.5 font-semibold text-white transition hover:bg-[#202f9a] disabled:opacity-50"
              >
                {loading ? 'Setting up…' : 'Confirm & enter KalaCUBE'}
              </button>
            </form>
          )}

          {step === 4 && (
            <form onSubmit={handleFinish} className="space-y-4">
              <p className="text-sm text-neutral-600">
                {accountEmail ? (
                  <>
                    You&apos;re signed in as{' '}
                    <span className="font-medium">{accountEmail}</span>.{' '}
                  </>
                ) : null}
                Choose a username to create your artist page.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="text"
                  value={form.firstName}
                  onChange={(e) => setForm({ ...form, firstName: e.target.value })}
                  placeholder="First name"
                  className={field}
                />
                <input
                  type="text"
                  value={form.lastName}
                  onChange={(e) => setForm({ ...form, lastName: e.target.value })}
                  placeholder="Last name"
                  className={field}
                />
              </div>
              <input
                type="text"
                value={form.username}
                onChange={(e) =>
                  setForm({
                    ...form,
                    username: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ''),
                  })
                }
                required
                minLength={3}
                maxLength={30}
                placeholder="Choose a username"
                className={field}
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-lg bg-[#0b1f52] py-2.5 font-semibold text-white transition hover:bg-[#202f9a] disabled:opacity-50"
              >
                {loading ? 'Creating your page…' : 'Create my artist page'}
              </button>
              <button
                type="button"
                onClick={switchEmail}
                className="w-full text-sm text-neutral-500 hover:text-neutral-800"
              >
                Use a different email
              </button>
            </form>
          )}
        </div>

        <p className="mt-6 text-center text-sm text-neutral-500">
          Already have an account?{' '}
          <Link href="/auth/login" className="font-medium text-[#202f9a] hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
