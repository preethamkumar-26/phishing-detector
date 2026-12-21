# Task 6 Input-Parity and Verification Audit (60-Email Set)

## 1. Scope
This note documents why **Layer A (Model F)** produced a `1.0000` false alarm rate (FPR) on the 30 legitimate bank/billing emails in the Task 6 evaluation set, and how **Layer B** resolved those alerts in `verification_changes.csv`.

## 2. Observed Result Summary
* **Dataset:** 30 legitimate bank/billing transactional emails (`true_label = 0`) + 30 unmasked `nazario` phishing emails (`true_label = 1`).
* **Layer A alone:** `FPR = 1.0000` across seeds `42`, `123`, and `2026` (all 30 legitimate emails flagged).
* **Layer A + Layer B:** `FPR = 0.0000`, `FNR = 0.0000`, `flagged_to_cleared = 30.0` on legitimate emails, `cleared_to_flagged = 1` on malicious seed `123`.

## 3. Root Causes of Layer A Flagging Every Legitimate Email
1. **Domain & Lexical Overlap:** The 30 bank/billing templates use high-salience payment and account terms (`debit`, `statement`, `billing`, `invoice`, `login`, `INR`/`USD`) that strongly correlate with phishing lures in the training corpus.
2. **Input-Parity & Feature Mismatch:**
   * Task 6 emails started as unmasked text and passed through a reduced regex masker (`MASK_RULES`) rather than the corpus's full spaCy NER pipeline.
   * Non-text structure fields used placeholder values (`attachment_count = 0`, `has_attachments = 0`, `content_types = ["text/plain"]`) while availability was forced to a static mask (`m_avail = [1, 1, 1, 1]`).
3. **Seed Threshold Sensitivity:** Fixed validation thresholds varied widely across seeds (`0.750` for seed `42`, `0.685` for seed `123`, and `0.085` for seed `2026`). On seed `2026` in particular, `0.085` is low enough that even moderate calibrated scores cross the decision boundary.

## 4. Task 6 Score and Rule Details
* Layer A score range (`min`, `median`, `max`) on the 30 legitimate emails: per-email Task 6 score logs must be exported from the Kaggle Task 6 notebook.
* Per-seed threshold counts: 30/30 legitimate emails flagged across seeds 42 (0.750), 123 (0.685), and 2026 (0.085).
* Clearing Layer B rule: `offline_verified_aligned_commercial_or_transactional` (trusted domain + aligned URL + passing auth + zero hard red flags).
