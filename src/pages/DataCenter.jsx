import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts';
import {
  Database,
  RefreshCw,
  Play,
  Eye,
  Upload,
  History,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ExternalLink,
  RotateCcw,
  Ban,
  Clock,
  Lock,
  Layers,
  Activity,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  fetchDataCenterStats,
  fetchDataCenterSources,
  testSourceConnection,
  updateSourceConfig,
  previewSourceDataset,
  startDatasetImport,
  uploadDatasetFile,
  triggerLocalBackfill,
  fetchImportJobs,
  fetchImportJobRecords,
  cancelImportJob,
  retryFailedJob,
  reviewImportedRecord,
  fetchAuditLogs,
  fetchSyncLogs,
  runDueSyncsNow,
} from '../services/dataCenterApi';
import PageHeader from '../components/PageHeader';
import StatCard from '../components/StatCard';
import StatusBadge from '../components/StatusBadge';

const TABS = [
  { id: 'sources', label: 'Data Source Overview', icon: Database },
  { id: 'explorer', label: 'Dataset Explorer & Import', icon: Eye },
  { id: 'history', label: 'Import Progress & History', icon: History },
  { id: 'audit', label: 'Sync & Audit Logs', icon: ShieldCheck },
];

const STATUS_BADGE = {
  connected: 'teal',
  configured: 'teal',
  cached: 'navy',
  open_public_access: 'teal',
  completed: 'teal',
  completed_with_errors: 'Watch',
  running: 'navy',
  queued: 'navy',
  auth_required: 'Watch',
  credentials_missing: 'Watch',
  restricted: 'Reserve',
  degraded: 'Watch',
  failed: 'Reserve',
  unreachable: 'Reserve',
  cancelled: 'neutral',
  unknown: 'neutral',
};

const ORGANISM_GROUPS = ['all', 'Bacteria', 'Virus', 'Fungus', 'Yeast', 'Archaea', 'Parasite', 'Protozoa'];

export default function DataCenter() {
  const { user, isAdmin, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = useState('sources');
  const [stats, setStats] = useState(null);
  const [sources, setSources] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [syncLogs, setSyncLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);

  // Testing state
  const [testingId, setTestingId] = useState(null);
  const [syncingDue, setSyncingDue] = useState(false);

  // Explorer state
  const [selSource, setSelSource] = useState('ncbi');
  const [selDataset, setSelDataset] = useState('taxonomy');
  const [expQuery, setExpQuery] = useState('Escherichia coli');
  const [expGroup, setExpGroup] = useState('all');
  const [expLimit, setExpLimit] = useState(10);
  const [previewRows, setPreviewRows] = useState([]);
  const [selectedIdx, setSelectedIdx] = useState({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importing, setImporting] = useState(false);

  // File upload state
  const [uploadSource, setUploadSource] = useState('amr_package');
  const [uploadDatasetName, setUploadDatasetName] = useState('');
  const [uploadFile, setUploadFile] = useState(null);
  const [uploading, setUploading] = useState(false);

  // Job inspection state
  const [inspectJob, setInspectJob] = useState(null);
  const [jobRecords, setJobRecords] = useState([]);
  const [jobRecordFilter, setJobRecordFilter] = useState('all');

  const notify = (type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 6000);
  };

  const loadOverview = useCallback(async () => {
    try {
      const [st, src] = await Promise.all([fetchDataCenterStats(), fetchDataCenterSources()]);
      setStats(st);
      setSources(src.sources || []);
    } catch (err) {
      notify('error', `Failed to load Data Center status: ${err.response?.data?.detail || err.message}`);
    } finally {
      setLoading(false);
    }
  }, []);

  const loadJobs = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await fetchImportJobs(50);
      setJobs(res.jobs || []);
    } catch {
      // ignore if unauthorized
    }
  }, [isAdmin]);

  const loadLogs = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const [a, s] = await Promise.all([fetchAuditLogs(80), fetchSyncLogs(40)]);
      setAuditLogs(a.logs || []);
      setSyncLogs(s.logs || []);
    } catch {
      // ignore
    }
  }, [isAdmin]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (isAdmin) {
      loadJobs();
      loadLogs();
    }
  }, [isAdmin, loadJobs, loadLogs]);

  // Live polling when any job is running or queued
  useEffect(() => {
    if (!isAdmin) return;
    const hasActive = jobs.some((j) => j.status === 'running' || j.status === 'queued');
    if (!hasActive) return;
    const timer = setInterval(() => {
      loadJobs();
      loadOverview();
    }, 2000);
    return () => clearInterval(timer);
  }, [isAdmin, jobs, loadJobs, loadOverview]);

  // Update selected dataset when source changes
  const activeSourceObj = sources.find((s) => s.id === selSource);
  useEffect(() => {
    if (activeSourceObj?.datasets?.length) {
      if (!activeSourceObj.datasets.some((d) => d.id === selDataset)) {
        setSelDataset(activeSourceObj.datasets[0].id);
      }
    }
  }, [activeSourceObj, selDataset]);

  const handleTest = async (sourceId) => {
    setTestingId(sourceId);
    try {
      const res = await testSourceConnection(sourceId);
      notify(res.status === 'connected' ? 'success' : 'info', `${sourceId}: ${res.message}`);
      await loadOverview();
    } catch (err) {
      notify('error', `Test failed for ${sourceId}: ${err.response?.data?.detail || err.message}`);
    } finally {
      setTestingId(null);
    }
  };

  const handleScheduleChange = async (sourceId, sync_schedule) => {
    try {
      await updateSourceConfig(sourceId, { sync_schedule });
      notify('success', `Updated ${sourceId} schedule to "${sync_schedule}".`);
      await loadOverview();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handleToggleEnabled = async (sourceId, enabled) => {
    try {
      await updateSourceConfig(sourceId, { enabled: !enabled });
      notify('success', `${sourceId} ${!enabled ? 'enabled' : 'disabled'}.`);
      await loadOverview();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handlePreview = async () => {
    setPreviewLoading(true);
    setPreviewRows([]);
    setSelectedIdx({});
    try {
      const res = await previewSourceDataset(selSource, {
        dataset_id: selDataset,
        query: expQuery,
        organism_group: expGroup,
        limit: Math.min(Number(expLimit) || 10, 50),
      });
      setPreviewRows(res.records || []);
      notify('success', `Retrieved ${res.count} preview records from ${selSource}/${selDataset}.`);
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleImportDataset = async (onlySelected = false) => {
    setImporting(true);
    try {
      const picked = onlySelected
        ? previewRows.filter((_, i) => selectedIdx[i])
        : null;
      if (onlySelected && (!picked || picked.length === 0)) {
        notify('error', 'Select at least one previewed record to import.');
        setImporting(false);
        return;
      }
      const res = await startDatasetImport({
        source_id: selSource,
        dataset_id: selDataset,
        query: expQuery,
        organism_group: expGroup === 'all' ? null : expGroup,
        limit: Number(expLimit) || 25,
        selected_records: picked,
      });
      notify('success', `Background import job queued (${res.job_id.slice(0, 8)}…).`);
      setActiveTab('history');
      await loadJobs();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    } finally {
      setImporting(false);
    }
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!uploadFile) {
      notify('error', 'Choose a CSV, TSV, JSON, XLSX, Parquet, or ZIP file first.');
      return;
    }
    setUploading(true);
    try {
      const res = await uploadDatasetFile(uploadSource, uploadDatasetName, uploadFile);
      notify('success', `File import queued for ${res.filename} (${res.job_id.slice(0, 8)}…).`);
      setUploadFile(null);
      setUploadDatasetName('');
      setActiveTab('history');
      await loadJobs();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    } finally {
      setUploading(false);
    }
  };

  const handleBackfill = async () => {
    try {
      await triggerLocalBackfill();
      notify('success', 'Queued non-destructive backfill of existing local BV-BRC & CARD tables.');
      setActiveTab('history');
      await loadJobs();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handleInspectJob = async (job, status = 'all') => {
    setInspectJob(job);
    setJobRecordFilter(status);
    try {
      const res = await fetchImportJobRecords(job.id, status, 100);
      setJobRecords(res.records || []);
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handleCancelJob = async (jobId) => {
    try {
      await cancelImportJob(jobId);
      notify('info', 'Cancellation signal sent.');
      await loadJobs();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handleRetryFailed = async (jobId) => {
    try {
      const res = await retryFailedJob(jobId);
      notify('success', `Retry job queued (${res.retry_job_id.slice(0, 8)}…).`);
      await loadJobs();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handleReviewRecord = async (recordId, qualityState) => {
    try {
      await reviewImportedRecord(recordId, qualityState, `Reviewed by ${user?.username}`);
      notify('success', `Marked record #${recordId} as ${qualityState}.`);
      if (inspectJob) await handleInspectJob(inspectJob, jobRecordFilter);
      await loadOverview();
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    }
  };

  const handleRunDueSyncs = async () => {
    setSyncingDue(true);
    try {
      const res = await runDueSyncsNow();
      notify('success', `Checked ${res.results?.length || 0} scheduled data sources.`);
      await Promise.all([loadOverview(), loadLogs()]);
    } catch (err) {
      notify('error', err.response?.data?.detail || err.message);
    } finally {
      setSyncingDue(false);
    }
  };

  if (loading || authLoading) {
    return (
      <div className="flex h-64 items-center justify-center gap-2 text-sm text-slate-500">
        <Loader2 className="h-5 w-5 animate-spin text-teal-600" />
        Loading Microorganism Data Center…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Administration & Data Acquisition"
        title="Microorganism Data Center"
        description="Connect to legitimate global scientific providers, preview records, validate & standardize taxonomy, stage raw payloads immutably, and import directly into the centralized database."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => { loadOverview(); loadJobs(); loadLogs(); }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0F2942] hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh Status
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={handleBackfill}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
              >
                <Layers className="h-3.5 w-3.5 text-teal-300" /> Index Existing Local DB
              </button>
            )}
          </div>
        }
      />

      {!isAdmin && (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <p className="font-bold">Read-Only Overview ({user ? `Signed in as ${user.role}` : 'Not signed in'})</p>
              <p className="mt-0.5">
                Administrator permissions are required to test connections, preview/import datasets, manage sync schedules, upload files, or view audit logs.
              </p>
            </div>
          </div>
          <Link to="/login" className="shrink-0 rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white">
            {user ? 'Account' : 'Sign In'}
          </Link>
        </div>
      )}

      {toast && (
        <div
          className={`flex items-start gap-2 rounded-lg border px-4 py-3 text-xs font-medium ${
            toast.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-900'
              : toast.type === 'info'
                ? 'border-sky-200 bg-sky-50 text-sky-900'
                : 'border-teal-200 bg-teal-50 text-teal-900'
          }`}
        >
          {toast.type === 'error' ? <AlertTriangle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
          <span>{toast.message}</span>
        </div>
      )}

      {/* Compact Scientific Hero Strip */}
      <div className="relative overflow-hidden rounded-2xl border border-slate-200 bg-[#081829] px-6 py-5 text-white">
        <img
          src="/images/cat-genome.jpg"
          alt="DNA double helix molecular model (Public domain)"
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover opacity-25"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#081829]/95 via-[#0F2942]/80 to-[#0F766E]/45" />
        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-teal-300">
              Global Acquisition Engine · Live Status
            </p>
            <p className="mt-0.5 text-sm font-semibold text-white">
              Multi-format import pipeline (REST · Parquet · CSV · TSV · JSON · XLSX · ZIP) with immutable raw staging
            </p>
          </div>
          <Link to="/explorer" className="rounded-lg border border-white/25 bg-white/10 px-3.5 py-1.5 text-xs font-semibold text-white backdrop-blur-sm hover:bg-white/20">
            Open Global Explorer →
          </Link>
        </div>
      </div>

      {/* Live Database KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Unique Microorganisms"
          value={(stats?.unique_microorganisms || 0).toLocaleString()}
          numericValue={stats?.unique_microorganisms || 0}
          subtext={`Synonyms: ${(stats?.synonyms || 0).toLocaleString()} · Strains: ${(stats?.strains || 0).toLocaleString()}`}
          icon={Database}
          tone="navy"
          tag="Canonical"
        />
        <StatCard
          label="Genome Metadata"
          value={(stats?.genomes || 0).toLocaleString()}
          numericValue={stats?.genomes || 0}
          subtext="Selective metadata (no bloat)"
          icon={Layers}
          tone="teal"
          tag="Genomes"
        />
        <StatCard
          label="AMR Records (Unified)"
          value={(stats?.amr_records || 0).toLocaleString()}
          numericValue={stats?.amr_records || 0}
          subtext={`Phenotypic: ${stats?.amr_by_evidence_type?.phenotypic || 0} · Ontology: ${stats?.amr_by_evidence_type?.reference_ontology || 0}`}
          icon={ShieldCheck}
          tone="blue"
          tag="AMR"
        />
        <StatCard
          label="Staged Raw Records"
          value={(stats?.imported_records || 0).toLocaleString()}
          numericValue={stats?.imported_records || 0}
          subtext={`${sources.length} providers · ${stats?.import_jobs || 0} jobs`}
          icon={Activity}
          tone="amber"
          tag="Live"
        />
      </div>

      {/* Live Visual Breakdown Charts */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="v3-card pitch-chart-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0F2942]">Canonical Taxa by Organism Group</h3>
              <p className="text-[11px] text-slate-500">Real counts from microorganisms table</p>
            </div>
            <StatusBadge label="Live DB" variant="teal" />
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={Object.entries(stats?.by_organism_group || {}).map(([name, count]) => ({ name, count }))} margin={{ top: 4, right: 12, left: -10, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" interval={0} tick={{ fill: '#334155', fontSize: 10.5, fontWeight: 500 }} angle={-18} textAnchor="end" height={44} />
                <YAxis tick={{ fill: '#475569', fontSize: 11 }} />
                <Tooltip formatter={(v) => [`${Number(v).toLocaleString()} canonical taxa`, 'Imported']} contentStyle={{ borderRadius: '8px', fontSize: '12px' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  {Object.keys(stats?.by_organism_group || {}).map((k, idx) => (
                    <Cell key={k} fill={['#0F2942', '#0D9488', '#0284C7', '#0F766E', '#1D4B7A', '#0369A1', '#475569', '#64748B'][idx % 8]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="v3-card pitch-chart-card p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-[#0F2942]">AMR Records by Evidence Category</h3>
              <p className="text-[11px] text-slate-500">Phenotypic AST strictly separated from reference ontology</p>
            </div>
            <StatusBadge label="Validated" variant="navy" />
          </div>
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={Object.entries(stats?.amr_by_evidence_type || {}).map(([name, count]) => ({ name: name.replace('_', ' '), count }))} margin={{ top: 4, right: 12, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fill: '#475569', fontSize: 11 }} />
                <YAxis tick={{ fill: '#475569', fontSize: 11 }} />
                <Tooltip contentStyle={{ borderRadius: '8px', fontSize: '12px' }} />
                <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                  <Cell fill="#0D9488" />
                  <Cell fill="#0F2942" />
                  <Cell fill="#0284C7" />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setActiveTab(id)}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold sm:text-sm ${
              activeTab === id ? 'bg-[#0F2942] text-white' : 'border border-slate-200 bg-white text-slate-600 hover:border-teal-400'
            }`}
          >
            <Icon className={`h-4 w-4 ${activeTab === id ? 'text-teal-300' : 'text-slate-400'}`} />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: DATA SOURCE OVERVIEW */}
      {activeTab === 'sources' && (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="custom-scrollbar overflow-x-auto">
            <table className="w-full min-w-[1060px] text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Provider</th>
                  <th className="px-4 py-3">Connection</th>
                  <th className="px-4 py-3">Auth</th>
                  <th className="px-4 py-3 text-right">Imported</th>
                  <th className="px-4 py-3 text-right">Failed</th>
                  <th className="px-4 py-3">Sync Schedule</th>
                  <th className="px-4 py-3">Last Sync / Error</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sources.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 max-w-[260px]">
                      <a href={s.provider_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-[#0F2942] hover:text-teal-700">
                        {s.provider_name} <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                      <p className="mt-0.5 text-[10px] text-slate-500">{s.access_method} · {s.license}</p>
                      <p className="text-[10px] text-slate-400">{s.import_capability}</p>
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge label={s.connection_status} variant={STATUS_BADGE[s.connection_status] || 'neutral'} />
                      {s.available_records_reported != null && (
                        <p className="mt-1 font-mono-data text-[10px] text-slate-400">
                          Avail: {Number(s.available_records_reported).toLocaleString()}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge label={(s.auth_status || 'unknown').replaceAll('_', ' ')} variant={STATUS_BADGE[s.auth_status] || 'neutral'} />
                      {s.auth_env_vars && <p className="mt-1 font-mono-data text-[10px] text-slate-400">{s.auth_env_vars}</p>}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-data font-bold text-[#0F2942]">
                      {(s.imported_records_count || 0).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-data text-rose-700">
                      {(s.failed_records_count || 0).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      {isAdmin ? (
                        <select
                          value={s.sync_schedule}
                          onChange={(e) => handleScheduleChange(s.id, e.target.value)}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]"
                        >
                          <option value="manual">Manual</option>
                          <option value="daily">Daily</option>
                          <option value="weekly">Weekly</option>
                          <option value="monthly">Monthly</option>
                        </select>
                      ) : (
                        <span className="capitalize text-slate-600">{s.sync_schedule}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 max-w-[210px]">
                      <p className="font-mono-data text-[10px] text-slate-500">
                        {s.last_successful_sync ? s.last_successful_sync.slice(0, 19).replace('T', ' ') : 'Never synced'}
                      </p>
                      {s.last_error && <p className="mt-0.5 line-clamp-2 text-[10px] text-rose-600">{s.last_error}</p>}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        {s.has_connector && isAdmin && (
                          <button
                            type="button"
                            disabled={testingId === s.id}
                            onClick={() => handleTest(s.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F2942] hover:border-teal-400 disabled:opacity-50"
                          >
                            {testingId === s.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                            Test
                          </button>
                        )}
                        {s.has_connector && isAdmin && (
                          <button
                            type="button"
                            onClick={() => { setSelSource(s.id); setActiveTab('explorer'); }}
                            className="inline-flex items-center gap-1 rounded bg-[#0F2942] px-2 py-1 text-[11px] font-semibold text-white hover:bg-[#163A5C]"
                          >
                            Import
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => handleToggleEnabled(s.id, !!s.enabled)}
                            className={`rounded px-2 py-1 text-[10px] font-semibold ${s.enabled ? 'bg-teal-50 text-teal-800' : 'bg-slate-100 text-slate-500'}`}
                          >
                            {s.enabled ? 'ON' : 'OFF'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: DATASET EXPLORER & DIRECT IMPORT */}
      {activeTab === 'explorer' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-base font-bold text-[#0F2942]">Live Provider Dataset Explorer</h3>
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Provider</label>
                <select
                  value={selSource}
                  onChange={(e) => setSelSource(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                >
                  {sources.filter((s) => s.has_connector).map((s) => (
                    <option key={s.id} value={s.id}>{s.provider_name}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Dataset</label>
                <select
                  value={selDataset}
                  onChange={(e) => setSelDataset(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                >
                  {(activeSourceObj?.datasets || []).map((d) => (
                    <option key={d.id} value={d.id}>{d.name}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Search / Taxon ID</label>
                <input
                  type="text"
                  value={expQuery}
                  onChange={(e) => setExpQuery(e.target.value)}
                  placeholder="e.g. Candida auris or 562"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Group</label>
                <select
                  value={expGroup}
                  onChange={(e) => setExpGroup(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                >
                  {ORGANISM_GROUPS.map((g) => (
                    <option key={g} value={g}>{g === 'all' ? 'All Groups' : g}</option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-1">
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Limit</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={expLimit}
                  onChange={(e) => setExpLimit(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                disabled={!isAdmin || previewLoading}
                onClick={handlePreview}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-[#0F2942] hover:bg-slate-50 disabled:opacity-50"
              >
                {previewLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
                Preview Dataset
              </button>
              <button
                type="button"
                disabled={!isAdmin || importing || Object.values(selectedIdx).filter(Boolean).length === 0}
                onClick={() => handleImportDataset(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                Import Selected ({Object.values(selectedIdx).filter(Boolean).length})
              </button>
              <button
                type="button"
                disabled={!isAdmin || importing}
                onClick={() => handleImportDataset(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50"
              >
                {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5 text-teal-300" />}
                Import Dataset (Background Job)
              </button>
            </div>

            {previewRows.length > 0 && (
              <div className="overflow-hidden rounded-lg border border-slate-200">
                <div className="custom-scrollbar overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2.5">Pick</th>
                        <th className="px-3 py-2.5">External ID</th>
                        <th className="px-3 py-2.5">Scientific Name</th>
                        <th className="px-3 py-2.5">Tax ID</th>
                        <th className="px-3 py-2.5">Domain / Rank</th>
                        <th className="px-3 py-2.5">Strain / Genomes / AMR</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {previewRows.map((row, i) => (
                        <tr key={row.external_record_id || i} className="hover:bg-slate-50">
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={!!selectedIdx[i]}
                              onChange={(e) => setSelectedIdx({ ...selectedIdx, [i]: e.target.checked })}
                            />
                          </td>
                          <td className="px-3 py-2 font-mono-data text-[11px] text-teal-700">{row.external_record_id}</td>
                          <td className="px-3 py-2 font-semibold italic text-[#0F2942]">{row.scientific_name || row.resistance_gene || '—'}</td>
                          <td className="px-3 py-2 font-mono-data">{row.taxonomy_id || '—'}</td>
                          <td className="px-3 py-2 text-slate-600">{row.domain || '—'} / {row.rank || '—'}</td>
                          <td className="px-3 py-2 text-slate-600">
                            {row.strain_name ? `Strain: ${row.strain_name} ` : ''}
                            {row.genomes?.length ? `Genomes: ${row.genomes.length} ` : ''}
                            {row.amr_records?.length ? `AMR: ${row.amr_records.length}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>

          {/* Direct File Upload Import */}
          <form onSubmit={handleUpload} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h3 className="flex items-center gap-2 text-base font-bold text-[#0F2942]">
                <Upload className="h-4 w-4 text-teal-600" /> Direct Dataset File Import
              </h3>
              <p className="text-xs text-slate-500">
                Upload real datasets in <strong>CSV, TSV, JSON, Excel (.xlsx), Parquet (.parquet), or ZIP</strong> format (e.g., AMR for R microorganisms, EMBL-EBI AMR Portal Parquet, ICTV MSL, licensed MycoBank exports). Max 50 MB.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Source Attribution</label>
                <select value={uploadSource} onChange={(e) => setUploadSource(e.target.value)} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  {sources.filter((s) => s.has_connector).map((s) => (
                    <option key={s.id} value={s.id}>{s.provider_name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">Dataset Label</label>
                <input
                  type="text"
                  value={uploadDatasetName}
                  onChange={(e) => setUploadDatasetName(e.target.value)}
                  placeholder="e.g. AMR_microorganisms_v1"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-500">File</label>
                <input
                  type="file"
                  accept=".csv,.tsv,.tab,.json,.ndjson,.xlsx,.xls,.parquet,.zip"
                  onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={!isAdmin || uploading || !uploadFile}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0F2942] px-4 py-2 text-xs font-semibold text-white hover:bg-[#163A5C] disabled:opacity-50"
            >
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5 text-teal-300" />}
              Validate, Stage &amp; Import File
            </button>
          </form>
        </div>
      )}

      {/* TAB 3: IMPORT PROGRESS & HISTORY */}
      {activeTab === 'history' && (
        <div className="space-y-5">
          {!isAdmin ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Sign in as an Administrator to inspect import jobs and retry failed records.
            </div>
          ) : (
            <>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="custom-scrollbar overflow-x-auto">
                  <table className="w-full min-w-[980px] text-left text-xs">
                    <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-3">Provider / Dataset</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 w-44">Progress</th>
                        <th className="px-4 py-3 text-right">OK / Dup / Fail</th>
                        <th className="px-4 py-3">Started</th>
                        <th className="px-4 py-3">Operation / Error</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {jobs.length === 0 ? (
                        <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-500">No import jobs recorded yet.</td></tr>
                      ) : jobs.map((j) => (
                        <tr key={j.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3">
                            <p className="font-bold text-[#0F2942]">{j.source_id} / {j.dataset_name}</p>
                            <p className="font-mono-data text-[10px] text-slate-400">{j.id.slice(0, 8)} · by {j.initiated_by}</p>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge label={j.status} variant={STATUS_BADGE[j.status] || 'neutral'} />
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                                <div className="h-full bg-teal-600 transition-all" style={{ width: `${Math.min(100, j.progress_pct || 0)}%` }} />
                              </div>
                              <span className="font-mono-data text-[10px] font-semibold">{Math.round(j.progress_pct || 0)}%</span>
                            </div>
                            <p className="mt-0.5 text-[10px] text-slate-400">{j.processed_records}/{j.total_records}</p>
                          </td>
                          <td className="px-4 py-3 text-right font-mono-data">
                            <span className="text-teal-700 font-semibold">{j.successful_records}</span> /{' '}
                            <span className="text-slate-500">{j.duplicate_records}</span> /{' '}
                            <span className="text-rose-700 font-semibold">{j.failed_records}</span>
                          </td>
                          <td className="px-4 py-3 font-mono-data text-[10px] text-slate-500">
                            {j.started_at?.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="px-4 py-3 max-w-[220px]">
                            <p className="truncate text-[11px] text-slate-600">{j.current_operation || '—'}</p>
                            {j.error_summary && <p className="truncate text-[10px] text-rose-600">{j.error_summary}</p>}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex gap-1.5">
                              <button type="button" onClick={() => handleInspectJob(j, 'all')} className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F2942] hover:border-teal-400">
                                Records
                              </button>
                              {(j.status === 'running' || j.status === 'queued') && (
                                <button type="button" onClick={() => handleCancelJob(j.id)} className="inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">
                                  <Ban className="h-3 w-3" /> Cancel
                                </button>
                              )}
                              {j.failed_records > 0 && j.status !== 'running' && (
                                <button type="button" onClick={() => handleRetryFailed(j.id)} className="inline-flex items-center gap-1 rounded bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-900">
                                  <RotateCcw className="h-3 w-3" /> Retry
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {inspectJob && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-bold text-[#0F2942]">
                        Staged Records — {inspectJob.source_id} / {inspectJob.dataset_name}
                      </h4>
                      <p className="text-[11px] text-slate-500">Review quality flags, verify records, or inspect validation errors.</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={jobRecordFilter}
                        onChange={(e) => handleInspectJob(inspectJob, e.target.value)}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-xs"
                      >
                        <option value="all">All Statuses</option>
                        <option value="imported">Imported</option>
                        <option value="duplicate">Duplicate</option>
                        <option value="needs_review">Needs Review</option>
                        <option value="failed">Failed</option>
                        <option value="rejected">Rejected</option>
                      </select>
                      <button type="button" onClick={() => setInspectJob(null)} className="text-xs text-slate-500 hover:underline">Close</button>
                    </div>
                  </div>
                  <div className="custom-scrollbar overflow-x-auto">
                    <table className="w-full min-w-[760px] text-left text-xs">
                      <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                        <tr>
                          <th className="px-3 py-2">External ID</th>
                          <th className="px-3 py-2">Status</th>
                          <th className="px-3 py-2">Quality State</th>
                          <th className="px-3 py-2">Validation / Conflicts</th>
                          <th className="px-3 py-2 text-right">Curator Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {jobRecords.map((r) => (
                          <tr key={r.id}>
                            <td className="px-3 py-2 font-mono-data text-[11px] text-teal-700">
                              {r.external_record_id}
                              {r.microorganism_id && (
                                <Link to={`/explorer/${r.microorganism_id}`} className="ml-2 text-[10px] text-[#0F2942] underline">view</Link>
                              )}
                            </td>
                            <td className="px-3 py-2">{r.import_status}</td>
                            <td className="px-3 py-2"><StatusBadge label={r.quality_state} variant={r.quality_state === 'Verified' ? 'teal' : r.quality_state === 'Conflicting' || r.quality_state === 'Rejected' ? 'Reserve' : 'Watch'} /></td>
                            <td className="px-3 py-2 max-w-[300px] text-[11px] text-slate-600">{Array.isArray(r.validation_errors) ? r.validation_errors.join('; ') : '—'}</td>
                            <td className="px-3 py-2 text-right whitespace-nowrap space-x-1">
                              <button type="button" onClick={() => handleReviewRecord(r.id, 'Verified')} className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800 hover:bg-teal-100">Verify</button>
                              <button type="button" onClick={() => handleReviewRecord(r.id, 'Needs review')} className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100">Flag</button>
                              <button type="button" onClick={() => handleReviewRecord(r.id, 'Rejected')} className="rounded bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-800 hover:bg-rose-100">Reject</button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 4: SYNC & AUDIT LOGS */}
      {activeTab === 'audit' && (
        <div className="space-y-6">
          {!isAdmin ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Administrator role required to view synchronization and audit logs.
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-base font-bold text-[#0F2942]">
                  <Clock className="h-4 w-4 text-teal-600" /> Scheduled Synchronization Log
                </h3>
                <button
                  type="button"
                  disabled={syncingDue}
                  onClick={handleRunDueSyncs}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {syncingDue ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                  Run Scheduled Sync Checks Now
                </button>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-4 py-2.5">Schedule</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Time</th>
                      <th className="px-4 py-2.5">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {syncLogs.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-500">No scheduled sync runs yet. Set a provider schedule above and trigger a check.</td></tr>
                    ) : syncLogs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-2 font-semibold text-[#0F2942]">{l.source_id}</td>
                        <td className="px-4 py-2 capitalize">{l.schedule_type}</td>
                        <td className="px-4 py-2"><StatusBadge label={l.status} variant={STATUS_BADGE[l.status] || 'neutral'} /></td>
                        <td className="px-4 py-2 font-mono-data text-[10px] text-slate-500">{l.started_at?.slice(0, 19).replace('T', ' ')}</td>
                        <td className="px-4 py-2 text-slate-600">{l.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h3 className="text-base font-bold text-[#0F2942]">Audit Trail</h3>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <div className="custom-scrollbar overflow-x-auto">
                  <table className="w-full min-w-[780px] text-left text-xs">
                    <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                      <tr>
                        <th className="px-4 py-2.5">Timestamp</th>
                        <th className="px-4 py-2.5">Actor</th>
                        <th className="px-4 py-2.5">Action</th>
                        <th className="px-4 py-2.5">Source</th>
                        <th className="px-4 py-2.5">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {auditLogs.map((a) => (
                        <tr key={a.id}>
                          <td className="px-4 py-2 font-mono-data text-[10px] text-slate-500">{a.created_at?.slice(0, 19).replace('T', ' ')}</td>
                          <td className="px-4 py-2 font-semibold text-[#0F2942]">{a.actor}</td>
                          <td className="px-4 py-2 font-mono-data text-[11px] text-teal-700">{a.action}</td>
                          <td className="px-4 py-2">{a.source_id || '—'}</td>
                          <td className="px-4 py-2 max-w-[320px] truncate text-[11px] text-slate-600">{JSON.stringify(a.details)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
