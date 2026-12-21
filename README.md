
# PhishIntel
<div align="center">


**Explainable phishing-email and URL intelligence powered by PAHF-Net**

[![Python](https://img.shields.io/badge/Python-3.10+-3776AB?logo=python&logoColor=white)](https://www.python.org/)
[![PyTorch](https://img.shields.io/badge/PyTorch-Inference-EE4C2C?logo=pytorch&logoColor=white)](https://pytorch.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-Backend-009688?logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-Repository-blue.svg)](#license)

[Quick Start](#-quick-start) · [Architecture](#-architecture) · [Model Performance](#-model-performance) · [Features](#-features) · [API](#-api) · [Evaluation](#-evaluation-dashboard) · [Development](#-development)

**Regime F holdout artifact**

`99.19%` Macro-F1 · `99.84%` ROC-AUC · `14,294` test emails

</div>

---

## What is PhishIntel?

PhishIntel is an end-to-end email-security platform that combines a **Transformer-based content model**, compact structured-feature encoders, availability-aware fusion, and offline verification signals.

The system provides:

- Email and `.eml` analysis
- Sender, reply-to, header, URL, and attachment-oriented evidence
- Calibrated malicious-email probability
- Explainable modality contributions
- Scan history and forensic PDF export
- Automatic local backend discovery
- Artifact-backed evaluation metrics

> **Scope:** This repository detects malicious email in the Anti-PLUTO / broader email corpus context. It should not be described as detecting every targeted-phishing threat or replacing mail-gateway controls.

<details>
<summary><b>Why PAHF-Net?</b></summary>

Email evidence is heterogeneous. A subject and body carry language, URLs carry link statistics, MIME and attachment metadata describe structure, and selected linguistic indicators summarize writing patterns.

PAHF-Net encodes these views through separate branches, projects them into a shared representation, and gates unavailable or less-useful evidence rather than assuming every email has every modality.

</details>

---

## Highlights

| Area | Result |
|---|---|
| Text encoder | Microsoft DeBERTa-v3-base, 768d hidden state, mean pooled |
| Encoded representation | Text `256d` + URL `32d` + Structure `32d` + Linguistic `32d` |
| Shared fusion | `128d` availability-gated representation |
| Max text length | `256` tokens with 192 head + 62 tail tokens |
| Training seed | `42` |
| Training hardware | Kaggle, 2 × NVIDIA Tesla T4 GPUs |
| Holdout sample | `14,294` emails |
| Holdout Macro-F1 | `0.9919` |
| Holdout ROC-AUC | `0.9984` |
| Holdout PR-AUC | `0.9975` |
| Holdout accuracy | `99.24%` |

---

## Product Preview

<table>
  <tr>
    <td width="50%">
      <h3>Analyzer</h3>
      Inspect raw email text or <code>.eml</code> files, review threat indicators, and visualize PAHF-Net modality evidence.
    </td>
    <td width="50%">
      <h3>Evaluation</h3>
      Review artifact-backed metrics, confusion matrix, ROC curve, and operating thresholds.
    </td>
  </tr>
  <tr>
    <td width="50%">
      <h3>Explainability</h3>
      Trace branch availability and gate weights for a selected stored scan.
    </td>
    <td width="50%">
      <h3>Audit & Export</h3>
      Search scan history, filter decisions, and export a forensic-style PDF report.
    </td>
  </tr>
</table>

---

## Architecture

### End-to-End System

```mermaid
flowchart LR
    A[Email / .eml] --> B[Schema & preprocessing]
    B --> C1[Subject + Body]
    B --> C2[URL features]
    B --> C3[MIME + structure]
    B --> C4[Linguistic features]

    C1 --> T[DeBERTa-v3-base<br/>768d pooled -> 256d]
    C2 --> U[URL MLP<br/>6 -> 64 -> 32d]
    C3 --> S[Structure MLP<br/>28 -> 64 -> 32d]
    C4 --> L[Linguistic MLP<br/>9 -> 64 -> 32d]

    T --> P1[Branch projection<br/>128d]
    U --> P2[Branch projection<br/>128d]
    S --> P3[Branch projection<br/>128d]
    L --> P4[Branch projection<br/>128d]

    P1 --> G[Availability-aware gate]
    P2 --> G
    P3 --> G
    P4 --> G
    G --> F[Fused representation<br/>128d]
    F --> H[Binary MLP classifier]
    F --> D[Class-conditional source discriminators]
    H --> R[Logit -> sigmoid]
    R --> CAL[Temperature scaling]
    CAL --> V[Decision / review band]
    V --> UI[FastAPI -> Next.js]

    D --> GRL[Gradient reversal]
    GRL -. training only .-> F
```

<details open>
<summary><b>Interactive branch map</b></summary>

```mermaid
graph TD
    E[Email Record] --> TB[Text Branch]
    E --> UB[URL Branch]
    E --> SB[Structure Branch]
    E --> LB[Linguistic Branch]

    TB --> T1[Subject + body]
    T1 --> T2[Head-and-tail 256 tokens]
    T2 --> T3[DeBERTa-v3-base]
    T3 --> T4[Mean pooling]
    T4 --> T5[256d text vector]

    UB --> U1[URL count & length statistics]
    U1 --> U2[6d input]
    U2 --> U3[64d hidden -> 32d]

    SB --> S1[Attachment & MIME metadata]
    S1 --> S2[Top-15 MIME + top-10 languages]
    S2 --> S3[28d input]
    S3 --> S4[64d hidden -> 32d]

    LB --> L1[Keyword, character & punctuation indicators]
    L1 --> L2[9d input]
    L2 --> L3[64d hidden -> 32d]

    T5 --> F[128d projected fusion]
    U3 --> F
    S4 --> F
    L3 --> F
```

</details>

### Availability-Gated Fusion

Each branch is projected into a shared `128d` space. A learned gate assigns branch weights while an availability mask gives unavailable branches an effectively zero softmax weight.

$$
h_{\text{fused}}=\sum_{i\in\{\text{text,url,structure,linguistic}\}} g_i z_i
$$

$$
\sum_i g_i=1,\qquad g_i=0\text{ for an unavailable branch}
$$

Modality dropout (`p = 0.2`) randomly disables non-text branches during training. Text is always retained.

### Training Objectives

```mermaid
flowchart TB
    X[Shared representation] --> C[Malicious-email classifier]
    X --> B[Benign-source discriminator]
    X --> M[Malicious-source discriminator]
    C --> BCE[BCEWithLogitsLoss]
    B --> DS1[Benign source loss]
    M --> DS2[Malicious source loss]
    DS1 --> GRL[Gradient Reversal Layer]
    DS2 --> GRL
    GRL -. $\lambda_{source}=0.1$ .-> X
```

The source discriminator routes an email to the head matching its true class. The reported setup uses **10 benign sources** and **11 malicious sources**.

---

## Model Performance

### Regime F — Deployment-Oriented Holdout

Regime F uses TREC07 in grouped training while holding out GPT-4o, Qwen3, and DeepSeek-V4. All values below are from the research handoff and the repository evaluation artifact.

| Evaluation set | Samples | Macro-F1 | ROC-AUC | FPR | FNR | ECE |
|---|---:|---:|---:|---:|---:|---:|
| In-domain test | 14,294 | 0.9919 | 0.9984 | 0.0065 | 0.0094 | 0.0020 |
| Human test | 11,925 | 0.9926 | 0.9988 | 0.0062 | 0.0079 | 0.0027 |
| LLM test | 2,369 | 0.9884 | 0.9983 | 0.0082 | 0.0155 | 0.0084 |
| TREC07 in-domain | 4,817 | 0.9925 | 0.9998 | 0.0029 | 0.0090 | 0.0102 |
| Unseen GPT-4o | 4,000 | 0.9882 | 0.9987 | 0.0195 | 0.0040 | 0.0090 |
| Unseen Qwen3 | 903 | 0.8038 | 0.8706 | 0.1340 | 0.2460 | 0.1826 |
| Unseen DeepSeek-V4 | 744 | 0.7488 | 0.8640 | 0.0526 | 0.3441 | 0.2445 |

<details>
<summary><b>View Macro-F1 comparison</b></summary>

```mermaid
xychart-beta
    title "Regime F — Macro-F1 across evaluation cohorts"
    x-axis ["In-domain", "Human", "LLM", "TREC07", "GPT-4o", "Qwen3", "DeepSeek-V4"]
    y-axis "Macro-F1" 0.70 --> 1.00
    bar [0.9919, 0.9926, 0.9884, 0.9925, 0.9882, 0.8038, 0.7488]
```

</details>

<details>
<summary><b>View ROC-AUC comparison</b></summary>

```mermaid
xychart-beta
    title "Regime F — ROC-AUC across evaluation cohorts"
    x-axis ["In-domain", "Human", "LLM", "TREC07", "GPT-4o", "Qwen3", "DeepSeek-V4"]
    y-axis "ROC-AUC" 0.80 --> 1.00
    bar [0.9984, 0.9988, 0.9983, 0.9998, 0.9987, 0.8706, 0.8640]
```

</details>

### Regime T — Cross-Source Transfer

Regime T excludes TREC07 and selected GPT-4o cohorts from training.

| Evaluation set | Samples | Macro-F1 | ROC-AUC | FPR | FNR | ECE |
|---|---:|---:|---:|---:|---:|---:|
| In-domain test | 9,477 | 0.9854 | 0.9980 | 0.0091 | 0.0142 | 0.0067 |
| Human test | 7,108 | 0.9863 | 0.9983 | 0.0063 | 0.0120 | 0.0068 |
| LLM test | 2,369 | 0.9803 | 0.9970 | 0.0217 | 0.0165 | 0.0133 |
| Unseen TREC07 | 46,971 | 0.8379 | 0.9604 | 0.2574 | 0.0825 | 0.1250 |
| Unseen GPT-4o | 4,000 | 0.9710 | 0.9934 | 0.0530 | 0.0050 | 0.0266 |
| Unseen Qwen3 | 903 | 0.7750 | 0.8613 | 0.2457 | 0.2040 | 0.1853 |
| Unseen DeepSeek-V4 | 744 | 0.7510 | 0.8764 | 0.1336 | 0.2938 | 0.2109 |

### Repository Holdout Artifact

The artifact-backed in-domain evaluation contains `14,294` samples: `9,070` legitimate and `5,224` phishing.

| Metric | Value |
|---|---:|
| Accuracy | 99.2444% |
| Balanced accuracy | 99.2658% |
| Precision | 98.8728% |
| Recall | 99.0620% |
| F1 | 98.9673% |
| Macro-F1 | 99.1900% |
| ROC-AUC | 99.8400% |
| PR-AUC | 99.7500% |

|  | Predicted Legitimate | Predicted Phishing |
|---|---:|---:|
| Actual Legitimate | 9,011 | 59 |
| Actual Phishing | 49 | 5,175 |

<details>
<summary><b>Calibration and operating thresholds</b></summary>

| Setting | Regime T | Regime F |
|---|---:|---:|
| Temperature | 1.1348 | 1.2180 |
| Optimal-F1 threshold | 0.5400 | 0.2550 |
| 1% FPR threshold | 0.1322 | 0.0331 |
| Review lower threshold | 0.5000 | 0.2872 |
| Review upper threshold | 0.9900 | 0.5000 |

`config.json` is the runtime configuration currently used by the service and records the Regime F values.

</details>

### Ablation Snapshot

| Variant | Validation ROC-AUC | Validation Macro-F1 | Worst-source AUC |
|---|---:|---:|---:|
| E0 Text-only | 0.9994 | 0.9883 | 0.9972 |
| E1 Concatenation + MLP | 0.9997 | 0.9924 | 0.9977 |
| E2 Gated fusion | 0.9997 | 0.9911 | 0.9985 |
| E5 Full PAHF-Net | 0.9992 | 0.9900 | 0.9974 |

Concatenation improved recorded validation Macro-F1 by `0.0041` over the text-only baseline. The gated model did not exceed the concatenation baseline, and the completed E0–E5 controlled ablation remains incomplete.

<details>
<summary><b>Recorded gate weights</b></summary>

| Cohort | Text | URL | Structure | Linguistic |
|---|---:|---:|---:|---:|
| E2 validation | 0.918 | 0.003 | 0.077 | 0.003 |
| E5 T validation | 0.961 | 0.003 | 0.033 | 0.004 |
| E5 held-out TREC07 | 0.711 | 0.004 | 0.281 | 0.003 |
| Regime F | 0.9882 | 0.0002 | 0.0114 | 0.0003 |

Gate weights show strong text dominance. They do not by themselves prove that low-weight branches are harmful or beneficial.

</details>

---

## Features

### Detection

- PAHF-Net text + structured-feature inference
- Calibrated phishing probability and risk score
- Review-band support for uncertain predictions
- URL, header, sender, reply-to, and `.eml` inspection
- Correction-score filtering for legitimate financial, billing, subscription, and promotional messages
- Offline domain verification fused with model output

### Application

- Analyzer with phishing, BEC, and legitimate examples
- Explainability workspace with branch evidence and gate weights
- Evaluation dashboard with confusion matrix and ROC visualization
- Searchable, paginated scan history
- Landscape forensic PDF export
- Runtime backend discovery and health checks
- SQLite-backed profile, sessions, preferences, and account activity

---

## Repository Layout

```text
phishing-detector/
├── backend/
│   ├── app/
│   │   ├── api/routes.py
│   │   ├── services/model_service.py
│   │   └── services/evaluation_service.py
│   ├── saved_models/
│   │   ├── pahf_net.pt
│   │   ├── pahf_net_regime_T.pt
│   │   ├── pahf_net_regime_F.pt
│   │   ├── features*.joblib
│   │   ├── tokenizer/
│   │   ├── config.json
│   │   └── evaluation_metrics.json
│   └── tests/
├── phishintel-ai/
│   ├── src/app/
│   ├── src/components/
│   ├── src/context/
│   ├── src/lib/
│   └── src/services/
└── docs/
```

---

## Quick Start

### Requirements

- Python `3.10+`
- Node.js `20.9+`
- npm
- Git with Git LFS
- Optional CUDA-capable PyTorch environment

### 1. Restore model assets

```bash
git lfs install
git lfs pull
```

Confirm that `backend/saved_models/pahf_net.pt` and `backend/saved_models/tokenizer/` contain real assets rather than LFS pointer files.

### 2. Start the backend

```bash
cd backend
python -m venv .venv

# Linux / macOS
source .venv/bin/activate

# Windows PowerShell
# .\.venv\Scripts\Activate.ps1

python -m pip install --upgrade pip
python -m pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Backend URLs:

| URL | Purpose |
|---|---|
| `http://127.0.0.1:8000/docs` | OpenAPI documentation |
| `http://127.0.0.1:8000/health` | Backend and endpoint health |
| `http://127.0.0.1:8000/healthz` | Service and model readiness |
| `http://127.0.0.1:8000/api/v1/models` | Model runtime status |

### 3. Start the frontend

```bash
cd phishintel-ai
npm install
npm run dev
```

Open `http://localhost:3000`.

To configure a manual endpoint:

```dotenv
# phishintel-ai/.env.local
NEXT_PUBLIC_FASTAPI_URL=http://127.0.0.1:8000
```

The backend writes a local `public/runtime-backend.json` descriptor during startup. The file is generated state and is not intended to be committed.

---

## API

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/v1/analyze` | Analyze an email |
| `POST` | `/api/v1/scan` | Compatibility alias for analyze |
| `GET` | `/api/v1/models` | Model readiness and runtime information |
| `GET` | `/api/v1/evaluation-metrics` | Artifact-backed evaluation report |
| `GET` | `/health` | Backend health and active endpoint |
| `GET` | `/healthz` | Backend and model readiness |

The router is also mounted under `/api` for compatibility.

<details>
<summary><b>Example scan response</b></summary>

```json
{
  "success": true,
  "scan_id": "scan-example",
  "is_phishing": true,
  "verdict": "Phishing",
  "confidence_score": 0.94,
  "risk_score": 94,
  "p_phish": 0.94,
  "indicators": [],
  "explainability": {}
}
```

The exact fields are validated against `ScanResponse` in `backend/app/schemas/scan.py`.

</details>

---

## Evaluation Dashboard

`GET /api/v1/evaluation-metrics` reads `backend/saved_models/evaluation_metrics.json`.

- Missing artifact: HTTP `200` with `status: unavailable`
- Invalid artifact: rejected by the evaluation service
- No request-time metric fabrication
- No baseline ranking is invented when ranking data is absent

The UI presents:

- Accuracy, precision, recall, F1, and ROC-AUC
- Confusion matrix
- ROC operating curve
- Dataset support and class distribution
- Evaluated model metadata

---

## Development

### Backend tests

```bash
cd backend
python -m unittest discover -s tests
```

### Frontend checks

```bash
cd phishintel-ai
npm exec tsc -- --noEmit
npm run lint
npm run build
npm test
```

### Regression samples

Use `phishintel_test_eml_samples.zip` to test:

- Legitimate SaaS invoice
- Legitimate bank e-statement
- Credential-harvesting phishing
- BEC transfer request
- Legitimate rewards/promotional edge case

---

## Research Limitations

- Qwen3 and DeepSeek-V4 remain a generalization gap: `0.8038` and `0.7488` Macro-F1 in Regime F.
- Masking alignment between training and inference should be verified.
- The complete controlled E0–E5 ablation is pending.
- Missing-feature stress tests and cross-variant robustness tests are pending.
- Gate weights show strong text dominance.
- GRL encourages source-independent representations but does not guarantee invariance.
- Performance depends on the selected corpus, split, threshold, masking pipeline, and generator distribution.

This repository is a research and decision-support system, not a completed production security guarantee.

---

## Responsible Use

Email content may contain personal, financial, authentication, or confidential information. Analyze only authorized email, protect stored scan records, and review uncertain or high-impact decisions before taking action.

Model output is decision support. It should complement, not replace, SPF/DKIM/DMARC, secure mail gateways, URL filtering, identity controls, and analyst review.
---

## Research Paper Audit: Results, Comparisons & Contributions

### 1. Executive Research Summary

This audit evaluates six PAHF-Net variants (A–F) on the masked Anti-PLUTO Email Corpus using 18 fixed runs: six model variants across seeds `42`, `123`, and `2026`. The analysis covers a `48,657`-email TREC07 development source, a reserved `1,839`-email SpamAssassin final-test source, and a `4,000`-email GPT-4o optional new-generator source. Extra URL, structure, and language features produce a large SpamAssassin gain over text-only Model A, but the gated full PAHF-Net is not the strongest mean configuration; availability gating does not prevent severe degradation when structure features are hidden.

### 2. Quantitative Results & Performance Metrics

Metrics below are the three-seed mean values recomputed directly from `predictions.csv` and reproduced verbatim in `source_results.csv`. Macro-F1, false alarm rate (FPR), and missed attack rate (FNR) use fixed validation thresholds selected from validation Macro-F1. Evaluation conditions and split sizes are recorded in `split_manifest.csv`.

| Evaluation source | Samples | Model | Macro-F1 | False alarm rate (FPR) | Missed attack rate (FNR) | Seed variability |
|---|---:|---|---:|---:|---:|---|
| TREC07 development | 48,657 | A | 0.8317 | 0.0097 | 0.2501 | 3 seeds: 42, 123, 2026 |
| TREC07 development | 48,657 | B | 0.8096 | 0.2588 | 0.1260 | 3 seeds: 42, 123, 2026 |
| TREC07 development | 48,657 | C | 0.8162 | 0.2607 | 0.1142 | 3 seeds: 42, 123, 2026 |
| TREC07 development | 48,657 | D | 0.8063 | 0.2456 | 0.1402 | 3 seeds: 42, 123, 2026 |
| TREC07 development | 48,657 | E | 0.8097 | 0.2602 | 0.1247 | 3 seeds: 42, 123, 2026 |
| TREC07 development | 48,657 | F | 0.8063 | 0.2602 | 0.1304 | 3 seeds: 42, 123, 2026 |
| SpamAssassin final test | 1,839 | A | 0.6377 | 0.0068 | 0.7514 | 3 seeds: 42, 123, 2026 |
| SpamAssassin final test | 1,839 | B | 0.8449 | 0.0140 | 0.3678 | 3 seeds: 42, 123, 2026 |
| SpamAssassin final test | 1,839 | C | 0.8479 | 0.0150 | 0.3592 | 3 seeds: 42, 123, 2026 |
| SpamAssassin final test | 1,839 | D | 0.8442 | 0.0131 | 0.3714 | 3 seeds: 42, 123, 2026 |
| SpamAssassin final test | 1,839 | E | 0.8461 | 0.0153 | 0.3628 | 3 seeds: 42, 123, 2026 |
| SpamAssassin final test | 1,839 | F | 0.8433 | 0.0197 | 0.3599 | 3 seeds: 42, 123, 2026 |
| GPT-4o optional new source | 4,000 | A | 0.9845 | 0.0280 | 0.0030 | 3 seeds: 42, 123, 2026 |
| GPT-4o optional new source | 4,000 | B | 0.9884 | 0.0200 | 0.0032 | 3 seeds: 42, 123, 2026 |
| GPT-4o optional new source | 4,000 | C | 0.9879 | 0.0208 | 0.0033 | 3 seeds: 42, 123, 2026 |
| GPT-4o optional new source | 4,000 | D | 0.9905 | 0.0150 | 0.0040 | 3 seeds: 42, 123, 2026 |
| GPT-4o optional new source | 4,000 | E | 0.9899 | 0.0163 | 0.0038 | 3 seeds: 42, 123, 2026 |
| GPT-4o optional new source | 4,000 | F | 0.9896 | 0.0165 | 0.0043 | 3 seeds: 42, 123, 2026 |

**Fixed validation thresholds:** A `0.625` / `0.210` / `0.090`; B `0.175` / `0.490` / `0.410`; C `0.360` / `0.275` / `0.500`; D `0.265` / `0.650` / `0.825`; E `0.530` / `0.695` / `0.635`; F `0.750` / `0.685` / `0.085` for seeds `42` / `123` / `2026`, respectively. Corresponding validation Macro-F1 values are `0.9941–0.9945`, `0.9962–0.9967`, `0.9959–0.9966`, `0.9961–0.9964`, `0.9959–0.9964`, and `0.9951–0.9956`.

**Missing-feature stress test (`spamassassin`, `N = 1,839`; three-seed means):**

| Model | Condition | Macro-F1 | FPR | FNR | Delta vs all available |
|---|---|---:|---:|---:|---|
| D | All available | 0.8442 | 0.0131 | 0.3714 | Baseline |
| D | Hide URL | 0.8478 | 0.0158 | 0.3577 | Macro-F1 `+0.0036`; FPR `+0.0027`; FNR `-0.0137` |
| D | Hide structure | 0.5935 | 0.0044 | 0.8132 | Macro-F1 `-0.2507`; FPR `-0.0087`; FNR `+0.4418` |
| F | All available | 0.8433 | 0.0197 | 0.3599 | Baseline |
| F | Hide URL | 0.8434 | 0.0199 | 0.3592 | Macro-F1 `+0.0001`; FPR `+0.0002`; FNR `-0.0007` |
| F | Hide structure | 0.5957 | 0.0075 | 0.8075 | Macro-F1 `-0.2476`; FPR `-0.0122`; FNR `+0.4476` |

**Task 6 verification set (`N = 60`, 30 legitimate and 30 malicious; three-seed mean):** Layer A alone had legitimate FPR `1.0000` and malicious FNR `0.0111`; Layer A + verification had legitimate FPR `0.0000` and malicious FNR `0.0000`. The hardware environment and latency/throughput were [Not Reported].

### 3. Baseline & Ablation Comparisons

Mean final-test comparison (SpamAssassin):

| Variant | Macro-F1 | FPR | FNR | Delta / improvement vs Model A |
|---|---:|---:|---:|---|
| A — Text only | 0.6377 | 0.0068 | 0.7514 | Baseline |
| B — Concatenation | 0.8449 | 0.0140 | 0.3678 | Macro-F1 `+0.2072`; FPR `+0.0072`; FNR `-0.3836` |
| C — Gated fusion, no source training | 0.8479 | 0.0150 | 0.3592 | Macro-F1 `+0.2102`; FPR `+0.0082`; FNR `-0.3922` |
| D — Concatenation + source classifiers | 0.8442 | 0.0131 | 0.3714 | Macro-F1 `+0.2065`; FPR `+0.0063`; FNR `-0.3800` |
| E — Gated fusion + global source classifier | 0.8461 | 0.0153 | 0.3628 | Macro-F1 `+0.2084`; FPR `+0.0085`; FNR `-0.3886` |
| F — Full PAHF-Net | 0.8433 | 0.0197 | 0.3599 | Macro-F1 `+0.2056`; FPR `+0.0129`; FNR `-0.3915` |

Mean GPT-4o comparison:

| Variant | Macro-F1 | FPR | FNR | Delta / improvement vs Model A |
|---|---:|---:|---:|---|
| A — Text only | 0.9845 | 0.0280 | 0.0030 | Baseline |
| B — Concatenation | 0.9884 | 0.0200 | 0.0032 | Macro-F1 `+0.0039`; FPR `-0.0080`; FNR `+0.0002` |
| C — Gated fusion, no source training | 0.9879 | 0.0208 | 0.0033 | Macro-F1 `+0.0034`; FPR `-0.0072`; FNR `+0.0003` |
| D — Concatenation + source classifiers | 0.9905 | 0.0150 | 0.0040 | Macro-F1 `+0.0060`; FPR `-0.0130`; FNR `+0.0010` |
| E — Gated fusion + global source classifier | 0.9899 | 0.0163 | 0.0038 | Macro-F1 `+0.0054`; FPR `-0.0117`; FNR `+0.0008` |
| F — Full PAHF-Net | 0.9896 | 0.0165 | 0.0043 | Macro-F1 `+0.0051`; FPR `-0.0115`; FNR `+0.0013` |

The full E0–E5 ablation and standard held-out accuracy/precision/recall/F1/ROC-AUC tables requested for a conventional ablation study are [Not Reported] in this audit bundle; the bundle reports Macro-F1, FPR, FNR, and Task 6 verification rates rather than a complete E0–E5 set.

### 4. Key Research Contributions

- **Multimodal evidence is empirically valuable for structurally distinctive attacks:** adding URL, structure, and language features raises mean SpamAssassin Macro-F1 from `0.6377` for text-only Model A to `0.8449` for concatenation Model B, a gain of `+0.2072`, and reduces missed attacks from `0.7514` to `0.3678`.
- **Gating does not provide a clear accuracy advantage with all modalities available:** on the SpamAssassin final test, gated Model C’s mean Macro-F1 `0.8479` exceeds concatenation Model B by `+0.0030`, while gated full Model F does not lead the variant comparison.
- **Availability gating fails the reported structure-missing stress test:** both ungated D and gated F collapse to `0.5935` and `0.5957` Macro-F1 when structure features are hidden, with missed attack rates of `0.8132` and `0.8075`.
- **Source adversarial objectives do not yield a reliable cross-source gain:** F vs E differences on SpamAssassin and GPT-4o remain within or close to reported seed variability, and full PAHF-Net introduces higher mean FPR on SpamAssassin.
- **Verification is a strong false-alarm mitigation on the small Task 6 benchmark:** the Layer A + Layer B system removes all 30 legitimate false alarms and all `0.0111` mean malicious missed-attack rate, but evidence is limited to 60 templates and cannot support a larger operational claim.

### 5. Data Integrity, Limitations & Reviewer Notes

- Exact duplicates were removed and campaign/template records were assigned shared `group_id` values; `split_audit.csv` reports zero shared group IDs across train, validation, TREC07, SpamAssassin, and GPT-4o splits.
- The split audit covers `83,693` train, `14,772` validation, `48,657` TREC07 development, `1,839` SpamAssassin final-test, and `4,000` GPT-4o samples. The 18 reported runs use the common settings in `training_settings.json`.
- Training and prediction parity was checked for cleaned text, scaled feature vectors, and all four availability flags in two focused cases. `input_checks.csv` marks both as exact.
- Thresholds vary substantially across seeds (`0.085` to `0.825`) and were chosen on in-distribution validation Macro-F1; with only three seeds, small effects should not be treated as statistically reliable.
- TREC07 informed development/model selection and is therefore not a genuinely new holdout. The SpamAssassin and GPT-4o sources provide the stronger external comparisons, subject to class and grouping interpretation.
- Hiding structure features reduces Macro-F1 severely for both D and F. The stress test covers only URL and structure groups, only the SpamAssassin source, and only models D and F.
- Task 6 used only 30 legitimate bank/billing templates and 30 Nazario malicious emails. Its Layer B rule freeze, sample disjointness, per-email input scores, and per-email sample IDs are [Not Reported] in the bundle.
- The bundle may not establish whether SpamAssassin “malicious” labels correspond strictly to phishing rather than broader spam. Hardware, GPU type, wall-clock latency, throughput, and model size are [Not Reported].
- The bundle manifest lists `PhishIntel_PAHFNet_Tasks1_to_5.ipynb`, but the actual repository file is `PhishIntel_PAHFNet_Tasks.ipynb`; this filename mismatch is recorded in `bundle_manifest.json` and does not affect the CSV-reported metrics.

### 6. Artifact Index

| Audit claim or result | Exact source artifact |
|---|---|
| Dataset splits, sizes, group IDs, and source assignment | `audit_bundle/split_audit.csv`; `audit_bundle/split_manifest.csv` |
| Training and software configuration | `audit_bundle/training_settings.json` |
| Validation thresholds and validation Macro-F1 | `audit_bundle/val_thresholds_summary.csv` |
| Per-email source predictions and fixed decisions | `audit_bundle/predictions.csv` |
| Recomputed and reported Task 4 source metrics | `audit_bundle/recompute_metrics.py`; `audit_bundle/recomputed_source_results.csv`; `audit_bundle/source_results.csv` |
| Missing-feature stress test | `audit_bundle/missing_features.csv` |
| Training/prediction input parity cases | `audit_bundle/input_checks.csv` |
| Task 6 verification changes | `audit_bundle/verification_changes.csv`; `audit_bundle/task6_audit_note.md` |
| Experimental findings and limitation interpretation | `audit_bundle/PhishIntel_Experimental_Report_Tasks1_to_6.md` |
| Executable experimental notebooks | `audit_bundle/PhishIntel_PAHFNet_Tasks.ipynb`; `audit_bundle/PhishIntel_PAHFNet_Task6.ipynb` |
| Bundle inventory | `audit_bundle/bundle_manifest.json` |
---

## License

No license is currently declared in this repository. Confirm the intended license before distribution or commercial use.
