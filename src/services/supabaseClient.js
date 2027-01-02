import axios from 'axios';

export const SUPABASE_URL = (
  import.meta.env.VITE_SUPABASE_URL || 'https://jrxqxmgdtqkvlwhzdrws.supabase.co'
).replace(/\/$/, '');

export const SUPABASE_PUBLISHABLE_KEY =
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_gPJHoKlItV-vvh8J2fMENg_dx3oOvJR';

const supaHttp = axios.create({
  baseURL: `${SUPABASE_URL}/rest/v1`,
  timeout: 25000,
  headers: {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    Accept: 'application/json',
  },
});

export async function supaRpc(fnName, body = {}) {
  const { data } = await supaHttp.post(`/rpc/${fnName}`, body);
  return data;
}

export async function supaSelect(table, params = {}, { count = false, rangeStart, rangeEnd } = {}) {
  const headers = {};
  if (count) headers.Prefer = 'count=exact';
  const queryParams = { ...params };
  if (rangeStart !== undefined && rangeEnd !== undefined) {
    queryParams.offset = rangeStart;
    queryParams.limit = rangeEnd - rangeStart + 1;
  }
  const res = await supaHttp.get(`/${table}`, { params: queryParams, headers });
  let total = null;
  const cr = res.headers['content-range'];
  if (cr && cr.includes('/')) {
    const t = cr.split('/')[1];
    if (t && t !== '*') total = Number(t);
  }
  return { rows: Array.isArray(res.data) ? res.data : [], total };
}

export async function supaFetchBootstrapStatus() {
  return { first_user_becomes_admin: false, registration_open: true };
}

function mapSupaUser(u) {
  if (!u) return null;
  const meta = u.user_metadata || {};
  const appMeta = u.app_metadata || {};
  return {
    id: u.id,
    email: u.email || '',
    username: meta.username || (u.email ? u.email.split('@')[0] : 'researcher'),
    full_name: meta.full_name || '',
    role: appMeta.role === 'admin' ? 'admin' : 'researcher',
  };
}

export async function supaRegisterUser({ username, email, full_name, password }) {
  try {
    const { data } = await axios.post(
      `${SUPABASE_URL}/auth/v1/signup`,
      {
        email: String(email || '').trim(),
        password,
        data: {
          username: String(username || '').trim(),
          full_name: String(full_name || '').trim(),
        },
      },
      {
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          'Content-Type': 'application/json',
        },
      }
    );
    const access_token = data?.access_token || data?.session?.access_token || '';
    const user = mapSupaUser(data?.user || data);
    if (!user?.id) {
      throw new Error('Registration did not return a user record.');
    }
    return {
      access_token,
      user,
      confirmation_required: !access_token,
    };
  } catch (err) {
    const msg =
      err?.response?.data?.msg ||
      err?.response?.data?.error_description ||
      err?.response?.data?.message ||
      err.message ||
      'Registration failed.';
    throw new Error(msg);
  }
}

export async function supaLoginUser({ identifier, password }) {
  const raw = String(identifier || '').trim();
  if (!raw.includes('@')) {
    throw new Error('Please sign in with your registered email address.');
  }
  try {
    const { data } = await axios.post(
      `${SUPABASE_URL}/auth/v1/token?grant_type=password`,
      { email: raw, password },
      {
        headers: {
          apikey: SUPABASE_PUBLISHABLE_KEY,
          'Content-Type': 'application/json',
        },
      }
    );
    return {
      access_token: data.access_token,
      user: mapSupaUser(data.user),
    };
  } catch (err) {
    const msg =
      err?.response?.data?.error_description ||
      err?.response?.data?.msg ||
      err.message ||
      'Invalid email or password.';
    throw new Error(msg);
  }
}

export async function supaFetchMe(token) {
  const { data } = await axios.get(`${SUPABASE_URL}/auth/v1/user`, {
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
    },
  });
  return { user: mapSupaUser(data) };
}

export async function supaFetchDataCenterStats() {
  return supaRpc('get_datacenter_stats');
}

export async function supaFetchDataCenterSources() {
  const { rows } = await supaSelect('data_sources', { select: '*', order: 'provider_name.asc' });
  return {
    sources: rows.map((s) => ({
      ...s,
      auth_status: s.auth_required
        ? 'credentials_missing'
        : s.connection_status === 'restricted_manual_only'
          ? 'manual_portal_required'
          : 'open_public_access',
      imported_records_count: s.imported_records_count ?? 0,
      failed_records_count: s.failed_records_count ?? 0,
    })),
  };
}

export async function supaFetchImportJobs(limit = 40) {
  const { rows } = await supaSelect('import_jobs', {
    select: '*',
    order: 'started_at.desc',
    limit,
  });
  return { jobs: rows };
}

export async function supaFetchExplorerFacets() {
  const [{ rows: sources }] = await Promise.all([
    supaSelect('data_sources', { select: 'id,provider_name', order: 'provider_name.asc' }),
  ]);
  return {
    domains: ['Bacteria', 'Eukaryota', 'Viruses', 'Archaea'],
    quality_states: ['Verified', 'Source-reported', 'Needs review', 'Conflicting'],
    sources: sources.map((s) => ({ id: s.id, provider_name: s.provider_name })),
  };
}

export async function supaFetchExplorerMicroorganisms(filters = {}) {
  const page = Math.max(1, Number(filters.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(filters.page_size) || 20));
  const start = (page - 1) * pageSize;
  const end = start + pageSize - 1;

  const params = {
    select: '*',
    order: 'scientific_name.asc',
  };
  if (filters.q && String(filters.q).trim()) {
    const q = String(filters.q).trim();
    params.or = `(scientific_name.ilike.*${q}*,canonical_taxonomy_id.ilike.*${q}*,common_name.ilike.*${q}*)`;
  }
  if (filters.organism_group && filters.organism_group !== 'all') {
    params.organism_group = `eq.${filters.organism_group}`;
  }
  if (filters.domain && filters.domain !== 'all') {
    params.domain = `eq.${filters.domain}`;
  }
  if (filters.quality_state && filters.quality_state !== 'all') {
    params.quality_state = `eq.${filters.quality_state}`;
  }

  const { rows, total } = await supaSelect('microorganisms', params, {
    count: true,
    rangeStart: start,
    rangeEnd: end,
  });

  const ids = rows.map((r) => r.id);
  let strainsByOrg = {};
  let genomesByOrg = {};
  let amrByOrg = {};
  let refsByOrg = {};

  if (ids.length > 0) {
    const inList = `(${ids.join(',')})`;
    const [st, gn, am, rf] = await Promise.all([
      supaSelect('microorganism_strains', { select: 'microorganism_id', microorganism_id: `in.${inList}` }),
      supaSelect('microorganism_genomes', { select: 'microorganism_id', microorganism_id: `in.${inList}` }),
      supaSelect('antimicrobial_resistance', { select: 'microorganism_id', microorganism_id: `in.${inList}` }),
      supaSelect('data_references', { select: 'microorganism_id,source_id', microorganism_id: `in.${inList}` }),
    ]);
    st.rows.forEach((x) => { strainsByOrg[x.microorganism_id] = (strainsByOrg[x.microorganism_id] || 0) + 1; });
    gn.rows.forEach((x) => { genomesByOrg[x.microorganism_id] = (genomesByOrg[x.microorganism_id] || 0) + 1; });
    am.rows.forEach((x) => { amrByOrg[x.microorganism_id] = (amrByOrg[x.microorganism_id] || 0) + 1; });
    rf.rows.forEach((x) => {
      if (!refsByOrg[x.microorganism_id]) refsByOrg[x.microorganism_id] = new Set();
      if (x.source_id) refsByOrg[x.microorganism_id].add(x.source_id);
    });
  }

  return {
    total: total ?? rows.length,
    page,
    page_size: pageSize,
    microorganisms: rows.map((m) => ({
      ...m,
      strain_count: strainsByOrg[m.id] || 0,
      genome_count: genomesByOrg[m.id] || 0,
      amr_count: amrByOrg[m.id] || 0,
      sources: refsByOrg[m.id] ? Array.from(refsByOrg[m.id]) : [],
    })),
  };
}

export async function supaFetchExplorerOrganismDetail(id) {
  const numId = Number(id);
  if (!numId) throw new Error('Organism ID not found');
  const { rows } = await supaSelect('microorganisms', { select: '*', id: `eq.${numId}`, limit: 1 });
  if (!rows.length) throw new Error('Organism not found');
  const organism = rows[0];

  const [extIds, synonyms, strains, characteristics, genomes, amr, references] = await Promise.all([
    supaSelect('microorganism_external_ids', { select: '*', microorganism_id: `eq.${numId}`, limit: 200 }),
    supaSelect('microorganism_synonyms', { select: '*', microorganism_id: `eq.${numId}`, limit: 200 }),
    supaSelect('microorganism_strains', { select: '*', microorganism_id: `eq.${numId}`, limit: 200 }),
    supaSelect('microorganism_characteristics', { select: '*', microorganism_id: `eq.${numId}`, limit: 50 }),
    supaSelect('microorganism_genomes', { select: '*', microorganism_id: `eq.${numId}`, limit: 200 }),
    supaSelect('antimicrobial_resistance', { select: '*', microorganism_id: `eq.${numId}`, limit: 250 }),
    supaSelect('data_references', { select: '*', microorganism_id: `eq.${numId}`, limit: 100 }),
  ]);

  return {
    organism,
    external_ids: extIds.rows,
    synonyms: synonyms.rows,
    strains: strains.rows,
    characteristics: characteristics.rows,
    genomes: genomes.rows,
    antimicrobial_resistance: amr.rows,
    references: references.rows,
    provenance: references.rows.map((r) => ({
      source_id: r.source_id,
      external_accession: r.external_accession,
      license: r.license,
      retrieved_at: r.retrieved_at,
      provenance: r.provenance,
    })),
    conflicts: [],
  };
}

export async function supaFetchExplorerAmrOntology(q = '', limit = 60) {
  const params = { select: '*', limit };
  if (q && q.trim()) {
    params.or = `(resistance_gene.ilike.*${q.trim()}*,drug_class.ilike.*${q.trim()}*,gene_family.ilike.*${q.trim()}*)`;
  }
  const { rows, total } = await supaSelect('card_genes', params, { count: true });
  return { total: total ?? rows.length, records: rows };
}

export async function supaFetchLiveMicroorganisms(filters = {}) {
  const stats = await supaFetchDataCenterStats();
  const params = {
    select: 'id,canonical_taxonomy_id,taxonomy_authority,scientific_name,common_name,organism_group,domain,kingdom,phylum,class_name,order_name,family,genus,species,quality_state,description',
    order: 'scientific_name.asc',
  };
  if (filters.search && filters.search.trim()) {
    const q = filters.search.trim();
    params.or = `(scientific_name.ilike.*${q}*,canonical_taxonomy_id.ilike.*${q}*,organism_group.ilike.*${q}*)`;
  }
  if (filters.group && filters.group !== 'all') {
    params.organism_group = `eq.${filters.group}`;
  }
  if (filters.letter && filters.letter !== 'all') {
    params.scientific_name = `ilike.${filters.letter}*`;
  }

  // Fetch up to 1,000 matching rows per query cleanly (PostgREST max-rows default is 1,000)
  // If unfiltered, paginate in parallel chunks across all 9,631 rows so the full directory is searchable!
  const first = await supaSelect('microorganisms', params, { count: true, rangeStart: 0, rangeEnd: 999 });
  let allRows = first.rows;
  const totalCount = first.total ?? allRows.length;

  if (totalCount > 1000 && allRows.length === 1000) {
    const pagesNeeded = Math.min(10, Math.ceil(totalCount / 1000));
    const rest = await Promise.all(
      Array.from({ length: pagesNeeded - 1 }, (_, i) =>
        supaSelect('microorganisms', params, {
          rangeStart: (i + 1) * 1000,
          rangeEnd: (i + 2) * 1000 - 1,
        })
      )
    );
    rest.forEach((r) => {
      allRows = allRows.concat(r.rows);
    });
  }

  const rankCols = ['domain', 'kingdom', 'phylum', 'class_name', 'order_name', 'family', 'genus', 'species'];
  const items = allRows.map((g) => {
    const parts = String(g.scientific_name || '').replace(/[[\]]/g, '').split(/\s+/).filter(Boolean);
    const code = parts.length >= 2 ? (parts[0][0] + parts[1].slice(0, 2)).toUpperCase() : String(g.scientific_name || 'ORG').slice(0, 3).toUpperCase();
    const ranksFilled = rankCols.reduce((acc, k) => (g[k] && String(g[k]).trim() ? acc + 1 : acc), 0);
    const descParts = [g.domain, g.phylum, g.family].filter(Boolean);
    return {
      id: `global-${g.id}`,
      global_id: g.id,
      code,
      scientific_name: g.scientific_name,
      common_name: g.common_name,
      gram_stain: 'Not reported',
      category: g.organism_group || 'Other',
      organism_group: g.organism_group || 'Other',
      domain: g.domain,
      canonical_taxonomy_id: g.canonical_taxonomy_id,
      taxonomy_authority: g.taxonomy_authority,
      quality_state: g.quality_state || 'Source-reported',
      description: descParts.length
        ? `${g.organism_group || 'Microorganism'} lineage: ${descParts.join(' → ')}.`
        : `${g.organism_group || 'Microorganism'} taxonomy record in Supabase.`,
      has_ast_data: false,
      has_phenotypic_amr: false,
      total_records: 0,
      unique_isolates: 0,
      country_count: 0,
      india_records: 0,
      mic_records: 0,
      strain_count: 0,
      genome_count: 0,
      amr_count: 0,
      synonym_count: 0,
      external_id_count: 0,
      reference_count: 1,
      taxonomy_ranks_filled: ranksFilled,
      susceptible: 0,
      intermediate: 0,
      resistant: 0,
      not_available: 0,
      susceptible_pct: 0,
      intermediate_pct: 0,
      resistant_pct: 0,
      date_range: 'Taxonomy / Metadata',
      sources: 'SUPABASE',
      global_sources: ['supabase'],
    };
  });

  const letters = Array.from(
    new Set(
      items
        .map((x) => String(x.scientific_name || '').replace(/^\[/, '')[0]?.toUpperCase())
        .filter((ch) => ch && /[A-Z]/.test(ch))
    )
  ).sort();

  const groups = Object.keys(stats?.by_organism_group || {}).sort();

  return {
    last_updated: stats?.generated_at || new Date().toISOString(),
    total_organisms: items.length,
    total_ast_records: stats?.legacy_ast_records || 0,
    total_genomes: stats?.genomes || 0,
    total_strains: stats?.strains || 0,
    available_letters: letters,
    available_groups: groups,
    microorganisms: items,
  };
}

export async function supaFetchCardGenes(search = '', limit = 50) {
  const params = { select: '*', limit };
  if (search && search.trim()) {
    const q = search.trim();
    params.or = `(resistance_gene.ilike.*${q}*,drug_class.ilike.*${q}*,gene_family.ilike.*${q}*)`;
  }
  const { rows, total } = await supaSelect('card_genes', params, { count: true });
  return { total: total ?? rows.length, records: rows };
}

export async function supaFetchWhoGlass(filters = {}) {
  const params = { select: '*', limit: 100 };
  if (filters.country && filters.country !== 'all') params.country = `eq.${filters.country}`;
  if (filters.microorganism && filters.microorganism !== 'all') params.microorganism = `eq.${filters.microorganism}`;
  const { rows, total } = await supaSelect('who_glass', params, { count: true });
  return { total: total ?? rows.length, records: rows };
}

export async function supaFetchCdcMic(organismGroup = 'all') {
  const params = { select: '*', limit: 60 };
  if (organismGroup && organismGroup !== 'all') params.organism_group = `eq.${organismGroup}`;
  const { rows, total } = await supaSelect('cdc_mic', params, { count: true });
  return { total: total ?? rows.length, records: rows };
}

async function fetchAllAstSample() {
  const cols = 'microorganism,antibiotic_name,antibiotic_class,susceptibility_result,country,collection_year,AST_testing_method,interpretation_standard,MIC_value';
  const totalPages = 13;
  const pages = await Promise.all(
    Array.from({ length: totalPages }, (_, idx) =>
      supaSelect('ast_records', { select: cols, limit: 1000 }, { rangeStart: idx * 1000, rangeEnd: idx * 1000 + 999 })
    )
  );
  return pages.flatMap((p) => p.rows);
}

export async function supaFetchLiveAmrAnalytics(filters = {}) {
  const [rows, stats, cardRes, whoRes] = await Promise.all([
    fetchAllAstSample(),
    supaFetchDataCenterStats(),
    supaSelect('card_genes', { select: 'gene_family', limit: 1000 }),
    supaSelect('who_glass', { select: 'year,microorganism,resistance_percentage,country', country: 'eq.India', limit: 100 }),
  ]);
  const filtered = rows.filter((r) => {
    const orgFilter = filters.organism || filters.microorganism;
    if (orgFilter && orgFilter !== 'all' && r.microorganism !== orgFilter) return false;
    if (filters.country && filters.country !== 'all' && r.country !== filters.country) return false;
    if (filters.standard && filters.standard !== 'all' && r.interpretation_standard !== filters.standard) return false;
    return true;
  });

  const byYear = {};
  const byOrg = {};
  const byAb = {};
  const byCtry = {};
  const byCountry = { India: { s: 0, i: 0, r: 0, total: 0 }, International: { s: 0, i: 0, r: 0, total: 0 } };
  const byClass = {};

  filtered.forEach((r) => {
    const res = r.susceptibility_result;
    if (res !== 'Susceptible' && res !== 'Intermediate' && res !== 'Resistant') return;
    const yr = r.collection_year || 'Unknown';
    if (yr !== 'Unknown') {
      if (!byYear[yr]) byYear[yr] = { year: yr, susceptible: 0, intermediate: 0, resistant: 0, total: 0 };
      byYear[yr].total += 1;
      if (res === 'Susceptible') byYear[yr].susceptible += 1;
      else if (res === 'Intermediate') byYear[yr].intermediate += 1;
      else byYear[yr].resistant += 1;
    }

    const org = r.microorganism || 'Unknown';
    if (!byOrg[org]) byOrg[org] = { name: org, microorganism: org, s: 0, i: 0, r: 0, total: 0 };
    byOrg[org].total += 1;
    if (res === 'Susceptible') byOrg[org].s += 1;
    else if (res === 'Intermediate') byOrg[org].i += 1;
    else byOrg[org].r += 1;

    const ab = r.antibiotic_name || 'Unknown';
    if (!byAb[ab]) byAb[ab] = { name: ab, s: 0, i: 0, r: 0, total: 0 };
    byAb[ab].total += 1;
    if (res === 'Susceptible') byAb[ab].s += 1;
    else if (res === 'Intermediate') byAb[ab].i += 1;
    else byAb[ab].r += 1;

    const ctry = r.country || 'Not specified';
    if (!byCtry[ctry]) byCtry[ctry] = { country: ctry, name: ctry, s: 0, i: 0, r: 0, total: 0 };
    byCtry[ctry].total += 1;
    if (res === 'Susceptible') byCtry[ctry].s += 1;
    else if (res === 'Intermediate') byCtry[ctry].i += 1;
    else byCtry[ctry].r += 1;

    const bucket = r.country === 'India' ? 'India' : 'International';
    byCountry[bucket].total += 1;
    if (res === 'Susceptible') byCountry[bucket].s += 1;
    else if (res === 'Intermediate') byCountry[bucket].i += 1;
    else byCountry[bucket].r += 1;

    const cls = r.antibiotic_class || 'Other';
    if (!byClass[cls]) byClass[cls] = { antibiotic_class: cls, s: 0, i: 0, r: 0, total: 0 };
    byClass[cls].total += 1;
    if (res === 'Susceptible') byClass[cls].s += 1;
    else if (res === 'Intermediate') byClass[cls].i += 1;
    else byClass[cls].r += 1;
  });

  const yearly_trends = Object.values(byYear)
    .sort((a, b) => String(a.year).localeCompare(String(b.year)))
    .map((y) => ({
      year: y.year,
      total: y.total,
      susceptible_pct: Number(((y.susceptible / Math.max(1, y.total)) * 100).toFixed(1)),
      intermediate_pct: Number(((y.intermediate / Math.max(1, y.total)) * 100).toFixed(1)),
      resistant_pct: Number(((y.resistant / Math.max(1, y.total)) * 100).toFixed(1)),
      s_pct: Number(((y.susceptible / Math.max(1, y.total)) * 100).toFixed(1)),
      i_pct: Number(((y.intermediate / Math.max(1, y.total)) * 100).toFixed(1)),
      r_pct: Number(((y.resistant / Math.max(1, y.total)) * 100).toFixed(1)),
    }));

  const organism_resistance = Object.values(byOrg)
    .sort((a, b) => b.total - a.total)
    .map((o) => {
      const s_pct = Number(((o.s / Math.max(1, o.total)) * 100).toFixed(1));
      const i_pct = Number(((o.i / Math.max(1, o.total)) * 100).toFixed(1));
      const r_pct = Number(((o.r / Math.max(1, o.total)) * 100).toFixed(1));
      return {
        name: o.name,
        microorganism: o.microorganism,
        total: o.total,
        s_pct,
        i_pct,
        r_pct,
        susceptible_pct: s_pct,
        intermediate_pct: i_pct,
        resistant_pct: r_pct,
      };
    });

  const antibiotic_resistance = Object.values(byAb)
    .sort((a, b) => b.total - a.total)
    .slice(0, 12)
    .map((a) => ({
      name: a.name,
      total: a.total,
      r_pct: Number(((a.r / Math.max(1, a.total)) * 100).toFixed(1)),
      s_pct: Number(((a.s / Math.max(1, a.total)) * 100).toFixed(1)),
    }));

  const famCounts = {};
  (cardRes.rows || []).forEach((c) => {
    const f = c.gene_family || 'Other';
    famCounts[f] = (famCounts[f] || 0) + 1;
  });
  const card_gene_families = Object.entries(famCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([gene_family, count]) => ({ gene_family, name: gene_family, count }));

  const country_resistance = Object.values(byCtry)
    .sort((a, b) => b.total - a.total)
    .slice(0, 12)
    .map((c) => ({
      country: c.country,
      name: c.country,
      total: c.total,
      r_pct: Number(((c.r / Math.max(1, c.total)) * 100).toFixed(1)),
      s_pct: Number(((c.s / Math.max(1, c.total)) * 100).toFixed(1)),
    }));

  const whoByYear = {};
  (whoRes.rows || []).forEach((w) => {
    const yr = String(w.year || '').trim();
    const val = Number(w.resistance_percentage);
    if (!yr || Number.isNaN(val)) return;
    if (!whoByYear[yr]) whoByYear[yr] = { sum: 0, n: 0 };
    whoByYear[yr].sum += val;
    whoByYear[yr].n += 1;
  });
  const who_glass_india = Object.entries(whoByYear)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([year, v]) => ({
      year,
      resistance_pct: Number((v.sum / Math.max(1, v.n)).toFixed(1)),
    }));

  return {
    last_updated: stats?.generated_at || new Date().toISOString(),
    total_ast_records: stats?.legacy_ast_records || filtered.length,
    yearly_trends,
    organism_distribution: organism_resistance,
    organism_resistance,
    antibiotic_resistance,
    country_resistance,
    card_gene_families,
    who_glass_india,
    india_vs_international: [
      {
        cohort: 'India',
        total: byCountry.India.total,
        s_pct: Number(((byCountry.India.s / Math.max(1, byCountry.India.total)) * 100).toFixed(1)),
        r_pct: Number(((byCountry.India.r / Math.max(1, byCountry.India.total)) * 100).toFixed(1)),
        susceptible_pct: Number(((byCountry.India.s / Math.max(1, byCountry.India.total)) * 100).toFixed(1)),
        resistant_pct: Number(((byCountry.India.r / Math.max(1, byCountry.India.total)) * 100).toFixed(1)),
      },
      {
        cohort: 'International',
        total: byCountry.International.total,
        s_pct: Number(((byCountry.International.s / Math.max(1, byCountry.International.total)) * 100).toFixed(1)),
        r_pct: Number(((byCountry.International.r / Math.max(1, byCountry.International.total)) * 100).toFixed(1)),
        susceptible_pct: Number(((byCountry.International.s / Math.max(1, byCountry.International.total)) * 100).toFixed(1)),
        resistant_pct: Number(((byCountry.International.r / Math.max(1, byCountry.International.total)) * 100).toFixed(1)),
      },
    ],
    class_breakdown: Object.values(byClass).sort((a, b) => b.total - a.total).slice(0, 10),
    available_organisms: Array.from(new Set(rows.map((r) => r.microorganism).filter(Boolean))).sort(),
    available_countries: Array.from(new Set(rows.map((r) => r.country).filter(Boolean))).sort(),
    available_standards: Array.from(new Set(rows.map((r) => r.interpretation_standard).filter(Boolean))).sort(),
  };
}

export async function supaFetchLiveAntibiotics(filters = {}) {
  const [rows, stats] = await Promise.all([fetchAllAstSample(), supaFetchDataCenterStats()]);
  const byAb = {};
  const allClasses = new Set();
  rows.forEach((r) => {
    const name = r.antibiotic_name;
    if (!name) return;
    const cls = r.antibiotic_class || 'Other';
    allClasses.add(cls);
    const classFilter = filters.drug_class || filters.antibiotic_class;
    if (filters.search && !name.toLowerCase().includes(filters.search.toLowerCase()) && !cls.toLowerCase().includes(filters.search.toLowerCase())) return;
    if (classFilter && classFilter !== 'all' && cls !== classFilter) return;
    if (!byAb[name]) {
      byAb[name] = {
        id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name,
        antibiotic_name: name,
        code: name.slice(0, 3).toUpperCase(),
        antibiotic_class: cls,
        total_records: 0,
        mic_records: 0,
        susceptible: 0,
        intermediate: 0,
        resistant: 0,
        organismsMap: {},
        standardsSet: new Set(),
        methodsSet: new Set(),
      };
    }
    byAb[name].total_records += 1;
    if (r.MIC_value && String(r.MIC_value).trim() !== '') byAb[name].mic_records += 1;
    if (r.susceptibility_result === 'Susceptible') byAb[name].susceptible += 1;
    else if (r.susceptibility_result === 'Intermediate') byAb[name].intermediate += 1;
    else if (r.susceptibility_result === 'Resistant') byAb[name].resistant += 1;
    if (r.microorganism) {
      byAb[name].organismsMap[r.microorganism] = (byAb[name].organismsMap[r.microorganism] || 0) + 1;
    }
    if (r.interpretation_standard) byAb[name].standardsSet.add(r.interpretation_standard);
    if (r.AST_testing_method) byAb[name].methodsSet.add(r.AST_testing_method);
  });
  const antibiotics = Object.values(byAb)
    .sort((a, b) => b.total_records - a.total_records)
    .map((a) => {
      const valid = Math.max(1, a.susceptible + a.intermediate + a.resistant);
      const organisms_tested = Object.entries(a.organismsMap)
        .sort((x, y) => y[1] - x[1])
        .map(([microorganism]) => microorganism);
      const { organismsMap, standardsSet, methodsSet, ...rest } = a;
      const s_pct = Number(((a.susceptible / valid) * 100).toFixed(1));
      const i_pct = Number(((a.intermediate / valid) * 100).toFixed(1));
      const r_pct = Number(((a.resistant / valid) * 100).toFixed(1));
      return {
        ...rest,
        standards: Array.from(standardsSet),
        methods: Array.from(methodsSet),
        unique_isolates: a.total_records,
        organisms_tested,
        s_pct,
        i_pct,
        r_pct,
        susceptible_pct: s_pct,
        intermediate_pct: i_pct,
        resistant_pct: r_pct,
      };
    });
  const classes = Array.from(allClasses).sort();
  return {
    last_updated: stats?.generated_at || new Date().toISOString(),
    total_antibiotics: antibiotics.length,
    classes,
    available_classes: classes,
    antibiotics,
  };
}

export async function supaFetchRealAstRecords(filters = {}) {
  const params = { select: '*', limit: Number(filters.page_size) || 40 };
  if (filters.antibiotic && filters.antibiotic !== 'all') params.antibiotic_name = `eq.${filters.antibiotic}`;
  if (filters.organism && filters.organism !== 'all') params.microorganism = `eq.${filters.organism}`;
  if (filters.country && filters.country !== 'all') params.country = `eq.${filters.country}`;
  if (filters.standard && filters.standard !== 'all') params.interpretation_standard = `eq.${filters.standard}`;
  const [{ rows, total }, allRows] = await Promise.all([
    supaSelect('ast_records', params, { count: true }),
    fetchAllAstSample(),
  ]);
  const matching = allRows.filter((r) => {
    if (filters.antibiotic && filters.antibiotic !== 'all' && r.antibiotic_name !== filters.antibiotic) return false;
    if (filters.organism && filters.organism !== 'all' && r.microorganism !== filters.organism) return false;
    if (filters.country && filters.country !== 'all' && r.country !== filters.country) return false;
    if (filters.standard && filters.standard !== 'all' && r.interpretation_standard !== filters.standard) return false;
    return true;
  });
  const records_with_mic = matching.filter((r) => r.MIC_value && String(r.MIC_value).trim() !== '').length;
  const dist = { Susceptible: 0, Intermediate: 0, Resistant: 0 };
  const byYr = {};
  matching.forEach((r) => {
    if (dist[r.susceptibility_result] !== undefined) dist[r.susceptibility_result] += 1;
    const yr = r.collection_year;
    if (yr) {
      if (!byYr[yr]) byYr[yr] = { year: yr, s: 0, i: 0, r: 0, total: 0 };
      byYr[yr].total += 1;
      if (r.susceptibility_result === 'Susceptible') byYr[yr].s += 1;
      else if (r.susceptibility_result === 'Intermediate') byYr[yr].i += 1;
      else if (r.susceptibility_result === 'Resistant') byYr[yr].r += 1;
    }
  });
  const trends = Object.values(byYr)
    .sort((a, b) => String(a.year).localeCompare(String(b.year)))
    .map((y) => {
      const s_pct = Number(((y.s / Math.max(1, y.total)) * 100).toFixed(1));
      const i_pct = Number(((y.i / Math.max(1, y.total)) * 100).toFixed(1));
      const r_pct = Number(((y.r / Math.max(1, y.total)) * 100).toFixed(1));
      return {
        year: y.year,
        total: y.total,
        s_pct,
        i_pct,
        r_pct,
        susceptible_pct: s_pct,
        intermediate_pct: i_pct,
        resistant_pct: r_pct,
      };
    });
  return { total: total ?? matching.length, records_with_mic, distribution: dist, trends, records: rows };
}

export async function supaFetchLiveAstComparison(filters = {}) {
  const [allRows, stats] = await Promise.all([fetchAllAstSample(), supaFetchDataCenterStats()]);
  const abFilter = filters.antibiotics
    ? String(filters.antibiotics).split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const filtered = allRows.filter((r) => {
    if (filters.organism && filters.organism !== 'all' && r.microorganism !== filters.organism) return false;
    if (abFilter.length > 0 && !abFilter.includes(r.antibiotic_name)) return false;
    if (filters.country && filters.country !== 'all' && r.country !== filters.country) return false;
    if (filters.standard && filters.standard !== 'all' && r.interpretation_standard !== filters.standard) return false;
    if (filters.method && filters.method !== 'all' && r.AST_testing_method !== filters.method) return false;
    if (filters.date_from && r.collection_year && String(r.collection_year) < String(filters.date_from)) return false;
    if (filters.date_to && r.collection_year && String(r.collection_year) > String(filters.date_to)) return false;
    return true;
  });

  const groups = {};
  filtered.forEach((r) => {
    const ab = r.antibiotic_name || 'Unknown';
    const std = r.interpretation_standard || 'Not reported';
    const mtd = r.AST_testing_method || 'Not reported';
    const key = `${ab}|||${std}|||${mtd}`;
    if (!groups[key]) {
      groups[key] = {
        antibiotic_name: ab,
        antibiotic_class: r.antibiotic_class || 'Other',
        standard: std,
        method: mtd,
        s: 0,
        i: 0,
        r: 0,
        na: 0,
        mic_count: 0,
      };
    }
    if (r.susceptibility_result === 'Susceptible') groups[key].s += 1;
    else if (r.susceptibility_result === 'Intermediate') groups[key].i += 1;
    else if (r.susceptibility_result === 'Resistant') groups[key].r += 1;
    else groups[key].na += 1;
    if (r.MIC_value && String(r.MIC_value).trim() !== '') groups[key].mic_count += 1;
  });

  const rows = Object.values(groups)
    .map((g) => {
      const valid = g.s + g.i + g.r;
      const denom = Math.max(1, valid);
      return {
        antibiotic_name: g.antibiotic_name,
        antibiotic_class: g.antibiotic_class,
        standard: g.standard,
        method: g.method,
        total: valid + g.na,
        valid_sir_count: valid,
        na: g.na,
        s_pct: valid > 0 ? Number(((g.s / denom) * 100).toFixed(1)) : 0,
        i_pct: valid > 0 ? Number(((g.i / denom) * 100).toFixed(1)) : 0,
        r_pct: valid > 0 ? Number(((g.r / denom) * 100).toFixed(1)) : 0,
        not_available: g.na,
        mic_count: g.mic_count,
      };
    })
    .filter((r) => r.valid_sir_count > 0)
    .sort((a, b) => b.valid_sir_count - a.valid_sir_count);

  const standards_present = Array.from(new Set(rows.map((r) => r.standard).filter((x) => x && x !== 'Not reported')));
  const methods_present = Array.from(new Set(rows.map((r) => r.method).filter((x) => x && x !== 'Not reported')));
  const mixed = standards_present.length > 1 || methods_present.length > 1;

  return {
    last_updated: stats?.generated_at || new Date().toISOString(),
    organism: filters.organism || 'All',
    total_matching_rows: filtered.length,
    standards_present,
    methods_present,
    mixed_standards_or_methods: mixed,
    compatibility_note: mixed
      ? 'Multiple testing standards or methods present — filter by Standard/Method before pooling results.'
      : 'Observations share a compatible laboratory standard/method.',
    mic_samples: filtered.filter((r) => r.MIC_value && String(r.MIC_value).trim() !== '').slice(0, 20),
    rows,
  };
}

export async function supaFetchRealDatasetSummary() {
  const [rows, stats] = await Promise.all([fetchAllAstSample(), supaFetchDataCenterStats()]);
  const orgs = Array.from(new Set(rows.map((r) => r.microorganism).filter(Boolean))).sort();
  const abs = Array.from(new Set(rows.map((r) => r.antibiotic_name).filter(Boolean))).sort();
  const countries = Array.from(new Set(rows.map((r) => r.country).filter(Boolean))).sort();
  const standards = Array.from(new Set(rows.map((r) => r.interpretation_standard).filter(Boolean))).sort();
  const indiaCount = rows.filter((r) => r.country === 'India').length;
  const micCount = rows.filter((r) => r.MIC_value && String(r.MIC_value).trim() !== '').length;
  return {
    last_updated: stats?.generated_at || new Date().toISOString(),
    validation: {
      total_real_ast_observations: stats?.legacy_ast_records || rows.length,
      indian_observations: indiaCount,
      international_observations: Math.max(0, (stats?.legacy_ast_records || rows.length) - indiaCount),
      records_with_mic_values: micCount,
      card_gene_entries: stats?.legacy_card_genes || 0,
      who_glass_country_year_rows: stats?.legacy_who_glass || 0,
      cdc_reference_mic_rows: stats?.legacy_cdc_mic || 0,
    },
    filter_options: {
      microorganisms: orgs,
      microorganisms_with_ast: orgs,
      microorganisms_global_only: [],
      antibiotics: abs,
      countries,
      standards,
    },
    downloadable_files: [],
  };
}

export async function supaGenerateLiveReport(filters = {}) {
  const rows = await fetchAllAstSample();
  const filtered = rows.filter((r) => {
    if (filters.organism && filters.organism !== 'all' && r.microorganism !== filters.organism) return false;
    if (filters.antibiotic && filters.antibiotic !== 'all' && r.antibiotic_name !== filters.antibiotic) return false;
    if (filters.country && filters.country !== 'all' && r.country !== filters.country) return false;
    if (filters.standard && filters.standard !== 'all' && r.interpretation_standard !== filters.standard) return false;
    return true;
  });
  let s = 0; let i = 0; let r = 0; let withMic = 0;
  filtered.forEach((row) => {
    if (row.susceptibility_result === 'Susceptible') s += 1;
    else if (row.susceptibility_result === 'Intermediate') i += 1;
    else if (row.susceptibility_result === 'Resistant') r += 1;
    if (row.MIC_value && String(row.MIC_value).trim() !== '') withMic += 1;
  });
  const valid = Math.max(1, s + i + r);
  return {
    generated_at: new Date().toISOString(),
    sources: ['BV-BRC (Supabase Cloud Cache)'],
    standards_included: Array.from(new Set(filtered.map((x) => x.interpretation_standard).filter(Boolean))),
    filters,
    total_observations: filtered.length,
    records_with_mic: withMic,
    susceptibility_distribution: {
      Susceptible: s,
      Intermediate: i,
      Resistant: r,
    },
    data_quality_limitations: [
      'Phenotypic AST records are strictly separated from CARD genomic resistance genes and WHO GLASS aggregates.',
      'Not all isolates include quantitative MIC values alongside categorical S/I/R interpretations.',
    ],
    methodological_limitations: [
      'Surveillance datasets reflect reported laboratory testing cohorts and are not clinical prescribing guidance.',
      'Testing standards (CLSI, EUCAST) may vary across laboratories and collection years.',
    ],
    summary: {
      susceptible: s,
      intermediate: i,
      resistant: r,
      susceptible_pct: Number(((s / valid) * 100).toFixed(1)),
      intermediate_pct: Number(((i / valid) * 100).toFixed(1)),
      resistant_pct: Number(((r / valid) * 100).toFixed(1)),
      unique_organisms: new Set(filtered.map((x) => x.microorganism).filter(Boolean)).size,
      unique_antibiotics: new Set(filtered.map((x) => x.antibiotic_name).filter(Boolean)).size,
    },
    records: filtered.slice(0, 250),
  };
}


