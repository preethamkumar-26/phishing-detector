from __future__ import annotations

import argparse
from pathlib import Path
import numpy as np
import pandas as pd
from sklearn.metrics import f1_score


def compute_rates(y_true: np.ndarray, decisions: np.ndarray) -> tuple[float | str, float | str, float | str]:
    n_legit = int((y_true == 0).sum())
    n_mal = int((y_true == 1).sum())
    fp = int(((decisions == 1) & (y_true == 0)).sum())
    fn = int(((decisions == 0) & (y_true == 1)).sum())
    fpr = round(fp / n_legit, 4) if n_legit > 0 else "unavailable"
    fnr = round(fn / n_mal, 4) if n_mal > 0 else "unavailable"
    mf1 = (
        round(float(f1_score(y_true, decisions, average="macro", zero_division=0)), 4)
        if (n_legit > 0 and n_mal > 0)
        else "unavailable"
    )
    return mf1, fpr, fnr


def recompute_task4(predictions_csv: Path, out_csv: Path | None = None) -> pd.DataFrame:
    df = pd.read_csv(predictions_csv)
    t4 = df[df["condition"].astype(str).str.startswith("task4_")].copy()
    t4["split"] = t4["condition"].astype(str).str.replace("^task4_", "", regex=True)

    rows = []
    for (split, source, model, seed), g in t4.groupby(["split", "source", "model", "seed"], sort=False):
        y_true = g["true_label"].astype(int).to_numpy()
        scores = g["score"].astype(float).to_numpy()
        thr = float(g["threshold"].iloc[0])
        decisions = (scores >= thr).astype(int)
        mf1, fpr, fnr = compute_rates(y_true, decisions)
        rows.append({
            "split": split,
            "source": source,
            "model": model,
            "seed": str(seed),
            "n_emails": len(g),
            "macro_f1": mf1,
            "false_alarm_rate": fpr,
            "missed_attack_rate": fnr,
        })

    res = pd.DataFrame(rows)
    mean_rows = []
    for (split, source, model), g in res.groupby(["split", "source", "model"], sort=False):
        rec = {
            "split": split,
            "source": source,
            "model": model,
            "seed": "MEAN",
            "n_emails": int(g["n_emails"].iloc[0]),
        }
        for col in ["macro_f1", "false_alarm_rate", "missed_attack_rate"]:
            vals = pd.to_numeric(g[col], errors="coerce").dropna()
            rec[col] = round(float(vals.mean()), 4) if len(vals) > 0 else "unavailable"
        mean_rows.append(rec)

    final_df = pd.concat([res, pd.DataFrame(mean_rows)], ignore_index=True)
    if out_csv is not None:
        final_df.to_csv(out_csv, index=False)
    return final_df


def verify_manifest_overlap(manifest_csv: Path) -> dict:
    m = pd.read_csv(manifest_csv)
    splits = sorted(m["split"].dropna().unique().tolist())
    group_sets = {s: set(m.loc[m["split"] == s, "group_id"].dropna().tolist()) for s in splits}
    overlaps = []
    for i, s1 in enumerate(splits):
        for s2 in splits[i + 1 :]:
            inter = len(group_sets[s1] & group_sets[s2])
            if inter > 0:
                overlaps.append({"split_a": s1, "split_b": s2, "shared_groups": inter})

    train_val_sources = set(m.loc[m["split"].isin(["train", "val"]), "source"].dropna().unique().tolist())
    final_test_sources = set(m.loc[m["split"] == "final_test", "source"].dropna().unique().tolist())
    source_overlap = sorted(train_val_sources & final_test_sources)
    return {
        "group_overlaps": overlaps,
        "train_val_vs_final_test_shared_sources": source_overlap,
        "passed": len(overlaps) == 0 and len(source_overlap) == 0,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Recalculate Task 4 metrics from predictions.csv.")
    parser.add_argument("--predictions", type=Path, default=Path("predictions.csv"))
    parser.add_argument("--out", type=Path, default=Path("recomputed_source_results.csv"))
    parser.add_argument("--manifest", type=Path, default=Path("split_manifest.csv"))
    args = parser.parse_args()

    df_rec = recompute_task4(args.predictions, args.out)
    print(f"Recomputed {len(df_rec)} Task 4 rows -> {args.out}")
    if args.manifest.exists():
        check = verify_manifest_overlap(args.manifest)
        print("Manifest independence check:", check)


if __name__ == "__main__":
    main()
