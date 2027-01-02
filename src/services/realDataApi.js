import axios from 'axios';
import {
  supaFetchLiveMicroorganisms,
  supaFetchCardGenes,
  supaFetchWhoGlass,
  supaFetchCdcMic,
  supaFetchLiveAmrAnalytics,
  supaFetchLiveAntibiotics,
  supaFetchRealAstRecords,
  supaFetchRealDatasetSummary,
  supaGenerateLiveReport,
  supaFetchLiveAstComparison,
} from './supabaseClient';

export const REAL_API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || ''
).replace(/\/$/, '');

const client = axios.create({
  baseURL: REAL_API_BASE_URL,
  timeout: 60000,
  headers: { Accept: 'application/json' },
});

function cleanParams(params = {}) {
  return Object.fromEntries(
    Object.entries(params).filter(
      ([, v]) => v !== undefined && v !== null && v !== '' && v !== 'all' && v !== false
    )
  );
}

export async function fetchRealHealth() {
  const { data } = await client.get('/api/v1/health');
  return data;
}

export async function fetchDatasetsStatus() {
  const { data } = await client.get('/api/v1/datasets/status');
  return data;
}

export async function refreshAllDatasets() {
  const { data } = await client.post('/api/v1/datasets/refresh', {}, { timeout: 60000 });
  return data;
}

export async function fetchRealDatasetSummary() {
  try {
    const { data } = await client.get('/api/v1/datasets/summary');
    if (data?.filter_options?.microorganisms?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchRealDatasetSummary();
}

export async function fetchLiveMicroorganisms(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/microorganisms', {
      params: cleanParams(filters),
    });
    if (data && Number(data.total_organisms) > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchLiveMicroorganisms(filters);
}

export async function fetchLiveMicroorganismProfile(idOrSlug) {
  const { data } = await client.get(`/api/v1/microorganisms/${encodeURIComponent(idOrSlug)}`);
  return data;
}

export async function fetchLiveAntibiotics(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/antibiotics', {
      params: cleanParams(filters),
    });
    if (data?.antibiotics?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchLiveAntibiotics(filters);
}

export async function fetchLiveAstComparison(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/ast/compare', {
      params: cleanParams(filters),
    });
    if (data?.rows?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchLiveAstComparison(filters);
}

export async function fetchLiveAmrAnalytics(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/amr/analytics', {
      params: cleanParams(filters),
    });
    if (data && Number(data.total_ast_records) > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchLiveAmrAnalytics(filters);
}

export async function generateLiveReport(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/reports/generate', {
      params: cleanParams(filters),
    });
    if (data && typeof data.total_observations === 'number') return data;
  } catch {
    // Fallback to Supabase
  }
  return supaGenerateLiveReport(filters);
}

export async function fetchRealAstRecords(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/ast/records', {
      params: cleanParams(filters),
    });
    if (data?.records?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchRealAstRecords(filters);
}

export async function fetchCardGenes(search = '', limit = 50) {
  try {
    const { data } = await client.get('/api/v1/genomic/card', {
      params: cleanParams({ search, limit }),
    });
    if (data?.records?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchCardGenes(search, limit);
}

export async function fetchWhoGlass(filters = {}) {
  try {
    const { data } = await client.get('/api/v1/surveillance/who-glass', {
      params: cleanParams(filters),
    });
    if (data?.records?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchWhoGlass(filters);
}

export async function fetchCdcMic(organismGroup = 'all') {
  try {
    const { data } = await client.get('/api/v1/surveillance/cdc-mic', {
      params: cleanParams({ organism_group: organismGroup, limit: 60 }),
    });
    if (data?.records?.length > 0) return data;
  } catch {
    // Fallback to Supabase
  }
  return supaFetchCdcMic(organismGroup);
}

export async function fetchMlEvaluation() {
  const { data } = await client.get('/api/v1/ml/evaluation');
  return data;
}

export async function triggerMlRetrain() {
  const { data } = await client.post('/api/v1/ml/train', {}, { timeout: 180000 });
  return data;
}

export async function runMlPrediction(payload) {
  const { data } = await client.post('/api/v1/ml/predict', payload);
  return data;
}

export function getDownloadUrl(filename) {
  return `${REAL_API_BASE_URL}/api/v1/downloads/${encodeURIComponent(filename)}`;
}
