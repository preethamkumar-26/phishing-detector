# PhishIntel (PAHF-Net): Complete Experimental Evaluation Report (Tasks 1–6) — Revised

**Date:** December 11, 2026  
**Architecture:** Provenance-Aware, Availability-Gated Hierarchical Fusion Network (**PAHF-Net**)  
**Primary Dataset:** Anti-PLUTO Email Corpus (`maarij/anti-pluto-email-corpus`, `masked` variant)  
**Compliance:** Prepared according to `PhishIntel_Student_Experiments.docx`  

---

## Executive Summary

* **Extra feature groups help on structurally distinctive attacks.** On `spamassassin`, adding URL, structure and language features (B vs A) lifts macro-F1 from `0.6377` to `0.8449` and halves missed attacks.
* **The full PAHF-Net (F) is not the best model on any source.** Gating (C vs B, F vs D) and source training (F vs E, C) show **no reliable gains**; most differences lie within seed noise.
* **Availability-gating does not provide robustness.** With structure features hidden, gated F (`0.5957`) collapses as badly as ungated D (`0.5935`).
* **Domain shift is the main weakness.** All structure-aware models have about `26%` false alarms on `trec07`, and miss `36%` to `75%` of attacks on `spamassassin`.
* **Verification (Layer B) removed all false alarms on a small, easy benchmark** (30/30 legitimate cleared, 0 attacks cleared), but this needs a larger and harder evaluation before it supports strong claims.

**Compliance rules:** The configuration designates `spamassassin` as `final_test`; the current bundle contains no dated execution log or commit evidence establishing when it was accessed relative to model-setting and threshold selection. All 18 runs are reported, including weak ones.

---

## 1. Software Environment and Training Settings

All 18 experimental runs (6 models $\times$ 3 random seeds) use the exact same backbone, data splits, modality dropout policy, and training budget.

| Setting / Dependency | Value |
| :--- | :--- |
| **Python** | `3.13.16` |
| **PyTorch** | `2.11.0+cu130` |
| **Transformers** | `5.20.2` |
| **scikit-learn** | `1.6.1` |
| **pandas** | `2.3.3` |
| **numpy** | `2.1.3` |
| **Text Backbone** | `microsoft/deberta-v3-base` |
| **Sequence Length** | `256` tokens (`192` head + `62` tail + `[CLS]`/`[SEP]`) |
| **Training Budget** | `2` epochs, batch size `64`, eval batch size `128` |
| **Learning Rates** | Encoder: `2.5e-5` \| Fusion & Heads: `3.5e-4` |
| **Regularization** | Weight decay `0.01`, Dropout `0.2`, Modality Dropout `0.2` (Models B–F) |
| **Source Adversarial Weight** | `lambda_source = 0.1` (Models D, E, F; training-only) |
| **Random Seeds** | `42`, `123`, `2026` |
| **Enron Benign Cap** | `60,000` rows |

---

## 2. Task 1 — Data Preparation and Split Audit (`split_audit.csv`)

* Exact duplicates are removed, and messages from the same campaign or seed template are assigned to one `group_id`.
* **`spamassassin`** is reserved as the completely unused **final test source** (`final_test`).
* **`trec07`** is held out from training and used strictly for **development** (`dev_trec07`).
* **`gpt-4o`** is held out from training for the **optional new generator** evaluation (`optional_new_gen`).
* **Zero group IDs** overlap between any two splits.

| Split | Total Emails | Legitimate (0) | Malicious (1) | Unique Group IDs | Shared Group IDs |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **`train`** | 83,693 | 62,897 | 20,796 | 82,383 | 0 |
| **`val`** | 14,772 | 11,100 | 3,672 | 14,568 | 0 |
| **`dev_trec07`** | 48,657 | 17,172 | 31,485 | 46,166 | 0 |
| **`final_test` (`spamassassin`)** | 1,839 | 1,375 | 464 | 1,825 | 0 |
| **`optional_new_gen` (`gpt-4o`)** | 4,000 | 2,000 | 2,000 | 4,000 | 0 |

---

## 3. Task 2 — Training vs. Prediction Input Parity (`input_checks.csv`)

The same email was passed through both the training and prediction pipelines using identical feature scalers and text formatting. Cleaned text, scaled feature vectors, and availability flags matched exactly (`train_pred_parity_exact = True`).

| Test Case | `url_count` | `text_available` | `url_available` | `structure_available` | `language_available` | Parity Exact |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`case1_no_url_readable`** | `0.0` | `1` | `1` | `1` | `1` | `True` |
| **`case2_url_unreadable`** | `NaN` | `1` | `0` | `1` | `1` | `True` |

* **Case 1:** The parser reads the email and finds zero URLs. `url_count` is `0.0` and `url_available` is `1`.
* **Case 2:** The parser cannot read the URL data. `url_count` is `NaN` and `url_available` is `0`.

---

* The two cases in `input_checks.csv` record exact train/prediction parity. No pre-correction mismatches or correction history are logged in the current run.
* Parity was checked for the cleaned text, scaled features and all four availability flags.

---

## 4. Task 3 — Six Model Variants and Fixed Validation Thresholds (`val_thresholds_summary.csv`)

### Model Definitions
* **Model A:** Text only (`DeBERTa-v3-base`). No source training.
* **Model B:** Direct concatenation of all four feature groups (Text, URL, Structure, Language). No source training.
* **Model C:** Availability-gated fusion of all four feature groups. No source training.
* **Model D:** Direct concatenation + separate source classifiers for legitimate and malicious email (2-head GRL).
* **Model E:** Availability-gated fusion + one global source classifier for all email (1-head GRL).
* **Model F:** Availability-gated fusion + two separate source classifiers (Full PAHF-Net).

### Validation Macro-F1 and Fixed Decision Thresholds (All 18 Runs)
For each run, the threshold with the highest validation macro-F1 was selected (selecting the highest threshold on ties) and kept fixed for Tasks 4, 5, and 6.

| Model | Seed 42 (Val F1 / Thr) | Seed 123 (Val F1 / Thr) | Seed 2026 (Val F1 / Thr) |
| :--- | :---: | :---: | :---: |
| **A** | `0.9941` / `0.625` | `0.9945` / `0.210` | `0.9945` / `0.090` |
| **B** | `0.9962` / `0.175` | `0.9965` / `0.490` | `0.9967` / `0.410` |
| **C** | `0.9959` / `0.360` | `0.9961` / `0.275` | `0.9966` / `0.500` |
| **D** | `0.9961` / `0.265` | `0.9964` / `0.650` | `0.9961` / `0.825` |
| **E** | `0.9963` / `0.530` | `0.9959` / `0.695` | `0.9964` / `0.635` |
| **F** | `0.9956` / `0.750` | `0.9956` / `0.685` | `0.9951` / `0.085` |

---

## 5. Task 4 — Comparison on New Email Sources (`source_results.csv`)

All metrics below are generated directly from the saved per-email predictions using the fixed validation thresholds.
* **False Alarm Rate (FPR)** = False Positives / All Legitimate Emails.
* **Missed Attack Rate (FNR)** = False Negatives / All Malicious Emails.

### 5.1 Development Source: `dev_trec07` (`trec07`, $N = 48,657$)

| Model | Seed | Macro-F1 | False Alarm Rate (FPR) | Missed Attack Rate (FNR) |
| :---: | :---: | :---: | :---: | :---: |
| **A** | 42 | 0.8167 | 0.0076 | 0.2752 |
| **A** | 123 | 0.8474 | 0.0109 | 0.2244 |
| **A** | 2026 | 0.8310 | 0.0106 | 0.2506 |
| **A** | **MEAN** | **0.8317** | **0.0097** | **0.2501** |
| **B** | 42 | 0.8211 | 0.2591 | 0.1075 |
| **B** | 123 | 0.8027 | 0.2574 | 0.1378 |
| **B** | 2026 | 0.8049 | 0.2598 | 0.1327 |
| **B** | **MEAN** | **0.8096** | **0.2588** | **0.1260** |
| **C** | 42 | 0.8136 | 0.2605 | 0.1184 |
| **C** | 123 | 0.8180 | 0.2606 | 0.1114 |
| **C** | 2026 | 0.8169 | 0.2611 | 0.1128 |
| **C** | **MEAN** | **0.8162** | **0.2607** | **0.1142** |
| **D** | 42 | 0.8203 | 0.2580 | 0.1096 |
| **D** | 123 | 0.8057 | 0.2523 | 0.1365 |
| **D** | 2026 | 0.7930 | 0.2266 | 0.1744 |
| **D** | **MEAN** | **0.8063** | **0.2456** | **0.1402** |
| **E** | 42 | 0.8139 | 0.2602 | 0.1181 |
| **E** | 123 | 0.8096 | 0.2593 | 0.1255 |
| **E** | 2026 | 0.8056 | 0.2612 | 0.1306 |
| **E** | **MEAN** | **0.8097** | **0.2602** | **0.1247** |
| **F** | 42 | 0.7845 | 0.2585 | 0.1664 |
| **F** | 123 | 0.8056 | 0.2589 | 0.1322 |
| **F** | 2026 | 0.8288 | 0.2632 | 0.0927 |
| **F** | **MEAN** | **0.8063** | **0.2602** | **0.1304** |

### 5.2 Final Test Source: `final_test` (`spamassassin`, $N = 1,839$)

| Model | Seed | Macro-F1 | False Alarm Rate (FPR) | Missed Attack Rate (FNR) |
| :---: | :---: | :---: | :---: | :---: |
| **A** | 42 | 0.6243 | 0.0036 | 0.7737 |
| **A** | 123 | 0.6377 | 0.0044 | 0.7543 |
| **A** | 2026 | 0.6512 | 0.0124 | 0.7263 |
| **A** | **MEAN** | **0.6377** | **0.0068** | **0.7514** |
| **B** | 42 | 0.8518 | 0.0145 | 0.3513 |
| **B** | 123 | 0.8407 | 0.0131 | 0.3793 |
| **B** | 2026 | 0.8422 | 0.0145 | 0.3728 |
| **B** | **MEAN** | **0.8449** | **0.0140** | **0.3678** |
| **C** | 42 | 0.8540 | 0.0153 | 0.3448 |
| **C** | 123 | 0.8451 | 0.0145 | 0.3664 |
| **C** | 2026 | 0.8445 | 0.0153 | 0.3664 |
| **C** | **MEAN** | **0.8479** | **0.0150** | **0.3592** |
| **D** | 42 | 0.8492 | 0.0153 | 0.3556 |
| **D** | 123 | 0.8436 | 0.0131 | 0.3728 |
| **D** | 2026 | 0.8397 | 0.0109 | 0.3858 |
| **D** | **MEAN** | **0.8442** | **0.0131** | **0.3714** |
| **E** | 42 | 0.8435 | 0.0153 | 0.3685 |
| **E** | 123 | 0.8490 | 0.0145 | 0.3578 |
| **E** | 2026 | 0.8457 | 0.0160 | 0.3621 |
| **E** | **MEAN** | **0.8461** | **0.0153** | **0.3628** |
| **F** | 42 | 0.8367 | 0.0153 | 0.3836 |
| **F** | 123 | 0.8464 | 0.0153 | 0.3621 |
| **F** | 2026 | 0.8467 | 0.0284 | 0.3341 |
| **F** | **MEAN** | **0.8433** | **0.0197** | **0.3599** |

### 5.3 Optional New Generator: `optional_new_gen` (`gpt-4o`, $N = 4,000$)

| Model | Seed | Macro-F1 | False Alarm Rate (FPR) | Missed Attack Rate (FNR) |
| :---: | :---: | :---: | :---: | :---: |
| **A** | 42 | 0.9872 | 0.0225 | 0.0030 |
| **A** | 123 | 0.9800 | 0.0370 | 0.0030 |
| **A** | 2026 | 0.9862 | 0.0245 | 0.0030 |
| **A** | **MEAN** | **0.9845** | **0.0280** | **0.0030** |
| **B** | 42 | 0.9877 | 0.0215 | 0.0030 |
| **B** | 123 | 0.9890 | 0.0195 | 0.0025 |
| **B** | 2026 | 0.9885 | 0.0190 | 0.0040 |
| **B** | **MEAN** | **0.9884** | **0.0200** | **0.0032** |
| **C** | 42 | 0.9867 | 0.0230 | 0.0035 |
| **C** | 123 | 0.9885 | 0.0200 | 0.0030 |
| **C** | 2026 | 0.9885 | 0.0195 | 0.0035 |
| **C** | **MEAN** | **0.9879** | **0.0208** | **0.0033** |
| **D** | 42 | 0.9870 | 0.0220 | 0.0040 |
| **D** | 123 | 0.9922 | 0.0115 | 0.0040 |
| **D** | 2026 | 0.9922 | 0.0115 | 0.0040 |
| **D** | **MEAN** | **0.9905** | **0.0150** | **0.0040** |
| **E** | 42 | 0.9890 | 0.0185 | 0.0035 |
| **E** | 123 | 0.9905 | 0.0145 | 0.0045 |
| **E** | 2026 | 0.9902 | 0.0160 | 0.0035 |
| **E** | **MEAN** | **0.9899** | **0.0163** | **0.0038** |
| **F** | 42 | 0.9897 | 0.0160 | 0.0045 |
| **F** | 123 | 0.9910 | 0.0120 | 0.0060 |
| **F** | 2026 | 0.9880 | 0.0215 | 0.0025 |
| **F** | **MEAN** | **0.9896** | **0.0165** | **0.0043** |

### 5.4 Seed Variability Summary (mean ± SD over 3 seeds)

SD is the sample standard deviation across seeds 42, 123, 2026. Differences smaller than about one SD should not be read as real effects.

**`dev_trec07` (development source, not a new source)**

| Model | Macro-F1 | FPR | FNR |
| :---: | :---: | :---: | :---: |
| **A** | 0.8317 ± 0.0154 | 0.0097 ± 0.0018 | 0.2501 ± 0.0254 |
| **B** | 0.8096 ± 0.0100 | 0.2588 ± 0.0012 | 0.1260 ± 0.0162 |
| **C** | 0.8162 ± 0.0023 | 0.2607 ± 0.0003 | 0.1142 ± 0.0037 |
| **D** | 0.8063 ± 0.0137 | 0.2456 ± 0.0167 | 0.1402 ± 0.0326 |
| **E** | 0.8097 ± 0.0042 | 0.2602 ± 0.0010 | 0.1247 ± 0.0063 |
| **F** | 0.8063 ± 0.0222 | 0.2602 ± 0.0026 | 0.1304 ± 0.0369 |

**`final_test` (`spamassassin`)**

| Model | Macro-F1 | FPR | FNR |
| :---: | :---: | :---: | :---: |
| **A** | 0.6377 ± 0.0135 | 0.0068 ± 0.0049 | 0.7514 ± 0.0238 |
| **B** | 0.8449 ± 0.0060 | 0.0140 ± 0.0008 | 0.3678 ± 0.0147 |
| **C** | 0.8479 ± 0.0053 | 0.0150 ± 0.0005 | 0.3592 ± 0.0125 |
| **D** | 0.8442 ± 0.0048 | 0.0131 ± 0.0022 | 0.3714 ± 0.0151 |
| **E** | 0.8461 ± 0.0028 | 0.0153 ± 0.0008 | 0.3628 ± 0.0054 |
| **F** | 0.8433 ± 0.0057 | 0.0197 ± 0.0076 | 0.3599 ± 0.0248 |

**`optional_new_gen` (`gpt-4o`)**

| Model | Macro-F1 | FPR | FNR |
| :---: | :---: | :---: | :---: |
| **A** | 0.9845 ± 0.0039 | 0.0280 ± 0.0079 | 0.0030 ± 0.0000 |
| **B** | 0.9884 ± 0.0007 | 0.0200 ± 0.0013 | 0.0032 ± 0.0008 |
| **C** | 0.9879 ± 0.0010 | 0.0208 ± 0.0019 | 0.0033 ± 0.0003 |
| **D** | 0.9905 ± 0.0030 | 0.0150 ± 0.0061 | 0.0040 ± 0.0000 |
| **E** | 0.9899 ± 0.0008 | 0.0163 ± 0.0020 | 0.0038 ± 0.0006 |
| **F** | 0.9896 ± 0.0015 | 0.0165 ± 0.0048 | 0.0043 ± 0.0018 |

### 5.5 Direct Answers to Task 4 Questions (noise-aware)

Trec07 was used for development (it informed the DeBERTa choice), so conclusions rest mainly on `spamassassin` and `gpt-4o`. With 3 seeds, most gaps below are within seed noise (see 5.4).

1. **Compare F with E and C: how does separate source training change each error rate?**
   * **`gpt-4o`:** F has FPR `0.0165 ± 0.0048` vs C `0.0208 ± 0.0019` and E `0.0163 ± 0.0020`. The gain over C (`0.0043`) is about one SD, so it is **suggestive, not reliable**. F vs E is a tie. FNR is slightly higher for F (`0.0043` vs `0.0033` C, `0.0038` E), again within noise.
   * **`spamassassin`:** F's FPR is higher (`0.0197 ± 0.0076` vs `0.0150` C, `0.0153` E), but this comes from a **single seed** (2026: `0.0284`, threshold `0.085`). F's other two seeds match C and E. FNR is unchanged (`0.3599` vs `0.3592` C).
   * **`trec07` (dev):** FPR is the same (`0.2602`). F's FNR is higher on average (`0.1304 ± 0.0369` vs `0.1142 ± 0.0037` C) but varies hugely by seed (`0.0927` to `0.1664`).
   * **Conclusion:** Separate source training gives **no reliable change in either error rate**, and it makes results **less stable across seeds**.

2. **Compare F with D, then C with B: when does the gate help?**
   * **C vs B (no source training):** C is slightly better on `spamassassin` (macro-F1 `0.8479` vs `0.8449`, FNR `0.3592` vs `0.3678`) and on `trec07` FNR (`0.1142` vs `0.1260`). All of these gaps are **smaller than B's SD**. On `gpt-4o`, C is marginally *worse* (`0.9879` vs `0.9884`). The one consistent effect is **lower seed variance** for C on `trec07` (macro-F1 SD `0.0023` vs `0.0100`).
   * **F vs D (with source training):** F lowers FNR (`trec07` `0.1304` vs `0.1402`; `spamassassin` `0.3599` vs `0.3714`) but raises FPR (`0.2602` vs `0.2456`; `0.0197` vs `0.0131`). That is a trade along the error curve, not a clear gain, and it may reflect different thresholds rather than better ranking. On `gpt-4o`, D and F are the same (`0.9905` vs `0.9896`).
   * **Conclusion:** The gate gives **no clear accuracy benefit** when all groups are available. Its benefit, if any, would have to appear when groups are missing, and Task 5 shows it does not there either.

3. **Compare B with A: do the extra features improve detection?**
   * **`spamassassin`: yes, clearly.** Macro-F1 rises by `+0.2072` (`0.8449` vs `0.6377`), FNR halves (`0.3678` vs `0.7514`), and FPR rises slightly (`0.0140` vs `0.0068`). This is far beyond seed noise.
   * **`gpt-4o`: modest.** Macro-F1 `+0.0039` and FPR `0.0200` vs `0.0280`. This is about the size of A's SD, so treat it as weak evidence.
   * **`trec07` (dev): net negative.** FNR halves (`0.1260` vs `0.2501`), but FPR jumps from `0.0097` to `0.2588`, so **macro-F1 falls** (`0.8096` vs `0.8317`).
   * **Hypothesis (untested):** `trec07` legitimate emails differ structurally from the Enron legitimate training emails, so structure-aware models over-flag them. Confirming this needs a feature-ablation or distribution check on `trec07`.
   * **Conclusion:** Extra features help where attacks are structurally distinctive (`spamassassin`) but **hurt under benign domain shift** (`trec07`).

---

## 6. Task 5 — Missing Feature Group Stress Test (`missing_features.csv`)

Models **D** and **F** were evaluated on the `final_test` (`spamassassin`) emails in which all four feature groups are available, keeping text, model weights, and thresholds fixed. **N = 1,839** (all emails passed the filter, which is why `all_available` equals the Task 4 results exactly). URL and structure groups were hidden one at a time (flag set to zero, restored in between).

| Model | Condition | Seed | Macro-F1 | False Alarm Rate (FPR) | Missed Attack Rate (FNR) |
| :---: | :--- | :---: | :---: | :---: | :---: |
| **D** | `all_available` | 42 | 0.8492 | 0.0153 | 0.3556 |
| **D** | `all_available` | 123 | 0.8436 | 0.0131 | 0.3728 |
| **D** | `all_available` | 2026 | 0.8397 | 0.0109 | 0.3858 |
| **D** | `all_available` | **MEAN** | **0.8442** | **0.0131** | **0.3714** |
| **D** | `hide_url` | 42 | 0.8513 | 0.0182 | 0.3448 |
| **D** | `hide_url` | 123 | 0.8468 | 0.0138 | 0.3642 |
| **D** | `hide_url` | 2026 | 0.8454 | 0.0153 | 0.3642 |
| **D** | `hide_url` | **MEAN** | **0.8478** | **0.0158** | **0.3577** |
| **D** | `hide_structure` | 42 | 0.6275 | 0.0080 | 0.7651 |
| **D** | `hide_structure` | 123 | 0.5857 | 0.0029 | 0.8254 |
| **D** | `hide_structure` | 2026 | 0.5672 | 0.0022 | 0.8491 |
| **D** | `hide_structure` | **MEAN** | **0.5935** | **0.0044** | **0.8132** |
| **F** | `all_available` | 42 | 0.8367 | 0.0153 | 0.3836 |
| **F** | `all_available` | 123 | 0.8464 | 0.0153 | 0.3621 |
| **F** | `all_available` | 2026 | 0.8467 | 0.0284 | 0.3341 |
| **F** | `all_available` | **MEAN** | **0.8433** | **0.0197** | **0.3599** |
| **F** | `hide_url` | 42 | 0.8361 | 0.0160 | 0.3836 |
| **F** | `hide_url` | 123 | 0.8492 | 0.0153 | 0.3556 |
| **F** | `hide_url` | 2026 | 0.8448 | 0.0284 | 0.3384 |
| **F** | `hide_url` | **MEAN** | **0.8434** | **0.0199** | **0.3592** |
| **F** | `hide_structure` | 42 | 0.5646 | 0.0036 | 0.8513 |
| **F** | `hide_structure` | 123 | 0.5974 | 0.0029 | 0.8103 |
| **F** | `hide_structure` | 2026 | 0.6251 | 0.0160 | 0.7608 |
| **F** | `hide_structure` | **MEAN** | **0.5957** | **0.0075** | **0.8075** |

**Findings**

* **Hiding URL features:** negligible change (**D** `+0.0036` macro-F1, **F** `+0.0001`). This may mean the models barely use the URL group on this source, or that few `spamassassin` emails contain URLs. The share of test emails with at least one URL was not logged in the current run.
* **Hiding structure features:** severe drop for both models (**D** `-0.2507`, **F** `-0.2476` macro-F1), with missed attacks above `80%` (`0.8132` and `0.8075`).
* **The gate gives no robustness benefit.** Gated F degrades as much as ungated D (`0.5957` vs `0.5935` macro-F1 with structure hidden). Availability-gating was meant to handle exactly this case, so this is a **negative result against the PAHF-Net design** and should be reported as such.
* **Likely reason:** the gate may not have been exposed to the structure-hidden condition at a high enough rate (modality dropout was `0.2`). Gate weights under `hide_structure` were not logged in the current run.
* **Not tested:** hiding the text or language group, hiding several groups together, and the stress test on a second source.

---

## 7. Task 6 — Verification Rules Evaluation (`verification_changes.csv`)

A separate labeled set of **60 emails** (30 legitimate bank/billing emails and 30 confirmed malicious `nazario` phishing emails) was scored with **Model F** alone (Layer A) and with verification enabled (Layer A + Layer B: `LocalDomainReputation`, `verify_email`, `fuse_risk`). The model, weights and thresholds were fixed.

**Reading the table:** false alarm rate (FPR) applies only to legitimate rows and missed attack rate (FNR) only to malicious rows. The other rate has a zero denominator and is shown as **N/A**.

| Seed | True Class | N | Layer A error | Layer A+B error | Flagged → Cleared | Cleared → Flagged |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| 42 | legitimate | 30 | FPR 1.0000 | FPR 0.0000 | 30 | 0 |
| 42 | malicious | 30 | FNR 0.0000 | FNR 0.0000 | 0 | 0 |
| 123 | legitimate | 30 | FPR 1.0000 | FPR 0.0000 | 30 | 0 |
| 123 | malicious | 30 | FNR 0.0333 | FNR 0.0000 | 0 | 1 |
| 2026 | legitimate | 30 | FPR 1.0000 | FPR 0.0000 | 30 | 0 |
| 2026 | malicious | 30 | FNR 0.0000 | FNR 0.0000 | 0 | 0 |
| **Mean** | **legitimate** | 30 | **FPR 1.0000** | **FPR 0.0000** | **30.00** | **0.00** |
| **Mean** | **malicious** | 30 | **FNR 0.0111** | **FNR 0.0000** | **0.00** | **0.33** |

* **False alarms:** Layer A flagged all 30 legitimate emails. Layer B cleared all 30, so verification removed every false alarm on this set.
* **Attacks:** Layer B cleared 0 malicious emails. In seed 123 it flagged one malicious email that Layer A had missed.
* **Strong caveat on validity:**
  * The set is **small** (30 per class), so "30/30" carries wide uncertainty (95% lower bound about `0.88`).
  * The legitimate emails are structured templates with passing SPF/DKIM/DMARC and well-ranked domains, which is the easy case for Layer B. Real inboxes with unauthenticated or new senders will see lower clearance.
  * Layer A flagged **100%** of legitimate emails. The current Task 1–5 notebook and CSVs do not log a Task 6 input-parity comparison or per-email scores, so an input mismatch is not independently verified in this bundle.
  * Whether the 60 emails are disjoint from training and development data, and when the Layer B rules were frozen, was not logged in the current bundle. Task 6 sample IDs and a rule-freeze record are not included.

---

## 8. Limitations

* **Seeds:** only 3 per model, so small differences cannot be separated from noise.
* **Thresholds:** chosen on in-distribution validation data (macro-F1 ≈ 0.996), where the curve is flat; they vary from `0.085` to `0.825` across seeds and do not transfer to new sources.
* **Dev vs new sources:** `trec07` informed model selection, so it is not a truly new source.
* **Label definition:** confirm whether "malicious" means phishing only or includes spam, especially for `spamassassin`.
* **Grouping:** `gpt-4o` has 4,000 emails in 4,000 groups; confirm generated variants of the same seed prompt were grouped together.
* **Task 6:** small, easy benchmark (see section 7).
* **Task 5:** only two groups tested, one at a time, on one source.

---

## 9. Submitted Artifacts

The following files must be attached with this report: `split_audit.csv`, `input_checks.csv`, `predictions.csv` (email ID, source, true label, model, seed, condition, score, threshold, decision), `val_thresholds_summary.csv`, `source_results.csv`, `missing_features.csv`, `verification_changes.csv`. These listed supporting files are present in the current bundle.
