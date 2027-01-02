import React from 'react';

/**
 * Honest taxonomic & provenance coverage bar computed strictly from real SQLite fields.
 * Never fabricates or displays S/I/R resistance percentages when lab AST rows are absent.
 */
export default function MetadataCoverageBar({
  ranksFilled = 0,
  ranksTotal = 8,
  synonymCount = 0,
  externalIdCount = 0,
  strainCount = 0,
  genomeCount = 0,
  referenceCount = 0,
  showLabels = false,
  heightClass = 'h-2.5',
}) {
  const safeRanks = Math.max(0, Math.min(ranksTotal, Number(ranksFilled) || 0));
  const synPlusIds = (Number(synonymCount) || 0) + (Number(externalIdCount) || 0);
  const evidenceItems =
    (Number(strainCount) || 0) + (Number(genomeCount) || 0) + (Number(referenceCount) || 0);

  // Factual proportional width across three verified metadata pillars (max 100% total)
  const rankPct = (safeRanks / ranksTotal) * 68;
  const crossIdPct =
    ((Number(synonymCount) > 0 ? 1 : 0) + (Number(externalIdCount) > 0 ? 1 : 0)) * 8;
  const evidencePct =
    ((Number(strainCount) > 0 ? 5.5 : 0) +
      (Number(genomeCount) > 0 ? 5.5 : 0) +
      (Number(referenceCount) > 0 ? 5 : 0));

  return (
    <div className="w-full min-w-[120px]">
      <div
        className={`flex w-full overflow-hidden rounded-full bg-slate-100 ${heightClass}`}
        role="img"
        aria-label={`Taxonomy completeness ${safeRanks} of ${ranksTotal} ranks, ${synPlusIds} cross-DB IDs & synonyms, ${evidenceItems} strain/genome/reference links`}
      >
        {rankPct > 0 && (
          <div
            className="bg-[#0F2942] transition-all duration-300"
            style={{ width: `${rankPct.toFixed(1)}%` }}
            title={`Taxonomic lineage populated: ${safeRanks}/${ranksTotal} ranks`}
          />
        )}
        {crossIdPct > 0 && (
          <div
            className="bg-sky-600 transition-all duration-300"
            style={{ width: `${crossIdPct.toFixed(1)}%` }}
            title={`Cross-DB identifiers & synonyms: ${synPlusIds.toLocaleString()}`}
          />
        )}
        {evidencePct > 0 && (
          <div
            className="bg-teal-600 transition-all duration-300"
            style={{ width: `${evidencePct.toFixed(1)}%` }}
            title={`Linked strains/genomes/references: ${evidenceItems.toLocaleString()}`}
          />
        )}
      </div>

      {showLabels && (
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-medium tabular-nums">
          <span className="text-[#0F2942]">Ranks {safeRanks}/{ranksTotal}</span>
          <span className="text-sky-700">IDs/Syn {synPlusIds.toLocaleString()}</span>
          <span className="text-teal-700">Links {evidenceItems.toLocaleString()}</span>
        </div>
      )}
    </div>
  );
}
