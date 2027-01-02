import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  Download,
  ChevronLeft,
  ChevronRight,
  ArrowRight,
  Loader2,
  RotateCcw,
  Dna,
  Globe,
} from 'lucide-react';
import {
  fetchExplorerFacets,
  fetchExplorerMicroorganisms,
  fetchExplorerAmrOntology,
  getExplorerExportUrl,
} from '../services/dataCenterApi';
import { SCIENTIFIC_GALLERY } from '../utils/organismMedia';
import { getOrganismIcon } from '../components/ScientificIcons';
import PageHeader from '../components/PageHeader';
import StatusBadge from '../components/StatusBadge';
import AnimatedContent from '../components/reactbits/AnimatedContent';
import { FlatIconExplorer, FlatIconGenome } from '../components/FlatIcons';

const GROUPS = ['all', 'Bacteria', 'Virus', 'Fungus', 'Yeast', 'Archaea', 'Parasite', 'Protozoa', 'Other'];

const QUALITY_VARIANT = {
  Verified: 'teal',
  'Source-reported': 'navy',
  'Needs review': 'Watch',
  Conflicting: 'Reserve',
  Rejected: 'Reserve',
};

export default function GlobalExplorer() {
  const [facets, setFacets] = useState({ domains: [], sources: [], quality_states: [] });
  const [filters, setFilters] = useState({
    q: '',
    organism_group: 'all',
    domain: 'all',
    source_id: 'all',
    quality_state: 'all',
    antibiotic: '',
    resistance_gene: '',
    strain: '',
    genome_accession: '',
    page: 1,
    page_size: 20,
  });
  const [result, setResult] = useState({ total: 0, microorganisms: [] });
  const [loading, setLoading] = useState(true);
  const [showOntology, setShowOntology] = useState(false);
  const [ontologyQ, setOntologyQ] = useState('');
  const [ontologyRes, setOntologyRes] = useState({ total: 0, records: [] });

  useEffect(() => {
    fetchExplorerFacets().then(setFacets).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchExplorerMicroorganisms(filters)
      .then((res) => {
        if (active) setResult(res);
      })
      .catch(() => {
        if (active) setResult({ total: 0, microorganisms: [] });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [filters]);

  useEffect(() => {
    if (!showOntology) return;
    fetchExplorerAmrOntology(ontologyQ, 60).then(setOntologyRes).catch(() => {});
  }, [showOntology, ontologyQ]);

  const totalPages = Math.max(1, Math.ceil((result.total || 0) / filters.page_size));

  const reset = () =>
    setFilters({
      q: '',
      organism_group: 'all',
      domain: 'all',
      source_id: 'all',
      quality_state: 'all',
      antibiotic: '',
      resistance_gene: '',
      strain: '',
      genome_accession: '',
      page: 1,
      page_size: 20,
    });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Centralized Scientific Repository"
        title="Global Microorganism Explorer"
        description="Search verified & source-reported Bacteria, Viruses, Fungi, Yeasts, Archaea, Parasites, and Protozoa aggregated across NCBI, EMBL-EBI, BV-BRC, CARD, GBIF, UniProt, AMR Package, and licensed sources."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {['csv', 'xlsx', 'json'].map((fmt) => (
              <a
                key={fmt}
                href={getExplorerExportUrl(fmt, {
                  q: filters.q,
                  organism_group: filters.organism_group,
                  domain: filters.domain,
                  source_id: filters.source_id,
                  quality_state: filters.quality_state,
                })}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold uppercase text-[#0F2942] hover:border-teal-400"
              >
                <Download className="h-3.5 w-3.5 text-teal-600" /> {fmt}
              </a>
            ))}
          </div>
        }
      />

      {/* Mode toggle */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setShowOntology(false)}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all ${!showOntology ? 'bg-[#0F2942] text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-600 hover:border-teal-400'}`}
        >
          <FlatIconExplorer size={20} /> Canonical Microorganisms ({result.total.toLocaleString()})
        </button>
        <button
          type="button"
          onClick={() => setShowOntology(true)}
          className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all ${showOntology ? 'bg-[#0F2942] text-white shadow-sm' : 'border border-slate-200 bg-white text-slate-600 hover:border-teal-400'}`}
        >
          <FlatIconGenome size={20} /> AMR Gene Ontology (CARD / AMRFinderPlus)
        </button>
      </div>

      {!showOntology ? (
        <>
          {/* Visual Category Strip */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {SCIENTIFIC_GALLERY.filter((c) => c.id !== 'genomes').concat([
              { id: 'all', group: 'all', title: 'All Taxa', subtitle: 'Bacteria, Viruses, Fungi, Yeasts, Archaea & Parasites', src: '/images/cat-genome.jpg', alt: 'Genomic research model', license: 'Public domain' },
            ]).map((cat) => {
              const Icon = getOrganismIcon(cat.group === 'all' ? 'bacteria' : cat.group);
              const active = filters.organism_group === cat.group;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setFilters({ ...filters, organism_group: cat.group, page: 1 })}
                  className={`group relative overflow-hidden rounded-xl border text-left transition-all ${
                    active ? 'border-teal-500 ring-2 ring-teal-500/25 shadow-md' : 'border-slate-200 hover:border-teal-300'
                  }`}
                >
                  <div className="relative h-24 w-full overflow-hidden bg-[#0F2942]">
                    <img src={cat.src} alt={cat.alt} loading="lazy" className="h-full w-full object-cover opacity-80 transition-transform duration-500 group-hover:scale-105" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#081829]/90 via-[#081829]/45 to-transparent" />
                    <div className="absolute inset-x-3 bottom-2.5 flex items-center justify-between gap-2 text-white">
                      <div>
                        <p className="text-xs font-bold leading-tight">{cat.title}</p>
                        <p className="text-[10px] text-teal-200">{cat.group === 'all' ? 'Show entire DB' : `Filter: ${cat.group}`}</p>
                      </div>
                      <Icon className="h-4 w-4 shrink-0 text-teal-300" />
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Quick Group Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            {GROUPS.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => setFilters({ ...filters, organism_group: g, page: 1 })}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition-all ${
                  filters.organism_group === g
                    ? 'bg-[#0F2942] text-white shadow-sm'
                    : 'border border-slate-200 bg-white text-slate-600 hover:border-teal-400 hover:text-[#0F2942]'
                }`}
              >
                {g === 'all' ? 'All Groups' : g}
              </button>
            ))}
          </div>

          {/* Filter Panel */}
          <div className="v3-card p-5 space-y-3">
            <div className="grid gap-3 md:grid-cols-12">
              <div className="md:col-span-5 relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={filters.q}
                  onChange={(e) => setFilters({ ...filters, q: e.target.value, page: 1 })}
                  placeholder="Search scientific name, tax ID, synonym, strain, accession, or gene…"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm focus:border-teal-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div className="md:col-span-2">
                <select value={filters.organism_group} onChange={(e) => setFilters({ ...filters, organism_group: e.target.value, page: 1 })} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  {GROUPS.map((g) => <option key={g} value={g}>{g === 'all' ? 'All Groups' : g}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <select value={filters.source_id} onChange={(e) => setFilters({ ...filters, source_id: e.target.value, page: 1 })} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <option value="all">All Sources</option>
                  {(facets.sources || []).map((s) => <option key={s.id} value={s.id}>{s.id.toUpperCase()}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <select value={filters.quality_state} onChange={(e) => setFilters({ ...filters, quality_state: e.target.value, page: 1 })} className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <option value="all">All Quality States</option>
                  {['Verified', 'Source-reported', 'Needs review', 'Conflicting'].map((q) => <option key={q} value={q}>{q}</option>)}
                </select>
              </div>
              <div className="md:col-span-1">
                <button type="button" onClick={reset} className="inline-flex h-full w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-2 text-slate-600 hover:bg-slate-50" title="Reset filters">
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <input type="text" placeholder="Filter by strain…" value={filters.strain} onChange={(e) => setFilters({ ...filters, strain: e.target.value, page: 1 })} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs" />
              <input type="text" placeholder="Filter by genome accession…" value={filters.genome_accession} onChange={(e) => setFilters({ ...filters, genome_accession: e.target.value, page: 1 })} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs" />
              <input type="text" placeholder="Filter by antibiotic…" value={filters.antibiotic} onChange={(e) => setFilters({ ...filters, antibiotic: e.target.value, page: 1 })} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs" />
              <input type="text" placeholder="Filter by resistance gene…" value={filters.resistance_gene} onChange={(e) => setFilters({ ...filters, resistance_gene: e.target.value, page: 1 })} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs" />
            </div>
          </div>

          <p className="text-[11px] text-slate-500">
            Note: Exports automatically exclude records from redistribution-restricted sources (e.g., MycoBank, ICMR NHRDR) to respect licensing terms.
          </p>

          {/* Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            {loading ? (
              <div className="flex h-48 items-center justify-center gap-2 text-sm text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-teal-600" /> Searching canonical database…
              </div>
            ) : (
              <div className="custom-scrollbar overflow-x-auto">
                <table className="w-full min-w-[960px] text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Scientific Name</th>
                      <th className="px-4 py-3">Group / Domain</th>
                      <th className="px-4 py-3">Canonical Tax ID</th>
                      <th className="px-4 py-3 text-right">Strains</th>
                      <th className="px-4 py-3 text-right">Genomes</th>
                      <th className="px-4 py-3 text-right">AMR</th>
                      <th className="px-4 py-3">Quality</th>
                      <th className="px-4 py-3">Sources</th>
                      <th className="px-4 py-3 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.microorganisms.length === 0 ? (
                      <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-500">No microorganisms match your filters. Import datasets from the Microorganism Data Center.</td></tr>
                    ) : result.microorganisms.map((m) => {
                      const OrgIcon = getOrganismIcon(m.organism_group);
                      return (
                      <tr key={m.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#F2F6FA] text-[#0F2942]">
                              <OrgIcon className="h-4 w-4" />
                            </span>
                            <div>
                              <Link to={`/explorer/${m.id}`} className="font-bold italic text-[#0F2942] hover:text-teal-700">
                                {m.scientific_name}
                              </Link>
                              {m.common_name && <p className="text-[11px] text-slate-500">{m.common_name}</p>}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge label={m.organism_group} variant="navy" />
                          {m.domain && <p className="mt-0.5 text-[10px] text-slate-500">{m.domain}</p>}
                        </td>
                        <td className="px-4 py-3 font-mono-data text-[11px] text-teal-700">
                          {m.canonical_taxonomy_id ? `${m.taxonomy_authority || 'tax'}:${m.canonical_taxonomy_id}` : '—'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-data">{m.strain_count}</td>
                        <td className="px-4 py-3 text-right font-mono-data">{m.genome_count}</td>
                        <td className="px-4 py-3 text-right font-mono-data font-semibold text-[#0F2942]">{m.amr_count}</td>
                        <td className="px-4 py-3">
                          <StatusBadge label={m.quality_state} variant={QUALITY_VARIANT[m.quality_state] || 'neutral'} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1">
                            {(m.sources || []).map((src) => (
                              <span key={src} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-data text-[10px] text-slate-700">{src}</span>
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Link to={`/explorer/${m.id}`} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F2942] hover:border-teal-400">
                            Open <ArrowRight className="h-3 w-3" />
                          </Link>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50 px-5 py-3 text-xs text-slate-600">
              <span>Showing page <strong>{filters.page}</strong> of <strong>{totalPages}</strong> ({result.total.toLocaleString()} total)</span>
              <div className="inline-flex gap-2">
                <button type="button" disabled={filters.page <= 1} onClick={() => setFilters((f) => ({ ...f, page: Math.max(1, f.page - 1) }))} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 disabled:opacity-40">
                  <ChevronLeft className="h-3.5 w-3.5" /> Prev
                </button>
                <button type="button" disabled={filters.page >= totalPages} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))} className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2.5 py-1 disabled:opacity-40">
                  Next <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="space-y-4">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={ontologyQ}
              onChange={(e) => setOntologyQ(e.target.value)}
              placeholder="Search AMR gene, drug class, or mechanism (e.g. NDM, mecA, beta-lactam)…"
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm"
            />
          </div>
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="border-b border-slate-100 px-4 py-3 text-xs text-slate-600">
              Showing {ontologyRes.records.length} of <strong>{ontologyRes.total.toLocaleString()}</strong> curated reference ontology AMR records (kept distinct from isolate-level AST phenotypes).
            </div>
            <div className="custom-scrollbar overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-4 py-2.5">Source / ID</th>
                    <th className="px-4 py-2.5">Resistance Gene</th>
                    <th className="px-4 py-2.5">Drug Class</th>
                    <th className="px-4 py-2.5">Resistance Mechanism</th>
                    <th className="px-4 py-2.5">Quality</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {ontologyRes.records.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 font-mono-data text-[11px] text-teal-700">{r.source_id} · {r.external_record_id}</td>
                      <td className="px-4 py-2 font-semibold text-[#0F2942]">{r.resistance_gene || '—'}</td>
                      <td className="px-4 py-2 text-slate-600">{r.antibiotic_class || '—'}</td>
                      <td className="px-4 py-2 text-slate-600">{r.resistance_mechanism || '—'}</td>
                      <td className="px-4 py-2"><StatusBadge label={r.quality_state} variant="navy" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
