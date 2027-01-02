import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  UserPlus,
  LogIn,
  AlertTriangle,
  Loader2,
  Eye,
  EyeOff,
  CheckCircle2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { fetchBootstrapStatus, fetchDataCenterStats } from '../services/dataCenterApi';
import AnimatedContent from '../components/reactbits/AnimatedContent';
import SpotlightCard from '../components/reactbits/SpotlightCard';
import CountUpMetric from '../components/reactbits/CountUpMetric';

export default function LoginPage() {
  const { user, login, register, logout } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState('login');
  const [showPw, setShowPw] = useState(false);
  const [bootstrap, setBootstrap] = useState(null);
  const [stats, setStats] = useState(null);
  const [form, setForm] = useState({ identifier: '', username: '', email: '', full_name: '', password: '' });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    fetchBootstrapStatus()
      .then((res) => {
        setBootstrap(res);
        if (res.first_user_becomes_admin) setMode('register');
      })
      .catch(() => {});
    fetchDataCenterStats().then(setStats).catch(() => {});
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const u = await login(form.identifier, form.password);
        navigate(u.role === 'admin' ? '/data-center' : '/explorer');
      } else {
        const u = await register({
          username: form.username,
          email: form.email,
          full_name: form.full_name,
          password: form.password,
        });
        if (u?.confirmation_required) {
          setNotice('Account created! Please check your email to confirm your account, then sign in.');
          setMode('login');
          setForm((prev) => ({ ...prev, identifier: form.email, password: '' }));
        } else {
          navigate(u.role === 'admin' ? '/data-center' : '/explorer');
        }
      }
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  if (user) {
    return (
      <div className="mx-auto max-w-lg py-8">
        <AnimatedContent immediate>
          <SpotlightCard className="space-y-5 p-7">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-teal-700">Active Session</p>
                <p className="mt-1 text-xl font-bold text-[#0F2942]">{user.full_name || user.username}</p>
                <p className="text-xs text-slate-500">{user.email} · @{user.username}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${user.role === 'admin' ? 'bg-[#0F2942] text-teal-300' : 'bg-teal-50 text-teal-800 ring-1 ring-teal-200'}`}>
                {user.role.toUpperCase()}
              </span>
            </div>
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              <button type="button" onClick={() => navigate('/explorer')} className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700">
                Global Explorer
              </button>
              {user.role === 'admin' && (
                <button type="button" onClick={() => navigate('/data-center')} className="rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]">
                  Data Center
                </button>
              )}
              <button type="button" onClick={logout} className="ml-auto rounded-lg border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Sign Out
              </button>
            </div>
          </SpotlightCard>
        </AnimatedContent>
      </div>
    );
  }

  return (
    <AnimatedContent immediate distance={14}>
      <div className="mx-auto grid max-w-5xl overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-[0_18px_46px_rgba(8,24,41,0.08)] lg:grid-cols-12">
        {/* Left Visual Scientific Panel */}
        <div className="relative hidden flex-col justify-between overflow-hidden bg-[#081829] p-8 text-white lg:col-span-6 lg:flex">
          <img
            src="/images/hero-microbiology.jpg"
            alt="Microbiology research laboratory (CC BY 2.0)"
            className="absolute inset-0 h-full w-full object-cover opacity-35"
          />
          <div className="absolute inset-0 bg-gradient-to-br from-[#081829]/95 via-[#0F2942]/85 to-[#0F766E]/65" />
          <div className="relative z-10">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-300/30 bg-white/10 px-3 py-1 text-[11px] font-semibold text-teal-200 backdrop-blur-sm">
              <ShieldCheck className="h-3.5 w-3.5" /> Role-Based Scientific Access
            </span>
            <h2 className="mt-5 text-2xl font-bold leading-snug tracking-tight">
              Secure gateway to the Global Microorganism &amp; AMR Repository
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-200/90">
              Administrators manage live connectors, imports, sync schedules, and audit logs. Researchers explore verified taxonomy, genomes, AST comparisons, and licensed exports.
            </p>
            <ul className="mt-6 space-y-2 text-xs text-teal-100">
              <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-teal-300" /> Scrypt password hashing &amp; HMAC-SHA256 tokens</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-teal-300" /> Server-side provider API credentials only</li>
              <li className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4 text-teal-300" /> Complete audit trail of every import &amp; review</li>
            </ul>
          </div>

          <div className="relative z-10 grid grid-cols-3 gap-2.5 pt-8">
            {[
              { lbl: 'Organisms', val: stats?.unique_microorganisms },
              { lbl: 'AMR Records', val: stats?.amr_records },
              { lbl: 'Genomes', val: stats?.genomes },
            ].map((k) => (
              <div key={k.lbl} className="rounded-xl border border-white/15 bg-white/10 p-3 backdrop-blur-md">
                <p className="text-[10px] uppercase tracking-wider text-teal-200">{k.lbl}</p>
                <p className="mt-0.5 font-mono-data text-lg font-bold">
                  {typeof k.val === 'number' ? <CountUpMetric value={k.val} /> : '—'}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Right Form Panel */}
        <div className="p-6 sm:p-10 lg:col-span-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-teal-700">
            Authentication
          </p>
          <h3 className="mt-1 text-2xl font-bold tracking-tight text-[#0F2942]">
            {mode === 'login' ? 'Sign in to your account' : 'Create researcher account'}
          </h3>

          {bootstrap?.first_user_becomes_admin && (
            <div className="mt-4 flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50 p-3 text-xs text-teal-950">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
              <p><strong>First-run setup:</strong> First registered user becomes <strong>Administrator</strong>. Subsequent users receive the <strong>Researcher</strong> role.</p>
            </div>
          )}

          <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(''); }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all ${mode === 'login' ? 'bg-white text-[#0F2942] shadow-sm' : 'text-slate-600'}`}
            >
              <LogIn className="h-3.5 w-3.5" /> Sign In
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(''); }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition-all ${mode === 'register' ? 'bg-white text-[#0F2942] shadow-sm' : 'text-slate-600'}`}
            >
              <UserPlus className="h-3.5 w-3.5" /> Register
            </button>
          </div>

          {notice && (
            <div className="animate-fade-in mt-4 flex items-start gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2.5 text-xs text-teal-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
              <span>{notice}</span>
            </div>
          )}

          {error && (
            <div className="animate-fade-in mt-4 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === 'login' ? (
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Username or Email</label>
                <input
                  required
                  type="text"
                  autoComplete="username"
                  value={form.identifier}
                  onChange={(e) => setForm({ ...form, identifier: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm transition-colors focus:border-teal-500 focus:bg-white focus:outline-none"
                  placeholder="admin or you@institution.org"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Username</label>
                  <input required type="text" autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm focus:border-teal-500 focus:bg-white focus:outline-none" placeholder="e.g. dr_sharma" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Email</label>
                  <input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm focus:border-teal-500 focus:bg-white focus:outline-none" placeholder="you@institution.org" />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">Full Name</label>
                  <input type="text" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm focus:border-teal-500 focus:bg-white focus:outline-none" placeholder="Optional" />
                </div>
              </>
            )}

            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Password</label>
              <div className="relative">
                <input
                  required
                  type={showPw ? 'text' : 'password'}
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  minLength={mode === 'register' ? 8 : 1}
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-3.5 pr-10 text-sm focus:border-teal-500 focus:bg-white focus:outline-none"
                  placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Your password'}
                />
                <button
                  type="button"
                  onClick={() => setShowPw((s) => !s)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-slate-700"
                  aria-label={showPw ? 'Hide password' : 'Show password'}
                >
                  {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#0F2942] px-4 py-3 text-sm font-semibold text-white transition-all hover:bg-[#163A5C] hover:shadow-md active:scale-[0.99] disabled:opacity-50"
            >
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4 text-teal-300" />}
              {mode === 'login' ? 'Sign In' : 'Create Account'}
            </button>
          </form>
        </div>
      </div>
    </AnimatedContent>
  );
}
