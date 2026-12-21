# Repository Agent Guidelines

## Mandatory README & Docs Sync Audit on Every Update

Whenever you modify `backend/`, `frontend/`, `scripts/`, or `backend/models/`, you MUST audit whether project documentation needs updating before committing or pushing:

1. **Bilingual READMEs (`README.md`, `README.en.md`)**: Verify user-facing flows, login/guest entry, overlay color descriptions (`#ffbd58` amber AI, `#54efac` mint manual, `#61e0ec` cyan reference), report signing / empty-confirmation rules, and feature bullets stay factually accurate.
2. **Developer & Evaluation Docs (`docs/development.md`, `docs/evaluation.md`)**: Keep the code entry-point table, SQLite / IndexedDB storage versions, test/smoke commands, and model evaluation metrics synchronized with the codebase.
3. **Screenshots (`docs/images/`)**: Refresh live UI screenshots whenever layout, viewer chrome, or overlay palette changes materially; remove unreferenced orphan assets.
4. **No Unnecessary Churn**: For pure internal fixes with zero user-facing or architectural drift, confirm the check passed without editing docs unnecessarily. Never add process/status markdown logs to the repository.
