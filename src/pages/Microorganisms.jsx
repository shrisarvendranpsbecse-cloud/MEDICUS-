import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, RotateCcw, LayoutGrid, List, Loader2, AlertTriangle, Globe } from 'lucide-react';
import { fetchLiveMicroorganisms, REAL_API_BASE_URL } from '../services/realDataApi';
import { getOrganismIcon } from '../components/ScientificIcons';
import { getOrganismVisual } from '../utils/organismMedia';
import PageHeader from '../components/PageHeader';
import LiveDataBar from '../components/LiveDataBar';
import SearchBar from '../components/SearchBar';
import StatusBadge from '../components/StatusBadge';
import SusceptibilityBar from '../components/SusceptibilityBar';
import MetadataCoverageBar from '../components/MetadataCoverageBar';
import DataTable from '../components/DataTable';
import SpotlightCard from '../components/reactbits/SpotlightCard';

export default function Microorganisms() {
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [letter, setLetter] = useState('all');
  const [gram, setGram] = useState('all');
  const [group, setGroup] = useState(searchParams.get('group') || 'all');
  const [hasAst, setHasAst] = useState('all');
  const [viewMode, setViewMode] = useState('grid');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 24;
  const [payload, setPayload] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    fetchLiveMicroorganisms({ search, letter, gram, group, has_ast: hasAst })
      .then((res) => {
        if (active) {
          setPayload(res);
          setPage(1);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(`Live API unavailable at ${REAL_API_BASE_URL} (${err.message})`);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [search, letter, gram, group, hasAst, reloadKey]);

  const organisms = payload?.microorganisms || [];
  const totalPages = Math.max(1, Math.ceil(organisms.length / PAGE_SIZE));
  const pagedOrganisms = organisms.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const letters = ['All', ...(payload?.available_letters || [])];
  const groups = payload?.available_groups || [];

  const getProfilePath = (org) =>
    org.has_ast_data ? `/microorganisms/${org.id}` : `/explorer/${org.global_id}`;

  const suggestions = organisms.slice(0, 12).map((org) => ({
    id: org.id,
    label: org.scientific_name,
    meta: org.has_ast_data ? 'Lab AST' : org.organism_group,
    to: getProfilePath(org),
  }));

  const handleReset = () => {
    setSearch('');
    setLetter('all');
    setGram('all');
    setGroup('all');
    setHasAst('all');
    setSearchParams({});
  };

  const tableColumns = [
    {
      key: 'scientific_name',
      label: 'Scientific Name',
      sortable: true,
      render: (org) => (
        <div>
          <Link
            to={getProfilePath(org)}
            className="font-semibold italic text-[#0F2942] hover:text-teal-700"
          >
            {org.scientific_name}
          </Link>
          <p className="text-xs text-slate-500">
            {org.code}
            {org.canonical_taxonomy_id ? ` · ${org.taxonomy_authority || 'tax'}:${org.canonical_taxonomy_id}` : ''}
          </p>
        </div>
      ),
    },
    {
      key: 'organism_group',
      label: 'Group',
      sortable: true,
      render: (org) => <StatusBadge label={org.organism_group || org.category} variant="navy" />,
    },
    {
      key: 'total_records',
      label: 'AST Records',
      sortable: true,
      align: 'right',
      render: (org) => (
        <span className={`font-mono-data text-xs font-semibold ${org.has_ast_data ? 'text-[#0F2942]' : 'text-slate-400'}`}>
          {org.has_ast_data ? org.total_records.toLocaleString() : '—'}
        </span>
      ),
    },
    {
      key: 'strain_count',
      label: 'Strains',
      sortable: true,
      align: 'right',
      render: (org) => (
        <span className="font-mono-data text-xs text-slate-700">
          {(org.strain_count || 0).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'genome_count',
      label: 'Genomes',
      sortable: true,
      align: 'right',
      render: (org) => (
        <span className="font-mono-data text-xs text-teal-700">
          {(org.genome_count || 0).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'taxonomy_ranks_filled',
      label: 'AST / Data Bar',
      sortable: true,
      render: (org) =>
        org.has_ast_data || (org.has_phenotypic_amr && org.susceptible + org.intermediate + org.resistant > 0) ? (
          <div className="w-36">
            <SusceptibilityBar
              s={org.susceptible_pct}
              i={org.intermediate_pct}
              r={org.resistant_pct}
              heightClass="h-2"
            />
            <p className="mt-1 font-mono-data text-[10px] text-slate-500">
              S {org.susceptible_pct}% · R {org.resistant_pct}%
            </p>
          </div>
        ) : (
          <div className="w-36">
            <MetadataCoverageBar
              ranksFilled={org.taxonomy_ranks_filled}
              synonymCount={org.synonym_count}
              externalIdCount={org.external_id_count}
              strainCount={org.strain_count}
              genomeCount={org.genome_count}
              referenceCount={org.reference_count}
              heightClass="h-2"
            />
            <p className="mt-1 font-mono-data text-[10px] text-slate-500">
              {org.taxonomy_ranks_filled || 0}/8 ranks · {(org.external_id_count || 0) + (org.synonym_count || 0)} IDs
            </p>
          </div>
        ),
    },
    {
      key: 'sources',
      label: 'Sources',
      render: (org) => (
        <div className="flex flex-wrap gap-1">
          {(org.global_sources?.length ? org.global_sources : [org.sources]).slice(0, 3).map((s) => (
            <span key={s} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-data text-[10px] text-slate-600">
              {s}
            </span>
          ))}
        </div>
      ),
    },
    {
      key: 'action',
      label: 'Profile',
      align: 'right',
      render: (org) => (
        <Link
          to={getProfilePath(org)}
          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-[#0F2942] hover:border-teal-400 hover:text-teal-700"
        >
          {org.has_ast_data ? 'AST Profile' : 'View Profile'}
          <ArrowRight className="h-3 w-3" />
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Complete Pathogen & Microorganism Directory"
        title="Microorganisms"
        description="Displays ALL verified database microorganisms — both laboratory-confirmed BV-BRC AST species (with S/I/R bars) and canonical Bacteria, Viruses, Fungi, Yeasts, Archaea, Parasites, and Protozoa imported from NCBI, UniProt, GBIF, and EMBL-EBI. No invented AST percentages are ever shown."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to="/explorer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0F2942] hover:border-teal-400"
            >
              <Globe className="h-3.5 w-3.5 text-teal-600" /> Global Explorer
            </Link>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                  viewMode === 'grid' ? 'bg-[#0F2942] text-white' : 'text-slate-600'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold ${
                  viewMode === 'table' ? 'bg-[#0F2942] text-white' : 'text-slate-600'
                }`}
              >
                <List className="h-3.5 w-3.5" />
                Table
              </button>
            </div>
          </div>
        }
      />

      <LiveDataBar
        lastUpdated={payload?.last_updated}
        recordCount={payload?.total_ast_records}
        sourceLabel="BV-BRC · NCBI · EMBL-EBI · UniProt · GBIF · CARD"
        categoryLabel="Lab AST + Global Taxonomy (clearly separated)"
        onRefreshed={() => setReloadKey((k) => k + 1)}
      />

      {/* Search & Filters */}
      <div className="v3-card space-y-4 p-5">
        <div className="grid gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <SearchBar
              value={search}
              onChange={setSearch}
              suggestions={suggestions}
              onSelectSuggestion={(item) => navigate(item.to)}
              placeholder="Search name, tax ID, group…"
              ariaLabel="Search microorganisms"
            />
          </div>
          <div className="md:col-span-3">
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value)}
              aria-label="Filter by organism group"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 focus:border-teal-500 focus:bg-white focus:outline-none"
            >
              <option value="all">All Organism Groups</option>
              {groups.map((g) => (
                <option key={g} value={g}>{g}</option>
              ))}
            </select>
          </div>
          <div className="md:col-span-3">
            <select
              value={hasAst}
              onChange={(e) => setHasAst(e.target.value)}
              aria-label="Filter by dataset coverage"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-800 focus:border-teal-500 focus:bg-white focus:outline-none"
            >
              <option value="all">All Data (AST + Taxonomy)</option>
              <option value="ast_only">With Lab AST Data Only</option>
              <option value="global_only">Taxonomy / Genome Metadata Only</option>
            </select>
          </div>
          <div className="md:col-span-2 flex justify-end">
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-semibold uppercase tracking-wider text-slate-400">
              A–Z:
            </span>
            {letters.map((ch) => {
              const value = ch === 'All' ? 'all' : ch;
              const active = letter === value;
              return (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setLetter(value)}
                  className={`rounded-md px-2 py-1 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0F2942] text-white'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-teal-400'
                  }`}
                >
                  {ch}
                </button>
              );
            })}
          </div>
          <span className="text-xs text-slate-500">
            Showing <strong className="text-[#0F2942]">{organisms.length}</strong> organism
            {organisms.length === 1 ? '' : 's'} ·{' '}
            <strong className="font-mono-data text-[#0F2942]">
              {(payload?.total_ast_records || 0).toLocaleString()}
            </strong>{' '}
            real AST records ·{' '}
            <strong className="font-mono-data text-teal-700">
              {(payload?.total_genomes || 0).toLocaleString()}
            </strong>{' '}
            genomes ·{' '}
            <strong className="font-mono-data text-slate-700">
              {(payload?.total_strains || 0).toLocaleString()}
            </strong>{' '}
            strains
          </span>
        </div>
      </div>

      {loading ? (
        <div className="flex h-48 items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-5 w-5 animate-spin text-teal-600" />
          Loading all live microorganism records…
        </div>
      ) : error ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-950">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <span>{error}</span>
        </div>
      ) : organisms.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-12 text-center text-sm text-slate-500">
          No microorganisms match your filters.
        </div>
      ) : viewMode === 'grid' ? (
        <>
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {pagedOrganisms.map((org) => {
            const OrgIcon = getOrganismIcon(org.organism_group);
            const vis = getOrganismVisual(org.organism_group);
            return (
            <SpotlightCard key={org.id} className="flex h-full min-w-0 flex-col overflow-hidden">
              <div className="relative h-20 w-full overflow-hidden bg-[#081829]">
                <img src={vis.src} alt={vis.alt} loading="lazy" className="h-full w-full object-cover opacity-50 transition-transform duration-500 hover:scale-105" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#081829]/85 via-[#081829]/30 to-transparent" />
                <div className="absolute inset-x-4 bottom-2.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded bg-white/15 px-2 py-0.5 font-mono-data text-[11px] font-semibold text-teal-200 backdrop-blur-sm">
                    <OrgIcon className="h-3.5 w-3.5" /> {org.code}
                  </span>
                  <div className="flex flex-wrap justify-end gap-1.5">
                    {org.has_ast_data || org.has_phenotypic_amr ? (
                      <StatusBadge label="Lab AST" variant="teal" />
                    ) : (
                      <StatusBadge label={org.quality_state || 'Source-reported'} variant="navy" />
                    )}
                    <StatusBadge label={org.organism_group || org.category} variant={(org.has_ast_data || org.has_phenotypic_amr) ? 'neutral' : 'teal'} />
                  </div>
                </div>
              </div>
              <div className="flex flex-1 flex-col p-5">
                <h3 className="text-lg font-bold italic text-[#0F2942]">
                  {org.scientific_name}
                </h3>
                <p className="text-xs text-slate-500">
                  {org.has_ast_data ? (
                    <>
                      Collection range: <span className="font-mono-data">{org.date_range}</span> ·{' '}
                      {org.country_count} countries
                    </>
                  ) : (
                    <>
                      {org.canonical_taxonomy_id
                        ? `${org.taxonomy_authority || 'tax'}:${org.canonical_taxonomy_id}`
                        : 'Taxonomy record'}
                      {org.domain ? ` · ${org.domain}` : ''}
                    </>
                  )}
                </p>

                <p className="mt-3 flex-1 text-sm leading-relaxed text-slate-600">
                  {org.description}
                </p>

                {org.has_ast_data ? (
                  <>
                    <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-center text-xs">
                      <div>
                        <p className="font-mono-data font-bold text-[#0F2942]">
                          {org.total_records.toLocaleString()}
                        </p>
                        <p className="text-[10px] text-slate-500">AST Rows</p>
                      </div>
                      <div>
                        <p className="font-mono-data font-bold text-teal-700">
                          {org.india_records.toLocaleString()}
                        </p>
                        <p className="text-[10px] text-slate-500">India</p>
                      </div>
                      <div>
                        <p className="font-mono-data font-bold text-slate-700">
                          {org.mic_records.toLocaleString()}
                        </p>
                        <p className="text-[10px] text-slate-500">With MIC</p>
                      </div>
                    </div>

                    <div className="mt-4 border-t border-slate-100 pt-3.5">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                        <span>Actual Lab S / I / R</span>
                        <span>{org.unique_isolates.toLocaleString()} isolates</span>
                      </div>
                      <SusceptibilityBar
                        s={org.susceptible_pct}
                        i={org.intermediate_pct}
                        r={org.resistant_pct}
                        showLabels
                      />
                      {org.not_available > 0 && (
                        <p className="mt-1 text-[10px] text-slate-400">
                          Excludes {org.not_available} &quot;Not available&quot; records from % calculation
                        </p>
                      )}

                      <div className="mt-4 flex gap-2">
                        <Link
                          to={`/microorganisms/${org.id}`}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0F2942] px-3 py-2 text-xs font-semibold text-white hover:bg-[#163A5C]"
                        >
                          <span>Inspect AST Profile</span>
                          <ArrowRight className="h-3.5 w-3.5 text-teal-300" />
                        </Link>
                        {org.global_id && (
                          <Link
                            to={`/explorer/${org.global_id}`}
                            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#0F2942] hover:border-teal-400"
                            title="View 8-tab global taxonomy, genomes & provenance"
                          >
                            8-Tab
                          </Link>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {(org.strain_count || 0) > 0 || (org.genome_count || 0) > 0 || (org.amr_count || 0) > 0 ? (
                      <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-center text-xs">
                        <div>
                          <p className="font-mono-data font-bold text-[#0F2942]">
                            {(org.strain_count || 0).toLocaleString()}
                          </p>
                          <p className="text-[10px] text-slate-500">Strains</p>
                        </div>
                        <div>
                          <p className="font-mono-data font-bold text-teal-700">
                            {(org.genome_count || 0).toLocaleString()}
                          </p>
                          <p className="text-[10px] text-slate-500">Genomes</p>
                        </div>
                        <div>
                          <p className="font-mono-data font-bold text-slate-700">
                            {(org.amr_count || 0).toLocaleString()}
                          </p>
                          <p className="text-[10px] text-slate-500">AMR Refs</p>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-center text-xs">
                        <div>
                          <p className="font-mono-data font-bold text-[#0F2942]">
                            {(org.synonym_count || 0).toLocaleString()}
                          </p>
                          <p className="text-[10px] text-slate-500">Synonyms</p>
                        </div>
                        <div>
                          <p className="font-mono-data font-bold text-teal-700">
                            {(org.external_id_count || 0).toLocaleString()}
                          </p>
                          <p className="text-[10px] text-slate-500">Ext IDs</p>
                        </div>
                        <div>
                          <p className="font-mono-data font-bold text-slate-700">
                            {(org.reference_count || 0).toLocaleString()}
                          </p>
                          <p className="text-[10px] text-slate-500">Refs</p>
                        </div>
                      </div>
                    )}

                    <div className="mt-4 border-t border-slate-100 pt-3.5">
                      {org.has_phenotypic_amr && (org.susceptible + org.intermediate + org.resistant > 0) ? (
                        <>
                          <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                            <span>Actual Lab S / I / R (BV-BRC)</span>
                            <span>{org.total_records.toLocaleString()} rows</span>
                          </div>
                          <SusceptibilityBar
                            s={org.susceptible_pct}
                            i={org.intermediate_pct}
                            r={org.resistant_pct}
                            showLabels
                          />
                        </>
                      ) : (
                        <>
                          <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-500">
                            <span>Taxonomy &amp; Provenance Coverage</span>
                            <span>{org.taxonomy_ranks_filled || 0}/8 ranks</span>
                          </div>
                          <MetadataCoverageBar
                            ranksFilled={org.taxonomy_ranks_filled}
                            synonymCount={org.synonym_count}
                            externalIdCount={org.external_id_count}
                            strainCount={org.strain_count}
                            genomeCount={org.genome_count}
                            referenceCount={org.reference_count}
                            showLabels
                          />
                          <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
                            Source-reported taxonomy / metadata · No isolate-level lab AST rows imported yet.
                          </p>
                        </>
                      )}
                      {org.global_sources?.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap gap-1">
                          {org.global_sources.map((src) => (
                            <span key={src} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono-data text-[10px] text-slate-600">
                              {src}
                            </span>
                          ))}
                        </div>
                      )}
                      <Link
                        to={`/explorer/${org.global_id}`}
                        className="mt-3.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#0F2942]/20 bg-[#F2F6FA] px-4 py-2 text-xs font-semibold text-[#0F2942] transition-colors hover:bg-[#0F2942] hover:text-white"
                      >
                        <span>Inspect 8-Tab Profile</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  </>
                )}
              </div>
            </SpotlightCard>
            );
          })}
        </div>
        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs text-slate-600">
            <span>
              Page <strong>{page}</strong> of <strong>{totalPages}</strong> · Showing{' '}
              <strong>{(page - 1) * PAGE_SIZE + 1}</strong>–<strong>{Math.min(page * PAGE_SIZE, organisms.length)}</strong> of{' '}
              <strong>{organisms.length.toLocaleString()}</strong> microorganisms
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => { setPage(1); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-[#0F2942] hover:border-teal-400 disabled:opacity-40"
              >
                First
              </button>
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => { setPage((p) => Math.max(1, p - 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-[#0F2942] hover:border-teal-400 disabled:opacity-40"
              >
                ← Prev
              </button>
              <div className="inline-flex items-center gap-1 px-1">
                <span>Go to</span>
                <input
                  type="number"
                  min={1}
                  max={totalPages}
                  value={page}
                  aria-label="Jump to page number"
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (val >= 1 && val <= totalPages) setPage(val);
                  }}
                  className="w-16 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-center font-mono-data text-xs font-semibold text-[#0F2942] focus:border-teal-500 focus:bg-white focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => { setPage((p) => Math.min(totalPages, p + 1)); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-[#0F2942] hover:border-teal-400 disabled:opacity-40"
              >
                Next →
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => { setPage(totalPages); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-[#0F2942] hover:border-teal-400 disabled:opacity-40"
              >
                Last
              </button>
            </div>
          </div>
        )}
        </>
      ) : (
        <DataTable columns={tableColumns} rows={organisms} initialSortKey="total_records" initialSortDir="desc" pageSize={20} />
      )}
    </div>
  );
}
