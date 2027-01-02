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
  if (rangeStart !== undefined && rangeEnd !== undefined) {
    headers.Range = `${rangeStart}-${rangeEnd}`;
    headers['Range-Unit'] = 'items';
  }
  const res = await supaHttp.get(`/${table}`, { params, headers });
  let total = null;
  const cr = res.headers['content-range'];
  if (cr && cr.includes('/')) {
    const t = cr.split('/')[1];
    if (t && t !== '*') total = Number(t);
  }
  return { rows: Array.isArray(res.data) ? res.data : [], total };
}

export async function supaFetchDataCenterStats() {
  return supaRpc('get_datacenter_stats');
}

export async function supaFetchDataCenterSources() {
  const { rows } = await supaSelect('data_sources', { select: '*', order: 'provider_name.asc' });
  return { sources: rows };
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
