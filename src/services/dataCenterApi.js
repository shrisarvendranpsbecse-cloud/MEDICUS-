import axios from 'axios';
import {
  supaFetchDataCenterStats,
  supaFetchDataCenterSources,
  supaFetchImportJobs,
  supaFetchExplorerFacets,
  supaFetchExplorerMicroorganisms,
  supaFetchExplorerOrganismDetail,
  supaFetchExplorerAmrOntology,
  supaFetchBootstrapStatus,
  supaRegisterUser,
  supaLoginUser,
  supaFetchMe,
} from './supabaseClient';

export const DC_API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || ''
).replace(/\/$/, '');

const TOKEN_KEY = 'mi_auth_token';

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage failures
  }
}

const dcClient = axios.create({
  baseURL: DC_API_BASE_URL,
  timeout: 45000,
  headers: { Accept: 'application/json' },
});

dcClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

function cleanParams(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== 'all')
  );
}

// Auth with automatic Supabase Auth fallback
export async function fetchBootstrapStatus() {
  try {
    const { data } = await dcClient.get('/api/v1/auth/bootstrap-status');
    if (data && typeof data.first_user_becomes_admin === 'boolean') return data;
  } catch {
    // Fallback to Supabase Auth
  }
  return supaFetchBootstrapStatus();
}
export async function registerUser(payload) {
  try {
    const { data } = await dcClient.post('/api/v1/auth/register', payload);
    if (data?.user) return data;
  } catch (err) {
    if (err?.response?.status && err.response.status < 500 && err.response.status !== 404) {
      throw err;
    }
  }
  return supaRegisterUser(payload);
}
export async function loginUser(payload) {
  try {
    const { data } = await dcClient.post('/api/v1/auth/login', payload);
    if (data?.access_token) return data;
  } catch (err) {
    if (err?.response?.status && err.response.status < 500 && err.response.status !== 404) {
      throw err;
    }
  }
  return supaLoginUser(payload);
}
export async function fetchMe() {
  try {
    const { data } = await dcClient.get('/api/v1/auth/me');
    if (data?.user) return data;
  } catch {
    // Fallback to Supabase Auth
  }
  const token = getStoredToken();
  if (!token) throw new Error('Not signed in');
  return supaFetchMe(token);
}

// Data Center (Admin + stats) with automatic Supabase fallback
export async function fetchDataCenterStats() {
  try {
    const { data } = await dcClient.get('/api/v1/datacenter/stats');
    if (data && Number(data.unique_microorganisms) > 0) return data;
  } catch {
    // Fallback to Supabase PostgreSQL when Render backend is offline or unseeded
  }
  return supaFetchDataCenterStats();
}
export async function fetchDataCenterSources() {
  try {
    const { data } = await dcClient.get('/api/v1/datacenter/sources');
    if (data?.sources?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchDataCenterSources();
}
export async function testSourceConnection(sourceId) {
  const { data } = await dcClient.post(`/api/v1/datacenter/sources/${encodeURIComponent(sourceId)}/test`);
  return data;
}
export async function updateSourceConfig(sourceId, payload) {
  const { data } = await dcClient.patch(`/api/v1/datacenter/sources/${encodeURIComponent(sourceId)}/config`, payload);
  return data;
}
export async function fetchSourceDatasets(sourceId) {
  const { data } = await dcClient.get(`/api/v1/datacenter/sources/${encodeURIComponent(sourceId)}/datasets`);
  return data;
}
export async function previewSourceDataset(sourceId, params) {
  const { data } = await dcClient.get(`/api/v1/datacenter/sources/${encodeURIComponent(sourceId)}/preview`, {
    params: cleanParams(params),
    timeout: 60000,
  });
  return data;
}
export async function startDatasetImport(payload) {
  const { data } = await dcClient.post('/api/v1/datacenter/imports/start', payload);
  return data;
}
export async function uploadDatasetFile(sourceId, datasetName, file) {
  const form = new FormData();
  form.append('source_id', sourceId);
  form.append('dataset_name', datasetName || file.name);
  form.append('file', file);
  const { data } = await dcClient.post('/api/v1/datacenter/imports/upload', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 120000,
  });
  return data;
}
export async function triggerLocalBackfill() {
  const { data } = await dcClient.post('/api/v1/datacenter/imports/backfill-local');
  return data;
}
export async function fetchImportJobs(limit = 40) {
  try {
    const { data } = await dcClient.get('/api/v1/datacenter/imports/jobs', { params: { limit } });
    if (data?.jobs?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchImportJobs(limit);
}
export async function fetchImportJobRecords(jobId, status = 'all', limit = 100) {
  const { data } = await dcClient.get(`/api/v1/datacenter/imports/jobs/${encodeURIComponent(jobId)}/records`, {
    params: cleanParams({ status, limit }),
  });
  return data;
}
export async function cancelImportJob(jobId) {
  const { data } = await dcClient.post(`/api/v1/datacenter/imports/jobs/${encodeURIComponent(jobId)}/cancel`);
  return data;
}
export async function retryFailedJob(jobId) {
  const { data } = await dcClient.post(`/api/v1/datacenter/imports/jobs/${encodeURIComponent(jobId)}/retry-failed`);
  return data;
}
export async function reviewImportedRecord(recordId, qualityState, notes = '') {
  const { data } = await dcClient.post(`/api/v1/datacenter/imports/records/${recordId}/review`, {
    quality_state: qualityState,
    notes,
  });
  return data;
}
export async function fetchAuditLogs(limit = 80) {
  const { data } = await dcClient.get('/api/v1/datacenter/audit-logs', { params: { limit } });
  return data;
}
export async function fetchSyncLogs(limit = 40) {
  const { data } = await dcClient.get('/api/v1/datacenter/sync-logs', { params: { limit } });
  return data;
}
export async function runDueSyncsNow() {
  const { data } = await dcClient.post('/api/v1/datacenter/sync/run-due', {}, { timeout: 90000 });
  return data;
}

// Researcher Explorer with automatic Supabase fallback
export async function fetchExplorerFacets() {
  try {
    const { data } = await dcClient.get('/api/v1/explorer/facets');
    if (data?.sources?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchExplorerFacets();
}
export async function fetchExplorerMicroorganisms(params = {}) {
  try {
    const { data } = await dcClient.get('/api/v1/explorer/microorganisms', {
      params: cleanParams(params),
    });
    if (data && Number(data.total) > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchExplorerMicroorganisms(params);
}
export async function fetchExplorerOrganismDetail(id) {
  try {
    const { data } = await dcClient.get(`/api/v1/explorer/microorganisms/${encodeURIComponent(id)}`);
    if (data?.organism) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchExplorerOrganismDetail(id);
}
export async function fetchExplorerAmrOntology(q = '', limit = 60) {
  try {
    const { data } = await dcClient.get('/api/v1/explorer/amr-ontology', {
      params: cleanParams({ q, limit }),
    });
    if (data && Number(data.total) > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchExplorerAmrOntology(q, limit);
}
export function getExplorerExportUrl(format, params = {}) {
  const qs = new URLSearchParams({ format, ...cleanParams(params) }).toString();
  return `${DC_API_BASE_URL}/api/v1/explorer/export?${qs}`;
}
