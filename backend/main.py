"""
MICROBIAL INTELLIGENCE — Central Live-Data FastAPI Backend.

Architecture:
  External Sources (BV-BRC, WHO GLASS, CDC, CARD, NCBI, AMRnet, ICMR status)
    -> backend/connectors/sources.py
    -> Cleaned & Standardised SQLite cache (backend/microbial_intelligence.db)
    -> Unified REST API serving all 6 website modules + ML + Reports
"""

import gzip
import json
import os
import shutil
import sqlite3
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional


def _load_root_dotenv() -> None:
    """Load key=value pairs from project-root .env without overriding OS env vars."""
    env_path = Path(__file__).resolve().parents[1] / ".env"
    if not env_path.is_file():
        return
    for raw in env_path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        key = k.strip()
        val = v.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = val


_load_root_dotenv()

import joblib
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from pydantic import BaseModel

from backend.auth import ensure_env_admin_seed
from backend.connectors.sources import run_all_checks
from backend.db import run_migrations
from backend.routers.auth_router import router as auth_router
from backend.routers.datacenter_router import router as datacenter_router
from backend.routers.explorer_router import router as explorer_router
from backend.scheduler import start_scheduler, stop_scheduler

ROOT = Path(__file__).resolve().parents[1]
PROCESSED = ROOT / "datasets" / "processed"
MODELS_DIR = ROOT / "ml" / "models"
DB_PATH = Path(__file__).resolve().parent / "microbial_intelligence.db"

app = FastAPI(
    title="MICROBIAL INTELLIGENCE Live API",
    description="Central live data layer connecting authentic AST/AMR sources, CARD genomics, WHO/CDC surveillance, dynamic reports, and leak-free ML predictions.",
    version="2.0.0",
)

app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5174",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(datacenter_router)
app.include_router(explorer_router)

ML_ARTIFACT = None
VALIDATION_SUMMARY: Dict[str, Any] = {}
MODEL_EVALUATION: Dict[str, Any] = {}
LAST_SYNC_TIMESTAMP: str = ""

# Standardised organism taxonomy reference (non-statistical metadata only)
ORGANISM_TAXONOMY = {
    "Escherichia coli": {
        "slug": "escherichia-coli",
        "code": "ECO",
        "gram_stain": "Gram-negative",
        "category": "Enterobacterales",
        "taxonomy": {
            "domain": "Bacteria",
            "phylum": "Pseudomonadota",
            "class": "Gammaproteobacteria",
            "order": "Enterobacterales",
            "family": "Enterobacteriaceae",
            "genus": "Escherichia",
            "species": "Escherichia coli",
        },
        "description": "Gram-negative rod in Enterobacteriaceae widely monitored for beta-lactam, carbapenem, fluoroquinolone, and aminoglycoside susceptibility.",
        "references": [
            {"label": "NCBI Taxonomy (562)", "url": "https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=562"},
            {"label": "CARD Database", "url": "https://card.mcmaster.ca/"},
            {"label": "BV-BRC Genome Browser", "url": "https://www.bv-brc.org/view/Taxonomy/562"},
        ],
    },
    "Klebsiella pneumoniae": {
        "slug": "klebsiella-pneumoniae",
        "code": "KPN",
        "gram_stain": "Gram-negative",
        "category": "Enterobacterales",
        "taxonomy": {
            "domain": "Bacteria",
            "phylum": "Pseudomonadota",
            "class": "Gammaproteobacteria",
            "order": "Enterobacterales",
            "family": "Enterobacteriaceae",
            "genus": "Klebsiella",
            "species": "Klebsiella pneumoniae",
        },
        "description": "Encapsulated Gram-negative bacillus monitored globally for ESBL and carbapenemase-associated antimicrobial resistance.",
        "references": [
            {"label": "NCBI Taxonomy (573)", "url": "https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=573"},
            {"label": "CARD Database", "url": "https://card.mcmaster.ca/"},
            {"label": "BV-BRC Genome Browser", "url": "https://www.bv-brc.org/view/Taxonomy/573"},
        ],
    },
    "Staphylococcus aureus": {
        "slug": "staphylococcus-aureus",
        "code": "SAU",
        "gram_stain": "Gram-positive",
        "category": "Gram-positive Cocci",
        "taxonomy": {
            "domain": "Bacteria",
            "phylum": "Bacillota",
            "class": "Bacilli",
            "order": "Bacillales",
            "family": "Staphylococcaceae",
            "genus": "Staphylococcus",
            "species": "Staphylococcus aureus",
        },
        "description": "Cluster-forming Gram-positive coccus monitored in AST networks for beta-lactam, macrolide, tetracycline, glycopeptide, and oxazolidinone panels.",
        "references": [
            {"label": "NCBI Taxonomy (1280)", "url": "https://www.ncbi.nlm.nih.gov/Taxonomy/Browser/wwwtax.cgi?id=1280"},
            {"label": "CARD Database", "url": "https://card.mcmaster.ca/"},
            {"label": "BV-BRC Genome Browser", "url": "https://www.bv-brc.org/view/Taxonomy/1280"},
        ],
    },
}

SLUG_TO_SPECIES = {v["slug"]: k for k, v in ORGANISM_TAXONOMY.items()}

DOWNLOADABLE_FILES = {
    "master_ast_dataset.csv",
    "indian_ast_dataset.csv",
    "e_coli_ast.csv",
    "klebsiella_ast.csv",
    "staphylococcus_ast.csv",
    "genomic_resistance_data.csv",
    "cdc_reference_mic_distributions.csv",
    "who_glass_country_summary.csv",
    "dataset_source_registry.csv",
    "data_quality_report.csv",
    "ml_prepared_dataset.csv",
    "data_dictionary.md",
    "README.md",
}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def load_artifacts():
    global ML_ARTIFACT, VALIDATION_SUMMARY, MODEL_EVALUATION
    val_path = PROCESSED / "validation_summary.json"
    if val_path.exists():
        VALIDATION_SUMMARY = json.loads(val_path.read_text(encoding="utf-8"))

    eval_path = MODELS_DIR / "model_evaluation.json"
    if eval_path.exists():
        MODEL_EVALUATION = json.loads(eval_path.read_text(encoding="utf-8"))

    model_path = MODELS_DIR / "amr_metadata_model.joblib"
    if model_path.exists():
        ML_ARTIFACT = joblib.load(model_path)


def build_sqlite_db():
    global LAST_SYNC_TIMESTAMP
    master_csv = PROCESSED / "master_ast_dataset.csv"
    if not master_csv.exists():
        print("[warn] master_ast_dataset.csv missing.")
        return

    df = pd.read_csv(master_csv, dtype=str).fillna("")
    df["collection_year"] = df["collection_date"].str.extract(r"^(\d{4})")[0].fillna("")
    # Add unified schema retrieval_timestamp if absent
    if "retrieval_timestamp" not in df.columns:
        df["retrieval_timestamp"] = VALIDATION_SUMMARY.get("generated_at", utc_now())

    conn = sqlite3.connect(DB_PATH)
    df.to_sql("ast_records", conn, if_exists="replace", index=False)
    for col in [
        "microorganism",
        "antibiotic_name",
        "antibiotic_class",
        "country",
        "susceptibility_result",
        "collection_year",
        "interpretation_standard",
        "data_source",
    ]:
        conn.execute(f"CREATE INDEX IF NOT EXISTS idx_ast_{col} ON ast_records({col})")

    card_csv = PROCESSED / "genomic_resistance_data.csv"
    if card_csv.exists():
        pd.read_csv(card_csv, dtype=str).fillna("").to_sql("card_genes", conn, if_exists="replace", index=False)

    who_csv = PROCESSED / "who_glass_country_summary.csv"
    if who_csv.exists():
        pd.read_csv(who_csv, dtype=str).fillna("").to_sql("who_glass", conn, if_exists="replace", index=False)

    cdc_csv = PROCESSED / "cdc_reference_mic_distributions.csv"
    if cdc_csv.exists():
        pd.read_csv(cdc_csv, dtype=str).fillna("").to_sql("cdc_mic", conn, if_exists="replace", index=False)

    conn.commit()
    conn.close()
    LAST_SYNC_TIMESTAMP = utc_now()
    print(f"[DB] Indexed {len(df)} real AST records into {DB_PATH.name}")


def _bootstrap_seed_db_if_empty() -> None:
    """Restore pre-populated SQLite snapshot when deployed without a persistent .db file."""
    seed_gz = Path(__file__).resolve().parent / "seed_db.sqlite.gz"
    if not seed_gz.is_file():
        return
    needs_seed = not DB_PATH.exists() or DB_PATH.stat().st_size == 0
    if not needs_seed:
        try:
            conn = sqlite3.connect(DB_PATH)
            has_tbl = conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name='microorganisms'"
            ).fetchone()
            cnt = conn.execute("SELECT COUNT(*) FROM microorganisms").fetchone()[0] if has_tbl else 0
            conn.close()
            needs_seed = cnt == 0
        except Exception:
            needs_seed = True
    if not needs_seed:
        return
    tmp_path = DB_PATH.with_suffix(".db.tmp")
    with gzip.open(seed_gz, "rb") as src, open(tmp_path, "wb") as dst:
        shutil.copyfileobj(src, dst)
    os.replace(tmp_path, DB_PATH)
    print(f"[DB] Bootstrapped full database from {seed_gz.name}")


@app.on_event("startup")
def on_startup():
    _bootstrap_seed_db_if_empty()
    load_artifacts()
    build_sqlite_db()
    # Apply non-destructive migrations for Global Microorganism Data Center & Auth
    try:
        applied = run_migrations(DB_PATH)
        if applied:
            print(f"[DB] Applied migrations: {', '.join(applied)}")
        ensure_env_admin_seed()
        start_scheduler()
    except Exception as exc:
        print(f"[warn] Data Center migration/scheduler warning: {exc}")
    # Populate initial non-blocking status snapshot from local cache
    try:
        conn = sqlite3.connect(DB_PATH)
        has_status = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='source_sync_status'"
        ).fetchone()
        conn.close()
        if not has_status:
            run_all_checks(DB_PATH, live_fetch=False)
    except Exception as exc:
        print(f"[warn] Initial source status snapshot warning: {exc}")


@app.on_event("shutdown")
def on_shutdown():
    stop_scheduler()


def get_conn():
    if not DB_PATH.exists():
        raise HTTPException(status_code=503, detail="Database not initialized.")
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def build_ast_where(
    organism: Optional[str] = None,
    antibiotic: Optional[str] = None,
    antibiotics: Optional[List[str]] = None,
    country: Optional[str] = None,
    source: Optional[str] = None,
    susceptibility: Optional[str] = None,
    standard: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    has_mic: Optional[bool] = False,
):
    clauses = []
    params: List[Any] = []

    if organism and organism != "all":
        clauses.append("microorganism = ?")
        params.append(SLUG_TO_SPECIES.get(organism, organism))
    if antibiotics:
        clean_abs = [a for a in antibiotics if a and a != "all"]
        if clean_abs:
            placeholders = ",".join("?" for _ in clean_abs)
            clauses.append(f"antibiotic_name IN ({placeholders})")
            params.extend(clean_abs)
    elif antibiotic and antibiotic != "all":
        clauses.append("antibiotic_name = ?")
        params.append(antibiotic)
    if country and country != "all":
        clauses.append("country = ?")
        params.append(country)
    if source and source != "all":
        clauses.append("data_source = ?")
        params.append(source)
    if susceptibility and susceptibility != "all":
        clauses.append("susceptibility_result = ?")
        params.append(susceptibility)
    if standard and standard != "all":
        clauses.append("interpretation_standard = ?")
        params.append(standard)
    if date_from:
        clauses.append("collection_year != '' AND collection_year >= ?")
        params.append(str(date_from)[:4])
    if date_to:
        clauses.append("collection_year != '' AND collection_year <= ?")
        params.append(str(date_to)[:4])
    if has_mic:
        clauses.append("MIC_value != ''")

    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    return where, params


@app.get("/api/v1/health")
def health():
    return {
        "status": "ok",
        "live_data_mode": True,
        "database_ready": DB_PATH.exists(),
        "ml_model_loaded": ML_ARTIFACT is not None,
        "total_real_ast_records": VALIDATION_SUMMARY.get("total_real_ast_observations", 0),
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
    }


@app.get("/api/v1/datasets/status")
def datasets_status():
    conn = get_conn()
    try:
        rows = []
        has_table = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='source_sync_status'"
        ).fetchone()
        if has_table:
            rows = [dict(r) for r in conn.execute("SELECT * FROM source_sync_status").fetchall()]
    finally:
        conn.close()

    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "sources": rows,
        "connected_count": sum(1 for r in rows if r.get("status") in {"connected", "available"}),
        "restricted_count": sum(1 for r in rows if r.get("status") == "restricted"),
        "api_key_required_count": sum(1 for r in rows if r.get("status") == "api_key_required"),
    }


@app.post("/api/v1/datasets/refresh")
def datasets_refresh():
    """Manually checks live reachability across all 7 connectors and refreshes WHO GLASS / AMRnet when configured."""
    global LAST_SYNC_TIMESTAMP
    statuses = run_all_checks(DB_PATH, live_fetch=True)
    LAST_SYNC_TIMESTAMP = utc_now()
    return {
        "status": "refreshed",
        "refreshed_at": LAST_SYNC_TIMESTAMP,
        "sources": statuses,
    }


@app.get("/api/v1/datasets/summary")
def datasets_summary():
    sources = []
    quality = []
    src_path = PROCESSED / "dataset_source_registry.csv"
    qual_path = PROCESSED / "data_quality_report.csv"
    if src_path.exists():
        sources = pd.read_csv(src_path).fillna("").to_dict(orient="records")
    if qual_path.exists():
        quality = pd.read_csv(qual_path).fillna("").to_dict(orient="records")

    conn = get_conn()
    try:
        ast_orgs = [r[0] for r in conn.execute("SELECT DISTINCT microorganism FROM ast_records WHERE microorganism != '' ORDER BY 1")]
        all_orgs = list(ast_orgs)
        global_only_orgs = []
        if conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='microorganisms'").fetchone():
            ast_lower = {o.strip().lower() for o in ast_orgs}
            for r in conn.execute("SELECT DISTINCT scientific_name FROM microorganisms WHERE scientific_name != '' ORDER BY 1"):
                name = r[0]
                if name.strip().lower() not in ast_lower:
                    global_only_orgs.append(name)
            all_orgs = sorted(set(ast_orgs + global_only_orgs))

        filter_options = {
            "microorganisms": all_orgs,
            "microorganisms_with_ast": ast_orgs,
            "microorganisms_global_only": global_only_orgs,
            "antibiotics": [r[0] for r in conn.execute("SELECT DISTINCT antibiotic_name FROM ast_records WHERE antibiotic_name != '' ORDER BY 1")],
            "countries": [r[0] for r in conn.execute("SELECT DISTINCT country FROM ast_records WHERE country != '' ORDER BY 1")],
            "sources": [r[0] for r in conn.execute("SELECT DISTINCT data_source FROM ast_records WHERE data_source != '' ORDER BY 1")],
            "standards": [r[0] for r in conn.execute("SELECT DISTINCT interpretation_standard FROM ast_records WHERE interpretation_standard != '' ORDER BY 1")],
            "years": [r[0] for r in conn.execute("SELECT DISTINCT collection_year FROM ast_records WHERE collection_year != '' ORDER BY 1")],
        }
        sync_rows = []
        if conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='source_sync_status'").fetchone():
            sync_rows = [dict(r) for r in conn.execute("SELECT * FROM source_sync_status").fetchall()]
    finally:
        conn.close()

    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "validation": VALIDATION_SUMMARY,
        "source_registry": sources,
        "sync_status": sync_rows,
        "data_quality": quality,
        "filter_options": filter_options,
        "downloadable_files": sorted(DOWNLOADABLE_FILES),
    }


@app.get("/api/v1/microorganisms")
def list_microorganisms(
    search: Optional[str] = None,
    letter: Optional[str] = None,
    category: Optional[str] = None,
    gram: Optional[str] = None,
    group: Optional[str] = None,
    has_ast: Optional[str] = None,
):
    conn = get_conn()
    try:
        stats_rows = conn.execute(
            """
            SELECT microorganism,
                   COUNT(*) as total_records,
                   COUNT(DISTINCT genome_id) as unique_isolates,
                   COUNT(DISTINCT country) FILTER (WHERE country != '') as country_count,
                   SUM(CASE WHEN country='India' THEN 1 ELSE 0 END) as india_records,
                   SUM(CASE WHEN MIC_value != '' THEN 1 ELSE 0 END) as mic_records,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as susceptible,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as intermediate,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as resistant,
                   SUM(CASE WHEN susceptibility_result='Not available' THEN 1 ELSE 0 END) as not_available,
                   MIN(CASE WHEN collection_year != '' THEN collection_year END) as min_year,
                   MAX(CASE WHEN collection_year != '' THEN collection_year END) as max_year,
                   GROUP_CONCAT(DISTINCT data_source) as sources
            FROM ast_records
            GROUP BY microorganism
            ORDER BY microorganism
            """
        ).fetchall()

        # Load all global canonical microorganisms with fast pre-aggregated lookup maps
        global_by_norm = {}
        global_rows = []
        has_global_table = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='microorganisms'"
        ).fetchone()
        if has_global_table:
            strain_counts = dict(conn.execute("SELECT microorganism_id, COUNT(*) FROM microorganism_strains GROUP BY microorganism_id").fetchall())
            genome_counts = dict(conn.execute("SELECT microorganism_id, COUNT(*) FROM microorganism_genomes GROUP BY microorganism_id").fetchall())
            amr_counts = dict(conn.execute("SELECT microorganism_id, COUNT(*) FROM antimicrobial_resistance WHERE microorganism_id IS NOT NULL GROUP BY microorganism_id").fetchall())
            pheno_sir = {
                r[0]: {"total": r[1], "s": r[2], "i": r[3], "r": r[4], "na": r[5]}
                for r in conn.execute(
                    """
                    SELECT microorganism_id,
                           COUNT(*) AS total,
                           SUM(CASE WHEN phenotype='Susceptible' THEN 1 ELSE 0 END) AS s,
                           SUM(CASE WHEN phenotype='Intermediate' THEN 1 ELSE 0 END) AS i,
                           SUM(CASE WHEN phenotype='Resistant' THEN 1 ELSE 0 END) AS r,
                           SUM(CASE WHEN phenotype='Not available' OR phenotype IS NULL THEN 1 ELSE 0 END) AS na
                    FROM antimicrobial_resistance
                    WHERE evidence_type='phenotypic' AND microorganism_id IS NOT NULL
                    GROUP BY microorganism_id
                    """
                ).fetchall()
            }
            syn_counts = dict(conn.execute("SELECT microorganism_id, COUNT(*) FROM microorganism_synonyms GROUP BY microorganism_id").fetchall())
            ext_counts = dict(conn.execute("SELECT microorganism_id, COUNT(*) FROM microorganism_external_ids GROUP BY microorganism_id").fetchall())
            ref_counts = dict(conn.execute("SELECT microorganism_id, COUNT(*) FROM data_references WHERE microorganism_id IS NOT NULL GROUP BY microorganism_id").fetchall())
            char_grams = dict(conn.execute("SELECT microorganism_id, MAX(gram_stain) FROM microorganism_characteristics GROUP BY microorganism_id").fetchall())
            ref_sources = dict(conn.execute("SELECT microorganism_id, GROUP_CONCAT(DISTINCT source_id) FROM data_references GROUP BY microorganism_id").fetchall())

            raw_rows = conn.execute("SELECT * FROM microorganisms ORDER BY scientific_name ASC").fetchall()
            for gr in raw_rows:
                gd = dict(gr)
                mid = gd["id"]
                gd["strain_count"] = strain_counts.get(mid, 0)
                gd["genome_count"] = genome_counts.get(mid, 0)
                gd["amr_count"] = amr_counts.get(mid, 0)
                gd["pheno_sir"] = pheno_sir.get(mid)
                gd["synonym_count"] = syn_counts.get(mid, 0)
                gd["external_id_count"] = ext_counts.get(mid, 0)
                gd["reference_count"] = ref_counts.get(mid, 0)
                gd["char_gram"] = char_grams.get(mid)
                gd["global_sources"] = ref_sources.get(mid)
                gd["taxonomy_ranks_filled"] = sum(
                    1
                    for k in ("domain", "kingdom", "phylum", "class_name", "order_name", "family", "genus", "species")
                    if gd.get(k) and str(gd.get(k)).strip()
                )
                global_rows.append(gd)
                global_by_norm[str(gd["scientific_name"]).strip().lower()] = gd

        results = []
        seen_norms = set()

        # 1. Add all AST-backed organisms first (preserving full S/I/R & existing contract)
        for r in stats_rows:
            species = r["microorganism"]
            norm = species.strip().lower()
            seen_norms.add(norm)
            meta = ORGANISM_TAXONOMY.get(species, {})
            ginfo = global_by_norm.get(norm)
            valid_sir = r["susceptible"] + r["intermediate"] + r["resistant"]
            item = {
                "id": meta.get("slug", species.lower().replace(" ", "-")),
                "global_id": ginfo["id"] if ginfo else None,
                "code": meta.get("code", species[:3].upper()),
                "scientific_name": species,
                "common_name": ginfo.get("common_name") if ginfo else None,
                "gram_stain": meta.get("gram_stain", ginfo.get("char_gram") if ginfo else "Unknown") or "Unknown",
                "category": meta.get("category", ginfo.get("organism_group") if ginfo else "Bacteria"),
                "organism_group": ginfo.get("organism_group") if ginfo else "Bacteria",
                "domain": ginfo.get("domain") if ginfo else meta.get("taxonomy", {}).get("domain", "Bacteria"),
                "canonical_taxonomy_id": ginfo.get("canonical_taxonomy_id") if ginfo else None,
                "taxonomy_authority": ginfo.get("taxonomy_authority") if ginfo else None,
                "quality_state": ginfo.get("quality_state") if ginfo else "Source-reported",
                "taxonomy": meta.get("taxonomy", {"species": species}),
                "description": meta.get("description", ""),
                "has_ast_data": True,
                "total_records": r["total_records"],
                "unique_isolates": r["unique_isolates"],
                "country_count": r["country_count"],
                "india_records": r["india_records"],
                "mic_records": r["mic_records"],
                "strain_count": ginfo["strain_count"] if ginfo else r["unique_isolates"],
                "genome_count": ginfo["genome_count"] if ginfo else 0,
                "amr_count": ginfo["amr_count"] if ginfo else r["total_records"],
                "synonym_count": ginfo["synonym_count"] if ginfo else 0,
                "external_id_count": ginfo["external_id_count"] if ginfo else 0,
                "reference_count": ginfo["reference_count"] if ginfo else 0,
                "taxonomy_ranks_filled": (
                    ginfo["taxonomy_ranks_filled"]
                    if ginfo
                    else sum(
                        1
                        for k in ("domain", "kingdom", "phylum", "class", "order", "family", "genus", "species")
                        if meta.get("taxonomy", {}).get(k)
                    )
                ),
                "susceptible": r["susceptible"],
                "intermediate": r["intermediate"],
                "resistant": r["resistant"],
                "not_available": r["not_available"],
                "susceptible_pct": round((r["susceptible"] / valid_sir) * 100, 1) if valid_sir else 0.0,
                "intermediate_pct": round((r["intermediate"] / valid_sir) * 100, 1) if valid_sir else 0.0,
                "resistant_pct": round((r["resistant"] / valid_sir) * 100, 1) if valid_sir else 0.0,
                "date_range": f"{r['min_year']}–{r['max_year']}" if r["min_year"] else "Not reported",
                "sources": r["sources"] or "BV-BRC (Laboratory Method)",
                "global_sources": ginfo["global_sources"].split(",") if ginfo and ginfo.get("global_sources") else [],
                "record_category": "Actual laboratory AST phenotype",
            }
            results.append(item)

        # 2. Append all other global canonical organisms (honest zero-AST representation)
        for gr in global_rows:
            ginfo = dict(gr)
            species = ginfo["scientific_name"]
            norm = species.strip().lower()
            if norm in seen_norms:
                continue
            seen_norms.add(norm)
            parts = [p for p in species.replace("[", "").replace("]", "").split() if p]
            code = (parts[0][:1] + parts[1][:2]).upper() if len(parts) >= 2 else species[:3].upper()
            desc_parts = [
                p for p in [
                    ginfo.get("domain"),
                    ginfo.get("phylum"),
                    ginfo.get("family"),
                ] if p
            ]
            item = {
                "id": f"global-{ginfo['id']}",
                "global_id": ginfo["id"],
                "code": code,
                "scientific_name": species,
                "common_name": ginfo.get("common_name"),
                "gram_stain": ginfo.get("char_gram") or "Not reported",
                "category": ginfo.get("organism_group") or "Other",
                "organism_group": ginfo.get("organism_group") or "Other",
                "domain": ginfo.get("domain"),
                "canonical_taxonomy_id": ginfo.get("canonical_taxonomy_id"),
                "taxonomy_authority": ginfo.get("taxonomy_authority"),
                "quality_state": ginfo.get("quality_state") or "Source-reported",
                "taxonomy": {
                    "domain": ginfo.get("domain"),
                    "kingdom": ginfo.get("kingdom"),
                    "phylum": ginfo.get("phylum"),
                    "class": ginfo.get("class_name"),
                    "order": ginfo.get("order_name"),
                    "family": ginfo.get("family"),
                    "genus": ginfo.get("genus"),
                    "species": ginfo.get("species") or species,
                },
                "description": (
                    f"{ginfo.get('organism_group') or 'Microorganism'} lineage: {' → '.join(desc_parts)}."
                    if desc_parts
                    else f"{ginfo.get('organism_group') or 'Microorganism'} taxonomy record imported from connected global scientific databases."
                ),
                "has_ast_data": False,
                "has_phenotypic_amr": bool(ginfo.get("pheno_sir") and ginfo["pheno_sir"]["total"] > 0),
                "total_records": ginfo["pheno_sir"]["total"] if ginfo.get("pheno_sir") else 0,
                "unique_isolates": ginfo["strain_count"],
                "country_count": 0,
                "india_records": 0,
                "mic_records": 0,
                "strain_count": ginfo["strain_count"],
                "genome_count": ginfo["genome_count"],
                "amr_count": ginfo["amr_count"],
                "synonym_count": ginfo["synonym_count"],
                "external_id_count": ginfo["external_id_count"],
                "reference_count": ginfo["reference_count"],
                "taxonomy_ranks_filled": ginfo["taxonomy_ranks_filled"],
                "susceptible": ginfo["pheno_sir"]["s"] if ginfo.get("pheno_sir") else 0,
                "intermediate": ginfo["pheno_sir"]["i"] if ginfo.get("pheno_sir") else 0,
                "resistant": ginfo["pheno_sir"]["r"] if ginfo.get("pheno_sir") else 0,
                "not_available": ginfo["pheno_sir"]["na"] if ginfo.get("pheno_sir") else 0,
                "susceptible_pct": (
                    round((ginfo["pheno_sir"]["s"] / max(1, ginfo["pheno_sir"]["s"] + ginfo["pheno_sir"]["i"] + ginfo["pheno_sir"]["r"])) * 100, 1)
                    if ginfo.get("pheno_sir") and (ginfo["pheno_sir"]["s"] + ginfo["pheno_sir"]["i"] + ginfo["pheno_sir"]["r"]) > 0
                    else 0.0
                ),
                "intermediate_pct": (
                    round((ginfo["pheno_sir"]["i"] / max(1, ginfo["pheno_sir"]["s"] + ginfo["pheno_sir"]["i"] + ginfo["pheno_sir"]["r"])) * 100, 1)
                    if ginfo.get("pheno_sir") and (ginfo["pheno_sir"]["s"] + ginfo["pheno_sir"]["i"] + ginfo["pheno_sir"]["r"]) > 0
                    else 0.0
                ),
                "resistant_pct": (
                    round((ginfo["pheno_sir"]["r"] / max(1, ginfo["pheno_sir"]["s"] + ginfo["pheno_sir"]["i"] + ginfo["pheno_sir"]["r"])) * 100, 1)
                    if ginfo.get("pheno_sir") and (ginfo["pheno_sir"]["s"] + ginfo["pheno_sir"]["i"] + ginfo["pheno_sir"]["r"]) > 0
                    else 0.0
                ),
                "date_range": "Taxonomy / Metadata",
                "sources": (ginfo.get("global_sources") or "global_db").upper(),
                "global_sources": ginfo["global_sources"].split(",") if ginfo.get("global_sources") else [],
                "record_category": "Canonical taxonomy / genome metadata (no isolate-level AST imported yet)",
            }
            results.append(item)

        # Compute available filter facets from ALL organisms before filtering
        available_letters = sorted({x["scientific_name"].lstrip("[")[0].upper() for x in results if x["scientific_name"].lstrip("[")})
        available_groups = sorted({x["organism_group"] for x in results if x.get("organism_group")})

        # Sort richest organisms first (legacy AST -> extended phenotypic AMR -> genomes/strains -> refs/synonyms)
        results.sort(
            key=lambda x: (
                0 if x["has_ast_data"] else 1,
                -(x.get("amr_count") or 0),
                -(x.get("genome_count") or 0),
                -(x.get("strain_count") or 0),
                -(x.get("reference_count") or 0),
                -(x.get("synonym_count") or 0),
                x["scientific_name"].lower(),
            )
        )

        # Apply filters
        filtered = []
        q = search.strip().lower() if search else ""
        for item in results:
            if q and (
                q not in item["scientific_name"].lower()
                and q not in item["code"].lower()
                and q not in (item.get("common_name") or "").lower()
                and q not in (item.get("canonical_taxonomy_id") or "").lower()
                and q not in (item.get("organism_group") or "").lower()
            ):
                continue
            if letter and letter != "all" and not item["scientific_name"].lstrip("[").upper().startswith(letter.upper()):
                continue
            if category and category != "all" and item["category"] != category:
                continue
            if group and group != "all" and item["organism_group"] != group:
                continue
            if gram and gram != "all" and item["gram_stain"] != gram:
                continue
            if has_ast == "ast_only" and not item["has_ast_data"]:
                continue
            if has_ast == "global_only" and item["has_ast_data"]:
                continue
            filtered.append(item)
    finally:
        conn.close()

    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "record_category": "Combined AST phenotypes & global canonical microorganisms (strictly labelled)",
        "total_organisms": len(filtered),
        "total_ast_organisms": sum(1 for x in filtered if x["has_ast_data"]),
        "total_ast_records": sum(x["total_records"] for x in filtered),
        "total_genomes": sum(x["genome_count"] for x in filtered),
        "total_strains": sum(x["strain_count"] for x in filtered),
        "available_letters": available_letters,
        "available_groups": available_groups,
        "microorganisms": filtered,
    }


@app.get("/api/v1/microorganisms/{org_key}")
def microorganism_profile(org_key: str):
    species = SLUG_TO_SPECIES.get(org_key, org_key)
    meta = ORGANISM_TAXONOMY.get(species)
    conn = get_conn()
    try:
        exists = conn.execute(
            "SELECT COUNT(*) FROM ast_records WHERE microorganism = ?", [species]
        ).fetchone()[0]
        if exists == 0:
            raise HTTPException(status_code=404, detail=f"No live records found for '{org_key}'.")

        summary_row = conn.execute(
            """
            SELECT COUNT(*) as total_records,
                   COUNT(DISTINCT genome_id) as unique_isolates,
                   SUM(CASE WHEN country='India' THEN 1 ELSE 0 END) as india_records,
                   SUM(CASE WHEN MIC_value != '' THEN 1 ELSE 0 END) as mic_records,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as susceptible,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as intermediate,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as resistant,
                   SUM(CASE WHEN susceptibility_result='Not available' THEN 1 ELSE 0 END) as not_available,
                   MIN(CASE WHEN collection_year != '' THEN collection_year END) as min_year,
                   MAX(CASE WHEN collection_year != '' THEN collection_year END) as max_year
            FROM ast_records WHERE microorganism = ?
            """,
            [species],
        ).fetchone()

        ab_rows = conn.execute(
            """
            SELECT antibiotic_name, antibiotic_class,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as i,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r,
                   SUM(CASE WHEN susceptibility_result='Not available' THEN 1 ELSE 0 END) as na,
                   SUM(CASE WHEN MIC_value != '' THEN 1 ELSE 0 END) as mic_count
            FROM ast_records WHERE microorganism = ?
            GROUP BY antibiotic_name, antibiotic_class
            ORDER BY total DESC
            """,
            [species],
        ).fetchall()

        country_rows = conn.execute(
            """
            SELECT CASE WHEN country='' THEN 'Not reported' ELSE country END as country,
                   COUNT(*) as count
            FROM ast_records WHERE microorganism = ?
            GROUP BY 1 ORDER BY count DESC LIMIT 12
            """,
            [species],
        ).fetchall()

        specimen_rows = conn.execute(
            """
            SELECT CASE WHEN specimen_type='' THEN 'Not reported' ELSE specimen_type END as specimen,
                   COUNT(*) as count
            FROM ast_records WHERE microorganism = ?
            GROUP BY 1 ORDER BY count DESC LIMIT 10
            """,
            [species],
        ).fetchall()

        standard_rows = conn.execute(
            """
            SELECT CASE WHEN interpretation_standard='' THEN 'Not reported' ELSE interpretation_standard END as standard,
                   COUNT(*) as count
            FROM ast_records WHERE microorganism = ?
            GROUP BY 1 ORDER BY count DESC
            """,
            [species],
        ).fetchall()

        sample_records = conn.execute(
            "SELECT * FROM ast_records WHERE microorganism = ? ORDER BY record_id LIMIT 100",
            [species],
        ).fetchall()

        who_rows = conn.execute(
            "SELECT * FROM who_glass WHERE microorganism = ? AND country='India' ORDER BY year DESC",
            [species],
        ).fetchall()
    finally:
        conn.close()

    valid_sir = summary_row["susceptible"] + summary_row["intermediate"] + summary_row["resistant"]
    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "record_category": "Actual laboratory AST phenotype",
        "organism": {
            "id": meta["slug"] if meta else org_key,
            "code": meta["code"] if meta else species[:3].upper(),
            "scientific_name": species,
            "gram_stain": meta["gram_stain"] if meta else "Unknown",
            "category": meta["category"] if meta else "Bacteria",
            "taxonomy": meta["taxonomy"] if meta else {"species": species},
            "description": meta["description"] if meta else "",
            "references": meta["references"] if meta else [],
        },
        "summary": {
            "total_records": summary_row["total_records"],
            "unique_isolates": summary_row["unique_isolates"],
            "india_records": summary_row["india_records"],
            "mic_records": summary_row["mic_records"],
            "susceptible": summary_row["susceptible"],
            "intermediate": summary_row["intermediate"],
            "resistant": summary_row["resistant"],
            "not_available": summary_row["not_available"],
            "susceptible_pct": round((summary_row["susceptible"] / valid_sir) * 100, 1) if valid_sir else 0.0,
            "intermediate_pct": round((summary_row["intermediate"] / valid_sir) * 100, 1) if valid_sir else 0.0,
            "resistant_pct": round((summary_row["resistant"] / valid_sir) * 100, 1) if valid_sir else 0.0,
            "date_range": f"{summary_row['min_year']}–{summary_row['max_year']}" if summary_row["min_year"] else "Not reported",
        },
        "antibiotics": [
            {
                "antibiotic_name": r["antibiotic_name"],
                "antibiotic_class": r["antibiotic_class"],
                "total": r["total"],
                "s": r["s"],
                "i": r["i"],
                "r": r["r"],
                "na": r["na"],
                "mic_count": r["mic_count"],
                "s_pct": round((r["s"] / (r["s"] + r["i"] + r["r"])) * 100, 1) if (r["s"] + r["i"] + r["r"]) else 0.0,
                "i_pct": round((r["i"] / (r["s"] + r["i"] + r["r"])) * 100, 1) if (r["s"] + r["i"] + r["r"]) else 0.0,
                "r_pct": round((r["r"] / (r["s"] + r["i"] + r["r"])) * 100, 1) if (r["s"] + r["i"] + r["r"]) else 0.0,
            }
            for r in ab_rows
        ],
        "countries": [dict(r) for r in country_rows],
        "specimens": [dict(r) for r in specimen_rows],
        "standards": [dict(r) for r in standard_rows],
        "records_sample": [dict(r) for r in sample_records],
        "who_glass_india": [dict(r) for r in who_rows],
    }


@app.get("/api/v1/antibiotics")
def list_antibiotics(
    search: Optional[str] = None,
    drug_class: Optional[str] = None,
    organism: Optional[str] = None,
):
    where, params = build_ast_where(organism=organism)
    conn = get_conn()
    try:
        rows = conn.execute(
            f"""
            SELECT antibiotic_name,
                   antibiotic_class,
                   COUNT(*) as total_records,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as i,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r,
                   SUM(CASE WHEN susceptibility_result='Not available' THEN 1 ELSE 0 END) as na,
                   SUM(CASE WHEN MIC_value != '' THEN 1 ELSE 0 END) as mic_records,
                   GROUP_CONCAT(DISTINCT microorganism) as organisms,
                   GROUP_CONCAT(DISTINCT CASE WHEN interpretation_standard != '' THEN interpretation_standard END) as standards,
                   GROUP_CONCAT(DISTINCT CASE WHEN AST_testing_method != '' THEN AST_testing_method END) as methods
            FROM ast_records
            {where}
            GROUP BY antibiotic_name, antibiotic_class
            ORDER BY total_records DESC
            """,
            params,
        ).fetchall()

        catalog = []
        for r in rows:
            name = r["antibiotic_name"]
            dclass = r["antibiotic_class"]
            if search and search.strip().lower() not in name.lower() and search.strip().lower() not in dclass.lower():
                continue
            if drug_class and drug_class != "all" and dclass != drug_class:
                continue

            # Attach matched CARD genomic resistance mechanisms (strictly separated metadata!)
            card_hits = conn.execute(
                """
                SELECT DISTINCT resistance_gene, resistance_mechanism, gene_family, aro_accession
                FROM card_genes
                WHERE LOWER(drug_class) LIKE ? OR LOWER(resistance_gene) LIKE ?
                LIMIT 6
                """,
                [f"%{dclass.split(' ')[0].lower()}%", f"%{name.split('-')[0].lower()}%"],
            ).fetchall()

            valid_sir = r["s"] + r["i"] + r["r"]
            catalog.append({
                "antibiotic_name": name,
                "antibiotic_class": dclass,
                "total_records": r["total_records"],
                "mic_records": r["mic_records"],
                "s": r["s"],
                "i": r["i"],
                "r": r["r"],
                "na": r["na"],
                "s_pct": round((r["s"] / valid_sir) * 100, 1) if valid_sir else 0.0,
                "i_pct": round((r["i"] / valid_sir) * 100, 1) if valid_sir else 0.0,
                "r_pct": round((r["r"] / valid_sir) * 100, 1) if valid_sir else 0.0,
                "organisms_tested": sorted((r["organisms"] or "").split(",")) if r["organisms"] else [],
                "standards": sorted((r["standards"] or "").split(",")) if r["standards"] else [],
                "methods": sorted((r["methods"] or "").split(",")) if r["methods"] else [],
                "card_references": [dict(c) for c in card_hits],
                "record_category": "Actual laboratory AST phenotype (CARD genes separated)",
            })

        classes = sorted(
            [r[0] for r in conn.execute("SELECT DISTINCT antibiotic_class FROM ast_records WHERE antibiotic_class != '' ORDER BY 1")]
        )
    finally:
        conn.close()

    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "total_antibiotics": len(catalog),
        "classes": classes,
        "antibiotics": catalog,
    }


@app.get("/api/v1/ast/compare")
def compare_ast(
    organism: str = Query(..., description="Scientific name or slug"),
    antibiotics: str = Query("", description="Comma-separated antibiotic names"),
    country: Optional[str] = None,
    source: Optional[str] = None,
    standard: Optional[str] = None,
    method: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    ab_list = [a.strip() for a in antibiotics.split(",") if a.strip()]
    where, params = build_ast_where(
        organism=organism,
        antibiotics=ab_list if ab_list else None,
        country=country,
        source=source,
        standard=standard,
        date_from=date_from,
        date_to=date_to,
    )
    if method and method != "all":
        where = f"{where} {'AND' if where else 'WHERE'} AST_testing_method = ?"
        params.append(method)

    conn = get_conn()
    try:
        rows = conn.execute(
            f"""
            SELECT antibiotic_name,
                   antibiotic_class,
                   CASE WHEN interpretation_standard='' THEN 'Not reported' ELSE interpretation_standard END as standard_label,
                   CASE WHEN AST_testing_method='' THEN 'Not reported' ELSE AST_testing_method END as method_label,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as i,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r,
                   SUM(CASE WHEN susceptibility_result='Not available' THEN 1 ELSE 0 END) as na,
                   SUM(CASE WHEN MIC_value != '' THEN 1 ELSE 0 END) as mic_count,
                   GROUP_CONCAT(DISTINCT data_source) as sources
            FROM ast_records
            {where}
            GROUP BY antibiotic_name, antibiotic_class, standard_label, method_label
            ORDER BY antibiotic_name, total DESC
            """,
            params,
        ).fetchall()

        distinct_standards = sorted({r["standard_label"] for r in rows})
        distinct_methods = sorted({r["method_label"] for r in rows})
        mixed_warning = (
            len([st for st in distinct_standards if st != "Not reported"]) > 1
            or len([m for m in distinct_methods if m != "Not reported"]) > 1
        )

        # Also return sample MIC records for inspection
        mic_samples = conn.execute(
            f"SELECT record_id, antibiotic_name, susceptibility_result, MIC_value, MIC_unit, measurement_sign, original_MIC_text, country, collection_date, interpretation_standard, AST_testing_method, data_source FROM ast_records {where} {'AND' if where else 'WHERE'} MIC_value != '' LIMIT 40",
            params,
        ).fetchall()
    finally:
        conn.close()

    comparison = []
    for r in rows:
        valid = r["s"] + r["i"] + r["r"]
        comparison.append({
            "antibiotic_name": r["antibiotic_name"],
            "antibiotic_class": r["antibiotic_class"],
            "standard": r["standard_label"],
            "method": r["method_label"],
            "sources": r["sources"] or "BV-BRC (Laboratory Method)",
            "total": r["total"],
            "valid_sir_count": valid,
            "s": r["s"],
            "i": r["i"],
            "r": r["r"],
            "na": r["na"],
            "mic_count": r["mic_count"],
            "s_pct": round((r["s"] / valid) * 100, 1) if valid else None,
            "i_pct": round((r["i"] / valid) * 100, 1) if valid else None,
            "r_pct": round((r["r"] / valid) * 100, 1) if valid else None,
        })

    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "record_category": "Actual laboratory AST phenotype",
        "organism": SLUG_TO_SPECIES.get(organism, organism),
        "mixed_standards_or_methods": mixed_warning,
        "standards_present": distinct_standards,
        "methods_present": distinct_methods,
        "compatibility_note": (
            "Multiple interpretation standards or testing methods are present in this view. "
            "Filter by a single standard (e.g., CLSI or EUCAST) and method before direct comparison."
            if mixed_warning
            else "Single or unspecified standard/method in selection."
        ),
        "rows": comparison,
        "mic_samples": [dict(m) for m in mic_samples],
    }


@app.get("/api/v1/amr/analytics")
def amr_analytics(
    organism: Optional[str] = None,
    standard: Optional[str] = None,
    country: Optional[str] = None,
):
    where, params = build_ast_where(organism=organism, standard=standard, country=country)
    conn = get_conn()
    try:
        # Organism-wise
        org_rows = conn.execute(
            f"""
            SELECT microorganism,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as i,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r
            FROM ast_records {where}
            GROUP BY microorganism ORDER BY total DESC
            """,
            params,
        ).fetchall()

        # Antibiotic-wise (top 12)
        ab_rows = conn.execute(
            f"""
            SELECT antibiotic_name,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r
            FROM ast_records {where}
            GROUP BY antibiotic_name ORDER BY total DESC LIMIT 12
            """,
            params,
        ).fetchall()

        # Country-wise (top 12 reported)
        ctry_rows = conn.execute(
            f"""
            SELECT country,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r
            FROM ast_records
            {where} {'AND' if where else 'WHERE'} country != ''
            GROUP BY country ORDER BY total DESC LIMIT 12
            """,
            params,
        ).fetchall()

        # India vs International
        iv_rows = conn.execute(
            f"""
            SELECT CASE WHEN country='India' THEN 'India'
                        WHEN country='' THEN 'Country not reported'
                        ELSE 'International' END as cohort,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as i,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r
            FROM ast_records {where}
            GROUP BY cohort
            """,
            params,
        ).fetchall()

        # Year-wise trends
        year_rows = conn.execute(
            f"""
            SELECT collection_year as year,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as s,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as r
            FROM ast_records
            {where} {'AND' if where else 'WHERE'} collection_year != '' AND CAST(collection_year AS INTEGER) >= 2005
            GROUP BY collection_year ORDER BY collection_year
            """,
            params,
        ).fetchall()

        # Source coverage
        src_rows = conn.execute(
            "SELECT data_source, COUNT(*) as count FROM ast_records GROUP BY data_source"
        ).fetchall()

        # CARD resistance gene family distribution (GENOMIC — kept strictly separate!)
        card_fams = conn.execute(
            """
            SELECT gene_family, COUNT(*) as count
            FROM card_genes WHERE gene_family != ''
            GROUP BY gene_family ORDER BY count DESC LIMIT 12
            """
        ).fetchall()

        # WHO GLASS aggregate India trend (AGGREGATED SURVEILLANCE — kept strictly separate!)
        who_india = conn.execute(
            """
            SELECT year, microorganism, indicator_code, resistance_percentage
            FROM who_glass WHERE country='India' ORDER BY year
            """
        ).fetchall()
    finally:
        conn.close()

    def pct(part, total_valid):
        return round((part / total_valid) * 100, 1) if total_valid else 0.0

    return {
        "last_updated": LAST_SYNC_TIMESTAMP or VALIDATION_SUMMARY.get("generated_at", ""),
        "data_categories": {
            "phenotypic": "Actual laboratory AST phenotype (BV-BRC)",
            "genomic": "CARD v4.0.2 curated resistance gene catalog (NOT AST)",
            "aggregated_surveillance": "WHO GLASS / GHO country bloodstream AMR % (NOT isolate-level AST)",
        },
        "organism_resistance": [
            {
                "name": r["microorganism"],
                "total": r["total"],
                "s_pct": pct(r["s"], r["s"] + r["i"] + r["r"]),
                "i_pct": pct(r["i"], r["s"] + r["i"] + r["r"]),
                "r_pct": pct(r["r"], r["s"] + r["i"] + r["r"]),
            }
            for r in org_rows
        ],
        "antibiotic_resistance": [
            {
                "name": r["antibiotic_name"],
                "total": r["total"],
                "s_pct": pct(r["s"], r["s"] + r["r"]),
                "r_pct": pct(r["r"], r["s"] + r["r"]),
            }
            for r in ab_rows
        ],
        "country_resistance": [
            {
                "country": r["country"],
                "total": r["total"],
                "s_pct": pct(r["s"], r["s"] + r["r"]),
                "r_pct": pct(r["r"], r["s"] + r["r"]),
            }
            for r in ctry_rows
        ],
        "india_vs_international": [
            {
                "cohort": r["cohort"],
                "total": r["total"],
                "s_pct": pct(r["s"], r["s"] + r["i"] + r["r"]),
                "i_pct": pct(r["i"], r["s"] + r["i"] + r["r"]),
                "r_pct": pct(r["r"], r["s"] + r["i"] + r["r"]),
            }
            for r in iv_rows
        ],
        "yearly_trends": [
            {
                "year": r["year"],
                "total": r["total"],
                "s_pct": pct(r["s"], r["s"] + r["r"]),
                "r_pct": pct(r["r"], r["s"] + r["r"]),
            }
            for r in year_rows
        ],
        "source_coverage": [dict(r) for r in src_rows],
        "card_gene_families": [dict(r) for r in card_fams],
        "who_glass_india": [
            {
                "year": r["year"],
                "microorganism": r["microorganism"],
                "indicator_code": r["indicator_code"],
                "resistance_pct": float(r["resistance_percentage"]) if r["resistance_percentage"] else 0.0,
            }
            for r in who_india
        ],
    }


@app.get("/api/v1/reports/generate")
def generate_report(
    organism: Optional[str] = None,
    antibiotic: Optional[str] = None,
    country: Optional[str] = None,
    standard: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
):
    where, params = build_ast_where(
        organism=organism,
        antibiotic=antibiotic,
        country=country,
        standard=standard,
        date_from=date_from,
        date_to=date_to,
    )
    conn = get_conn()
    try:
        total = conn.execute(f"SELECT COUNT(*) FROM ast_records {where}", params).fetchone()[0]
        dist_rows = conn.execute(
            f"SELECT susceptibility_result, COUNT(*) as cnt FROM ast_records {where} GROUP BY susceptibility_result",
            params,
        ).fetchall()
        mic_count = conn.execute(
            f"SELECT COUNT(*) FROM ast_records {where} {'AND' if where else 'WHERE'} MIC_value != ''",
            params,
        ).fetchone()[0]
        sample_rows = conn.execute(
            f"SELECT * FROM ast_records {where} ORDER BY record_id LIMIT 250",
            params,
        ).fetchall()
        stds = [r[0] for r in conn.execute(f"SELECT DISTINCT interpretation_standard FROM ast_records {where}", params).fetchall() if r[0]]
        srcs = [r[0] for r in conn.execute(f"SELECT DISTINCT data_source FROM ast_records {where}", params).fetchall() if r[0]]
    finally:
        conn.close()

    return {
        "generated_at": utc_now(),
        "data_category": "Actual laboratory AST phenotype",
        "sources": srcs or ["BV-BRC (Laboratory Method)"],
        "standards_included": stds or ["Not reported"],
        "filters": {
            "organism": organism or "All",
            "antibiotic": antibiotic or "All",
            "country": country or "All",
            "standard": standard or "All",
            "date_from": date_from or "Any",
            "date_to": date_to or "Any",
        },
        "total_observations": total,
        "records_with_mic": mic_count,
        "susceptibility_distribution": {r["susceptibility_result"]: r["cnt"] for r in dist_rows},
        "data_quality_limitations": [
            "Retrospective public submissions contain missing collection dates, specimen types, or breakpoint versions.",
            "Indian Staphylococcus aureus laboratory AST records were absent from BV-BRC in the current pull.",
            "Disk diffusion zone diameters (mm) are excluded from numeric MIC values (mg/L).",
        ],
        "methodological_limitations": [
            "CLSI and EUCAST breakpoints are not silently converted; filter to one standard for strict comparison.",
            "Aggregated surveillance (WHO GLASS) and genomic ontology (CARD) are excluded from isolate-level AST counts.",
        ],
        "records": [dict(r) for r in sample_rows],
    }


@app.get("/api/v1/ast/records")
def ast_records(
    organism: Optional[str] = None,
    antibiotic: Optional[str] = None,
    country: Optional[str] = None,
    source: Optional[str] = None,
    susceptibility: Optional[str] = None,
    standard: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    has_mic: Optional[bool] = False,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
):
    where, params = build_ast_where(
        organism, antibiotic, None, country, source, susceptibility, standard, date_from, date_to, has_mic
    )
    conn = get_conn()
    try:
        total = conn.execute(f"SELECT COUNT(*) FROM ast_records {where}", params).fetchone()[0]
        offset = (page - 1) * page_size
        rows = conn.execute(
            f"SELECT * FROM ast_records {where} ORDER BY record_id LIMIT ? OFFSET ?",
            params + [page_size, offset],
        ).fetchall()
        dist_rows = conn.execute(
            f"SELECT susceptibility_result, COUNT(*) as cnt FROM ast_records {where} GROUP BY susceptibility_result",
            params,
        ).fetchall()
        mic_count = conn.execute(
            f"SELECT COUNT(*) FROM ast_records {where} {'AND' if where else 'WHERE'} MIC_value != ''",
            params,
        ).fetchone()[0]
        trend_rows = conn.execute(
            f"""
            SELECT collection_year,
                   COUNT(*) as total,
                   SUM(CASE WHEN susceptibility_result='Susceptible' THEN 1 ELSE 0 END) as susceptible,
                   SUM(CASE WHEN susceptibility_result='Intermediate' THEN 1 ELSE 0 END) as intermediate,
                   SUM(CASE WHEN susceptibility_result='Resistant' THEN 1 ELSE 0 END) as resistant
            FROM ast_records
            {where} {'AND' if where else 'WHERE'} collection_year != ''
            GROUP BY collection_year ORDER BY collection_year
            """,
            params,
        ).fetchall()
    finally:
        conn.close()

    return {
        "is_actual_lab_result": True,
        "data_category": "Actual laboratory AST phenotype",
        "total": total,
        "page": page,
        "page_size": page_size,
        "records_with_mic": mic_count,
        "distribution": {r["susceptibility_result"]: r["cnt"] for r in dist_rows},
        "trends": [
            {
                "year": r["collection_year"],
                "total": r["total"],
                "susceptible": r["susceptible"],
                "intermediate": r["intermediate"],
                "resistant": r["resistant"],
                "resistant_pct": round((r["resistant"] / r["total"]) * 100, 1) if r["total"] else 0,
                "susceptible_pct": round((r["susceptible"] / r["total"]) * 100, 1) if r["total"] else 0,
            }
            for r in trend_rows
        ],
        "records": [dict(r) for r in rows],
    }


@app.get("/api/v1/genomic/card")
def card_genes(search: Optional[str] = None, limit: int = Query(50, ge=1, le=200)):
    conn = get_conn()
    try:
        if search:
            q = f"%{search.strip()}%"
            rows = conn.execute(
                "SELECT * FROM card_genes WHERE resistance_gene LIKE ? OR gene_family LIKE ? OR drug_class LIKE ? OR resistance_mechanism LIKE ? LIMIT ?",
                [q, q, q, q, limit],
            ).fetchall()
            total = conn.execute(
                "SELECT COUNT(*) FROM card_genes WHERE resistance_gene LIKE ? OR gene_family LIKE ? OR drug_class LIKE ? OR resistance_mechanism LIKE ?",
                [q, q, q, q],
            ).fetchone()[0]
        else:
            rows = conn.execute("SELECT * FROM card_genes LIMIT ?", [limit]).fetchall()
            total = conn.execute("SELECT COUNT(*) FROM card_genes").fetchone()[0]
        return {
            "is_actual_lab_result": False,
            "data_category": "CARD v4.0.2 genomic resistance reference (NOT AST phenotype)",
            "total": total,
            "records": [dict(r) for r in rows],
        }
    finally:
        conn.close()


@app.get("/api/v1/surveillance/who-glass")
def who_glass(country: Optional[str] = None, microorganism: Optional[str] = None):
    clauses, params = [], []
    if country and country != "all":
        clauses.append("(country = ? OR country_iso3 = ?)")
        params.extend([country, country])
    if microorganism and microorganism != "all":
        clauses.append("microorganism = ?")
        params.append(microorganism)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    conn = get_conn()
    try:
        rows = conn.execute(f"SELECT * FROM who_glass {where} ORDER BY year DESC, country LIMIT 500", params).fetchall()
        countries = [r[0] for r in conn.execute("SELECT DISTINCT country FROM who_glass WHERE country != '' ORDER BY 1")]
        return {
            "is_actual_lab_result": False,
            "data_category": "WHO GLASS aggregate country surveillance (NOT isolate-level AST)",
            "countries": countries,
            "records": [dict(r) for r in rows],
        }
    finally:
        conn.close()


@app.get("/api/v1/surveillance/cdc-mic")
def cdc_mic(organism_group: Optional[str] = None, limit: int = Query(60, ge=1, le=200)):
    conn = get_conn()
    try:
        if organism_group and organism_group != "all":
            rows = conn.execute("SELECT * FROM cdc_mic WHERE organism_group = ? LIMIT ?", [organism_group, limit]).fetchall()
        else:
            rows = conn.execute("SELECT * FROM cdc_mic LIMIT ?", [limit]).fetchall()
        return {
            "is_actual_lab_result": False,
            "data_category": "CDC Reference MIC distribution (aggregate, NOT isolate-level)",
            "records": [dict(r) for r in rows],
        }
    finally:
        conn.close()


@app.get("/api/v1/downloads/{filename}")
def download_dataset(filename: str):
    if filename not in DOWNLOADABLE_FILES:
        raise HTTPException(status_code=404, detail="Dataset file not found.")
    path = PROCESSED / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="File not generated yet.")
    return FileResponse(path, filename=filename)


@app.get("/api/v1/ml/evaluation")
def ml_evaluation():
    if not MODEL_EVALUATION:
        raise HTTPException(status_code=404, detail="ML evaluation report not generated yet.")
    return MODEL_EVALUATION


@app.post("/api/v1/ml/train")
def retrain_ml_model():
    """Executes the reproducible leak-free training script and reloads the updated model."""
    script = ROOT / "ml" / "train_amr_models.py"
    if not script.exists():
        raise HTTPException(status_code=404, detail="Training script missing.")
    proc = subprocess.run(
        [sys.executable, str(script)],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=180,
    )
    if proc.returncode != 0:
        raise HTTPException(status_code=500, detail=f"Training failed: {proc.stderr[-400:]}")
    load_artifacts()
    return {"status": "trained", "evaluation": MODEL_EVALUATION}


class PredictionRequest(BaseModel):
    microorganism: str
    antibiotic_name: str
    antibiotic_class: Optional[str] = "Unknown"
    specimen_type: Optional[str] = "Unknown"
    country: Optional[str] = "Unknown"
    region: Optional[str] = "Unknown"
    AST_testing_method: Optional[str] = "Unknown"
    interpretation_standard: Optional[str] = "Unknown"
    collection_year: Optional[int] = None


@app.post("/api/v1/ml/predict")
def predict_susceptibility(req: PredictionRequest):
    if ML_ARTIFACT is None:
        raise HTTPException(status_code=503, detail="ML model is not loaded.")

    row = {
        "microorganism": req.microorganism or "Unknown",
        "antibiotic_name": req.antibiotic_name or "Unknown",
        "antibiotic_class": req.antibiotic_class or "Unknown",
        "specimen_type": req.specimen_type or "Unknown",
        "country": req.country or "Unknown",
        "region": req.region or "Unknown",
        "AST_testing_method": req.AST_testing_method or "Unknown",
        "interpretation_standard": req.interpretation_standard or "Unknown",
        "collection_year": req.collection_year if req.collection_year else np.nan,
    }

    input_df = pd.DataFrame([row], columns=ML_ARTIFACT["feature_cols"])
    pipe = ML_ARTIFACT["pipeline"]
    classes = ML_ARTIFACT["classes"]

    pred_idx = int(pipe.predict(input_df)[0])
    probs = {}
    if hasattr(pipe, "predict_proba"):
        probs = {cls: round(float(p), 4) for cls, p in zip(classes, pipe.predict_proba(input_df)[0])}

    return {
        "is_prediction": True,
        "is_actual_lab_result": False,
        "data_category": "Exploratory ML Model Prediction (NOT a laboratory AST result)",
        "model_used": ML_ARTIFACT["model_name"],
        "predicted_susceptibility": classes[pred_idx],
        "class_probabilities": probs,
        "inputs_used": row,
        "disclaimer": (
            "Exploratory research prediction based solely on retrospective public metadata "
            "(MIC and breakpoints excluded to prevent leakage). NOT clinically validated."
        ),
    }
